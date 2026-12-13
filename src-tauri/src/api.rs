//! Everything the UI can ask for. One typed request enum, mirrored in `src/lib/api.ts`.

use crate::{
    ai::{self, claude::{self, Claude}, codex::Codex, learn, review::{self, Question}, theme::{self, Job, Order}, Provider},
    archive, aseprite, icons,
    live::{self, Control, Live, TodoChange},
    media, skillfile,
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
    /// Everything skills and memory need, loaded apart from the themes.
    LoadSkills,
    /// Saves a skill and keeps this state in its history.
    SaveSkill { id: Option<String>, name: String, doc: Value, note: String },
    SkillVersions { id: String },
    /// `claude` picks who studies; the same question goes to either.
    ExtractSkill { liked: learn::Liked, #[serde(default)] claude: bool },
    ImproveSkill { skill: Value, #[serde(default)] claude: bool },
    SuggestMemories { reaction: learn::Reaction, #[serde(default)] claude: bool },
    ClaudeStatus,
    /// Claude's opinion of a finished theme. Changes nothing.
    Review { question: Question },
    /// Remembers how a theme is now, so it can be brought back.
    KeepPoint { theme_id: String, name: String, doc: Value },
    Points { theme_id: String },
    /// Saves skills as one file that another copy of the studio can open.
    ExportSkills { ids: Vec<String>, documents: Vec<skillfile::Document>, path: PathBuf },
    ExportClaudeSkill { folder: PathBuf, slug: String, text: String, references: Vec<skillfile::Reference> },
    WriteText { path: PathBuf, text: String },
    OpenSkills { path: PathBuf },
    /// A part of a picture as its own picture. Values are fractions of its size.
    CropAsset { asset_id: String, x: f32, y: f32, width: f32, height: f32 },
    RunScript { asset_id: String, recipe: Recipe, source: String, approved: String },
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

impl Request {
    /// Everything except what widgets and progress bars ask again and again.
    pub fn is_work(&self) -> bool {
        !matches!(self, Self::SystemLoad | Self::Weather { .. } | Self::Playing | Self::Generation | Self::SavedAt { .. } | Self::Todos { .. })
    }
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
                    "power": self.store.setting("power")?,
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
                if matches!(shelf, Shelf::Skills) {
                    self.store.forget_versions(&id)?;
                }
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
            Request::LoadSkills => json!({
                "skills": self.store.list(Shelf::Skills)?,
                "collections": self.store.list(Shelf::Collections)?,
                "memories": self.store.list(Shelf::Memories)?,
                "snapshots": self.store.list(Shelf::Snapshots)?,
                "feedback": self.store.list(Shelf::Feedback)?,
                "usage": self.store.usage()?,
                "settings": { "learning": self.store.setting("learning")?, "baseline": self.store.setting("baseline")?, "secondEyes": self.store.setting("secondEyes")? },
            }),
            Request::SaveSkill { id, name, mut doc, note } => {
                let name = name.trim();
                if name.is_empty() {
                    bail!("Give the skill a name first");
                }
                let id = id.unwrap_or_else(|| uuid::Uuid::new_v4().to_string());
                doc = skillfile::clean(doc);
                let version = self.store.keep_version(&id, name, &note, &doc)?;
                doc["version"] = json!(version);
                json!(self.store.save(Shelf::Skills, &id, name, &doc)?)
            }
            Request::SkillVersions { id } => json!(self.store.versions(&id)?),
            Request::ExtractSkill { liked, claude } => {
                let (a, b) = (self.viewable(&liked.results, 3)?, self.viewable(&liked.references, 3)?);
                learn::extract(self.reader(claude)?.as_mut(), &liked, &a, &b)?
            }
            Request::ImproveSkill { skill, claude } => learn::improve(self.reader(claude)?.as_mut(), &skillfile::clean(skill))?,
            Request::SuggestMemories { reaction, claude } => {
                let files = self.viewable(&reaction.results, 2)?;
                learn::remember(self.reader(claude)?.as_mut(), &reaction, &files)?
            }
            Request::ClaudeStatus => json!(claude::status()?),
            Request::Review { mut question } => {
                let mut pictures = vec![];
                if let Some(b64) = question.desktop.take() {
                    pictures.push(("The finished desktop, exactly as it looks now".to_string(), image::load_from_memory(&B64.decode(b64)?)?));
                }
                for p in question.pictures.iter().take(8) {
                    // Something deleted since is simply not shown.
                    if let Ok(img) = self.store.asset(&p.asset_id).and_then(|a| media::decode(&theme::viewable(&a))) {
                        pictures.push((p.label.clone(), img));
                    }
                }
                let mut claude = Claude::new()?;
                let mut answer = review::review(&mut claude, &question, &pictures)?;
                answer["model"] = ai::Session::about(&claude)["model"].clone();
                answer
            }
            Request::KeepPoint { theme_id, name, doc } => {
                let doc = json!({ "themeId": theme_id, "state": doc });
                let kept = self.store.save(Shelf::Points, &uuid::Uuid::new_v4().to_string(), &name, &doc)?;
                self.store.prune_points(&theme_id, 30)?;
                json!(kept)
            }
            Request::Points { theme_id } => json!(self.store.list(Shelf::Points)?.into_iter().filter(|p| p.doc["themeId"] == theme_id.as_str()).collect::<Vec<_>>()),
            Request::ExportSkills { ids, documents, path } => {
                skillfile::export(&self.store, &ids, &documents, &path)?;
                Value::Null
            }
            Request::ExportClaudeSkill { folder, slug, text, references } => json!(skillfile::export_claude(&self.store, &folder, &slug, &text, &references)?),
            Request::WriteText { path, text } => {
                skillfile::write_text(&path, &text)?;
                Value::Null
            }
            Request::OpenSkills { path } => skillfile::open(&self.store, &self.root.join("assets"), &path)?,
            Request::CropAsset { asset_id, x, y, width, height } => {
                let asset = self.store.asset(&asset_id)?;
                let img = media::still_of(&asset)?;
                let at = |v: f32, full: u32| (v.clamp(0.0, 1.0) * full as f32).round() as u32;
                let (l, t) = (at(x, img.width()), at(y, img.height()));
                let (w, h) = (at(width, img.width()).min(img.width() - l), at(height, img.height()).min(img.height() - t));
                if w < 4 || h < 4 {
                    bail!("Choose a larger part of the picture");
                }
                json!(self.keep_picture(&format!("Part of {}", asset.name), &img.crop_imm(l, t, w, h).to_rgba8())?)
            }
            Request::RunScript { asset_id, recipe, source, approved } => {
                let app = self.aseprite()?.context("Aseprite isn't set up. Choose it in Settings")?;
                json!(aseprite::run_script(&app, &sprite::ase::encode(&self.render(&asset_id, &recipe)?)?, &source, &approved)?)
            }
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
                if !["mode", "activeTheme", "learning", "baseline", "secondEyes", "power"].contains(&key.as_str()) {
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
        if order.references.is_empty() && order.brief.trim().is_empty() && order.find_eyes.is_none() && order.draw_layer.is_none() && order.icons.is_none()
            && order.replay.is_none() && order.improve.is_none() {
            bail!("Add a picture or describe the theme first");
        }
        let job = Job::new(&order);
        *slot = Some(job.clone());
        let (studio, running) = (self.clone(), job.clone());
        std::thread::spawn(move || {
            let _awake = crate::awake::Awake::new(true);
            let library = studio.root.join("assets");
            let started = std::time::Instant::now();
            let result = if order.compare.is_some() {
                (0..2).try_for_each(|side| {
                    let mut s = studio.ai.session(running.stop.clone())?;
                    theme::sample(s.as_mut(), &studio.store, &library, &order, &running, side)
                })
            } else {
                studio.ai.session(running.stop.clone()).and_then(|mut s| {
                    let (result, about, calls) = theme::run_recorded(s.as_mut(), &studio.store, &library, &order, &running);
                    if order.find_eyes.is_none() {
                        // A record that can't be kept is no reason to lose the result.
                        let kept = studio.record(&order, &running, about, &calls, started.elapsed().as_secs()).unwrap_or(false);
                        running.update(|p| p.recorded = kept);
                    }
                    result
                })
            };
            running.update(|p| {
                p.error = result.err().map(|e| format!("{e:#}"));
                p.done = true;
            });
        });
        Ok(job)
    }

    /// Writes down a generation that produced something, and counts the skills it used.
    fn record(&self, order: &Order, job: &Job, about: Value, calls: &[ai::record::Call], seconds: u64) -> Result<bool> {
        let p = job.read();
        let id = |a: &Option<media::Asset>| a.as_ref().map(|a| a.id.clone());
        let made = p.wallpaper.is_some() || p.character.is_some() || p.layer.is_some() || !p.icons.is_empty();
        if !made {
            return Ok(false);
        }
        let doc = json!({
            "schemaVersion": 1, "saved": false, "themeId": order.theme_id, "app": env!("CARGO_PKG_VERSION"), "seconds": seconds,
            "order": {
                "brief": order.brief, "references": order.references, "wallpaper": order.wallpaper, "character": order.character,
                "shape": order.shape, "drawLayer": order.draw_layer, "icons": order.icons, "improve": order.improve, "guides": order.guides,
            },
            "about": about, "calls": calls, "applied": order.applied,
            "outputs": {
                "wallpaper": id(&p.wallpaper), "character": id(&p.character), "layer": id(&p.layer),
                "icons": p.icons.iter().map(|i| json!({ "slot": i.slot, "assetId": i.asset.id })).collect::<Vec<_>>(), "eyes": p.eyes,
            },
        });
        self.store.save(Shelf::Snapshots, &p.id, p.name.as_deref().unwrap_or("Generation"), &skillfile::clean(doc))?;
        self.store.prune_snapshots(40)?;
        for s in order.applied.as_array().into_iter().flatten().filter(|s| s["kind"] == "skill") {
            if let Some(id) = s["id"].as_str() {
                self.store.count_use(id)?;
            }
        }
        Ok(true)
    }

    /// Who reads pictures and words. Drawing always goes to the drawing provider.
    fn reader(&self, claude: bool) -> Result<Box<dyn ai::Session>> {
        if claude { Ok(Box::new(Claude::new()?)) } else { self.ai.session(Arc::default()) }
    }

    fn render(&self, asset_id: &str, recipe: &Recipe) -> Result<sprite::Rendered> {
        sprite::render(&media::still_of(&self.store.asset(asset_id)?)?, recipe, &|id| media::still_of(&self.store.asset(id)?))
    }

    /// Files to show the AI, at most `most` of them. Pictures that are gone are skipped.
    fn viewable(&self, ids: &[String], most: usize) -> Result<Vec<PathBuf>> {
        Ok(ids.iter().filter_map(|id| self.store.asset(id).ok()).take(most).map(|a| theme::viewable(&a)).collect())
    }

    fn keep_frames(&self, name: &str, strip: &RgbaImage) -> Result<media::Asset> {
        self.keep_picture(&format!("{name} frames.png"), strip)
    }

    fn keep_picture(&self, name: &str, strip: &RgbaImage) -> Result<media::Asset> {
        let library = self.root.join("assets");
        let temp = library.join(format!("new-{}.png", uuid::Uuid::new_v4()));
        strip.save(&temp)?;
        let asset = media::import(&library, &temp, Some(&format!("{}.png", name.trim_end_matches(".png"))));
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
        for shelf in [Shelf::Themes, Shelf::Characters, Shelf::Skills, Shelf::Snapshots] {
            // Records nobody saved are only a short history and don't hold on to anything.
            let kept = |r: &&crate::store::Record| !matches!(shelf, Shelf::Snapshots) || r.doc["saved"] == true;
            if let Some(user) = self.store.list(shelf)?.iter().filter(kept).find(|r| r.doc.to_string().contains(id)) {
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

    #[test]
    fn skills_keep_their_history_across_restarts() {
        let dir = tempfile::tempdir().unwrap();
        let s = Studio::open(dir.path()).unwrap();
        let save = |s: &Arc<Studio>, id: Value, rules: &str, note: &str| call(s, json!({ "op": "saveSkill", "id": id, "name": "Crisp", "doc": { "rules": rules }, "note": note })).unwrap();
        let a = save(&s, Value::Null, "one", "Created");
        save(&s, a["id"].clone(), "two sk-abcdefghijklmnopqrstuvwx", "Edited");
        s.store.count_use(a["id"].as_str().unwrap()).unwrap();
        drop(s);
        let s = Studio::open(dir.path()).unwrap();
        let all = call(&s, json!({ "op": "loadSkills" })).unwrap();
        assert_eq!((&all["skills"][0]["doc"]["rules"], &all["skills"][0]["doc"]["version"]), (&json!("two [removed]"), &json!(2)));
        assert_eq!(all["usage"][a["id"].as_str().unwrap()]["uses"], 1);
        let v = call(&s, json!({ "op": "skillVersions", "id": a["id"] })).unwrap();
        assert_eq!((v[0]["note"].as_str(), v[1]["doc"]["rules"].as_str()), (Some("Edited"), Some("one")));
        call(&s, json!({ "op": "deleteRecord", "shelf": "skills", "id": a["id"] })).unwrap();
        assert!(call(&s, json!({ "op": "skillVersions", "id": a["id"] })).unwrap().as_array().unwrap().is_empty());
    }

    #[test]
    fn saved_records_stay_and_protect_their_pictures() {
        let dir = tempfile::tempdir().unwrap();
        let src = dir.path().join("a.png");
        sprite::tests::figure().save(&src).unwrap();
        let s = Studio::open(&dir.path().join("lib")).unwrap();
        let a = call(&s, json!({ "op": "importAsset", "path": src })).unwrap()["id"].clone();
        for i in 0..5 {
            s.store.save(Shelf::Snapshots, &format!("s{i}"), "x", &json!({ "saved": i == 0, "outputs": { "wallpaper": a } })).unwrap();
            std::thread::sleep(std::time::Duration::from_millis(2));
        }
        s.store.prune_snapshots(2).unwrap();
        let mut left: Vec<_> = s.store.list(Shelf::Snapshots).unwrap().into_iter().map(|r| r.id).collect();
        left.sort();
        assert_eq!(left, ["s0", "s3", "s4"]);
        assert!(call(&s, json!({ "op": "deleteAsset", "assetId": a })).is_err());
        call(&s, json!({ "op": "deleteRecord", "shelf": "snapshots", "id": "s0" })).unwrap();
        call(&s, json!({ "op": "deleteAsset", "assetId": a })).unwrap();
    }

    /// Version 1.0.0 had no tables for skills.
    #[test]
    fn libraries_from_before_skills_still_open() {
        let dir = tempfile::tempdir().unwrap();
        fs::create_dir_all(dir.path()).unwrap();
        let db = rusqlite::Connection::open(dir.path().join("studio.db")).unwrap();
        db.execute_batch("CREATE TABLE themes (id TEXT PRIMARY KEY, name TEXT NOT NULL, created INTEGER NOT NULL, updated INTEGER NOT NULL, doc TEXT NOT NULL);
            INSERT INTO themes VALUES ('t', 'Old', 1, 1, '{\"prompt\":\"hi\"}'); PRAGMA user_version = 1;").unwrap();
        drop(db);
        let s = Studio::open(dir.path()).unwrap();
        assert_eq!(call(&s, json!({ "op": "load" })).unwrap()["themes"][0]["doc"]["prompt"], "hi");
        assert!(call(&s, json!({ "op": "loadSkills" })).unwrap()["skills"].as_array().unwrap().is_empty());
    }
}
