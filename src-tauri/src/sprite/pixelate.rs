//! Reduces a cut-out to a small sprite with a limited palette and hard edges.

use crate::color::{closest, dist2, kmeans, lab_to_rgb, rgb_to_lab, Lab};
use image::{Rgba, RgbaImage};

const BAYER: [[f32; 4]; 4] =
    [[0., 8., 2., 10.], [12., 4., 14., 6.], [3., 11., 1., 9.], [15., 7., 13., 5.]];

pub fn pixelate(cut: &RgbaImage, height: u32, colors: usize, fixed: &[[u8; 3]], outline: bool, dither: bool) -> RgbaImage {
    pixelate_all(&[(cut, height)], colors, fixed, outline, dither).remove(0)
}

/// Several pictures, each to its own height, drawn from one shared palette.
pub fn pixelate_all(cuts: &[(&RgbaImage, u32)], colors: usize, fixed: &[[u8; 3]], outline: bool, dither: bool) -> Vec<RgbaImage> {
    let grids: Vec<(u32, u32, Vec<Option<Lab>>)> = cuts
        .iter()
        .map(|(cut, height)| {
            let (cut, height) = (*cut, *height);
            let width = ((cut.width() * height) as f32 / cut.height() as f32).round().max(1.0) as u32;
            let cells = (0..height)
                .flat_map(|y| (0..width).map(move |x| (x, y)))
                .map(|(x, y)| cell(cut, x, y, width, height))
                .collect();
            (width, height, cells)
        })
        .collect();
    let solid: Vec<Lab> = grids.iter().flat_map(|g| g.2.iter().flatten().copied()).collect();
    let palette: Vec<Lab> = if fixed.is_empty() {
        kmeans(&solid, colors).into_iter().map(|c| c.0).collect()
    } else {
        fixed.iter().map(|c| rgb_to_lab(*c)).collect()
    };
    grids.into_iter().map(|(w, h, cells)| paint(w, h, &cells, &palette, outline, dither)).collect()
}

fn paint(width: u32, height: u32, cells: &[Option<Lab>], palette: &[Lab], outline: bool, dither: bool) -> RgbaImage {
    let mut out = RgbaImage::new(width, height);
    for (i, lab) in cells.iter().enumerate() {
        let Some(mut lab) = *lab else { continue };
        let (x, y) = (i as u32 % width, i as u32 / width);
        if dither {
            lab[0] += (BAYER[(y % 4) as usize][(x % 4) as usize] / 15.0 - 0.5) * 0.07;
        }
        let [r, g, b] = lab_to_rgb(palette[closest(lab, palette)]);
        out.put_pixel(x, y, Rgba([r, g, b, 255]));
    }
    if outline { add_outline(&out, palette) } else { out }
}

/// Colour of one output pixel: the box average, pulled to the darkest samples when the box
/// holds line art, because plain averaging washes thin outlines out.
fn cell(cut: &RgbaImage, x: u32, y: u32, w: u32, h: u32) -> Option<Lab> {
    let x0 = x * cut.width() / w;
    let x1 = ((x + 1) * cut.width() / w).max(x0 + 1).min(cut.width());
    let y0 = y * cut.height() / h;
    let y1 = ((y + 1) * cut.height() / h).max(y0 + 1).min(cut.height());
    let mut samples = vec![];
    for sy in y0..y1 {
        for sx in x0..x1 {
            let p = cut.get_pixel(sx, sy);
            if p[3] > 127 {
                samples.push(rgb_to_lab([p[0], p[1], p[2]]));
            }
        }
    }
    let total = ((x1 - x0) * (y1 - y0)) as usize;
    if samples.len() * 2 < total.max(1) {
        return None;
    }
    let mean = |s: &[Lab]| {
        let n = s.len() as f32;
        s.iter().fold([0.0; 3], |m, p| [m[0] + p[0] / n, m[1] + p[1] / n, m[2] + p[2] / n])
    };
    let avg = mean(&samples);
    samples.sort_by(|a, b| a[0].total_cmp(&b[0]));
    let dark = mean(&samples[..samples.len().div_ceil(3)]);
    Some(if avg[0] - dark[0] > 0.16 && dist2(avg, dark) > 0.02 { dark } else { avg })
}

fn add_outline(sprite: &RgbaImage, palette: &[Lab]) -> RgbaImage {
    let darkest = palette.iter().min_by(|a, b| a[0].total_cmp(&b[0])).copied().unwrap_or([0.0; 3]);
    let [r, g, b] = lab_to_rgb([darkest[0].min(0.25), darkest[1], darkest[2]]);
    let (w, h) = sprite.dimensions();
    let solid = |x: i64, y: i64| {
        x >= 0 && y >= 0 && x < w as i64 && y < h as i64 && sprite.get_pixel(x as u32, y as u32)[3] > 0
    };
    RgbaImage::from_fn(w + 2, h + 2, |x, y| {
        let (sx, sy) = (x as i64 - 1, y as i64 - 1);
        if solid(sx, sy) {
            *sprite.get_pixel(sx as u32, sy as u32)
        } else if solid(sx - 1, sy) || solid(sx + 1, sy) || solid(sx, sy - 1) || solid(sx, sy + 1) {
            Rgba([r, g, b, 255])
        } else {
            Rgba([0, 0, 0, 0])
        }
    })
}
