//! The LaTeX language service: a bundled `texlab` process, one per open
//! project, bridged to the page over a loopback WebSocket.
//!
//! The page speaks plain JSON-RPC (no LSP `Content-Length` headers). This
//! module adds/removes the framing on the way to the child's stdin/stdout.
//! The socket is bound to 127.0.0.1 on an ephemeral port and protected by a
//! per-run token plus an Origin check, so other local pages cannot use it.

use std::env;
use std::fs::{self, OpenOptions};
use std::io::{self, BufRead, BufReader, Read, Write};
use std::net::{TcpListener, TcpStream};
use std::path::{Path, PathBuf};
use std::process::{Child, ChildStdout, Command, Stdio};
use std::sync::atomic::{AtomicBool, AtomicU16, Ordering};
use std::sync::{mpsc, Arc, Mutex};
use std::time::Duration;

use tungstenite::handshake::server::{Request, Response};
use tungstenite::{accept_hdr, http, Message};

use crate::store::DiskStore;

/// The texlab release pinned by `scripts/fetch-texlab.mjs`.
pub const TEXLAB_VERSION: &str = "5.26.0";

const MAX_MESSAGE: usize = 64 * 1024 * 1024;

pub struct Lsp {
    store: Arc<DiskStore>,
    texlab: Option<PathBuf>,
    token: String,
    /// Ephemeral WebSocket port, 0 until `start` binds it.
    port: AtomicU16,
    /// The page's HTTP port, used to check the WebSocket Origin header.
    web_port: AtomicU16,
    /// The user's preference (also false when texlab is missing).
    enabled: AtomicBool,
}

impl Lsp {
    pub fn new(store: Arc<DiskStore>) -> Arc<Self> {
        let enabled = store.lsp_enabled().unwrap_or(true);
        Arc::new(Self {
            store,
            texlab: find_texlab(),
            token: random_token(),
            port: AtomicU16::new(0),
            web_port: AtomicU16::new(0),
            enabled: AtomicBool::new(enabled),
        })
    }

    pub fn available(&self) -> bool {
        self.texlab.is_some()
    }

    pub fn pref_enabled(&self) -> bool {
        self.enabled.load(Ordering::Relaxed)
    }

    pub fn set_pref_enabled(&self, on: bool) {
        self.enabled.store(on, Ordering::Relaxed);
    }

    fn ws_url(&self) -> Option<String> {
        let port = self.port.load(Ordering::Relaxed);
        (port != 0).then(|| format!("ws://127.0.0.1:{port}/lsp"))
    }

    /// `GET /api/desktop/lsp?project=<id>`
    pub fn info(&self, project: Option<&str>) -> serde_json::Value {
        let available = self.available();
        let root_uri = project.and_then(|id| self.root_uri(id));
        let on = available && self.pref_enabled() && self.ws_url().is_some() && root_uri.is_some();
        if !on {
            return serde_json::json!({
                "enabled": false,
                "available": available,
                "version": TEXLAB_VERSION,
            });
        }
        let project = project.unwrap_or_default();
        let ws = format!(
            "{}?token={}&project={}",
            self.ws_url().unwrap_or_default(),
            self.token,
            encode(project),
        );
        serde_json::json!({
            "enabled": true,
            "available": true,
            "ws": ws,
            "rootUri": root_uri,
            "version": TEXLAB_VERSION,
        })
    }

    fn root_uri(&self, id: &str) -> Option<String> {
        let dir = self.store.project_dir(id).ok()?;
        if !dir.is_dir() {
            return None;
        }
        url::Url::from_directory_path(&dir)
            .ok()
            .map(|url| url.to_string())
    }

    /// Bind the WebSocket listener once, after the page server's port is known.
    pub fn start(self: &Arc<Self>, web_port: u16) -> io::Result<()> {
        self.web_port.store(web_port, Ordering::Relaxed);
        if !self.available() || self.port.load(Ordering::Relaxed) != 0 {
            return Ok(());
        }
        let listener = TcpListener::bind(("127.0.0.1", 0))?;
        let port = listener.local_addr()?.port();
        self.port.store(port, Ordering::Relaxed);
        log(&format!(
            "texlab {} at {}; websocket on 127.0.0.1:{port}",
            TEXLAB_VERSION,
            self.texlab.as_deref().unwrap_or(Path::new("?")).display()
        ));

        let lsp = Arc::clone(self);
        std::thread::Builder::new()
            .name("fastex-lsp-ws".into())
            .spawn(move || {
                for stream in listener.incoming() {
                    let Ok(stream) = stream else { continue };
                    let lsp = Arc::clone(&lsp);
                    std::thread::Builder::new()
                        .name("fastex-lsp-conn".into())
                        .spawn(move || {
                            if let Err(e) = lsp.serve(stream) {
                                log(&format!("lsp connection ended: {e}"));
                            }
                        })
                        .ok();
                }
            })?;
        Ok(())
    }

    fn serve(self: Arc<Self>, stream: TcpStream) -> io::Result<()> {
        if !self.available() || !self.pref_enabled() {
            let _ = stream.shutdown(std::net::Shutdown::Both);
            return Ok(());
        }
        let project = Arc::new(Mutex::new(None::<String>));
        let token = self.token.clone();
        let origin = format!("http://127.0.0.1:{}", self.web_port.load(Ordering::Relaxed));
        let slot = Arc::clone(&project);

        let mut socket = accept_hdr(stream, move |req: &Request, resp: Response| {
            let query = req.uri().query().unwrap_or("");
            let ok_token = query_param(query, "token").as_deref() == Some(token.as_str());
            let ok_origin = req
                .headers()
                .get("origin")
                .and_then(|v| v.to_str().ok())
                .is_some_and(|v| v == origin);
            let id = query_param(query, "project");
            if !ok_token || !ok_origin || id.as_deref().is_none_or(|id| !safe_id(id)) {
                return Err(http::Response::builder()
                    .status(403)
                    .body(Some("forbidden".to_owned()))
                    .expect("static response"));
            }
            *slot.lock().unwrap_or_else(|e| e.into_inner()) = id;
            Ok(resp)
        })
        .map_err(|e| io::Error::other(format!("websocket handshake: {e}")))?;

        let id = project
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .take()
            .unwrap_or_default();
        let Some(dir) = self.store.project_dir(&id).ok().filter(|p| p.is_dir()) else {
            let _ = socket.close(None);
            return Ok(());
        };
        let Some(exe) = self.texlab.clone() else {
            let _ = socket.close(None);
            return Ok(());
        };

        let mut child = spawn_texlab(&exe, &dir)?;
        log(&format!("texlab pid {} for {}", child.id(), dir.display()));
        let mut stdin = child
            .stdin
            .take()
            .ok_or_else(|| io::Error::other("texlab stdin"))?;
        let stdout = child
            .stdout
            .take()
            .ok_or_else(|| io::Error::other("texlab stdout"))?;
        let stderr = child
            .stderr
            .take()
            .ok_or_else(|| io::Error::other("texlab stderr"))?;

        let (tx, rx) = mpsc::channel::<String>();
        std::thread::Builder::new()
            .name("texlab-out".into())
            .spawn(move || read_messages(stdout, tx))
            .ok();
        std::thread::Builder::new()
            .name("texlab-err".into())
            .spawn(move || log_stderr(stderr))
            .ok();

        // Read with a short timeout so the same thread can also push the
        // child's replies to the socket. 15 ms is far below what a typist
        // notices and costs almost nothing.
        socket
            .get_ref()
            .set_read_timeout(Some(Duration::from_millis(15)))?;

        let mut done = false;
        while !done {
            match socket.read() {
                Ok(Message::Text(text)) => {
                    if write_message(&mut stdin, text.as_str()).is_err() {
                        break;
                    }
                }
                Ok(Message::Binary(bytes)) => {
                    if let Ok(text) = std::str::from_utf8(&bytes) {
                        if write_message(&mut stdin, text).is_err() {
                            break;
                        }
                    }
                }
                Ok(Message::Ping(payload)) => {
                    let _ = socket.send(Message::Pong(payload));
                }
                Ok(Message::Close(_)) => break,
                Ok(_) => {}
                Err(tungstenite::Error::Io(e))
                    if e.kind() == io::ErrorKind::WouldBlock
                        || e.kind() == io::ErrorKind::TimedOut => {}
                Err(tungstenite::Error::ConnectionClosed) => break,
                Err(e) => {
                    log(&format!("websocket read: {e}"));
                    break;
                }
            }

            loop {
                match rx.try_recv() {
                    Ok(message) => {
                        if socket.send(Message::Text(message.into())).is_err() {
                            done = true;
                            break;
                        }
                    }
                    Err(mpsc::TryRecvError::Empty) => break,
                    Err(mpsc::TryRecvError::Disconnected) => {
                        done = true;
                        break;
                    }
                }
            }

            match child.try_wait() {
                Ok(Some(status)) => {
                    log(&format!("texlab exited: {status}"));
                    done = true;
                }
                Ok(None) => {}
                Err(e) => {
                    log(&format!("texlab wait: {e}"));
                    done = true;
                }
            }
        }

        let _ = child.kill();
        let _ = child.wait();
        log(&format!("texlab pid {} stopped", child.id()));
        Ok(())
    }
}

fn spawn_texlab(exe: &Path, cwd: &Path) -> io::Result<Child> {
    let mut command = Command::new(exe);
    command
        .current_dir(cwd)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .env("RUST_LOG", "warn");
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        // CREATE_NO_WINDOW: the sidecar is a console program, the app is not.
        command.creation_flags(0x0800_0000);
    }
    command.spawn()
}

fn write_message(stdin: &mut impl Write, text: &str) -> io::Result<()> {
    if text.is_empty() {
        return Ok(());
    }
    write!(stdin, "Content-Length: {}\r\n\r\n", text.len())?;
    stdin.write_all(text.as_bytes())?;
    stdin.flush()
}

fn read_messages(stdout: ChildStdout, tx: mpsc::Sender<String>) {
    let mut reader = BufReader::new(stdout);
    loop {
        let mut length: Option<usize> = None;
        loop {
            let mut line = String::new();
            match reader.read_line(&mut line) {
                Ok(0) | Err(_) => return,
                Ok(_) => {}
            }
            let text = line.trim_end_matches(['\r', '\n']);
            if text.is_empty() {
                break;
            }
            if let Some(value) = text.strip_prefix("Content-Length:") {
                length = value.trim().parse().ok();
            }
        }
        let Some(length) = length else { return };
        if length > MAX_MESSAGE {
            return;
        }
        let mut body = vec![0u8; length];
        if reader.read_exact(&mut body).is_err() {
            return;
        }
        match String::from_utf8(body) {
            Ok(message) => {
                if tx.send(message).is_err() {
                    return;
                }
            }
            Err(_) => return,
        }
    }
}

fn log_stderr(stderr: std::process::ChildStderr) {
    for line in BufReader::new(stderr).lines().flatten() {
        log(&line);
    }
}

fn log(message: &str) {
    let path = log_path();
    if let Some(parent) = path.parent() {
        let _ = fs::create_dir_all(parent);
    }
    if let Ok(mut file) = OpenOptions::new().create(true).append(true).open(&path) {
        let _ = writeln!(file, "{message}");
    }
}

fn log_path() -> PathBuf {
    env::var_os("LOCALAPPDATA")
        .or_else(|| env::var_os("XDG_STATE_HOME"))
        .or_else(|| env::var_os("HOME"))
        .map(PathBuf::from)
        .unwrap_or_else(env::temp_dir)
        .join("org.fastex.desktop")
        .join("logs")
        .join("texlab.log")
}

fn find_texlab() -> Option<PathBuf> {
    let mut candidates = Vec::new();
    if let Some(path) = env::var_os("FASTEX_TEXLAB") {
        candidates.push(PathBuf::from(path));
    }
    if let Ok(exe) = env::current_exe() {
        if let Some(dir) = exe.parent() {
            // Release layout: bundled under bin/ next to the exe.
            candidates.push(dir.join("bin").join("texlab.exe"));
            candidates.push(dir.join("bin").join("texlab-x86_64-pc-windows-msvc.exe"));
            // Legacy/portable layout: texlab beside the exe (still accepted).
            candidates.push(dir.join("texlab.exe"));
            candidates.push(dir.join("texlab-x86_64-pc-windows-msvc.exe"));
        }
    }
    // In a cargo debug build the sidecar lives under src-tauri/binaries.
    // Never bake that path into a release binary.
    #[cfg(debug_assertions)]
    {
        let dev = Path::new(env!("CARGO_MANIFEST_DIR")).join("binaries");
        candidates.push(dev.join("texlab-x86_64-pc-windows-msvc.exe"));
        candidates.push(dev.join("texlab.exe"));
    }
    candidates.into_iter().find(|path| path.is_file())
}

pub(crate) fn random_token() -> String {
    let mut bytes = [0u8; 16];
    if getrandom::fill(&mut bytes).is_err() {
        let now = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_nanos())
            .unwrap_or(0);
        for (i, byte) in bytes.iter_mut().enumerate() {
            *byte = (now >> (i * 8)) as u8;
        }
    }
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

fn query_param(query: &str, key: &str) -> Option<String> {
    query.split('&').find_map(|pair| {
        let (k, v) = pair.split_once('=')?;
        (k == key).then(|| {
            percent_encoding::percent_decode_str(v)
                .decode_utf8_lossy()
                .into_owned()
        })
    })
}

fn encode(value: &str) -> String {
    use percent_encoding::{utf8_percent_encode, NON_ALPHANUMERIC};
    utf8_percent_encode(value, NON_ALPHANUMERIC).to_string()
}

fn safe_id(id: &str) -> bool {
    !id.is_empty()
        && id.len() <= 200
        && id
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_' || c == '.')
        && id != "."
        && id != ".."
}
