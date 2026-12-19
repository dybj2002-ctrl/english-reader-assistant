pub mod ai;
pub mod api;
pub mod commands;
pub mod db;
pub mod error;
pub mod packs;
pub mod repo;
pub mod review;
pub mod services;
pub mod state;

use std::path::PathBuf;
use std::sync::Arc;
use state::AppState;

pub const PORT_RANGE: std::ops::RangeInclusive<u16> = 47100..=47109;

fn resolve_data_dir() -> PathBuf {
    if let Ok(dir) = std::env::var("ER_DATA_DIR") {
        if !dir.trim().is_empty() { return PathBuf::from(dir); }
    }
    #[cfg(target_os = "windows")]
    {
        if let Ok(appdata) = std::env::var("APPDATA") {
            return PathBuf::from(appdata).join("EnglishReader");
        }
    }
    #[cfg(target_os = "macos")]
    {
        if let Ok(home) = std::env::var("HOME") {
            return PathBuf::from(home).join("Library").join("Application Support").join("EnglishReader");
        }
    }
    if let Ok(home) = std::env::var("HOME") {
        return PathBuf::from(home).join(".local").join("share").join("EnglishReader");
    }
    std::env::current_dir().unwrap_or_else(|_| PathBuf::from(".")).join(".english-reader-data")
}

fn init_logging(log_dir: &std::path::Path) {
    use tracing_subscriber::layer::SubscriberExt;
    use tracing_subscriber::util::SubscriberInitExt;
    let file_appender = tracing_appender::rolling::daily(log_dir, "desktop.log");
    let (non_blocking, guard) = tracing_appender::non_blocking(file_appender);
    // 进程生命周期内保活 guard
    Box::leak(Box::new(guard));
    let filter = tracing_subscriber::EnvFilter::try_from_default_env().unwrap_or_else(|_| tracing_subscriber::EnvFilter::new("info"));
    let _ = tracing_subscriber::registry()
        .with(filter)
        .with(tracing_subscriber::fmt::layer().with_writer(non_blocking).with_ansi(false))
        .with(tracing_subscriber::fmt::layer().with_writer(std::io::stderr))
        .try_init();
}

fn spawn_http_server(state: Arc<AppState>) {
    tauri::async_runtime::spawn(async move {
        let router = api::build_router(state.clone());
        let mut bound = None;
        for port in PORT_RANGE {
            match tokio::net::TcpListener::bind(("127.0.0.1", port)).await {
                Ok(listener) => { bound = Some((port, listener)); break; }
                Err(e) => { tracing::debug!("port {port} unavailable: {e}"); }
            }
        }
        let Some((port, listener)) = bound else {
            tracing::error!("no free port in 47100-47109, HTTP API disabled");
            return;
        };
        state.port.store(port, std::sync::atomic::Ordering::SeqCst);
        let port_file = state.data_dir.join("api-port.txt");
        if let Err(e) = std::fs::write(&port_file, port.to_string()) {
            tracing::warn!("failed to write api-port.txt: {e}");
        }
        tracing::info!("HTTP API listening on http://127.0.0.1:{port}");
        if let Err(e) = axum::serve(listener, router).await {
            tracing::error!("HTTP server stopped: {e}");
        }
    });
}

pub fn run() {
    let data_dir = resolve_data_dir();
    let log_dir = data_dir.join("logs");
    let backups = data_dir.join("backups");
    for d in [&data_dir, &log_dir, &backups] {
        if let Err(e) = std::fs::create_dir_all(d) {
            eprintln!("无法创建目录 {}: {e}", d.display());
        }
    }
    init_logging(&log_dir);

    let db_path = data_dir.join("english-reader.sqlite");
    let pool = match db::init_pool(&db_path) {
        Ok(p) => p,
        Err(e) => { tracing::error!("数据库初始化失败：{e:#}"); panic!("数据库初始化失败：{e:#}"); }
    };
    let packs = packs::PackBundle::load().expect("内嵌数据包损坏");
    let state = Arc::new(AppState::new(pool, data_dir.clone(), log_dir, packs));
    spawn_http_server(state.clone());

    tauri::Builder::default()
        .manage(state)
        .invoke_handler(tauri::generate_handler![
            commands::get_today_summary,
            commands::build_session,
            commands::get_active_session,
            commands::rate_item,
            commands::abandon_session,
            commands::list_words,
            commands::get_word_detail,
            commands::add_word,
            commands::update_word,
            commands::delete_word,
            commands::list_sentences,
            commands::get_sentence,
            commands::add_sentence,
            commands::update_sentence,
            commands::delete_sentence,
            commands::check_sentence_duplicate,
            commands::get_settings,
            commands::set_setting,
            commands::get_ai_config,
            commands::set_ai_config,
            commands::test_ai_connection,
            commands::get_ai_usage,
            commands::get_data_info,
            commands::open_data_dir,
            commands::backup_now,
            commands::clear_all_data,
            commands::list_clients,
            commands::revoke_client,
            commands::generate_pair_code,
            commands::get_pairing_status,
            commands::get_stats,
            commands::get_pack_info,
            commands::list_trash,
            commands::restore_item,
            commands::purge_item,
            commands::maintenance_purge_trash,
            commands::list_cleanup,
        ])
        .run(tauri::generate_context!())
        .expect("启动 Tauri 应用失败");
}