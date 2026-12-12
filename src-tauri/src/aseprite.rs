//! Finds and launches Aseprite. The studio works without it.

use anyhow::{bail, Context, Result};
use serde::Serialize;
use std::{
    path::{Path, PathBuf},
    process::Command,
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
    let out = Command::new(&path).arg("--version").output().context("Aseprite wouldn't start")?;
    let version = String::from_utf8_lossy(&out.stdout).trim().to_string();
    if !version.starts_with("Aseprite") {
        bail!("{} didn't answer like Aseprite does", path.display());
    }
    Ok(Aseprite { path, version })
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
