use super::{power::Area, Layer, News};
use objc2_app_kit::{NSEvent, NSEventMask, NSEventType, NSScreen, NSWindow, NSWindowCollectionBehavior, NSWindowOcclusionState, NSWorkspace};
use objc2_foundation::{
    MainThreadMarker, NSArray, NSDistributedNotificationCenter, NSNotification, NSNotificationCenter, NSNumber, NSOperationQueue, NSPoint, NSProcessInfo, NSRect, NSSize, NSString,
};
use base64::{engine::general_purpose::STANDARD as B64, Engine};
use objc2::{rc::Retained, runtime::AnyObject, AnyThread};
use objc2_app_kit::{NSBitmapImageFileType, NSBitmapImageRep, NSImage};
use objc2_foundation::{NSDictionary, NSError};
use objc2_web_kit::{WKSnapshotConfiguration, WKWebView};
use std::{cell::RefCell, ffi::c_void, ptr::NonNull, sync::mpsc::Sender};
use tauri::WebviewWindow;

pub const SUPPORTED: bool = true;

#[link(name = "CoreGraphics", kind = "framework")]
unsafe extern "C" {
    fn CGWindowLevelForKey(key: i32) -> i32;
    fn CGMainDisplayID() -> u32;
    fn CGDisplayPixelsHigh(display: u32) -> usize;
    fn CGDisplayIsAsleep(display: u32) -> u32;
    fn CGSessionCopyCurrentDictionary() -> *mut NSDictionary<NSString, AnyObject>;
    fn CGWindowListCopyWindowInfo(option: u32, relative: u32) -> *mut NSArray<NSDictionary<NSString, AnyObject>>;
}
#[link(name = "IOKit", kind = "framework")]
unsafe extern "C" {
    fn IOPSCopyPowerSourcesInfo() -> *const c_void;
    fn IOPSGetProvidingPowerSourceType(info: *const c_void) -> *const NSString;
    fn IOPSNotificationCreateRunLoopSource(callback: unsafe extern "C-unwind" fn(*mut c_void), context: *mut c_void) -> *const c_void;
}
#[link(name = "CoreFoundation", kind = "framework")]
unsafe extern "C" {
    static kCFRunLoopCommonModes: *const c_void;
    fn CFRunLoopGetMain() -> *const c_void;
    fn CFRunLoopAddSource(run_loop: *const c_void, source: *const c_void, mode: *const c_void);
    fn CFRelease(object: *const c_void);
}
const ON_SCREEN: u32 = 1; // kCGWindowListOptionOnScreenOnly
const NOT_DESKTOP: u32 = 1 << 4; // kCGWindowListExcludeDesktopElements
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

/// The session is locked, or another account is using the screen.
pub fn locked() -> bool {
    // SAFETY: returns a dictionary this process owns, or null without a session. Its keys are strings.
    let Some(d) = (unsafe { Retained::from_raw(CGSessionCopyCurrentDictionary()) }) else { return false };
    let flag = |key: &str| d.objectForKey(&NSString::from_str(key)).and_then(|v| v.downcast::<NSNumber>().ok()).map(|n| n.as_bool());
    flag("CGSSessionScreenIsLocked") == Some(true) || flag("kCGSSessionOnConsoleKey") == Some(false)
}

pub fn low_power() -> bool {
    NSProcessInfo::processInfo().isLowPowerModeEnabled()
}

pub fn on_battery() -> bool {
    // SAFETY: the snapshot is created and released here; the returned constant string isn't owned.
    unsafe {
        let info = IOPSCopyPowerSourcesInfo();
        if info.is_null() {
            return false;
        }
        let kind = IOPSGetProvidingPowerSourceType(info);
        let battery = kind.as_ref().is_some_and(|k| k.to_string() == "Battery Power");
        CFRelease(info);
        battery
    }
}

/// Ordinary windows on screen that can't be seen through, measured like `cursor`. Needs no
/// permission, because it asks for positions and never for titles or contents.
pub fn windows() -> Vec<Area> {
    // SAFETY: returns an array of dictionaries this process owns, or null. It is bridged to Foundation types.
    let Some(list) = (unsafe { Retained::from_raw(CGWindowListCopyWindowInfo(ON_SCREEN | NOT_DESKTOP, 0)) }) else { return vec![] };
    let (layer, alpha, bounds) = (NSString::from_str("kCGWindowLayer"), NSString::from_str("kCGWindowAlpha"), NSString::from_str("kCGWindowBounds"));
    let sides = ["X", "Y", "Width", "Height"].map(NSString::from_str);
    list.iter()
        .filter_map(|w| {
            let number = |k: &NSString| w.objectForKey(k)?.downcast::<NSNumber>().ok().map(|n| n.as_f64());
            // Other layers hold menus, panels and invisible overlays that other apps stretch over the screen.
            if number(&layer)? != 0.0 || number(&alpha)? < 0.99 {
                return None;
            }
            let b = w.objectForKey(&bounds)?;
            // SAFETY: the documented value is a dictionary of four numbers; each one is checked below.
            let b = unsafe { Retained::cast_unchecked::<NSDictionary<NSString, AnyObject>>(b) };
            let side = |k: &NSString| b.objectForKey(k)?.downcast::<NSNumber>().ok().map(|n| n.as_f64());
            Some([side(&sides[0])?, side(&sides[1])?, side(&sides[2])?, side(&sides[3])?])
        })
        .collect()
}

/// Whether macOS counts any part of the window as visible. Runs on the main thread.
pub fn seen(window: &WebviewWindow) -> bool {
    let (Some(_main), Ok(ptr)) = (MainThreadMarker::new(), window.ns_window()) else { return true };
    // SAFETY: Tauri returns this window's live NSWindow, and we are on the main thread.
    unsafe { (ptr as *const NSWindow).as_ref() }.is_none_or(|w| w.occlusionState().contains(NSWindowOcclusionState::Visible))
}

/// Calls back on the main thread whenever something happens that may cover or uncover the desktop.
/// macOS does the watching, so nothing runs in between. Runs once, for the life of the app.
pub fn listen(tell: fn(News)) {
    let hear = |center: &NSNotificationCenter, name: &str, news: News| {
        let block = block2::RcBlock::new(move |_: NonNull<NSNotification>| tell(news));
        // SAFETY: the block only passes a plain value on. The observer is kept forever on purpose.
        let token = unsafe { center.addObserverForName_object_queue_usingBlock(Some(&NSString::from_str(name)), None, Some(&NSOperationQueue::mainQueue()), &block) };
        std::mem::forget(token);
    };
    let app = NSNotificationCenter::defaultCenter();
    hear(&app, "NSWindowDidChangeOcclusionStateNotification", News::Seen);
    hear(&app, "NSApplicationDidChangeScreenParametersNotification", News::Screens);
    hear(&app, "NSProcessInfoPowerStateDidChangeNotification", News::Power);
    let workspace = NSWorkspace::sharedWorkspace().notificationCenter();
    for name in ["DidActivateApplication", "DidHideApplication", "DidUnhideApplication", "DidLaunchApplication", "DidTerminateApplication", "ActiveSpaceDidChange"] {
        hear(&workspace, &format!("NSWorkspace{name}Notification"), News::Windows);
    }
    for name in ["ScreensDidSleep", "ScreensDidWake", "SessionDidBecomeActive", "SessionDidResignActive"] {
        hear(&workspace, &format!("NSWorkspace{name}Notification"), News::Screen);
    }
    hear(&workspace, "NSWorkspaceWillSleepNotification", News::Sleep);
    hear(&workspace, "NSWorkspaceDidWakeNotification", News::Wake);
    let everyone = NSDistributedNotificationCenter::defaultCenter();
    for name in ["com.apple.screenIsLocked", "com.apple.screenIsUnlocked"] {
        hear(&everyone, name, News::Screen);
    }
    hear(&everyone, "com.apple.screensaver.didstart", News::Saver(true));
    hear(&everyone, "com.apple.screensaver.didstop", News::Saver(false));

    unsafe extern "C-unwind" fn power(context: *mut c_void) {
        // SAFETY: the context is the function pointer given below.
        let tell: fn(News) = unsafe { std::mem::transmute(context) };
        tell(News::Power);
    }
    // SAFETY: the source belongs to this app from here on and lives on the main run loop forever.
    unsafe {
        let source = IOPSNotificationCreateRunLoopSource(power, tell as *mut c_void);
        if !source.is_null() {
            CFRunLoopAddSource(CFRunLoopGetMain(), source, kCFRunLoopCommonModes);
        }
    }
}

type Monitors = RefCell<Vec<Retained<AnyObject>>>;
thread_local! {
    /// Only ever touched on the main thread.
    static CLICKS: Monitors = const { RefCell::new(vec![]) };
    static MOVES: Monitors = const { RefCell::new(vec![]) };
}

/// Chooses what to hear about the mouse: its clicks and drags, which move windows, and its plain
/// moves, which the theme follows. Needs no permission. Runs on the main thread.
pub fn mouse(clicks: bool, moves: bool, tell: fn(News)) {
    let set = |held: &mut Vec<Retained<AnyObject>>, on: bool, mask: NSEventMask| {
        if on != held.is_empty() {
            return;
        }
        if !on {
            // SAFETY: these are the monitors made below.
            held.drain(..).for_each(|m| unsafe { NSEvent::removeMonitor(&m) });
            return;
        }
        let pass = move |e: NonNull<NSEvent>| {
            // SAFETY: macOS passes a live event for the length of this call.
            tell(match unsafe { e.as_ref() }.r#type() {
                NSEventType::LeftMouseUp => News::Windows,
                NSEventType::LeftMouseDragged => News::Drag,
                _ => News::Mouse,
            });
        };
        // One hears the mouse over other apps, the other over this one.
        let others = block2::RcBlock::new(pass);
        let own = block2::RcBlock::new(move |e: NonNull<NSEvent>| -> *mut NSEvent {
            pass(e);
            e.as_ptr()
        });
        held.extend(NSEvent::addGlobalMonitorForEventsMatchingMask_handler(mask, &others));
        // SAFETY: the handler hands the event back unchanged.
        held.extend(unsafe { NSEvent::addLocalMonitorForEventsMatchingMask_handler(mask, &own) });
    };
    CLICKS.with_borrow_mut(|h| set(h, clicks, NSEventMask::LeftMouseUp | NSEventMask::LeftMouseDragged));
    MOVES.with_borrow_mut(|h| set(h, moves, NSEventMask::MouseMoved | NSEventMask::RightMouseDragged));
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
