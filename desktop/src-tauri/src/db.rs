use chrono::{Duration, Local, NaiveDate};
use rusqlite::Connection;
use sha2::{Digest, Sha256};
use unicode_normalization::UnicodeNormalization;

pub fn now_iso() -> String {
    Local::now().to_rfc3339_opts(chrono::SecondsFormat::Secs, false)
}

pub fn today_local() -> String {
    Local::now().format("%Y-%m-%d").to_string()
}

/// 应用日偏移（如 settings 中 dayShiftMinutes）后的“今天”与“此刻”
pub fn today_with_skew(shift_minutes: i64) -> String {
    (Local::now() + Duration::minutes(shift_minutes)).format("%Y-%m-%d").to_string()
}

pub fn add_days(day: &str, days: i64) -> String {
    match NaiveDate::parse_from_str(day, "%Y-%m-%d") {
        Ok(d) => (d + Duration::days(days)).format("%Y-%m-%d").to_string(),
        Err(_) => day.to_string(),
    }
}

pub fn parse_day(day: &str) -> Option<NaiveDate> {
    NaiveDate::parse_from_str(day, "%Y-%m-%d").ok()
}

pub fn sha256_hex(input: &str) -> String {
    let mut h = Sha256::new();
    h.update(input.as_bytes());
    hex_encode(&h.finalize())
}

pub fn sha256_hex_bytes(bytes: &[u8]) -> String {
    let mut h = Sha256::new();
    h.update(bytes);
    hex_encode(&h.finalize())
}

fn hex_encode(bytes: &[u8]) -> String {
    let mut s = String::with_capacity(bytes.len() * 2);
    for b in bytes {
        s.push_str(&format!("{:02x}", b));
    }
    s
}

/// 与 packages/shared/src/normalize.ts normalizeSentence 同算法（共享 fixtures 对拍）
pub fn normalize_sentence(input: &str) -> String {
    let nfkc: String = input.nfkc().collect();
    let mut mapped = String::with_capacity(nfkc.len());
    for ch in nfkc.chars() {
        let cp = ch as u32;
        if (0xFF01..=0xFF5E).contains(&cp) {
            if let Some(c) = char::from_u32(cp - 0xFEE0) { mapped.push(c); }
        } else if cp == 0x3000 {
            mapped.push(' ');
        } else {
            mapped.push(ch);
        }
    }
    let mut s = String::with_capacity(mapped.len());
    for ch in mapped.chars() {
        match ch {
            '\u{201c}' | '\u{201d}' | '\u{201e}' | '\u{201f}' | '\u{2033}' => s.push('"'),
            '\u{2018}' | '\u{2019}' | '\u{201a}' | '\u{201b}' | '\u{2032}' => s.push('\''),
            '\u{2014}' | '\u{2013}' | '\u{2012}' | '\u{2015}' => s.push('-'),
            _ => s.push(ch),
        }
    }
    let collapsed = s.split_whitespace().collect::<Vec<_>>().join(" ").to_lowercase();
    collapsed.trim().to_string()
}

pub fn normalize_url(raw: &str) -> String {
    match url::Url::parse(raw) {
        Ok(mut u) => {
            u.set_fragment(None);
            let drop_keys: Vec<String> = u.query_pairs().filter(|(k, _)| {
                let k = k.to_lowercase();
                k.starts_with("utm_") || ["fbclid", "gclid", "mc_cid", "mc_eid", "ref", "cmpid"].contains(&k.as_str())
            }).map(|(k, _)| k.into_owned()).collect();
            if !drop_keys.is_empty() {
                let kept: Vec<(String, String)> = u.query_pairs().filter(|(k, _)| !drop_keys.contains(&k.to_string())).map(|(k, v)| (k.into_owned(), v.into_owned())).collect();
                u.query_pairs_mut().clear().extend_pairs(kept);
            }
            if u.path() != "/" && u.path().ends_with('/') && u.query().is_none() {
                let p = u.path().trim_end_matches('/').to_string();
                u.set_path(&p);
            }
            // 小写 host
            if let Some(host) = u.host_str().map(|h| h.to_lowercase()) {
                let _ = u.set_host(Some(&host));
            }
            u.to_string()
        }
        Err(_) => raw.trim().to_string(),
    }
}

pub fn truncate_example(sentence: &str, max_len: usize) -> (String, bool) {
    let trimmed = sentence.trim();
    let chars: Vec<char> = trimmed.chars().collect();
    if chars.len() <= max_len {
        return (trimmed.to_string(), false);
    }
    let head: String = chars[..120].iter().collect();
    let tail: String = chars[chars.len() - 120..].iter().collect();
    (format!("{head}…{tail}"), true)
}

pub type Pool = r2d2::Pool<r2d2_sqlite::SqliteConnectionManager>;

const MIGRATIONS: &[(&str, &str)] = &[("001_init.sql", include_str!("../migrations/001_init.sql"))];

pub fn init_pool(db_path: &std::path::Path) -> anyhow::Result<Pool> {
    if let Some(parent) = db_path.parent() { std::fs::create_dir_all(parent)?; }
    let manager = r2d2_sqlite::SqliteConnectionManager::file(db_path).with_init(|c| {
        c.execute_batch("PRAGMA journal_mode=WAL; PRAGMA synchronous=NORMAL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;")
    });
    let pool = r2d2::Pool::builder().max_size(8).build(manager)?;
    {
        let mut conn = pool.get()?;
        migrate(&mut conn)?;
    }
    Ok(pool)
}

pub fn init_memory_pool() -> anyhow::Result<Pool> {
    let manager = r2d2_sqlite::SqliteConnectionManager::memory().with_init(|c| {
        c.execute_batch("PRAGMA foreign_keys=ON;")
    });
    let pool = r2d2::Pool::builder().max_size(2).build(manager)?;
    {
        let mut conn = pool.get()?;
        migrate(&mut conn)?;
    }
    Ok(pool)
}

pub fn migrate(conn: &mut Connection) -> anyhow::Result<()> {
    conn.execute_batch("CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY, name TEXT NOT NULL, applied_at TEXT NOT NULL);")?;
    for (i, (name, sql)) in MIGRATIONS.iter().enumerate() {
        let version = (i + 1) as i64;
        let applied: Option<i64> = conn.query_row("SELECT version FROM schema_migrations WHERE version=?1", [version], |r| r.get(0)).ok();
        if applied.is_some() { continue; }
        let tx = conn.transaction()?;
        tx.execute_batch(sql)?;
        tx.execute("INSERT INTO schema_migrations(version,name,applied_at) VALUES(?1,?2,?3)", rusqlite::params![version, name, now_iso()])?;
        tx.commit()?;
        tracing::info!("migration applied: {name}");
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn normalize_cases_match_fixture() {
        let raw = include_str!("../../../tests/fixtures/normalize-cases.json");
        let v: serde_json::Value = serde_json::from_str(raw).unwrap();
        for c in v["cases"].as_array().unwrap() {
            let input = c["input"].as_str().unwrap();
            let expected = c["normalized"].as_str().unwrap();
            assert_eq!(normalize_sentence(input), expected, "case {}", c["id"]);
            let expected_hash = c["sha256"].as_str().unwrap();
            assert_eq!(sha256_hex(&normalize_sentence(input)), expected_hash, "hash case {}", c["id"]);
        }
    }

    #[test]
    fn schema_migrates_all_tables() {
        let pool = init_memory_pool().unwrap();
        let conn = pool.get().unwrap();
        for t in ["items", "words", "examples", "sentences", "reviews", "review_logs", "day_counters", "sessions", "settings", "ai_memory_cache", "ai_usage", "sources", "item_sources", "app_secrets", "paired_clients"] {
            let n: i64 = conn.query_row("SELECT count(*) FROM sqlite_master WHERE type='table' AND name=?1", [t], |r| r.get(0)).unwrap();
            assert_eq!(n, 1, "missing table {t}");
        }
    }
}