#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

//! FasTex: the PhiTeX web build in a Tauri shell. `main` starts the project
//! store, the language service and the local page server, then opens one
//! window on the page. Everything the user sees is the page; the modules
//! are what the page calls back into:
//!
//! - `server`: the static file server and the local API (`/api/...`)
//! - `menu`: the title bar's menu actions
//! - `store`: projects on disk
//! - `lsp`: texlab, the LaTeX language service
//! - `import`: opening a folder or a `.tex` file as a project

mod import;
mod lsp;
mod menu;
mod server;
mod store;

use std::io;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;

use tauri::{Manager, WebviewUrl, WebviewWindowBuilder};

use crate::lsp::Lsp;
use crate::store::DiskStore;

/// Set once the window has asked the page to save; the close that follows
/// (from the page, or a second click if the page never answers) passes.
static CLOSING: AtomicBool = AtomicBool::new(false);

/// In the page: write what the save pause still holds, then ask this window to
/// close for real. A page that never answers leaves the window open, where a
/// second close request goes through.
const FLUSH_THEN_CLOSE: &str =
    "const done=()=>fetch('/api/desktop/window/force-close',{method:'POST'}).catch(()=>{});\
     try{Promise.resolve(window.__fastexFlush&&window.__fastexFlush()).finally(done)}catch{done()}";

fn main() {
    let store = open_store().expect("FasTex projects directory");
    let menu_store = store.clone();
    let lsp = Lsp::new(store.clone());
    let menu_lsp = lsp.clone();
    let setup_lsp = lsp.clone();

    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _argv, _cwd| {
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.unminimize();
                let _ = window.set_focus();
            }
        }))
        .setup(move |app| {
            // The window has no native chrome: the page draws the title bar,
            // the menus and the window buttons, and calls back over the local
            // server. The menu actions themselves still run here.
            let shell = app.handle().clone();
            let shell_menu = {
                let handler = shell.clone();
                let menu_store = menu_store.clone();
                let menu_lsp = menu_lsp.clone();
                Arc::new(move |id: &str| {
                    let handler = handler.clone();
                    let store = menu_store.clone();
                    let lsp = menu_lsp.clone();
                    let id = id.to_owned();
                    let _ = handler.clone().run_on_main_thread(move || {
                        menu::handle(&handler, &store, &lsp, &id);
                    });
                }) as Arc<dyn Fn(&str) + Send + Sync>
            };
            let lsp_state = {
                let lsp = setup_lsp.clone();
                Arc::new(move || lsp.pref_enabled() && lsp.available())
                    as Arc<dyn Fn() -> bool + Send + Sync>
            };

            let port = server::start(
                store.clone(),
                setup_lsp.clone(),
                shell,
                shell_menu,
                lsp_state,
            )?;
            // A missing sidecar or a failed listener must not keep the editor
            // from starting; the page simply sees `enabled: false`.
            if let Err(e) = setup_lsp.start(port) {
                eprintln!("language service unavailable: {e}");
            }
            let url: tauri::Url = format!("http://127.0.0.1:{port}/").parse()?;

            let window = WebviewWindowBuilder::new(app, "main", WebviewUrl::External(url))
                .title("FasTex")
                .decorations(false)
                .inner_size(1440.0, 900.0)
                .min_inner_size(900.0, 600.0)
                .on_navigation(|url| {
                    // Only hand external http(s) links to the system browser.
                    // about:blank (WebView2's initial page), tauri:, and the
                    // local viewer must be allowed or the window stays blank.
                    if matches!(url.scheme(), "http" | "https")
                        && !matches!(url.host_str(), Some("127.0.0.1") | Some("localhost"))
                    {
                        let _ = open::that(url.as_str());
                        return false;
                    }
                    true
                })
                .on_download(|_webview, event| {
                    // The demo exports ZIP/PDF through a blob URL with
                    // `a.download`; WebView2's default keeps that name.
                    // Only name plain http(s) downloads.
                    if let tauri::webview::DownloadEvent::Requested { url, destination } = event {
                        if matches!(url.scheme(), "http" | "https") {
                            if let Some(name) = url
                                .path_segments()
                                .and_then(|mut s| s.next_back())
                                .filter(|s| !s.is_empty())
                            {
                                if let Some(home) = std::env::var_os("USERPROFILE") {
                                    *destination = PathBuf::from(home).join("Downloads").join(name);
                                }
                            }
                        }
                    }
                    true
                })
                .build()?;

            // The page saves on a short pause (800 ms), so a close straight
            // after an edit would drop it. The first close request is held:
            // the page writes what it still holds, then closes for real.
            {
                let win = window.clone();
                window.on_window_event(move |event| {
                    if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                        // (already asked once: this is the close that follows)
                        if CLOSING.swap(true, Ordering::SeqCst) {
                            return;
                        }
                        api.prevent_close();
                        let _ = win.eval(FLUSH_THEN_CLOSE);
                    }
                });
            }

            window.set_focus()?;
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("FasTex failed to start");
}

/// The project store: its usual home, else a fallback under the user's
/// profile, else the temp directory (so the app still opens).
fn open_store() -> io::Result<Arc<DiskStore>> {
    match DiskStore::open_default() {
        Ok(s) => Ok(Arc::new(s)),
        Err(first) => {
            let base = std::env::var_os("LOCALAPPDATA")
                .or_else(|| std::env::var_os("XDG_DATA_HOME"))
                .or_else(|| std::env::var_os("HOME"))
                .map(PathBuf::from)
                .unwrap_or_else(std::env::temp_dir);
            DiskStore::at(base.join("FasTex"))
                .map(Arc::new)
                .map_err(|e| io::Error::other(format!("projects: {first}; fallback: {e}")))
        }
    }
}
