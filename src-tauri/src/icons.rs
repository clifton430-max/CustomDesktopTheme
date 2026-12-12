//! Folder icons: keeping drawn icons, putting them on real folders, and taking them off again.
//!
//! macOS stores a folder's custom icon in a hidden file inside it. If the folder already had one,
//! that file is copied first and put back on undo. Only ordinary folders are touched: changing an
//! app's icon would alter the app and can break its signature.

use crate::{
    media::{self, Asset},
    store::Store,
};
use anyhow::{bail, Context, Result};
use image::{imageops, imageops::FilterType, RgbaImage};
use serde::{Deserialize, Serialize};
use std::{
    fs,
    path::{Path, PathBuf},
    sync::{Mutex, MutexGuard},
};

/// Every set has the same nine, so a folder keeps its meaning when the theme changes.
pub const SLOTS: [(&str, &str); 9] = [
    ("folder", "plain, with only a small ornament"),
    ("documents", "a sheet of paper"),
    ("pictures", "a framed landscape"),
    ("music", "a musical note"),
    ("videos", "a play triangle"),
    ("downloads", "an arrow pointing down"),
    ("projects", "a wrench"),
    ("games", "a game controller"),
    ("favorites", "a heart"),
];
const SIZE: u32 = 512;
const SETTING: &str = "folders";

#[derive(Debug, Clone, Serialize)]
pub struct Made {
    pub slot: String,
    pub asset: Asset,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Wish {
    path: String,
    slot: String,
    asset_id: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Folder {
    path: String,
    slot: String,
    asset_id: String,
    /// Copy of the icon the folder had before this app first changed it.
    previous: Option<PathBuf>,
    #[serde(default)]
    missing: bool,
}

/// Centres a drawing on a square, the way macOS expects icons, and adds it to the library.
pub fn keep(store: &Store, library: &Path, slot: &str, img: &RgbaImage) -> Result<Made> {
    if !SLOTS.iter().any(|s| s.0 == slot) {
        bail!("Unknown icon {slot}");
    }
    let room = SIZE as f32 * 0.94;
    let scale = room / img.width().max(img.height()).max(1) as f32;
    let (w, h) = ((img.width() as f32 * scale) as u32, (img.height() as f32 * scale) as u32);
    let fitted = imageops::resize(img, w.max(1), h.max(1), FilterType::Lanczos3);
    let mut square = RgbaImage::new(SIZE, SIZE);
    imageops::overlay(&mut square, &fitted, ((SIZE - w) / 2) as i64, ((SIZE - h) / 2) as i64);
    let temp = library.join(format!("icon-{}.png", uuid::Uuid::new_v4()));
    square.save(&temp)?;
    let asset = media::import(library, &temp, Some(&format!("{slot} icon.png")));
    fs::remove_file(&temp).ok();
    let asset = asset?;
    store.save_asset(&asset)?;
    Ok(Made { slot: slot.into(), asset })
}

static TURN: Mutex<()> = Mutex::new(());
fn turn() -> MutexGuard<'static, ()> {
    TURN.lock().unwrap_or_else(|e| e.into_inner())
}

fn read(store: &Store) -> Result<Vec<Folder>> {
    Ok(store.setting(SETTING)?.and_then(|s| serde_json::from_str(&s).ok()).unwrap_or_default())
}

fn write(store: &Store, list: &[Folder]) -> Result<()> {
    store.set_setting(SETTING, Some(&serde_json::to_string(list)?))
}

pub fn folders(store: &Store) -> Result<Vec<Folder>> {
    let mut list = read(store)?;
    list.iter_mut().for_each(|f| f.missing = !Path::new(&f.path).is_dir());
    Ok(list)
}

/// An ordinary folder the person could have made, by its real location.
fn ordinary(path: &str) -> Result<PathBuf> {
    let path = fs::canonicalize(path).map_err(|_| anyhow::anyhow!("{path} isn't there any more"))?;
    let name = path.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_else(|| "This disk".into());
    if !path.is_dir() || path.parent().is_none() {
        bail!("{name} isn't a folder");
    }
    // Apps, libraries and other bundles are folders inside, but changing them can break them.
    let bundle = path.join("Contents/Info.plist").exists()
        || path.extension().is_some_and(|e| ["app", "bundle", "framework", "photoslibrary", "musiclibrary", "tvlibrary"].contains(&e.to_string_lossy().to_lowercase().as_str()));
    if bundle {
        bail!("{name} is an app or a library. Icons can only go on ordinary folders");
    }
    if ["/System", "/usr", "/bin", "/sbin", "/private/etc", "/Library"].iter().any(|s| path.starts_with(s)) {
        bail!("{name} belongs to the system");
    }
    Ok(path)
}

pub fn dress(store: &Store, backups: &Path, wishes: Vec<Wish>) -> Result<Vec<Folder>> {
    let _turn = turn();
    let mut list = read(store)?;
    for w in wishes {
        let path = ordinary(&w.path)?;
        let asset = store.asset(&w.asset_id)?;
        let key = path.to_string_lossy().into_owned();
        let known = list.iter().position(|f| f.path == key);
        if known.is_none() {
            let previous = system::backup(&path, backups)?;
            list.push(Folder { path: key, slot: w.slot.clone(), asset_id: w.asset_id.clone(), previous, missing: false });
            // Remembered before the change, so undo works even if the app stops halfway.
            write(store, &list)?;
        }
        if let Err(e) = system::set(&path, Some(Path::new(&asset.file))) {
            if known.is_none() {
                if let Some(p) = list.pop().and_then(|f| f.previous) {
                    fs::remove_file(p).ok();
                }
                write(store, &list)?;
            }
            return Err(e);
        }
        let at = known.unwrap_or(list.len() - 1);
        (list[at].slot, list[at].asset_id) = (w.slot, w.asset_id);
        write(store, &list)?;
    }
    Ok(list)
}

pub fn undress(store: &Store, paths: Option<Vec<String>>) -> Result<Vec<Folder>> {
    let _turn = turn();
    let (chosen, mut kept): (Vec<_>, Vec<_>) =
        read(store)?.into_iter().partition(|f| paths.as_ref().is_none_or(|p| p.contains(&f.path)));
    let mut problem = None;
    for f in chosen {
        let path = Path::new(&f.path);
        // A folder that has been deleted has nothing left to restore.
        let done = if path.is_dir() { system::restore(path, f.previous.as_deref()) } else { Ok(()) };
        match done {
            Ok(()) => {
                if let Some(p) = &f.previous {
                    fs::remove_file(p).ok();
                }
            }
            Err(e) => {
                problem.get_or_insert(e);
                kept.push(f);
            }
        }
    }
    write(store, &kept)?;
    problem.map_or(Ok(kept), Err)
}

#[cfg(target_os = "macos")]
mod system {
    use super::*;
    use objc2::{rc::autoreleasepool, AnyThread};
    use objc2_app_kit::{NSImage, NSWorkspace, NSWorkspaceIconCreationOptions};
    use objc2_foundation::NSString;

    /// The name really does end in a carriage return.
    const ICON: &str = "Icon\r";

    /// The icon itself lives in the file's resource fork, which `fs::copy` keeps on macOS.
    pub fn backup(folder: &Path, backups: &Path) -> Result<Option<PathBuf>> {
        let icon = folder.join(ICON);
        if !icon.exists() {
            return Ok(None);
        }
        fs::create_dir_all(backups)?;
        let to = backups.join(uuid::Uuid::new_v4().to_string());
        fs::copy(&icon, &to).context("Couldn't keep a copy of this folder's current icon, so it was left alone")?;
        Ok(Some(to))
    }

    pub fn set(folder: &Path, picture: Option<&Path>) -> Result<()> {
        autoreleasepool(|_| {
            let image = match picture {
                Some(p) => Some(
                    NSImage::initWithContentsOfFile(NSImage::alloc(), &NSString::from_str(&p.to_string_lossy())).context("This icon's picture can't be read")?,
                ),
                None => None,
            };
            // This call fails now and then when two threads make it at once.
            static ONE_AT_A_TIME: Mutex<()> = Mutex::new(());
            let _turn = ONE_AT_A_TIME.lock().unwrap_or_else(|e| e.into_inner());
            let path = NSString::from_str(&folder.to_string_lossy());
            let change = || NSWorkspace::sharedWorkspace().setIcon_forFile_options(image.as_deref(), &path, NSWorkspaceIconCreationOptions::empty());
            let done = change() || {
                std::thread::sleep(std::time::Duration::from_millis(150));
                change()
            };
            if !done {
                let name = folder.file_name().unwrap_or_default().to_string_lossy();
                bail!("macOS didn't allow changing the icon of {name}. Check that you can add files to it");
            }
            Ok(())
        })
    }

    pub fn restore(folder: &Path, previous: Option<&Path>) -> Result<()> {
        match previous {
            // The folder is already marked as having its own icon, so only the file has to change back.
            Some(p) if p.exists() => {
                fs::copy(p, folder.join(ICON)).context("Couldn't put the old icon back")?;
                let now = std::time::SystemTime::now();
                fs::File::open(folder)?.set_modified(now).ok(); // makes Finder look again
                Ok(())
            }
            _ => set(folder, None),
        }
    }
}

#[cfg(not(target_os = "macos"))]
mod system {
    use super::*;

    pub fn backup(_: &Path, _: &Path) -> Result<Option<PathBuf>> {
        Ok(None)
    }
    pub fn set(_: &Path, _: Option<&Path>) -> Result<()> {
        bail!("Folder icons only work on a Mac so far")
    }
    pub fn restore(_: &Path, _: Option<&Path>) -> Result<()> {
        bail!("Folder icons only work on a Mac so far")
    }
}

#[cfg(all(test, target_os = "macos"))]
mod tests {
    use super::*;
    use image::Rgba;

    struct Home { dir: tempfile::TempDir, store: Store }

    fn home() -> Home {
        let dir = tempfile::tempdir().unwrap();
        for d in ["assets", "Plain", "Own"] {
            fs::create_dir(dir.path().join(d)).unwrap();
        }
        let store = Store::open(&dir.path().join("s.db")).unwrap();
        Home { dir, store }
    }

    impl Home {
        fn at(&self, p: &str) -> String { fs::canonicalize(self.dir.path()).unwrap().join(p).to_string_lossy().into() }
        fn icon(&self, slot: &str, color: [u8; 4]) -> String {
            keep(&self.store, &self.dir.path().join("assets"), slot, &RgbaImage::from_pixel(80, 60, Rgba(color))).unwrap().asset.id
        }
        fn wish(&self, folder: &str, asset_id: &str) -> Wish { Wish { path: self.at(folder), slot: "music".into(), asset_id: asset_id.into() } }
        fn dress(&self, w: Wish) -> Result<Vec<Folder>> { dress(&self.store, &self.dir.path().join("backups"), vec![w]) }
        fn fork(&self, folder: &str) -> Option<Vec<u8>> { fs::read(self.dir.path().join(folder).join("Icon\r/..namedfork/rsrc")).ok() }
    }

    #[test]
    fn a_plain_folder_goes_back_to_plain() {
        let h = home();
        let (red, blue) = (h.icon("music", [220, 30, 30, 255]), h.icon("music", [30, 30, 220, 255]));
        h.dress(h.wish("Plain", &red)).unwrap();
        let first = h.fork("Plain").unwrap();
        assert!(first.len() > 1000);
        assert_eq!(h.dress(h.wish("Plain", &blue)).unwrap().len(), 1, "changing again must not add a second entry");
        assert_ne!(h.fork("Plain").unwrap(), first);
        assert!(undress(&h.store, None).unwrap().is_empty());
        assert_eq!(fs::read_dir(h.dir.path().join("Plain")).unwrap().count(), 0);
    }

    #[test]
    fn a_folder_with_its_own_icon_gets_that_icon_back() {
        let h = home();
        let own = h.store.asset(&h.icon("games", [20, 200, 60, 255])).unwrap();
        system::set(Path::new(&h.at("Own")), Some(Path::new(&own.file))).unwrap();
        let before = h.fork("Own").unwrap();
        let new = h.icon("music", [220, 30, 30, 255]);
        h.dress(h.wish("Own", &new)).unwrap();
        h.dress(h.wish("Own", &h.icon("music", [1, 2, 3, 255]))).unwrap();
        assert_ne!(h.fork("Own").unwrap(), before);
        undress(&h.store, Some(vec![h.at("Own")])).unwrap();
        assert_eq!(h.fork("Own").unwrap(), before);
    }

    #[test]
    fn apps_files_and_system_folders_are_refused() {
        let h = home();
        let icon = h.icon("folder", [9, 9, 9, 255]);
        fs::create_dir_all(h.dir.path().join("Thing.app/Contents")).unwrap();
        fs::write(h.dir.path().join("note.txt"), "x").unwrap();
        for p in ["Thing.app", "note.txt", "gone"] {
            assert!(h.dress(h.wish(p, &icon)).is_err(), "{p}");
        }
        for p in ["/", "/System/Library", "/Library/Fonts"] {
            assert!(h.dress(Wish { path: p.into(), slot: "folder".into(), asset_id: icon.clone() }).is_err(), "{p}");
        }
        assert!(folders(&h.store).unwrap().is_empty());
    }

    #[test]
    fn deleted_folders_dont_block_undoing_the_rest() {
        let h = home();
        let icon = h.icon("folder", [9, 90, 9, 255]);
        h.dress(h.wish("Plain", &icon)).unwrap();
        h.dress(h.wish("Own", &icon)).unwrap();
        fs::remove_dir_all(h.dir.path().join("Plain")).unwrap();
        assert!(folders(&h.store).unwrap()[0].missing);
        assert!(undress(&h.store, None).unwrap().is_empty());
        assert!(h.fork("Own").is_none());
    }
}
