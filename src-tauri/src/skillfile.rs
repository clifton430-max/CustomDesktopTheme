//! Skills as files: a `.cdskill` zip that other copies of the studio can open, and folders in the
//! layout Claude Code reads. Saved keys or tokens are removed on the way out.

use crate::{
    archive::{self, Picture},
    media,
    store::{Shelf, Store},
};
use anyhow::{bail, Context, Result};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{
    collections::BTreeSet,
    fs::{self, File},
    io::Write,
    path::{Path, PathBuf},
};
use zip::{write::SimpleFileOptions, ZipArchive, ZipWriter};

const FORMAT: u32 = 1;
const MOST: usize = 200;

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Document {
    name: String,
    text: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Reference {
    asset_id: String,
    name: String,
}

#[derive(Serialize, Deserialize)]
struct Bundle {
    format: u32,
    skills: Vec<Value>,
    #[serde(default)]
    assets: Vec<Picture>,
}

/// Replaces anything that looks like a key. Skills never hold any on purpose, but a person can paste one.
pub fn without_secrets(text: &str) -> String {
    let secret = |w: &str| {
        let w = w.trim_matches(|c: char| !c.is_alphanumeric() && c != '-' && c != '_');
        let prefixed = ["sk-", "sk_", "ghp_", "gho_", "ghs_", "github_pat_", "xox", "AKIA", "AIza", "eyJ"].iter().any(|p| w.starts_with(p));
        prefixed && w.len() >= 20
    };
    text.split_inclusive(|c: char| c.is_whitespace() || "\"'`,;=()<>".contains(c))
        .map(|piece| {
            let word = piece.trim_end_matches(|c: char| c.is_whitespace() || "\"'`,;=()<>".contains(c));
            if secret(word) { piece.replacen(word, "[removed]", 1) } else { piece.into() }
        })
        .collect()
}

pub fn clean(v: Value) -> Value {
    match v {
        Value::String(s) => Value::String(without_secrets(&s)),
        Value::Array(a) => a.into_iter().map(clean).collect(),
        Value::Object(o) => o.into_iter().map(|(k, v)| (k, clean(v))).collect(),
        v => v,
    }
}

/// A file name that can't leave the folder it is meant for.
fn plain(name: &str) -> String {
    let s: String = name.chars().map(|c| if c.is_alphanumeric() || "-_ .".contains(c) { c } else { '-' }).take(80).collect();
    let s = s.trim_matches(|c: char| c == '.' || c == ' ' || c == '-').to_string();
    if s.is_empty() { "file".into() } else { s }
}

pub fn export(store: &Store, ids: &[String], documents: &[Document], path: &Path) -> Result<()> {
    let skills: Vec<_> = store.list(Shelf::Skills)?.into_iter().filter(|s| ids.contains(&s.id)).collect();
    if skills.is_empty() {
        bail!("Choose a skill to save");
    }
    let mut used = BTreeSet::new();
    skills.iter().for_each(|s| archive::strings(&s.doc, &mut used));
    let assets: Vec<_> = store.assets()?.into_iter().filter(|a| used.contains(&a.id)).collect();
    let bundle = Bundle {
        format: FORMAT,
        skills: skills.iter().map(|s| clean(json!({ "name": s.name, "doc": s.doc }))).collect(),
        assets: archive::pictures(&assets),
    };
    let partial = path.with_extension("partial");
    let result = (|| {
        let mut zip = ZipWriter::new(File::create(&partial).context("Can't write there. Choose another folder")?);
        zip.start_file("skills.json", SimpleFileOptions::default())?;
        zip.write_all(&serde_json::to_vec_pretty(&bundle)?)?;
        for d in documents {
            zip.start_file(format!("readable/{}", plain(&d.name)), SimpleFileOptions::default())?;
            zip.write_all(without_secrets(&d.text).as_bytes())?;
        }
        archive::write_assets(&mut zip, &assets, &bundle.assets)?;
        zip.finish()?.sync_all()?;
        fs::rename(&partial, path)?;
        Ok(())
    })();
    if result.is_err() {
        fs::remove_file(&partial).ok();
    }
    result
}

pub fn write_text(path: &Path, text: &str) -> Result<()> {
    if !path.extension().is_some_and(|e| e.eq_ignore_ascii_case("md") || e.eq_ignore_ascii_case("json")) {
        bail!("Save it as a .md or .json file");
    }
    fs::write(path, without_secrets(text)).context("Can't write there. Choose another folder")
}

/// `<folder>/<slug>/SKILL.md` with pictures beside it, which is where Claude Code looks.
pub fn export_claude(store: &Store, folder: &Path, slug: &str, text: &str, references: &[Reference]) -> Result<PathBuf> {
    let ok = !slug.is_empty() && slug.len() <= 64 && slug.chars().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-');
    if !ok {
        bail!("This skill's name can't be used as a folder name");
    }
    let dir = folder.join(slug);
    if dir.exists() {
        bail!("There is already a folder called {slug} there. Choose another place, or rename the skill");
    }
    fs::create_dir_all(&dir).context("Can't write there. Choose another folder")?;
    fs::write(dir.join("SKILL.md"), without_secrets(text))?;
    for r in references {
        let asset = store.asset(&r.asset_id)?;
        fs::create_dir_all(dir.join("references"))?;
        // Claude Code can look at pictures but not at video, so a video sends its still.
        let source = crate::ai::theme::viewable(&asset);
        let bytes = fs::read(&source)?;
        fs::write(dir.join("references").join(plain(&r.name)), media::without_metadata(&bytes))?;
    }
    Ok(dir)
}

/// What a skill file holds. Nothing is added to the list of skills yet: the UI checks each one first.
pub fn open(store: &Store, library: &Path, path: &Path) -> Result<Value> {
    let ext = path.extension().and_then(|e| e.to_str()).unwrap_or("").to_lowercase();
    let name = path.file_stem().and_then(|s| s.to_str()).unwrap_or("Skill");
    if fs::metadata(path)?.len() > 4 << 20 && matches!(ext.as_str(), "md" | "json") {
        bail!("This file is too large to be a skill");
    }
    match ext.as_str() {
        "md" => return Ok(json!({ "markdown": fs::read_to_string(path).context("This isn't a text file")?, "name": name })),
        "json" => {
            let v: Value = serde_json::from_slice(&fs::read(path)?).context("This isn't a skill file")?;
            let skills = match v {
                Value::Object(ref o) if o.contains_key("skills") => v["skills"].clone(),
                Value::Object(ref o) if o.contains_key("doc") => json!([v]),
                _ => bail!("This isn't a skill file"),
            };
            return Ok(json!({ "skills": skills, "assets": [] }));
        }
        "cdskill" | "zip" => {}
        _ => bail!("Choose a .cdskill, .json or .md file"),
    }
    let mut zip = ZipArchive::new(File::open(path)?).context("This isn't a skill file")?;
    let mut text = vec![];
    archive::entry(&mut zip, "skills.json", 16 << 20, &mut text).context("This isn't a skill file")?;
    let raw: Value = serde_json::from_slice(&text).context("This skill file is damaged")?;
    if raw["format"].as_u64().is_some_and(|f| f > FORMAT as u64) {
        bail!("This skill was made with a newer version. Update the studio to open it");
    }
    let b: Bundle = serde_json::from_value(raw).context("This skill file is damaged")?;
    if b.skills.len() > MOST || b.assets.len() > MOST {
        bail!("This skill file is damaged");
    }
    archive::adding(store, |added| {
        let ids = archive::read_assets(store, &mut zip, library, &b.assets, added)?;
        Ok(json!({ "skills": b.skills.into_iter().map(|s| archive::renamed(s, &ids)).collect::<Vec<_>>(), "assets": added }))
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::sprite::tests::figure;

    #[test]
    fn keys_never_leave_with_a_skill() {
        let t = without_secrets("Use sk-abcdefghijklmnopqrstuvwx, then token=\"ghp_0123456789abcdefghijABCD\" and sk-etch lines.");
        assert_eq!(t, "Use [removed], then token=\"[removed]\" and sk-etch lines.");
        assert_eq!(clean(json!({ "a": ["AKIAABCDEFGHIJKLMNOP1234"] })), json!({ "a": ["[removed]"] }));
    }

    #[test]
    fn a_skill_travels_with_its_pictures_and_becomes_a_claude_code_folder() {
        let home = || { let d = tempfile::tempdir().unwrap(); fs::create_dir(d.path().join("assets")).unwrap(); let s = Store::open(&d.path().join("s.db")).unwrap(); (d, s) };
        let (a, from) = home();
        let src = a.path().join("girl.png");
        figure().save(&src).unwrap();
        let pic = media::import(&a.path().join("assets"), &src, None).unwrap();
        from.save_asset(&pic).unwrap();
        let s = from.save(Shelf::Skills, "one", "Crisp", &json!({ "references": [{ "assetId": pic.id }], "note": "sk-abcdefghijklmnopqrstuvwx" })).unwrap();
        let file = a.path().join("x.cdskill");
        export(&from, &[s.id], &[Document { name: "../../Crisp.md".into(), text: "# Crisp".into() }], &file).unwrap();

        let (b, to) = home();
        let got = open(&to, &b.path().join("assets"), &file).unwrap();
        let new = got["assets"][0]["id"].as_str().unwrap();
        assert_ne!(new, pic.id);
        assert_eq!(got["skills"][0]["doc"]["references"][0]["assetId"], new);
        assert_eq!(got["skills"][0]["doc"]["note"], "[removed]");
        assert!(to.list(Shelf::Skills).unwrap().is_empty(), "opening must not add skills by itself");

        let refs = [Reference { asset_id: pic.id.clone(), name: "../look.png".into() }];
        let dir = export_claude(&from, a.path(), "crisp", "---\nname: crisp\n---", &refs).unwrap();
        assert!(dir.join("SKILL.md").is_file() && dir.join("references/look.png").is_file());
        assert!(export_claude(&from, a.path(), "crisp", "", &[]).is_err(), "never overwrite");
        assert!(export_claude(&from, a.path(), "../up", "", &[]).is_err());
    }

    #[test]
    fn other_files_are_refused() {
        let d = tempfile::tempdir().unwrap();
        let store = Store::open(&d.path().join("s.db")).unwrap();
        for (n, t) in [("a.json", "[1]"), ("b.cdskill", "nope"), ("c.exe", "x")] {
            fs::write(d.path().join(n), t).unwrap();
            assert!(open(&store, d.path(), &d.path().join(n)).is_err(), "{n}");
        }
        assert!(write_text(&d.path().join("x.sh"), "x").is_err());
    }
}
