use crate::db::Pool;
use crate::packs::PackBundle;
use parking_lot::Mutex;
use std::path::PathBuf;
use std::sync::atomic::AtomicU16;
use std::time::Instant;

pub struct AppState {
    pub pool: Pool,
    pub data_dir: PathBuf,
    pub log_dir: PathBuf,
    pub packs: PackBundle,
    pub http: reqwest::Client,
    pub port: AtomicU16,
    pub started_at: Instant,
    pub pair_lock: Mutex<()>,
    pub ai_lock: tokio::sync::Mutex<()>,
}

impl AppState {
    pub fn new(pool: Pool, data_dir: PathBuf, log_dir: PathBuf, packs: PackBundle) -> Self {
        let http = reqwest::Client::builder()
            .timeout(std::time::Duration::from_secs(60))
            .build()
            .expect("http client");
        Self {
            pool,
            data_dir,
            log_dir,
            packs,
            http,
            port: AtomicU16::new(0),
            started_at: Instant::now(),
            pair_lock: Mutex::new(()),
            ai_lock: tokio::sync::Mutex::new(()),
        }
    }
    pub fn port(&self) -> u16 {
        self.port.load(std::sync::atomic::Ordering::SeqCst)
    }
}