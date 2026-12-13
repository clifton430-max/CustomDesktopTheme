//! Decides when the desktop may rest. Plain rules without any system calls: `mod.rs` feeds them what
//! macOS reports, and the windows follow the answer.

use serde::{Deserialize, Serialize};
use std::{collections::HashMap, time::Duration};

#[derive(Debug, Clone, Copy, PartialEq, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Saver {
    Never,
    /// Only while the Mac is in Low Power Mode.
    #[default]
    LowPower,
    Battery,
}

/// What the person chose. The windows read the same record, so the two sides can't disagree.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Settings {
    pub enabled: bool,
    /// What may rest while it's covered.
    pub wallpaper: bool,
    pub video: bool,
    pub effects: bool,
    pub character: bool,
    pub widgets: bool,
    pub sound: bool,
    /// Seconds something has to stay covered before it rests.
    pub delay: f64,
    /// Minutes of rest before memory is given back. Zero never does.
    pub release: f64,
    /// Percent that has to be covered.
    pub cover: f64,
    /// Rest on every screen while an app is full screen on one of them.
    pub fullscreen: bool,
    pub fps: f64,
    pub effects_fps: f64,
    pub saver: Saver,
    pub saver_fps: f64,
    /// Hold video and effects still while saving battery.
    pub saver_still: bool,
}

impl Default for Settings {
    fn default() -> Self {
        Self {
            enabled: true,
            wallpaper: true,
            video: true,
            effects: true,
            character: true,
            widgets: true,
            sound: false,
            delay: 3.0,
            release: 5.0,
            cover: 95.0,
            fullscreen: false,
            fps: 60.0,
            effects_fps: 30.0,
            saver: Saver::LowPower,
            saver_fps: 20.0,
            saver_still: true,
        }
    }
}

impl Settings {
    pub fn read(text: Option<&str>) -> Self {
        let mut s: Self = text.and_then(|t| serde_json::from_str(t).ok()).unwrap_or_default();
        s.delay = s.delay.clamp(0.0, 600.0);
        s.release = s.release.clamp(0.0, 240.0);
        s.cover = s.cover.clamp(50.0, 100.0);
        s.fps = s.fps.clamp(5.0, 120.0);
        s.effects_fps = s.effects_fps.clamp(5.0, 60.0);
        s.saver_fps = s.saver_fps.clamp(5.0, 60.0);
        s
    }

    pub fn saving(&self, battery: bool, low_power: bool) -> bool {
        self.enabled
            && match self.saver {
                Saver::Never => false,
                Saver::LowPower => low_power,
                Saver::Battery => battery || low_power,
            }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Phase {
    Live,
    /// Nothing is drawn or computed. The last picture stays up.
    Paused,
    /// Paused for so long that pictures and graphics memory were given back too.
    Released,
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub enum Sight {
    Clear,
    Covered,
    /// The screen is off, locked or asleep: nobody can be looking, so there's no point in waiting.
    Gone,
}

/// Windows flicker between seen and unseen for a moment while something moves over them.
const SETTLE: Duration = Duration::from_millis(600);

/// Remembers how long each window has been out of sight.
#[derive(Default)]
pub struct Watch {
    since: HashMap<String, Duration>,
}

impl Watch {
    /// The phase now, and how long until it changes by itself. `now` is any clock that only goes forward.
    pub fn phase(&mut self, s: &Settings, window: &str, sight: Sight, now: Duration) -> (Phase, Option<Duration>) {
        if !s.enabled || sight == Sight::Clear {
            self.since.remove(window);
            return (Phase::Live, None);
        }
        let delay = if sight == Sight::Gone { Duration::ZERO } else { Duration::from_secs_f64(s.delay).max(SETTLE) };
        let since = self.since.entry(window.into()).or_insert(now);
        if sight == Sight::Gone {
            // Also counts as rested if a cover follows, so unlocking behind a window doesn't wake it.
            *since = (*since).min(now.saturating_sub(Duration::from_secs_f64(s.delay).max(SETTLE)));
        }
        let hidden = now.saturating_sub(*since);
        let release = (s.release > 0.0).then(|| Duration::from_secs_f64(s.release * 60.0) + delay);
        match release {
            _ if hidden < delay => (Phase::Live, Some(delay - hidden)),
            Some(r) if hidden >= r => (Phase::Released, None),
            Some(r) => (Phase::Paused, Some(r - hidden)),
            None => (Phase::Paused, None),
        }
    }
}

/// Left, top, width, height.
pub type Area = [f64; 4];

/// How much of `target` lies under the windows together, 0 to 1. Overlaps count once.
pub fn covered(target: Area, windows: &[Area]) -> f64 {
    let [x, y, w, h] = target;
    if w <= 0.0 || h <= 0.0 {
        return 1.0;
    }
    let parts: Vec<[f64; 4]> = windows
        .iter()
        .map(|o| [o[0].max(x), o[1].max(y), (o[0] + o[2]).min(x + w), (o[1] + o[3]).min(y + h)])
        .filter(|p| p[2] > p[0] && p[3] > p[1])
        .collect();
    let mut edges: Vec<f64> = parts.iter().flat_map(|p| [p[0], p[2]]).collect();
    edges.sort_by(f64::total_cmp);
    edges.dedup();
    let mut sum = 0.0;
    for e in edges.windows(2) {
        let mut spans: Vec<(f64, f64)> = parts.iter().filter(|p| p[0] <= e[0] && p[2] >= e[1]).map(|p| (p[1], p[3])).collect();
        spans.sort_by(|a, b| a.0.total_cmp(&b.0));
        let (mut to, mut tall) = (f64::MIN, 0.0);
        for (a, b) in spans {
            tall += (b - a.max(to)).max(0.0);
            to = to.max(b);
        }
        sum += (e[1] - e[0]) * tall;
    }
    (sum / (w * h)).min(1.0)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn secs(s: f64) -> Duration {
        Duration::from_secs_f64(s)
    }

    #[test]
    fn overlapping_windows_count_once() {
        let screen = [0.0, 25.0, 1000.0, 1000.0];
        assert_eq!(covered(screen, &[]), 0.0);
        assert_eq!(covered(screen, &[screen]), 1.0);
        let half = [0.0, 25.0, 500.0, 1000.0];
        assert!((covered(screen, &[half, half, [250.0, 25.0, 250.0, 500.0]]) - 0.5).abs() < 1e-9);
        assert!((covered(screen, &[half, [400.0, 25.0, 600.0, 500.0]]) - 0.75).abs() < 1e-9);
        // Windows on another screen, or hanging over the edge.
        assert_eq!(covered(screen, &[[1000.0, 0.0, 900.0, 900.0]]), 0.0);
        assert!((covered(screen, &[[-500.0, -500.0, 1000.0, 5000.0]]) - 0.5).abs() < 1e-9);
    }

    #[test]
    fn rests_after_the_delay_and_wakes_at_once() {
        let (mut w, s) = (Watch::default(), Settings::default());
        assert_eq!(w.phase(&s, "a", Sight::Clear, secs(0.0)), (Phase::Live, None));
        assert_eq!(w.phase(&s, "a", Sight::Covered, secs(1.0)), (Phase::Live, Some(secs(3.0))));
        assert_eq!(w.phase(&s, "a", Sight::Covered, secs(3.0)).0, Phase::Live);
        assert_eq!(w.phase(&s, "a", Sight::Covered, secs(4.0)).0, Phase::Paused);
        assert_eq!(w.phase(&s, "a", Sight::Clear, secs(4.1)).0, Phase::Live);
        // Being seen starts the wait over.
        assert_eq!(w.phase(&s, "a", Sight::Covered, secs(5.0)).0, Phase::Live);
        // Another window keeps its own time.
        assert_eq!(w.phase(&s, "b", Sight::Covered, secs(9.0)).0, Phase::Live);
        assert_eq!(w.phase(&s, "a", Sight::Covered, secs(9.0)).0, Phase::Paused);
    }

    #[test]
    fn gives_memory_back_later_unless_told_not_to() {
        let (mut w, mut s) = (Watch::default(), Settings { release: 1.0, ..Settings::default() });
        w.phase(&s, "a", Sight::Covered, secs(0.0));
        assert_eq!(w.phase(&s, "a", Sight::Covered, secs(10.0)), (Phase::Paused, Some(secs(53.0))));
        assert_eq!(w.phase(&s, "a", Sight::Covered, secs(63.0)), (Phase::Released, None));
        s.release = 0.0;
        assert_eq!(w.phase(&s, "a", Sight::Covered, secs(9999.0)), (Phase::Paused, None));
    }

    #[test]
    fn locking_and_sleeping_dont_wait() {
        let (mut w, s) = (Watch::default(), Settings { delay: 60.0, ..Settings::default() });
        assert_eq!(w.phase(&s, "a", Sight::Gone, secs(100.0)).0, Phase::Paused);
        assert_eq!(w.phase(&s, "a", Sight::Covered, secs(101.0)).0, Phase::Paused);
        assert_eq!(w.phase(&s, "a", Sight::Clear, secs(102.0)).0, Phase::Live);
    }

    #[test]
    fn a_flicker_is_never_a_rest_and_off_means_off() {
        let (mut w, mut s) = (Watch::default(), Settings { delay: 0.0, ..Settings::default() });
        w.phase(&s, "a", Sight::Covered, secs(0.0));
        assert_eq!(w.phase(&s, "a", Sight::Covered, secs(0.3)).0, Phase::Live);
        assert_eq!(w.phase(&s, "a", Sight::Covered, secs(0.7)).0, Phase::Paused);
        s.enabled = false;
        assert_eq!(w.phase(&s, "a", Sight::Gone, secs(0.8)), (Phase::Live, None));
        assert!(!s.saving(true, true));
    }

    #[test]
    fn reads_old_broken_and_extreme_settings() {
        assert_eq!(Settings::read(None), Settings::default());
        assert_eq!(Settings::read(Some("nonsense")), Settings::default());
        let s = Settings::read(Some(r#"{"delay":-4,"fps":100000,"sound":true,"later":1}"#));
        assert_eq!((s.delay, s.fps, s.sound, s.enabled), (0.0, 120.0, true, true));
        let s = Settings::default();
        assert!(s.saving(false, true) && !s.saving(true, false));
        assert!(Settings { saver: Saver::Battery, ..s }.saving(true, false));
    }
}
