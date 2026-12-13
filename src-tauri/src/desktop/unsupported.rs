use super::{power::Area, Layer, News};
use tauri::WebviewWindow;

pub const SUPPORTED: bool = false;

pub fn place(_: &WebviewWindow, _: f64, _: f64, _: f64, _: f64, _: Layer) {}

pub fn cursor() -> (f64, f64) {
    (0.0, 0.0)
}

pub fn asleep() -> bool {
    false
}

pub fn locked() -> bool {
    false
}

pub fn low_power() -> bool {
    false
}

pub fn on_battery() -> bool {
    false
}

pub fn windows() -> Vec<Area> {
    vec![]
}

pub fn seen(_: &WebviewWindow) -> bool {
    true
}

pub fn listen(_: fn(News)) {}

pub fn mouse(_: bool, _: bool, _: fn(News)) {}

pub fn raise(_: &WebviewWindow, _: bool) {}

pub fn picture(_: tauri::webview::PlatformWebview, _: [f64; 4], send: std::sync::mpsc::Sender<Result<String, String>>) {
    send.send(Err("Not on this system yet".into())).ok();
}
