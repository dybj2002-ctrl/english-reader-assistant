use crate::db::{now_iso, sha256_hex, today_local};
use crate::error::{ApiError, ApiResult};
use crate::review::ReviewState;
use rusqlite::{params, Connection, OptionalExtension};
use serde_json::Value;
use std::collections::HashMap;

pub fn default_settings() -> HashMap<String, Value> {
    let mut m = HashMap::new();
    let ins = |m: &mut HashMap<String, Value>, k: &str, v: Value| { m.insert(k.to_string(), v); };
    ins(&mut m, "level.current", Value::String("L2".into()));
    ins(&mut m, "annotation.enabled", Value::Bool(true));
    ins(&mut m, "annotation.annotateSentences", Value::Bool(true));
    ins(&mut m, "annotation.markInLibrary", Value::Bool(true));
    ins(&mut m, "annotation.markStubborn", Value::Bool(true));
    ins(&mut m, "annotation.phraseFirst", Value::Bool(true));
    ins(&mut m, "annotation.density", Value::String("standard".into()));
    ins(&mut m, "annotation.boldMode", Value::String("visual".into()));
    ins(&mut m, "review.newWordsPerDay", Value::from(15));
    ins(&mut m, "review.reviewWordsPerDay", Value::from(80));
    ins(&mut m, "review.newSentencesPerDay", Value::from(3));
    ins(&mut m, "review.reviewSentencesPerDay", Value::from(10));
    ins(&mut m, "review.speed", Value::String("normal".into()));
    ins(&mut m, "review.order", Value::String("partition".into()));
    ins(&mut m, "review.masteredProbesPerDay", Value::from(5));
    ins(&mut m, "review.overduePauseThreshold", Value::from(300));
    ins(&mut m, "day.shiftMinutes", Value::from(0));
    ins(&mut m, "translation.displayMode", Value::String("bilingual".into()));
    ins(&mut m, "translation.cacheTtlDays", Value::from(30));
    ins(&mut m, "ai.baseUrl", Value::String("".into()));
    ins(&mut m, "ai.model", Value::String("".into()));
    ins(&mut m, "ai.useForWords", Value::Bool(true));
    ins(&mut m, "ai.useForStructure", Value::Bool(true));
    ins(&mut m, "ai.useForFallbackTranslate", Value::Bool(false));
    ins(&mut m, "ai.dailyCap", Value::from(300));
    ins(&mut m, "ai.timeoutMs", Value::from(20000));
    ins(&mut m, "ai.concurrency", Value::from(2));
    ins(&mut m, "data.trashRetentionDays", Value::from(30));
    m
}

pub fn setting_get(conn: &Connection, key: &str) -> Option<Value> {
    let raw: Option<String> = conn.query_row("SELECT value_json FROM settings WHERE key=?1", [key], |r| r.get(0)).optional().ok().flatten();
    raw.and_then(|s| serde_json::from_str(&s).ok()).or_else(|| default_settings().get(key).cloned())
}

pub fn setting_get_str(conn: &Connection, key: &str, default: &str) -> String {
    setting_get(conn, key).and_then(|v| v.as_str().map(|s| s.to_string())).unwrap_or_else(|| default.to_string())
}
pub fn setting_get_i64(conn: &Connection, key: &str, default: i64) -> i64 {
    setting_get(conn, key).and_then(|v| v.as_i64()).unwrap_or(default)
}
pub fn setting_get_bool(conn: &Connection, key: &str, default: bool) -> bool {
    setting_get(conn, key).and_then(|v| v.as_bool()).unwrap_or(default)
}

pub fn setting_set(conn: &Connection, key: &str, value: &Value) -> ApiResult<()> {
    conn.execute(
        "INSERT INTO settings(key,value_json,updated_at) VALUES(?1,?2,?3) ON CONFLICT(key) DO UPDATE SET value_json=excluded.value_json, updated_at=excluded.updated_at",
        params![key, value.to_string(), now_iso()],
    )?;
    Ok(())
}

pub fn all_settings(conn: &Connection) -> ApiResult<HashMap<String, Value>> {
    let mut map = default_settings();
    let mut stmt = conn.prepare("SELECT key, value_json FROM settings")?;
    let rows = stmt.query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)))?;
    for row in rows {
        let (k, v) = row?;
        if let Ok(parsed) = serde_json::from_str::<Value>(&v) {
            map.insert(k, parsed);
        }
    }
    Ok(map)
}

pub fn bump_snapshot_seq(conn: &Connection) -> ApiResult<i64> {
    let cur: i64 = conn.query_row("SELECT CAST(value AS INTEGER) FROM schema_meta WHERE key='snapshot_seq'", [], |r| r.get(0)).optional()?.unwrap_or(0);
    let next = cur + 1;
    conn.execute("INSERT INTO schema_meta(key,value) VALUES('snapshot_seq',?1) ON CONFLICT(key) DO UPDATE SET value=excluded.value", params![next.to_string()])?;
    Ok(next)
}

pub fn snapshot_seq(conn: &Connection) -> i64 {
    conn.query_row("SELECT CAST(value AS INTEGER) FROM schema_meta WHERE key='snapshot_seq'", [], |r| r.get(0)).optional().ok().flatten().unwrap_or(0)
}

pub fn counters_for_day(conn: &Connection, day: &str) -> ApiResult<HashMap<String, i64>> {
    let mut stmt = conn.prepare("SELECT counter_key, count FROM day_counters WHERE day_key=?1")?;
    let rows = stmt.query_map([day], |r| Ok((r.get::<_, String>(0)?, r.get::<_, i64>(1)?)))?;
    let mut map = HashMap::new();
    for row in rows { let (k, v) = row?; map.insert(k, v); }
    Ok(map)
}

pub fn counter_inc(conn: &Connection, day: &str, key: &str) -> ApiResult<i64> {
    conn.execute(
        "INSERT INTO day_counters(day_key,counter_key,count) VALUES(?1,?2,1) ON CONFLICT(day_key,counter_key) DO UPDATE SET count=count+1",
        params![day, key],
    )?;
    let v: i64 = conn.query_row("SELECT count FROM day_counters WHERE day_key=?1 AND counter_key=?2", params![day, key], |r| r.get(0))?;
    Ok(v)
}

pub fn review_get(conn: &Connection, item_id: i64) -> ApiResult<Option<ReviewState>> {
    let row = conn.query_row(
        "SELECT state, step_index, due_day, mastered_at, probe_index, last_reviewed_at, review_count, good_count, hard_count, forget_count, consecutive_good, consecutive_forget, mastery, stubborn, stubborn_since, stubborn_cleared_at, muted_until_day, loop_day, loop_count, loop_pending FROM reviews WHERE item_id=?1",
        [item_id],
        |r| Ok(ReviewState {
            item_id,
            state: r.get(0)?,
            step_index: r.get(1)?,
            due_day: r.get(2)?,
            mastered_at: r.get(3)?,
            probe_index: r.get(4)?,
            last_reviewed_at: r.get(5)?,
            review_count: r.get(6)?,
            good_count: r.get(7)?,
            hard_count: r.get(8)?,
            forget_count: r.get(9)?,
            consecutive_good: r.get(10)?,
            consecutive_forget: r.get(11)?,
            mastery: r.get(12)?,
            stubborn: r.get::<_, i64>(13)? != 0,
            stubborn_since: r.get(14)?,
            stubborn_cleared_at: r.get(15)?,
            muted_until_day: r.get(16)?,
            loop_day: r.get(17)?,
            loop_count: r.get(18)?,
            loop_pending_today: r.get::<_, i64>(19)? != 0,
        }),
    ).optional()?;
    Ok(row)
}

pub fn review_ensure(conn: &Connection, item_id: i64) -> ApiResult<()> {
    conn.execute("INSERT OR IGNORE INTO reviews(item_id, state) VALUES(?1,'new')", [item_id])?;
    Ok(())
}

pub fn review_save(conn: &Connection, r: &ReviewState) -> ApiResult<()> {
    conn.execute(
        "UPDATE reviews SET state=?2, step_index=?3, due_day=?4, mastered_at=?5, probe_index=?6, last_reviewed_at=?7, review_count=?8, good_count=?9, hard_count=?10, forget_count=?11, consecutive_good=?12, consecutive_forget=?13, mastery=?14, stubborn=?15, stubborn_since=?16, stubborn_cleared_at=?17, muted_until_day=?18, loop_day=?19, loop_count=?20, loop_pending=?21 WHERE item_id=?1",
        params![
            r.item_id, r.state, r.step_index, r.due_day, r.mastered_at, r.probe_index, r.last_reviewed_at,
            r.review_count, r.good_count, r.hard_count, r.forget_count, r.consecutive_good, r.consecutive_forget,
            r.mastery, r.stubborn as i64, r.stubborn_since, r.stubborn_cleared_at, r.muted_until_day,
            r.loop_day, r.loop_count, r.loop_pending_today as i64
        ],
    )?;
    Ok(())
}

#[derive(Clone, Debug, Default)]
pub struct SourceInput {
    pub url: String,
    pub title: Option<String>,
    pub site_domain: String,
    pub site_key: Option<String>,
}

pub fn source_upsert(conn: &Connection, src: &SourceInput, now: &str) -> ApiResult<i64> {
    let clean_url = crate::db::normalize_url(&src.url);
    let hash = sha256_hex(&clean_url);
    let domain = if src.site_domain.is_empty() {
        url::Url::parse(&clean_url).ok().and_then(|u| u.host_str().map(|s| s.to_string())).unwrap_or_default()
    } else { src.site_domain.clone() };
    conn.execute(
        "INSERT INTO sources(url_hash,url,title,site_domain,site_key,first_seen_at) VALUES(?1,?2,?3,?4,?5,?6) ON CONFLICT(url_hash) DO UPDATE SET title=COALESCE(excluded.title, sources.title)",
        params![hash, clean_url, src.title, domain, src.site_key, now],
    )?;
    let id: i64 = conn.query_row("SELECT id FROM sources WHERE url_hash=?1", [&hash], |r| r.get(0))?;
    Ok(id)
}

pub fn item_link_source(conn: &Connection, item_id: i64, source_id: i64, now: &str) -> ApiResult<()> {
    conn.execute(
        "INSERT OR IGNORE INTO item_sources(item_id, source_id, first_captured_at) VALUES(?1,?2,?3)",
        params![item_id, source_id, now],
    )?;
    Ok(())
}

pub fn touch_item(conn: &Connection, item_id: i64, now: &str) -> ApiResult<()> {
    conn.execute("UPDATE items SET updated_at=?2, content_version=content_version+1 WHERE id=?1", params![item_id, now])?;
    Ok(())
}

pub fn today_skewed(conn: &Connection) -> String {
    let shift = setting_get_i64(conn, "day.shiftMinutes", 0);
    if shift == 0 { today_local() } else { crate::db::today_with_skew(shift) }
}

pub fn now_effective(conn: &Connection) -> String {
    let shift = setting_get_i64(conn, "day.shiftMinutes", 0);
    if shift == 0 { now_iso() } else { (chrono::Local::now() + chrono::Duration::minutes(shift)).to_rfc3339_opts(chrono::SecondsFormat::Secs, false) }
}

pub fn validate_meaning_source(s: &str) -> &'static str {
    match s {
        "data_pack" => "data_pack",
        "ai" => "ai",
        "online" => "online",
        "manual" => "manual",
        _ => "none",
    }
}

pub fn err_not_found(item: &str) -> ApiError { ApiError::not_found(format!("{item}不存在或已被删除")) }