//! Build-time checks for the desktop shell.
//!
//! The menus are defined once, in `desktop/chrome/menus.json` (the page draws them),
//! and handled in `src/menu.rs`. Nothing in Rust ties the two together by
//! type, so this script does: a menu item without an arm, or an arm without
//! a menu item, fails the build instead of becoming a dead entry or an
//! unreachable handler.

use std::env;
use std::fs;
use std::path::Path;

fn main() {
    tauri_build::build();

    let manifest = env::var("CARGO_MANIFEST_DIR").unwrap();
    let manifest = Path::new(&manifest);
    let menus_path = manifest.join("../desktop/chrome/menus.json");
    let menu_rs_path = manifest.join("src/menu.rs");
    println!("cargo:rerun-if-changed={}", menus_path.display());
    println!("cargo:rerun-if-changed={}", menu_rs_path.display());

    let menus: serde_json::Value =
        serde_json::from_str(&fs::read_to_string(&menus_path).unwrap()).expect("menus.json");
    let defined: Vec<String> = menus["menus"]
        .as_array()
        .expect("menus.json: \"menus\" must be an array")
        .iter()
        .flat_map(|menu| menu["items"].as_array().cloned().unwrap_or_default())
        .filter_map(|item| item["id"].as_str().map(str::to_owned))
        .collect();

    let source = fs::read_to_string(&menu_rs_path).expect("src/menu.rs");
    let handled: Vec<String> = source
        .lines()
        .filter_map(|line| {
            let line = line.trim_start();
            let line = line.strip_prefix('"')?;
            let (id, _) = line.split_once("\" =>")?;
            Some(id.to_owned())
        })
        .collect();

    let mut problems = Vec::new();
    for id in &defined {
        if !handled.contains(id) {
            problems.push(format!(
                "menu item \"{id}\" is in desktop/chrome/menus.json but has no arm in src/menu.rs"
            ));
        }
    }
    for id in &handled {
        if !defined.contains(id) {
            problems.push(format!(
                "menu arm \"{id}\" in src/menu.rs has no item in desktop/chrome/menus.json"
            ));
        }
    }
    if !problems.is_empty() {
        panic!("menus out of sync:\n  {}", problems.join("\n  "));
    }
}
