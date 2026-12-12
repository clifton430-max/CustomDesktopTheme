//! Motion presets. They pose the whole sprite (squash, lean, hop, alternating feet) rather
//! than redrawing limbs, which is what keeps the character identical between frames.

use super::poses::Poses;
use image::{imageops, Rgba, RgbaImage};
use serde::{Deserialize, Serialize};
use std::f32::consts::{PI, TAU};

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "lowercase")]
pub enum Motion {
    Idle,
    Walk,
    Run,
    Sleep,
    Sit,
    Dance,
    Jump,
    Poke,
}

#[derive(Debug, Clone, Copy)]
struct Pose {
    dx: f32,
    lift: f32,
    sx: f32,
    sy: f32,
    /// Horizontal lean at the top of the sprite, as a fraction of its height.
    lean: f32,
    /// Positive lifts the left foot, negative the right, as a fraction of height.
    foot: f32,
}

const REST: Pose = Pose { dx: 0.0, lift: 0.0, sx: 1.0, sy: 1.0, lean: 0.0, foot: 0.0 };

fn pose(motion: Motion, t: f32, e: f32) -> Pose {
    let s = (t * TAU).sin();
    let up = (1.0 - (t * TAU).cos()) / 2.0;
    match motion {
        Motion::Idle => Pose { sy: 1.0 - 0.035 * up * e, sx: 1.0 + 0.02 * up * e, ..REST },
        Motion::Walk => Pose { lift: 0.03 * s.abs() * e, lean: 0.05 * s * e, foot: 0.08 * s * e, ..REST },
        Motion::Run => Pose {
            lift: 0.08 * s.abs() * e,
            lean: 0.14 * e + 0.03 * s * e,
            foot: 0.13 * s * e,
            sy: 1.0 - 0.06 * (1.0 - s.abs()) * e,
            ..REST
        },
        Motion::Sleep => Pose { sy: 0.80 - 0.04 * up * e, sx: 1.06 + 0.03 * up * e, lean: 0.10, ..REST },
        Motion::Sit => Pose { sy: 0.86 - 0.02 * up * e, sx: 1.04, lean: 0.015 * s * e, ..REST },
        Motion::Dance => Pose {
            dx: 0.05 * s * e,
            lean: 0.16 * s * e,
            lift: 0.05 * (t * TAU * 2.0).sin().abs() * e,
            sy: 1.0 - 0.05 * (t * TAU * 2.0).cos().abs() * e,
            ..REST
        },
        Motion::Jump => {
            // Crouch, fly, land.
            if t < 0.2 || t > 0.85 {
                let c = if t < 0.2 { t / 0.2 } else { (1.0 - t) / 0.15 };
                Pose { sy: 1.0 - 0.16 * c * e, sx: 1.0 + 0.10 * c * e, ..REST }
            } else {
                let a = ((t - 0.2) / 0.65 * PI).sin();
                Pose { lift: 0.28 * a * e, sy: 1.0 + 0.05 * a * e, sx: 1.0 - 0.04 * a * e, ..REST }
            }
        }
        Motion::Poke => {
            let decay = 1.0 - t;
            Pose { sy: 1.0 - 0.18 * decay * (t * TAU * 1.5).cos().max(-0.5) * e, lean: 0.10 * decay * (t * TAU * 2.0).sin() * e, ..REST }
        }
    }
}

/// Picks the drawing for a moment, and adjusts the movement so it doesn't fight the drawing.
fn staged<'a>(p: &'a Poses, motion: Motion, t: f32, i: u32, count: u32, e: f32) -> (&'a RgbaImage, Pose) {
    let moved = Pose { foot: 0.0, ..pose(motion, t, e) };
    let up = (1.0 - (t * TAU).cos()) / 2.0;
    let stride = [&p.step_a, &p.stand, &p.step_b, &p.stand][(t * 4.0) as usize % 4];
    let passing = (t * 4.0) as usize % 2 == 1;
    match motion {
        Motion::Idle => (if count > 3 && i == count - 1 { &p.blink } else { &p.stand }, moved),
        Motion::Walk => (stride, Pose { lift: if passing { 0.025 * e } else { 0.0 }, ..REST }),
        Motion::Run => (stride, Pose { lift: if passing { 0.0 } else { 0.07 * e }, lean: 0.08 * e, ..REST }),
        Motion::Sleep => (&p.sleep, Pose { sy: 1.0 - 0.05 * up * e, sx: 1.0 + 0.02 * up * e, ..REST }),
        Motion::Dance => (if (t * 4.0) as usize % 2 == 0 { &p.jump } else { &p.stand }, Pose { lean: moved.lean * 0.5, ..moved }),
        Motion::Jump => (if (0.2..0.85).contains(&t) { &p.jump } else { &p.stand }, moved),
        Motion::Poke => (if t < 0.7 { &p.jump } else { &p.stand }, moved),
        Motion::Sit => (&p.stand, moved),
    }
}

/// Room for the strongest motion. `trim` removes what a set of clips doesn't use.
fn canvas(base: &RgbaImage, poses: Option<&Poses>) -> (u32, u32) {
    let every = || poses.into_iter().flat_map(|p| p.all()).chain([base]);
    let w = every().map(|p| p.width()).max().unwrap_or(1) as f32;
    let h = every().map(|p| p.height()).max().unwrap_or(1) as f32;
    let even = |v: f32| (v.ceil() as u32).next_multiple_of(2);
    (even(w * 1.5 + h * 1.0), even(h * 2.0))
}

pub fn frames(base: &RgbaImage, poses: Option<&Poses>, motion: Motion, count: u32, energy: f32) -> Vec<RgbaImage> {
    let size = canvas(base, poses);
    let feet = poses.is_none() && has_feet(base);
    (0..count)
        .map(|i| {
            let t = i as f32 / count as f32;
            let (drawing, p) = match poses {
                Some(poses) => staged(poses, motion, t, i, count, energy),
                None => {
                    let p = pose(motion, t, energy);
                    (base, if feet { p } else { Pose { foot: 0.0, ..p } })
                }
            };
            let mut f = draw(drawing, size, p);
            if motion == Motion::Sleep {
                snore(&mut f, drawing, t);
            }
            f
        })
        .collect()
}

/// Stepping only makes sense when there is a gap between two feet. Busts, robes and
/// round creatures hop instead of splitting down the middle.
fn has_feet(base: &RgbaImage) -> bool {
    let (w, h) = base.dimensions();
    let rows = (h / 12).max(2);
    let split = (h - rows..h)
        .filter(|y| {
            let solid: Vec<u32> = (0..w).filter(|x| base.get_pixel(*x, *y)[3] > 0).collect();
            solid.windows(2).any(|p| p[1] - p[0] > 1 && p[0] < w * 2 / 3 && p[1] > w / 3)
        })
        .count() as u32;
    split * 2 >= rows
}

/// Crops every frame to the space all of them use together, keeping the ground line at the
/// bottom and the character centred, so clips still line up and share one frame size.
pub fn trim<'a>(frames: impl Iterator<Item = &'a mut RgbaImage>) {
    let mut frames: Vec<_> = frames.collect();
    let Some((w, h)) = frames.first().map(|f| f.dimensions()) else { return };
    let (mut reach, mut top) = (1, h - 1);
    for f in &frames {
        for (x, y, _) in f.enumerate_pixels().filter(|(_, _, p)| p[3] > 0) {
            reach = reach.max(if x < w / 2 { w / 2 - x } else { x + 1 - w / 2 });
            top = top.min(y);
        }
    }
    let height = (h - top).next_multiple_of(2).min(h);
    for f in &mut frames {
        **f = imageops::crop_imm(&**f, w / 2 - reach, h - height, reach * 2, height).to_image();
    }
}

fn draw(base: &RgbaImage, (cw, ch): (u32, u32), p: Pose) -> RgbaImage {
    let (w, h) = (base.width() as f32, base.height() as f32);
    let centre = cw as f32 / 2.0;
    let lift = (p.lift * h).round();
    let foot = (p.foot * h).round();
    let feet_zone = h * 0.2;
    RgbaImage::from_fn(cw, ch, |x, y| {
        let mut above = ch as f32 - y as f32 - 0.5 - lift; // height above the ground line
        let row = above / p.sy;
        let shift = (p.dx * h + p.lean * row).round();
        let u = (x as f32 + 0.5 - centre - shift) / p.sx + w / 2.0;
        if u < 0.0 || u >= w {
            return Rgba([0; 4]);
        }
        let raised = if u < w / 2.0 { foot.max(0.0) } else { (-foot).max(0.0) };
        if raised > 0.0 && row < feet_zone {
            // Bend the raised side: its rows compress upward, meeting the body at the zone's top.
            if row < raised {
                return Rgba([0; 4]);
            }
            above = (row - raised) * feet_zone / (feet_zone - raised).max(1.0) * p.sy;
        }
        let v = h - above / p.sy;
        if v < 0.0 || v >= h {
            return Rgba([0; 4]);
        }
        *base.get_pixel(u as u32, v as u32)
    })
}

/// Small drifting "z" letters in the sprite's lightest colour.
fn snore(frame: &mut RgbaImage, base: &RgbaImage, t: f32) {
    let ink = base
        .pixels()
        .filter(|p| p[3] > 0)
        .max_by_key(|p| p[0] as u32 + p[1] as u32 + p[2] as u32)
        .copied()
        .unwrap_or(Rgba([255; 4]));
    let (w, h) = (frame.width() as f32, frame.height() as f32);
    let scale = (base.height() / 48).max(1);
    for k in 0..2 {
        let phase = (t + k as f32 * 0.5) % 1.0;
        let x = (w / 2.0 + base.width() as f32 * 0.42 + phase * h * 0.08) as u32;
        let y = (h - base.height() as f32 * (0.86 + phase * 0.45)) as u32;
        for (row, bits) in [0b1111u8, 0b0010, 0b0100, 0b1111].iter().enumerate() {
            for col in 0..4u32 {
                if bits >> (3 - col) & 1 == 0 {
                    continue;
                }
                for (ox, oy) in (0..scale * scale).map(|i| (i % scale, i / scale)) {
                    let (px, py) = (x + col * scale + ox, y + row as u32 * scale + oy);
                    if px < frame.width() && py < frame.height() {
                        frame.put_pixel(px, py, ink);
                    }
                }
            }
        }
    }
}
