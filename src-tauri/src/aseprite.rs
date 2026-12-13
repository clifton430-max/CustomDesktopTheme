//! Finds and launches Aseprite. The studio works without it.

use anyhow::{bail, Context, Result};
use serde::Serialize;
use std::{
    ffi::OsString,
    path::{Path, PathBuf},
    process::{Child, Command, Stdio},
    sync::{Mutex, MutexGuard},
    time::{Duration, Instant, SystemTime},
};

#[derive(Debug, Clone, Serialize)]
pub struct Aseprite {
    pub path: PathBuf,
    pub version: String,
}

fn candidates() -> Vec<PathBuf> {
    let mut found: Vec<PathBuf> = if cfg!(target_os = "windows") {
        ["ProgramFiles", "ProgramFiles(x86)"]
            .iter()
            .filter_map(std::env::var_os)
            .map(PathBuf::from)
            .flat_map(|p| [p.join("Aseprite/Aseprite.exe"), p.join("Steam/steamapps/common/Aseprite/Aseprite.exe")])
            .collect()
    } else if cfg!(target_os = "macos") {
        let mut v = vec![PathBuf::from("/Applications/Aseprite.app")];
        if let Some(home) = std::env::var_os("HOME").map(PathBuf::from) {
            v.push(home.join("Applications/Aseprite.app"));
            v.push(home.join("Library/Application Support/Steam/steamapps/common/Aseprite/Aseprite.app"));
        }
        v
    } else {
        vec!["/usr/bin/aseprite".into(), "/usr/local/bin/aseprite".into()]
    };
    let exe = if cfg!(windows) { "aseprite.exe" } else { "aseprite" };
    if let Some(path) = std::env::var_os("PATH") {
        found.extend(std::env::split_paths(&path).map(|d| d.join(exe)));
    }
    found
}

/// Accepts either the executable or, on macOS, the .app bundle people will actually pick.
pub fn check(path: &Path) -> Result<Aseprite> {
    let path = if path.extension().is_some_and(|e| e == "app") {
        path.join("Contents/MacOS/aseprite")
    } else {
        path.to_path_buf()
    };
    if !path.is_file() {
        bail!("There's no Aseprite program at {}", path.display());
    }
    // Guard against launching an unrelated program the user picked by mistake.
    let named = path.file_stem().and_then(|s| s.to_str()).is_some_and(|s| s.to_lowercase().contains("aseprite"));
    if !named {
        bail!("{} isn't Aseprite. Choose the Aseprite program itself", path.display());
    }
    let version = version(&path)?;
    if !version.starts_with("Aseprite") {
        bail!("{} didn't answer like Aseprite does", path.display());
    }
    Ok(Aseprite { path, version })
}

/// Asked often, so the answer is kept for as long as the program file stays the same.
fn version(path: &Path) -> Result<String> {
    static KNOWN: Mutex<Vec<(PathBuf, Option<SystemTime>, String)>> = Mutex::new(vec![]);
    let changed = std::fs::metadata(path).and_then(|m| m.modified()).ok();
    let mut known = KNOWN.lock().unwrap_or_else(|e| e.into_inner());
    if let Some((_, _, v)) = known.iter().find(|(p, t, _)| p == path && *t == changed) {
        return Ok(v.clone());
    }
    let _turn = turn();
    let mut child = Command::new(path).arg("--version").stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::null()).spawn().context("Aseprite wouldn't start")?;
    if !finished(&mut child, Duration::from_secs(10))? {
        bail!("Aseprite didn't answer. Try again");
    }
    let out = child.wait_with_output()?;
    let v = String::from_utf8_lossy(&out.stdout).trim().to_string();
    known.push((path.into(), changed, v.clone()));
    Ok(v)
}

/// Two copies starting at the same moment can block each other for good, so they take turns.
fn turn() -> MutexGuard<'static, ()> {
    static ONE_AT_A_TIME: Mutex<()> = Mutex::new(());
    ONE_AT_A_TIME.lock().unwrap_or_else(|e| e.into_inner())
}

/// Waits for a program, and stops it at the limit.
fn finished(child: &mut Child, limit: Duration) -> Result<bool> {
    let until = Instant::now() + limit;
    while child.try_wait()?.is_none() {
        if Instant::now() > until {
            child.kill().ok();
            child.wait().ok();
            return Ok(false);
        }
        std::thread::sleep(Duration::from_millis(30));
    }
    Ok(true)
}

/// A path the user configured wins, and is never silently replaced by another install.
pub fn detect(configured: Option<&str>) -> Option<Aseprite> {
    match configured {
        Some(p) => check(Path::new(p)).ok(),
        None => candidates().iter().find_map(|p| check(p).ok()),
    }
}

pub fn open(app: &Aseprite, file: &Path) -> Result<()> {
    Command::new(&app.path).arg(file).spawn().context("Aseprite wouldn't start")?;
    Ok(())
}

/// Runs Aseprite without its window. False means it was still going at the limit and was stopped.
pub fn run(app: &Aseprite, args: &[OsString], limit: Duration) -> Result<bool> {
    let _turn = turn();
    let mut child = Command::new(&app.path)
        .args(args)
        .stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null())
        .spawn().context("Aseprite wouldn't start")?;
    finished(&mut child, limit)
}

/// Runs a Lua script on a copy of a sprite and returns the changed copy. A script can do anything the
/// person can, so the caller must show it first; `approved` is the fingerprint of the text they saw.
pub fn run_script(app: &Aseprite, sprite: &[u8], source: &str, approved: &str) -> Result<PathBuf> {
    use sha2::{Digest, Sha256};
    let seen: String = Sha256::digest(source.as_bytes()).iter().map(|b| format!("{b:02x}")).collect();
    if seen != approved {
        bail!("This script changed after it was approved. Read it again first");
    }
    let dir = std::env::temp_dir().join(format!("cdt-{}", uuid::Uuid::new_v4()));
    std::fs::create_dir_all(&dir)?;
    let (from, script, to) = (dir.join("sprite.aseprite"), dir.join("skill.lua"), dir.join("result.aseprite"));
    std::fs::write(&from, sprite)?;
    std::fs::write(&script, source)?;
    let args: Vec<OsString> = ["-b".into(), from.into(), "--script".into(), script.into(), "--save-as".into(), to.clone().into()].into();
    // Never repeated: a script may already have done part of its work.
    if !run(app, &args, Duration::from_secs(60))? {
        bail!("The script didn't finish within a minute, so it was stopped");
    }
    if !to.is_file() {
        bail!("The script ran but left no sprite behind. Check it for mistakes");
    }
    Ok(to)
}

#[cfg(test)]
mod tests {
    use super::*;
    use sha2::{Digest, Sha256};

    #[test]
    fn scripts_run_only_as_approved() {
        let Some(app) = detect(None) else { eprintln!("skipped: Aseprite is not installed"); return };
        let r = crate::sprite::render(&crate::sprite::tests::figure(), &crate::sprite::tests::recipe(), &|_| unreachable!()).unwrap();
        let sprite = crate::sprite::ase::encode(&r).unwrap();
        let source = "for _, f in ipairs(app.sprite.frames) do f.duration = 0.25 end";
        let ok: String = Sha256::digest(source.as_bytes()).iter().map(|b| format!("{b:02x}")).collect();
        assert!(run_script(&app, &sprite, source, "0000").is_err());
        let out = run_script(&app, &sprite, source, &ok).unwrap();
        let back = crate::sprite::frames::open(&out, Some(&app)).unwrap();
        assert!(back.iter().all(|c| c.fps == 4), "the script's change must be in the result");
    }
}
