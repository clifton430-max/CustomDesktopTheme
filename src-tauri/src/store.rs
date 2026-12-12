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
}

impl Shelf {
    fn table(self) -> &'static str {
        match self {
            Shelf::Themes => "themes",
            Shelf::Characters => "characters",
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
             PRAGMA user_version = 1;",
        )?;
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
