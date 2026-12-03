//! The desktop shell's own API: the page draws the title bar and calls back
//! here for what only the native side can do (menu actions on the main
//! thread, window state, opening the browser, the Overleaf relay, and the
//! preferences sheet's settings).

use std::io;
use std::sync::Arc;

use tiny_http::{Method, Response};
use tauri::{AppHandle, Manager};

use super::{header, json_response, query_param, read_body, LspState, MenuAction};
use crate::lsp::Lsp;
use crate::store::{DiskStore, ENGINES};

/// The page's own menu bar calls back here; the actions run on the main
/// thread (see `menu.rs`), where the file dialogs behave.
pub fn menu_api(
    mut request: tiny_http::Request,
    path: &str,
    menu: &MenuAction,
    lsp_state: &LspState,
) -> io::Result<()> {
    if path == "api/desktop/menu-state" {
        let value = serde_json::json!({ "lsp": lsp_state() });
        return request.respond(json_response(200, &value));
    }
    if request.method() != &Method::Post {
        return request.respond(json_response(
            405,
            &serde_json::json!({"error": "post only"}),
        ));
    }
    #[derive(serde::Deserialize)]
    struct MenuBody {
        id: String,
    }
    let mut body = String::new();
    if request.as_reader().read_to_string(&mut body).is_err() {
        return request.respond(json_response(
            400,
            &serde_json::json!({"error": "unreadable body"}),
        ));
    }
    let Ok(parsed) = serde_json::from_str::<MenuBody>(&body) else {
        return request.respond(json_response(
            400,
            &serde_json::json!({"error": "id missing"}),
        ));
    };
    menu(&parsed.id);
    request.respond(json_response(200, &serde_json::json!({"ok": true})))
}

/// `/api/desktop/window/<action>`: the title bar's own buttons.
pub fn window_api(request: tiny_http::Request, app: &AppHandle, path: &str) -> io::Result<()> {
    let action = path.rsplit('/').next().unwrap_or("");
    let Some(window) = app.get_webview_window("main") else {
        return request.respond(json_response(
            503,
            &serde_json::json!({"error": "window not ready"}),
        ));
    };
    match action {
        "state" => {
            let value = serde_json::json!({
                "maximized": window.is_maximized().unwrap_or(false),
            });
            request.respond(json_response(200, &value))
        }
        "minimize" => {
            let _ = window.minimize();
            request.respond(json_response(200, &serde_json::json!({"ok": true})))
        }
        "toggle-maximize" => {
            if window.is_maximized().unwrap_or(false) {
                let _ = window.unmaximize();
            } else {
                let _ = window.maximize();
            }
            let value = serde_json::json!({
                "ok": true,
                "maximized": window.is_maximized().unwrap_or(false),
            });
            request.respond(json_response(200, &value))
        }
        "close" => {
            let _ = window.close();
            request.respond(json_response(200, &serde_json::json!({"ok": true})))
        }
        // The page finished saving what its close held back (main.rs): this is
        // the close that actually closes.
        "force-close" => {
            let _ = window.close();
            request.respond(json_response(200, &serde_json::json!({"ok": true})))
        }
        "drag" => {
            let _ = window.start_dragging();
            request.respond(json_response(200, &serde_json::json!({"ok": true})))
        }
        _ => request.respond(json_response(
            404,
            &serde_json::json!({"error": "unknown window action"}),
        )),
    }
}

/// Opens a link from the shell (the table designer's help, the reference
/// page) in the default browser. Only http(s) leaves the app; anything else
/// is refused so a page in the embedded view cannot start a local program.
pub fn open_url(mut request: tiny_http::Request) -> io::Result<()> {
    if request.method() != &Method::Post {
        return request.respond(json_response(
            405,
            &serde_json::json!({"error": "post only"}),
        ));
    }

    #[derive(serde::Deserialize)]
    struct Target {
        url: String,
    }

    let mut body = String::new();
    if request.as_reader().read_to_string(&mut body).is_err() {
        return request.respond(json_response(
            400,
            &serde_json::json!({"error": "unreadable body"}),
        ));
    }
    let Ok(parsed) = serde_json::from_str::<Target>(&body) else {
        return request.respond(json_response(
            400,
            &serde_json::json!({"error": "url missing"}),
        ));
    };

    let url = parsed.url.trim();
    if !(url.starts_with("https://") || url.starts_with("http://")) {
        return request.respond(json_response(
            400,
            &serde_json::json!({"error": "only http links are opened"}),
        ));
    }
    match open::that(url) {
        Ok(()) => request.respond(json_response(200, &serde_json::json!({"ok": true}))),
        Err(e) => request.respond(json_response(
            500,
            &serde_json::json!({"error": e.to_string()}),
        )),
    }
}

/// "Open in Overleaf": the site posts the snippet as a form field, and a
/// browser POST cannot be started by `open::that`, so the table is relayed
/// through this one page: the app opens it in the default browser with the
/// snippet in the fragment, and the page submits the form to Overleaf.
pub fn overleaf(mut request: tiny_http::Request, port: u16) -> io::Result<()> {
    if request.method() != &Method::Post {
        let mut response = Response::from_string(OVERLEAF_PAGE);
        response.add_header(header("Content-Type", "text/html; charset=utf-8"));
        response.add_header(header("Cache-Control", "no-store"));
        return request.respond(response);
    }

    #[derive(serde::Deserialize)]
    struct Snippet {
        snip: String,
    }

    let mut body = String::new();
    if request.as_reader().read_to_string(&mut body).is_err() {
        return request.respond(json_response(
            400,
            &serde_json::json!({"error": "unreadable body"}),
        ));
    }
    let Ok(parsed) = serde_json::from_str::<Snippet>(&body) else {
        return request.respond(json_response(
            400,
            &serde_json::json!({"error": "snip missing"}),
        ));
    };

    use base64::Engine as _;
    let encoded = base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(parsed.snip.as_bytes());
    let url = format!("http://127.0.0.1:{port}/api/desktop/overleaf#{encoded}");
    match open::that(&url) {
        Ok(()) => request.respond(json_response(200, &serde_json::json!({"ok": true}))),
        Err(e) => request.respond(json_response(
            500,
            &serde_json::json!({"error": e.to_string()}),
        )),
    }
}

const OVERLEAF_PAGE: &str = r#"<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>Opening Overleaf…</title>
<style>
  body { margin: 0; height: 100vh; display: flex; align-items: center; justify-content: center;
         background: #f7f7f7; color: #333; font: 14px/1.5 system-ui, "Segoe UI", sans-serif; }
</style></head>
<body>
<p>Opening this table in Overleaf…</p>
<form id="overleaf" action="https://www.overleaf.com/docs" method="post">
  <input type="hidden" name="snip" id="overleaf-snip">
  <input type="hidden" name="engine" value="pdflatex">
</form>
<script>
(function () {
  var raw = location.hash.replace(/^#/, "");
  var b64 = raw.replace(/-/g, "+").replace(/_/g, "/");
  while (b64.length % 4) b64 += "=";
  try {
    var bin = atob(b64);
    var bytes = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    document.getElementById("overleaf-snip").value = new TextDecoder().decode(bytes);
    document.getElementById("overleaf").submit();
  } catch (error) {
    document.body.textContent = "This Overleaf link is incomplete: " + error.message;
  }
})();
</script>
</body></html>"#;

/// `GET /api/desktop/lsp?project=<id>`: where the language service listens.
pub fn lsp_info(request: tiny_http::Request, lsp: &Arc<Lsp>, raw: &str) -> io::Result<()> {
    let query = raw.split_once('?').map(|(_, query)| query).unwrap_or("");
    let project = query_param(query, "project");
    request.respond(json_response(200, &lsp.info(project.as_deref())))
}

// --------------------------------------------------------------- preferences

/// The engines the preferences sheet offers, in the page's own order and
/// spelling. `id` is the project `engine` value the page writes.
fn engines() -> serde_json::Value {
    let label = |id: &str| match id {
        "pdflatex" => "pdfLaTeX",
        "xelatex" => "XeLaTeX",
        _ => "Auto (XeLaTeX)",
    };
    serde_json::Value::Array(
        ENGINES
            .iter()
            .map(|id| serde_json::json!({ "id": id, "label": label(id) }))
            .collect(),
    )
}

/// `GET /api/desktop/prefs`: what the preferences sheet shows. `nextRoot`
/// appears when the saved preference points somewhere else than the root
/// this launch opened (the new location takes effect on the next launch).
pub fn prefs_get(request: tiny_http::Request, store: &Arc<DiskStore>) -> io::Result<()> {
    let root = store.root();
    let next = store.saved_root().filter(|saved| *saved != root);
    let value = serde_json::json!({
        "root": root.display().to_string(),
        "nextRoot": next.map(|path| path.display().to_string()),
        "defaultEngine": store.default_engine(),
        "engines": engines(),
        "lspEnabled": store.lsp_enabled().unwrap_or(true),
    });
    request.respond(json_response(200, &value))
}

/// `POST /api/desktop/prefs` with `{ "defaultEngine": "xelatex" }`.
pub fn prefs_set(mut request: tiny_http::Request, store: &Arc<DiskStore>) -> io::Result<()> {
    if request.method() != &Method::Post {
        return request.respond(json_response(
            405,
            &serde_json::json!({"error": "post only"}),
        ));
    }
    #[derive(serde::Deserialize)]
    struct Body {
        #[serde(rename = "defaultEngine")]
        default_engine: String,
    }
    let body = match read_body(&mut request) {
        Ok(body) => body,
        Err(e) => {
            return request.respond(json_response(
                400,
                &serde_json::json!({"error": e.to_string()}),
            ))
        }
    };
    let Ok(parsed) = serde_json::from_str::<Body>(&body) else {
        return request.respond(json_response(
            400,
            &serde_json::json!({"error": "defaultEngine missing"}),
        ));
    };
    match store.set_default_engine(&parsed.default_engine) {
        Ok(engine) => request.respond(json_response(
            200,
            &serde_json::json!({ "ok": true, "defaultEngine": engine }),
        )),
        Err(e) => request.respond(json_response(
            400,
            &serde_json::json!({ "error": e.to_string() }),
        )),
    }
}

/// `POST /api/desktop/prefs/relocate`: the native folder picker, then the
/// chosen folder is remembered for the next launch. The projects already on
/// disk are not moved (see `DiskStore::set_projects_dir`), so no file the app
/// or its language service may hold open has to be renamed or deleted.
///
/// Two things make the picker behave: it runs on the main thread, parented
/// to the window (a dialog opened from the server's thread can come up behind
/// the frameless window, which reads as "nothing happens"), and the answer is
/// awaited on its own thread, because the server loop handles one request at
/// a time and would otherwise stop serving while the dialog is open.
pub fn prefs_relocate(
    request: tiny_http::Request,
    app: &AppHandle,
    store: &Arc<DiskStore>,
) -> io::Result<()> {
    if request.method() != &Method::Post {
        return request.respond(json_response(
            405,
            &serde_json::json!({ "error": "post only" }),
        ));
    }
    let app = app.clone();
    let store = Arc::clone(store);
    std::thread::spawn(move || {
        if let Err(e) = relocate(request, &app, &store) {
            eprintln!("relocate: {e}");
        }
    });
    Ok(())
}

/// The body both path endpoints take: the project and a path inside it
/// ("" means the project's own folder).
#[derive(serde::Deserialize)]
struct PathBody {
    project: String,
    #[serde(default)]
    path: String,
}

/// The project's folder joined with `path`, refusing anything that could
/// leave the project (`..`, a drive, an absolute path).
fn target(store: &DiskStore, body: &PathBody) -> Result<std::path::PathBuf, String> {
    let dir = store
        .project_path(&body.project)
        .map_err(|e| e.to_string())?;
    let rel = body.path.replace('\\', "/");
    if rel.is_empty() {
        return Ok(dir);
    }
    if rel.starts_with('/')
        || rel.contains(':')
        || rel.split('/').any(|part| part.is_empty() || part == "." || part == "..")
    {
        return Err("bad path".into());
    }
    Ok(dir.join(rel))
}

fn read_path_body(request: &mut tiny_http::Request) -> Result<PathBody, String> {
    if request.method() != &Method::Post {
        return Err("post only".into());
    }
    let mut body = String::new();
    request
        .as_reader()
        .read_to_string(&mut body)
        .map_err(|_| "unreadable body".to_string())?;
    serde_json::from_str::<PathBody>(&body).map_err(|_| "project missing".to_string())
}

/// `/api/desktop/abs-path`: the file's path on disk, for "copy path".
pub fn abs_path(mut request: tiny_http::Request, store: &Arc<DiskStore>) -> io::Result<()> {
    match read_path_body(&mut request).and_then(|body| target(store, &body)) {
        Ok(path) => request.respond(json_response(
            200,
            &serde_json::json!({ "path": path.display().to_string() }),
        )),
        Err(e) => {
            let status = if e == "post only" { 405 } else { 400 };
            request.respond(json_response(status, &serde_json::json!({ "error": e })))
        }
    }
}

/// `/api/desktop/reveal`: show the file (or the project) in Explorer, with
/// the item selected. Only a path inside a project is accepted.
pub fn reveal(mut request: tiny_http::Request, store: &Arc<DiskStore>) -> io::Result<()> {
    let full = match read_path_body(&mut request).and_then(|body| target(store, &body)) {
        Ok(path) => path,
        Err(e) => {
            let status = if e == "post only" { 405 } else { 400 };
            return request.respond(json_response(status, &serde_json::json!({ "error": e })));
        }
    };
    if !full.exists() {
        return request.respond(json_response(
            404,
            &serde_json::json!({ "error": "that file is not on disk yet" }),
        ));
    }
    let shown = if full.is_dir() {
        open::that(&full)
    } else {
        reveal_file(&full)
    };
    match shown {
        Ok(()) => request.respond(json_response(200, &serde_json::json!({ "ok": true }))),
        Err(e) => request.respond(json_response(
            500,
            &serde_json::json!({ "error": e.to_string() }),
        )),
    }
}

#[cfg(windows)]
fn reveal_file(path: &std::path::Path) -> io::Result<()> {
    // (Explorer wants `/select,<path>` as one argument; it exits at once)
    std::process::Command::new("explorer")
        .arg(format!("/select,{}", path.display()))
        .spawn()
        .map(|_| ())
}

#[cfg(not(windows))]
fn reveal_file(path: &std::path::Path) -> io::Result<()> {
    open::that(path.parent().unwrap_or(path))
}

fn relocate(
    request: tiny_http::Request,
    app: &AppHandle,
    store: &Arc<DiskStore>,
) -> io::Result<()> {    let start = store.root();
    let (tx, rx) = std::sync::mpsc::channel();
    let asking = app.clone();
    let asked = app.run_on_main_thread(move || {
        let mut dialog = rfd::FileDialog::new()
            .set_title("新建文档的默认保存地址")
            .set_directory(&start);
        if let Some(window) = asking.get_webview_window("main") {
            dialog = dialog.set_parent(&window);
        }
        let _ = tx.send(dialog.pick_folder());
    });
    if asked.is_err() {
        return request.respond(json_response(
            500,
            &serde_json::json!({ "error": "the window is gone" }),
        ));
    }
    // No answer means the window closed while the dialog was open.
    let picked = match rx.recv() {
        Ok(Some(dir)) => dir,
        Ok(None) => {
            return request.respond(json_response(200, &serde_json::json!({ "canceled": true })))
        }
        Err(_) => {
            return request.respond(json_response(
                500,
                &serde_json::json!({ "error": "the dialog was dismissed" }),
            ))
        }
    };

    // Any folder can be chosen: an empty one is used as it is, a folder that
    // already has contents gets a `projects` subfolder (see projects_root_for).
    let root = crate::store::projects_root_for(&picked);
    match store.set_projects_dir(root) {
        Ok(root) => request.respond(json_response(
            200,
            &serde_json::json!({ "ok": true, "root": root.display().to_string() }),
        )),
        Err(e) => request.respond(json_response(
            400,
            &serde_json::json!({ "error": e.to_string() }),
        )),
    }
}
