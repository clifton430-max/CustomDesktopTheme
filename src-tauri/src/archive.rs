//! One theme as one file: a zip holding `theme.json`, the pictures it uses, and finished sprite
//! sheets for other programs. See docs/THEME_FORMAT.md.
//!
//! Archives come from strangers. Only files named in the manifest are read, names are never used as
//! paths, sizes are capped, every picture is decoded again, and everything gets a new id.

use crate::{
    media::{self, Asset, Kind},
    sprite::{self, Recipe},
    store::{Record, Shelf, Store},
};
use anyhow::{bail, Context, Result};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{
    collections::{BTreeSet, HashMap},
    fs::{self, File},
    io::{Read, Seek, Write},
    path::{Path, PathBuf},
};
use uuid::Uuid;
use zip::{write::SimpleFileOptions, CompressionMethod, ZipArchive, ZipWriter};

/// Raise only when an older studio would misread the file. New optional fields don't need it.
const FORMAT: u32 = 1;
const MANIFEST_LIMIT: u64 = 8 << 20;
const FILE_LIMIT: u64 = 600 << 20;
const MAX_ASSETS: usize = 200;
const MAX_CHARACTERS: usize = 50;

#[derive(Serialize, Deserialize)]
struct Manifest {
    format: u32,
    #[serde(default)]
    made_with: String,
    theme: Part,
    #[serde(default)]
    characters: Vec<Part>,
    #[serde(default)]
    assets: Vec<Picture>,
}

#[derive(Serialize, Deserialize)]
struct Part {
    id: String,
    name: String,
    doc: Value,
}

#[derive(Serialize, Deserialize)]
pub struct Picture {
    id: String,
    name: String,
    kind: Kind,
    ext: String,
}

impl Picture {
    fn file(&self) -> String {
        format!("assets/{}/original.{}", self.id, self.ext)
    }
    fn still(&self) -> String {
        format!("assets/{}/still.png", self.id)
    }
}

/// Every string anywhere in the document, which is how ids of used pictures are found without
/// listing each field that can hold one.
pub fn strings(v: &Value, out: &mut BTreeSet<String>) {
    match v {
        Value::String(s) => {
            out.insert(s.clone());
        }
        Value::Array(a) => a.iter().for_each(|v| strings(v, out)),
        Value::Object(o) => o.iter().for_each(|(k, v)| {
            out.insert(k.clone());
            strings(v, out);
        }),
        _ => {}
    }
}

/// The weather widget's place is usually where the person lives.
fn without_places(mut doc: Value) -> Value {
    // Which of the person's own skills go with it means nothing on another computer.
    if let Some(d) = doc.as_object_mut() {
        d.remove("skills");
    }
    for w in doc["widgets"].as_array_mut().into_iter().flatten() {
        if w["kind"] == "weather" {
            w["options"]["place"] = Value::Null;
        }
    }
    doc
}

pub fn pictures(assets: &[Asset]) -> Vec<Picture> {
    assets
        .iter()
        .map(|a| Picture {
            id: a.id.clone(),
            name: a.name.clone(),
            kind: a.kind,
            ext: Path::new(&a.file).extension().and_then(|e| e.to_str()).unwrap_or("bin").into(),
        })
        .collect()
}

pub fn write_assets(zip: &mut ZipWriter<File>, assets: &[Asset], pictures: &[Picture]) -> Result<()> {
    let stored = SimpleFileOptions::default().compression_method(CompressionMethod::Stored).large_file(true);
    for (a, p) in assets.iter().zip(pictures) {
        zip.start_file(p.file(), stored)?;
        if matches!(p.ext.as_str(), "jpg" | "jpeg") {
            zip.write_all(&media::without_metadata(&fs::read(&a.file)?))?;
        } else {
            std::io::copy(&mut File::open(&a.file).with_context(|| format!("{} is missing from the library", a.name))?, zip)?;
        }
        if a.kind == Kind::Video {
            zip.start_file(p.still(), stored)?;
            zip.write_all(&fs::read(Path::new(&a.file).with_file_name("still.png"))?)?;
        }
    }
    Ok(())
}

/// Where a character was opened in Aseprite names a folder on this computer, and so its owner.
fn without_paths(mut doc: Value) -> Value {
    if let Some(d) = doc.as_object_mut() {
        d.remove("aseprite");
    }
    doc
}

pub fn export(store: &Store, id: &str, path: &Path) -> Result<()> {
    let theme = store.list(Shelf::Themes)?.into_iter().find(|t| t.id == id).context("That theme is no longer in the library")?;
    let mut used = BTreeSet::new();
    strings(&theme.doc, &mut used);
    let characters: Vec<Record> = store.list(Shelf::Characters)?.into_iter().filter(|c| used.contains(&c.id)).collect();
    characters.iter().for_each(|c| strings(&c.doc, &mut used));
    let assets: Vec<Asset> = store.assets()?.into_iter().filter(|a| used.contains(&a.id)).collect();

    let part = |r: &Record| Part { id: r.id.clone(), name: r.name.clone(), doc: r.doc.clone() };
    let manifest = Manifest {
        format: FORMAT,
        made_with: format!("CustomDesktopTheme {}", env!("CARGO_PKG_VERSION")),
        theme: Part { doc: without_places(theme.doc.clone()), ..part(&theme) },
        characters: characters.iter().map(|c| Part { doc: without_paths(c.doc.clone()), ..part(c) }).collect(),
        assets: pictures(&assets),
    };

    // Written beside the target and moved into place, so a failure never leaves half a theme.
    let partial = path.with_extension("partial");
    let result = (|| {
        let mut zip = ZipWriter::new(File::create(&partial).context("Can't write there. Choose another folder")?);
        let small = SimpleFileOptions::default().compression_method(CompressionMethod::Deflated);
        let stored = SimpleFileOptions::default().compression_method(CompressionMethod::Stored);
        zip.start_file("theme.json", small)?;
        zip.write_all(&serde_json::to_vec_pretty(&manifest)?)?;
        write_assets(&mut zip, &assets, &manifest.assets)?;
        for c in &characters {
            let asset = assets.iter().find(|a| Some(a.id.as_str()) == c.doc["assetId"].as_str());
            let recipe = serde_json::from_value::<Recipe>(c.doc["recipe"].clone());
            let (Some(asset), Ok(recipe)) = (asset, recipe) else { continue };
            // A character whose settings no longer render is still exported, just without its sheet.
            let Ok(r) = media::still_of(asset).and_then(|s| sprite::render(&s, &recipe, &|id| media::still_of(&store.asset(id)?))) else { continue };
            let (sheet, meta) = sprite::export::sheet(&r);
            let mut png = std::io::Cursor::new(vec![]);
            sheet.write_to(&mut png, image::ImageFormat::Png)?;
            zip.start_file(format!("sprites/{}/sheet.png", c.id), stored)?;
            zip.write_all(png.get_ref())?;
            zip.start_file(format!("sprites/{}/sheet.json", c.id), small)?;
            zip.write_all(&serde_json::to_vec_pretty(&meta)?)?;
        }
        zip.finish()?.sync_all()?;
        fs::rename(&partial, path)?;
        Ok(())
    })();
    if result.is_err() {
        fs::remove_file(&partial).ok();
    }
    result
}

pub fn entry(zip: &mut ZipArchive<impl Read + Seek>, name: &str, limit: u64, to: &mut impl Write) -> Result<()> {
    let file = zip.by_name(name).map_err(|_| anyhow::anyhow!("This theme file is incomplete"))?;
    // The size in the header can lie, so count what actually comes out.
    let copied = std::io::copy(&mut file.take(limit + 1), to).context("This theme file is damaged")?;
    if copied > limit {
        bail!("A file in this theme is too large");
    }
    Ok(())
}

/// Swaps old ids for new ones in values and keys.
pub fn renamed(v: Value, ids: &HashMap<String, String>) -> Value {
    let swap = |s: String| ids.get(&s).cloned().unwrap_or(s);
    match v {
        Value::String(s) => Value::String(swap(s)),
        Value::Array(a) => a.into_iter().map(|v| renamed(v, ids)).collect(),
        Value::Object(o) => o.into_iter().map(|(k, v)| (swap(k), renamed(v, ids))).collect(),
        v => v,
    }
}

fn title(name: &str) -> String {
    let name: String = name.trim().chars().filter(|c| !c.is_control()).take(60).collect();
    if name.is_empty() { "Imported theme".into() } else { name }
}

pub fn import(store: &Store, library: &Path, path: &Path) -> Result<Value> {
    let mut zip = ZipArchive::new(File::open(path)?).context("This isn't a theme file")?;
    let mut text = vec![];
    entry(&mut zip, "theme.json", MANIFEST_LIMIT, &mut text).context("This isn't a theme file")?;
    let raw: Value = serde_json::from_slice(&text).context("This theme file is damaged")?;
    if raw["format"].as_u64().is_some_and(|f| f > FORMAT as u64) {
        bail!("This theme was made with a newer version. Update the studio to open it");
    }
    let m: Manifest = serde_json::from_value(raw).context("This theme file is damaged")?;
    if m.assets.len() > MAX_ASSETS || m.characters.len() > MAX_CHARACTERS || !m.theme.doc.is_object() {
        bail!("This theme file is damaged");
    }

    adding(store, |added| {
        let mut ids = read_assets(store, &mut zip, library, &m.assets, added)?;
        for c in &m.characters {
            let recipe: Recipe = serde_json::from_value(c.doc["recipe"].clone()).context("This theme file is damaged")?;
            let drawn = recipe.clips.iter().filter_map(|c| c.drawn.as_ref()).all(|d| ids.contains_key(&d.asset_id));
            if !drawn || !c.doc["assetId"].as_str().is_some_and(|a| ids.contains_key(a)) {
                bail!("This theme file is incomplete");
            }
            ids.insert(c.id.clone(), Uuid::new_v4().to_string());
        }
        let characters = m.characters.into_iter()
            .map(|c| store.save(Shelf::Characters, &ids[&c.id], &title(&c.name), &renamed(c.doc, &ids)))
            .collect::<Result<Vec<_>>>()?;
        let theme = store.save(Shelf::Themes, &Uuid::new_v4().to_string(), &title(&m.theme.name), &renamed(m.theme.doc, &ids))?;
        Ok(json!({ "theme": theme, "characters": characters, "assets": added }))
    })
}

/// Runs something that adds pictures, and takes them all away again if it fails.
pub fn adding(store: &Store, work: impl FnOnce(&mut Vec<Asset>) -> Result<Value>) -> Result<Value> {
    let mut added: Vec<Asset> = vec![];
    let result = work(&mut added);
    if result.is_err() {
        for a in &added {
            store.delete_asset(&a.id).ok();
            if let Some(dir) = Path::new(&a.file).parent() {
                fs::remove_dir_all(dir).ok();
            }
        }
    }
    result
}

/// Brings the listed pictures into the library and returns their new ids by old id.
pub fn read_assets(store: &Store, zip: &mut ZipArchive<File>, library: &Path, pictures: &[Picture], added: &mut Vec<Asset>) -> Result<HashMap<String, String>> {
    let work = library.join(format!("import-{}", Uuid::new_v4()));
    fs::create_dir_all(&work)?;
    let result = (|| {
        let mut ids = HashMap::new();
        for p in pictures {
            // Ids and extensions become part of a path, so accept only what we would write ourselves.
            Uuid::parse_str(&p.id).context("This theme file is damaged")?;
            let known = media::kind_of(Path::new(&format!("x.{}", p.ext))).is_ok_and(|k| k == p.kind);
            if !known || !p.ext.chars().all(|c| c.is_ascii_alphanumeric()) {
                bail!("This theme contains a file type the studio doesn't use");
            }
            let temp: PathBuf = work.join(format!("file.{}", p.ext));
            entry(zip, &p.file(), FILE_LIMIT, &mut File::create(&temp)?)?;
            let mut asset = match p.kind {
                Kind::Audio => media::import_sound(library, &temp, Some(&title(&p.name)))?,
                _ => media::import(library, &temp, Some(&title(&p.name)))?,
            };
            if p.kind == Kind::Video {
                added.push(asset.clone()); // so a bad still also cleans up the copied video
                let mut png = vec![];
                entry(zip, &p.still(), FILE_LIMIT, &mut png)?;
                media::attach_still(&mut asset, &image::load_from_memory(&png).context("This theme file is damaged")?)?;
                added.pop();
            }
            ids.insert(p.id.clone(), asset.id.clone());
            store.save_asset(&asset)?;
            added.push(asset);
        }
        Ok(ids)
    })();
    fs::remove_dir_all(&work).ok();
    result
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::sprite::tests::{figure, recipe};

    struct Home { dir: tempfile::TempDir, store: Store }

    fn home() -> Home {
        let dir = tempfile::tempdir().unwrap();
        fs::create_dir_all(dir.path().join("assets")).unwrap();
        let store = Store::open(&dir.path().join("s.db")).unwrap();
        Home { dir, store }
    }

    impl Home {
        fn library(&self) -> PathBuf { self.dir.path().join("assets") }
        fn folders(&self) -> usize { fs::read_dir(self.library()).unwrap().count() }
    }

    /// A home with one theme that uses one picture and one character, exported.
    fn exported() -> (Home, PathBuf, String) {
        let h = home();
        let src = h.dir.path().join("girl.jpg");
        figure().to_rgb8().save(&src).unwrap();
        let a = media::import(&h.library(), &src, None).unwrap();
        h.store.save_asset(&a).unwrap();
        let wav = h.dir.path().join("rain.wav");
        fs::write(&wav, b"RIFF\x24\0\0\0WAVEfmt ").unwrap();
        let rain = media::import_sound(&h.library(), &wav, None).unwrap();
        h.store.save_asset(&rain).unwrap();
        let c = h.store.save(Shelf::Characters, &Uuid::new_v4().to_string(), "Girl", &json!({ "assetId": a.id, "recipe": recipe(), "aseprite": { "file": "/Users/someone/girl.aseprite" } })).unwrap();
        let t = h.store.save(Shelf::Themes, &Uuid::new_v4().to_string(), "Night", &json!({
            "wallpaperId": a.id, "eyesFor": { a.id.clone(): [] }, "companion": { "characterId": c.id }, "sound": { "mix": [{ "kind": "file", "assetId": rain.id }] },
            "widgets": [{ "kind": "weather", "options": { "place": { "name": "Hometown" } } }],
        })).unwrap();
        let file = h.dir.path().join("night.cdtheme");
        export(&h.store, &t.id, &file).unwrap();
        (h, file, a.id)
    }

    #[test]
    fn a_theme_survives_the_trip_with_new_ids() {
        let (_from, file, old) = exported();
        let to = home();
        let r = import(&to.store, &to.library(), &file).unwrap();
        let picture = r["assets"].as_array().unwrap().iter().find(|a| a["kind"] == "image").unwrap();
        let sound = r["assets"].as_array().unwrap().iter().find(|a| a["kind"] == "audio").unwrap();
        assert_eq!(r["theme"]["doc"]["sound"]["mix"][0]["assetId"], sound["id"]);
        assert!(Path::new(sound["file"].as_str().unwrap()).is_file());
        let new = picture["id"].as_str().unwrap();
        assert_ne!(new, old);
        assert_eq!(r["theme"]["doc"]["wallpaperId"], new);
        assert!(r["theme"]["doc"]["eyesFor"].get(new).is_some());
        assert_eq!(r["theme"]["doc"]["companion"]["characterId"], r["characters"][0]["id"]);
        assert_eq!(r["characters"][0]["doc"]["assetId"], new);
        assert!(media::still_of(&to.store.asset(new).unwrap()).is_ok());
        // Importing twice makes a second copy rather than overwriting the first.
        import(&to.store, &to.library(), &file).unwrap();
        assert_eq!((to.store.list(Shelf::Themes).unwrap().len(), to.folders()), (2, 4));
    }

    #[test]
    fn the_weather_place_stays_private() {
        let (_h, file, _) = exported();
        let mut zip = ZipArchive::new(File::open(file).unwrap()).unwrap();
        let mut text = String::new();
        zip.by_name("theme.json").unwrap().read_to_string(&mut text).unwrap();
        assert!(!text.contains("Hometown") && !text.contains("someone"));
        assert!((0..zip.len()).any(|i| format!("{:?}", zip.by_index(i).unwrap().name()).contains("sheet.png")));
    }

    fn pack(manifest: Value, files: &[(&str, &[u8])]) -> (tempfile::TempDir, PathBuf) {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("x.cdtheme");
        let mut zip = ZipWriter::new(File::create(&path).unwrap());
        zip.start_file("theme.json", SimpleFileOptions::default()).unwrap();
        zip.write_all(manifest.to_string().as_bytes()).unwrap();
        for (n, b) in files {
            zip.start_file(*n, SimpleFileOptions::default()).unwrap();
            zip.write_all(b).unwrap();
        }
        zip.finish().unwrap();
        (dir, path)
    }

    #[test]
    fn hostile_and_broken_files_leave_nothing_behind() {
        let theme = json!({ "id": "t", "name": "x", "doc": {} });
        let id = Uuid::new_v4().to_string();
        let picture = |id: &str, ext: &str| json!({ "format": 1, "theme": theme, "assets": [{ "id": id, "name": "a", "kind": "image", "ext": ext }] });
        let png = format!("assets/{id}/original.png");
        let cases = [
            pack(json!({ "format": 99, "theme": theme }), &[]),
            pack(json!({ "hello": 1 }), &[]),
            pack(picture("../../evil", "png"), &[("assets/../../evil/original.png", b"x")]),
            pack(picture(&id, "png/../../x"), &[]),
            pack(picture(&id, "sh"), &[]),
            pack(picture(&id, "png"), &[]),
            pack(picture(&id, "png"), &[(&png, b"not a picture")]),
        ];
        let h = home();
        for (i, (_d, path)) in cases.iter().enumerate() {
            assert!(import(&h.store, &h.library(), path).is_err(), "case {i}");
        }
        assert!(import(&h.store, &h.library(), &h.dir.path().join("s.db")).is_err());
        assert_eq!((h.folders(), h.store.assets().unwrap().len(), h.store.list(Shelf::Themes).unwrap().len()), (0, 0, 0));
    }
}
