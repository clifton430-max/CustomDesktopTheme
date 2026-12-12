use super::Layer;
use tauri::WebviewWindow;

pub const SUPPORTED: bool = false;

pub fn place(_: &WebviewWindow, _: f64, _: f64, _: f64, _: f64, _: Layer) {}

pub fn cursor() -> (f64, f64) {
    (0.0, 0.0)
}

pub fn asleep() -> bool {
    false
}

pub fn raise(_: &WebviewWindow, _: bool) {}
