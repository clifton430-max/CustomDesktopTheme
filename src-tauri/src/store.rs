//! SQLite storage. Themes and characters are kept as versioned JSON documents, the same
//! shape that goes into `theme.json`, so the format can grow without table migrations.

use crate::media::Asset;
use anyhow::{Context, Result};
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::{
    path::Path,
    sync::{Mutex, MutexGuard},
    time::{SystemTime, UNIX_EPOCH},
};

pub fn now() -> i64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis() as i64).unwrap_or(0)
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Shelf {
    Themes,
    Characters,
    Skills,
    Collections,
    Memories,
    /// Records of generations. Kept only for a while unless the person saves one.
    Snapshots,
    Feedback,
    /// How a theme was before something changed it, to go back to.
    Points,
}

impl Shelf {
    fn table(self) -> &'static str {
        match self {
            Shelf::Themes => "themes",
            Shelf::Characters => "characters",
            Shelf::Skills => "skills",
            Shelf::Collections => "collections",
            Shelf::Memories => "memories",
            Shelf::Snapshots => "snapshots",
            Shelf::Feedback => "feedback",
            Shelf::Points => "points",
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Record {
    pub id: String,
    pub name: String,
    pub created: i64,
    pub updated: i64,
    pub doc: Value,
}

pub struct Store(Mutex<Connection>);

impl Store {
    pub fn open(path: &Path) -> Result<Self> {
        let db = Connection::open(path).context("Can't open the studio library")?;
        db.execute_batch(
            "PRAGMA journal_mode = WAL;
             CREATE TABLE IF NOT EXISTS themes (id TEXT PRIMARY KEY, name TEXT NOT NULL,
                created INTEGER NOT NULL, updated INTEGER NOT NULL, doc TEXT NOT NULL);
             CREATE TABLE IF NOT EXISTS characters (id TEXT PRIMARY KEY, name TEXT NOT NULL,
                created INTEGER NOT NULL, updated INTEGER NOT NULL, doc TEXT NOT NULL);
             CREATE TABLE IF NOT EXISTS assets (id TEXT PRIMARY KEY, created INTEGER NOT NULL, doc TEXT NOT NULL);
             CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
             CREATE TABLE IF NOT EXISTS skill_versions (skill TEXT NOT NULL, version INTEGER NOT NULL, name TEXT NOT NULL,
                note TEXT NOT NULL, created INTEGER NOT NULL, doc TEXT NOT NULL, PRIMARY KEY (skill, version));
             CREATE TABLE IF NOT EXISTS skill_usage (skill TEXT PRIMARY KEY, uses INTEGER NOT NULL, last INTEGER NOT NULL);
             PRAGMA user_version = 2;",
        )?;
        for shelf in [Shelf::Skills, Shelf::Collections, Shelf::Memories, Shelf::Snapshots, Shelf::Feedback, Shelf::Points] {
            db.execute_batch(&format!(
                "CREATE TABLE IF NOT EXISTS {} (id TEXT PRIMARY KEY, name TEXT NOT NULL,
                    created INTEGER NOT NULL, updated INTEGER NOT NULL, doc TEXT NOT NULL);", shelf.table()))?;
        }
        Ok(Self(Mutex::new(db)))
    }

    fn db(&self) -> MutexGuard<'_, Connection> {
        self.0.lock().unwrap_or_else(|e| e.into_inner())
    }

    pub fn list(&self, shelf: Shelf) -> Result<Vec<Record>> {
        let db = self.db();
        let mut q = db.prepare(&format!(
            "SELECT id, name, created, updated, doc FROM {} ORDER BY updated DESC",
            shelf.table()
        ))?;
        let rows = q.query_map([], |r| {
            Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get::<_, String>(4)?))
        })?;
        rows.map(|row| {
            let (id, name, created, updated, doc) = row?;
            Ok(Record { id, name, created, updated, doc: serde_json::from_str(&doc)? })
        })
        .collect()
    }

    /// Inserts or updates. The creation time of an existing record is kept.
    pub fn save(&self, shelf: Shelf, id: &str, name: &str, doc: &Value) -> Result<Record> {
        let t = now();
        let created = self.db().query_row(
            &format!(
                "INSERT INTO {} (id, name, created, updated, doc) VALUES (?1, ?2, ?3, ?3, ?4)
                 ON CONFLICT(id) DO UPDATE SET name = ?2, updated = ?3, doc = ?4 RETURNING created",
                shelf.table()
            ),
            params![id, name, t, doc.to_string()],
            |r| r.get(0),
        )?;
        Ok(Record { id: id.into(), name: name.into(), created, updated: t, doc: doc.clone() })
    }

    pub fn delete(&self, shelf: Shelf, id: &str) -> Result<()> {
        self.db().execute(&format!("DELETE FROM {} WHERE id = ?1", shelf.table()), [id])?;
        Ok(())
    }

    /// Keeps a copy of a skill as it is now. Versions count up from 1 and are never changed.
    pub fn keep_version(&self, skill: &str, name: &str, note: &str, doc: &Value) -> Result<i64> {
        Ok(self.db().query_row(
            "INSERT INTO skill_versions (skill, version, name, note, created, doc)
             VALUES (?1, (SELECT COALESCE(MAX(version), 0) + 1 FROM skill_versions WHERE skill = ?1), ?2, ?3, ?4, ?5) RETURNING version",
            params![skill, name, note, now(), doc.to_string()],
            |r| r.get(0),
        )?)
    }

    pub fn versions(&self, skill: &str) -> Result<Vec<Value>> {
        let db = self.db();
        let mut q = db.prepare("SELECT version, name, note, created, doc FROM skill_versions WHERE skill = ?1 ORDER BY version DESC")?;
        let rows = q.query_map([skill], |r| Ok((r.get::<_, i64>(0)?, r.get::<_, String>(1)?, r.get::<_, String>(2)?, r.get::<_, i64>(3)?, r.get::<_, String>(4)?)))?;
        rows.map(|r| {
            let (version, name, note, created, doc) = r?;
            Ok(serde_json::json!({ "version": version, "name": name, "note": note, "created": created, "doc": serde_json::from_str::<Value>(&doc)? }))
        })
        .collect()
    }

    pub fn forget_versions(&self, skill: &str) -> Result<()> {
        let db = self.db();
        db.execute("DELETE FROM skill_versions WHERE skill = ?1", [skill])?;
        db.execute("DELETE FROM skill_usage WHERE skill = ?1", [skill])?;
        Ok(())
    }

    /// Counted apart from the skill, so using one doesn't look like changing it.
    pub fn count_use(&self, skill: &str) -> Result<()> {
        self.db().execute(
            "INSERT INTO skill_usage (skill, uses, last) VALUES (?1, 1, ?2) ON CONFLICT(skill) DO UPDATE SET uses = uses + 1, last = ?2",
            params![skill, now()],
        )?;
        Ok(())
    }

    pub fn usage(&self) -> Result<Value> {
        let db = self.db();
        let mut q = db.prepare("SELECT skill, uses, last FROM skill_usage")?;
        let rows = q.query_map([], |r| Ok((r.get::<_, String>(0)?, serde_json::json!({ "uses": r.get::<_, i64>(1)?, "last": r.get::<_, i64>(2)? }))))?;
        Ok(Value::Object(rows.collect::<rusqlite::Result<_>>()?))
    }

    /// Keeps the newest restore points of one theme.
    pub fn prune_points(&self, theme: &str, most: usize) -> Result<()> {
        self.db().execute(
            "DELETE FROM points WHERE json_extract(doc, '$.themeId') = ?1 AND id NOT IN
                (SELECT id FROM points WHERE json_extract(doc, '$.themeId') = ?1 ORDER BY created DESC, rowid DESC LIMIT ?2)",
            params![theme, most as i64],
        )?;
        Ok(())
    }

    /// Drops the oldest records nobody chose to save.
    pub fn prune_snapshots(&self, most: usize) -> Result<()> {
        self.db().execute(
            "DELETE FROM snapshots WHERE COALESCE(json_extract(doc, '$.saved'), 0) = 0 AND id NOT IN
                (SELECT id FROM snapshots WHERE COALESCE(json_extract(doc, '$.saved'), 0) = 0 ORDER BY created DESC LIMIT ?1)",
            [most as i64],
        )?;
        Ok(())
    }

    pub fn assets(&self) -> Result<Vec<Asset>> {
        let db = self.db();
        let mut q = db.prepare("SELECT doc FROM assets ORDER BY created DESC, rowid DESC")?;
        let rows = q.query_map([], |r| r.get::<_, String>(0))?;
        rows.map(|d| Ok(serde_json::from_str(&d?)?)).collect()
    }

    pub fn asset(&self, id: &str) -> Result<Asset> {
        let doc: Option<String> = self
            .db()
            .query_row("SELECT doc FROM assets WHERE id = ?1", [id], |r| r.get(0))
            .optional()?;
        Ok(serde_json::from_str(&doc.context("That upload is no longer in the library")?)?)
    }

    pub fn save_asset(&self, asset: &Asset) -> Result<()> {
        self.db().execute(
            "INSERT INTO assets (id, created, doc) VALUES (?1, ?2, ?3)
             ON CONFLICT(id) DO UPDATE SET doc = ?3",
            params![asset.id, asset.created, serde_json::to_string(asset)?],
        )?;
        Ok(())
    }

    pub fn delete_asset(&self, id: &str) -> Result<()> {
        self.db().execute("DELETE FROM assets WHERE id = ?1", [id])?;
        Ok(())
    }

    pub fn setting(&self, key: &str) -> Result<Option<String>> {
        Ok(self
            .db()
            .query_row("SELECT value FROM settings WHERE key = ?1", [key], |r| r.get(0))
            .optional()?)
    }

    pub fn set_setting(&self, key: &str, value: Option<&str>) -> Result<()> {
        match value {
            Some(v) => self.db().execute(
                "INSERT INTO settings (key, value) VALUES (?1, ?2) ON CONFLICT(key) DO UPDATE SET value = ?2",
                [key, v],
            )?,
            None => self.db().execute("DELETE FROM settings WHERE key = ?1", [key])?,
        };
        Ok(())
    }
}
