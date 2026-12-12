//! Development only: renders a pose sheet with the default clips. Usage: sheet <in.png> <out-dir>
use studio_core::sprite::{export, motion::Motion, render, Clip, Recipe};

fn main() {
    let a: Vec<String> = std::env::args().collect();
    let clips = [Motion::Idle, Motion::Walk, Motion::Sleep, Motion::Jump, Motion::Poke, Motion::Dance]
        .map(|motion| Clip { name: format!("{motion:?}"), motion, frames: 8, fps: 8, energy: 1.0, drawn: None }).to_vec();
    let recipe = Recipe { lasso: vec![], tolerance: 0.0, height: 96, colors: 32, outline: false, dither: false, poses: true, palette: vec![], clips };
    let r = render(&image::open(&a[1]).unwrap(), &recipe, &|_| anyhow::bail!("none")).unwrap();
    println!("{:?}", export::kit(&r, "test", a[2].as_ref()).unwrap());
}
