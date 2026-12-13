//! Theme generation. `Provider` is the only thing the pipeline knows about an AI service,
//! so another one can be added without touching `theme.rs`, the API or the UI.

pub mod claude;
pub mod codex;
pub mod guide;
pub mod learn;
pub mod record;
pub mod review;
pub mod theme;

use anyhow::Result;
use serde::Serialize;
use serde_json::Value;
use std::{
    path::PathBuf,
    sync::{atomic::AtomicBool, Arc},
};

#[derive(Debug, Clone, Copy, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub enum Access {
    /// The program that holds the sign-in isn't on this computer.
    Missing,
    SignedOut,
    Ready,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Account {
    pub access: Access,
    pub plan: Option<String>,
    /// Share of the current usage window already spent, 0..100.
    pub used_percent: Option<f64>,
    /// Unix seconds.
    pub resets_at: Option<i64>,
}

pub trait Provider: Send + Sync {
    fn account(&self) -> Result<Account>;
    /// Starts signing in and returns the page to open. Finishing is seen through `account`.
    fn sign_in(&self) -> Result<String>;
    /// One conversation: later requests can build on earlier ones. `stop` ends it early.
    fn session(&self, stop: Arc<AtomicBool>) -> Result<Box<dyn Session>>;
}

pub trait Session {
    /// An answer shaped by a JSON schema.
    fn ask(&mut self, prompt: &str, images: &[PathBuf], schema: Value) -> Result<Value>;
    /// One picture, returned as a file.
    fn draw(&mut self, prompt: &str, images: &[PathBuf]) -> Result<PathBuf>;
    /// How the image model reworded the last picture's prompt, if it said.
    fn revised(&self) -> Option<String> {
        None
    }
    /// Provider, model and versions, with null for anything the provider doesn't report.
    fn about(&self) -> Value {
        Value::Null
    }
}
