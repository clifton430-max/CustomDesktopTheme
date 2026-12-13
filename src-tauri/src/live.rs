//! Live information for widgets: system load, weather, what's playing, and the to-do list.

use crate::store::Store;
use anyhow::{bail, Context, Result};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{
    collections::HashMap,
    path::Path,
    sync::Mutex,
    time::{Duration, Instant},
};
use sysinfo::{Disks, System};

const WEATHER_AGE: Duration = Duration::from_secs(15 * 60);
const TODOS: &str = "todos";

pub struct Live {
    system: Mutex<System>,
    weather: Mutex<HashMap<String, (Instant, Value)>>,
    todos: Mutex<()>,
}

impl Default for Live {
    fn default() -> Self {
        Self { system: Mutex::new(System::new()), weather: Mutex::default(), todos: Mutex::default() }
    }
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Control {
    Toggle,
    Next,
    Previous,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(tag = "do", rename_all = "camelCase")]
pub enum TodoChange {
    Add { text: String },
    Toggle { id: String },
    Remove { id: String },
    ClearDone,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Todo {
    id: String,
    text: String,
    done: bool,
}

fn get(url: &str, query: &[(&str, &str)]) -> Result<Value> {
    let agent: ureq::Agent = ureq::Agent::config_builder().timeout_global(Some(Duration::from_secs(10))).build().into();
    let mut request = agent.get(url);
    for (k, v) in query {
        request = request.query(k, v);
    }
    request.call().context("The weather service can't be reached")?.body_mut().read_json().context("The weather service sent something unexpected")
}

impl Live {
    /// Percentages, 0..100. Processor load is measured since the previous call.
    pub fn system(&self) -> Value {
        let mut s = self.system.lock().unwrap_or_else(|e| e.into_inner());
        s.refresh_cpu_usage();
        s.refresh_memory();
        let disks = Disks::new_with_refreshed_list();
        let root = if cfg!(windows) { "C:\\" } else { "/" };
        let disk = disks.iter().find(|d| d.mount_point() == Path::new(root))
            .map(|d| 100.0 * (1.0 - d.available_space() as f64 / d.total_space().max(1) as f64));
        json!({
            "cpu": s.global_cpu_usage(),
            "memory": 100.0 * s.used_memory() as f64 / s.total_memory().max(1) as f64,
            "disk": disk,
        })
    }

    /// From Open-Meteo, which needs no account. Only coordinates are sent.
    pub fn weather(&self, latitude: f64, longitude: f64, fahrenheit: bool) -> Result<Value> {
        // Two decimals is about a kilometre: enough for weather, and no more precise than needed.
        let (lat, lon) = (format!("{latitude:.2}"), format!("{longitude:.2}"));
        let unit = if fahrenheit { "fahrenheit" } else { "celsius" };
        let key = format!("{lat},{lon},{unit}");
        let mut cache = self.weather.lock().unwrap_or_else(|e| e.into_inner());
        if let Some((at, v)) = cache.get(&key) {
            if at.elapsed() < WEATHER_AGE {
                return Ok(v.clone());
            }
        }
        let v = get("https://api.open-meteo.com/v1/forecast", &[
            ("latitude", &lat), ("longitude", &lon), ("temperature_unit", unit), ("timezone", "auto"), ("forecast_days", "4"),
            ("current", "temperature_2m,weather_code,is_day"),
            ("daily", "weather_code,temperature_2m_max,temperature_2m_min"),
        ])?;
        let out = forecast(&v).context("The weather service sent something unexpected")?;
        cache.insert(key, (Instant::now(), out.clone()));
        Ok(out)
    }

    pub fn todo(&self, store: &Store, change: Option<TodoChange>) -> Result<Vec<Todo>> {
        let _turn = self.todos.lock().unwrap_or_else(|e| e.into_inner());
        let mut list: Vec<Todo> = store.setting(TODOS)?.and_then(|s| serde_json::from_str(&s).ok()).unwrap_or_default();
        let Some(change) = change else { return Ok(list) };
        match change {
            TodoChange::Add { text } => {
                let text: String = text.trim().chars().take(200).collect();
                if text.is_empty() {
                    bail!("Write something first");
                }
                list.push(Todo { id: uuid::Uuid::new_v4().to_string(), text, done: false });
            }
            TodoChange::Toggle { id } => list.iter_mut().filter(|t| t.id == id).for_each(|t| t.done = !t.done),
            TodoChange::Remove { id } => list.retain(|t| t.id != id),
            TodoChange::ClearDone => list.retain(|t| !t.done),
        }
        store.set_setting(TODOS, Some(&serde_json::to_string(&list)?))?;
        Ok(list)
    }
}

fn forecast(v: &Value) -> Option<Value> {
    let (now, daily) = (&v["current"], &v["daily"]);
    let days: Vec<Value> = daily["time"].as_array()?.iter().enumerate()
        .map(|(i, day)| json!({
            "day": day, "code": daily["weather_code"][i],
            "high": daily["temperature_2m_max"][i], "low": daily["temperature_2m_min"][i],
        }))
        .collect();
    Some(json!({ "temperature": now["temperature_2m"].as_f64()?, "code": now["weather_code"].as_i64()?, "day": now["is_day"] != 0, "days": days }))
}

pub fn places(query: &str) -> Result<Value> {
    if query.trim().chars().count() < 2 {
        return Ok(json!([]));
    }
    let v = get("https://geocoding-api.open-meteo.com/v1/search", &[("name", query.trim()), ("count", "6"), ("format", "json")])?;
    Ok(v["results"].as_array().into_iter().flatten()
        .map(|p| {
            let region: Vec<_> = [&p["admin1"], &p["country"]].iter().filter_map(|s| s.as_str()).collect();
            json!({ "name": p["name"], "latitude": p["latitude"], "longitude": p["longitude"], "region": region.join(", ") })
        })
        .collect())
}

/// Players that can be asked, if they are already open. Asking one that isn't would start it.
#[cfg(target_os = "macos")]
fn players() -> impl Iterator<Item = &'static str> {
    use objc2_app_kit::NSRunningApplication;
    use objc2_foundation::NSString;
    [("Spotify", "com.spotify.client"), ("Music", "com.apple.Music")].into_iter()
        .filter(|(_, id)| !NSRunningApplication::runningApplicationsWithBundleIdentifier(&NSString::from_str(id)).is_empty())
        .map(|(name, _)| name)
}

/// Runs AppleScript inside this app. A helper such as `osascript` would be simpler, but macOS shows it
/// in the Dock under this app's name for as long as it runs, so an icon kept coming and going.
#[cfg(target_os = "macos")]
mod applescript {
    use anyhow::{bail, Result};
    use objc2::{msg_send, rc::{autoreleasepool, Retained}, runtime::AnyObject, AnyThread};
    use objc2_foundation::{ns_string, NSAppleEventDescriptor, NSAppleScript, NSDictionary, NSNumber, NSString};
    use std::{
        sync::{
            atomic::{AtomicBool, Ordering},
            mpsc::{channel, Sender},
            Arc, LazyLock, Mutex,
        },
        time::Duration,
    };

    type Job = (String, Sender<Result<String, i64>>);

    /// One thread does all of it: AppleScript isn't made to be used from several, and the main one must
    /// never wait for another app or for a permission window.
    static WORKER: LazyLock<Mutex<Sender<Job>>> = LazyLock::new(|| {
        let (send, jobs) = channel::<Job>();
        std::thread::Builder::new().name("applescript".into()).spawn(move || {
            for (source, answer) in jobs {
                let result = evaluate(&source);
                // Free before answering, so whoever gets the answer can ask again at once.
                BUSY.store(false, Ordering::SeqCst);
                answer.send(result).ok();
            }
        }).ok();
        Mutex::new(send)
    });
    static BUSY: LazyLock<Arc<AtomicBool>> = LazyLock::new(Arc::default);

    fn evaluate(source: &str) -> Result<String, i64> {
        // Folder icons are being written. The next check is only seconds away.
        let Some(_turn) = crate::turns::take(Duration::from_secs(5)) else { return Err(0) };
        autoreleasepool(|_| {
            let Some(script) = NSAppleScript::initWithSource(NSAppleScript::alloc(), &NSString::from_str(source)) else { return Err(0) };
            let mut problem: Option<Retained<NSDictionary<NSString, AnyObject>>> = None;
            // Called by hand because it returns nothing after an error, which the ready-made binding treats as impossible.
            // SAFETY: the types match the method's, and only this thread runs scripts.
            let answer: Option<Retained<NSAppleEventDescriptor>> = unsafe { msg_send![&script, executeAndReturnError: &mut problem] };
            if let Some(p) = problem {
                let number = p.objectForKey(ns_string!("NSAppleScriptErrorNumber")).and_then(|n| n.downcast::<NSNumber>().ok()).map_or(0, |n| n.as_i64());
                return Err(number);
            }
            Ok(answer.and_then(|a| a.stringValue()).map(|s| s.to_string()).unwrap_or_default())
        })
    }

    /// Fails with the AppleScript error number in the message.
    pub fn run(source: &str) -> Result<String> {
        // Still waiting for an earlier answer, most likely for the person to allow it. Don't pile up more.
        if BUSY.swap(true, Ordering::SeqCst) {
            bail!("busy");
        }
        let (send, wait) = channel();
        if WORKER.lock().unwrap_or_else(|e| e.into_inner()).send((source.into(), send)).is_err() {
            BUSY.store(false, Ordering::SeqCst);
            bail!("AppleScript isn't available");
        }
        match wait.recv_timeout(Duration::from_secs(8)) {
            Ok(Ok(text)) => Ok(text),
            Ok(Err(number)) => bail!("error {number}"),
            Err(_) => bail!("no answer"),
        }
    }

    #[cfg(test)]
    mod tests {
        use super::*;

        /// Only scripts that talk to no other app, so nobody is asked for permission.
        #[test]
        fn answers_errors_and_heavy_use() {
            assert_eq!(run("return \"playing\" & linefeed & \"A \u{266a} song\"").unwrap(), "playing\nA \u{266a} song");
            assert_eq!(run("error \"no\" number -1743").unwrap_err().to_string(), "error -1743");
            assert!(run("this is not a script").is_err());
            for i in 0..200 {
                assert_eq!(run(&format!("return ({i} * 2) as text")).unwrap(), (i * 2).to_string());
            }
            let slow = std::thread::spawn(|| run("delay 0.6\nreturn \"done\""));
            std::thread::sleep(Duration::from_millis(250));
            assert_eq!(run("return \"x\"").unwrap_err().to_string(), "busy", "must not queue behind a question that is waiting");
            assert_eq!(slow.join().unwrap().unwrap(), "done");
            assert_eq!(run("return \"x\"").unwrap(), "x");
        }
    }
}

#[cfg(target_os = "macos")]
fn script(app: &str, body: &str) -> Result<String> {
    applescript::run(&format!("with timeout of 5 seconds\ntell application \"{app}\"\n{body}\nend tell\nend timeout"))
}

/// macOS asks the person for permission the first time a player is open.
#[cfg(target_os = "macos")]
pub fn playing() -> Value {
    let mut paused = None;
    let mut denied = None;
    for app in players() {
        match script(app, "return (player state as text) & linefeed & (name of current track) & linefeed & (artist of current track)") {
            Ok(text) => {
                let mut lines = text.lines();
                let (state, title, artist) = (lines.next().unwrap_or(""), lines.next().unwrap_or(""), lines.next().unwrap_or(""));
                if title.is_empty() {
                    continue;
                }
                let found = json!({ "state": if state == "playing" { "playing" } else { "paused" }, "app": app, "title": title, "artist": artist });
                if state == "playing" {
                    return found;
                }
                paused = paused.or(Some(found));
            }
            Err(e) if e.to_string().contains("-1743") => denied = Some(json!({ "state": "denied", "app": app })),
            Err(_) => {} // open, but nothing is loaded
        }
    }
    paused.or(denied).unwrap_or(json!({ "state": "nothing" }))
}

#[cfg(target_os = "macos")]
pub fn control(app: &str, control: Control) -> Result<()> {
    let app = players().find(|p| *p == app).context("That player isn't open any more")?;
    let verb = match control {
        Control::Toggle => "playpause",
        Control::Next => "next track",
        Control::Previous => "previous track",
    };
    script(app, verb).map(|_| ())
}

#[cfg(not(target_os = "macos"))]
pub fn playing() -> Value {
    json!({ "state": "unsupported" })
}

#[cfg(not(target_os = "macos"))]
pub fn control(_: &str, _: Control) -> Result<()> {
    bail!("Music controls only work on a Mac so far")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn todos_survive_and_change_one_at_a_time() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::open(&dir.path().join("s.db")).unwrap();
        let live = Live::default();
        assert!(live.todo(&store, Some(TodoChange::Add { text: "  ".into() })).is_err());
        live.todo(&store, Some(TodoChange::Add { text: " feed cat ".into() })).unwrap();
        let list = live.todo(&store, Some(TodoChange::Add { text: "draw".into() })).unwrap();
        assert_eq!(list[0].text, "feed cat");
        live.todo(&store, Some(TodoChange::Toggle { id: list[0].id.clone() })).unwrap();
        live.todo(&store, Some(TodoChange::ClearDone)).unwrap();
        let left = Live::default().todo(&store, None).unwrap();
        assert_eq!(left.iter().map(|t| t.text.as_str()).collect::<Vec<_>>(), ["draw"]);
    }

    #[test]
    fn reads_a_forecast_and_rejects_nonsense() {
        let v = json!({ "current": { "temperature_2m": 21.4, "weather_code": 3, "is_day": 0 },
            "daily": { "time": ["2026-12-12"], "weather_code": [61], "temperature_2m_max": [23.0], "temperature_2m_min": [17.0] } });
        let f = forecast(&v).unwrap();
        assert_eq!((f["temperature"].as_f64(), f["day"].as_bool(), f["days"][0]["high"].as_f64()), (Some(21.4), Some(false), Some(23.0)));
        assert!(forecast(&json!({ "error": true })).is_none());
    }

    #[test]
    fn system_load_is_a_percentage() {
        let s = Live::default().system();
        for k in ["cpu", "memory", "disk"] {
            assert!((0.0..=100.0).contains(&s[k].as_f64().unwrap()), "{k} {}", s[k]);
        }
    }
}
