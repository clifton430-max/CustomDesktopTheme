//! Puts a theme on the real desktop. This file is the same on every system; `macos.rs` holds what
//! differs, and `power.rs` the rules for resting while nobody can see the desktop.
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

pub mod power;

use crate::api::Studio;
use power::{Area, Phase, Settings, Sight, Watch};
use serde::Serialize;
use serde_json::{json, Value};
use std::{
    collections::{BTreeMap, HashMap, HashSet},
    sync::{
        atomic::{AtomicBool, AtomicU64, Ordering},
        Arc, Condvar, Mutex, MutexGuard, OnceLock,
    },
    time::{Duration, Instant},
};
use tauri::{AppHandle, Emitter, Manager, WebviewUrl, WebviewWindow, WebviewWindowBuilder};

pub const SETTING: &str = "desktopTheme";
pub const MUTED: &str = "muted";
pub const POWER: &str = "power";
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
    /// Changes whenever the theme goes on or off, which ends the previous `follow` thread.
    generation: AtomicU64,
    /// Windows macOS says nobody can see any part of.
    unseen: Mutex<HashSet<String>>,
    /// Where the widgets and the character are in their windows, so only those spots have to be covered.
    areas: Mutex<HashMap<String, Vec<Area>>>,
    /// The character stands behind other windows instead of in front of them.
    behind: AtomicBool,
    rest: Mutex<Rest>,
}

/// What every window should be doing.
#[derive(Debug, Clone, PartialEq, Default, Serialize)]
pub struct Rest {
    phases: BTreeMap<String, Phase>,
    saving: bool,
    settings: Settings,
}

fn lock<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|e| e.into_inner())
}

/// Something macOS reported.
#[derive(Debug, Clone, Copy, PartialEq)]
enum News {
    /// A window became visible or stopped being visible.
    Seen,
    /// Other apps' windows may have changed.
    Windows,
    Drag,
    Mouse,
    /// A screen was added, removed or resized.
    Screens,
    /// The screen locked, unlocked, went off or came on.
    Screen,
    Saver(bool),
    Sleep,
    Wake,
    /// Battery, mains or Low Power Mode, and changed settings.
    Power,
}

/// News that `follow` hasn't dealt with yet.
#[derive(Default)]
struct Mail {
    mouse: bool,
    drag: bool,
    check: bool,
    screens: bool,
    settings: bool,
    /// The screen saver runs, or the Mac is going to sleep.
    away: bool,
}
static MAIL: Mutex<Mail> = Mutex::new(Mail { mouse: false, drag: false, check: false, screens: false, settings: false, away: false });
static BELL: Condvar = Condvar::new();
static APP: OnceLock<AppHandle> = OnceLock::new();

fn tell(news: News) {
    if news == News::Seen {
        // Told on the main thread, the only place where windows may be asked.
        if let Some(app) = APP.get() {
            *lock(&app.state::<Desktop>().unseen) = windows(app).iter().filter(|w| !system::seen(w)).map(|w| w.label().to_string()).collect();
        }
    }
    let mut mail = lock(&MAIL);
    let ring = match news {
        News::Mouse => !std::mem::replace(&mut mail.mouse, true),
        News::Drag => {
            mail.mouse = true;
            !std::mem::replace(&mut mail.drag, true)
        }
        _ => {
            match news {
                News::Screens => mail.screens = true,
                News::Power => mail.settings = true,
                News::Saver(on) => mail.away = on,
                News::Sleep => mail.away = true,
                // Someone is using the Mac, whatever was reported before.
                News::Wake | News::Windows => mail.away = false,
                _ => {}
            }
            mail.check = true;
            true
        }
    };
    if ring {
        BELL.notify_all();
    }
}

/// Called once at the start.
pub fn listen(app: &AppHandle) {
    if APP.set(app.clone()).is_ok() {
        system::listen(tell);
    }
}

/// The settings for resting changed.
pub fn power_changed() {
    tell(News::Power);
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
    /// Without the menu bar and the Dock, from the same corner as `x` and `y`.
    work: Area,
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
            let (corner, free) = (area.position.to_logical::<f64>(s), area.size.to_logical::<f64>(s));
            let bottom = corner.y + free.height;
            Screen { work: [corner.x, corner.y, free.width, free.height], x: p.x, y: p.y, width: d.width, height: d.height, floor: (p.y + d.height - bottom).max(0.0), top: (corner.y - p.y).max(0.0), main: Some(*m.position()) == main }
        })
        .collect())
}

pub fn is_on(app: &AppHandle) -> bool {
    app.state::<Desktop>().on.load(Ordering::Relaxed)
}

fn state(app: &AppHandle) -> Value {
    let theme = is_on(app).then(|| app.state::<Arc<Studio>>().setting(SETTING)).flatten();
    json!({ "supported": system::SUPPORTED, "themeId": theme, "muted": muted(app), "asleep": app.state::<Desktop>().asleep.load(Ordering::Relaxed), "rest": *lock(&app.state::<Desktop>().rest) })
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
    lock(&app.state::<Desktop>().unseen).clear();
    lock(&app.state::<Desktop>().areas).clear();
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
    tell(News::Power);
    for w in windows(app) {
        w.destroy().ok();
    }
    *lock(&desktop.rest) = Rest::default();
    app.state::<Arc<Studio>>().set_setting(SETTING, None).ok();
    announce(app);
}

/// The windows ease toward the cursor on their own, so 30 times a second looks the same as 60.
const CURSOR: Duration = Duration::from_millis(33);
/// Closing, hiding and resizing windows is animated, so look again until it has finished.
const SETTLING: Duration = Duration::from_millis(1300);
const LOOK_AGAIN: Duration = Duration::from_millis(250);

/// Looks after the desktop while a theme is on it: passes on the cursor, which the windows can't
/// receive themselves from behind the icons, tells them when to rest, and rebuilds them when a
/// screen changes. It sleeps until macOS reports something.
fn follow(app: AppHandle, mut built: Vec<Screen>, generation: u64) {
    std::thread::spawn(move || {
        let desktop = app.state::<Desktop>();
        let current = || desktop.generation.load(Ordering::SeqCst) == generation;
        let started = Instant::now();
        let mut watch = Watch::default();
        let mut settings = read_settings(&app);
        let (mut battery, mut low) = (system::on_battery(), system::low_power());
        let mut last = (f64::NAN, f64::NAN);
        let (mut cursor_due, mut check_due) = (started, started);
        let mut settled = started + SETTLING;
        let mut rebuild: Option<Instant> = None;
        listen_to_mouse(&app, true);
        loop {
            let (moved, away) = {
                let mut mail = lock(&MAIL);
                loop {
                    let now = Instant::now();
                    if mail.settings || mail.check || mail.screens || mail.drag || now >= check_due || rebuild.is_some_and(|t| now >= t) || (mail.mouse && now >= cursor_due) || !current() {
                        break;
                    }
                    let mut until = rebuild.map_or(check_due, |t| t.min(check_due));
                    if mail.mouse {
                        until = until.min(cursor_due);
                    }
                    mail = BELL.wait_timeout(mail, until.saturating_duration_since(now)).unwrap_or_else(|e| e.into_inner()).0;
                }
                let now = Instant::now();
                if std::mem::take(&mut mail.settings) {
                    (settings, battery, low) = (read_settings(&app), system::on_battery(), system::low_power());
                    check_due = now;
                }
                if std::mem::take(&mut mail.screens) {
                    // Several changes arrive together when a screen is plugged in.
                    rebuild = Some(now + Duration::from_millis(700));
                }
                if std::mem::take(&mut mail.check) {
                    check_due = now;
                    settled = now + SETTLING;
                }
                if std::mem::take(&mut mail.drag) {
                    check_due = check_due.min(now + LOOK_AGAIN);
                }
                let moved = mail.mouse && now >= cursor_due;
                if moved {
                    mail.mouse = false;
                }
                (moved, mail.away)
            };
            if !current() {
                // A newer thread may already be listening, and then the mouse is its business.
                if !desktop.on.load(Ordering::SeqCst) {
                    let quiet = app.clone();
                    app.run_on_main_thread(move || {
                        if !quiet.state::<Desktop>().on.load(Ordering::SeqCst) {
                            system::mouse(false, false, tell);
                        }
                    })
                    .ok();
                }
                return;
            }
            let now = Instant::now();

            if moved {
                cursor_due = now + CURSOR;
                let at = system::cursor();
                if at != last {
                    last = at;
                    pass_cursor(&app, &built, &settings, at);
                }
            }

            if rebuild.is_some_and(|t| now >= t) {
                rebuild = None;
                if screens(&app).is_ok_and(|s| !s.is_empty() && s != built) {
                    match build(&app) {
                        Ok(now) => built = now,
                        Err(e) => eprintln!("Couldn't rebuild the desktop: {e}"),
                    }
                    (watch, check_due) = (Watch::default(), now);
                }
            }

            if now >= check_due {
                let asleep = system::asleep();
                if desktop.asleep.swap(asleep, Ordering::Relaxed) != asleep {
                    announce(&app);
                }
                let gone = asleep || away || system::locked();
                let sights = look(&desktop, &built, &settings, gone);
                // Most changes are reported. This catches the few that aren't, like closing a window with the keyboard.
                let mut next: f64 = if gone { 30.0 } else if !settings.enabled { 60.0 } else { 3.0 };
                let mut rest = Rest { phases: BTreeMap::new(), saving: settings.saving(battery, low), settings: settings.clone() };
                for (label, sight) in sights {
                    let (phase, left) = watch.phase(&settings, &label, sight, started.elapsed());
                    if phase != Phase::Live && !gone {
                        next = next.min(1.0);
                    }
                    next = left.map_or(next, |l| next.min(l.as_secs_f64() + 0.01));
                    rest.phases.insert(label, phase);
                }
                check_due = now + Duration::from_secs_f64(next).min(if now < settled { LOOK_AGAIN } else { Duration::MAX });
                let mut known = lock(&desktop.rest);
                if *known != rest {
                    *known = rest.clone();
                    drop(known);
                    app.emit("power", &rest).ok();
                    let watching = !gone && rest.phases.keys().any(|l| wants_cursor(&rest, &settings, l));
                    listen_to_mouse(&app, watching);
                    if watching {
                        // It may have moved far while nobody was following it.
                        last = (f64::NAN, f64::NAN);
                        lock(&MAIL).mouse = true;
                    }
                }
            }
        }
    });
}

fn read_settings(app: &AppHandle) -> Settings {
    Settings::read(app.state::<Arc<Studio>>().setting(POWER).as_deref())
}

fn listen_to_mouse(app: &AppHandle, moves: bool) {
    app.run_on_main_thread(move || system::mouse(true, moves, tell)).ok();
}

/// A window that rests has no use for the cursor, unless its main part was told never to rest.
fn wants_cursor(rest: &Rest, s: &Settings, label: &str) -> bool {
    let rests = match Layer::of(label) {
        Some(Layer::Wallpaper) => s.wallpaper,
        Some(Layer::Widgets) => s.widgets,
        _ => s.character,
    };
    !rests || rest.phases.get(label).is_none_or(|p| *p == Phase::Live)
}

fn pass_cursor(app: &AppHandle, built: &[Screen], settings: &Settings, at: (f64, f64)) {
    let rest = lock(&app.state::<Desktop>().rest).clone();
    let send = |label: &str, s: &Screen| {
        if wants_cursor(&rest, settings, label) {
            app.emit_to(label, "cursor", [at.0 - s.x, at.1 - s.y]).ok();
        }
    };
    for (i, s) in built.iter().enumerate() {
        send(&format!("wallpaper-{i}"), s);
        if s.main {
            send(COMPANION, s);
            send(WIDGETS, s);
        }
    }
}

/// Which desktop windows can be seen right now.
fn look(desktop: &Desktop, built: &[Screen], settings: &Settings, gone: bool) -> Vec<(String, Sight)> {
    // Asking costs a fifth of a millisecond, but nothing at all is better while the screen is off.
    let others = if gone || !settings.enabled { vec![] } else { system::windows() };
    let (unseen, areas) = (lock(&desktop.unseen).clone(), lock(&desktop.areas).clone());
    let behind = desktop.behind.load(Ordering::Relaxed);
    let names: Vec<String> = (0..built.len()).map(|i| format!("wallpaper-{i}")).collect();
    // A window that fills the screen often stops a pixel or two short of its edges.
    let enough = (settings.cover / 100.0).min(0.995);
    // "Completely" means the strip around the Dock as well. The menu bar is see-through everywhere, so it never counts.
    let ground = |s: &Screen| if settings.cover < 100.0 { s.work } else { [s.x, s.y + s.top, s.width, s.height - s.top] };
    let fills = |s: &Screen| others.iter().any(|w| w[0] <= s.x && w[1] <= s.y + s.top && w[0] + w[2] >= s.x + s.width && w[1] + w[3] >= s.y + s.height);
    let everywhere = settings.fullscreen && built.iter().zip(&names).any(|(s, n)| unseen.contains(n) && fills(s));
    let sight = |label: &str, covered: bool| {
        if gone {
            Sight::Gone
        } else if covered || everywhere || unseen.contains(label) {
            Sight::Covered
        } else {
            Sight::Clear
        }
    };
    let mut all = vec![];
    for (s, name) in built.iter().zip(names) {
        let wallpaper = power::covered(ground(s), &others) >= enough;
        all.push((name.clone(), sight(&name, wallpaper)));
        if s.main {
            for label in [WIDGETS, COMPANION] {
                let spots = areas.get(label).filter(|a| !a.is_empty());
                let hidden = spots.map_or(wallpaper, |a| a.iter().all(|a| power::covered([a[0] + s.x, a[1] + s.y, a[2], a[3]], &others) >= enough));
                all.push((label.into(), sight(label, hidden && (label == WIDGETS || behind))));
            }
        }
    }
    all
}

/// The widgets and the character say where they are, measured from the window's corner.
#[tauri::command]
pub async fn desktop_areas(app: AppHandle, window: WebviewWindow, areas: Vec<Area>) -> Result<(), String> {
    if ![COMPANION, WIDGETS].contains(&window.label()) || areas.len() > 200 {
        return Err("Only the companion and widgets can do this".into());
    }
    let old = lock(&app.state::<Desktop>().areas).insert(window.label().into(), areas.clone());
    if old.as_ref() != Some(&areas) {
        let mut mail = lock(&MAIL);
        mail.drag = true; // look soon, without hurry
        BELL.notify_all();
    }
    Ok(())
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
    app.state::<Desktop>().behind.store(!front, Ordering::Relaxed);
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
