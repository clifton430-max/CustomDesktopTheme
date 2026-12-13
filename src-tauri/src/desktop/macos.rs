use super::Layer;
use objc2_app_kit::{NSEvent, NSScreen, NSWindow, NSWindowCollectionBehavior};
use objc2_foundation::{MainThreadMarker, NSPoint, NSRect, NSSize};
use base64::{engine::general_purpose::STANDARD as B64, Engine};
use objc2::{rc::Retained, AnyThread};
use objc2_app_kit::{NSBitmapImageFileType, NSBitmapImageRep, NSImage};
use objc2_foundation::{NSDictionary, NSError};
use objc2_web_kit::{WKSnapshotConfiguration, WKWebView};
use std::sync::mpsc::Sender;
use tauri::WebviewWindow;

pub const SUPPORTED: bool = true;

#[link(name = "CoreGraphics", kind = "framework")]
unsafe extern "C" {
    fn CGWindowLevelForKey(key: i32) -> i32;
    fn CGMainDisplayID() -> u32;
    fn CGDisplayPixelsHigh(display: u32) -> usize;
    fn CGDisplayIsAsleep(display: u32) -> u32;
}
const DESKTOP: i32 = 2; // kCGDesktopWindowLevelKey: above the system wallpaper, below the icons
const FLOATING: i32 = 5; // kCGFloatingWindowLevelKey
const ICONS: i32 = 18; // kCGDesktopIconWindowLevelKey

/// Positions are measured from the top left of the main screen. Runs on the main thread.
pub fn place(window: &WebviewWindow, x: f64, y: f64, width: f64, height: f64, layer: Layer) {
    let (Some(main), Ok(ptr)) = (MainThreadMarker::new(), window.ns_window()) else { return };
    // SAFETY: Tauri returns this window's live NSWindow, and we are on the main thread.
    let Some(ns) = (unsafe { (ptr as *const NSWindow).as_ref() }) else { return };
    let top = NSScreen::screens(main).iter().next().map_or(0.0, |s| s.frame().size.height);
    let (key, above) = match layer {
        Layer::Wallpaper => (DESKTOP, 0),
        Layer::Widgets => (ICONS, 1),
        Layer::Companion => (FLOATING, 0),
    };
    // SAFETY: a plain lookup with a valid key.
    ns.setLevel((unsafe { CGWindowLevelForKey(key) } + above) as isize);
    ns.setCollectionBehavior(
        NSWindowCollectionBehavior::CanJoinAllSpaces
            | NSWindowCollectionBehavior::Stationary
            | NSWindowCollectionBehavior::IgnoresCycle,
    );
    // Cocoa measures from the bottom left. Set after the level, so macOS doesn't push the window below the menu bar.
    ns.setFrame_display(NSRect::new(NSPoint::new(x, top - y - height), NSSize::new(width, height)), true);
    ns.orderFrontRegardless();
}

/// The cursor, measured from the top left of the main screen. Needs no permission.
pub fn cursor() -> (f64, f64) {
    let p = NSEvent::mouseLocation();
    // SAFETY: both calls are thread-safe queries without arguments that can be invalid.
    let height = unsafe { CGDisplayPixelsHigh(CGMainDisplayID()) } as f64;
    (p.x, height - p.y)
}

pub fn asleep() -> bool {
    // SAFETY: both are thread-safe queries without arguments that can be invalid.
    unsafe { CGDisplayIsAsleep(CGMainDisplayID()) != 0 }
}

/// Behind means above the icons and widgets but below every ordinary window. Runs on the main thread.
pub fn raise(window: &WebviewWindow, front: bool) {
    let (Some(_main), Ok(ptr)) = (MainThreadMarker::new(), window.ns_window()) else { return };
    // SAFETY: Tauri returns this window's live NSWindow, and we are on the main thread.
    let Some(ns) = (unsafe { (ptr as *const NSWindow).as_ref() }) else { return };
    // SAFETY: a plain lookup with a valid key.
    let level = unsafe { if front { CGWindowLevelForKey(FLOATING) } else { CGWindowLevelForKey(ICONS) + 2 } };
    ns.setLevel(level as isize);
    ns.orderFrontRegardless();
}

/// Asks the web view to draw part of itself, which needs no screen recording permission. Runs on the main thread.
pub fn picture(view: tauri::webview::PlatformWebview, [x, y, width, height]: [f64; 4], send: Sender<Result<String, String>>) {
    let Some(main) = MainThreadMarker::new() else { return };
    // SAFETY: Tauri hands over the window's live WKWebView on the main thread.
    let Some(web) = (unsafe { (view.inner() as *const WKWebView).as_ref() }) else { return };
    let done = block2::RcBlock::new(move |image: *mut NSImage, _: *mut NSError| {
        // SAFETY: WebKit passes either a valid image or null.
        let png = unsafe { image.as_ref() }.and_then(|i| i.TIFFRepresentation()).and_then(|t| NSBitmapImageRep::initWithData(NSBitmapImageRep::alloc(), &t)).and_then(|r: Retained<NSBitmapImageRep>| {
            // SAFETY: an empty property list is always valid.
            unsafe { r.representationUsingType_properties(NSBitmapImageFileType::PNG, &NSDictionary::new()) }
        });
        send.send(png.map(|d| B64.encode(d.to_vec())).ok_or_else(|| "The preview couldn't be captured".to_string())).ok();
    });
    // SAFETY: plain settings on an object this function owns, then a documented asynchronous call.
    unsafe {
        let c = WKSnapshotConfiguration::new(main);
        c.setRect(NSRect::new(NSPoint::new(x, y), NSSize::new(width, height)));
        web.takeSnapshotWithConfiguration_completionHandler(Some(&c), &done);
    }
}
