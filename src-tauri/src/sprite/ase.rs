//! Writes .aseprite files directly, so a project can be made even when Aseprite isn't
//! installed. Format: https://github.com/aseprite/aseprite/blob/main/docs/ase-file-specs.md

use super::Rendered;
use anyhow::Result;
use flate2::{write::ZlibEncoder, Compression};
use std::{collections::BTreeSet, io::Write};

#[derive(Default)]
struct Buf(Vec<u8>);

impl Buf {
    fn byte(&mut self, v: u8) { self.0.push(v) }
    fn word(&mut self, v: u16) { self.0.extend(v.to_le_bytes()) }
    fn dword(&mut self, v: u32) { self.0.extend(v.to_le_bytes()) }
    fn zeros(&mut self, n: usize) { self.0.resize(self.0.len() + n, 0) }
    fn string(&mut self, s: &str) {
        self.word(s.len() as u16);
        self.0.extend(s.as_bytes());
    }
}

fn chunk(kind: u16, body: Buf) -> Vec<u8> {
    let mut c = Buf::default();
    c.dword(body.0.len() as u32 + 6);
    c.word(kind);
    c.0.extend(body.0);
    c.0
}

pub fn encode(r: &Rendered) -> Result<Vec<u8>> {
    let frames: Vec<_> = r.clips.iter().flat_map(|c| c.frames.iter().zip(c.times.iter().copied())).collect();
    let (w, h) = frames[0].0.dimensions();
    let colors: Vec<[u8; 4]> =
        r.base.pixels().chain(frames.iter().flat_map(|f| f.0.pixels())).filter(|p| p[3] > 0).map(|p| p.0).collect::<BTreeSet<_>>().into_iter().take(256).collect();

    let mut body = vec![];
    for (i, (img, ms)) in frames.iter().enumerate() {
        let mut chunks = vec![];
        if i == 0 {
            chunks.extend([palette(&colors), layer("Character"), tags(r)]);
        }
        let mut cel = Buf::default();
        cel.word(0); // layer
        cel.word(0); // x
        cel.word(0); // y
        cel.byte(255);
        cel.word(2); // compressed image
        cel.zeros(7); // z-index, reserved
        cel.word(w as u16);
        cel.word(h as u16);
        let mut z = ZlibEncoder::new(vec![], Compression::default());
        z.write_all(img.as_raw())?;
        cel.0.extend(z.finish()?);
        chunks.push(chunk(0x2005, cel));

        let mut f = Buf::default();
        f.dword(16 + chunks.iter().map(Vec::len).sum::<usize>() as u32);
        f.word(0xF1FA);
        f.word(chunks.len() as u16);
        f.word(*ms as u16);
        f.zeros(2);
        f.dword(chunks.len() as u32);
        body.extend(f.0);
        body.extend(chunks.concat());
    }

    let mut out = Buf::default();
    out.dword(128 + body.len() as u32);
    out.word(0xA5E0);
    out.word(frames.len() as u16);
    out.word(w as u16);
    out.word(h as u16);
    out.word(32); // RGBA
    out.dword(1); // layer opacity is valid
    out.word(100);
    out.zeros(12);
    out.word(colors.len() as u16);
    out.byte(1);
    out.byte(1);
    out.zeros(4);
    out.word(16);
    out.word(16);
    out.zeros(84);
    out.0.extend(body);
    Ok(out.0)
}

fn palette(colors: &[[u8; 4]]) -> Vec<u8> {
    let mut b = Buf::default();
    b.dword(colors.len() as u32);
    b.dword(0);
    b.dword(colors.len().saturating_sub(1) as u32);
    b.zeros(8);
    for c in colors {
        b.word(0);
        b.0.extend(c);
    }
    chunk(0x2019, b)
}

fn layer(name: &str) -> Vec<u8> {
    let mut b = Buf::default();
    b.word(3); // visible, editable
    b.zeros(10); // normal layer, level 0, default size, normal blend
    b.byte(255);
    b.zeros(3);
    b.string(name);
    chunk(0x2004, b)
}

fn tags(r: &Rendered) -> Vec<u8> {
    let mut b = Buf::default();
    b.word(r.clips.len() as u16);
    b.zeros(8);
    let mut from = 0u16;
    for c in &r.clips {
        let to = from + c.frames.len() as u16 - 1;
        b.word(from);
        b.word(to);
        b.zeros(13); // forward, repeat forever, reserved, colour
        b.string(&c.name);
        from = to + 1;
    }
    chunk(0x2018, b)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{aseprite, sprite::tests::{figure, recipe}};

    /// Checks our writer against the real program when it is installed.
    #[test]
    fn aseprite_reads_our_files() {
        let r = crate::sprite::render(&figure(), &recipe(), &|_| unreachable!()).unwrap();
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("t.aseprite");
        std::fs::write(&file, encode(&r).unwrap()).unwrap();
        let Some(app) = aseprite::detect(None) else {
            eprintln!("skipped: Aseprite is not installed");
            return;
        };
        let png = dir.path().join("f.png");
        let json = dir.path().join("f.json");
        let args: Vec<std::ffi::OsString> = ["-b", "--list-tags", "--format", "json-array"].iter().map(Into::into)
            .chain([(&file).into(), "--sheet".into(), (&png).into(), "--data".into(), (&json).into()]).collect();
        assert!(aseprite::run(&app, &args, std::time::Duration::from_secs(30)).unwrap());
        let data: serde_json::Value = serde_json::from_slice(&std::fs::read(&json).unwrap()).unwrap();
        assert_eq!(data["frames"].as_array().unwrap().len(), 24);
        assert_eq!(data["frames"][0]["duration"], 125);
        assert_eq!(data["meta"]["frameTags"][3]["name"], "Sleep");
        let first = image::open(&png).unwrap().to_rgba8();
        let want = &r.clips[0].frames[0];
        let got = image::imageops::crop_imm(&first, 0, 0, want.width(), want.height()).to_image();
        assert!(got.pixels().zip(want.pixels()).all(|(a, b)| a == b || a[3] == 0 && b[3] == 0));
    }
}
