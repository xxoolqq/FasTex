//! A tiny static file server for the demo build, plus the disk-backed
//! project store the page uses instead of IndexedDB.
//!
//! The page is a WASM app with shared-memory threads, so it must be served
//! over HTTP with COOP/COEP. `tauri://` and `file://` do not set those
//! headers, hence this server. The port is fixed (with a few fallbacks) so
//! the page's origin, and therefore its IndexedDB package cache, stay stable.

use include_dir::{include_dir, Dir};
use serde::Deserialize;
use std::fs;
use std::io;
use std::net::TcpListener;
use std::path::Path;
use std::sync::Arc;
use tiny_http::{Header, Method, Response, Server, StatusCode};

use crate::lsp::Lsp;
use crate::store::{ClearBody, DiskStore, WriteBody};

#[derive(Deserialize)]
struct SaveTex {
    name: String,
    text: String,
}

#[derive(Deserialize)]
struct SaveBinary {
    name: String,
    /// The file's bytes, base64-encoded (JSON cannot carry raw bytes).
    data: String,
}

/// The demo build, embedded into the executable. Run `npm run mirror` or
/// `npm run assemble` before building to populate `../web`.
pub static WEB: Dir<'static> = include_dir!("$CARGO_MANIFEST_DIR/../web");

const PORTS: std::ops::RangeInclusive<u16> = 17817..=17827;

pub fn start(store: Arc<DiskStore>, lsp: Arc<Lsp>) -> io::Result<u16> {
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

    std::thread::Builder::new()
        .name("phitex-viewer".into())
        .spawn(move || {
            for request in server.incoming_requests() {
                let _ = respond(request, &store, &lsp);
            }
        })?;

    Ok(port)
}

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

fn respond(request: tiny_http::Request, store: &Arc<DiskStore>, lsp: &Arc<Lsp>) -> io::Result<()> {
    let raw = request.url().to_owned();
    let path = raw.split('?').next().unwrap_or("/");
    let path = path.trim_start_matches('/');
    let path = if path.is_empty() { "index.html" } else { path };
    let path = path.trim_end_matches('/');

    if path == "api/desktop/save-as-tex" {
        return save_as_tex(request);
    }
    if path == "api/desktop/save-as-zip" {
        return save_binary(request, SaveKind::Zip);
    }
    if path == "api/desktop/save-as-pdf" {
        return save_binary(request, SaveKind::Pdf);
    }
    if path == "api/desktop/lsp" {
        return lsp_info(request, lsp, &raw);
    }
    if path == "api/store" || path.starts_with("api/store/") {
        return api(request, store, path);
    }

    if path.split('/').any(|part| part == ".." || part == ".") {
        return request.respond(Response::from_string("not found").with_status_code(404));
    }

    let Some(file) = WEB.get_file(path) else {
        let mut response = Response::from_string("not found").with_status_code(StatusCode(404));
        add_headers(&mut response, path, "text/plain; charset=utf-8");
        return request.respond(response);
    };

    let mime = mime_for(path);
    let mut response = Response::from_data(file.contents().to_vec());
    add_headers(&mut response, path, mime);
    request.respond(response)
}

fn api(mut request: tiny_http::Request, store: &Arc<DiskStore>, path: &str) -> io::Result<()> {
    let rest = path.strip_prefix("api/store").unwrap_or("");
    let rest = rest.trim_start_matches('/');

    match (request.method(), rest) {
        (&Method::Get, "root") => {
            let value = serde_json::json!({ "root": store.root().display().to_string() });
            request.respond(json_response(200, &value))
        }
        (&Method::Get, "") => request.respond(json_response(
            404,
            &serde_json::json!({"error": "store name missing"}),
        )),
        (&Method::Get, _) => {
            let (name, key) = match rest.split_once('/') {
                Some((name, key)) => (name, Some(percent_decode(key))),
                None => (rest, None),
            };
            match key {
                Some(key) => match store.get(name, &key) {
                    Ok(Some(value)) => request.respond(json_response(200, &value)),
                    Ok(None) => request.respond(json_response(
                        404,
                        &serde_json::json!({"error": "not found"}),
                    )),
                    Err(e) => request.respond(json_response(
                        500,
                        &serde_json::json!({"error": e.to_string()}),
                    )),
                },
                None => match store.all(name) {
                    Ok(Some(value)) => request.respond(json_response(200, &value)),
                    Ok(None) => request.respond(json_response(
                        404,
                        &serde_json::json!({"error": "not a disk store"}),
                    )),
                    Err(e) => request.respond(json_response(
                        500,
                        &serde_json::json!({"error": e.to_string()}),
                    )),
                },
            }
        }
        (&Method::Post, "clear") => {
            let body = read_body(&mut request)?;
            let parsed: ClearBody = match serde_json::from_str(&body) {
                Ok(v) => v,
                Err(e) => {
                    return request.respond(json_response(
                        400,
                        &serde_json::json!({"error": e.to_string()}),
                    ))
                }
            };
            match store.clear(&parsed.stores) {
                Ok(()) => request.respond(json_response(200, &serde_json::json!({"ok": true}))),
                Err(e) => request.respond(json_response(
                    500,
                    &serde_json::json!({"error": e.to_string()}),
                )),
            }
        }
        (&Method::Post, "") => {
            let body = read_body(&mut request)?;
            let parsed: WriteBody = match serde_json::from_str(&body) {
                Ok(v) => v,
                Err(e) => {
                    return request.respond(json_response(
                        400,
                        &serde_json::json!({"error": e.to_string()}),
                    ))
                }
            };
            match store.write(&parsed.ops) {
                Ok(()) => request.respond(json_response(200, &serde_json::json!({"ok": true}))),
                Err(e) => request.respond(json_response(
                    500,
                    &serde_json::json!({"error": e.to_string()}),
                )),
            }
        }
        _ => request.respond(json_response(
            405,
            &serde_json::json!({"error": "method not allowed"}),
        )),
    }
}

fn save_as_tex(mut request: tiny_http::Request) -> io::Result<()> {
    if request.method() != &Method::Post {
        return request.respond(json_response(
            405,
            &serde_json::json!({"error": "POST only"}),
        ));
    }
    let body = read_body(&mut request)?;
    let parsed: SaveTex = match serde_json::from_str(&body) {
        Ok(v) => v,
        Err(e) => {
            return request.respond(json_response(
                400,
                &serde_json::json!({"error": e.to_string()}),
            ))
        }
    };
    let name = Path::new(&parsed.name)
        .file_name()
        .map(|s| s.to_string_lossy().into_owned())
        .unwrap_or_else(|| "main.tex".to_owned());
    let Some(mut path) = rfd::FileDialog::new()
        .set_title("Save LaTeX file")
        .set_file_name(&name)
        .add_filter("LaTeX", &["tex"])
        .save_file()
    else {
        return request.respond(json_response(200, &serde_json::json!({"canceled": true})));
    };
    if path
        .extension()
        .and_then(|e| e.to_str())
        .is_none_or(|e| !e.eq_ignore_ascii_case("tex"))
    {
        path.set_extension("tex");
    }
    match fs::write(&path, parsed.text.as_bytes()) {
        Ok(()) => request.respond(json_response(
            200,
            &serde_json::json!({"ok": true, "path": path.display().to_string()}),
        )),
        Err(e) => request.respond(json_response(
            500,
            &serde_json::json!({"error": e.to_string()}),
        )),
    }
}

enum SaveKind {
    Zip,
    Pdf,
}

impl SaveKind {
    fn title(&self) -> &'static str {
        match self {
            Self::Zip => "Download project as ZIP",
            Self::Pdf => "Save PDF",
        }
    }
    fn filter(&self) -> (&'static str, &'static str) {
        match self {
            Self::Zip => ("ZIP", "zip"),
            Self::Pdf => ("PDF", "pdf"),
        }
    }
    fn fallback(&self) -> &'static str {
        match self {
            Self::Zip => "project.zip",
            Self::Pdf => "document.pdf",
        }
    }
    fn label(&self) -> &'static str {
        match self {
            Self::Zip => "ZIP",
            Self::Pdf => "PDF",
        }
    }
}

fn save_binary(mut request: tiny_http::Request, kind: SaveKind) -> io::Result<()> {
    if request.method() != &Method::Post {
        return request.respond(json_response(
            405,
            &serde_json::json!({"error": "POST only"}),
        ));
    }
    let body = read_body(&mut request)?;
    let parsed: SaveBinary = match serde_json::from_str(&body) {
        Ok(v) => v,
        Err(e) => {
            return request.respond(json_response(
                400,
                &serde_json::json!({"error": e.to_string()}),
            ))
        }
    };
    let name = Path::new(&parsed.name)
        .file_name()
        .map(|s| s.to_string_lossy().into_owned())
        .unwrap_or_else(|| kind.fallback().to_owned());
    let (filter_name, ext) = kind.filter();
    let Some(mut path) = rfd::FileDialog::new()
        .set_title(kind.title())
        .set_file_name(&name)
        .add_filter(filter_name, &[ext])
        .save_file()
    else {
        return request.respond(json_response(200, &serde_json::json!({"canceled": true})));
    };
    if path
        .extension()
        .and_then(|e| e.to_str())
        .is_none_or(|e| !e.eq_ignore_ascii_case(ext))
    {
        path.set_extension(ext);
    }
    use base64::Engine as _;
    let bytes = match base64::engine::general_purpose::STANDARD.decode(&parsed.data) {
        Ok(b) => b,
        Err(e) => {
            return request.respond(json_response(
                400,
                &serde_json::json!({"error": format!("bad {} data: {e}", kind.label())}),
            ))
        }
    };
    match fs::write(&path, bytes) {
        Ok(()) => request.respond(json_response(
            200,
            &serde_json::json!({"ok": true, "path": path.display().to_string()}),
        )),
        Err(e) => request.respond(json_response(
            500,
            &serde_json::json!({"error": e.to_string()}),
        )),
    }
}

fn lsp_info(request: tiny_http::Request, lsp: &Arc<Lsp>, raw: &str) -> io::Result<()> {
    let query = raw.split_once('?').map(|(_, query)| query).unwrap_or("");
    let project = query_param(query, "project");
    request.respond(json_response(200, &lsp.info(project.as_deref())))
}

fn query_param(query: &str, key: &str) -> Option<String> {
    query.split('&').find_map(|pair| {
        let (k, v) = pair.split_once('=')?;
        (k == key).then(|| percent_decode(v))
    })
}

fn read_body(request: &mut tiny_http::Request) -> io::Result<String> {
    let mut body = String::new();
    request.as_reader().read_to_string(&mut body)?;
    Ok(body)
}

fn percent_decode(s: &str) -> String {
    percent_encoding::percent_decode_str(s)
        .decode_utf8_lossy()
        .into_owned()
}
