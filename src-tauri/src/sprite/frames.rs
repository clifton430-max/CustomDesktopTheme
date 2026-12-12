//! Hand-drawn frames: the strips kept for edited animations, and reading animations made elsewhere.

use crate::aseprite::Aseprite;
use anyhow::{bail, Context, Result};
use image::{imageops, AnimationDecoder, DynamicImage, RgbaImage};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::{
    fs::{self, File},
    io::BufReader,
    path::Path,
    process::{Command, Stdio},
    time::{Duration, Instant},
};

const MAX_SIDE: u32 = 512;
const MAX_FRAMES: usize = 120;
const MAX_CLIPS: usize = 40;
/// Widest picture every web engine will draw.
pub const MAX_STRIP: u32 = 16_000;
/// Longest a frame can be held, in steps of the animation's speed.
const MAX_HOLD: u32 = 24;

/// Frames that replace a clip's generated ones: a picture holding them side by side.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Drawn {
    pub asset_id: String,
    /// How many steps each frame stays. Its length is the number of frames.
    pub holds: Vec<u32>,
}

pub fn unstrip(strip: &DynamicImage, count: usize) -> Result<Vec<RgbaImage>> {
    let n = count as u32;
    if n == 0 || count > MAX_FRAMES || strip.width() % n != 0 || strip.width() / n > MAX_SIDE || strip.height() > MAX_SIDE {
        bail!("These drawn frames don't fit together");
    }
    let (strip, w) = (strip.to_rgba8(), strip.width() / n);
    Ok((0..n).map(|i| imageops::crop_imm(&strip, i * w, 0, w, strip.height()).to_image()).collect())
}

pub fn strip(frames: &[RgbaImage]) -> RgbaImage {
    let (w, h) = frames.first().map_or((1, 1), |f| f.dimensions());
    let mut out = RgbaImage::new(w * frames.len() as u32, h);
    for (i, f) in frames.iter().enumerate() {
        imageops::replace(&mut out, f, (i as u32 * w) as i64, 0);
    }
    out
}

/// Puts frames of different sizes on one canvas, standing on the same ground line.
pub fn level<'a>(frames: impl Iterator<Item = &'a mut RgbaImage>) {
    let mut frames: Vec<_> = frames.collect();
    let w = frames.iter().map(|f| f.width()).max().unwrap_or(1).next_multiple_of(2);
    let h = frames.iter().map(|f| f.height()).max().unwrap_or(1);
    for f in frames.iter_mut().filter(|f| f.dimensions() != (w, h)) {
        let mut out = RgbaImage::new(w, h);
        imageops::replace(&mut out, &**f, ((w - f.width()) / 2) as i64, (h - f.height()) as i64);
        **f = out;
    }
}

/// An animation read from a file.
pub struct Incoming {
    pub name: String,
    pub fps: u32,
    pub holds: Vec<u32>,
    pub frames: Vec<RgbaImage>,
}

/// Turns milliseconds per frame into one speed and whole steps at that speed.
fn pace(ms: &[u32]) -> (u32, Vec<u32>) {
    let shortest = ms.iter().copied().filter(|m| *m > 0).min().unwrap_or(100).clamp(33, 1000);
    let fps = ((1000.0 / shortest as f32).round() as u32).clamp(1, 30);
    let step = 1000.0 / fps as f32;
    (fps, ms.iter().map(|m| ((*m as f32 / step).round() as u32).clamp(1, MAX_HOLD)).collect())
}

/// Reads .aseprite files (with Aseprite's help), sprite sheets with their .json, and GIFs.
pub fn open(path: &Path, aseprite: Option<&Aseprite>) -> Result<Vec<Incoming>> {
    let name = path.file_stem().and_then(|s| s.to_str()).unwrap_or("Animation").to_string();
    let ext = path.extension().and_then(|e| e.to_str()).unwrap_or("").to_lowercase();
    let clips = match ext.as_str() {
        "aseprite" | "ase" => from_aseprite(path, aseprite.context("Reading .aseprite files needs Aseprite. Set it up in Settings, or export a sprite sheet with JSON data")?, &name),
        "json" => {
            let data: Value = serde_json::from_slice(&fs::read(path)?).context("This .json file isn't a sprite sheet")?;
            // Only ever a file beside the .json, whatever path the data mentions.
            let image = data["meta"]["image"].as_str().and_then(|i| Path::new(i).file_name()).context("This .json file isn't a sprite sheet")?;
            let sheet = crate::media::decode(&path.with_file_name(image)).with_context(|| format!("{} has to be in the same folder", image.to_string_lossy()))?;
            from_sheet(&sheet.to_rgba8(), &data, &name)
        }
        "gif" => from_gif(path, &name),
        _ => bail!("Choose an .aseprite file, a sprite sheet's .json file, or a GIF"),
    }?;
    if clips.is_empty() || clips.len() > MAX_CLIPS {
        bail!("There are no animations to use in this file");
    }
    for c in &clips {
        let (w, h) = c.frames[0].dimensions();
        if w > MAX_SIDE || h > MAX_SIDE {
            bail!("This sprite is {w} × {h} pixels. Frames can be up to {MAX_SIDE} pixels on each side");
        }
        if c.frames.len() > MAX_FRAMES {
            bail!("{} has {} frames. An animation can have up to {MAX_FRAMES}", c.name, c.frames.len());
        }
        if w * c.frames.len() as u32 > MAX_STRIP {
            bail!("{} is too long for frames {w} pixels wide. At that size, up to {} frames fit", c.name, MAX_STRIP / w);
        }
    }
    Ok(clips)
}

fn from_aseprite(path: &Path, app: &Aseprite, name: &str) -> Result<Vec<Incoming>> {
    let dir = std::env::temp_dir().join(format!("cdt-{}", uuid::Uuid::new_v4()));
    fs::create_dir_all(&dir)?;
    let (png, json) = (dir.join("s.png"), dir.join("s.json"));
    let result = (|| {
        let mut child = Command::new(&app.path)
            .args(["-b", "--list-tags", "--format", "json-array", "--sheet-type", "packed"])
            .arg(path).arg("--sheet").arg(&png).arg("--data").arg(&json)
            .stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null())
            .spawn().context("Aseprite wouldn't start")?;
        let until = Instant::now() + Duration::from_secs(30);
        while child.try_wait()?.is_none() {
            if Instant::now() > until {
                child.kill().ok();
                child.wait().ok();
                bail!("Aseprite took too long to read this file");
            }
            std::thread::sleep(Duration::from_millis(30));
        }
        let data: Value = serde_json::from_slice(&fs::read(&json).context("Aseprite couldn't read this file")?)?;
        from_sheet(&crate::media::decode(&png)?.to_rgba8(), &data, name)
    })();
    fs::remove_dir_all(&dir).ok();
    result
}

/// Understands the layouts Aseprite writes: frames as a list or by name, trimmed or not.
fn from_sheet(sheet: &RgbaImage, data: &Value, name: &str) -> Result<Vec<Incoming>> {
    const BAD: &str = "This sprite sheet's data is damaged";
    let list: Vec<&Value> = match &data["frames"] {
        Value::Array(a) => a.iter().collect(),
        Value::Object(o) => o.values().collect(),
        _ => bail!("This .json file isn't a sprite sheet"),
    };
    if list.len() > MAX_FRAMES * MAX_CLIPS {
        bail!("{BAD}");
    }
    let mut frames = vec![];
    let mut times = vec![];
    for f in list {
        let n = |v: &Value| v.as_u64().and_then(|n| u32::try_from(n).ok()).context(BAD);
        let (r, at, full) = (&f["frame"], &f["spriteSourceSize"], &f["sourceSize"]);
        let (x, y, w, h) = (n(&r["x"])?, n(&r["y"])?, n(&r["w"])?, n(&r["h"])?);
        let (fw, fh) = (n(&full["w"]).unwrap_or(w), n(&full["h"]).unwrap_or(h));
        let inside = x.checked_add(w).is_some_and(|r| r <= sheet.width()) && y.checked_add(h).is_some_and(|b| b <= sheet.height());
        if !inside || fw == 0 || fh == 0 || fw > 4096 || fh > 4096 {
            bail!("{BAD}");
        }
        let mut out = RgbaImage::new(fw, fh);
        let part = imageops::crop_imm(sheet, x, y, w, h).to_image();
        imageops::replace(&mut out, &part, n(&at["x"]).unwrap_or(0) as i64, n(&at["y"]).unwrap_or(0) as i64);
        frames.push(out);
        times.push(f["duration"].as_u64().unwrap_or(100).min(60_000) as u32);
    }
    let tags: Vec<(String, usize, usize)> = data["meta"]["frameTags"].as_array().into_iter().flatten()
        .filter_map(|t| Some((t["name"].as_str()?.chars().take(60).collect(), t["from"].as_u64()? as usize, t["to"].as_u64()? as usize)))
        .filter(|(_, from, to)| from <= to && *to < frames.len())
        .collect();
    let spans = if tags.is_empty() && !frames.is_empty() { vec![(name.to_string(), 0, frames.len() - 1)] } else { tags };
    Ok(spans.into_iter()
        .map(|(name, from, to)| {
            let (fps, holds) = pace(&times[from..=to]);
            Incoming { name, fps, holds, frames: frames[from..=to].to_vec() }
        })
        .collect())
}

fn from_gif(path: &Path, name: &str) -> Result<Vec<Incoming>> {
    let decoder = image::codecs::gif::GifDecoder::new(BufReader::new(File::open(path)?)).context("This GIF is damaged")?;
    let mut frames = vec![];
    let mut times = vec![];
    for f in decoder.into_frames() {
        let f = f.context("This GIF is damaged")?;
        let (n, d) = f.delay().numer_denom_ms();
        times.push(n / d.max(1));
        frames.push(f.into_buffer());
        if frames.len() > MAX_FRAMES || frames[0].width() > MAX_SIDE || frames[0].height() > MAX_SIDE {
            break; // too big; `open` says why
        }
    }
    if frames.is_empty() {
        bail!("This GIF has no frames");
    }
    let (fps, holds) = pace(&times);
    Ok(vec![Incoming { name: name.into(), fps, holds, frames }])
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::sprite::{self, export, tests::{figure, recipe}};
    use image::Rgba;

    fn rendered() -> sprite::Rendered {
        sprite::render(&figure(), &recipe(), &|_| unreachable!()).unwrap()
    }

    fn same(a: &RgbaImage, b: &RgbaImage) -> bool {
        a.dimensions() == b.dimensions() && a.pixels().zip(b.pixels()).all(|(a, b)| a == b || a[3] == 0 && b[3] == 0)
    }

    #[test]
    fn our_own_exports_come_back_unchanged() {
        let dir = tempfile::tempdir().unwrap();
        let r = rendered();
        export::kit(&r, "t", dir.path()).unwrap();
        let mut sources = vec!["sheet.json"];
        let app = crate::aseprite::detect(None);
        if app.is_some() { sources.push("t.aseprite") } else { eprintln!("skipped .aseprite: not installed") }
        for file in sources {
            let back = open(&dir.path().join(file), app.as_ref()).unwrap();
            assert_eq!(back.iter().map(|c| c.name.as_str()).collect::<Vec<_>>(), ["Idle", "Walk", "Jump", "Sleep"], "{file}");
            for (a, b) in back.iter().zip(&r.clips) {
                assert_eq!((a.fps, &a.holds), (8, &vec![1; 6]), "{file}");
                assert!(a.frames.iter().zip(&b.frames).all(|(a, b)| same(a, b)), "{file} {}", a.name);
            }
        }
        let gif = open(&dir.path().join("idle.gif"), None).unwrap();
        assert_eq!((gif.len(), gif[0].name.as_str()), (1, "idle"));
    }

    #[test]
    fn uneven_timing_becomes_steps() {
        assert_eq!(pace(&[100, 100, 300, 0]), (10, vec![1, 1, 3, 1]));
        assert_eq!(pace(&[500]), (2, vec![1]));
        assert_eq!(pace(&[]).0, 10);
    }

    #[test]
    fn strips_and_sizes() {
        let a = RgbaImage::from_pixel(4, 6, Rgba([1, 2, 3, 255]));
        let mut all = unstrip(&DynamicImage::ImageRgba8(strip(&[a.clone(), a.clone()])), 2).unwrap();
        assert_eq!(all, [a.clone(), a]);
        assert!(unstrip(&DynamicImage::new_rgba8(9, 4), 2).is_err());
        all.push(RgbaImage::from_pixel(2, 2, Rgba([9, 9, 9, 255])));
        level(all.iter_mut());
        assert!(all.iter().all(|f| f.dimensions() == (4, 6)));
        assert_eq!((all[2].get_pixel(1, 5)[3], all[2].get_pixel(1, 3)[3]), (255, 0), "smaller frames stand on the ground");
    }

    #[test]
    fn damaged_sheets_are_refused() {
        let sheet = RgbaImage::new(10, 10);
        for frame in ["{\"x\":5,\"y\":0,\"w\":9,\"h\":5}", "{\"x\":4294967295,\"y\":0,\"w\":9,\"h\":5}", "{}", "3"] {
            let data = serde_json::from_str(&format!("{{\"frames\":[{{\"frame\":{frame}}}]}}")).unwrap();
            assert!(from_sheet(&sheet, &data, "x").is_err(), "{frame}");
        }
        let dir = tempfile::tempdir().unwrap();
        fs::write(dir.path().join("a.json"), r#"{"frames":[],"meta":{"image":"../../secret.png"}}"#).unwrap();
        assert!(format!("{:#}", open(&dir.path().join("a.json"), None).err().unwrap()).contains("secret.png has to be in the same folder"));
    }
}
