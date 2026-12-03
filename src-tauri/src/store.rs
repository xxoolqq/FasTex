//! Disk-backed store for the web frontend's projects.
//!
//! The demo keeps `web.projects` / `web.versions` in IndexedDB. This module
//! serves the same `KeyValue` API over local HTTP, but writes a project as a
//! real directory: its text files and figures at their paths, metadata in
//! `project.json`, and saved versions in `.phitex/versions/`.
//!
//! Layout:
//!
//! ```text
//! %USERPROFILE%\Documents\FasTex\projects\<id>\
//!   project.json          { id, name, main, engine, updated, ..., file_names, binary_names }
//!   main.tex
//!   refs.bib
//!   figures\x.pdf
//!   .phitex\versions\<at>.json
//! ```
//!
//! The project directory is the source of truth for its files: a text file
//! edited outside the app is read back on the next load.

use base64::{engine::general_purpose::STANDARD as B64, Engine as _};
use serde::Deserialize;
use serde_json::{json, Map, Value};
use std::collections::{BTreeMap, BTreeSet};
use std::fs;
use std::io;
use std::path::{Path, PathBuf};
use std::sync::{Arc, RwLock};

const META: &str = "project.json";
const PRIVATE: &str = ".phitex";
const VERSIONS: &str = "versions";

#[derive(Clone)]
pub struct DiskStore {
    /// The projects root. A preference can move it while the app runs.
    root: Arc<RwLock<PathBuf>>,
}

#[derive(serde::Serialize, serde::Deserialize)]
struct Preferences {
    #[serde(default)]
    projects_dir: Option<String>,
    #[serde(default = "default_true")]
    lsp_enabled: bool,
    /// The engine a new document starts with: "auto" (let the page decide),
    /// "pdflatex" or "xelatex".
    #[serde(default = "default_engine")]
    default_engine: String,
}

impl Default for Preferences {
    fn default() -> Self {
        Self {
            projects_dir: None,
            lsp_enabled: true,
            default_engine: default_engine(),
        }
    }
}

fn default_engine() -> String {
    "auto".to_owned()
}

/// The engines the page offers, as project `engine` values. LuaLaTeX is listed
/// on the page but disabled there, so it is not accepted here either.
pub const ENGINES: [&str; 3] = ["auto", "pdflatex", "xelatex"];

/// The projects root for a folder the user picked: the folder itself when it
/// is missing, empty, or already named `projects`; otherwise its `projects`
/// subfolder. A picker that only accepts empty folders is unusable in
/// practice (every folder on a normal disk has something in it), so the
/// contents are kept and the projects go one level down.
pub fn projects_root_for(picked: &Path) -> PathBuf {
    let named_projects = picked
        .file_name()
        .is_some_and(|name| name.eq_ignore_ascii_case("projects"));
    if named_projects {
        return picked.to_path_buf();
    }
    let empty = fs::read_dir(picked)
        .map(|mut entries| entries.next().is_none())
        .unwrap_or(true);
    if empty {
        picked.to_path_buf()
    } else {
        picked.join("projects")
    }
}

/// `engine` if the page offers it (an empty value means "auto").
fn normalize_engine(engine: &str) -> Option<String> {
    let engine = engine.trim();
    let engine = if engine.is_empty() { "auto" } else { engine };
    ENGINES.contains(&engine).then(|| engine.to_owned())
}

fn default_true() -> bool {
    true
}

#[derive(Deserialize)]
pub struct WriteBody {
    pub ops: Vec<(String, String, Option<Value>)>,
}

#[derive(Deserialize)]
pub struct ClearBody {
    pub stores: Vec<String>,
}

impl DiskStore {
    /// `%FASTEX_PROJECTS_DIR%` (or `%PHITEX_PROJECTS_DIR%`), else
    /// `%USERPROFILE%\Documents\FasTex`, else `$HOME/Documents/FasTex`,
    /// else `./FasTex`.
    pub fn open_default() -> io::Result<Self> {
        if let Some(base) = std::env::var_os("FASTEX_PROJECTS_DIR")
            .or_else(|| std::env::var_os("PHITEX_PROJECTS_DIR"))
        {
            return Self::at(PathBuf::from(base));
        }
        if let Some(root) = load_preference() {
            return Self::at_root(root);
        }
        let base = std::env::var_os("USERPROFILE")
            .or_else(|| std::env::var_os("HOME"))
            .map(|home| PathBuf::from(home).join("Documents").join("FasTex"))
            .unwrap_or_else(|| PathBuf::from("FasTex"));
        Self::at(migrate_legacy_root(base))
    }

    /// The default: `<base>/projects`.
    pub fn at(base: PathBuf) -> io::Result<Self> {
        Self::at_root(base.join("projects"))
    }

    /// An explicit projects root (used by the preference).
    pub fn at_root(root: PathBuf) -> io::Result<Self> {
        fs::create_dir_all(&root)?;
        Ok(Self {
            root: Arc::new(RwLock::new(root)),
        })
    }

    pub fn root(&self) -> PathBuf {
        self.root
            .read()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .clone()
    }

    /// Move every project to `new_root` and remember it as the default.
    /// The target must be empty if it exists.
    pub fn relocate(&self, new_root: PathBuf) -> io::Result<PathBuf> {        let old = self.root();
        if old == new_root {
            save_preference(&new_root)?;
            return Ok(new_root);
        }
        if new_root.starts_with(&old) || old.starts_with(&new_root) {
            return Err(io::Error::new(
                io::ErrorKind::InvalidInput,
                "the new folder must not contain, or be inside, the old one",
            ));
        }
        if new_root.exists() {
            let mut entries = fs::read_dir(&new_root)?;
            if entries.next().is_some() {
                return Err(io::Error::new(
                    io::ErrorKind::AlreadyExists,
                    "choose an empty folder for the projects",
                ));
            }
        } else {
            fs::create_dir_all(&new_root)?;
        }

        if old.exists() {
            match fs::rename(&old, &new_root) {
                Ok(()) => {}
                Err(_) => {
                    copy_dir(&old, &new_root)?;
                    fs::remove_dir_all(&old)?;
                }
            }
        }

        *self
            .root
            .write()
            .unwrap_or_else(std::sync::PoisonError::into_inner) = new_root.clone();
        save_preference(&new_root)?;
        Ok(new_root)
    }

    /// Create a project from files the File menu's Open read from a folder.
    pub fn create_project(
        &self,
        id: &str,
        name: &str,
        main: &str,
        files: BTreeMap<String, String>,
        binaries: BTreeMap<String, Vec<u8>>,
        engine: &str,
    ) -> io::Result<()> {
        let mut file_names = Vec::new();
        let mut file_values = Map::new();
        for (name, text) in files {
            file_names.push(name.clone());
            file_values.insert(name, json!(text));
        }
        let mut binary_names = Vec::new();
        let mut binary_values = Map::new();
        for (name, bytes) in binaries {
            binary_names.push(name.clone());
            binary_values.insert(name, json!(B64.encode(bytes)));
        }
        let now = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_millis())
            .unwrap_or(0);
        let value = json!({
            "id": id,
            "name": name,
            "main": main,
            "engine": engine,
            "updated": now,
            "files": file_values,
            "binaries": binary_values,
        });
        self.write_project(id, &value)?;
        Ok(())
    }

    /// The project's folder (for Tools → Open project folder / Save As).
    pub fn project_path(&self, id: &str) -> io::Result<PathBuf> {
        self.project_dir(id)
    }

    pub fn all(&self, store: &str) -> io::Result<Option<Value>> {
        match store {
            "web.projects" => self.all_projects().map(Some),
            "web.versions" => self.all_versions().map(Some),
            _ => Ok(None),
        }
    }

    pub fn get(&self, store: &str, key: &str) -> io::Result<Option<Value>> {
        match store {
            "web.projects" => self.get_project(key),
            "web.versions" => self.get_version(key),
            _ => Ok(None),
        }
    }

    pub fn write(&self, ops: &[(String, String, Option<Value>)]) -> io::Result<()> {
        for (store, key, value) in ops {
            match store.as_str() {
                "web.projects" => match value {
                    Some(v) => self.write_project(key, v)?,
                    None => self.delete_project(key)?,
                },
                "web.versions" => match value {
                    Some(v) => self.write_version(key, v)?,
                    None => self.delete_version(key)?,
                },
                other => {
                    return Err(io::Error::new(
                        io::ErrorKind::InvalidInput,
                        format!("not a disk store: {other}"),
                    ));
                }
            }
        }
        Ok(())
    }

    pub fn clear(&self, stores: &[String]) -> io::Result<()> {
        for store in stores {
            match store.as_str() {
                "web.projects" => {
                    let root = self.root();
                    if root.exists() {
                        fs::remove_dir_all(&root)?;
                    }
                    fs::create_dir_all(&root)?;
                }
                "web.versions" => self.clear_versions()?,
                _ => {}
            }
        }
        Ok(())
    }

    pub fn project_dir(&self, id: &str) -> io::Result<PathBuf> {
        let id = safe_component(id)
            .ok_or_else(|| io::Error::new(io::ErrorKind::InvalidInput, "bad project id"))?;
        Ok(self.root().join(id))
    }

    /// Whether the LaTeX language service is on (default: yes).
    pub fn lsp_enabled(&self) -> io::Result<bool> {
        Ok(read_preferences().lsp_enabled)
    }

    /// Remember the language-service preference.
    pub fn set_lsp_enabled(&self, on: bool) -> io::Result<()> {
        let mut prefs = read_preferences();
        if prefs.lsp_enabled == on {
            return Ok(());
        }
        prefs.lsp_enabled = on;
        write_preferences(&prefs)
    }

    /// The engine new documents start with ("auto", or a named engine).
    pub fn default_engine(&self) -> String {
        read_preferences().default_engine
    }

    /// Remember the default engine. Only the engines the page offers are
    /// stored; anything else keeps the current value.
    pub fn set_default_engine(&self, engine: &str) -> io::Result<String> {
        let engine = normalize_engine(engine)
            .ok_or_else(|| io::Error::new(io::ErrorKind::InvalidInput, "unknown engine"))?;
        let mut prefs = read_preferences();
        if prefs.default_engine != engine {
            prefs.default_engine = engine.clone();
            write_preferences(&prefs)?;
        }
        Ok(engine)
    }

    fn write_project(&self, key: &str, value: &Value) -> io::Result<()> {
        let dir = self.project_dir(key)?;
        fs::create_dir_all(&dir)?;

        let old = read_meta(&dir).unwrap_or_else(|| json!({}));
        let old_files = names_of(&old, "file_names");
        let old_bins = names_of(&old, "binary_names");
        let old_folders = names_of(&old, "folders");

        // Folders the page lists: an empty one exists only here, so it is
        // made on disk before the files that may go in it.
        let mut folders = BTreeSet::new();
        if let Some(list) = value.get("folders").and_then(Value::as_array) {
            for entry in list {
                let Some(name) = entry.as_str() else { continue };
                let Some(rel) = safe_rel(name) else { continue };
                fs::create_dir_all(dir.join(&rel))?;
                folders.insert(name.to_owned());
            }
        }

        let mut file_names = BTreeSet::new();
        if let Some(files) = value.get("files").and_then(Value::as_object) {
            for (name, text) in files {
                // (the metadata file is never a project file: a page that
                // listed it would otherwise keep writing it over the manifest)
                if name == META {
                    continue;
                }
                let Some(rel) = safe_rel(name) else { continue };
                let Some(text) = text.as_str() else { continue };
                write_file(&dir.join(&rel), text.as_bytes())?;
                file_names.insert(name.clone());
            }
        }

        let mut binary_names = BTreeSet::new();
        if let Some(bins) = value.get("binaries").and_then(Value::as_object) {
            for (name, data) in bins {
                if name == META {
                    continue;
                }
                let Some(rel) = safe_rel(name) else { continue };
                let Some(text) = data.as_str() else { continue };
                let bytes = B64.decode(text).map_err(|e| {
                    io::Error::new(io::ErrorKind::InvalidData, format!("{name}: {e}"))
                })?;
                write_file(&dir.join(&rel), &bytes)?;
                binary_names.insert(name.clone());
            }
        }

        // Remove files the project no longer has, but never the metadata or
        // the versions directory.
        for old in old_files.union(&old_bins) {
            // (a manifest that listed itself must not delete itself here)
            if old == META {
                continue;
            }
            if file_names.contains(old) || binary_names.contains(old) {
                continue;
            }
            if let Some(rel) = safe_rel(old) {
                let _ = fs::remove_file(dir.join(rel));
            }
        }

        // A folder dropped from the list goes too, when nothing is left in it
        // (a folder that still holds files simply stays).
        for gone in old_folders.difference(&folders) {
            if let Some(rel) = safe_rel(gone) {
                let _ = fs::remove_dir(dir.join(rel));
            }
        }
        // Removing a folder's files leaves its directory behind; without this
        // it would come back as an empty folder on the next load.
        prune_empty_dirs(&dir, &dir, &folders);

        let mut meta = value.clone();
        if let Some(obj) = meta.as_object_mut() {
            obj.remove("files");
            obj.remove("binaries");
            obj.insert("file_names".into(), json!(file_names));
            obj.insert("binary_names".into(), json!(binary_names));
            obj.insert("folders".into(), json!(folders));
            if !obj.contains_key("id") {
                obj.insert("id".into(), json!(key));
            }
        }
        write_json(&dir.join(META), &meta)
    }

    fn read_project(&self, id: &str) -> io::Result<Option<Value>> {
        let dir = self.project_dir(id)?;
        let Some(meta) = read_meta(&dir) else {
            return Ok(None);
        };
        let mut value = meta;
        let mut files = Map::new();
        let mut bins = Map::new();
        for name in names_of(&value, "file_names") {
            // (a manifest from before this check listed itself; skip it so it
            // does not come back as an editable text file)
            if name == META {
                continue;
            }
            let Some(rel) = safe_rel(&name) else { continue };
            match fs::read(dir.join(rel)) {
                Ok(bytes) => {
                    if let Ok(text) = String::from_utf8(bytes) {
                        files.insert(name, json!(text));
                    }
                }
                Err(e) if e.kind() == io::ErrorKind::NotFound => {}
                Err(e) => return Err(e),
            }
        }
        for name in names_of(&value, "binary_names") {
            if name == META {
                continue;
            }
            let Some(rel) = safe_rel(&name) else { continue };
            match fs::read(dir.join(rel)) {
                Ok(bytes) => {
                    bins.insert(name, json!(B64.encode(bytes)));
                }
                Err(e) if e.kind() == io::ErrorKind::NotFound => {}
                Err(e) => return Err(e),
            }
        }
        // Files placed on disk outside the app (figures in subfolders, a
        // .bib dropped in by another editor) belong to the project too.
        // project.json is metadata, never a project file.
        let mut extra_files = BTreeMap::new();
        let mut extra_bins = BTreeMap::new();
        if crate::import::walk(&dir, &dir, &mut extra_files, &mut extra_bins).is_ok() {
            extra_files.remove(META);
            extra_bins.remove(META);
            for (name, text) in extra_files {
                files.entry(name).or_insert_with(|| json!(text));
            }
            for (name, bytes) in extra_bins {
                bins.entry(name).or_insert_with(|| json!(B64.encode(bytes)));
            }
        }
        if let Some(obj) = value.as_object_mut() {
            obj.remove("file_names");
            obj.remove("binary_names");
            obj.insert("files".into(), Value::Object(files));
            obj.insert("binaries".into(), Value::Object(bins));
            // (every folder on disk, including the ones with no file in them)
            obj.insert("folders".into(), json!(list_dirs(&dir)));
            obj.entry("id".to_string()).or_insert_with(|| json!(id));
        }
        Ok(Some(value))
    }

    fn get_project(&self, id: &str) -> io::Result<Option<Value>> {
        self.read_project(id)
    }

    fn all_projects(&self) -> io::Result<Value> {
        let mut out = Map::new();
        let root = self.root();
        if root.exists() {
            for ent in fs::read_dir(&root)? {
                let ent = ent?;
                if !ent.file_type()?.is_dir() {
                    continue;
                }
                let id = ent.file_name().to_string_lossy().into_owned();
                if let Some(p) = self.read_project(&id)? {
                    out.insert(id, p);
                }
            }
        }
        Ok(Value::Object(out))
    }

    fn delete_project(&self, id: &str) -> io::Result<()> {
        let dir = self.project_dir(id)?;
        match fs::remove_dir_all(dir) {
            Ok(()) => Ok(()),
            Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(()),
            Err(e) => Err(e),
        }
    }

    fn version_path(&self, project: &str, at: &str) -> io::Result<PathBuf> {
        let dir = self.project_dir(project)?;
        let at = safe_component(at)
            .ok_or_else(|| io::Error::new(io::ErrorKind::InvalidInput, "bad version id"))?;
        Ok(dir.join(PRIVATE).join(VERSIONS).join(format!("{at}.json")))
    }

    fn write_version(&self, key: &str, value: &Value) -> io::Result<()> {
        let project = value
            .get("project")
            .and_then(Value::as_str)
            .or_else(|| key.split_once('/').map(|(p, _)| p))
            .unwrap_or_default()
            .to_owned();
        let at = value
            .get("at")
            .and_then(|v| v.as_u64().map(|n| n.to_string()))
            .or_else(|| key.split_once('/').map(|(_, a)| a.to_owned()))
            .unwrap_or_default();
        let path = self.version_path(&project, &at)?;
        write_json(&path, value)
    }

    fn read_version(&self, project: &str, at: &str) -> io::Result<Option<Value>> {
        let path = self.version_path(project, at)?;
        Ok(read_json(&path))
    }

    fn get_version(&self, key: &str) -> io::Result<Option<Value>> {
        let Some((project, at)) = key.split_once('/') else {
            return Ok(None);
        };
        self.read_version(project, at)
    }

    fn delete_version(&self, key: &str) -> io::Result<()> {
        let Some((project, at)) = key.split_once('/') else {
            return Ok(());
        };
        let path = self.version_path(project, at)?;
        match fs::remove_file(path) {
            Ok(()) => Ok(()),
            Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(()),
            Err(e) => Err(e),
        }
    }

    fn all_versions(&self) -> io::Result<Value> {
        let mut out = Map::new();
        let root = self.root();
        if root.exists() {
            for ent in fs::read_dir(&root)? {
                let ent = ent?;
                if !ent.file_type()?.is_dir() {
                    continue;
                }
                let versions = ent.path().join(PRIVATE).join(VERSIONS);
                let Ok(rd) = fs::read_dir(&versions) else {
                    continue;
                };
                for v in rd {
                    let v = v?;
                    if v.file_type()?.is_file() {
                        if let Some(value) = read_json(&v.path()) {
                            if let Some(id) = value.get("id").and_then(Value::as_str) {
                                out.insert(id.to_owned(), value);
                            }
                        }
                    }
                }
            }
        }
        Ok(Value::Object(out))
    }

    fn clear_versions(&self) -> io::Result<()> {
        let root = self.root();
        if !root.exists() {
            return Ok(());
        }
        for ent in fs::read_dir(&root)? {
            let ent = ent?;
            if !ent.file_type()?.is_dir() {
                continue;
            }
            let versions = ent.path().join(PRIVATE).join(VERSIONS);
            if versions.exists() {
                fs::remove_dir_all(versions)?;
            }
        }
        Ok(())
    }
}

fn names_of(value: &Value, key: &str) -> BTreeSet<String> {
    value
        .get(key)
        .and_then(Value::as_array)
        .map(|a| {
            a.iter()
                .filter_map(Value::as_str)
                .map(str::to_owned)
                .collect()
        })
        .unwrap_or_default()
}

fn read_meta(dir: &Path) -> Option<Value> {
    read_json(&dir.join(META))
}

fn read_json(path: &Path) -> Option<Value> {
    let bytes = fs::read(path).ok()?;
    serde_json::from_slice(&bytes).ok()
}

fn write_json(path: &Path, value: &Value) -> io::Result<()> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent)?;
    }
    let text = serde_json::to_vec_pretty(value)
        .map_err(|e| io::Error::new(io::ErrorKind::InvalidData, e))?;
    fs::write(path, text)
}

fn write_file(path: &Path, bytes: &[u8]) -> io::Result<()> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent)?;
    }
    fs::write(path, bytes)
}

/// A pre-rename install kept its projects under `Documents\PhiTeX`. Move that
/// folder once, so renaming the app does not strand existing projects.
fn migrate_legacy_root(base: PathBuf) -> PathBuf {
    if base.exists() {
        return base;
    }
    let legacy = base.with_file_name("PhiTeX");
    if legacy.is_dir() {
        if fs::rename(&legacy, &base).is_ok() {
            return base;
        }
        return legacy;
    }
    base
}

fn config_path() -> Option<PathBuf> {
    std::env::var_os("APPDATA")
        .or_else(|| std::env::var_os("XDG_CONFIG_HOME"))
        .or_else(|| std::env::var_os("LOCALAPPDATA"))
        .or_else(|| {
            std::env::var_os("HOME")
                .map(|home| PathBuf::from(home).join(".config").into_os_string())
        })
        .map(|base| {
            PathBuf::from(base)
                .join("org.fastex.desktop")
                .join("preferences.json")
        })
}

/// The pre-rename app wrote its preference under `org.phitex.desktop`.
fn legacy_config_path() -> Option<PathBuf> {
    let path = config_path()?;
    let dir = path.parent()?.parent()?;
    Some(dir.join("org.phitex.desktop").join("preferences.json"))
}

fn read_preferences() -> Preferences {
    if let Some(path) = config_path() {
        if let Ok(text) = fs::read_to_string(&path) {
            if let Ok(prefs) = serde_json::from_str(&text) {
                return prefs;
            }
        }
    }
    if let Some(legacy) = legacy_config_path() {
        if let Ok(text) = fs::read_to_string(legacy) {
            if let Ok(prefs) = serde_json::from_str(&text) {
                return prefs;
            }
        }
    }
    Preferences::default()
}

fn load_preference() -> Option<PathBuf> {
    read_preferences().projects_dir.map(PathBuf::from)
}

fn write_preferences(prefs: &Preferences) -> io::Result<()> {
    let Some(path) = config_path() else {
        return Ok(());
    };
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent)?;
    }
    let text = serde_json::to_vec_pretty(prefs)
        .map_err(|e| io::Error::new(io::ErrorKind::InvalidData, e))?;
    fs::write(path, text)
}

fn save_preference(root: &Path) -> io::Result<()> {
    let mut prefs = read_preferences();
    prefs.projects_dir = Some(root.to_string_lossy().into_owned());
    write_preferences(&prefs)
}

fn copy_dir(from: &Path, to: &Path) -> io::Result<()> {
    fs::create_dir_all(to)?;
    for ent in fs::read_dir(from)? {
        let ent = ent?;
        let ft = ent.file_type()?;
        let dest = to.join(ent.file_name());
        if ft.is_dir() {
            copy_dir(&ent.path(), &dest)?;
        } else if ft.is_file() {
            fs::copy(ent.path(), dest)?;
        }
    }
    Ok(())
}

/// Drops the directories left empty, except the ones the project still lists
/// as folders and the versions folder.
fn prune_empty_dirs(root: &Path, dir: &Path, keep: &BTreeSet<String>) {
    let Ok(entries) = fs::read_dir(dir) else { return };
    let mut children = Vec::new();
    for entry in entries.flatten() {
        if !entry.file_type().is_ok_and(|t| t.is_dir()) {
            continue;
        }
        let name = entry.file_name().to_string_lossy().into_owned();
        if name == ".phitex" || name == ".git" {
            continue;
        }
        children.push(entry.path());
    }
    for path in children {
        prune_empty_dirs(root, &path, keep);
        let rel = path.strip_prefix(root).unwrap_or(&path);
        let rel = rel
            .components()
            .map(|c| c.as_os_str().to_string_lossy())
            .collect::<Vec<_>>()
            .join("/");
        if keep.contains(&rel) {
            continue;
        }
        let empty = fs::read_dir(&path).is_ok_and(|mut dir| dir.next().is_none());
        if empty {
            let _ = fs::remove_dir(&path);
        }
    }
}

/// Every folder under a project, relative and `/`-separated, versions aside.
fn list_dirs(root: &Path) -> Vec<String> {
    fn walk(root: &Path, dir: &Path, out: &mut Vec<String>) {
        let Ok(entries) = fs::read_dir(dir) else { return };
        for entry in entries.flatten() {
            if !entry.file_type().is_ok_and(|t| t.is_dir()) {
                continue;
            }
            let name = entry.file_name().to_string_lossy().into_owned();
            if name == ".phitex" || name == ".git" {
                continue;
            }
            let path = entry.path();
            let Ok(rel) = path.strip_prefix(root) else { continue };
            let rel = rel
                .components()
                .map(|c| c.as_os_str().to_string_lossy())
                .collect::<Vec<_>>()
                .join("/");
            if rel.is_empty() {
                continue;
            }
            out.push(rel);
            walk(root, &path, out);
        }
    }
    let mut out = Vec::new();
    walk(root, root, &mut out);
    out.sort();
    out
}

pub(crate) fn safe_component(s: &str) -> Option<String> {
    if s.is_empty()
        || s == "."
        || s == ".."
        || s.len() > 200
        || s.contains('/')
        || s.contains('\\')
        || s.contains(':')
        || s.contains('\0')
    {
        return None;
    }
    Some(s.to_owned())
}

fn safe_rel(s: &str) -> Option<PathBuf> {
    let s = s.replace('\\', "/");
    if s.is_empty() || s.starts_with('/') || s.contains(':') || s.contains('\0') {
        return None;
    }
    let mut out = PathBuf::new();
    for part in s.split('/') {
        if part.is_empty() || part == "." || part == ".." || part.len() > 200 {
            return None;
        }
        out.push(part);
    }
    if out.as_os_str().is_empty() {
        None
    } else {
        Some(out)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// `APPDATA` is one variable for the whole process, so the tests that
    /// point preferences at a temporary tree must not run at the same time.
    static ENV: std::sync::Mutex<()> = std::sync::Mutex::new(());

    #[test]
    fn relocate_moves_projects_and_remembers_root() {
        let _env = ENV.lock().unwrap_or_else(|e| e.into_inner());
        let tmp = std::env::temp_dir().join(format!("fastex-store-test-{}", std::process::id()));
        let _ = fs::remove_dir_all(&tmp);
        let old = tmp.join("old-projects");
        let new = tmp.join("new-projects");
        let config = tmp.join("appdata");
        fs::create_dir_all(old.join("sample-Article")).unwrap();
        fs::write(old.join("sample-Article/main.tex"), "hello").unwrap();

        // Preferences live under %APPDATA%; point that at the test tree.
        std::env::set_var("APPDATA", &config);
        let store = DiskStore::at_root(old.clone()).unwrap();
        let root = store.relocate(new.clone()).unwrap();

        assert_eq!(root, new);
        assert_eq!(
            fs::read_to_string(new.join("sample-Article/main.tex")).unwrap(),
            "hello"
        );
        assert!(!old.exists());
        assert_eq!(load_preference().unwrap(), new);
        assert!(config.join("org.fastex.desktop/preferences.json").exists());

        fs::remove_dir_all(&tmp).ok();
    }

    /// Any folder can be picked: only a folder that already has contents gets
    /// the `projects` level, so the folder's own files are left where they are.
    #[test]
    fn picked_folder_becomes_a_projects_root() {
        let tmp = std::env::temp_dir().join(format!("fastex-pick-test-{}", std::process::id()));
        let _ = fs::remove_dir_all(&tmp);
        fs::create_dir_all(&tmp).unwrap();

        let empty = tmp.join("empty");
        fs::create_dir_all(&empty).unwrap();
        assert_eq!(projects_root_for(&empty), empty);

        let missing = tmp.join("missing");
        assert_eq!(projects_root_for(&missing), missing);

        let full = tmp.join("Desktop");
        fs::create_dir_all(&full).unwrap();
        fs::write(full.join("notes.txt"), "x").unwrap();
        assert_eq!(projects_root_for(&full), full.join("projects"));

        // A folder already named `projects` is the root itself, even with
        // contents, so re-picking the current location is a no-op move.
        let named = tmp.join("projects");
        fs::create_dir_all(named.join("sample-Article")).unwrap();
        assert_eq!(projects_root_for(&named), named);

        fs::remove_dir_all(&tmp).ok();
    }

    /// Moving into a chosen folder keeps that folder's other files.
    #[test]
    fn relocate_into_a_non_empty_folder_keeps_its_files() {
        let _env = ENV.lock().unwrap_or_else(|e| e.into_inner());
        let tmp = std::env::temp_dir().join(format!("fastex-pick-move-{}", std::process::id()));
        let _ = fs::remove_dir_all(&tmp);
        let old = tmp.join("Documents/FasTex/projects");
        let config = tmp.join("appdata");
        fs::create_dir_all(old.join("p1")).unwrap();
        fs::write(old.join("p1/main.tex"), "body").unwrap();

        let picked = tmp.join("work");
        fs::create_dir_all(&picked).unwrap();
        fs::write(picked.join("todo.md"), "keep me").unwrap();

        std::env::set_var("APPDATA", &config);
        let store = DiskStore::at_root(old.clone()).unwrap();
        let root = store.relocate(projects_root_for(&picked)).unwrap();

        assert_eq!(root, picked.join("projects"));
        assert_eq!(
            fs::read_to_string(root.join("p1/main.tex")).unwrap(),
            "body"
        );
        assert_eq!(
            fs::read_to_string(picked.join("todo.md")).unwrap(),
            "keep me"
        );

        fs::remove_dir_all(&tmp).ok();
    }
}
