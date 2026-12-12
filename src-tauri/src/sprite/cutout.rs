//! Character isolation without a model: everything outside the lasso goes, then removal
//! floods inward until it meets a strong edge such as line art.

use crate::color::{dist2, rgb_to_lab, Lab};
use anyhow::{bail, Result};
use image::{imageops, DynamicImage, RgbaImage};

pub fn cut(source: &DynamicImage, lasso: &[[f32; 2]], tolerance: f32) -> Result<RgbaImage> {
    let mut img = source.thumbnail(900, 900).to_rgba8();
    if source.width().max(source.height()) <= 900 {
        img = source.to_rgba8();
    }
    let (w, h) = (img.width() as usize, img.height() as usize);
    let mut gone: Vec<bool> = img.pixels().map(|p| p[3] < 16).collect();
    let already_cut = gone.iter().filter(|g| **g).count() * 50 > gone.len();

    if lasso.len() >= 3 {
        for y in 0..h {
            for x in 0..w {
                if !inside(lasso, (x as f32 + 0.5) / w as f32, (y as f32 + 0.5) / h as f32) {
                    gone[y * w + x] = true;
                }
            }
        }
    }
    // Pictures that arrive with transparency are already isolated; flooding would only eat them.
    if tolerance > 0.0 && !already_cut {
        let outside = gone.clone();
        let lab: Vec<Lab> = img.pixels().map(|p| rgb_to_lab([p[0], p[1], p[2]])).collect();
        flood(&lab, &mut gone, w, h, tolerance);
        if lasso.len() >= 3 {
            restore_deep(&lab, &outside, &mut gone, w, h, tolerance);
        }
    }
    drop_specks(&mut gone, w, h);
    for (p, g) in img.pixels_mut().zip(&gone) {
        if *g {
            p[3] = 0;
        }
    }

    let (mut x0, mut y0, mut x1, mut y1) = (w, h, 0, 0);
    for y in 0..h {
        for x in 0..w {
            if !gone[y * w + x] {
                (x0, y0, x1, y1) = (x0.min(x), y0.min(y), x1.max(x), y1.max(y));
            }
        }
    }
    if x1 <= x0 + 2 || y1 <= y0 + 2 {
        bail!("Nothing left of the character. Lower background removal, or draw around the character");
    }
    Ok(imageops::crop_imm(&img, x0 as u32, y0 as u32, (x1 - x0 + 1) as u32, (y1 - y0 + 1) as u32).to_image())
}

fn inside(poly: &[[f32; 2]], x: f32, y: f32) -> bool {
    let mut hit = false;
    let mut j = poly.len() - 1;
    for i in 0..poly.len() {
        let ([xi, yi], [xj, yj]) = (poly[i], poly[j]);
        if (yi > y) != (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi {
            hit = !hit;
        }
        j = i;
    }
    hit
}

/// Spreads from the removed area. A pixel goes when it resembles both its neighbour and
/// the colour the spread started from, so soft gradients are followed but outlines hold.
fn flood(lab: &[Lab], gone: &mut [bool], w: usize, h: usize, tolerance: f32) {
    let step = step(tolerance);
    let drift = (0.03 + tolerance * 0.35).powi(2);
    let mut queue: Vec<(usize, Lab)> = vec![];
    for y in 0..h {
        for x in 0..w {
            let i = y * w + x;
            let border = x == 0 || y == 0 || x == w - 1 || y == h - 1;
            if gone[i] {
                // Only the rim of the removed area can spread.
                if around(i, w, h).any(|n| !gone[n]) {
                    queue.push((i, lab[i]));
                }
            } else if border {
                queue.push((i, lab[i]));
            }
        }
    }
    for (i, _) in &queue {
        gone[*i] = true;
    }
    while let Some((i, seed)) = queue.pop() {
        for n in around(i, w, h) {
            if !gone[n] && dist2(lab[n], lab[i]) < step && dist2(lab[n], seed) < drift {
                gone[n] = true;
                queue.push((n, seed));
            }
        }
    }
}

/// Squared colour difference that still counts as the same surface.
fn step(tolerance: f32) -> f32 {
    (0.01 + tolerance * 0.12).powi(2)
}

fn around(i: usize, w: usize, h: usize) -> impl Iterator<Item = usize> {
    let (x, y) = (i % w, i / w);
    [(x > 0, i.wrapping_sub(1)), (x + 1 < w, i + 1), (y > 0, i.wrapping_sub(w)), (y + 1 < h, i + w)]
        .into_iter()
        .filter_map(|(ok, n)| ok.then_some(n))
}

/// A hand-drawn outline often cuts across the character. Background left inside it is a thin
/// strip, so a removed surface that runs deep must be the character and is put back.
fn restore_deep(lab: &[Lab], outside: &[bool], gone: &mut [bool], w: usize, h: usize, tolerance: f32) {
    let mut depth: Vec<u32> = outside.iter().map(|o| if *o { 0 } else { u32::MAX }).collect();
    // The picture's own edge counts as outside too.
    for (i, d) in depth.iter_mut().enumerate() {
        if i % w == 0 || i % w == w - 1 || i < w || i >= w * (h - 1) {
            *d = (*d).min(1);
        }
    }
    let mut queue: std::collections::VecDeque<usize> = (0..w * h).filter(|i| depth[*i] == 0).collect();
    queue.extend((0..w * h).filter(|i| depth[*i] == 1));
    while let Some(i) = queue.pop_front() {
        for n in around(i, w, h) {
            if depth[n] > depth[i] + 1 {
                depth[n] = depth[i] + 1;
                queue.push_back(n);
            }
        }
    }
    let inside: Vec<usize> = (0..w * h).filter(|i| !outside[*i]).collect();
    let span = (inside.len() as f32).sqrt();
    let limit = (span * (0.03 + tolerance * 0.2)) as u32;
    let same = step(tolerance);
    let mut seen = vec![false; w * h];
    for start in inside {
        if !gone[start] || seen[start] {
            continue;
        }
        seen[start] = true;
        let mut region = vec![start];
        let mut at = 0;
        while at < region.len() {
            for n in around(region[at], w, h) {
                if gone[n] && !outside[n] && !seen[n] && dist2(lab[n], lab[region[at]]) < same {
                    seen[n] = true;
                    region.push(n);
                }
            }
            at += 1;
        }
        if region.iter().any(|i| depth[*i] > limit) {
            region.iter().for_each(|i| gone[*i] = false);
        }
    }
}

/// Removes leftovers that aren't attached to anything of meaningful size.
fn drop_specks(gone: &mut [bool], w: usize, h: usize) {
    let mut seen = gone.to_vec();
    let mut parts: Vec<Vec<usize>> = vec![];
    for start in 0..w * h {
        if seen[start] {
            continue;
        }
        seen[start] = true;
        let mut part = vec![start];
        let mut at = 0;
        while at < part.len() {
            for n in around(part[at], w, h) {
                if !seen[n] {
                    seen[n] = true;
                    part.push(n);
                }
            }
            at += 1;
        }
        parts.push(part);
    }
    let largest = parts.iter().map(Vec::len).max().unwrap_or(0);
    for part in parts.iter().filter(|p| p.len() * 40 < largest) {
        part.iter().for_each(|i| gone[*i] = true);
    }
}
