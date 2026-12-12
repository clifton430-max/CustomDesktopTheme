//! Measures a picture locally: palette, light and colour temperature.
//! Only reports what can be measured; describing the subject is the AI provider's job.

use crate::color::{chroma, dist2, hex, kmeans, lab_to_rgb, rgb_to_lab, Lab};
use image::DynamicImage;
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct Swatch {
    pub hex: String,
    /// Fraction of the picture this colour covers, 0..1.
    pub share: f32,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Analysis {
    pub swatches: Vec<Swatch>,
    /// Mean OKLab lightness, 0..1.
    pub lightness: f32,
    /// Spread between the 5th and 95th lightness percentile.
    pub contrast: f32,
    /// Mean OKLab chroma.
    pub chroma: f32,
    /// Positive is warm, negative is cool.
    pub warmth: f32,
}

pub fn analyze(img: &DynamicImage) -> Analysis {
    let small = img.thumbnail(140, 140).to_rgba8();
    let points: Vec<Lab> =
        small.pixels().filter(|p| p[3] > 127).map(|p| rgb_to_lab([p[0], p[1], p[2]])).collect();
    if points.is_empty() {
        return Analysis { swatches: vec![], lightness: 0.5, contrast: 0.0, chroma: 0.0, warmth: 0.0 };
    }
    let n = points.len() as f32;

    let mut merged: Vec<(Lab, usize)> = vec![];
    for (c, count) in kmeans(&points, 10) {
        match merged.iter_mut().find(|(m, _)| dist2(*m, c) < 0.06 * 0.06) {
            Some((_, total)) => *total += count,
            None => merged.push((c, count)),
        }
    }
    merged.sort_by(|a, b| b.1.cmp(&a.1));
    merged.truncate(8);

    let mut lights: Vec<f32> = points.iter().map(|p| p[0]).collect();
    lights.sort_by(f32::total_cmp);
    let at = |q: f32| lights[((lights.len() - 1) as f32 * q) as usize];

    Analysis {
        swatches: merged
            .into_iter()
            .map(|(c, count)| Swatch { hex: hex(lab_to_rgb(c)), share: count as f32 / n })
            .collect(),
        lightness: lights.iter().sum::<f32>() / n,
        contrast: at(0.95) - at(0.05),
        chroma: points.iter().map(|p| chroma(*p)).sum::<f32>() / n,
        warmth: points.iter().map(|p| p[1] * 0.5 + p[2]).sum::<f32>() / n,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use image::{Rgba, RgbaImage};

    #[test]
    fn finds_dominant_and_small_vivid_colours() {
        let mut img = RgbaImage::from_pixel(200, 100, Rgba([20, 10, 30, 255]));
        for y in 0..20 {
            for x in 0..20 {
                img.put_pixel(x, y, Rgba([255, 60, 160, 255]));
            }
        }
        let a = analyze(&DynamicImage::ImageRgba8(img));
        assert_eq!(a.swatches[0].hex, "#140a1e");
        assert!(a.swatches.iter().any(|s| s.hex == "#ff3ca0"), "{:?}", a.swatches);
        assert!(a.lightness < 0.3);
    }

    #[test]
    fn fully_transparent_picture_is_handled() {
        assert!(analyze(&DynamicImage::new_rgba8(10, 10)).swatches.is_empty());
    }
}
