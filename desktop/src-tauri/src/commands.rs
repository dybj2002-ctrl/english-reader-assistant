use crate::ai;
use crate::api;
use crate::db::{now_iso, today_local};
use crate::error::*;
use crate::repo::{self, setting_get_bool, setting_get_i64, setting_get_str};
use crate::services;
use crate::state::AppState;
use rusqlite::{params, Connection, OptionalExtension, ToSql};
use serde_json::{json, Value};
use std::sync::Arc;
use tauri::State;

type St<'a> = State<'a, Arc<AppState>>;

fn conn_of(state: &AppState) -> ApiResult<r2d2::PooledConnection<r2d2_sqlite::SqliteConnectionManager>> {
    Ok(state.pool.get()?)
}

// ───────────────────────── 列表查询公共构造器（T01） ─────────────────────────
// 设计 docs/04 §1：WHERE 片段与参数同源生成；全部命名占位符，
// count 与 rows 共用同一 where_sql，各自绑定自己真正引用的命名参数
// （rusqlite 对「SQL 未引用的命名参数」忽略，传超集安全）。

pub struct ListWhere {
    pub sql: String,
    pub like: String,
}

/// 仅当 SQL 实际引用了 `$name` 时才把 `$val` 作为命名参数加入 `$v`。
/// rusqlite 0.32 对「SQL 未引用的命名参数」会报 InvalidParameterName，
/// named_params! 宏无法按需裁剪，因此用此宏逐名探测。
macro_rules! push_named {
    ($v:expr, $sql:expr, $name:literal, $val:expr) => {
        if $sql.contains($name) { $v.push(($name, &$val)); }
    };
}

/// search 谓词：words 用 lemma_lower/meaning_primary，sentences 用 text/translation
fn search_predicate(kind: &str) -> &'static str {
    if kind == "words" {
        " AND (w.lemma_lower LIKE :like OR COALESCE(w.meaning_primary,'') LIKE :like)"
    } else {
        " AND (LOWER(s.text) LIKE :like OR COALESCE(s.translation,'') LIKE :like)"
    }
}

/// 构造 list_words / list_sentences 共用的 WHERE 片段（条件与参数同源）。
/// filter 非法返回校验错误；search 去空格并小写后转 LIKE 模式。
pub fn build_list_where(kind: &str, filter: &str, search: &str) -> ApiResult<ListWhere> {
    let mut w = String::from("1=1");
    match filter {
        "trash" => w.push_str(" AND i.status='trashed'"),
        "all" => w.push_str(" AND i.status='active'"),
        "due" => w.push_str(" AND i.status='active' AND r.state IN ('learning','review') AND r.due_day IS NOT NULL AND r.due_day<=:today"),
        "learning" | "review" | "mastered" | "new" | "suspended" => w.push_str(" AND i.status='active' AND r.state=:filter"),
        "stubborn" => w.push_str(" AND i.status='active' AND r.stubborn=1"),
        _ => return Err(ApiError::validation("filter 非法")),
    }
    let trimmed = search.trim();
    let like = format!("%{}%", trimmed.to_lowercase());
    if !trimmed.is_empty() {
        w.push_str(search_predicate(kind));
    }
    Ok(ListWhere { sql: w, like })
}

// ───────────────────────── 今日 / 会话 / 评分 ─────────────────────────

#[tauri::command]
pub fn get_today_summary(state: St<'_>) -> ApiResult<Value> {
    let conn = conn_of(&state)?;
    services::today_summary(&state, &conn)
}

#[tauri::command]
pub fn build_session(state: St<'_>, kind: String) -> ApiResult<Value> {
    let conn = conn_of(&state)?;
    if !["words", "sentences", "mixed"].contains(&kind.as_str()) { return Err(ApiError::validation("kind 非法")); }
    services::get_or_create_session(&state, &conn, &kind)
}

#[tauri::command]
pub fn get_active_session(state: St<'_>) -> ApiResult<Value> {
    let conn = conn_of(&state)?;
    let today = repo::today_skewed(&conn);
    let row = conn.query_row(
        "SELECT id, kind, day_key, queue_json, cursor, started_at, completed_at FROM sessions WHERE day_key=?1 AND completed_at IS NULL ORDER BY started_at DESC LIMIT 1",
        [&today],
        |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?, r.get::<_, String>(2)?, r.get::<_, String>(3)?, r.get::<_, i64>(4)?, r.get::<_, String>(5)?, r.get::<_, Option<String>>(6)?)),
    ).optional()?;
    Ok(match row {
        Some((id, kind, day_key, queue_json, cursor, started_at, completed_at)) => {
            let items: Vec<services::QueueItemView> = serde_json::from_str(&queue_json).unwrap_or_default();
            json!({ "id": id, "kind": kind, "dayKey": day_key, "cursor": cursor, "total": items.len(), "completedAt": completed_at, "items": items, "startedAt": started_at })
        }
        None => Value::Null,
    })
}

#[tauri::command]
pub fn rate_item(state: St<'_>, item_id: i64, rating: String, queue: String, session_id: Option<String>, elapsed_ms: Option<i64>) -> ApiResult<Value> {
    services::rate_item(&state, item_id, &rating, &queue, session_id.as_deref(), elapsed_ms)
}

#[tauri::command]
pub fn abandon_session(state: St<'_>, session_id: String) -> ApiResult<Value> {
    let conn = conn_of(&state)?;
    services::abandon_session(&conn, &session_id)?;
    Ok(json!({ "abandoned": true }))
}

// ───────────────────────── 词库 ─────────────────────────

fn word_row_to_json(conn: &Connection, row: &rusqlite::Row<'_>) -> rusqlite::Result<Value> {
    let item_id: i64 = row.get("item_id")?;
    let example_count: i64 = conn.query_row("SELECT COUNT(*) FROM examples WHERE word_item_id=?1 AND is_hidden=0", [item_id], |r| r.get(0)).unwrap_or(0);
    Ok(json!({
        "id": item_id,
        "lemma": row.get::<_, String>("lemma")?,
        "phonetic": row.get::<_, Option<String>>("phonetic")?,
        "pos": row.get::<_, Option<String>>("pos")?,
        "meaningZh": row.get::<_, Option<String>>("meaning_primary")?,
        "meaningSource": row.get::<_, String>("meaning_source")?,
        "meaningEditedByUser": row.get::<_, i64>("meaning_edited_by_user")? != 0,
        "wordKind": row.get::<_, Option<String>>("word_kind")?,
        "origin": row.get::<_, String>("origin")?,
        "note": row.get::<_, Option<String>>("note")?,
        "levelAtCapture": row.get::<_, Option<String>>("level_at_capture")?,
        "status": row.get::<_, String>("status")?,
        "createdAt": row.get::<_, String>("created_at")?,
        "updatedAt": row.get::<_, String>("updated_at")?,
        "deletedAt": row.get::<_, Option<String>>("deleted_at")?,
        "exampleCount": example_count,
        "review": {
            "state": row.get::<_, Option<String>>("r_state")?,
            "mastery": row.get::<_, Option<i64>>("mastery")?,
            "dueDay": row.get::<_, Option<String>>("due_day")?,
            "stepIndex": row.get::<_, Option<i64>>("step_index")?,
            "stubborn": row.get::<_, Option<i64>>("stubborn")?.unwrap_or(0) != 0,
            "reviewCount": row.get::<_, Option<i64>>("review_count")?,
            "forgetCount": row.get::<_, Option<i64>>("forget_count")?,
            "consecutiveGood": row.get::<_, Option<i64>>("consecutive_good")?,
            "lastReviewedAt": row.get::<_, Option<String>>("last_reviewed_at")?,
            "masteredAt": row.get::<_, Option<String>>("mastered_at")?,
            "loopPendingToday": row.get::<_, Option<i64>>("loop_pending")?.unwrap_or(0) != 0,
            "mutedUntilDay": row.get::<_, Option<String>>("muted_until_day")?,
        }
    }))
}

#[tauri::command]
pub fn list_words(state: St<'_>, search: Option<String>, filter: Option<String>, limit: Option<i64>, offset: Option<i64>) -> ApiResult<Value> {
    let conn = conn_of(&state)?;
    let today = repo::today_skewed(&conn);
    let limit = limit.unwrap_or(50).clamp(1, 200);
    let offset = offset.unwrap_or(0).max(0);
    let filter = filter.unwrap_or_else(|| "all".into());
    let search = search.unwrap_or_default();
    list_words_inner(&conn, &filter, &search, limit, offset, &today)
}

/// list_words 数据访问逻辑（供 command 与单测共用，无需构造 AppState）
pub fn list_words_inner(
    conn: &Connection,
    filter: &str,
    search: &str,
    limit: i64,
    offset: i64,
    today: &str,
) -> ApiResult<Value> {
    let q = build_list_where("words", filter, search)?;
    let sql_count = format!(
        "SELECT COUNT(*) FROM words w JOIN items i ON i.id=w.item_id LEFT JOIN reviews r ON r.item_id=i.id WHERE {}",
        q.sql
    );
    let mut count_params: Vec<(&str, &dyn ToSql)> = Vec::new();
    push_named!(count_params, sql_count, ":filter", filter);
    push_named!(count_params, sql_count, ":today", today);
    push_named!(count_params, sql_count, ":like", q.like);
    let total: i64 = conn.query_row(&sql_count, count_params.as_slice(), |r| r.get(0))?;
    let sql_rows = format!(
        "SELECT w.item_id as item_id, w.lemma, w.phonetic, w.pos, w.meaning_primary, w.meaning_source, w.meaning_edited_by_user, w.word_kind, w.origin, w.note, w.level_at_capture,
                i.status, i.created_at, i.updated_at, i.deleted_at,
                r.state as r_state, r.mastery, r.due_day, r.step_index, r.stubborn, r.review_count, r.forget_count, r.consecutive_good, r.last_reviewed_at, r.mastered_at, r.loop_pending, r.muted_until_day
         FROM words w JOIN items i ON i.id=w.item_id LEFT JOIN reviews r ON r.item_id=i.id WHERE {}
         ORDER BY (SELECT CASE WHEN :filter='trash' THEN i.deleted_at END) DESC, i.updated_at DESC, i.id DESC LIMIT :limit OFFSET :offset",
        q.sql
    );
    let mut stmt = conn.prepare(&sql_rows)?;
    let mut row_params: Vec<(&str, &dyn ToSql)> = Vec::new();
    push_named!(row_params, sql_rows, ":filter", filter);
    push_named!(row_params, sql_rows, ":today", today);
    push_named!(row_params, sql_rows, ":like", q.like);
    push_named!(row_params, sql_rows, ":limit", limit);
    push_named!(row_params, sql_rows, ":offset", offset);
    let rows = stmt.query_map(row_params.as_slice(), |row| word_row_to_json(conn, row))?;
    let mut items = Vec::new();
    for r in rows { items.push(r?); }
    Ok(json!({ "items": items, "total": total, "limit": limit, "offset": offset }))
}

#[tauri::command]
pub fn get_word_detail(state: St<'_>, item_id: i64) -> ApiResult<Value> {
    let conn = conn_of(&state)?;
    let mut stmt = conn.prepare(
        "SELECT w.item_id as item_id, w.lemma, w.phonetic, w.pos, w.meaning_primary, w.meaning_source, w.meaning_edited_by_user, w.word_kind, w.origin, w.note, w.level_at_capture,
                i.status, i.created_at, i.updated_at, i.deleted_at,
                r.state as r_state, r.mastery, r.due_day, r.step_index, r.stubborn, r.review_count, r.forget_count, r.consecutive_good, r.last_reviewed_at, r.mastered_at, r.loop_pending, r.muted_until_day
         FROM words w JOIN items i ON i.id=w.item_id LEFT JOIN reviews r ON r.item_id=i.id WHERE w.item_id=?1",
    )?;
    let mut word = stmt.query_row([item_id], |row| word_row_to_json(&conn, row)).optional()?.ok_or_else(|| repo::err_not_found("单词"))?;
    let mut ex_stmt = conn.prepare("SELECT id, sentence_text, highlight_surface, is_hidden, is_truncated, seq, captured_at, source_id FROM examples WHERE word_item_id=?1 ORDER BY is_hidden ASC, seq DESC, id DESC")?;
    let examples: Vec<Value> = ex_stmt.query_map([item_id], |r| Ok(json!({
        "id": r.get::<_, i64>(0)?, "text": r.get::<_, String>(1)?, "highlightSurface": r.get::<_, Option<String>>(2)?,
        "isHidden": r.get::<_, i64>(3)? != 0, "isTruncated": r.get::<_, i64>(4)? != 0, "seq": r.get::<_, i64>(5)?,
        "capturedAt": r.get::<_, String>(6)?, "sourceId": r.get::<_, Option<i64>>(7)?,
    })))?.filter_map(|r| r.ok()).collect();
    let mut src_stmt = conn.prepare("SELECT s.id, s.url, s.title, s.site_domain, s.site_key, isrc.first_captured_at FROM item_sources isrc JOIN sources s ON s.id=isrc.source_id WHERE isrc.item_id=?1 ORDER BY isrc.first_captured_at DESC LIMIT 10")?;
    let sources: Vec<Value> = src_stmt.query_map([item_id], |r| Ok(json!({
        "id": r.get::<_, i64>(0)?, "url": r.get::<_, String>(1)?, "title": r.get::<_, Option<String>>(2)?, "siteDomain": r.get::<_, String>(3)?, "siteKey": r.get::<_, Option<String>>(4)?, "firstCapturedAt": r.get::<_, String>(5)?,
    })))?.filter_map(|r| r.ok()).collect();
    let mut surfaces_stmt = conn.prepare("SELECT surface FROM word_surfaces WHERE word_item_id=?1 ORDER BY id")?;
    let surfaces: Vec<String> = surfaces_stmt.query_map([item_id], |r| r.get::<_, String>(0))?.filter_map(|r| r.ok()).collect();
    let tags: Value = conn.query_row("SELECT meaning_alt_json FROM words WHERE item_id=?1", [item_id], |r| r.get::<_, String>(0)).ok().and_then(|s| serde_json::from_str(&s).ok()).unwrap_or(json!([]));
    word["examples"] = json!(examples);
    word["sources"] = json!(sources);
    word["surfaces"] = json!(surfaces);
    word["meaningAlt"] = tags;
    Ok(word)
}

#[tauri::command]
pub fn add_word(state: St<'_>, payload: Value) -> ApiResult<Value> {
    let p: services::WordAddPayload = serde_json::from_value(payload).map_err(|e| ApiError::validation(format!("参数错误：{e}")))?;
    let mut conn = conn_of(&state)?;
    let now = repo::now_effective(&conn);
    let out = services::add_word(&mut conn, &p, &now)?;
    Ok(out)
}

#[tauri::command]
pub fn update_word(state: St<'_>, item_id: i64, patch: Value) -> ApiResult<Value> {
    let conn = conn_of(&state)?;
    let now = now_iso();
    let exists: Option<i64> = conn.query_row("SELECT item_id FROM words WHERE item_id=?1", [item_id], |r| r.get(0)).optional()?;
    if exists.is_none() { return Err(repo::err_not_found("单词")); }
    if let Some(m) = patch.get("meaningZh").and_then(|v| v.as_str()) {
        let m = m.trim();
        let src = patch.get("meaningSource").and_then(|v| v.as_str()).unwrap_or("manual");
        let src = repo::validate_meaning_source(src);
        conn.execute("UPDATE words SET meaning_primary=?2, meaning_source=?3, meaning_edited_by_user=1 WHERE item_id=?1", params![item_id, if m.is_empty() { None } else { Some(m.to_string()) }, src])?;
    }
    if let Some(p) = patch.get("phonetic").and_then(|v| v.as_str()) {
        conn.execute("UPDATE words SET phonetic=?2 WHERE item_id=?1", params![item_id, p.trim()])?;
    }
    if let Some(p) = patch.get("pos").and_then(|v| v.as_str()) {
        conn.execute("UPDATE words SET pos=?2 WHERE item_id=?1", params![item_id, p.trim()])?;
    }
    if patch.get("note").is_some() {
        let note = patch.get("note").and_then(|v| v.as_str()).unwrap_or("").trim().to_string();
        conn.execute("UPDATE words SET note=?2 WHERE item_id=?1", params![item_id, if note.is_empty() { None } else { Some(note) }])?;
    }
    conn.execute("UPDATE items SET updated_at=?2, content_version=content_version+1 WHERE id=?1", params![item_id, now])?;
    repo::bump_snapshot_seq(&conn)?;
    get_word_detail_inner(&conn, item_id)
}

fn get_word_detail_inner(conn: &Connection, item_id: i64) -> ApiResult<Value> {
    let mut stmt = conn.prepare(
        "SELECT w.item_id as item_id, w.lemma, w.phonetic, w.pos, w.meaning_primary, w.meaning_source, w.meaning_edited_by_user, w.word_kind, w.origin, w.note, w.level_at_capture,
                i.status, i.created_at, i.updated_at, i.deleted_at,
                r.state as r_state, r.mastery, r.due_day, r.step_index, r.stubborn, r.review_count, r.forget_count, r.consecutive_good, r.last_reviewed_at, r.mastered_at, r.loop_pending, r.muted_until_day
         FROM words w JOIN items i ON i.id=w.item_id LEFT JOIN reviews r ON r.item_id=i.id WHERE w.item_id=?1",
    )?;
    let word = stmt.query_row([item_id], |row| word_row_to_json(conn, row)).optional()?.ok_or_else(|| repo::err_not_found("单词"))?;
    Ok(word)
}

#[tauri::command]
pub fn delete_word(state: St<'_>, item_id: i64) -> ApiResult<Value> {
    let conn = conn_of(&state)?;
    let now = now_iso();
    let n = conn.execute("UPDATE items SET status='trashed', deleted_at=?2, updated_at=?2 WHERE id=?1 AND kind='word' AND status='active'", params![item_id, now])?;
    if n == 0 { return Err(repo::err_not_found("单词")); }
    let seq = repo::bump_snapshot_seq(&conn)?;
    Ok(json!({ "deleted": true, "itemId": item_id, "snapshotSeq": seq }))
}

// ───────────────────────── 难句 ─────────────────────────

fn sentence_row_to_json(row: &rusqlite::Row<'_>) -> rusqlite::Result<Value> {
    let structure_raw: Option<String> = row.get("structure_json")?;
    let tags_raw: Option<String> = row.get("grammar_tags_json")?;
    Ok(json!({
        "id": row.get::<_, i64>("item_id")?,
        "text": row.get::<_, String>("text")?,
        "translation": row.get::<_, Option<String>>("translation")?,
        "translationLang": row.get::<_, Option<String>>("translation_lang")?,
        "translationSource": row.get::<_, Option<String>>("translation_source")?,
        "structure": structure_raw.and_then(|s| serde_json::from_str::<Value>(&s).ok()),
        "structureStatus": row.get::<_, String>("structure_status")?,
        "structureModel": row.get::<_, Option<String>>("structure_model")?,
        "grammarTags": tags_raw.and_then(|s| serde_json::from_str::<Value>(&s).ok()).unwrap_or(json!([])),
        "prevSentence": row.get::<_, Option<String>>("prev_sentence")?,
        "levelAtCapture": row.get::<_, Option<String>>("level_at_capture")?,
        "note": row.get::<_, Option<String>>("note")?,
        "status": row.get::<_, String>("status")?,
        "createdAt": row.get::<_, String>("created_at")?,
        "updatedAt": row.get::<_, String>("updated_at")?,
        "deletedAt": row.get::<_, Option<String>>("deleted_at")?,
        "review": {
            "state": row.get::<_, Option<String>>("r_state")?,
            "mastery": row.get::<_, Option<i64>>("mastery")?,
            "dueDay": row.get::<_, Option<String>>("due_day")?,
            "stepIndex": row.get::<_, Option<i64>>("step_index")?,
            "stubborn": row.get::<_, Option<i64>>("stubborn")?.unwrap_or(0) != 0,
            "reviewCount": row.get::<_, Option<i64>>("review_count")?,
            "forgetCount": row.get::<_, Option<i64>>("forget_count")?,
            "lastReviewedAt": row.get::<_, Option<String>>("last_reviewed_at")?,
            "masteredAt": row.get::<_, Option<String>>("mastered_at")?,
            "loopPendingToday": row.get::<_, Option<i64>>("loop_pending")?.unwrap_or(0) != 0,
        }
    }))
}

#[tauri::command]
pub fn list_sentences(state: St<'_>, search: Option<String>, filter: Option<String>, limit: Option<i64>, offset: Option<i64>) -> ApiResult<Value> {
    let conn = conn_of(&state)?;
    let today = repo::today_skewed(&conn);
    let limit = limit.unwrap_or(50).clamp(1, 200);
    let offset = offset.unwrap_or(0).max(0);
    let filter = filter.unwrap_or_else(|| "all".into());
    let search = search.unwrap_or_default();
    list_sentences_inner(&conn, &filter, &search, limit, offset, &today)
}

/// list_sentences 数据访问逻辑（供 command 与单测共用，无需构造 AppState）
pub fn list_sentences_inner(
    conn: &Connection,
    filter: &str,
    search: &str,
    limit: i64,
    offset: i64,
    today: &str,
) -> ApiResult<Value> {
    let q = build_list_where("sentences", filter, search)?;
    let sql_count = format!(
        "SELECT COUNT(*) FROM sentences s JOIN items i ON i.id=s.item_id LEFT JOIN reviews r ON r.item_id=i.id WHERE {}",
        q.sql
    );
    let mut count_params: Vec<(&str, &dyn ToSql)> = Vec::new();
    push_named!(count_params, sql_count, ":filter", filter);
    push_named!(count_params, sql_count, ":today", today);
    push_named!(count_params, sql_count, ":like", q.like);
    let total: i64 = conn.query_row(&sql_count, count_params.as_slice(), |r| r.get(0))?;
    let sql_rows = format!(
        "SELECT s.item_id as item_id, s.text, s.translation, s.translation_lang, s.translation_source, s.structure_json, s.structure_status, s.structure_model, s.grammar_tags_json, s.prev_sentence, s.level_at_capture, s.note,
                i.status, i.created_at, i.updated_at, i.deleted_at,
                r.state as r_state, r.mastery, r.due_day, r.step_index, r.stubborn, r.review_count, r.forget_count, r.last_reviewed_at, r.mastered_at, r.loop_pending
         FROM sentences s JOIN items i ON i.id=s.item_id LEFT JOIN reviews r ON r.item_id=i.id WHERE {}
         ORDER BY (SELECT CASE WHEN :filter='trash' THEN i.deleted_at END) DESC, i.updated_at DESC, i.id DESC LIMIT :limit OFFSET :offset",
        q.sql
    );
    let mut stmt = conn.prepare(&sql_rows)?;
    let mut row_params: Vec<(&str, &dyn ToSql)> = Vec::new();
    push_named!(row_params, sql_rows, ":filter", filter);
    push_named!(row_params, sql_rows, ":today", today);
    push_named!(row_params, sql_rows, ":like", q.like);
    push_named!(row_params, sql_rows, ":limit", limit);
    push_named!(row_params, sql_rows, ":offset", offset);
    let rows = stmt.query_map(row_params.as_slice(), sentence_row_to_json)?;
    let mut items = Vec::new();
    for r in rows { items.push(r?); }
    Ok(json!({ "items": items, "total": total, "limit": limit, "offset": offset }))
}

#[tauri::command]
pub fn get_sentence(state: St<'_>, item_id: i64) -> ApiResult<Value> {
    let conn = conn_of(&state)?;
    let sql = "SELECT s.item_id as item_id, s.text, s.translation, s.translation_lang, s.translation_source, s.structure_json, s.structure_status, s.structure_model, s.grammar_tags_json, s.prev_sentence, s.level_at_capture, s.note,
                i.status, i.created_at, i.updated_at, i.deleted_at,
                r.state as r_state, r.mastery, r.due_day, r.step_index, r.stubborn, r.review_count, r.forget_count, r.last_reviewed_at, r.mastered_at, r.loop_pending
         FROM sentences s JOIN items i ON i.id=s.item_id LEFT JOIN reviews r ON r.item_id=i.id WHERE s.item_id=?1";
    let mut sent = conn.query_row(sql, [item_id], sentence_row_to_json).optional()?.ok_or_else(|| repo::err_not_found("难句"))?;
    let mut src_stmt = conn.prepare("SELECT s.url, s.title, s.site_domain, isrc.first_captured_at FROM item_sources isrc JOIN sources s ON s.id=isrc.source_id WHERE isrc.item_id=?1 ORDER BY isrc.first_captured_at DESC LIMIT 5")?;
    let sources: Vec<Value> = src_stmt.query_map([item_id], |r| Ok(json!({ "url": r.get::<_, String>(0)?, "title": r.get::<_, Option<String>>(1)?, "siteDomain": r.get::<_, String>(2)?, "firstCapturedAt": r.get::<_, String>(3)? })))?.filter_map(|r| r.ok()).collect();
    sent["sources"] = json!(sources);
    Ok(sent)
}

#[tauri::command]
pub fn add_sentence(state: St<'_>, payload: Value) -> ApiResult<Value> {
    let p: services::SentenceAddPayload = serde_json::from_value(payload).map_err(|e| ApiError::validation(format!("参数错误：{e}")))?;
    let mut conn = conn_of(&state)?;
    let now = repo::now_effective(&conn);
    let out = services::add_sentence(&mut conn, &p, &now)?;
    Ok(out)
}

#[tauri::command]
pub fn update_sentence(state: St<'_>, item_id: i64, patch: Value) -> ApiResult<Value> {
    let conn = conn_of(&state)?;
    let now = now_iso();
    let exists: Option<i64> = conn.query_row("SELECT item_id FROM sentences WHERE item_id=?1", [item_id], |r| r.get(0)).optional()?;
    if exists.is_none() { return Err(repo::err_not_found("难句")); }
    if let Some(t) = patch.get("text").and_then(|v| v.as_str()) {
        let t = t.trim();
        if t.is_empty() { return Err(ApiError::validation("句子内容不能为空")); }
        let norm_hash = crate::db::normalize_sentence(t);
        let dup: Option<i64> = conn.query_row("SELECT item_id FROM sentences WHERE norm_hash=?1 AND item_id<>?2", params![norm_hash, item_id], |r| r.get(0)).optional()?;
        if let Some(d) = dup { return Err(ApiError::conflict(format!("已存在相同句子（ID {d}）"))); }
        conn.execute("UPDATE sentences SET text=?2, norm_hash=?3, structure_status='none', structure_json=NULL WHERE item_id=?1", params![item_id, t, norm_hash])?;
    }
    if let Some(tr) = patch.get("translation").and_then(|v| v.as_str()) {
        let tr = tr.trim();
        conn.execute("UPDATE sentences SET translation=?2, translation_lang='zh-CN', translation_source='manual' WHERE item_id=?1", params![item_id, if tr.is_empty() { None } else { Some(tr) }])?;
    }
    if let Some(note) = patch.get("note").and_then(|v| v.as_str()) {
        let note = note.trim();
        conn.execute("UPDATE sentences SET note=?2 WHERE item_id=?1", params![item_id, if note.is_empty() { None } else { Some(note) }])?;
    }
    conn.execute("UPDATE items SET updated_at=?2, content_version=content_version+1 WHERE id=?1", params![item_id, now])?;
    repo::bump_snapshot_seq(&conn)?;
    let sql = "SELECT s.item_id as item_id, s.text, s.translation, s.translation_lang, s.translation_source, s.structure_json, s.structure_status, s.structure_model, s.grammar_tags_json, s.prev_sentence, s.level_at_capture, s.note,
                i.status, i.created_at, i.updated_at, i.deleted_at,
                r.state as r_state, r.mastery, r.due_day, r.step_index, r.stubborn, r.review_count, r.forget_count, r.last_reviewed_at, r.mastered_at, r.loop_pending
         FROM sentences s JOIN items i ON i.id=s.item_id LEFT JOIN reviews r ON r.item_id=i.id WHERE s.item_id=?1";
    Ok(conn.query_row(sql, [item_id], sentence_row_to_json)?)
}

#[tauri::command]
pub fn delete_sentence(state: St<'_>, item_id: i64) -> ApiResult<Value> {
    let conn = conn_of(&state)?;
    let now = now_iso();
    let n = conn.execute("UPDATE items SET status='trashed', deleted_at=?2, updated_at=?2 WHERE id=?1 AND kind='sentence' AND status='active'", params![item_id, now])?;
    if n == 0 { return Err(repo::err_not_found("难句")); }
    let seq = repo::bump_snapshot_seq(&conn)?;
    Ok(json!({ "deleted": true, "itemId": item_id, "snapshotSeq": seq }))
}

#[tauri::command]
pub fn check_sentence_duplicate(state: St<'_>, text: String) -> ApiResult<Value> {
    let conn = conn_of(&state)?;
    let id = services::check_sentence_duplicate(&conn, &text)?;
    Ok(json!({ "duplicateItemId": id, "duplicated": id.is_some() }))
}

// ───────────────────────── 设置 / AI ─────────────────────────

#[tauri::command]
pub fn get_settings(state: St<'_>) -> ApiResult<Value> {
    let conn = conn_of(&state)?;
    Ok(json!({
        "effective": services::effective_settings(&conn)?,
        "raw": repo::all_settings(&conn)?,
        "meta": {
            "dataDir": state.data_dir.to_string_lossy(), "logDir": state.log_dir.to_string_lossy(),
            "port": state.port(), "appVersion": api::APP_VERSION, "apiVersion": api::API_VERSION,
        }
    }))
}

fn validate_setting(key: &str, value: &Value) -> ApiResult<()> {
    let defaults = repo::default_settings();
    if !defaults.contains_key(key) { return Err(ApiError::validation(format!("未知设置项：{key}"))); }
    let def = &defaults[key];
    let type_ok = match def {
        Value::Bool(_) => value.is_boolean(),
        Value::Number(_) => value.is_i64() || value.is_u64() || value.is_f64(),
        Value::String(_) => value.is_string(),
        Value::Array(_) => value.is_array(),
        Value::Object(_) => value.is_object(),
        Value::Null => true,
    };
    if !type_ok { return Err(ApiError::validation(format!("设置项 {key} 类型不匹配"))); }
    let s = value.as_str().unwrap_or("");
    match key {
        "level.current" => if !["L0", "L1", "L2", "L3", "L4", "L5"].contains(&s) { return Err(ApiError::validation("level.current 非法")); },
        "annotation.density" => if !["light", "standard", "strong"].contains(&s) { return Err(ApiError::validation("annotation.density 非法")); },
        "review.speed" => if !["faster", "normal", "slower"].contains(&s) { return Err(ApiError::validation("review.speed 非法")); },
        "review.order" => if !["partition", "mixed"].contains(&s) { return Err(ApiError::validation("review.order 非法")); },
        "translation.targetLang" => if s.len() > 16 { return Err(ApiError::validation("targetLang 过长")); },
        "ai.baseUrl" => { if !s.is_empty() && (!s.starts_with("https://") && !s.starts_with("http://127.0.0.1") && !s.starts_with("http://localhost")) { return Err(ApiError::validation("AI Base URL 必须为 https:// 或本地回环 http://")); } }
        k if k.starts_with("review.") && k.ends_with("PerDay") => {
            let n = value.as_i64().ok_or_else(|| ApiError::validation("配额必须为整数"))?;
            if n < 0 || n > 1000 { return Err(ApiError::validation("配额须在 0–1000")); }
        }
        "review.overduePauseThreshold" => {
            let n = value.as_i64().ok_or_else(|| ApiError::validation("阈值必须为整数"))?;
            if n < 10 || n > 5000 { return Err(ApiError::validation("阈值须在 10–5000")); }
        }
        "ai.dailyCap" => {
            let n = value.as_i64().ok_or_else(|| ApiError::validation("dailyCap 必须为整数"))?;
            if n < 0 || n > 100000 { return Err(ApiError::validation("dailyCap 须在 0–100000")); }
        }
        "ai.timeoutMs" => {
            let n = value.as_i64().ok_or_else(|| ApiError::validation("timeoutMs 必须为整数"))?;
            if n < 3000 || n > 60000 { return Err(ApiError::validation("timeoutMs 须在 3000–60000")); }
        }
        "ai.concurrency" => {
            let n = value.as_i64().ok_or_else(|| ApiError::validation("concurrency 必须为整数"))?;
            if n < 1 || n > 8 { return Err(ApiError::validation("concurrency 须在 1–8")); }
        }
        _ => {}
    }
    Ok(())
}

#[tauri::command]
pub fn set_setting(state: St<'_>, key: String, value: Value) -> ApiResult<Value> {
    validate_setting(&key, &value)?;
    let conn = conn_of(&state)?;
    repo::setting_set(&conn, &key, &value)?;
    repo::bump_snapshot_seq(&conn)?;
    Ok(json!({ "key": key, "value": value, "effective": services::effective_settings(&conn)? }))
}

#[tauri::command]
pub fn get_ai_config(state: St<'_>) -> ApiResult<Value> {
    let conn = conn_of(&state)?;
    let key = ai::get_api_key().unwrap_or_default();
    Ok(json!({
        "baseUrl": setting_get_str(&conn, "ai.baseUrl", ""),
        "model": setting_get_str(&conn, "ai.model", ""),
        "hasKey": !key.is_empty(),
        "maskedKey": if key.is_empty() { Value::Null } else { json!(ai::mask_key(&key)) },
        "useForWords": setting_get_bool(&conn, "ai.useForWords", true),
        "useForStructure": setting_get_bool(&conn, "ai.useForStructure", true),
        "useForFallbackTranslate": setting_get_bool(&conn, "ai.useForFallbackTranslate", false),
        "dailyCap": setting_get_i64(&conn, "ai.dailyCap", 300),
        "timeoutMs": setting_get_i64(&conn, "ai.timeoutMs", 20000),
        "concurrency": setting_get_i64(&conn, "ai.concurrency", 2),
        "status": ai::ai_status(&conn),
    }))
}

#[tauri::command]
pub fn set_ai_config(state: St<'_>, config: Value) -> ApiResult<Value> {
    let conn = conn_of(&state)?;
    let obj = config.as_object().ok_or_else(|| ApiError::validation("config 必须为对象"))?;
    for (k, v) in obj {
        match k.as_str() {
            "baseUrl" => { let s = v.as_str().ok_or_else(|| ApiError::validation("baseUrl 类型错误"))?.trim().trim_end_matches('/').to_string();
                if !s.is_empty() && !s.starts_with("https://") && !s.starts_with("http://127.0.0.1") && !s.starts_with("http://localhost") { return Err(ApiError::validation("AI Base URL 必须为 https:// 或本地回环 http://")); }
                repo::setting_set(&conn, "ai.baseUrl", &json!(s))?; }
            "model" => { let s = v.as_str().ok_or_else(|| ApiError::validation("model 类型错误"))?.trim().to_string(); repo::setting_set(&conn, "ai.model", &json!(s))?; }
            "apiKey" => {
                if let Some(s) = v.as_str() {
                    // 空字符串表示清除；不修改时前端不传该字段
                    ai::set_api_key(if s.trim().is_empty() { None } else { Some(s) })?;
                }
            }
            "useForWords" => repo::setting_set(&conn, "ai.useForWords", &json!(v.as_bool().ok_or_else(|| ApiError::validation("useForWords 类型错误"))?))?,
            "useForStructure" => repo::setting_set(&conn, "ai.useForStructure", &json!(v.as_bool().ok_or_else(|| ApiError::validation("useForStructure 类型错误"))?))?,
            "useForFallbackTranslate" => repo::setting_set(&conn, "ai.useForFallbackTranslate", &json!(v.as_bool().ok_or_else(|| ApiError::validation("useForFallbackTranslate 类型错误"))?))?,
            "dailyCap" => { let n = v.as_i64().filter(|n| (0..=100000).contains(n)).ok_or_else(|| ApiError::validation("dailyCap 须为 0–100000 整数"))?; repo::setting_set(&conn, "ai.dailyCap", &json!(n))?; }
            "timeoutMs" => { let n = v.as_i64().filter(|n| (3000..=60000).contains(n)).ok_or_else(|| ApiError::validation("timeoutMs 须为 3000–60000 整数"))?; repo::setting_set(&conn, "ai.timeoutMs", &json!(n))?; }
            "concurrency" => { let n = v.as_i64().filter(|n| (1..=8).contains(n)).ok_or_else(|| ApiError::validation("concurrency 须为 1–8 整数"))?; repo::setting_set(&conn, "ai.concurrency", &json!(n))?; }
            other => return Err(ApiError::validation(format!("未知配置项：{other}"))),
        }
    }
    repo::bump_snapshot_seq(&conn)?;
    Ok(json!({ "saved": true }))
}

#[tauri::command]
pub async fn test_ai_connection(state: St<'_>) -> ApiResult<Value> {
    ai::test_connection(&state).await
}

#[tauri::command]
pub fn get_ai_usage(state: St<'_>) -> ApiResult<Value> {
    let conn = conn_of(&state)?;
    let today = today_local();
    let used = ai::daily_used(&conn);
    let cap = setting_get_i64(&conn, "ai.dailyCap", 300);
    let mut stmt = conn.prepare("SELECT day_key, kind, model, COALESCE(SUM(request_count),0) as cnt, COALESCE(SUM(tokens_estimate),0) FROM ai_usage GROUP BY day_key, kind, model ORDER BY day_key DESC LIMIT 60")?;
    let rows = stmt.query_map([], |r| Ok(json!({
        "dayKey": r.get::<_, String>(0)?, "kind": r.get::<_, String>(1)?, "model": r.get::<_, Option<String>>(2)?,
        "requests": r.get::<_, i64>(3)?, "tokensEstimate": r.get::<_, i64>(4)?,
    })))?.filter_map(|r| r.ok()).collect::<Vec<_>>();
    let cache_count: i64 = conn.query_row("SELECT COUNT(*) FROM ai_memory_cache WHERE expires_at>?1", [now_iso()], |r| r.get(0)).unwrap_or(0);
    Ok(json!({ "today": { "dayKey": today, "used": used, "cap": cap, "remaining": (cap - used).max(0) }, "byDay": rows, "cacheEntries": cache_count }))
}

// ───────────────────────── 数据 / 配对 / 统计 / 数据包 ─────────────────────────

fn dir_size(path: &std::path::Path) -> u64 {
    let mut total = 0;
    if let Ok(rd) = std::fs::read_dir(path) {
        for e in rd.flatten() {
            if let Ok(md) = e.metadata() {
                if md.is_dir() { total += dir_size(&e.path()); } else { total += md.len(); }
            }
        }
    }
    total
}

#[tauri::command]
pub fn get_data_info(state: St<'_>) -> ApiResult<Value> {
    let conn = conn_of(&state)?;
    let db_path = state.data_dir.join("english-reader.sqlite");
    let db_size = std::fs::metadata(&db_path).map(|m| m.len()).unwrap_or(0);
    let backup_dir = state.data_dir.join("backups");
    let word_count: i64 = conn.query_row("SELECT COUNT(*) FROM words w JOIN items i ON i.id=w.item_id WHERE i.status='active'", [], |r| r.get(0)).unwrap_or(0);
    let sentence_count: i64 = conn.query_row("SELECT COUNT(*) FROM sentences s JOIN items i ON i.id=s.item_id WHERE i.status='active'", [], |r| r.get(0)).unwrap_or(0);
    let trash_count: i64 = conn.query_row("SELECT COUNT(*) FROM items WHERE status='trashed'", [], |r| r.get(0)).unwrap_or(0);
    Ok(json!({
        "dataDir": state.data_dir.to_string_lossy(), "logDir": state.log_dir.to_string_lossy(),
        "dbPath": db_path.to_string_lossy(), "dbSizeBytes": db_size,
        "backupDir": backup_dir.to_string_lossy(), "backupSizeBytes": dir_size(&backup_dir),
        "dataDirSizeBytes": dir_size(&state.data_dir),
        "wordCount": word_count, "sentenceCount": sentence_count, "trashCount": trash_count,
        "port": state.port(), "appVersion": api::APP_VERSION, "apiVersion": api::API_VERSION,
        "packs": { "version": state.packs.pack_version(), "contentHash": crate::packs::PackBundle::manifest_hash(), "source": "embedded" },
        "limits": {
            "maxExamplesPerWord": 20, "outboxCap": 2000, "aiMaxItemsPerRequest": 20,
            "trashRetentionDays": 30, "cacheRetentionDays": 30, "cacheMaxBytes": 50 * 1024 * 1024,
        }
    }))
}

#[tauri::command]
pub fn open_data_dir(state: St<'_>) -> ApiResult<Value> {
    let dir = state.data_dir.clone();
    #[cfg(target_os = "windows")]
    {
        std::process::Command::new("explorer").arg(&dir).spawn().map_err(|e| ApiError::internal(format!("无法打开目录：{e}")))?;
    }
    #[cfg(target_os = "macos")]
    {
        std::process::Command::new("open").arg(&dir).spawn().map_err(|e| ApiError::internal(format!("无法打开目录：{e}")))?;
    }
    #[cfg(all(unix, not(target_os = "macos")))]
    {
        std::process::Command::new("xdg-open").arg(&dir).spawn().map_err(|e| ApiError::internal(format!("无法打开目录：{e}")))?;
    }
    Ok(json!({ "opened": true, "path": dir.to_string_lossy() }))
}

#[tauri::command]
pub fn backup_now(state: St<'_>) -> ApiResult<Value> {
    let path = services::backup_now(&state)?;
    Ok(json!({ "backupPath": path }))
}

#[tauri::command]
pub fn clear_all_data(state: St<'_>, confirm: String) -> ApiResult<Value> {
    if confirm != "CLEAR_ALL_DATA" { return Err(ApiError::validation("需要确认字符串 CLEAR_ALL_DATA")); }
    let mut conn = conn_of(&state)?;
    let tx = conn.transaction()?;
    for table in ["examples", "word_surfaces", "words", "sentences", "item_sources", "sources", "review_logs", "reviews", "items", "sessions", "day_counters", "ai_memory_cache", "ai_usage", "mutation_log", "settings"] {
        tx.execute(&format!("DELETE FROM {table}"), [])?;
    }
    tx.execute("DELETE FROM sqlite_sequence", []).ok();
    tx.commit()?;
    let seq = repo::bump_snapshot_seq(&conn)?;
    Ok(json!({ "cleared": true, "snapshotSeq": seq }))
}

#[tauri::command]
pub fn list_clients(state: St<'_>) -> ApiResult<Value> {
    api::pairing_status(&state)
}

#[tauri::command]
pub fn revoke_client(state: St<'_>, client_id: String) -> ApiResult<Value> {
    let conn = conn_of(&state)?;
    let now = now_iso();
    let n = conn.execute("UPDATE paired_clients SET revoked_at=?2 WHERE id=?1 AND revoked_at IS NULL", params![client_id, now])?;
    if n == 0 { return Err(repo::err_not_found("已配对客户端")); }
    Ok(json!({ "revoked": true, "clientId": client_id }))
}

#[tauri::command]
pub fn generate_pair_code(state: St<'_>) -> ApiResult<Value> {
    api::generate_pair_code(&state)
}

#[tauri::command]
pub fn get_pairing_status(state: St<'_>) -> ApiResult<Value> {
    let conn = conn_of(&state)?;
    let mut base = api::pairing_status(&state)?;
    let code_row: Option<(String, Option<String>)> = conn.query_row("SELECT value_hash, expires_at FROM app_secrets WHERE name='pair_code'", [], |r| Ok((r.get(0)?, r.get(1)?))).optional()?;
    base["hasPendingCode"] = json!(code_row.is_some());
    base["pendingCodeExpiresAt"] = json!(code_row.and_then(|(_, e)| e));
    base["port"] = json!(state.port());
    Ok(base)
}

#[tauri::command]
pub fn get_stats(state: St<'_>) -> ApiResult<Value> {
    let conn = conn_of(&state)?;
    services::stats_overview(&state, &conn)
}

#[tauri::command]
pub fn get_pack_info(state: St<'_>) -> ApiResult<Value> {
    let lv = &state.packs.levels;
    Ok(json!({
        "version": lv.pack_version,
        "schemaVersion": lv.schema_version,
        "contentHash": crate::packs::PackBundle::manifest_hash(),
        "levels": lv.levels,
        "promptVersions": {
            "wordMeaning": state.packs.prompts.word_meaning.prompt_version,
            "sentenceStructure": state.packs.prompts.sentence_structure.prompt_version,
        },
        "source": "embedded",
    }))
}

#[tauri::command]
pub fn list_trash(state: St<'_>) -> ApiResult<Value> {
    let conn = conn_of(&state)?;
    let items = services::list_trash(&conn)?;
    Ok(json!({ "items": items }))
}

#[tauri::command]
pub fn restore_item(state: St<'_>, item_id: i64) -> ApiResult<Value> {
    let conn = conn_of(&state)?;
    let now = now_iso();
    services::restore_item(&conn, item_id, &now)?;
    repo::bump_snapshot_seq(&conn)?;
    Ok(json!({ "restored": true, "itemId": item_id }))
}

#[tauri::command]
pub fn purge_item(state: St<'_>, item_id: i64) -> ApiResult<Value> {
    let conn = conn_of(&state)?;
    services::purge_item(&conn, item_id)?;
    repo::bump_snapshot_seq(&conn)?;
    Ok(json!({ "purged": true, "itemId": item_id }))
}

#[tauri::command]
pub fn maintenance_purge_trash(state: St<'_>) -> ApiResult<Value> {
    let conn = conn_of(&state)?;
    let removed = services::maintenance_purge_trash(&conn)?;
    Ok(json!({ "removed": removed }))
}

#[tauri::command]
pub fn list_cleanup(state: St<'_>) -> ApiResult<Value> {
    let conn = conn_of(&state)?;
    let now = now_iso();
    let removed = services::list_cleanup(&conn, &now)?;
    Ok(json!({ "removed": removed }))
}
// ───────────────────────── 测试（T01 回归矩阵 + T10 幂等回放） ─────────────────────────
#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::init_memory_pool;
    use crate::services;
    use crate::state::AppState;
    use std::path::PathBuf;

    const NOW: &str = "2026-12-17T10:00:00+08:00";
    const EARLIER: &str = "2026-12-17T09:00:00+08:00";
    const TODAY: &str = "2026-12-17";
    const TOMORROW: &str = "2026-12-18";

    fn insert_word(
        conn: &Connection,
        lemma: &str,
        meaning: &str,
        status: &str,
        state: &str,
        due_day: Option<&str>,
        stubborn: bool,
        deleted_at: Option<&str>,
        updated_at: &str,
    ) -> i64 {
        conn.execute(
            "INSERT INTO items(kind, word_kind, status, lang, created_at, updated_at, deleted_at) VALUES('word','word',?1,'en',?2,?2,?3)",
            params![status, updated_at, deleted_at],
        ).unwrap();
        let id = conn.last_insert_rowid();
        conn.execute(
            "INSERT INTO words(item_id, lemma, lemma_lower, meaning_primary, meaning_source) VALUES(?1,?2,?3,?4,'data_pack')",
            params![id, lemma, lemma.to_lowercase(), meaning],
        ).unwrap();
        conn.execute(
            "INSERT INTO reviews(item_id, state, due_day, stubborn) VALUES(?1,?2,?3,?4)",
            params![id, state, due_day, stubborn as i64],
        ).unwrap();
        id
    }

    fn insert_sentence(
        conn: &Connection,
        text: &str,
        translation: Option<&str>,
        status: &str,
        state: &str,
        due_day: Option<&str>,
        deleted_at: Option<&str>,
        updated_at: &str,
    ) -> i64 {
        conn.execute(
            "INSERT INTO items(kind, status, lang, created_at, updated_at, deleted_at) VALUES('sentence',?1,'en',?2,?2,?3)",
            params![status, updated_at, deleted_at],
        ).unwrap();
        let id = conn.last_insert_rowid();
        let hash = crate::db::sha256_hex(&format!("{}-{}", text, id));
        conn.execute(
            "INSERT INTO sentences(item_id, text, norm_hash, translation) VALUES(?1,?2,?3,?4)",
            params![id, text, hash, translation],
        ).unwrap();
        conn.execute(
            "INSERT INTO reviews(item_id, state, due_day) VALUES(?1,?2,?3)",
            params![id, state, due_day],
        ).unwrap();
        id
    }

    fn seed() -> r2d2::PooledConnection<r2d2_sqlite::SqliteConnectionManager> {
        let pool = init_memory_pool().unwrap();
        let conn = pool.get().unwrap();
        // 4 个 active 词 + 2 个回收站词
        insert_word(&conn, "intersection", "交叉", "active", "learning", Some(TODAY), false, None, NOW);
        insert_word(&conn, "interfere", "干预", "active", "review", Some(TOMORROW), true, None, EARLIER);
        insert_word(&conn, "fantastic", "极好的", "active", "new", None, false, None, EARLIER);
        insert_word(&conn, "cross", "交叉路口", "active", "mastered", None, false, None, EARLIER);
        insert_word(&conn, "zombie", "僵尸", "trashed", "new", None, false, Some(NOW), NOW);
        insert_word(&conn, "anchor", "锚", "trashed", "new", None, false, Some("2026-12-16T08:00:00+08:00"), EARLIER);
        // 2 个 active 难句 + 1 个回收站难句
        insert_sentence(&conn, "The intersection of these ideas matters.", None, "active", "learning", Some(TODAY), None, NOW);
        insert_sentence(&conn, "A beautiful sentence.", Some("交叉的翻译"), "active", "review", None, None, EARLIER);
        insert_sentence(&conn, "Trashed sentence.", None, "trashed", "new", None, Some(NOW), NOW);
        conn
    }

    /// 手工推演的期望 total（不依赖被测代码）
    fn expected_total(kind: &str, filter: &str, search: &str) -> i64 {
        let s = search.trim().to_lowercase();
        if filter == "bogus" { return 0; }
        let words = |f: &str, q: &str| -> i64 {
            // 活跃词：w1 intersection/交叉(learning,due今日) w2 interfere/干预(review,顽固)
            //        w3 fantastic/极好的(new) w4 cross/交叉路口(mastered)；回收站词不参与
            let base: i64 = match f {
                "all" => 4, "trash" => 2, "due" => 1, "learning" => 1, "review" => 1,
                "mastered" => 1, "new" => 1, "suspended" => 0, "stubborn" => 1, _ => 0,
            };
            let scoped: i64 = match f {
                "all" => match q {
                    "" => 4, "inter" => 2, "交叉" => 2, _ => 0,
                },
                "due" => match q { "inter" => 1, "交叉" => 1, "" => 1, _ => 0 },
                "learning" => match q { "inter" => 1, "交叉" => 1, "" => 1, _ => 0 },
                "review" => match q { "inter" => 1, "" => 1, _ => 0 },
                "new" => match q { "" => 1, _ => 0 },
                "mastered" => match q { "交叉" => 1, "" => 1, _ => 0 },
                "stubborn" => match q { "inter" => 1, "" => 1, _ => 0 },
                _ => 0,
            };
            if q.is_empty() { base } else { scoped }
        };
        let sentences = |f: &str, q: &str| -> i64 {
            // 活跃句：s1 "The intersection..."(learning,due今日,无译文) s2 "A beautiful sentence."(review,译文含交叉)
            let base: i64 = match f {
                "all" => 2, "trash" => 1, "due" => 1, "learning" => 1, "review" => 1,
                "mastered" => 0, "new" => 0, "suspended" => 0, "stubborn" => 0, _ => 0,
            };
            let scoped: i64 = match f {
                "all" => match q { "inter" => 1, "交叉" => 1, "" => 2, _ => 0 },
                "due" => match q { "inter" => 1, "" => 1, _ => 0 },
                "learning" => match q { "inter" => 1, "" => 1, _ => 0 },
                "review" => match q { "交叉" => 1, "" => 1, _ => 0 },
                _ => 0,
            };
            if q.is_empty() { base } else { scoped }
        };
        if kind == "words" { words(filter, if s.is_empty() { "" } else { &s }) } else { sentences(filter, if s.is_empty() { "" } else { &s }) }
    }

    #[test]
    fn list_matrix_all_filter_search_paging_combinations() {
        let conn = seed();
        let today = TODAY;
        let filters = ["all", "trash", "due", "learning", "review", "mastered", "new", "suspended", "stubborn", "bogus"];
        let searches = ["", "   ", "inter", "交叉"];
        let pages = [(50i64, 0i64), (1, 2)];
        let mut ran = 0;
        for kind in ["words", "sentences"] {
            for filter in filters {
                for search in &searches {
                    for (limit, offset) in pages {
                        ran += 1;
                        let res = if kind == "words" {
                            list_words_inner(&conn, filter, search, limit, offset, today)
                        } else {
                            list_sentences_inner(&conn, filter, search, limit, offset, today)
                        };
                        if filter == "bogus" {
                            assert!(res.is_err(), "{kind}/{filter}/{search} 应返回校验错误");
                            continue;
                        }
                        let v = res.unwrap_or_else(|e| panic!("{kind}/{filter}/{search} 意外失败：{e:?}"));
                        let expected = expected_total(kind, filter, search);
                        assert_eq!(v["total"].as_i64().unwrap(), expected, "{kind}/{filter}/{search} total 不符");
                        let items_len = v["items"].as_array().unwrap().len() as i64;
                        let capped = if expected - offset > 0 { (expected - offset).min(limit) } else { 0 };
                        assert_eq!(items_len, capped, "{kind}/{filter}/{search} items.len 不符");
                        assert!(items_len <= limit);
                    }
                }
            }
        }
        // 矩阵规模：2 实体 × 10 filter × 4 search × 2 分页 = 160
        assert_eq!(ran, 160);
    }

    #[test]
    fn list_search_is_case_insensitive_and_trims() {
        let conn = seed();
        // (输入 search, 等价的规范化 search)
        for kind in ["words", "sentences"] {
            for (probe, norm) in [("inter", "inter"), ("INTER", "inter"), (" Inter ", "inter"), ("   ", "")] {
                let (a, b) = if kind == "words" {
                    (list_words_inner(&conn, "all", probe, 50, 0, TODAY).unwrap(), list_words_inner(&conn, "all", norm, 50, 0, TODAY).unwrap())
                } else {
                    (list_sentences_inner(&conn, "all", probe, 50, 0, TODAY).unwrap(), list_sentences_inner(&conn, "all", norm, 50, 0, TODAY).unwrap())
                };
                assert_eq!(a["total"], b["total"], "{kind} search={probe:?} 应等价于 {norm:?}");
            }
        }
    }

    #[test]
    fn list_trash_orders_by_deleted_at_desc() {
        let conn = seed();
        let v = list_words_inner(&conn, "trash", "", 50, 0, TODAY).unwrap();
        let items = v["items"].as_array().unwrap();
        assert_eq!(items.len(), 2);
        assert_eq!(items[0]["lemma"].as_str().unwrap(), "zombie", "回收站应按 deleted_at 倒序");
        assert_eq!(items[1]["lemma"].as_str().unwrap(), "anchor");
    }

    #[test]
    fn build_list_where_uses_named_placeholders_only() {
        let q = build_list_where("words", "due", "inter").unwrap();
        assert!(q.sql.contains(":today") && q.sql.contains(":like"));
        assert!(!q.sql.contains("?1") && !q.sql.contains("?2") && !q.sql.contains("?3"));
        let q2 = build_list_where("sentences", "learning", "").unwrap();
        assert!(q2.sql.contains(":filter") && !q2.sql.contains(":like"));
        assert!(q2.like == "%%");
        assert!(build_list_where("words", "nope", "").is_err());
    }

    #[test]
    fn mutation_replay_is_idempotent_and_deduped() {
        let pool = init_memory_pool().unwrap();
        let state = AppState::new(
            pool,
            PathBuf::from(".tmp/test-data"),
            PathBuf::from(".tmp/test-logs"),
            crate::packs::PackBundle::load().unwrap(),
        );
        let payload = json!({
            "lemma": "intersection",
            "surface": "Intersection",
            "kind": "word",
            "level": "L2",
            "concept": { "phonetic": null, "pos": "n.", "meaningZh": "交叉", "meaningSource": "data_pack" },
            "example": { "sentenceText": "The intersection of these ideas matters.", "highlightSurface": "intersection" },
            "source": { "url": "https://example.com/a", "title": null, "siteDomain": "example.com", "siteKey": "example.com" }
        });
        let r1 = services::apply_mutation(&state, "client-test", "mut-word-1", "word.add", &payload);
        assert!(r1["ok"].as_bool().unwrap(), "首次写入失败：{r1}");
        assert_eq!(r1["data"]["wasCreated"], json!(true));
        let c1: i64 = state.pool.get().unwrap()
            .query_row("SELECT COUNT(*) FROM items WHERE kind='word' AND status='active'", [], |r| r.get(0)).unwrap();
        // 同一 mutationId 重放：返回存储结果，不新增行
        let r2 = services::apply_mutation(&state, "client-test", "mut-word-1", "word.add", &payload);
        assert!(r2["ok"].as_bool().unwrap());
        assert_eq!(r1["data"].to_string(), r2["data"].to_string(), "重放应返回首次结果");
        let c2: i64 = state.pool.get().unwrap()
            .query_row("SELECT COUNT(*) FROM items WHERE kind='word' AND status='active'", [], |r| r.get(0)).unwrap();
        assert_eq!(c1, c2, "同 mutationId 重放不得新增行");
        // 不同 mutationId、相同内容：业务唯一索引去重（deduped），不新增行
        let r3 = services::apply_mutation(&state, "client-test", "mut-word-2", "word.add", &payload);
        assert!(r3["ok"].as_bool().unwrap(), "内容去重失败：{r3}");
        assert_eq!(r3["data"]["deduped"], json!(true));
        let c3: i64 = state.pool.get().unwrap()
            .query_row("SELECT COUNT(*) FROM items WHERE kind='word' AND status='active'", [], |r| r.get(0)).unwrap();
        assert_eq!(c1, c3, "内容去重不得新增行");
        let meaning: Option<String> = state.pool.get().unwrap()
            .query_row("SELECT meaning_primary FROM words WHERE lemma_lower='intersection'", [], |r| r.get(0)).unwrap();
        assert_eq!(meaning.as_deref(), Some("交叉"), "data_pack 释义应随 concept 写入 meaning_primary");
    }

    #[test]
    fn sentence_replay_is_idempotent_via_norm_hash() {
        let pool = init_memory_pool().unwrap();
        let state = AppState::new(
            pool,
            PathBuf::from(".tmp/test-data"),
            PathBuf::from(".tmp/test-logs"),
            crate::packs::PackBundle::load().unwrap(),
        );
        let payload = json!({
            "text": "The intersection of these ideas matters.",
            "translation": null,
            "translationSource": null,
            "translationLang": "zh-CN",
            "level": "L2",
            "structure": null,
            "structureStatus": "none",
            "source": { "url": "https://example.com/a", "title": null, "siteDomain": "example.com", "siteKey": "example.com" }
        });
        let r1 = services::apply_mutation(&state, "client-test", "mut-sent-1", "sentence.add", &payload);
        assert!(r1["ok"].as_bool().unwrap(), "首次收句失败：{r1}");
        assert_eq!(r1["data"]["wasCreated"], json!(true));
        let r2 = services::apply_mutation(&state, "client-test", "mut-sent-1", "sentence.add", &payload);
        assert!(r2["ok"].as_bool().unwrap());
        assert_eq!(r1["data"].to_string(), r2["data"].to_string(), "同 mutationId 重放应返回首次结果");
        let r3 = services::apply_mutation(&state, "client-test", "mut-sent-2", "sentence.add", &payload);
        assert!(r3["ok"].as_bool().unwrap(), "内容去重失败：{r3}");
        assert_eq!(r3["data"]["deduped"], json!(true), "norm_hash 唯一索引应去重");
        let c: i64 = state.pool.get().unwrap()
            .query_row("SELECT COUNT(*) FROM sentences", [], |r| r.get(0)).unwrap();
        assert_eq!(c, 1, "重复收句不得新增行");
    }
}
