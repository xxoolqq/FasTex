//! The project store over HTTP: the web page's `KeyValue` interface (the
//! upstream code only sees get / all / write / clear), served from disk by
//! `crate::store` instead of IndexedDB.

use std::io;
use std::sync::Arc;

use tiny_http::Method;

use super::{json_response, percent_decode, read_body};
use crate::store::{ClearBody, DiskStore, WriteBody};

pub fn handle(mut request: tiny_http::Request, store: &Arc<DiskStore>, path: &str) -> io::Result<()> {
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
