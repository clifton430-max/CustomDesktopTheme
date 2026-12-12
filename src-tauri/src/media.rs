//! Uploads: copies originals into the library and makes previews.
//! Video posters come from the webview, which already has the OS decoders;
//! that avoids requiring FFmpeg just to import a clip.

use crate::analysis::{analyze, Analysis};
use anyhow::{bail, Context, Result};
use image::{metadata::Orientation, DynamicImage, ImageDecoder, ImageReader};
use serde::{Deserialize, Serialize};
use std::{fs, io::{BufWriter, Read}, path::Path};

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "lowercase")]
pub enum Kind {
    Image,
    Gif,
    Video,
    Audio,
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
        "mp3" | "m4a" | "wav" | "ogg" | "flac" => Kind::Audio,
        _ => bail!("Use PNG, JPG, WebP, BMP, GIF, MP4, MOV or WebM files"),
    })
}

/// Decodes by content, since downloaded pictures often carry the wrong extension.
pub fn decode(path: &Path) -> Result<DynamicImage> {
    decode_turned(path).map(|d| d.0)
}

/// Phones store photos sideways with a note saying which way is up. Follows the note, and says
/// whether there was one.
fn decode_turned(path: &Path) -> Result<(DynamicImage, bool)> {
    const BAD: &str = "This file is damaged or isn't really an image";
    let mut decoder = ImageReader::open(path)?.with_guessed_format()?.into_decoder().context(BAD)?;
    let turn = decoder.orientation().unwrap_or(Orientation::NoTransforms);
    let mut img = DynamicImage::from_decoder(decoder).context(BAD)?;
    img.apply_orientation(turn);
    Ok((img, turn != Orientation::NoTransforms))
}

/// A JPEG without the camera, time and location that phones record. Pixels are untouched; color
/// profiles are kept. Anything that doesn't parse as expected is returned as it was.
pub fn without_metadata(jpeg: &[u8]) -> Vec<u8> {
    let mut out = Vec::with_capacity(jpeg.len());
    if jpeg.get(..2) != Some(&[0xFF, 0xD8]) {
        return jpeg.to_vec();
    }
    out.extend(&jpeg[..2]);
    let mut at = 2;
    while let Some(head) = jpeg.get(at..at + 4) {
        let (marker, size) = (head[1], u16::from_be_bytes([head[2], head[3]]) as usize);
        if head[0] != 0xFF || size < 2 {
            return jpeg.to_vec();
        }
        if marker == 0xDA {
            out.extend(&jpeg[at..]); // pixels from here on
            return out;
        }
        let Some(segment) = jpeg.get(at..at + 2 + size) else { return jpeg.to_vec() };
        // APP1 holds EXIF and XMP, APP13 holds IPTC, FE is a comment.
        if !matches!(marker, 0xE1 | 0xED | 0xFE) {
            out.extend(segment);
        }
        at += 2 + size;
    }
    jpeg.to_vec()
}

/// `name` replaces the file's own name in the library.
pub fn import(library: &Path, source: &Path, name: Option<&str>) -> Result<Asset> {
    let name = name.or(source.file_name().and_then(|n| n.to_str())).unwrap_or("Untitled").to_string();
    let kind = kind_of(source).with_context(|| format!("Can't add {name}"))?;
    if kind == Kind::Audio {
        bail!("{name} is a sound. Add it in Sounds");
    }
    let id = uuid::Uuid::new_v4().to_string();
    // Decode before touching the library so a bad file leaves nothing behind.
    let picture = match kind {
        Kind::Video => None,
        _ => Some(decode_turned(source).with_context(|| format!("Can't add {name}"))?),
    };
    let dir = library.join(&id);
    fs::create_dir_all(&dir)?;
    let ext = source.extension().and_then(|e| e.to_str()).unwrap_or("bin").to_lowercase();
    let file = dir.join(format!("original.{ext}"));
    let bytes = match &picture {
        // Keep the picture the right way up once the note about turning it is gone.
        Some((img, true)) if matches!(ext.as_str(), "jpg" | "jpeg") => {
            let out = BufWriter::new(fs::File::create(&file)?);
            image::codecs::jpeg::JpegEncoder::new_with_quality(out, 95).encode_image(&img.to_rgb8())?;
            fs::metadata(&file)?.len()
        }
        _ => fs::copy(source, &file).with_context(|| format!("Can't copy {name}"))?,
    };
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
    if let Some((picture, _)) = picture {
        attach_still(&mut asset, &picture)?;
    }
    Ok(asset)
}

/// Adds a sound file. Only its first bytes are checked; the webview decodes it when it plays.
pub fn import_sound(library: &Path, source: &Path, name: Option<&str>) -> Result<Asset> {
    let name = name.or(source.file_name().and_then(|n| n.to_str())).unwrap_or("Sound").to_string();
    if !kind_of(source).is_ok_and(|k| k == Kind::Audio) {
        bail!("Can't add {name}: use MP3, M4A, WAV, OGG or FLAC files");
    }
    let bytes = fs::metadata(source)?.len();
    if bytes > 200 << 20 {
        bail!("{name} is too large. Sounds can be up to 200 MB");
    }
    let mut head = vec![];
    fs::File::open(source)?.take(16).read_to_end(&mut head)?;
    let known = head.starts_with(b"ID3") || head.starts_with(b"OggS") || head.starts_with(b"fLaC")
        || head.starts_with(b"RIFF") && head.get(8..12) == Some(b"WAVE")
        || head.get(4..8) == Some(b"ftyp")
        || head.len() > 1 && head[0] == 0xFF && head[1] & 0xE0 == 0xE0;
    if !known {
        bail!("Can't add {name}: this file is damaged or isn't really a sound");
    }
    let id = uuid::Uuid::new_v4().to_string();
    let dir = library.join(&id);
    fs::create_dir_all(&dir)?;
    let ext = source.extension().and_then(|e| e.to_str()).unwrap_or("bin").to_lowercase();
    let file = dir.join(format!("original.{ext}"));
    fs::copy(source, &file).with_context(|| format!("Can't copy {name}"))?;
    Ok(Asset { id, kind: Kind::Audio, name, file: file.to_string_lossy().into(), thumb: None, width: 0, height: 0, bytes, created: crate::store::now(), analysis: None })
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
        Kind::Audio => bail!("{} is a sound, not a picture", asset.name),
        Kind::Video => decode(&Path::new(&asset.file).with_file_name("still.png")),
        _ => decode(Path::new(&asset.file)),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use image::{Rgb, RgbImage};

    /// A wide photo, red on its left, with EXIF saying to turn it a quarter clockwise.
    fn phone_photo() -> Vec<u8> {
        let img = RgbImage::from_fn(80, 40, |x, _| if x < 40 { Rgb([220, 20, 20]) } else { Rgb([20, 20, 220]) });
        let mut jpeg = vec![];
        image::codecs::jpeg::JpegEncoder::new_with_quality(&mut jpeg, 95).encode_image(&img).unwrap();
        let exif = b"Exif\0\0MM\0*\0\0\0\x08\0\x01\x01\x12\0\x03\0\0\0\x01\0\x06\0\0\0\0\0\0";
        let mut out = jpeg[..2].to_vec();
        out.extend([0xFF, 0xE1]);
        out.extend((exif.len() as u16 + 2).to_be_bytes());
        out.extend(exif);
        out.extend(&jpeg[2..]);
        out
    }

    #[test]
    fn phone_photos_come_in_upright_and_without_metadata() {
        let dir = tempfile::tempdir().unwrap();
        let src = dir.path().join("p.jpg");
        fs::write(&src, phone_photo()).unwrap();
        let a = import(dir.path(), &src, None).unwrap();
        assert_eq!((a.width, a.height), (40, 80));
        let stored = fs::read(&a.file).unwrap();
        assert!(!stored.windows(4).any(|w| w == b"Exif"));
        let top = decode(Path::new(&a.file)).unwrap().to_rgb8().get_pixel(20, 10).0;
        assert!(top[0] > 150 && top[2] < 90, "{top:?}");
    }

    #[test]
    fn sounds_are_checked_and_kept_apart_from_pictures() {
        let dir = tempfile::tempdir().unwrap();
        let (good, fake) = (dir.path().join("rain.wav"), dir.path().join("fake.mp3"));
        fs::write(&good, b"RIFF\x24\0\0\0WAVEfmt ").unwrap();
        fs::write(&fake, b"<html>").unwrap();
        let library = dir.path().join("lib");
        fs::create_dir(&library).unwrap();
        assert_eq!(import_sound(&library, &good, None).unwrap().kind, Kind::Audio);
        assert!(import_sound(&library, &fake, None).is_err());
        assert!(import(&library, &good, None).unwrap_err().to_string().contains("Add it in Sounds"));
        assert_eq!(fs::read_dir(&library).unwrap().count(), 1);
    }

    #[test]
    fn stripping_keeps_the_picture() {
        let clean = without_metadata(&phone_photo());
        assert!(!clean.windows(4).any(|w| w == b"Exif"));
        assert_eq!(image::load_from_memory(&clean).unwrap().width(), 80);
        assert_eq!(without_metadata(b"nonsense"), b"nonsense");
        assert_eq!(without_metadata(&[0xFF, 0xD8, 0xFF]), [0xFF, 0xD8, 0xFF]);
    }
}
