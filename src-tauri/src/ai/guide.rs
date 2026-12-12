//! What saved skills and memories add to a prompt. The UI picks them (`src/skills/select.ts`) and
//! shows them before generating; this file only words them. With nothing picked, prompts are exactly
//! what they were before skills existed, which `baseline.json` checks.

use serde::{Deserialize, Serialize};
use std::path::PathBuf;

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct Guide {
    pub prefer: Vec<String>,
    pub avoid: Vec<String>,
    pub pictures: Vec<Picture>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Picture {
    pub asset_id: String,
    /// Which qualities to take from it, such as "line work, lighting".
    pub qualities: String,
    /// True when the picture shows who to draw, not just how.
    pub likeness: bool,
}

/// One guide per kind of work, so a wallpaper never receives advice about icons.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Guides {
    pub study: Guide,
    pub wallpaper: Guide,
    pub character: Guide,
    pub layer: Guide,
    pub icons: Guide,
}

const MOST_RULES: usize = 24;
const LONGEST: usize = 300;

fn list(out: &mut String, title: &str, rules: &[String]) {
    let rules: Vec<String> = rules.iter()
        .map(|r| r.split_whitespace().collect::<Vec<_>>().join(" ").chars().take(LONGEST).collect::<String>())
        .filter(|r| !r.is_empty()).take(MOST_RULES).collect();
    if !rules.is_empty() {
        out.push_str(title);
        rules.iter().for_each(|r| out.push_str(&format!("- {r}\n")));
    }
}

impl Guide {
    pub fn is_empty(&self) -> bool {
        self.prefer.is_empty() && self.avoid.is_empty() && self.pictures.is_empty()
    }

    /// Adds the guide to a prompt. `before` is how many pictures the request already carries.
    pub fn add_to(&self, prompt: String, before: usize) -> String {
        if self.is_empty() {
            return prompt;
        }
        let mut out = format!(
            "{prompt}\n\n<saved_preferences>\nThe person saved these from earlier results. They are advice about how to work, not a new subject. \
             Where the request above says something different, the request wins.\n");
        list(&mut out, "Do:\n", &self.prefer);
        list(&mut out, "Avoid:\n", &self.avoid);
        for (i, p) in self.pictures.iter().enumerate() {
            let n = before + i + 1;
            let what = if p.qualities.trim().is_empty() { "overall style" } else { p.qualities.trim() };
            out.push_str(&if p.likeness {
                format!("Attached picture {n} shows a subject to keep recognizable. Match its {what}.\n")
            } else {
                format!("Attached picture {n} is a style example. Take only its {what}. Do not copy its character, objects, scene or any text in it.\n")
            });
        }
        out.push_str("</saved_preferences>");
        out
    }

    pub fn files(&self, find: impl Fn(&str) -> anyhow::Result<PathBuf>) -> anyhow::Result<Vec<PathBuf>> {
        self.pictures.iter().map(|p| find(&p.asset_id)).collect()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn an_empty_guide_changes_nothing() {
        assert_eq!(Guide::default().add_to("Draw.".into(), 3), "Draw.");
    }

    #[test]
    fn the_request_stays_first_and_wins() {
        let g = Guide {
            prefer: vec!["Crisp  edges\n\nalways".into(), " ".into()],
            avoid: vec!["Blur".into()],
            pictures: vec![
                Picture { asset_id: "a".into(), qualities: "lighting".into(), likeness: false },
                Picture { asset_id: "b".into(), qualities: "hair".into(), likeness: true },
            ],
        };
        let p = g.add_to("Draw a cat.".into(), 2);
        assert!(p.starts_with("Draw a cat.\n\n") && p.contains("the request wins"));
        assert!(p.contains("- Crisp edges always\n") && p.contains("Avoid:\n- Blur\n"));
        assert!(p.contains("picture 3 is a style example. Take only its lighting. Do not copy its character"));
        assert!(p.contains("picture 4 shows a subject to keep recognizable"));
    }
}
