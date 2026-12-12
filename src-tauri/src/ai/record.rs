//! Writes down what was really sent and received, so a result can be explained, saved and made again.

use super::Session;
use anyhow::Result;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::path::{Path, PathBuf};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Call {
    /// What it was for, such as "wallpaper".
    pub step: String,
    /// A schema means a question; none means a picture.
    pub schema: Option<Value>,
    pub prompt: String,
    /// Library ids of attached pictures, with the file used (a video sends its still).
    pub pictures: Vec<(String, String)>,
    pub answer: Option<Value>,
    /// The prompt as the image model reworded it, when it says so.
    pub revised: Option<String>,
}

pub struct Recorder<'a> {
    pub inner: &'a mut dyn Session,
    pub step: &'a dyn Fn() -> String,
    pub keep: &'a dyn Fn(Call),
}

fn name(p: &Path) -> (String, String) {
    let part = |p: Option<&std::ffi::OsStr>| p.and_then(|n| n.to_str()).unwrap_or("").to_string();
    (part(p.parent().and_then(|d| d.file_name())), part(p.file_name()))
}

impl Session for Recorder<'_> {
    fn ask(&mut self, prompt: &str, images: &[PathBuf], schema: Value) -> Result<Value> {
        let answer = self.inner.ask(prompt, images, schema.clone())?;
        (self.keep)(Call {
            step: (self.step)(), schema: Some(schema), prompt: prompt.into(),
            pictures: images.iter().map(|p| name(p)).collect(), answer: Some(answer.clone()), revised: None,
        });
        Ok(answer)
    }

    fn draw(&mut self, prompt: &str, images: &[PathBuf]) -> Result<PathBuf> {
        let file = self.inner.draw(prompt, images)?;
        (self.keep)(Call {
            step: (self.step)(), schema: None, prompt: prompt.into(),
            pictures: images.iter().map(|p| name(p)).collect(), answer: None, revised: self.inner.revised(),
        });
        Ok(file)
    }

    fn about(&self) -> Value {
        self.inner.about()
    }
}
