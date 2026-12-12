//! Sprite sheet (PNG + JSON in Aseprite's own "array" layout) and transparent GIF.

use super::{Rendered, RenderedClip};
use anyhow::Result;
use image::{imageops, RgbaImage};
use serde_json::{json, Value};
use std::{fs, path::Path};

/// One row per clip.
pub fn sheet(r: &Rendered) -> (RgbaImage, Value) {
    let (fw, fh) = r.clips[0].frames[0].dimensions();
    let columns = r.clips.iter().map(|c| c.frames.len()).max().unwrap_or(1) as u32;
    let mut img = RgbaImage::new(fw * columns, fh * r.clips.len() as u32);
    let (mut frames, mut tags, mut index) = (vec![], vec![], 0);
    for (row, clip) in r.clips.iter().enumerate() {
        for (col, f) in clip.frames.iter().enumerate() {
            let (x, y) = (col as u32 * fw, row as u32 * fh);
            imageops::replace(&mut img, f, x as i64, y as i64);
            frames.push(json!({
                "filename": format!("{} {col}", clip.name),
                "frame": { "x": x, "y": y, "w": fw, "h": fh },
                "rotated": false, "trimmed": false,
                "spriteSourceSize": { "x": 0, "y": 0, "w": fw, "h": fh },
                "sourceSize": { "w": fw, "h": fh },
                "duration": clip.times[col],
            }));
        }
        let last = index + clip.frames.len() - 1;
        tags.push(json!({ "name": clip.name, "from": index, "to": last, "direction": "forward" }));
        index = last + 1;
    }
    let meta = json!({
        "app": "CustomDesktopTheme", "image": "sheet.png", "format": "RGBA8888",
        "size": { "w": img.width(), "h": img.height() }, "scale": "1", "frameTags": tags,
    });
    (img, json!({ "frames": frames, "meta": meta }))
}

/// Scaled up with hard pixels, since GIF viewers blur small sprites.
pub fn gif(clip: &RenderedClip, scale: u32, path: &Path) -> Result<()> {
    let (w, h) = clip.frames[0].dimensions();
    let (w, h) = (w * scale, h * scale);
    let mut enc = gif::Encoder::new(fs::File::create(path)?, w as u16, h as u16, &[])?;
    enc.set_repeat(gif::Repeat::Infinite)?;
    for (f, ms) in clip.frames.iter().zip(&clip.times) {
        let mut big = imageops::resize(f, w, h, imageops::FilterType::Nearest).into_raw();
        let mut frame = gif::Frame::from_rgba_speed(w as u16, h as u16, &mut big, 10);
        frame.delay = (ms / 10).max(2) as u16;
        // Without this, transparent frames pile up on top of each other.
        frame.dispose = gif::DisposalMethod::Background;
        enc.write_frame(&frame)?;
    }
    Ok(())
}

/// Writes the whole kit and returns the file names.
pub fn kit(r: &Rendered, name: &str, dir: &Path) -> Result<Vec<String>> {
    fs::create_dir_all(dir)?;
    let (img, meta) = sheet(r);
    img.save(dir.join("sheet.png"))?;
    fs::write(dir.join("sheet.json"), serde_json::to_vec_pretty(&meta)?)?;
    r.base.save(dir.join("still.png"))?;
    let ase = format!("{}.aseprite", file_name(name));
    fs::write(dir.join(&ase), super::ase::encode(r)?)?;
    let mut files = vec!["sheet.png".into(), "sheet.json".into(), "still.png".into(), ase];
    let scale = (384 / r.clips[0].frames[0].height()).clamp(1, 8);
    for (i, clip) in r.clips.iter().enumerate() {
        let mut file = format!("{}.gif", file_name(&clip.name));
        if files.contains(&file) {
            file = format!("{}-{}.gif", file_name(&clip.name), i + 1);
        }
        gif(clip, scale, &dir.join(&file))?;
        files.push(file);
    }
    Ok(files)
}

pub fn file_name(name: &str) -> String {
    let clean: String = name.chars().map(|c| if c.is_alphanumeric() { c.to_ascii_lowercase() } else { '-' }).collect();
    let clean = clean.trim_matches('-');
    if clean.is_empty() { "character".into() } else { clean.into() }
}
