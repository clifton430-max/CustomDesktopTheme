//! The generation pipeline: understand the references, then make each requested part.
//! Finished parts are kept even if a later one fails.

use super::Session;
use crate::{icons, media, sprite::poses, store::Store};
use anyhow::{Context, Result};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{
    path::{Path, PathBuf},
    sync::{atomic::AtomicBool, Arc, Mutex},
};

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Order {
    pub theme_id: String,
    pub brief: String,
    pub references: Vec<String>,
    pub wallpaper: bool,
    pub character: bool,
    /// Shape of the screen, such as "16:10".
    pub shape: String,
    /// Only look for eyes in this existing upload.
    pub find_eyes: Option<String>,
    /// Only draw one see-through picture, described here, to match the first reference.
    #[serde(default)]
    pub draw_layer: Option<String>,
    /// Only draw a set of folder icons to match the first reference. May hold extra wishes.
    #[serde(default)]
    pub icons: Option<String>,
}

#[derive(Debug, Clone, Copy, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub enum Step {
    Study,
    Wallpaper,
    Eyes,
    Character,
    Layer,
    Icons,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct Eye {
    x: f32,
    y: f32,
    rx: f32,
    ry: f32,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Progress {
    pub id: String,
    pub theme_id: String,
    pub steps: Vec<Step>,
    pub current: usize,
    pub done: bool,
    pub error: Option<String>,
    pub name: Option<String>,
    pub wallpaper: Option<media::Asset>,
    /// `None` until looked for; empty when there are none.
    pub eyes: Option<Vec<Eye>>,
    pub character: Option<media::Asset>,
    pub layer: Option<media::Asset>,
    pub icons: Vec<icons::Made>,
}

#[derive(Clone)]
pub struct Job {
    pub progress: Arc<Mutex<Progress>>,
    pub stop: Arc<AtomicBool>,
}

impl Job {
    pub fn new(order: &Order) -> Self {
        let steps = if order.find_eyes.is_some() {
            vec![Step::Eyes]
        } else if order.draw_layer.is_some() {
            vec![Step::Layer]
        } else if order.icons.is_some() {
            vec![Step::Icons]
        } else {
            [(Step::Study, true), (Step::Wallpaper, order.wallpaper), (Step::Eyes, order.wallpaper), (Step::Character, order.character)]
                .into_iter().filter(|s| s.1).map(|s| s.0).collect()
        };
        Self {
            stop: Arc::default(),
            progress: Arc::new(Mutex::new(Progress {
                id: uuid::Uuid::new_v4().to_string(),
                theme_id: order.theme_id.clone(),
                steps, current: 0, done: false, error: None, name: None, wallpaper: None, eyes: None, character: None, layer: None, icons: vec![],
            })),
        }
    }

    pub fn read(&self) -> Progress {
        self.progress.lock().unwrap_or_else(|e| e.into_inner()).clone()
    }

    pub fn update(&self, f: impl FnOnce(&mut Progress)) {
        f(&mut self.progress.lock().unwrap_or_else(|e| e.into_inner()));
    }

    fn enter(&self, step: Step) {
        self.update(|p| p.current = p.steps.iter().position(|s| *s == step).unwrap_or(p.current));
    }
}

fn object(fields: Value) -> Value {
    let required: Vec<_> = fields.as_object().into_iter().flatten().map(|(k, _)| k.clone()).collect();
    json!({ "type": "object", "additionalProperties": false, "required": required, "properties": fields })
}

pub fn run(session: &mut dyn Session, store: &Store, library: &Path, order: &Order, job: &Job) -> Result<()> {
    if let Some(id) = &order.find_eyes {
        job.enter(Step::Eyes);
        let eyes = find_eyes(session, &viewable(&store.asset(id)?))?;
        job.update(|p| p.eyes = Some(eyes));
        return Ok(());
    }

    if let Some(what) = &order.draw_layer {
        job.enter(Step::Layer);
        let pictures: Vec<PathBuf> = order.references.first().map(|id| store.asset(id)).transpose()?.iter().map(viewable).collect();
        let file = session.draw(&format!(
            "One separate piece of artwork on a genuinely transparent background, to be layered over the attached desktop wallpaper: {}\n\
             Match the wallpaper's line work, shading, palette and light. Show the whole piece with a small empty margin. \
             No background, floor, shadow on the ground, frame, text or watermark.", what.trim()), &pictures)?;
        if !media::decode(&file)?.to_rgba8().pixels().any(|p| p[3] < 16) {
            anyhow::bail!("The picture came back with a solid background. Try again, or describe a single object");
        }
        let name: String = what.trim().chars().take(40).collect();
        let asset = media::import(library, &file, Some(&format!("{name}.png")))?;
        store.save_asset(&asset)?;
        job.update(|p| p.layer = Some(asset));
        return Ok(());
    }

    if let Some(wishes) = &order.icons {
        job.enter(Step::Icons);
        let pictures: Vec<PathBuf> = order.references.first().map(|id| store.asset(id)).transpose()?.iter().map(viewable).collect();
        let list: Vec<String> = icons::SLOTS.iter().enumerate().map(|(i, (_, what))| format!("{} {what}", i + 1)).collect();
        let wishes = if wishes.trim().is_empty() { String::new() } else { format!("Wishes: {}\n", wishes.trim()) };
        let file = session.draw(&format!(
            "A sheet of nine desktop folder icons on a genuinely transparent background, square picture, in a strict grid of 3 columns by 3 rows \
             with equal cells, wide empty gaps, and nothing crossing between cells. They are one family: the same folder seen from the same angle at \
             the same size, each with one bold emblem on its front.\n\
             Take the palette, materials, line work and mood from the attached wallpaper, and let its details decorate the folder itself.\n{wishes}\
             Emblems, left to right, top to bottom: {}.\n\
             Each must be recognizable when it is tiny: thick shapes, strong contrast between emblem and folder, a clear outline. \
             No text, letters, labels, shadows outside the folder, background or grid lines.", list.join("; ")), &pictures)?;
        let cut = crate::sprite::poses::grid(&media::decode(&file)?, 3, 3).context("The icons came out overlapping. Try again")?;
        let made = cut.iter().zip(icons::SLOTS)
            .map(|(img, (slot, _))| icons::keep(store, library, slot, img))
            .collect::<Result<Vec<_>>>()?;
        job.update(|p| p.icons = made);
        return Ok(());
    }

    job.enter(Step::Study);
    let pictures = order.references.iter().take(6)
        .map(|id| Ok(viewable(&store.asset(id)?)))
        .collect::<Result<Vec<_>>>()?;
    let brief = if order.brief.trim().is_empty() { "No brief was given. Stay close to the references." } else { order.brief.trim() };
    let text = json!({ "type": "string" });
    let plan = session.ask(&format!(
        "Study the attached reference pictures and plan a coordinated desktop theme.\n\
         The person's brief, which wins over the references where they differ:\n<brief>\n{brief}\n</brief>\n\n\
         The wallpaper and the small desktop companion are made separately. A request about one, such as pixel art for the companion, must not change the other.\n\n\
         Return:\n\
         - name: two or three evocative words, no punctuation.\n\
         - character: the main character's lasting features (hair, eyes, horns or ears, outfit, colors), precise enough to redraw them. Empty if there is no character and the brief doesn't ask for one.\n\
         - style: the wallpaper's line work, shading, texture and rendering. Follow the references unless the brief asks for another wallpaper style.\n\
         - scene: what the wallpaper shows, where, its light, palette and mood.\n\
         - companion: who or what the small desktop companion is. Use the character, or if there is none, a creature that belongs in this world."),
        &pictures,
        object(json!({ "name": text, "character": text, "style": text, "scene": text, "companion": text })))?;
    let part = |k: &str| plan[k].as_str().unwrap_or("").to_string();
    job.update(|p| p.name = Some(part("name")).filter(|n| !n.trim().is_empty()));

    if order.wallpaper {
        job.enter(Step::Wallpaper);
        let figure = if part("character").is_empty() { String::new() } else {
            format!("Character: {}. Show them looking at the viewer with large, unobstructed irises and visible eye whites, right of center, seen from the chest up unless the brief says otherwise.\n", part("character"))
        };
        let file = session.draw(&format!(
            "A desktop wallpaper, landscape {}, highest available resolution.\nScene: {}\n{figure}Style: {}. Match the references.\n\
             Keep the left third quiet and low in contrast for desktop icons. Fill the whole frame to every edge. \
             No text, numbers, interface, border or watermark.",
            order.shape, part("scene"), part("style")), &[])?;
        let asset = media::import(library, &file, Some("Wallpaper.png"))?;
        store.save_asset(&asset)?;
        let path = PathBuf::from(&asset.file);
        job.update(|p| p.wallpaper = Some(asset));

        job.enter(Step::Eyes);
        // The wallpaper is already good without this, so a failure here isn't worth losing the rest for.
        let eyes = find_eyes(session, &path).unwrap_or_default();
        job.update(|p| p.eyes = Some(eyes));
    }

    if order.character {
        job.enter(Step::Character);
        let file = session.draw(&format!(
            "A pose sheet on a genuinely transparent background: six poses of ONE identical full-body chibi pixel-art character, \
             in a strict grid of 3 columns by 2 rows with equal cells, wide empty gaps, and nothing crossing between cells. \
             Same size, proportions, outfit and colors in every pose, and the same ground line within each row. All face three-quarter right.\n\
             Character: {}. {}\n\
             Top row: 1 standing relaxed, eyes open; 2 the same standing pose with eyes closed; 3 walking, left leg forward.\n\
             Bottom row: 4 walking, right leg forward; 5 jumping happily; 6 curled up asleep on the ground.\n\
             Crisp pixel edges, dark outline, limited palette. No text, labels, shadows, floor or grid lines.",
            part("companion"), part("character")), &[])?;
        poses::split(&media::decode(&file)?).context("The character's poses came out uneven. Try again")?;
        let asset = media::import(library, &file, Some("Character poses.png"))?;
        store.save_asset(&asset)?;
        job.update(|p| p.character = Some(asset));
    }
    Ok(())
}

/// Short things the companion can say, in its own voice.
pub fn lines(session: &mut dyn Session, character: Option<&media::Asset>, brief: &str) -> Result<Vec<String>> {
    let pictures: Vec<PathBuf> = character.map(viewable).into_iter().collect();
    let found = session.ask(
        &format!("Write 10 short things a small desktop companion says to the person at the computer. The companion is the character in the attached \
         picture, if there is one. Theme brief:\n<brief>\n{brief}\n</brief>\nGive them a distinct personality that suits their look. At most 60 characters each, \
         everyday language, no emoji, no quotation marks. Never claim to know the time, weather or what the person is doing."),
        &pictures,
        object(json!({ "lines": { "type": "array", "items": { "type": "string" } } })))?;
    let lines: Vec<String> = serde_json::from_value(found["lines"].clone())?;
    Ok(lines.into_iter().map(|l| l.trim().chars().take(120).collect::<String>()).filter(|l| !l.is_empty()).take(12).collect())
}

/// GIF and video references are sent as their still frame.
fn viewable(asset: &media::Asset) -> PathBuf {
    let file = Path::new(&asset.file);
    match asset.kind {
        media::Kind::Image if !asset.file.ends_with(".bmp") => file.into(),
        media::Kind::Video => file.with_file_name("still.png"),
        _ => file.with_file_name("thumb.png"),
    }
}

fn find_eyes(session: &mut dyn Session, picture: &Path) -> Result<Vec<Eye>> {
    let n = json!({ "type": "number" });
    let found = session.ask(
        "Find the irises in this picture so they can be animated. For the main character only, give the ellipse that tightly fits \
         each visible iris including its pupil: center x and horizontal radius rx as fractions of the picture's width, center y and \
         vertical radius ry as fractions of its height. Return an empty list if there are no open eyes.",
        &[picture.to_path_buf()],
        object(json!({ "eyes": { "type": "array", "items": object(json!({ "x": n, "y": n, "rx": n, "ry": n })) } })))?;
    let eyes: Vec<Eye> = serde_json::from_value(found["eyes"].clone())?;
    Ok(eyes.into_iter().filter(plausible).take(8).collect())
}

fn plausible(e: &Eye) -> bool {
    (0.0..=1.0).contains(&e.x) && (0.0..=1.0).contains(&e.y) && (0.002..0.25).contains(&e.rx) && (0.002..0.3).contains(&e.ry)
}

#[cfg(test)]
mod tests {
    use super::*;
    use anyhow::bail;
    use image::{Rgba, RgbaImage};

    struct Fake { dir: PathBuf, fail_character: bool }

    impl Session for Fake {
        fn ask(&mut self, prompt: &str, images: &[PathBuf], _: Value) -> Result<Value> {
            assert!(images.iter().all(|i| i.is_file()));
            Ok(if prompt.starts_with("Find the irises") {
                json!({ "eyes": [{ "x": 0.4, "y": 0.5, "rx": 0.03, "ry": 0.05 }, { "x": 7.0, "y": 0.5, "rx": 0.03, "ry": 0.05 }] })
            } else {
                json!({ "name": "Night Bar", "character": "pink hair", "style": "ink", "scene": "bar", "companion": "her" })
            })
        }
        fn draw(&mut self, prompt: &str, _: &[PathBuf]) -> Result<PathBuf> {
            let file = self.dir.join("out.png");
            if prompt.starts_with("A pose sheet") {
                if self.fail_character { bail!("limit") }
                poses::tests::sheet().save(&file)?;
            } else {
                RgbaImage::from_pixel(160, 100, Rgba([50, 10, 60, 255])).save(&file)?;
            }
            Ok(file)
        }
    }

    fn go(fail_character: bool) -> (Result<()>, Progress) {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::open(&dir.path().join("s.db")).unwrap();
        let src = dir.path().join("a.png");
        RgbaImage::from_pixel(9, 9, Rgba([9, 9, 9, 255])).save(&src).unwrap();
        let a = media::import(dir.path(), &src, None).unwrap();
        store.save_asset(&a).unwrap();
        let order = Order { theme_id: "t".into(), brief: "".into(), references: vec![a.id], wallpaper: true, character: true, shape: "16:10".into(), find_eyes: None, draw_layer: None, icons: None };
        let job = Job::new(&order);
        let r = run(&mut Fake { dir: dir.path().into(), fail_character }, &store, dir.path(), &order, &job);
        (r, job.read())
    }

    #[test]
    fn makes_every_part_and_drops_impossible_eyes() {
        let (r, p) = go(false);
        r.unwrap();
        assert_eq!(p.wallpaper.unwrap().name, "Wallpaper.png");
        assert_eq!(p.eyes.unwrap().len(), 1);
        assert!(p.character.is_some());
    }

    #[test]
    fn keeps_the_wallpaper_when_the_character_fails() {
        let (r, p) = go(true);
        assert!(r.is_err());
        assert!(p.wallpaper.is_some() && p.character.is_none());
    }
}
