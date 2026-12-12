//! Turns a still picture into an animated pixel-art sprite.
//! cutout -> pixelate -> pose frames -> export. Each step is deterministic, so the
//! character keeps identical proportions and palette in every frame.

pub mod ase;
pub mod cutout;
pub mod export;
pub mod motion;
pub mod pixelate;
pub mod poses;

use anyhow::{bail, Result};
use image::{DynamicImage, RgbaImage};
use motion::Motion;
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Recipe {
    /// Freehand outline around the character, normalised 0..1. Empty uses the whole picture.
    pub lasso: Vec<[f32; 2]>,
    /// How far background removal spreads inward, 0 (off) to 1.
    pub tolerance: f32,
    /// Sprite height in pixels.
    pub height: u32,
    pub colors: usize,
    pub outline: bool,
    pub dither: bool,
    pub clips: Vec<Clip>,
    /// The source is a generated sheet of six poses, already cut out.
    #[serde(default)]
    pub poses: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Clip {
    pub name: String,
    pub motion: Motion,
    pub frames: u32,
    pub fps: u32,
    /// Movement strength, 0..2 where 1 is the preset.
    pub energy: f32,
}

pub struct Rendered {
    pub base: RgbaImage,
    pub clips: Vec<RenderedClip>,
}

pub struct RenderedClip {
    pub name: String,
    pub frame_ms: u32,
    pub frames: Vec<RgbaImage>,
}

pub fn render(source: &DynamicImage, recipe: &Recipe) -> Result<Rendered> {
    if recipe.clips.is_empty() {
        bail!("Add at least one animation");
    }
    let (height, colors) = (recipe.height.clamp(16, 256), recipe.colors.clamp(2, 64));
    let (base, poses) = if recipe.poses {
        let poses = poses::build(source, height, colors, recipe.outline, recipe.dither)?;
        (poses.stand.clone(), Some(poses))
    } else {
        let cut = cutout::cut(source, &recipe.lasso, recipe.tolerance)?;
        (pixelate::pixelate(&cut, height, colors, recipe.outline, recipe.dither), None)
    };
    let mut clips: Vec<RenderedClip> = recipe
        .clips
        .iter()
        .map(|c| RenderedClip {
            name: c.name.clone(),
            frame_ms: 1000 / c.fps.clamp(1, 30),
            frames: motion::frames(&base, poses.as_ref(), c.motion, c.frames.clamp(1, 24), c.energy.clamp(0.0, 2.0)),
        })
        .collect();
    motion::trim(clips.iter_mut().flat_map(|c| &mut c.frames));
    Ok(Rendered { base, clips })
}

#[cfg(test)]
pub mod tests {
    use super::*;
    use image::Rgba;

    /// A pink figure with a dark outline on a blue wall.
    pub fn figure() -> DynamicImage {
        let mut img = RgbaImage::from_pixel(200, 200, Rgba([40, 60, 120, 255]));
        for y in 30..180 {
            for x in 60..140 {
                let edge = y < 34 || y >= 176 || x < 64 || x >= 136;
                img.put_pixel(x, y, if edge { Rgba([20, 10, 20, 255]) } else { Rgba([240, 130, 170, 255]) });
            }
        }
        DynamicImage::ImageRgba8(img)
    }

    pub fn recipe() -> Recipe {
        Recipe {
            lasso: vec![],
            tolerance: 0.4,
            height: 48,
            colors: 12,
            outline: false,
            dither: false,
            poses: false,
            clips: [Motion::Idle, Motion::Walk, Motion::Jump, Motion::Sleep]
                .map(|m| Clip { name: format!("{m:?}"), motion: m, frames: 6, fps: 8, energy: 1.0 })
                .to_vec(),
        }
    }

    #[test]
    fn removes_background_and_keeps_figure() {
        let r = render(&figure(), &recipe()).unwrap();
        assert_eq!(r.base.height(), 48);
        // The figure is 80x150, so the sprite must be trimmed to it, not to the wall.
        assert!((24..=27).contains(&r.base.width()), "{}", r.base.width());
        assert_eq!(r.base.get_pixel(13, 24)[3], 255);
        assert!(r.base.pixels().all(|p| p[3] == 0 || p[2] < 200 && p[0] != 40));
    }

    #[test]
    fn all_frames_share_one_size_and_move() {
        let r = render(&figure(), &recipe()).unwrap();
        let size = r.clips[0].frames[0].dimensions();
        for c in &r.clips {
            assert!(c.frames.iter().all(|f| f.dimensions() == size));
            assert!(c.frames.iter().any(|f| f != &c.frames[0]), "{} is static", c.name);
        }
    }

    #[test]
    fn frames_never_invent_figure_colours() {
        let r = render(&figure(), &recipe()).unwrap();
        let known: std::collections::HashSet<_> = r.base.pixels().copied().collect();
        for c in r.clips.iter().filter(|c| c.name != "Sleep") {
            for f in &c.frames {
                assert!(f.pixels().all(|p| p[3] == 0 || known.contains(p)));
            }
        }
    }

    /// The outline crosses the figure on the left and leaves a strip of wall on the right.
    #[test]
    fn a_sloppy_outline_does_not_erase_the_character() {
        let lasso = vec![[0.34, 0.13], [0.74, 0.13], [0.74, 0.91], [0.34, 0.91]];
        let cut = cutout::cut(&figure(), &lasso, 0.35).unwrap();
        // From the outline at x=68 to the figure's own edge at x=140.
        assert!((70..=74).contains(&cut.width()), "{}", cut.width());
        assert_eq!(cut.get_pixel(2, cut.height() / 2)[3], 255);
        assert!(cut.pixels().all(|p| p[3] == 0 || p.0 != [40, 60, 120, 255]));
    }

    #[test]
    fn drawn_poses_replace_squashing() {
        let sheet = DynamicImage::ImageRgba8(poses::tests::sheet());
        let r = render(&sheet, &Recipe { poses: true, height: 50, ..recipe() }).unwrap();
        let size = r.clips[0].frames[0].dimensions();
        assert!(r.clips.iter().flat_map(|c| &c.frames).all(|f| f.dimensions() == size));
        let tallest = |f: &RgbaImage| f.enumerate_pixels().filter(|p| p.2[3] > 0 && p.0 == size.0 / 2).count();
        assert!(tallest(&r.clips[3].frames[0]) <= 20, "sleep must use the lying pose");
        assert!(r.clips[1].frames.iter().collect::<std::collections::HashSet<_>>().len() >= 3);
    }

    #[test]
    fn erasing_everything_is_an_error_not_a_blank_sprite() {
        let blank = DynamicImage::ImageRgba8(RgbaImage::from_pixel(50, 50, Rgba([9, 9, 9, 255])));
        assert!(render(&blank, &recipe()).is_err());
    }
}
