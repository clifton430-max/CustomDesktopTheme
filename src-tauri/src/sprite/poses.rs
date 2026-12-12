//! Reads a generated pose sheet: one character drawn six times in a 3x2 grid.

use super::pixelate;
use anyhow::{bail, Context, Result};
use image::{imageops, DynamicImage, RgbaImage};

/// Every pose as a finished sprite, all at one scale and sharing one palette.
pub struct Poses {
    pub stand: RgbaImage,
    pub blink: RgbaImage,
    pub step_a: RgbaImage,
    pub step_b: RgbaImage,
    pub jump: RgbaImage,
    pub sleep: RgbaImage,
}

impl Poses {
    pub fn all(&self) -> [&RgbaImage; 6] {
        [&self.stand, &self.blink, &self.step_a, &self.step_b, &self.jump, &self.sleep]
    }
}

pub fn split(sheet: &DynamicImage) -> Result<Vec<RgbaImage>> {
    grid(sheet, 3, 2).context("This picture isn't a sheet of six separate poses")
}

/// Cuts a sheet of separate drawings into trimmed pictures, row by row. Each drawn shape goes to the cell holding its middle, so a
/// hand or a lock of hair that leans over the line stays with its body.
pub fn grid(sheet: &DynamicImage, columns: usize, rows: usize) -> Result<Vec<RgbaImage>> {
    let img = sheet.to_rgba8();
    let (w, h) = (img.width() as usize, img.height() as usize);
    let mut owner = vec![0u8; w * h]; // 0 unseen or empty, 7 visited, else cell + 1
    let mut shapes: Vec<(usize, Vec<usize>)> = vec![];
    let solid = |i: usize| img.get_pixel((i % w) as u32, (i / w) as u32)[3] > 127;
    for start in 0..w * h {
        if owner[start] != 0 || !solid(start) {
            continue;
        }
        owner[start] = 7;
        let mut shape = vec![start];
        let mut at = 0;
        let (mut sx, mut sy) = (0, 0);
        while at < shape.len() {
            let i = shape[at];
            let (x, y) = (i % w, i / w);
            sx += x;
            sy += y;
            for n in [(x > 0).then(|| i - 1), (x + 1 < w).then(|| i + 1), (y > 0).then(|| i - w), (y + 1 < h).then(|| i + w)].into_iter().flatten() {
                if owner[n] == 0 && solid(n) {
                    owner[n] = 7;
                    shape.push(n);
                }
            }
            at += 1;
        }
        let cell = (sx / shape.len() * columns / w) + (sy / shape.len() * rows / h) * columns;
        shapes.push((cell, shape));
    }
    let largest = shapes.iter().map(|s| s.1.len()).max().unwrap_or(0);
    let mut cells = vec![RgbaImage::new(w as u32, h as u32); columns * rows];
    let mut area = vec![0usize; columns * rows];
    for (cell, shape) in shapes.iter().filter(|s| s.1.len() * 200 > largest) {
        area[*cell] += shape.len();
        for i in shape {
            let (x, y) = ((i % w) as u32, (i / w) as u32);
            cells[*cell].put_pixel(x, y, *img.get_pixel(x, y));
        }
    }
    let biggest = *area.iter().max().unwrap_or(&0);
    if biggest == 0 || biggest * 10 > w * h * 5 || area.iter().any(|a| a * 6 < biggest) {
        bail!("The drawings on this sheet aren't separate");
    }
    Ok(cells.iter().map(trim).collect())
}

fn trim(img: &RgbaImage) -> RgbaImage {
    let (mut x0, mut y0, mut x1, mut y1) = (u32::MAX, u32::MAX, 0, 0);
    for (x, y, _) in img.enumerate_pixels().filter(|p| p.2[3] > 0) {
        (x0, y0, x1, y1) = (x0.min(x), y0.min(y), x1.max(x), y1.max(y));
    }
    imageops::crop_imm(img, x0, y0, x1 + 1 - x0, y1 + 1 - y0).to_image()
}

pub fn build(sheet: &DynamicImage, height: u32, colors: usize, fixed: &[[u8; 3]], outline: bool, dither: bool) -> Result<Poses> {
    let cut = split(sheet)?;
    let tall = cut[0].height() as f32;
    let sizes: Vec<_> = cut.iter().map(|p| (p.height() as f32 / tall * height as f32).round().max(4.0) as u32).collect();
    let pairs: Vec<_> = cut.iter().zip(sizes).collect();
    let mut made = pixelate::pixelate_all(&pairs, colors, fixed, outline, dither).into_iter().enumerate().map(|(i, p)| if i == 5 { p } else { steady(&p) });
    let mut next = || made.next().expect("six poses");
    Ok(Poses { stand: next(), blink: next(), step_a: next(), step_b: next(), jump: next(), sleep: next() })
}

/// Pads a pose so its head is centred. Swinging legs change the outline's middle, and the
/// character would otherwise jitter sideways between frames.
fn steady(img: &RgbaImage) -> RgbaImage {
    let top = img.height() * 2 / 5;
    let (mut sum, mut n) = (0u64, 0u64);
    for (x, y, p) in img.enumerate_pixels() {
        if y < top && p[3] > 0 {
            sum += x as u64;
            n += 1;
        }
    }
    let head = if n == 0 { img.width() / 2 } else { (sum as f64 / n as f64).round() as u32 };
    let half = head.max(img.width() - head);
    let mut out = RgbaImage::new(half * 2, img.height());
    imageops::replace(&mut out, img, (half - head) as i64, 0);
    out
}

#[cfg(test)]
pub mod tests {
    use super::*;
    use image::Rgba;

    pub fn sheet() -> RgbaImage {
        let mut img = RgbaImage::new(600, 400);
        for cell in 0..6u32 {
            let (cx, cy) = (cell % 3 * 200, cell / 3 * 200);
            let (w, h) = if cell == 5 { (120, 60) } else { (60 + cell * 4, 150) };
            for y in 0..h {
                for x in 0..w {
                    img.put_pixel(cx + 40 + x, cy + 180 - y, Rgba([200, 80 + cell as u8 * 20, 120, 255]));
                }
            }
        }
        img.put_pixel(3, 3, Rgba([255, 0, 0, 255])); // a stray speck
        img
    }

    #[test]
    fn poses_share_one_scale() {
        let p = build(&DynamicImage::ImageRgba8(sheet()), 50, 16, &[], false, false).unwrap();
        assert_eq!(p.stand.height(), 50);
        assert_eq!(p.jump.height(), 50);
        assert_eq!(p.sleep.height(), 20);
    }

    #[test]
    fn ordinary_pictures_are_refused() {
        assert!(split(&crate::sprite::tests::figure()).is_err());
        assert!(split(&DynamicImage::new_rgba8(60, 40)).is_err());
    }
}
