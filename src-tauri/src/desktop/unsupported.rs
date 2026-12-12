use tauri::WebviewWindow;

pub const SUPPORTED: bool = false;

pub fn place(_: &WebviewWindow, _: f64, _: f64, _: f64, _: f64, _: bool) {}

pub fn cursor() -> (f64, f64) {
    (0.0, 0.0)
}
