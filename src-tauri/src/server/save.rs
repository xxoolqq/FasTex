//! "Save as" for the page: a native file dialog, then the bytes to disk.
//! The page posts the text (or base64 for PDF/ZIP) as JSON, since JSON
//! cannot carry raw bytes.

use std::fs;
use std::io;
use std::path::Path;

use serde::Deserialize;
use tiny_http::Method;

use super::{json_response, read_body};

#[derive(Deserialize)]
pub struct SaveTex {
    name: String,
    text: String,
}

#[derive(Deserialize)]
struct SaveBinary {
    name: String,
    /// The file's bytes, base64-encoded (JSON cannot carry raw bytes).
    data: String,
}

pub fn save_as_tex(mut request: tiny_http::Request) -> io::Result<()> {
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

pub enum SaveKind {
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

pub fn save_binary(mut request: tiny_http::Request, kind: SaveKind) -> io::Result<()> {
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
