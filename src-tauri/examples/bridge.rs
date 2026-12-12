//! Development only: serves the real native API to an ordinary browser on localhost, so the
//! UI can be inspected and tested without the desktop shell. Never part of the shipped app.
//! Usage: cargo run --example bridge -- <library-dir>

use std::{fs, path::PathBuf, sync::Arc};
use studio_core::api::Studio;
use tiny_http::{Header, Method, Response, Server};

fn header(k: &str, v: &str) -> Header {
    Header::from_bytes(k, v).unwrap()
}

fn main() {
    let root = std::env::args().nth(1).map(PathBuf::from).unwrap_or_else(|| ".dev-library".into());
    fs::create_dir_all(root.join("incoming")).unwrap();
    let root = root.canonicalize().unwrap();
    let studio = Studio::open(&root).unwrap();
    let server = Arc::new(Server::http("127.0.0.1:1421").unwrap());
    println!("bridge on 1421, library {}", root.display());
    for mut rq in server.incoming_requests() {
        let cors = header("Access-Control-Allow-Origin", "http://localhost:1420");
        let mut body = vec![];
        rq.as_reader().read_to_end(&mut body).ok();
        let url = rq.url().to_string();
        let (code, data) = if *rq.method() == Method::Options {
            (204, vec![])
        } else if let Some(name) = url.strip_prefix("/upload/") {
            let path = root.join("incoming").join(name.replace(['/', '\\'], "_").replace("%20", " "));
            fs::write(&path, body).unwrap();
            (200, serde_json::to_vec(&path).unwrap())
        } else if let Some(rel) = url.strip_prefix("/file/") {
            match root.join(rel).canonicalize() {
                Ok(p) if p.starts_with(&root) => (200, fs::read(p).unwrap_or_default()),
                _ => (404, vec![]),
            }
        } else {
            let result = serde_json::from_slice(&body)
                .map_err(anyhow::Error::from)
                .and_then(|r| studio.handle(r));
            match result {
                Ok(v) => (200, v.to_string().into_bytes()),
                Err(e) => (400, format!("{e:#}").into_bytes()),
            }
        };
        let mut res = Response::from_data(data).with_status_code(code).with_header(cors)
            .with_header(header("Access-Control-Allow-Headers", "*"));
        if url.contains(".mp4") { res.add_header(header("Content-Type", "video/mp4")); }
        rq.respond(res).ok();
    }
}
