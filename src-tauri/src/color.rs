//! OKLab helpers. All perceptual comparisons in the app go through here.

pub type Lab = [f32; 3];

fn to_linear(c: u8) -> f32 {
    let c = c as f32 / 255.0;
    if c <= 0.04045 { c / 12.92 } else { ((c + 0.055) / 1.055).powf(2.4) }
}

fn to_srgb(c: f32) -> u8 {
    let c = c.clamp(0.0, 1.0);
    let v = if c <= 0.0031308 { c * 12.92 } else { 1.055 * c.powf(1.0 / 2.4) - 0.055 };
    (v * 255.0).round() as u8
}

pub fn rgb_to_lab(rgb: [u8; 3]) -> Lab {
    let [r, g, b] = rgb.map(to_linear);
    let l = (0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b).cbrt();
    let m = (0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b).cbrt();
    let s = (0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b).cbrt();
    [
        0.2104542553 * l + 0.7936177850 * m - 0.0040720468 * s,
        1.9779984951 * l - 2.4285922050 * m + 0.4505937099 * s,
        0.0259040371 * l + 0.7827717662 * m - 0.8086757660 * s,
    ]
}

pub fn lab_to_rgb([l, a, b]: Lab) -> [u8; 3] {
    let l_ = (l + 0.3963377774 * a + 0.2158037573 * b).powi(3);
    let m_ = (l - 0.1055613458 * a - 0.0638541728 * b).powi(3);
    let s_ = (l - 0.0894841775 * a - 1.2914855480 * b).powi(3);
    [
        to_srgb(4.0767416621 * l_ - 3.3077115913 * m_ + 0.2309699292 * s_),
        to_srgb(-1.2684380046 * l_ + 2.6097574011 * m_ - 0.3413193965 * s_),
        to_srgb(-0.0041960863 * l_ - 0.7034186147 * m_ + 1.7076147010 * s_),
    ]
}

pub fn dist2(a: Lab, b: Lab) -> f32 {
    (0..3).map(|i| (a[i] - b[i]).powi(2)).sum()
}

pub fn chroma(c: Lab) -> f32 {
    c[1].hypot(c[2])
}

pub fn hex([r, g, b]: [u8; 3]) -> String {
    format!("#{r:02x}{g:02x}{b:02x}")
}

pub fn from_hex(h: &str) -> Option<[u8; 3]> {
    let d = h.strip_prefix('#').filter(|d| d.len() == 6 && d.is_ascii())?;
    let part = |i| u8::from_str_radix(&d[i..i + 2], 16).ok();
    Some([part(0)?, part(2)?, part(4)?])
}

/// K-means with farthest-first seeding: deterministic, so the same picture always
/// yields the same palette, and small vivid areas still earn a cluster.
/// Returns (centre, member count), largest first.
pub fn kmeans(points: &[Lab], k: usize) -> Vec<(Lab, usize)> {
    if points.is_empty() {
        return vec![];
    }
    let n = points.len() as f32;
    let mean = points.iter().fold([0.0; 3], |m, p| [m[0] + p[0] / n, m[1] + p[1] / n, m[2] + p[2] / n]);
    let first = *points.iter().min_by(|a, b| dist2(**a, mean).total_cmp(&dist2(**b, mean))).unwrap();
    let mut centres = vec![first];
    let mut nearest: Vec<f32> = points.iter().map(|p| dist2(*p, first)).collect();
    while centres.len() < k {
        let (i, d) = nearest.iter().enumerate().max_by(|a, b| a.1.total_cmp(b.1)).unwrap();
        if *d < 1e-5 {
            break;
        }
        let next = points[i];
        centres.push(next);
        for (d, p) in nearest.iter_mut().zip(points) {
            *d = d.min(dist2(*p, next));
        }
    }
    let mut counts = vec![0usize; centres.len()];
    for _ in 0..12 {
        let mut sums = vec![[0.0f32; 3]; centres.len()];
        counts.fill(0);
        for p in points {
            let i = closest(*p, &centres);
            counts[i] += 1;
            for c in 0..3 {
                sums[i][c] += p[c];
            }
        }
        for (i, c) in centres.iter_mut().enumerate() {
            if counts[i] > 0 {
                *c = sums[i].map(|v| v / counts[i] as f32);
            }
        }
    }
    let mut out: Vec<_> = centres.into_iter().zip(counts).filter(|(_, n)| *n > 0).collect();
    out.sort_by(|a, b| b.1.cmp(&a.1));
    out
}

pub fn closest(p: Lab, centres: &[Lab]) -> usize {
    (0..centres.len())
        .min_by(|a, b| dist2(p, centres[*a]).total_cmp(&dist2(p, centres[*b])))
        .unwrap_or(0)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn lab_round_trips() {
        for rgb in [[0, 0, 0], [255, 255, 255], [236, 128, 160], [12, 200, 90]] {
            assert_eq!(lab_to_rgb(rgb_to_lab(rgb)), rgb);
        }
    }
}
