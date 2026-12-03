//! A tiny static file server for the demo build, plus the local API the page
//! uses instead of IndexedDB.
//!
//! The page is a WASM app with shared-memory threads, so it must be served
//! over HTTP with COOP/COEP. `tauri://` and `file://` do not set those
//! headers, hence this server. The port is fixed (with a few fallbacks) so
//! the page's origin, and therefore its IndexedDB package cache, stay stable.
//!
//! The API routes live in submodules: `desktop.rs` (the shell's menu, window
//! and link actions), the project store's CRUD in `store_api.rs`, and the save
//! dialogs in `save.rs`. Every `/api/` request must come from the page
//! itself: another site's page is refused by its `Origin`, and the page is
//! recognised by a per-run cookie the server sets on `index.html` (or, until
//! that cookie is stored, by the browser's `Sec-Fetch-Site: same-origin`).

mod desktop;
mod save;
mod store_api;

use include_dir::{include_dir, Dir};
use std::io;
use std::net::TcpListener;
use std::sync::Arc;
use tiny_http::{Header, Method, Response, Server, StatusCode};

use tauri::AppHandle;

use crate::lsp::Lsp;
use crate::store::DiskStore;

/// The demo build, embedded into the executable. Run `npm run mirror` or
/// `npm run assemble` before building to populate `../web`.
pub static WEB: Dir<'static> = include_dir!("$CARGO_MANIFEST_DIR/../web");

const PORTS: std::ops::RangeInclusive<u16> = 17817..=17827;

/// Everything the page needs to drive the window chrome it draws itself.
pub type MenuAction = Arc<dyn Fn(&str) + Send + Sync>;
pub type LspState = Arc<dyn Fn() -> bool + Send + Sync>;

/// Who may call `/api/`: the page served from this server's origin, carrying
/// a cookie with this run's random token. A page on another site can neither
/// read the cookie nor send a request without its own `Origin`, so it cannot
/// reach the API.
struct Guard {
    token: String,
    /// The page's own origin, under both names the local server answers to.
    origins: [String; 2],
}

impl Guard {
    fn new(port: u16) -> Self {
        Self {
            token: crate::lsp::random_token(),
            origins: [
                format!("http://127.0.0.1:{port}"),
                format!("http://localhost:{port}"),
            ],
        }
    }

    /// `Set-Cookie` for the page itself: the token, not readable by script
    /// (HttpOnly), never sent by another site (SameSite=Strict).
    fn cookie(&self) -> String {
        format!(
            "fastex_token={}; Path=/; HttpOnly; SameSite=Strict",
            self.token
        )
    }

    /// Whether `request` for `path` may reach the API.
    fn allows(&self, request: &tiny_http::Request, path: &str) -> bool {
        if !path.starts_with("api/") {
            return true;
        }
        // The Overleaf relay is opened by the default browser, which has no
        // cookie here; it only carries the table to overleaf.com.
        if path == "api/desktop/overleaf" && request.method() == &Method::Get {
            return true;
        }
        // A same-origin GET carries no Origin; a POST from the page carries
        // ours. Any other origin is another site's page.
        if let Some(origin) = request.headers().iter().find(|h| h.field.equiv("Origin")) {
            let origin = origin.value.as_str().trim_end_matches('/');
            if !self.origins.iter().any(|o| o == origin) {
                return false;
            }
        }
        // The cookie the page was given, or the browser's own word that the
        // request comes from this page (a header another site's script cannot
        // set). The second covers the moment before the cookie is stored.
        let wanted = format!("fastex_token={}", self.token);
        let cookie = request
            .headers()
            .iter()
            .find(|h| h.field.equiv("Cookie"))
            .and_then(|h| h.value.as_str().split(';').find(|c| c.trim() == wanted))
            .is_some();
        if cookie {
            return true;
        }
        request
            .headers()
            .iter()
            .find(|h| h.field.equiv("Sec-Fetch-Site"))
            .is_some_and(|h| h.value.as_str().trim() == "same-origin")
    }
}

pub fn start(
    store: Arc<DiskStore>,
    lsp: Arc<Lsp>,
    app: AppHandle,
    menu: MenuAction,
    lsp_state: LspState,
) -> io::Result<u16> {
    let mut bound = None;
    for port in PORTS {
        match TcpListener::bind(("127.0.0.1", port)) {
            Ok(listener) => {
                bound = Some((port, listener));
                break;
            }
            Err(e) if e.kind() == io::ErrorKind::AddrInUse => continue,
            Err(e) => return Err(e),
        }
    }
    let (port, listener) = bound.ok_or_else(|| {
        io::Error::new(
            io::ErrorKind::AddrInUse,
            "no free port in 17817..=17827 for the PhiTeX viewer",
        )
    })?;

    // tiny_http wants its own error type; the listener is already bound.
    let server = Server::from_listener(listener, None)
        .map_err(|e| io::Error::other(format!("the PhiTeX viewer server: {e}")))?;
    let guard = Arc::new(Guard::new(port));

    std::thread::Builder::new()
        .name("phitex-viewer".into())
        .spawn(move || {
            for request in server.incoming_requests() {
                let _ = respond(request, &store, &lsp, &app, &menu, &lsp_state, &guard, port);
            }
        })?;

    Ok(port)
}

/// What the page may load and talk to. Scripts and styles are inline in the
/// upstream page, so those allow inline; everything else is limited to the
/// app itself, its own language-service socket, and PhiTeX's own servers.
const CSP: &str = "default-src 'self'; script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval' blob:; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self' ws://127.0.0.1:* ws://localhost:* https://v1.shelf.phitex.org https://shelf-phitex-v1.pages.dev https://demo.phitex.org https://phitex.org; worker-src 'self' blob:; frame-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self' https://www.overleaf.com; frame-ancestors 'self'";

fn header(name: &'static str, value: &'static str) -> Header {
    Header::from_bytes(name.as_bytes(), value.as_bytes()).expect("static header")
}

fn mime_for(path: &str) -> &'static str {
    match path.rsplit_once('.').map(|(_, e)| e) {
        Some("wasm") => "application/wasm",
        Some("js" | "mjs") => "text/javascript; charset=utf-8",
        Some("json") => "application/json",
        Some("txt" | "tsv") => "text/plain; charset=utf-8",
        Some("html") => "text/html; charset=utf-8",
        Some("css") => "text/css; charset=utf-8",
        Some("svg") => "image/svg+xml",
        Some("otf") => "font/otf",
        Some("ttf") => "font/ttf",
        Some("woff2") => "font/woff2",
        Some("gzdata" | "gz" | "pack") => "application/octet-stream",
        _ => mime_guess::from_path(path)
            .first_raw()
            .unwrap_or("application/octet-stream"),
    }
}

fn add_headers<T: io::Read>(response: &mut Response<T>, path: &str, mime: &'static str) {
    response.add_header(header("Cross-Origin-Opener-Policy", "same-origin"));
    response.add_header(header("Cross-Origin-Embedder-Policy", "credentialless"));
    response.add_header(header("X-Content-Type-Options", "nosniff"));
    response.add_header(header("Content-Type", mime));
    response.add_header(header("Content-Security-Policy", CSP));

    // The formats and the TeX tree never change within one build; the rest
    // is small enough to revalidate. Keeping this simple also avoids a stale
    // `web.js` after an app update on the same origin.
    let cache = if path.starts_with("formats/") || path.starts_with("texmf/") {
        "public, max-age=31536000, immutable"
    } else {
        "no-cache"
    };
    response.add_header(header("Cache-Control", cache));
}

fn json_response(status: u16, value: &serde_json::Value) -> Response<std::io::Cursor<Vec<u8>>> {
    let body = serde_json::to_vec(value).unwrap_or_else(|_| b"{\"error\":\"json\"}".to_vec());
    let mut response = Response::from_data(body).with_status_code(StatusCode(status));
    response.add_header(header("Content-Type", "application/json"));
    response.add_header(header("Cache-Control", "no-store"));
    response
}

fn text_response(status: u16, body: &str) -> Response<std::io::Cursor<Vec<u8>>> {
    let mut response = Response::from_string(body.to_owned()).with_status_code(StatusCode(status));
    response.add_header(header("Content-Type", "text/plain; charset=utf-8"));
    response.add_header(header("Cache-Control", "no-store"));
    response
}

fn read_body(request: &mut tiny_http::Request) -> io::Result<String> {
    let mut body = String::new();
    request.as_reader().read_to_string(&mut body)?;
    Ok(body)
}

fn query_param(query: &str, key: &str) -> Option<String> {
    query.split('&').find_map(|pair| {
        let (k, v) = pair.split_once('=')?;
        (k == key).then(|| percent_decode(v))
    })
}

fn percent_decode(s: &str) -> String {
    percent_encoding::percent_decode_str(s)
        .decode_utf8_lossy()
        .into_owned()
}

#[allow(clippy::too_many_arguments)]
fn respond(
    request: tiny_http::Request,
    store: &Arc<DiskStore>,
    lsp: &Arc<Lsp>,
    app: &AppHandle,
    menu: &MenuAction,
    lsp_state: &LspState,
    guard: &Guard,
    port: u16,
) -> io::Result<()> {
    let raw = request.url().to_owned();
    let path = raw.split('?').next().unwrap_or("/");
    let path = path.trim_start_matches('/');
    let path = if path.is_empty() { "index.html" } else { path };
    let path = path.trim_end_matches('/');

    if !guard.allows(&request, path) {
        return request.respond(text_response(403, "forbidden"));
    }

    if path == "api/desktop/save-as-tex" {
        return save::save_as_tex(request);
    }
    if path == "api/desktop/save-as-zip" {
        return save::save_binary(request, save::SaveKind::Zip);
    }
    if path == "api/desktop/save-as-pdf" {
        return save::save_binary(request, save::SaveKind::Pdf);
    }
    if path == "api/desktop/lsp" {
        return desktop::lsp_info(request, lsp, &raw);
    }
    if path == "api/desktop/menu" || path == "api/desktop/menu-state" {
        return desktop::menu_api(request, path, menu, lsp_state);
    }
    if path == "api/desktop/overleaf" {
        return desktop::overleaf(request, port);
    }
    if path == "api/desktop/open-url" {
        return desktop::open_url(request);
    }
    if path == "api/desktop/prefs" {
        return match request.method() {
            &Method::Get => desktop::prefs_get(request, store),
            _ => desktop::prefs_set(request, store),
        };
    }
    if path == "api/desktop/prefs/relocate" {
        return desktop::prefs_relocate(request, app, store);
    }
    if path == "api/desktop/abs-path" {
        return desktop::abs_path(request, store);
    }
    if path == "api/desktop/reveal" {
        return desktop::reveal(request, store);
    }
    if path == "api/desktop/window" || path.starts_with("api/desktop/window/") {
        return desktop::window_api(request, app, path);
    }
    if path == "api/store" || path.starts_with("api/store/") {
        return store_api::handle(request, store, path);
    }

    if path.split('/').any(|part| part == ".." || part == ".") {
        return request.respond(text_response(404, "not found"));
    }

    let Some(file) = WEB.get_file(path) else {
        return request.respond(text_response(404, "not found"));
    };

    let mime = mime_for(path);
    let mut response = Response::from_data(file.contents().to_vec());
    add_headers(&mut response, path, mime);
    // The page's first request is for index.html: that is where it is given
    // the cookie its API calls are recognised by.
    if path == "index.html" {
        response.add_header(Header::from_bytes("Set-Cookie", guard.cookie()).expect("cookie"));
    }
    request.respond(response)
}
