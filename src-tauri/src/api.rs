//! Everything the UI can ask for. One typed request enum, mirrored in `src/lib/api.ts`.

use crate::{
    ai::{self, codex::Codex, theme::{Job, Order}, Provider},
    archive, aseprite, icons,
    live::{self, Control, Live, TodoChange},
    media,
    sprite::{self, Recipe},
    store::{Shelf, Store},
};
use anyhow::{bail, Context, Result};
use base64::{engine::general_purpose::STANDARD as B64, Engine};
use image::{ImageFormat, RgbaImage};
use serde::Deserialize;
use serde_json::{json, Value};
use std::{
    fs,
    io::Cursor,
    path::{Path, PathBuf},
    sync::{atomic::Ordering, Arc, Mutex},
};

#[derive(Debug, Deserialize)]
#[serde(tag = "op", rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum Request {
    /// Everything needed to draw the first screen.
    Load,
    ImportAsset { path: PathBuf },
    ImportSound { path: PathBuf },
    /// Supplies a video's still frame, captured by the webview.
    SetStill { asset_id: String, png_base64: String },
    DeleteAsset { asset_id: String },
    SaveRecord { shelf: Shelf, id: Option<String>, name: String, doc: Value },
    DeleteRecord { shelf: Shelf, id: String },
    ExportTheme { id: String, path: PathBuf },
    ImportTheme { path: PathBuf },
    /// Keeps an icon drawn by the UI.
    KeepIcon { slot: String, png_base64: String },
    /// Folders whose icon this app changed.
    Folders,
    DressFolders { folders: Vec<icons::Wish> },
    /// Gives folders back the icon they had before. None means all of them.
    UndressFolders { paths: Option<Vec<String>> },
    RenderSprite { asset_id: String, recipe: Recipe },
    ExportSprite { asset_id: String, recipe: Recipe, name: String, dir: PathBuf },
    OpenInAseprite { asset_id: String, recipe: Recipe, name: String, character_id: String },
    /// Keeps a strip of hand-drawn frames.
    KeepFrames { name: String, png_base64: String },
    /// Reads animations made in Aseprite or elsewhere.
    OpenAnimations { path: PathBuf },
    /// When a file opened from here in Aseprite was last saved, in Unix milliseconds.
    SavedAt { path: PathBuf },
    SetSetting { key: String, value: Option<String> },
    Aseprite,
    SetAsepritePath { path: Option<String> },
    AiAccount,
    AiSignIn,
    /// Starts making a theme in the background. Follow it with `Generation`.
    Generate { order: Order },
    Generation,
    StopGeneration,
    /// Lines for the companion, written by the AI provider.
    WriteLines { character_asset_id: Option<String>, brief: String },
    SystemLoad,
    Places { query: String },
    Weather { latitude: f64, longitude: f64, fahrenheit: bool },
    Playing,
    ControlMusic { app: String, control: Control },
    /// Reads the to-do list, after making a change if there is one.
    Todos { change: Option<TodoChange> },
}

pub struct Studio {
    root: PathBuf,
    store: Store,
    ai: Box<dyn Provider>,
    job: Mutex<Option<Job>>,
    live: Live,
}

impl Studio {
    pub fn open(root: &Path) -> Result<Arc<Self>> {
        fs::create_dir_all(root.join("assets"))
            .with_context(|| format!("Can't create the studio library in {}", root.display()))?;
        Ok(Arc::new(Self {
            root: root.into(),
            store: Store::open(&root.join("studio.db"))?,
            ai: Box::new(Codex),
            job: Mutex::new(None),
            live: Live::default(),
        }))
    }

    pub fn setting(&self, key: &str) -> Option<String> {
        self.store.setting(key).ok().flatten()
    }

    pub fn set_setting(&self, key: &str, value: Option<&str>) -> Result<()> {
        self.store.set_setting(key, value)
    }

    fn job(&self) -> Option<Job> {
        self.job.lock().unwrap_or_else(|e| e.into_inner()).clone()
    }

    pub fn handle(self: &Arc<Self>, request: Request) -> Result<Value> {
        Ok(match request {
            Request::Load => json!({
                "themes": self.store.list(Shelf::Themes)?,
                "characters": self.store.list(Shelf::Characters)?,
                "assets": self.store.assets()?,
                "settings": {
                    "mode": self.store.setting("mode")?,
                    "activeTheme": self.store.setting("activeTheme")?,
                },
            }),
            Request::ImportAsset { path } => {
                let asset = media::import(&self.root.join("assets"), &path, None)?;
                self.store.save_asset(&asset)?;
                json!(asset)
            }
            Request::ImportSound { path } => {
                let asset = media::import_sound(&self.root.join("assets"), &path, None)?;
                self.store.save_asset(&asset)?;
                json!(asset)
            }
            Request::SetStill { asset_id, png_base64 } => {
                let mut asset = self.store.asset(&asset_id)?;
                let still = image::load_from_memory(&B64.decode(png_base64)?)?;
                media::attach_still(&mut asset, &still)?;
                self.store.save_asset(&asset)?;
                json!(asset)
            }
            Request::DeleteAsset { asset_id } => self.delete_asset(&asset_id)?,
            Request::SaveRecord { shelf, id, name, doc } => {
                let name = name.trim();
                if name.is_empty() {
                    bail!("Give it a name first");
                }
                let id = id.unwrap_or_else(|| uuid::Uuid::new_v4().to_string());
                json!(self.store.save(shelf, &id, name, &doc)?)
            }
            Request::DeleteRecord { shelf, id } => {
                self.store.delete(shelf, &id)?;
                Value::Null
            }
            Request::ExportTheme { id, path } => {
                archive::export(&self.store, &id, &path)?;
                Value::Null
            }
            Request::ImportTheme { path } => archive::import(&self.store, &self.root.join("assets"), &path)?,
            Request::KeepIcon { slot, png_base64 } => {
                let img = image::load_from_memory(&B64.decode(png_base64)?)?.to_rgba8();
                json!(icons::keep(&self.store, &self.root.join("assets"), &slot, &img)?)
            }
            Request::Folders => json!(icons::folders(&self.store)?),
            Request::DressFolders { folders } => json!(icons::dress(&self.store, &self.root.join("icons"), folders)?),
            Request::UndressFolders { paths } => json!(icons::undress(&self.store, paths)?),
            Request::RenderSprite { asset_id, recipe } => {
                let r = self.render(&asset_id, &recipe)?;
                let (sheet, _) = sprite::export::sheet(&r);
                let (w, h) = r.clips[0].frames[0].dimensions();
                json!({
                    "sheet": data_url(&sheet)?,
                    "still": data_url(&r.base)?,
                    "stillWidth": r.base.width(), "stillHeight": r.base.height(),
                    "frameWidth": w, "frameHeight": h,
                })
            }
            Request::ExportSprite { asset_id, recipe, name, dir } => {
                let r = self.render(&asset_id, &recipe)?;
                let dir = unused(&dir.join(sprite::export::file_name(&name)));
                let files = sprite::export::kit(&r, &name, &dir)?;
                json!({ "dir": dir, "files": files })
            }
            Request::OpenInAseprite { asset_id, recipe, name, character_id } => {
                let app = self.aseprite()?.context("Aseprite isn't set up. Choose it in Settings")?;
                // character_id becomes a folder name, so accept only what we generate.
                let id = uuid::Uuid::parse_str(&character_id).context("Save the character first")?;
                let dir = self.root.join("characters").join(id.to_string());
                fs::create_dir_all(&dir)?;
                // Never overwrite a file the user may have edited by hand.
                let file = unused(&dir.join(format!("{}.aseprite", sprite::export::file_name(&name))));
                fs::write(&file, sprite::ase::encode(&self.render(&asset_id, &recipe)?)?)?;
                aseprite::open(&app, &file)?;
                json!({ "file": file, "savedAt": saved_at(&file)? })
            }
            Request::KeepFrames { name, png_base64 } => {
                let strip = image::load_from_memory(&B64.decode(png_base64)?)?.to_rgba8();
                json!(self.keep_frames(&name, &strip)?)
            }
            Request::OpenAnimations { path } => {
                let clips = sprite::frames::open(&path, self.aseprite()?.as_ref())?;
                json!(clips.iter()
                    .map(|c| {
                        let asset = self.keep_frames(&c.name, &sprite::frames::strip(&c.frames))?;
                        Ok(json!({ "name": c.name, "fps": c.fps, "holds": c.holds, "asset": asset }))
                    })
                    .collect::<Result<Vec<_>>>()?)
            }
            Request::SavedAt { path } => {
                // Only files this app made for Aseprite, so the UI can't probe the rest of the disk.
                let path = fs::canonicalize(&path)?;
                if !path.starts_with(fs::canonicalize(self.root.join("characters"))?) {
                    bail!("Not a file from here");
                }
                json!(saved_at(&path)?)
            }
            Request::SetSetting { key, value } => {
                if !["mode", "activeTheme"].contains(&key.as_str()) {
                    bail!("Unknown setting {key}");
                }
                self.store.set_setting(&key, value.as_deref())?;
                Value::Null
            }
            Request::Aseprite => self.aseprite_status()?,
            Request::SetAsepritePath { path } => {
                let path = match path {
                    Some(p) => Some(aseprite::check(Path::new(&p))?.path.to_string_lossy().into_owned()),
                    None => None,
                };
                self.store.set_setting("asepritePath", path.as_deref())?;
                self.aseprite_status()?
            }
            Request::AiAccount => json!(self.ai.account()?),
            Request::AiSignIn => json!(self.ai.sign_in()?),
            Request::Generate { order } => json!(self.generate(order)?.read()),
            Request::Generation => json!(self.job().map(|j| j.read())),
            Request::StopGeneration => {
                if let Some(job) = self.job() {
                    job.stop.store(true, Ordering::Relaxed);
                }
                Value::Null
            }
            Request::WriteLines { character_asset_id, brief } => {
                let asset = character_asset_id.map(|id| self.store.asset(&id)).transpose()?;
                json!(ai::theme::lines(self.ai.session(Arc::default())?.as_mut(), asset.as_ref(), &brief)?)
            }
            Request::SystemLoad => self.live.system(),
            Request::Places { query } => live::places(&query)?,
            Request::Weather { latitude, longitude, fahrenheit } => self.live.weather(latitude, longitude, fahrenheit)?,
            Request::Playing => live::playing(),
            Request::ControlMusic { app, control } => {
                live::control(&app, control)?;
                Value::Null
            }
            Request::Todos { change } => json!(self.live.todo(&self.store, change)?),
        })
    }

    fn generate(self: &Arc<Self>, order: Order) -> Result<Job> {
        let mut slot = self.job.lock().unwrap_or_else(|e| e.into_inner());
        if slot.as_ref().is_some_and(|j| !j.read().done) {
            bail!("Another theme is still being made");
        }
        if order.references.is_empty() && order.brief.trim().is_empty() && order.find_eyes.is_none() && order.draw_layer.is_none() && order.icons.is_none() {
            bail!("Add a picture or describe the theme first");
        }
        let job = Job::new(&order);
        *slot = Some(job.clone());
        let (studio, running) = (self.clone(), job.clone());
        std::thread::spawn(move || {
            let result = studio.ai.session(running.stop.clone()).and_then(|mut s| {
                ai::theme::run(s.as_mut(), &studio.store, &studio.root.join("assets"), &order, &running)
            });
            running.update(|p| {
                p.error = result.err().map(|e| format!("{e:#}"));
                p.done = true;
            });
        });
        Ok(job)
    }

    fn render(&self, asset_id: &str, recipe: &Recipe) -> Result<sprite::Rendered> {
        sprite::render(&media::still_of(&self.store.asset(asset_id)?)?, recipe, &|id| media::still_of(&self.store.asset(id)?))
    }

    fn keep_frames(&self, name: &str, strip: &RgbaImage) -> Result<media::Asset> {
        let library = self.root.join("assets");
        let temp = library.join(format!("frames-{}.png", uuid::Uuid::new_v4()));
        strip.save(&temp)?;
        let asset = media::import(&library, &temp, Some(&format!("{name} frames.png")));
        fs::remove_file(&temp).ok();
        let asset = asset?;
        self.store.save_asset(&asset)?;
        Ok(asset)
    }

    fn aseprite(&self) -> Result<Option<aseprite::Aseprite>> {
        Ok(aseprite::detect(self.store.setting("asepritePath")?.as_deref()))
    }

    fn aseprite_status(&self) -> Result<Value> {
        Ok(json!({ "found": self.aseprite()?, "configured": self.store.setting("asepritePath")? }))
    }

    fn delete_asset(&self, id: &str) -> Result<Value> {
        for shelf in [Shelf::Themes, Shelf::Characters] {
            if let Some(user) = self.store.list(shelf)?.iter().find(|r| r.doc.to_string().contains(id)) {
                bail!("“{}” uses this upload. Remove it there first", user.name);
            }
        }
        let asset = self.store.asset(id)?;
        self.store.delete_asset(id)?;
        if let Some(dir) = Path::new(&asset.file).parent().filter(|d| d.starts_with(self.root.join("assets"))) {
            fs::remove_dir_all(dir).ok();
        }
        Ok(Value::Null)
    }
}

fn saved_at(path: &Path) -> Result<i64> {
    Ok(fs::metadata(path)?.modified()?.duration_since(std::time::UNIX_EPOCH)?.as_millis() as i64)
}

fn data_url(img: &RgbaImage) -> Result<String> {
    let mut png = Cursor::new(vec![]);
    img.write_to(&mut png, ImageFormat::Png)?;
    Ok(format!("data:image/png;base64,{}", B64.encode(png.into_inner())))
}

/// `name`, else `name 2`, `name 3`…
fn unused(path: &Path) -> PathBuf {
    let stem = path.file_stem().unwrap_or_default().to_string_lossy().into_owned();
    let ext = path.extension().map(|e| format!(".{}", e.to_string_lossy())).unwrap_or_default();
    (1..)
        .map(|n| if n == 1 { path.to_path_buf() } else { path.with_file_name(format!("{stem} {n}{ext}")) })
        .find(|p| !p.exists())
        .unwrap()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn call(s: &Arc<Studio>, v: Value) -> Result<Value> {
        s.handle(serde_json::from_value(v)?)
    }

    fn recipe() -> Value {
        serde_json::to_value(sprite::tests::recipe()).unwrap()
    }

    #[test]
    fn upload_to_export_and_reopen() {
        let dir = tempfile::tempdir().unwrap();
        let src = dir.path().join("girl.png");
        sprite::tests::figure().save(&src).unwrap();
        let root = dir.path().join("lib");
        let s = Studio::open(&root).unwrap();
        let asset = call(&s, json!({ "op": "importAsset", "path": src })).unwrap();
        let id = &asset["id"];
        assert_eq!(asset["width"], 200);
        assert!(Path::new(asset["thumb"].as_str().unwrap()).exists());

        let theme = call(&s, json!({ "op": "saveRecord", "shelf": "themes", "id": null, "name": "A", "doc": { "wallpaper": id } })).unwrap();
        let err = call(&s, json!({ "op": "deleteAsset", "assetId": id })).unwrap_err();
        assert!(err.to_string().contains("uses this upload"));

        let out = dir.path().join("out");
        let export = json!({ "op": "exportSprite", "assetId": id, "recipe": recipe(), "name": "My Girl", "dir": out });
        let first = call(&s, export.clone()).unwrap();
        for f in first["files"].as_array().unwrap() {
            assert!(Path::new(first["dir"].as_str().unwrap()).join(f.as_str().unwrap()).exists());
        }
        assert_ne!(call(&s, export).unwrap()["dir"], first["dir"], "a second export must not overwrite");

        drop(s);
        let s = Studio::open(&root).unwrap();
        assert_eq!(call(&s, json!({ "op": "load" })).unwrap()["themes"][0]["id"], theme["id"]);
        call(&s, json!({ "op": "deleteRecord", "shelf": "themes", "id": theme["id"] })).unwrap();
        call(&s, json!({ "op": "deleteAsset", "assetId": id })).unwrap();
        assert!(!Path::new(asset["file"].as_str().unwrap()).exists());
    }

    #[test]
    fn bad_files_are_refused_and_leave_nothing() {
        let dir = tempfile::tempdir().unwrap();
        let s = Studio::open(&dir.path().join("lib")).unwrap();
        for name in ["notes.txt", "fake.png"] {
            let p = dir.path().join(name);
            fs::write(&p, "hello").unwrap();
            assert!(call(&s, json!({ "op": "importAsset", "path": p })).is_err());
        }
        assert_eq!(fs::read_dir(dir.path().join("lib/assets")).unwrap().count(), 0);
    }
}
