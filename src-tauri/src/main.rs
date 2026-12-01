#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod lsp;
mod server;
mod store;

use std::collections::BTreeMap;
use std::fs;
use std::io;
use std::path::{Path, PathBuf};
use std::sync::Arc;

use tauri::menu::{CheckMenuItem, MenuBuilder, MenuItemKind, SubmenuBuilder};
use tauri::Wry;
use tauri::{AppHandle, Manager, WebviewUrl, WebviewWindowBuilder};

use crate::lsp::Lsp;
use crate::store::DiskStore;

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
        .on_menu_event(move |app, event| {
            handle_menu(app, &menu_store, &menu_lsp, event.id().as_ref());
        })
        .setup(move |app| {
            let menu = build_menu(
                app.handle(),
                setup_lsp.pref_enabled() && setup_lsp.available(),
            )?;
            app.set_menu(menu.clone())?;

            let port = server::start(store.clone(), setup_lsp.clone())?;
            // A missing sidecar or a failed listener must not keep the editor
            // from starting; the page simply sees `enabled: false`.
            if let Err(e) = setup_lsp.start(port) {
                eprintln!("language service unavailable: {e}");
            }
            let url: tauri::Url = format!("http://127.0.0.1:{port}/").parse()?;

            let window = WebviewWindowBuilder::new(app, "main", WebviewUrl::External(url))
                .title("FasTex")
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

            window.set_menu(menu)?;
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("FasTex failed to start");
}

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

fn build_menu(app: &AppHandle, lsp_enabled: bool) -> tauri::Result<tauri::menu::Menu<Wry>> {
    let file = SubmenuBuilder::new(app, "文件")
        .text("file.new", "新建")
        .text("file.open", "打开项目文件夹…")
        .text("file.open_tex", "打开 .tex 文件…")
        .separator()
        .text("file.save", "保存")
        .text("file.save_as", "另存为…")
        .separator()
        .text("file.exit", "退出")
        .build()?;

    let insert = SubmenuBuilder::new(app, "插入")
        .text("insert.table", "表格")
        .text("insert.image", "图像")
        .build()?;

    let lsp_item = CheckMenuItem::with_id(
        app,
        "tools.lsp",
        "LaTeX 智能提示（texlab）",
        true,
        lsp_enabled,
        None::<&str>,
    )?;
    let tools = SubmenuBuilder::new(app, "工具")
        .text("tools.folder", "打开项目文件夹")
        .text("tools.reload", "重新加载界面")
        .separator()
        .item(&lsp_item)
        .separator()
        .text("tools.clear_cache", "清除宏包缓存…")
        .build()?;

    let formula = SubmenuBuilder::new(app, "公式")
        .text("formula.inline", "插入行内公式 $…$")
        .text("formula.display", "插入行间公式 \\[…\\]")
        .text("formula.equation", "插入 equation 环境")
        .separator()
        .text("formula.frac", "插入分式 \\frac{}{}")
        .text("formula.sqrt", "插入根式 \\sqrt{}")
        .build()?;

    let mathlive = SubmenuBuilder::new(app, "MathLive")
        .text("mathlive.open", "打开公式编辑器")
        .build()?;

    let help = SubmenuBuilder::new(app, "帮助")
        .text("help.preferences", "偏好设置…")
        .separator()
        .text("help.about", "关于 FasTex")
        .separator()
        .text("help.demo", "打开 demo.phitex.org")
        .text("help.docs", "PhiTeX 文档")
        .build()?;

    MenuBuilder::new(app)
        .items(&[&file, &insert, &tools, &formula, &mathlive, &help])
        .build()
}

fn handle_menu(app: &AppHandle, store: &Arc<DiskStore>, lsp: &Arc<Lsp>, id: &str) {
    match id {
        "file.new" => eval(app, "window.phitexDesktop?.newProject()"),
        "file.open" => open_folder(app, store),
        "file.open_tex" => open_tex(app, store),
        "file.save" => eval(app, "window.phitexDesktop?.save()"),
        "file.save_as" => eval(app, "window.phitexDesktop?.saveAsTex()"),
        "file.exit" => app.exit(0),

        "insert.table" => {
            // The generator builds the LaTeX in the browser; its output is
            // pasted back into the editor.
            if let Err(e) = open::that("https://www.tablesgenerator.com/") {
                toast(app, &format!("Cannot open the browser: {e}"), true);
            }
        }
        "insert.image" => insert_snippet(app, "\\includegraphics[width=0.8\\linewidth]{}", 1),

        "tools.folder" => {
            if let Err(e) = open::that(store.root()) {
                toast(app, &format!("Cannot open the projects folder: {e}"), true);
            }
        }
        "tools.reload" => eval(app, "location.reload()"),
        "tools.lsp" => toggle_lsp(app, store, lsp),
        "tools.clear_cache" => eval(app, "window.phitexDesktop?.clearCache()"),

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
        if let Some(menu) = app.menu() {
            if let Some(MenuItemKind::Check(item)) = menu.get("tools.lsp") {
                let _ = item.set_checked(false);
            }
        }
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
    if let Some(menu) = app.menu() {
        if let Some(MenuItemKind::Check(item)) = menu.get("tools.lsp") {
            let _ = item.set_checked(on);
        }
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
    match import_folder(store, &dir) {
        Ok(id) => {
            let js = format!("window.phitexDesktop?.openProject({})", js_string(&id));
            eval(app, &js);
        }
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
    match import_tex(store, &path) {
        Ok(id) => {
            let js = format!("window.phitexDesktop?.openProject({})", js_string(&id));
            eval(app, &js);
        }
        Err(e) => toast(app, &format!("Could not open {}: {e}", path.display()), true),
    }
}

fn import_tex(store: &DiskStore, path: &Path) -> io::Result<String> {
    let text = fs::read_to_string(path)?;
    let name = path
        .file_name()
        .map(|s| s.to_string_lossy().into_owned())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| "main.tex".to_owned());
    let project_name = path
        .file_stem()
        .map(|s| s.to_string_lossy().into_owned())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| "Opened TeX file".to_owned());
    let mut files = BTreeMap::new();
    files.insert(name.clone(), text);
    let binaries = BTreeMap::new();
    let mut id = format!("tex-{}", now_ms());
    while store.project_path(&id).is_ok_and(|p| p.exists()) {
        id.push('-');
    }
    store.create_project(&id, &project_name, &name, files, binaries, "auto")?;
    Ok(id)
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

fn import_folder(store: &DiskStore, dir: &Path) -> io::Result<String> {
    let mut files = BTreeMap::new();
    let mut binaries = BTreeMap::new();
    walk(dir, dir, &mut files, &mut binaries)?;
    if files.is_empty() && binaries.is_empty() {
        return Err(io::Error::new(
            io::ErrorKind::InvalidInput,
            "the folder has no files",
        ));
    }
    if !files.keys().any(|name| name.ends_with(".tex")) {
        return Err(io::Error::new(
            io::ErrorKind::InvalidInput,
            "the folder has no .tex file",
        ));
    }

    let main = files
        .iter()
        .filter(|(name, _)| name.ends_with(".tex"))
        .find(|(_, text)| text.contains("\\documentclass"))
        .map(|(name, _)| name.clone())
        .or_else(|| files.keys().find(|name| name.ends_with(".tex")).cloned())
        .unwrap_or_else(|| "main.tex".to_owned());

    let name = dir
        .file_name()
        .map(|s| s.to_string_lossy().into_owned())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| "Imported project".to_owned());

    let mut id = format!("import-{}", now_ms());
    while store.project_path(&id).is_ok_and(|p| p.exists()) {
        id.push('-');
    }
    store.create_project(&id, &name, &main, files, binaries, "auto")?;
    Ok(id)
}

fn walk(
    root: &Path,
    dir: &Path,
    files: &mut BTreeMap<String, String>,
    binaries: &mut BTreeMap<String, Vec<u8>>,
) -> io::Result<()> {
    for ent in fs::read_dir(dir)? {
        let ent = ent?;
        let name = ent.file_name().to_string_lossy().into_owned();
        if matches!(
            name.as_str(),
            ".git" | ".phitex" | ".svn" | ".hg" | "node_modules" | "target" | "__pycache__"
        ) {
            continue;
        }
        let path = ent.path();
        let ft = ent.file_type()?;
        if ft.is_dir() {
            walk(root, &path, files, binaries)?;
            continue;
        }
        if !ft.is_file() {
            continue;
        }
        let Ok(rel) = path.strip_prefix(root) else {
            continue;
        };
        let rel = rel
            .components()
            .map(|c| c.as_os_str().to_string_lossy())
            .collect::<Vec<_>>()
            .join("/");
        if files.len() + binaries.len() > 5000 {
            continue;
        }
        let size = ent.metadata().map(|m| m.len()).unwrap_or(0);
        if size > 64 * 1024 * 1024 {
            continue;
        }
        let bytes = fs::read(&path)?;
        if is_text(&rel) {
            if let Ok(text) = String::from_utf8(bytes.clone()) {
                files.insert(rel, text);
                continue;
            }
        }
        binaries.insert(rel, bytes);
    }
    Ok(())
}

fn is_text(name: &str) -> bool {
    let ext = name
        .rsplit_once('.')
        .map(|(_, e)| e.to_ascii_lowercase())
        .unwrap_or_default();
    matches!(
        ext.as_str(),
        "tex"
            | "bib"
            | "sty"
            | "cls"
            | "bst"
            | "txt"
            | "md"
            | "cfg"
            | "def"
            | "clo"
            | "ltx"
            | "tikz"
            | "pgf"
            | "csv"
            | "tsv"
            | "json"
            | "yaml"
            | "yml"
            | "toml"
            | "ini"
            | "xml"
            | "html"
            | "css"
            | "js"
            | "ts"
            | "lua"
            | "py"
            | "sh"
            | "bat"
            | "ps1"
            | "r"
            | "gnuplot"
            | "dat"
            | "eps"
            | "svg"
    )
}

fn now_ms() -> u128 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(0)
}
