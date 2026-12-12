//! The generation pipeline: understand the references, then make each requested part.
//! Finished parts are kept even if a later one fails.

use super::{guide::{Guide, Guides}, record::{Call, Recorder}, Session};
use crate::{icons, media, sprite::poses, store::Store};
use anyhow::{Context, Result};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{
    path::{Path, PathBuf},
    sync::{atomic::AtomicBool, Arc, Mutex},
};

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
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
    /// What saved skills and memories add, already chosen by the person.
    #[serde(default)]
    pub guides: Guides,
    /// The skills and memories behind `guides`, kept for the record.
    #[serde(default)]
    pub applied: Value,
    /// Send recorded requests again instead of writing new ones.
    #[serde(default)]
    pub replay: Option<Replay>,
    /// Redraw one result with a change.
    #[serde(default)]
    pub improve: Option<Improve>,
    /// Make the same thing twice with different guides, to compare them.
    #[serde(default)]
    pub compare: Option<Compare>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Replay {
    pub calls: Vec<Call>,
    /// Keep the qualities but vary the picture.
    pub vary: bool,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub enum Target {
    Wallpaper,
    Character,
    Layer,
    Icons,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Improve {
    pub target: Target,
    /// The picture to change. Icons are redrawn as a set from any one of them.
    pub asset_id: String,
    pub what: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Compare {
    pub target: Target,
    pub sides: [Guides; 2],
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
    First,
    Second,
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
    /// Both results of a comparison, as far as they are done.
    pub compared: Vec<media::Asset>,
    /// Set when the generation was recorded, under the job's own id.
    pub recorded: bool,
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
        } else if order.compare.is_some() {
            vec![Step::First, Step::Second]
        } else if let Some(i) = &order.improve {
            match i.target {
                Target::Wallpaper => vec![Step::Wallpaper, Step::Eyes],
                Target::Character => vec![Step::Character],
                Target::Layer => vec![Step::Layer],
                Target::Icons => vec![Step::Icons],
            }
        } else if let Some(r) = &order.replay {
            r.steps()
        } else {
            [(Step::Study, true), (Step::Wallpaper, order.wallpaper), (Step::Eyes, order.wallpaper), (Step::Character, order.character)]
                .into_iter().filter(|s| s.1).map(|s| s.0).collect()
        };
        Self {
            stop: Arc::default(),
            progress: Arc::new(Mutex::new(Progress {
                id: uuid::Uuid::new_v4().to_string(),
                theme_id: order.theme_id.clone(),
                steps, current: 0, done: false, error: None, name: None, wallpaper: None, eyes: None, character: None, layer: None, icons: vec![], compared: vec![], recorded: false,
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

impl Replay {
    fn steps(&self) -> Vec<Step> {
        let mut steps = vec![];
        for c in &self.calls {
            let step = match c.step.as_str() {
                "study" => Step::Study,
                "wallpaper" => Step::Wallpaper,
                "character" => Step::Character,
                "layer" => Step::Layer,
                "icons" => Step::Icons,
                _ => continue,
            };
            if !steps.contains(&step) {
                steps.push(step);
            }
            if step == Step::Wallpaper {
                steps.push(Step::Eyes);
            }
        }
        steps
    }
}

/// The name a step is recorded under, which is also how the UI spells it.
pub fn step_name(step: Step) -> String {
    json!(step).as_str().unwrap_or("").into()
}

const VARY: &str = "\n\nThis is a new variation. Keep the style, palette, light, level of detail and quality exactly as described, \
    but choose a clearly different pose, arrangement and background details.";

/// Everything a finished request needs to turn pictures into library assets and progress.
struct Desk<'a> {
    store: &'a Store,
    library: &'a Path,
    job: &'a Job,
}

impl Desk<'_> {
    fn picture(&self, id: &str) -> Result<PathBuf> {
        Ok(viewable(&self.store.asset(id)?))
    }

    fn keep(&self, file: &Path, name: &str) -> Result<media::Asset> {
        let asset = media::import(self.library, file, Some(name))?;
        self.store.save_asset(&asset)?;
        Ok(asset)
    }

    fn wallpaper(&self, session: &mut dyn Session, file: &Path) -> Result<()> {
        let asset = self.keep(file, "Wallpaper.png")?;
        let path = PathBuf::from(&asset.file);
        self.job.update(|p| p.wallpaper = Some(asset));

        self.job.enter(Step::Eyes);
        // The wallpaper is already good without this, so a failure here isn't worth losing the rest for.
        let eyes = find_eyes(session, &path).unwrap_or_default();
        self.job.update(|p| p.eyes = Some(eyes));
        Ok(())
    }

    fn poses(&self, file: &Path) -> Result<media::Asset> {
        poses::split(&media::decode(file)?).context("The character's poses came out uneven. Try again")?;
        self.keep(file, "Character poses.png")
    }

    fn cutout(&self, file: &Path, name: &str) -> Result<media::Asset> {
        if !media::decode(file)?.to_rgba8().pixels().any(|p| p[3] < 16) {
            anyhow::bail!("The picture came back with a solid background. Try again, or describe a single object");
        }
        let name: String = name.trim().chars().take(40).collect();
        self.keep(file, &format!("{name}.png"))
    }

    fn icons(&self, file: &Path) -> Result<Vec<icons::Made>> {
        let cut = poses::grid(&media::decode(file)?, 3, 3).context("The icons came out overlapping. Try again")?;
        cut.iter().zip(icons::SLOTS).map(|(img, (slot, _))| icons::keep(self.store, self.library, slot, img)).collect()
    }

    /// Files a finished drawing under what it was for.
    fn finish(&self, session: &mut dyn Session, target: Target, file: &Path) -> Result<()> {
        match target {
            Target::Wallpaper => return self.wallpaper(session, file),
            Target::Character => { let a = self.poses(file)?; self.job.update(|p| p.character = Some(a)) }
            Target::Layer => { let a = self.cutout(file, "Layer")?; self.job.update(|p| p.layer = Some(a)) }
            Target::Icons => { let made = self.icons(file)?; self.job.update(|p| p.icons = made) }
        }
        Ok(())
    }
}

fn step_of(target: Target) -> Step {
    match target {
        Target::Wallpaper => Step::Wallpaper,
        Target::Character => Step::Character,
        Target::Layer => Step::Layer,
        Target::Icons => Step::Icons,
    }
}

/// Sends one picture request with the guide's advice and example pictures added.
fn draw(session: &mut dyn Session, desk: &Desk, guide: &Guide, prompt: String, pictures: &[PathBuf]) -> Result<PathBuf> {
    let mut all = pictures.to_vec();
    all.extend(guide.files(|id| desk.picture(id))?);
    session.draw(&guide.add_to(prompt, pictures.len()), &all)
}

struct Plan(Value);

impl Plan {
    fn part(&self, k: &str) -> String {
        self.0[k].as_str().unwrap_or("").to_string()
    }
}

fn study(session: &mut dyn Session, desk: &Desk, order: &Order, guide: &Guide) -> Result<Plan> {
    let mut pictures = order.references.iter().take(6)
        .map(|id| desk.picture(id))
        .collect::<Result<Vec<_>>>()?;
    let brief = if order.brief.trim().is_empty() { "No brief was given. Stay close to the references." } else { order.brief.trim() };
    let text = json!({ "type": "string" });
    let prompt = guide.add_to(format!(
        "Study the attached reference pictures and plan a coordinated desktop theme.\n\
         The person's brief, which wins over the references where they differ:\n<brief>\n{brief}\n</brief>\n\n\
         The wallpaper and the small desktop companion are made separately. A request about one, such as pixel art for the companion, must not change the other.\n\n\
         Return:\n\
         - name: two or three evocative words, no punctuation.\n\
         - character: the main character's lasting features (hair, eyes, horns or ears, outfit, colors), precise enough to redraw them. Empty if there is no character and the brief doesn't ask for one.\n\
         - style: the wallpaper's line work, shading, texture and rendering. Follow the references unless the brief asks for another wallpaper style.\n\
         - scene: what the wallpaper shows, where, its light, palette and mood.\n\
         - companion: who or what the small desktop companion is. Use the character, or if there is none, a creature that belongs in this world."), pictures.len());
    pictures.extend(guide.files(|id| desk.picture(id))?);
    Ok(Plan(session.ask(&prompt, &pictures, object(json!({ "name": text, "character": text, "style": text, "scene": text, "companion": text })))?))
}

fn wallpaper_prompt(order: &Order, plan: &Plan) -> String {
    let figure = if plan.part("character").is_empty() { String::new() } else {
        format!("Character: {}. Show them looking at the viewer with large, unobstructed irises and visible eye whites, right of center, seen from the chest up unless the brief says otherwise.\n", plan.part("character"))
    };
    format!(
        "A desktop wallpaper, landscape {}, highest available resolution.\nScene: {}\n{figure}Style: {}. Match the references.\n\
         Keep the left third quiet and low in contrast for desktop icons. Fill the whole frame to every edge. \
         No text, numbers, interface, border or watermark.",
        order.shape, plan.part("scene"), plan.part("style"))
}

fn character_prompt(plan: &Plan) -> String {
    format!(
        "A pose sheet on a genuinely transparent background: six poses of ONE identical full-body chibi pixel-art character, \
         in a strict grid of 3 columns by 2 rows with equal cells, wide empty gaps, and nothing crossing between cells. \
         Same size, proportions, outfit and colors in every pose, and the same ground line within each row. All face three-quarter right.\n\
         Character: {}. {}\n\
         Top row: 1 standing relaxed, eyes open; 2 the same standing pose with eyes closed; 3 walking, left leg forward.\n\
         Bottom row: 4 walking, right leg forward; 5 jumping happily; 6 curled up asleep on the ground.\n\
         Crisp pixel edges, dark outline, limited palette. No text, labels, shadows, floor or grid lines.",
        plan.part("companion"), plan.part("character"))
}

fn layer_prompt(what: &str) -> String {
    format!(
        "One separate piece of artwork on a genuinely transparent background, to be layered over the attached desktop wallpaper: {}\n\
         Match the wallpaper's line work, shading, palette and light. Show the whole piece with a small empty margin. \
         No background, floor, shadow on the ground, frame, text or watermark.", what.trim())
}

fn icons_prompt(wishes: &str) -> String {
    let list: Vec<String> = icons::SLOTS.iter().enumerate().map(|(i, (_, what))| format!("{} {what}", i + 1)).collect();
    let wishes = if wishes.trim().is_empty() { String::new() } else { format!("Wishes: {}\n", wishes.trim()) };
    format!(
        "A sheet of nine desktop folder icons on a genuinely transparent background, square picture, in a strict grid of 3 columns by 3 rows \
         with equal cells, wide empty gaps, and nothing crossing between cells. They are one family: the same folder seen from the same angle at \
         the same size, each with one bold emblem on its front.\n\
         Take the palette, materials, line work and mood from the attached wallpaper, and let its details decorate the folder itself.\n{wishes}\
         Emblems, left to right, top to bottom: {}.\n\
         Each must be recognizable when it is tiny: thick shapes, strong contrast between emblem and folder, a clear outline. \
         No text, letters, labels, shadows outside the folder, background or grid lines.", list.join("; "))
}

/// Runs an order, recording every request. Returns what the provider says about itself and the requests.
pub fn run_recorded(session: &mut dyn Session, store: &Store, library: &Path, order: &Order, job: &Job) -> (Result<()>, Value, Vec<Call>) {
    let calls = std::cell::RefCell::new(vec![]);
    let about = session.about();
    let step = || { let p = job.read(); p.steps.get(p.current).map(|s| step_name(*s)).unwrap_or_default() };
    let keep = |c: Call| calls.borrow_mut().push(c);
    let result = run(&mut Recorder { inner: session, step: &step, keep: &keep }, store, library, order, job);
    (result, about, calls.into_inner())
}

pub fn run(session: &mut dyn Session, store: &Store, library: &Path, order: &Order, job: &Job) -> Result<()> {
    let desk = Desk { store, library, job };
    let first = || order.references.first().map(|id| desk.picture(id)).transpose().map(|p| p.into_iter().collect::<Vec<_>>());

    if let Some(id) = &order.find_eyes {
        job.enter(Step::Eyes);
        let eyes = find_eyes(session, &desk.picture(id)?)?;
        job.update(|p| p.eyes = Some(eyes));
        return Ok(());
    }
    if let Some(r) = &order.replay {
        return replay(session, &desk, r);
    }
    if let Some(i) = &order.improve {
        return improve(session, &desk, order, i);
    }
    if let Some(what) = &order.draw_layer {
        job.enter(Step::Layer);
        let file = draw(session, &desk, &order.guides.layer, layer_prompt(what), &first()?)?;
        let asset = desk.cutout(&file, what)?;
        job.update(|p| p.layer = Some(asset));
        return Ok(());
    }
    if let Some(wishes) = &order.icons {
        job.enter(Step::Icons);
        let file = draw(session, &desk, &order.guides.icons, icons_prompt(wishes), &first()?)?;
        let made = desk.icons(&file)?;
        job.update(|p| p.icons = made);
        return Ok(());
    }

    job.enter(Step::Study);
    let plan = study(session, &desk, order, &order.guides.study)?;
    job.update(|p| p.name = Some(plan.part("name")).filter(|n| !n.trim().is_empty()));

    if order.wallpaper {
        job.enter(Step::Wallpaper);
        let file = draw(session, &desk, &order.guides.wallpaper, wallpaper_prompt(order, &plan), &[])?;
        desk.wallpaper(session, &file)?;
    }

    if order.character {
        job.enter(Step::Character);
        let file = draw(session, &desk, &order.guides.character, character_prompt(&plan), &[])?;
        let asset = desk.poses(&file)?;
        job.update(|p| p.character = Some(asset));
    }
    Ok(())
}

/// Sends the recorded requests again, word for word. Image models draw differently every time, so
/// this gives the closest thing to the same result, not a copy.
fn replay(session: &mut dyn Session, desk: &Desk, r: &Replay) -> Result<()> {
    for c in &r.calls {
        let target = match c.step.as_str() {
            "wallpaper" => Target::Wallpaper,
            "character" => Target::Character,
            "layer" => Target::Layer,
            "icons" => Target::Icons,
            // The study is asked again because later pictures build on that conversation.
            "study" => {
                desk.job.enter(Step::Study);
                let files = c.pictures.iter().map(|p| desk.picture(&p.0)).collect::<Result<Vec<_>>>()?;
                session.ask(&c.prompt, &files, c.schema.clone().unwrap_or_else(|| object(json!({}))))?;
                continue;
            }
            _ => continue, // eyes are looked for in the new picture
        };
        desk.job.enter(step_of(target));
        let files = c.pictures.iter().map(|p| desk.picture(&p.0)).collect::<Result<Vec<_>>>()
            .context("A picture this was made from is no longer in the library")?;
        let file = session.draw(&format!("{}{}", c.prompt, if r.vary { VARY } else { "" }), &files)?;
        desk.finish(session, target, &file)?;
    }
    Ok(())
}

fn improve(session: &mut dyn Session, desk: &Desk, order: &Order, i: &Improve) -> Result<()> {
    desk.job.enter(step_of(i.target));
    let (guide, rules) = match i.target {
        Target::Wallpaper => (&order.guides.wallpaper, format!("It is a desktop wallpaper, landscape {}, highest available resolution. Fill the whole frame. No text, interface or watermark.", order.shape)),
        Target::Character => (&order.guides.character, "It is a pose sheet. Keep the genuinely transparent background, the strict grid of 3 columns by 2 rows with wide empty gaps, the same six poses in the same cells, and one identical character throughout.".into()),
        Target::Layer => (&order.guides.layer, "Keep the genuinely transparent background and a small empty margin. Show a single separate piece of artwork.".into()),
        Target::Icons => (&order.guides.icons, format!("The attached picture is one icon of a family. Redraw the whole family with the change applied.\n{}", icons_prompt(""))),
    };
    let prompt = format!("Redraw the attached picture with one improvement: {}\nKeep everything else about it: subject, style, palette, light and composition.\n{rules}", i.what.trim());
    let file = draw(session, desk, guide, prompt, &[desk.picture(&i.asset_id)?])?;
    desk.finish(session, i.target, &file)
}

/// One side of a comparison, made from scratch in its own conversation so the sides can't influence each other.
pub fn sample(session: &mut dyn Session, store: &Store, library: &Path, order: &Order, job: &Job, side: usize) -> Result<()> {
    let desk = Desk { store, library, job };
    let c = order.compare.as_ref().context("Nothing to compare")?;
    let guides = &c.sides[side];
    job.enter(if side == 0 { Step::First } else { Step::Second });
    let first = order.references.first().map(|id| desk.picture(id)).transpose()?.into_iter().collect::<Vec<_>>();
    let asset = match c.target {
        Target::Wallpaper | Target::Character => {
            let plan = study(session, &desk, order, &guides.study)?;
            if c.target == Target::Wallpaper {
                let file = draw(session, &desk, &guides.wallpaper, wallpaper_prompt(order, &plan), &[])?;
                desk.keep(&file, "Comparison.png")?
            } else {
                let file = draw(session, &desk, &guides.character, character_prompt(&plan), &[])?;
                desk.keep(&file, "Comparison.png")?
            }
        }
        Target::Layer => desk.keep(&draw(session, &desk, &guides.layer, layer_prompt(&order.brief), &first)?, "Comparison.png")?,
        Target::Icons => desk.keep(&draw(session, &desk, &guides.icons, icons_prompt(&order.brief), &first)?, "Comparison.png")?,
    };
    job.update(|p| p.compared.push(asset));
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
pub fn viewable(asset: &media::Asset) -> PathBuf {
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
    thread_local!(static SEEN: std::cell::RefCell<Vec<(Value, Vec<PathBuf>)>> = const { std::cell::RefCell::new(vec![]) });
    fn note(call: &str, prompt: &str, images: &[PathBuf]) {
        SEEN.with(|s| s.borrow_mut().push((json!({ "call": call, "prompt": prompt, "images": images.len() }), images.to_vec())));
    }

    impl Session for Fake {
        fn ask(&mut self, prompt: &str, images: &[PathBuf], _: Value) -> Result<Value> {
            note("ask", prompt, images);
            assert!(images.iter().all(|i| i.is_file()));
            Ok(if prompt.starts_with("Find the irises") {
                json!({ "eyes": [{ "x": 0.4, "y": 0.5, "rx": 0.03, "ry": 0.05 }, { "x": 7.0, "y": 0.5, "rx": 0.03, "ry": 0.05 }] })
            } else {
                json!({ "name": "Night Bar", "character": "pink hair", "style": "ink", "scene": "bar", "companion": "her" })
            })
        }
        fn draw(&mut self, prompt: &str, images: &[PathBuf]) -> Result<PathBuf> {
            note("draw", prompt, images);
            let file = self.dir.join("out.png");
            if prompt.contains("pose sheet") {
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
        let order = Order { theme_id: "t".into(), references: vec![a.id], wallpaper: true, character: true, shape: "16:10".into(), ..Default::default() };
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

    struct Room { dir: tempfile::TempDir, store: Store, picture: String, example: String }

    fn room() -> Room {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::open(&dir.path().join("s.db")).unwrap();
        let add = |n: &str| {
            let src = dir.path().join(n);
            RgbaImage::from_pixel(9, 9, Rgba([9, 9, 9, 255])).save(&src).unwrap();
            let a = media::import(dir.path(), &src, None).unwrap();
            store.save_asset(&a).unwrap();
            a.id
        };
        let (picture, example) = (add("a.png"), add("b.png"));
        SEEN.with(|s| s.borrow_mut().clear());
        Room { dir, store, picture, example }
    }

    impl Room {
        fn order(&self) -> Order {
            Order { theme_id: "t".into(), references: vec![self.picture.clone()], shape: "16:10".into(), ..Default::default() }
        }
        fn run(&self, o: &Order) -> (Result<()>, Progress, Vec<Call>) {
            let job = Job::new(o);
            let (r, _, calls) = run_recorded(&mut Fake { dir: self.dir.path().into(), fail_character: false }, &self.store, self.dir.path(), o, &job);
            (r, job.read(), calls)
        }
    }
    fn seen() -> Vec<Value> { SEEN.with(|s| s.borrow_mut().drain(..).map(|c| c.0).collect()) }

    /// `baseline.json` was recorded from version 1.0.0, before skills existed.
    #[test]
    fn without_skills_every_prompt_is_what_it_always_was() {
        let r = room();
        r.run(&Order { wallpaper: true, character: true, ..r.order() }).0.unwrap();
        r.run(&Order { draw_layer: Some("a black cat".into()), ..r.order() }).0.ok();
        r.run(&Order { icons: Some("little horns".into()), ..r.order() }).0.ok();
        r.run(&Order { brief: "Dark gothic pink".into(), wallpaper: true, character: true, shape: "16:9".into(), ..r.order() }).0.unwrap();
        let baseline: Vec<Value> = serde_json::from_str(include_str!("baseline.json")).unwrap();
        assert_eq!(seen(), baseline);
    }

    #[test]
    fn advice_reaches_only_the_work_it_is_for() {
        use super::super::guide::Picture;
        let r = room();
        let mut o = Order { wallpaper: true, character: true, ..r.order() };
        o.guides.character.avoid = vec!["Blurry sprite edges".into()];
        o.guides.character.pictures = vec![Picture { asset_id: r.example.clone(), qualities: "outline".into(), likeness: false }];
        r.run(&o).0.unwrap();
        let calls = seen();
        let with: Vec<bool> = calls.iter().map(|c| c["prompt"].as_str().unwrap().contains("Blurry sprite edges")).collect();
        assert_eq!(with, [false, false, false, true], "study, wallpaper, eyes, character");
        assert_eq!(calls[3]["images"], 1);
        assert!(calls[3]["prompt"].as_str().unwrap().contains("Attached picture 1 is a style example"));
    }

    #[test]
    fn a_recorded_generation_is_sent_again_word_for_word() {
        let r = room();
        let mut o = Order { wallpaper: true, character: true, brief: "night".into(), ..r.order() };
        o.guides.wallpaper.prefer = vec!["Soft rim light".into()];
        let calls = r.run(&o).2;
        let before = seen();
        assert_eq!(calls.iter().map(|c| c.step.as_str()).collect::<Vec<_>>(), ["study", "wallpaper", "eyes", "character"]);
        assert_eq!(calls[0].pictures[0].0, r.picture);
        // Through JSON, the way a saved snapshot travels.
        let calls: Vec<Call> = serde_json::from_value(json!(calls)).unwrap();
        let again = Order { replay: Some(Replay { calls: calls.clone(), vary: false }), ..r.order() };
        let (res, p, _) = r.run(&again);
        res.unwrap();
        assert!(p.wallpaper.is_some() && p.character.is_some() && p.eyes.is_some());
        assert_eq!(seen(), before);
        r.run(&Order { replay: Some(Replay { calls, vary: true }), ..r.order() }).0.unwrap();
        let varied = seen();
        assert_eq!(varied[0], before[0]);
        assert!(varied[1]["prompt"].as_str().unwrap().contains("new variation"));
    }

    #[test]
    fn improving_starts_from_the_result_and_keeps_its_kind() {
        let r = room();
        let o = Order { improve: Some(Improve { target: Target::Character, asset_id: r.example.clone(), what: "bigger horns".into() }), ..r.order() };
        let (res, p, _) = r.run(&o);
        res.unwrap();
        assert!(p.character.is_some() && p.wallpaper.is_none());
        let c = seen();
        assert!(c[0]["images"] == 1 && c[0]["prompt"].as_str().unwrap().contains("bigger horns"));
    }

    #[test]
    fn a_comparison_differs_only_by_its_guides() {
        let r = room();
        let mut sides = [Guides::default(), Guides::default()];
        sides[1].wallpaper.prefer = vec!["Soft rim light".into()];
        let o = Order { compare: Some(Compare { target: Target::Wallpaper, sides }), ..r.order() };
        let job = Job::new(&o);
        for side in 0..2 {
            sample(&mut Fake { dir: r.dir.path().into(), fail_character: false }, &r.store, r.dir.path(), &o, &job, side).unwrap();
        }
        assert_eq!(job.read().compared.len(), 2);
        let c = seen();
        assert_eq!(c[0], c[2], "same study");
        let (a, b) = (c[1]["prompt"].as_str().unwrap(), c[3]["prompt"].as_str().unwrap());
        assert!(b.starts_with(a) && b.contains("Soft rim light") && !a.contains("Soft rim light"));
    }
}
