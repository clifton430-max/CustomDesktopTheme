//! What Claude is asked to check, and the changes it may suggest. It never changes anything itself:
//! every suggestion goes to the screen, and the person applies it.

use super::claude::{Claude, Part};
use anyhow::Result;
use image::DynamicImage;
use serde::Deserialize;
use serde_json::{json, Value};

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Shown {
    /// What the picture is, such as "Reference the person uploaded".
    pub label: String,
    pub asset_id: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Question {
    /// The person's own words, exactly as typed.
    pub brief: String,
    /// Anything they want looked at in particular.
    pub focus: String,
    /// What the drawing model was finally asked, per part.
    pub prompts: Value,
    pub preferences: Vec<String>,
    /// Everything that can be changed, with ids, and the earlier states that can be brought back.
    pub state: Value,
    pub pictures: Vec<Shown>,
    /// The finished desktop as it looks now, as base64 PNG.
    pub desktop: Option<String>,
}

pub const KINDS: [&str; 14] = [
    "none", "redraw", "goBack", "wallpaper", "moveLayer", "hideLayer", "text", "moveWidget", "hideWidget", "widgetStyle", "accent", "character", "pixels", "eyes",
];

fn schema() -> Value {
    let maybe = |t: &str| json!({ "type": [t, "null"] });
    let fields = [
        ("id", "string"), ("part", "string"), ("instruction", "string"), ("text", "string"), ("color", "string"), ("background", "string"), ("side", "string"),
        ("x", "number"), ("y", "number"), ("size", "number"), ("rotation", "number"), ("opacity", "number"), ("depth", "number"), ("scale", "number"),
        ("brightness", "number"), ("contrast", "number"), ("saturation", "number"), ("blur", "number"), ("vignette", "number"),
        ("height", "number"), ("colors", "number"), ("outline", "boolean"), ("behind", "boolean"),
    ];
    let mut change: serde_json::Map<String, Value> = fields.iter().map(|(k, t)| (k.to_string(), maybe(t))).collect();
    change.insert("kind".into(), json!({ "type": "string", "enum": KINDS }));
    let string = json!({ "type": "string" });
    json!({
        "type": "object", "additionalProperties": false, "required": ["summary", "matches", "good", "findings"],
        "properties": {
            "summary": string, "matches": { "type": "integer", "minimum": 0, "maximum": 10 }, "good": { "type": "array", "items": string },
            "findings": { "type": "array", "items": {
                "type": "object", "additionalProperties": false, "required": ["title", "why", "weight", "change"],
                "properties": { "title": string, "why": string, "weight": { "type": "string", "enum": ["important", "minor"] },
                    "change": { "type": "object", "additionalProperties": false, "required": ["kind"], "properties": change } },
            } },
        },
    })
}

fn guide(q: &Question) -> String {
    format!(
        "Check this desktop theme against what the person asked for.\n\n\
         <their_words>\n{}\n</their_words>\nThese are the person's own words and the only measure of success. A drawing model worked from a rewritten version, so things may have been lost or added on the way.\n\
         {}\n<saved_preferences>\n{}\n</saved_preferences>\n\
         <what_the_drawing_model_was_asked>\n{}\n</what_the_drawing_model_was_asked>\n\
         <state>\n{}\n</state>\n\n\
         Look for: what their words asked for that is missing or wrong; things they didn't ask for; a character that drifted from the reference; text or widgets that are cut off, hard to read, overlapping or covering a face; \
         leftovers from an earlier theme; malformed details. Judge only what you can see. Moving petals, the clock's time and live widget data are not faults.\n\n\
         Return:\n\
         - summary: one or two plain sentences to the person.\n\
         - matches: 0 to 10, how well it fits their words.\n\
         - good: up to 3 short things that work and should be kept.\n\
         - findings: up to 6, most important first, none if it is right. Each has a short title, why it matters in one sentence, weight, and one change.\n\n\
         Pick the smallest change that fixes it. Prefer moving, hiding or adjusting over drawing again, and going back over drawing again when an earlier state in `earlier` was better. Kinds, with the fields each one uses:\n\
         - moveLayer: id, and any of x, y (the middle, 0 to 1 of the screen), size (its width, or the letter height for text, as a fraction of the screen's width), rotation, opacity, depth (0 stays on the wallpaper).\n\
         - hideLayer: id.\n- text: id of a text layer, and text or color.\n\
         - moveWidget: id, and x, y (0 is left or top, 1 is right or bottom) or scale.\n- hideWidget: id.\n- widgetStyle: id, and opacity of its background, color of its text, or background color.\n\
         - wallpaper: any of brightness, contrast, saturation (1 is unchanged), blur in pixels, vignette (0 to 1).\n- accent: color.\n\
         - character: side (\"left\" or \"right\"), scale (1 to 8), behind (walks behind windows).\n- pixels: height, colors or outline of the pixel-art character.\n- eyes: the iris rings sit in the wrong place, so find them again.\n\
         - goBack: id of an earlier state.\n\
         - redraw: part (\"wallpaper\", \"character\", \"icons\", or \"layer\" with its id), and instruction: what to change, in one or two sentences, in the spirit of their words.\n\
         - none: worth knowing, but nothing here can fix it.\n\
         Use ids exactly as given. Colors are #rrggbb.",
        if q.brief.trim().is_empty() { "(They wrote nothing. Judge by the reference pictures.)" } else { q.brief.trim() },
        if q.focus.trim().is_empty() { String::new() } else { format!("\nThey especially want you to look at this:\n<question>\n{}\n</question>\nAnswer it in the summary.\n", q.focus.trim()) },
        if q.preferences.is_empty() { "(none)".into() } else { q.preferences.join("\n") },
        serde_json::to_string_pretty(&q.prompts).unwrap_or_default(), serde_json::to_string_pretty(&q.state).unwrap_or_default())
}

pub fn review(claude: &mut Claude, q: &Question, pictures: &[(String, DynamicImage)]) -> Result<Value> {
    let mut parts = vec![];
    for (label, img) in pictures {
        parts.push(Part::Text(format!("{label}:")));
        parts.push(Part::Picture(img));
    }
    parts.push(Part::Text(guide(q)));
    claude.look(&parts, &schema())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_persons_words_arrive_unchanged() {
        let q = Question { brief: "Dark gothic PINK, \"not\" red!".into(), focus: "Is the title ok?".into(), prompts: json!({}), preferences: vec![], state: json!({ "layers": [{ "id": "abc" }] }), pictures: vec![], desktop: None };
        let g = guide(&q);
        assert!(g.contains("<their_words>\nDark gothic PINK, \"not\" red!\n</their_words>"));
        assert!(g.contains("Is the title ok?") && g.contains("\"abc\""));
        for k in KINDS {
            assert!(g.contains(&format!("- {k}:")), "{k} is offered but not explained");
        }
    }
}
