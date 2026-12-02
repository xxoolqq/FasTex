//! The title bar's menu actions. The page draws the menus from
//! `desktop/menus.json` and posts an item's id to `/api/desktop/menu`; the
//! server hands it to `handle` on the main thread, where the file dialogs
//! behave. Every id in menus.json must have an arm here, and every arm an
//! item there: `build.rs` refuses to compile otherwise.

use std::sync::Arc;

use tauri::{AppHandle, Manager};

use crate::import;
use crate::lsp::Lsp;
use crate::store::DiskStore;

pub fn handle(app: &AppHandle, store: &Arc<DiskStore>, lsp: &Arc<Lsp>, id: &str) {
    match id {
        "file.new" => eval(app, "window.phitexDesktop?.newProject()"),
        "file.open" => open_folder(app, store),
        "file.open_tex" => open_tex(app, store),
        "file.save" => eval(app, "window.phitexDesktop?.save()"),
        "file.save_as" => eval(app, "window.phitexDesktop?.saveAsTex()"),
        "file.exit" => app.exit(0),

        "insert.image" => insert_snippet(app, "\\includegraphics[width=0.8\\linewidth]{}", 1),

        "table.design" => eval(app, "window.fastexTabs?.show('tables')"),

        "tools.folder" => {
            if let Err(e) = open::that(store.root()) {
                toast(app, &format!("Cannot open the projects folder: {e}"), true);
            }
        }
        "tools.reload" => eval(app, "location.reload()"),
        "tools.lsp" => toggle_lsp(app, store, lsp),
        "tools.clear_cache" => eval(app, "window.phitexDesktop?.clearCache()"),
        "tools.refs" => eval(app, "window.fastexTabs?.show('refs')"),

        "formula.inline" => insert_snippet(app, "$ $", 1),
        "formula.display" => insert_snippet(app, "\n\\[\n  \n\\]\n", 4),
        "formula.equation" => insert_snippet(app, "\n\\begin{equation}\n  \n\\end{equation}\n", 16),
        "formula.frac" => insert_snippet(app, "\\frac{}{}", 3),
        "formula.sqrt" => insert_snippet(app, "\\sqrt{}", 1),

        "mathlive.open" => eval(app, "window.fastexTabs?.show('mathlive')"),

        "help.preferences" => preferences(app, store),

        "help.about" => {
            let text = format!(
                "FasTex Desktop\n\nA Tauri shell around the PhiTeX engine.\n\nLaTeX language service: texlab {} (GPL-3.0)\n\nProjects: {}",
                crate::lsp::TEXLAB_VERSION,
                store.root().display()
            );
            let _ = rfd::MessageDialog::new()
                .set_title("About FasTex")
                .set_description(text)
                .set_level(rfd::MessageLevel::Info)
                .show();
        }
        "help.demo" => {
            let _ = open::that("https://demo.phitex.org/");
        }
        "help.docs" => {
            let _ = open::that("https://phitex.org/");
        }
        _ => {}
    }
}

fn toggle_lsp(app: &AppHandle, store: &Arc<DiskStore>, lsp: &Arc<Lsp>) {
    if !lsp.available() {
        toast(app, "未找到 texlab.exe，LaTeX 智能提示不可用", true);
        return;
    }
    let on = !lsp.pref_enabled();
    lsp.set_pref_enabled(on);
    if let Err(e) = store.set_lsp_enabled(on) {
        toast(
            app,
            &format!("Could not save the language-service setting: {e}"),
            true,
        );
    }
    toast(
        app,
        if on {
            "LaTeX 智能提示已开启"
        } else {
            "LaTeX 智能提示已关闭"
        },
        false,
    );
    eval(app, "location.reload()");
}

fn eval(app: &AppHandle, js: &str) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.eval(js);
    }
}

fn js_string(s: &str) -> String {
    serde_json::to_string(s).unwrap_or_else(|_| "\"\"".to_owned())
}

fn toast(app: &AppHandle, message: &str, error: bool) {
    let js = format!(
        "window.phitexDesktop?.toast({}, {})",
        js_string(message),
        error
    );
    eval(app, &js);
}

fn insert_snippet(app: &AppHandle, text: &str, back: usize) {
    let js = format!(
        "window.phitexDesktop?.insert({}, {})",
        js_string(text),
        back
    );
    eval(app, &js);
}

fn open_folder(app: &AppHandle, store: &Arc<DiskStore>) {
    let Some(dir) = rfd::FileDialog::new()
        .set_title("Open a LaTeX project folder")
        .pick_folder()
    else {
        return;
    };
    match import::folder(store, &dir) {
        Ok(id) => open_project(app, &id),
        Err(e) => toast(app, &format!("Could not open {}: {e}", dir.display()), true),
    }
}

fn open_tex(app: &AppHandle, store: &Arc<DiskStore>) {
    let Some(path) = rfd::FileDialog::new()
        .set_title("Open a LaTeX (.tex) file")
        .add_filter("LaTeX", &["tex"])
        .pick_file()
    else {
        return;
    };
    match import::tex(store, &path) {
        Ok(id) => open_project(app, &id),
        Err(e) => toast(app, &format!("Could not open {}: {e}", path.display()), true),
    }
}

fn open_project(app: &AppHandle, id: &str) {
    eval(
        app,
        &format!("window.phitexDesktop?.openProject({})", js_string(id)),
    );
}

fn preferences(app: &AppHandle, store: &Arc<DiskStore>) {
    let current = store.root();
    let Some(dir) = rfd::FileDialog::new()
        .set_title("新建文档的默认保存地址")
        .set_directory(&current)
        .pick_folder()
    else {
        return;
    };
    match store.relocate(dir) {
        Ok(root) => {
            toast(
                app,
                &format!("Projects now live in {}", root.display()),
                false,
            );
            eval(app, "location.reload()");
        }
        Err(e) => toast(app, &format!("Could not change the folder: {e}"), true),
    }
}
