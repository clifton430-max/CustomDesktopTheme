//! Uploads: copies originals into the library and makes previews.
//! Video posters come from the webview, which already has the OS decoders;
//! that avoids requiring FFmpeg just to import a clip.

use crate::analysis::{analyze, Analysis};
use anyhow::{bail, Context, Result};
use image::{DynamicImage, ImageReader};
use serde::{Deserialize, Serialize};
use std::{fs, path::Path};

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "lowercase")]
pub enum Kind {
    Image,
    Gif,
    Video,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Asset {
    pub id: String,
    pub kind: Kind,
    pub name: String,
    /// Absolute path of the original inside the library.
    pub file: String,
    /// Still preview. Missing for a video until the UI supplies a frame.
    pub thumb: Option<String>,
    pub width: u32,
    pub height: u32,
    pub bytes: u64,
    pub created: i64,
    pub analysis: Option<Analysis>,
}

pub fn kind_of(path: &Path) -> Result<Kind> {
    let ext = path.extension().and_then(|e| e.to_str()).unwrap_or("").to_lowercase();
    Ok(match ext.as_str() {
        "png" | "jpg" | "jpeg" | "webp" | "bmp" => Kind::Image,
        "gif" => Kind::Gif,
        "mp4" | "mov" | "m4v" | "webm" => Kind::Video,
        _ => bail!("Use PNG, JPG, WebP, BMP, GIF, MP4, MOV or WebM files"),
    })
}

/// Decodes by content, since downloaded pictures often carry the wrong extension.
pub fn decode(path: &Path) -> Result<DynamicImage> {
    ImageReader::open(path)?
        .with_guessed_format()?
        .decode()
        .context("This file is damaged or isn't really an image")
}

/// `name` replaces the file's own name in the library.
pub fn import(library: &Path, source: &Path, name: Option<&str>) -> Result<Asset> {
    let name = name.or(source.file_name().and_then(|n| n.to_str())).unwrap_or("Untitled").to_string();
    let kind = kind_of(source).with_context(|| format!("Can't add {name}"))?;
    let id = uuid::Uuid::new_v4().to_string();
    // Decode before touching the library so a bad file leaves nothing behind.
    let picture = match kind {
        Kind::Video => None,
        _ => Some(decode(source).with_context(|| format!("Can't add {name}"))?),
    };
    let dir = library.join(&id);
    fs::create_dir_all(&dir)?;
    let ext = source.extension().and_then(|e| e.to_str()).unwrap_or("bin").to_lowercase();
    let file = dir.join(format!("original.{ext}"));
    let bytes = fs::copy(source, &file).with_context(|| format!("Can't copy {name}"))?;
    let mut asset = Asset {
        id,
        kind,
        name,
        file: file.to_string_lossy().into(),
        thumb: None,
        width: 0,
        height: 0,
        bytes,
        created: crate::store::now(),
        analysis: None,
    };
    if let Some(picture) = picture {
        attach_still(&mut asset, &picture)?;
    }
    Ok(asset)
}

/// Saves the preview and measurements derived from one still frame.
pub fn attach_still(asset: &mut Asset, still: &DynamicImage) -> Result<()> {
    let path = Path::new(&asset.file).with_file_name("thumb.png");
    still.thumbnail(560, 560).save(&path)?;
    asset.thumb = Some(path.to_string_lossy().into());
    (asset.width, asset.height) = (still.width(), still.height());
    asset.analysis = Some(analyze(still));
    if asset.kind == Kind::Video {
        still.save(Path::new(&asset.file).with_file_name("still.png"))?;
    }
    Ok(())
}

/// The still frame that pixel work should read from.
pub fn still_of(asset: &Asset) -> Result<DynamicImage> {
    match asset.kind {
        Kind::Video => decode(&Path::new(&asset.file).with_file_name("still.png")),
        _ => decode(Path::new(&asset.file)),
    }
}
