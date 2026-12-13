//! Puts a theme on the real desktop. This file is the same on every system; `macos.rs` holds what
//! differs. Windows needs its own version of that file (a window parented to WorkerW).
//!
//! Each screen gets a `wallpaper-N` window behind the desktop icons. The main screen also gets a
//! see-through `widgets` window just above the icons and a `companion` window above everything. Both
//! ignore the mouse except over something that can be clicked.

#[cfg(target_os = "macos")]
#[path = "macos.rs"]
mod system;
#[cfg(not(target_os = "macos"))]
#[path = "unsupported.rs"]
mod system;

use crate::api::Studio;
use serde_json::{json, Value};
use std::{
    sync::{
        atomic::{AtomicBool, AtomicU64, Ordering},
        Arc,
    },
    time::Duration,
};
use tauri::{AppHandle, Emitter, Manager, WebviewUrl, WebviewWindow, WebviewWindowBuilder};

pub const SETTING: &str = "desktopTheme";
pub const MUTED: &str = "muted";
const COMPANION: &str = "companion";
const WIDGETS: &str = "widgets";

#[derive(Debug, Clone, Copy, PartialEq)]
enum Layer {
    Wallpaper,
    Widgets,
    Companion,
}

impl Layer {
    fn of(label: &str) -> Option<Self> {
        match label {
            WIDGETS => Some(Self::Widgets),
            COMPANION => Some(Self::Companion),
            _ => label.starts_with("wallpaper-").then_some(Self::Wallpaper),
        }
    }
}

#[derive(Default)]
pub struct Desktop {
    on: AtomicBool,
    /// The screen is off, so nobody wants to hear the theme.
    asleep: AtomicBool,
    /// Changes whenever the windows are rebuilt, which ends the previous cursor thread.
    generation: AtomicU64,
}

#[derive(Debug, Clone, Copy, PartialEq)]
struct Screen {
    x: f64,
    y: f64,
    width: f64,
    height: f64,
    /// Space below the Dock's top edge, where a companion shouldn't stand.
    floor: f64,
    /// Height of the menu bar.
    top: f64,
    main: bool,
}

fn screens(app: &AppHandle) -> tauri::Result<Vec<Screen>> {
    let main = app.primary_monitor()?.map(|m| *m.position());
    Ok(app
        .available_monitors()?
        .iter()
        .map(|m| {
            let s = m.scale_factor();
            let (p, d, area) = (m.position().to_logical::<f64>(s), m.size().to_logical::<f64>(s), m.work_area());
            let bottom = area.position.to_logical::<f64>(s).y + area.size.to_logical::<f64>(s).height;
            Screen { x: p.x, y: p.y, width: d.width, height: d.height, floor: (p.y + d.height - bottom).max(0.0), top: (area.position.to_logical::<f64>(s).y - p.y).max(0.0), main: Some(*m.position()) == main }
        })
        .collect())
}

pub fn is_on(app: &AppHandle) -> bool {
    app.state::<Desktop>().on.load(Ordering::Relaxed)
}

fn state(app: &AppHandle) -> Value {
    let theme = is_on(app).then(|| app.state::<Arc<Studio>>().setting(SETTING)).flatten();
    json!({ "supported": system::SUPPORTED, "themeId": theme, "muted": muted(app), "asleep": app.state::<Desktop>().asleep.load(Ordering::Relaxed) })
}

pub fn muted(app: &AppHandle) -> bool {
    app.state::<Arc<Studio>>().setting(MUTED).is_some()
}

/// Tells every window that the desktop, a theme or a character changed.
pub fn announce(app: &AppHandle) {
    app.emit("desktop-changed", state(app)).ok();
}

fn windows(app: &AppHandle) -> Vec<WebviewWindow> {
    app.webview_windows().into_iter().filter(|(l, _)| Layer::of(l).is_some()).map(|w| w.1).collect()
}

fn open(app: &AppHandle, label: &str, s: &Screen) -> tauri::Result<WebviewWindow> {
    let layer = Layer::of(label).unwrap_or(Layer::Wallpaper);
    let w = WebviewWindowBuilder::new(app, label, WebviewUrl::App(format!("index.html#floor={}&top={}", s.floor, s.top).into()))
        .title("Desktop theme")
        .position(s.x, s.y)
        .inner_size(s.width, s.height)
        .decorations(false)
        .resizable(false)
        .shadow(false)
        .skip_taskbar(true)
        .focused(false)
        .focusable(false)
        .accept_first_mouse(true)
        .transparent(layer != Layer::Wallpaper)
        .visible(false)
        .build()?;
    w.set_ignore_cursor_events(true)?;
    let (window, screen) = (w.clone(), *s);
    app.run_on_main_thread(move || system::place(&window, screen.x, screen.y, screen.width, screen.height, layer))?;
    Ok(w)
}

fn build(app: &AppHandle) -> tauri::Result<Vec<Screen>> {
    for w in windows(app) {
        w.destroy()?;
    }
    // Closing finishes later on the main thread, and a name can't be reused until it has.
    for _ in 0..100 {
        if windows(app).is_empty() {
            break;
        }
        std::thread::sleep(Duration::from_millis(20));
    }
    let all = screens(app)?;
    for (i, s) in all.iter().enumerate() {
        open(app, &format!("wallpaper-{i}"), s)?;
        if s.main {
            open(app, WIDGETS, s)?;
            open(app, COMPANION, s)?;
        }
    }
    Ok(all)
}

pub fn show(app: &AppHandle, theme_id: &str) -> Result<(), String> {
    if !system::SUPPORTED {
        return Err("Desktop themes only work on a Mac so far".into());
    }
    app.state::<Arc<Studio>>().set_setting(SETTING, Some(theme_id)).map_err(|e| format!("{e:#}"))?;
    let desktop = app.state::<Desktop>();
    if !desktop.on.swap(true, Ordering::SeqCst) {
        let built = build(app).map_err(|e| {
            desktop.on.store(false, Ordering::SeqCst);
            e.to_string()
        })?;
        let generation = desktop.generation.fetch_add(1, Ordering::SeqCst) + 1;
        follow(app.clone(), built, generation);
    }
    announce(app);
    Ok(())
}

pub fn hide(app: &AppHandle) {
    let desktop = app.state::<Desktop>();
    desktop.on.store(false, Ordering::SeqCst);
    desktop.generation.fetch_add(1, Ordering::SeqCst);
    for w in windows(app) {
        w.destroy().ok();
    }
    app.state::<Arc<Studio>>().set_setting(SETTING, None).ok();
    announce(app);
}

/// Sends the cursor to the desktop windows, which can't receive it themselves from behind the
/// icons, and rebuilds them when a screen is added, removed or resized.
fn follow(app: AppHandle, mut built: Vec<Screen>, generation: u64) {
    std::thread::spawn(move || {
        let mut last = (f64::NAN, f64::NAN);
        let mut tick = 0u32;
        while app.state::<Desktop>().generation.load(Ordering::SeqCst) == generation {
            let at = system::cursor();
            if at != last {
                last = at;
                for (i, s) in built.iter().enumerate() {
                    let local = [at.0 - s.x, at.1 - s.y];
                    app.emit_to(format!("wallpaper-{i}"), "cursor", local).ok();
                    if s.main {
                        app.emit_to(COMPANION, "cursor", local).ok();
                        app.emit_to(WIDGETS, "cursor", local).ok();
                    }
                }
            }
            tick += 1;
            if tick % 30 == 0 {
                let asleep = system::asleep();
                if app.state::<Desktop>().asleep.swap(asleep, Ordering::Relaxed) != asleep {
                    announce(&app);
                }
            }
            if tick % 60 == 0 && screens(&app).is_ok_and(|now| !now.is_empty() && now != built) {
                match build(&app) {
                    Ok(now) => built = now,
                    Err(e) => eprintln!("Couldn't rebuild the desktop: {e}"),
                }
            }
            // The windows ease toward the cursor on their own, so 30 times a second looks the same as 60.
            std::thread::sleep(Duration::from_millis(33));
        }
    });
}

#[tauri::command]
pub async fn desktop_state(app: AppHandle) -> Value {
    state(&app)
}

#[tauri::command]
pub async fn desktop_show(app: AppHandle, theme_id: String) -> Result<(), String> {
    show(&app, &theme_id)
}

#[tauri::command]
pub async fn desktop_hide(app: AppHandle) {
    hide(&app);
}

/// A picture of part of the studio's own window, in CSS pixels. Nothing outside the window can be seen.
#[tauri::command]
pub async fn picture_of(window: WebviewWindow, x: f64, y: f64, width: f64, height: f64) -> Result<String, String> {
    if window.label() != "main" {
        return Err("Only the studio can do this".into());
    }
    let (send, wait) = std::sync::mpsc::channel();
    window.with_webview(move |w| system::picture(w, [x, y, width, height], send)).map_err(|e| e.to_string())?;
    tauri::async_runtime::spawn_blocking(move || wait.recv_timeout(Duration::from_secs(10)).map_err(|_| "The preview couldn't be captured".to_string())?)
        .await
        .map_err(|e| e.to_string())?
}

/// Whether the companion walks in front of other windows or behind them, on the desktop.
#[tauri::command]
pub async fn desktop_front(app: AppHandle, window: WebviewWindow, front: bool) -> Result<(), String> {
    if window.label() != COMPANION {
        return Err("Only the companion can do this".into());
    }
    app.run_on_main_thread(move || system::raise(&window, front)).map_err(|e| e.to_string())
}

/// The companion and widgets ask for the mouse while the cursor is over them, and give it back after.
#[tauri::command]
pub async fn desktop_grab(window: WebviewWindow, on: bool) -> Result<(), String> {
    if ![COMPANION, WIDGETS].contains(&window.label()) {
        return Err("Only the companion and widgets can do this".into());
    }
    window.set_ignore_cursor_events(!on).map_err(|e| e.to_string())
}
