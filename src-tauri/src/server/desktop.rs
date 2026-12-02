//! The desktop shell's own API: the page draws the title bar and calls back
//! here for what only the native side can do (menu actions on the main
//! thread, window state, opening the browser, the Overleaf relay).

use std::io;
use std::sync::Arc;

use tiny_http::{Method, Response};
use tauri::{AppHandle, Manager};

use super::{header, json_response, query_param, LspState, MenuAction};
use crate::lsp::Lsp;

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
