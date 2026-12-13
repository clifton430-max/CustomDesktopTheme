//! Native side of the studio. `api` and `desktop` are the only entry points the UI uses. Everything
//! except `desktop` and this file is free of Tauri types, so it can be tested headless.

pub mod ai;
pub mod analysis;
pub mod api;
pub mod archive;
pub mod aseprite;
pub mod awake;
pub mod color;
pub mod desktop;
pub mod icons;
pub mod live;
pub mod media;
pub mod skillfile;
pub mod sprite;
pub mod store;
#[cfg(target_os = "macos")]
mod turns;

use api::{Request, Studio};
use desktop::Desktop;
use std::sync::Arc;
use store::Shelf;
use tauri::{
    menu::{CheckMenuItem, Menu, MenuItem},
    tray::TrayIconBuilder,
    AppHandle, Emitter, Manager, RunEvent, WindowEvent,
};
use tauri_plugin_autostart::MacosLauncher;

/// Passed when the computer starts the app at login: restore the desktop, skip the studio window.
const BACKGROUND: &str = "--background";

/// Everything except the desktop itself. Work runs on a blocking thread so the UI never stalls.
#[tauri::command]
async fn studio(
    app: AppHandle,
    state: tauri::State<'_, Arc<Studio>>,
    request: Request,
) -> Result<serde_json::Value, String> {
    let studio = state.inner().clone();
    // Skills, memories and records don't change what the desktop shows.
    let changed = matches!(request, Request::SaveRecord { shelf: Shelf::Themes | Shelf::Characters, .. } | Request::DeleteRecord { shelf: Shelf::Themes | Shelf::Characters, .. });
    let todos = matches!(request, Request::Todos { change: Some(_) });
    let power = matches!(&request, Request::SetSetting { key, .. } if key == desktop::POWER);
    // Keeps macOS from slowing this down or pausing it while the studio is in the background.
    let awake = request.is_work().then(|| awake::Awake::new(false));
    let signing_in = matches!(request, Request::AiSignIn);
    let gone = match &request {
        Request::DeleteRecord { id, .. } => Some(id.clone()),
        _ => None,
    };
    let value = tauri::async_runtime::spawn_blocking(move || {
        let _awake = awake;
        studio.handle(request)
    })
        .await
        .map_err(|e| format!("The operation stopped unexpectedly: {e}"))?
        .map_err(|e| format!("{e:#}"))?;
    if signing_in {
        let url = value.as_str().unwrap_or_default();
        tauri_plugin_opener::open_url(url, None::<&str>).map_err(|e| format!("Couldn't open the browser: {e}"))?;
    }
    if power {
        desktop::power_changed();
    }
    if todos {
        app.emit("todos-changed", &value).ok();
    }
    if changed && desktop::is_on(&app) {
        if gone.is_some() && gone == state.setting(desktop::SETTING) {
            desktop::hide(&app);
        } else {
            desktop::announce(&app);
        }
    }
    Ok(value)
}

/// The check mark in the menu bar, kept in step with the studio's own switch.
struct MuteItem(CheckMenuItem<tauri::Wry>);

#[tauri::command]
async fn set_muted(app: AppHandle, muted: bool) -> Result<(), String> {
    mute(&app, muted)
}

fn mute(app: &AppHandle, muted: bool) -> Result<(), String> {
    app.state::<Arc<Studio>>().set_setting(desktop::MUTED, muted.then_some("yes")).map_err(|e| format!("{e:#}"))?;
    if let Some(item) = app.try_state::<MuteItem>() {
        item.0.set_checked(muted).ok();
    }
    desktop::announce(app);
    Ok(())
}

/// The window is made when it's first needed, so a theme that starts at login doesn't carry the whole studio along.
fn open_studio(app: &AppHandle) {
    let made = app.get_webview_window("main").or_else(|| {
        let config = app.config().app.windows.first()?.clone();
        tauri::WebviewWindowBuilder::from_config(app, &config).and_then(|b| b.build()).map_err(|e| eprintln!("Couldn't open the studio: {e}")).ok()
    });
    if let Some(w) = made {
        w.show().ok();
        w.unminimize().ok();
        w.set_focus().ok();
    }
}

fn tray(app: &AppHandle) -> tauri::Result<()> {
    let open = MenuItem::with_id(app, "open", "Open Studio", true, None::<&str>)?;
    let clear = MenuItem::with_id(app, "clear", "Take Theme Off Desktop", true, None::<&str>)?;
    let silent = CheckMenuItem::with_id(app, "mute", "Mute Sounds", true, desktop::muted(app), None::<&str>)?;
    let quit = MenuItem::with_id(app, "quit", "Quit", true, None::<&str>)?;
    TrayIconBuilder::with_id("main")
        .icon_templated(tauri::image::Image::from_bytes(include_bytes!("../icons/tray.png"))?)
        .tooltip("CustomDesktopTheme")
        .menu(&Menu::with_items(app, &[&open, &silent, &clear, &quit])?)
        .on_menu_event(|app, e| match e.id().as_ref() {
            "open" => open_studio(app),
            "clear" => {
                desktop::hide(app);
                open_studio(app);
            }
            "mute" => {
                mute(app, !desktop::muted(app)).ok();
            }
            "quit" => app.exit(0),
            _ => {}
        })
        .build(app)?;
    app.manage(MuteItem(silent));
    Ok(())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _, _| open_studio(app)))
        .plugin(tauri_plugin_autostart::init(MacosLauncher::LaunchAgent, Some(vec![BACKGROUND])))
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .setup(|app| {
            let root = app.path().app_data_dir()?;
            let studio = Studio::open(&root).map_err(|e| format!("{e:#}"))?;
            app.asset_protocol_scope().allow_directory(&root, true)?;
            let restore = studio.setting(desktop::SETTING);
            app.manage(studio);
            app.manage(Desktop::default());
            desktop::listen(app.handle());
            tray(app.handle())?;
            if let Some(theme) = &restore {
                if let Err(e) = desktop::show(app.handle(), theme) {
                    eprintln!("Couldn't restore the desktop: {e}");
                }
            }
            if restore.is_none() || !std::env::args().any(|a| a == BACKGROUND) {
                open_studio(app.handle());
            }
            Ok(())
        })
        .on_window_event(|window, event| {
            // Closing the studio keeps the desktop alive; the menu bar item brings it back.
            if let WindowEvent::CloseRequested { api, .. } = event {
                if window.label() == "main" {
                    if desktop::is_on(window.app_handle()) {
                        api.prevent_close();
                        window.hide().ok();
                    } else {
                        window.app_handle().exit(0);
                    }
                }
            }
        })
        .invoke_handler(tauri::generate_handler![
            studio,
            set_muted,
            desktop::desktop_state,
            desktop::desktop_show,
            desktop::desktop_hide,
            desktop::desktop_grab,
            desktop::desktop_front,
            desktop::desktop_areas,
            desktop::picture_of
        ])
        .build(tauri::generate_context!())
        .expect("error while starting the studio")
        .run(|_app, event| match event {
            // Rebuilding the desktop leaves the app without a window for a moment. Only an explicit quit ends it.
            RunEvent::ExitRequested { code: None, api, .. } => api.prevent_exit(),
            #[cfg(target_os = "macos")]
            RunEvent::Reopen { .. } => open_studio(_app),
            _ => {}
        });
}
