//! Opening a folder or a single `.tex` file as a project: the files are
//! copied into the project store (see `store.rs`), and the page is told the
//! new project's id.

use std::collections::BTreeMap;
use std::fs;
use std::io;
use std::path::Path;

use crate::store::DiskStore;

/// A folder with at least one `.tex` file; the main file is the one with
/// `\documentclass`, else the first `.tex` by name.
pub fn folder(store: &DiskStore, dir: &Path) -> io::Result<String> {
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

    let id = fresh_id(store, "import");
    store.create_project(&id, &name, &main, files, binaries, &store.default_engine())?;
    Ok(id)
}

/// One `.tex` file, as a project of that file alone.
pub fn tex(store: &DiskStore, path: &Path) -> io::Result<String> {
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
    let id = fresh_id(store, "tex");
    store.create_project(&id, &project_name, &name, files, binaries, &store.default_engine())?;
    Ok(id)
}

/// `<prefix>-<ms>`, with `-` appended until no project has that id.
fn fresh_id(store: &DiskStore, prefix: &str) -> String {
    let mut id = format!("{prefix}-{}", now_ms());
    while store.project_path(&id).is_ok_and(|p| p.exists()) {
        id.push('-');
    }
    id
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
