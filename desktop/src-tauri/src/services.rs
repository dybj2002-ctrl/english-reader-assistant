use crate::db::{add_days, normalize_sentence, now_iso, sha256_hex, truncate_example};
use crate::error::{ApiError, ApiResult, ER_VALIDATION_FAILED};
use crate::repo::*;
use crate::review::{build_queue_pure, compute_streak, rate, QueueCandidate, QueueEntry, ReviewState};
use crate::state::AppState;
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::HashMap;

#[derive(Clone, Debug, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct ConceptInput {
    pub phonetic: Option<String>,
    pub pos: Option<String>,
    pub meaning_zh: Option<String>,
    pub meaning_source: Option<String>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExampleInput {
    pub sentence_text: String,
    #[serde(default)]
    pub highlight_surface: Option<String>,
    #[serde(default)]
    pub highlight_start: Option<i64>,
    #[serde(default)]
    pub highlight_len: Option<i64>,
    #[serde(default)]
    pub is_truncated: Option<bool>,
    #[serde(default)]
    pub prev_sentence: Option<String>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SourceInputDto {
    pub url: String,
    #[serde(default)]
    pub title: Option<String>,
    #[serde(default)]
    pub site_domain: Option<String>,
    #[serde(default)]
    pub site_key: Option<String>,
}

impl SourceInputDto {
    fn to_repo(&self) -> SourceInput {
        SourceInput {
            url: self.url.clone(), title: self.title.clone(),
            site_domain: self.site_domain.clone().unwrap_or_default(), site_key: self.site_key.clone(),
        }
    }
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WordAddPayload {
    pub lemma: String,
    #[serde(default)]
    pub surface: Option<String>,
    #[serde(default)]
    pub kind: Option<String>,
    #[serde(default)]
    pub level: Option<String>,
    #[serde(default)]
    pub concept: Option<ConceptInput>,
    #[serde(default)]
    pub example: Option<ExampleInput>,
    #[serde(default)]
    pub source: Option<SourceInputDto>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExampleAppendPayload {
    pub lemma: String,
    #[serde(default)]
    pub kind: Option<String>,
    pub example: ExampleInput,
    #[serde(default)]
    pub source: Option<SourceInputDto>,
    #[serde(default)]
    pub concept: Option<ConceptInput>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SentenceAddPayload {
    pub text: String,
    #[serde(default)]
    pub translation: Option<String>,
    #[serde(default)]
    pub translation_source: Option<String>,
    #[serde(default)]
    pub translation_lang: Option<String>,
    #[serde(default)]
    pub prev_sentence: Option<String>,
    #[serde(default)]
    pub level: Option<String>,
    #[serde(default)]
    pub structure: Option<Value>,
    #[serde(default)]
    pub structure_status: Option<String>,
    #[serde(default)]
    pub structure_prompt_version: Option<String>,
    #[serde(default)]
    pub structure_model: Option<String>,
    #[serde(default)]
    pub grammar_tags: Option<Vec<String>>,
    #[serde(default)]
    pub source: Option<SourceInputDto>,
}

fn validate_lemma(lemma: &str) -> ApiResult<String> {
    let l = lemma.trim().to_lowercase();
    if l.is_empty() || l.chars().count() > 80 || l.contains('\n') {
        return Err(ApiError::validation("lemma 非法（为空或超过 80 字符）"));
    }
    Ok(l)
}

fn visible_example_count(conn: &Connection, word_item_id: i64) -> ApiResult<i64> {
    Ok(conn.query_row("SELECT COUNT(*) FROM examples WHERE word_item_id=?1 AND is_hidden=0", [word_item_id], |r| r.get(0))?)
}

fn add_example_inner(
    conn: &Connection, word_item_id: i64, ex: &ExampleInput, source_id: Option<i64>, now: &str, limit: i64,
) -> ApiResult<Value> {
    let norm = normalize_sentence(&ex.sentence_text);
    if norm.is_empty() {
        return Err(ApiError::validation("例句文本为空"));
    }
    let hash = sha256_hex(&norm);
    let existing: Option<(i64, i64)> = conn.query_row(
        "SELECT id, is_hidden FROM examples WHERE word_item_id=?1 AND norm_hash=?2",
        params![word_item_id, hash], |r| Ok((r.get(0)?, r.get(1)?)),
    ).optional()?;
    let total: i64 = conn.query_row("SELECT COUNT(*) FROM examples WHERE word_item_id=?1", [word_item_id], |r| r.get(0))?;
    if let Some((eid, hidden)) = existing {
        if hidden != 0 {
            // 去重命中但此前被隐藏：恢复显示并占用新序号
            conn.execute("UPDATE examples SET is_hidden=0, seq=?2 WHERE id=?1", params![eid, total])?;
        }
        if let Some(sid) = source_id { item_link_source(conn, word_item_id, sid, now)?; }
        return Ok(json!({
            "exampleAdded": false, "deduped": true, "exampleId": eid,
            "exampleCount": total, "visibleExampleCount": visible_example_count(conn, word_item_id)?, "overflow": false
        }));
    }
    if total >= limit {
        return Ok(json!({
            "exampleAdded": false, "deduped": false, "exampleCount": total,
            "visibleExampleCount": visible_example_count(conn, word_item_id)?, "overflow": true
        }));
    }
    let (text, auto_truncated) = truncate_example(&ex.sentence_text, 200);
    let is_truncated = ex.is_truncated.unwrap_or(false) || auto_truncated;
    conn.execute(
        "INSERT INTO examples(word_item_id, sentence_text, norm_hash, highlight_surface, highlight_start, highlight_len, is_truncated, is_hidden, seq, source_id, captured_at, created_at) VALUES(?1,?2,?3,?4,?5,?6,?7,0,?8,?9,?10,?10)",
        params![word_item_id, text, hash, ex.highlight_surface, ex.highlight_start, ex.highlight_len, is_truncated as i64, total, source_id, now],
    )?;
    let eid = conn.last_insert_rowid();
    if let Some(sid) = source_id { item_link_source(conn, word_item_id, sid, now)?; }
    Ok(json!({
        "exampleAdded": true, "deduped": false, "exampleId": eid,
        "exampleCount": total + 1, "visibleExampleCount": visible_example_count(conn, word_item_id)?, "overflow": false
    }))
}

pub fn add_word(conn: &mut Connection, p: &WordAddPayload, now: &str) -> ApiResult<Value> {
    let lemma_lower = validate_lemma(&p.lemma)?;
    let word_kind = match p.kind.as_deref() { Some("phrase") => "phrase", _ => "word" };
    let limit = DEFAULT_EXAMPLE_LIMIT.with(|l| l.get());
    let tx = conn.transaction()?;
    let existing: Option<i64> = tx.query_row(
        "SELECT w.item_id FROM words w JOIN items i ON i.id=w.item_id WHERE w.lemma_lower=?1 AND w.word_kind=?2 AND i.status='active'",
        params![lemma_lower, word_kind], |r| r.get(0),
    ).optional()?;

    if let Some(item_id) = existing {
        // 已存在：追加例句（去重/上限规则）
        let mut ex_result = json!({ "exampleAdded": false, "deduped": false, "overflow": false });
        if let Some(ex) = &p.example {
            let sid = match &p.source { Some(s) if !s.url.trim().is_empty() => Some(source_upsert(&tx, &s.to_repo(), now)?), _ => None };
            ex_result = add_example_inner(&tx, item_id, ex, sid, now, limit)?;
            if ex_result["exampleAdded"].as_bool() == Some(true) || ex_result["deduped"].as_bool() == Some(true) {
                touch_item(&tx, item_id, now)?;
            }
        }
        if let Some(surface) = &p.surface {
            let s = surface.trim();
            if !s.is_empty() {
                let _ = tx.execute("INSERT OR IGNORE INTO word_surfaces(word_item_id, surface) VALUES(?1,?2)", params![item_id, s.to_lowercase()]);
            }
        }
        if let Some(src) = &p.source {
            if !src.url.trim().is_empty() {
                let sid = source_upsert(&tx, &src.to_repo(), now)?;
                item_link_source(&tx, item_id, sid, now)?;
            }
        }
        let changed = ex_result["exampleAdded"].as_bool() == Some(true);
        if changed { bump_snapshot_seq(&tx)?; }
        let example_count: i64 = tx.query_row("SELECT COUNT(*) FROM examples WHERE word_item_id=?1", [item_id], |r| r.get(0))?;
        tx.commit()?;
        let mut out = json!({
            "itemId": item_id, "wasCreated": false, "deduped": true, "exampleCount": example_count,
            "visibleExampleCount": ex_result["visibleExampleCount"].clone(), "meaningApplied": false,
        });
        if let Some(obj) = out.as_object_mut() {
            for k in ["exampleAdded", "deduped", "overflow", "exampleId"] {
                if let Some(v) = ex_result.get(k) { obj.insert(k.to_string(), v.clone()); }
            }
        }
        return Ok(out);
    }

    let surface = p.surface.clone().unwrap_or_else(|| p.lemma.clone());
    let origin = if surface.trim().is_empty() { "manual" } else { "web" };
    tx.execute(
        "INSERT INTO items(kind, word_kind, status, lang, created_at, updated_at) VALUES('word', ?1, 'active', 'en', ?2, ?2)",
        params![word_kind, now],
    )?;
    let item_id = tx.last_insert_rowid();
    let (phonetic, pos, meaning, meaning_source, edited) = match &p.concept {
        Some(c) => {
            let ms = validate_meaning_source(c.meaning_source.as_deref().unwrap_or("none"));
            (c.phonetic.clone(), c.pos.clone(), c.meaning_zh.clone().filter(|s| !s.trim().is_empty()), ms, if ms == "manual" { 1 } else { 0 })
        }
        None => (None, None, None, "none", 0),
    };
    tx.execute(
        "INSERT INTO words(item_id, lemma, lemma_lower, phonetic, pos, meaning_primary, meaning_alt_json, meaning_source, meaning_edited_by_user, level_at_capture, origin) VALUES(?1,?2,?3,?4,?5,?6,'[]',?7,?8,?9,?10)",
        params![item_id, p.lemma.trim(), lemma_lower, phonetic, pos, meaning, meaning_source, edited, p.level, origin],
    )?;
    review_ensure(&tx, item_id)?;
    if !surface.trim().is_empty() {
        let _ = tx.execute("INSERT OR IGNORE INTO word_surfaces(word_item_id, surface) VALUES(?1,?2)", params![item_id, surface.trim().to_lowercase()]);
    }
    let sid = match &p.source { Some(s) if !s.url.trim().is_empty() => Some(source_upsert(&tx, &s.to_repo(), now)?), _ => None };
    if let Some(sid) = sid { item_link_source(&tx, item_id, sid, now)?; }
    let mut ex_result = json!({ "exampleAdded": false, "deduped": false, "overflow": false });
    if let Some(ex) = &p.example {
        ex_result = add_example_inner(&tx, item_id, ex, sid, now, limit)?;
    }
    bump_snapshot_seq(&tx)?;
    tx.commit()?;
    let example_count: i64 = conn.query_row("SELECT COUNT(*) FROM examples WHERE word_item_id=?1", [item_id], |r| r.get(0))?;
    let mut out = json!({
        "itemId": item_id, "wasCreated": true, "deduped": false, "exampleCount": example_count,
        "visibleExampleCount": ex_result["visibleExampleCount"].clone(),
        "meaningApplied": meaning.is_some(),
    });
    if let Some(obj) = out.as_object_mut() {
        for k in ["exampleAdded", "overflow"] {
            if let Some(v) = ex_result.get(k) { obj.insert(k.to_string(), v.clone()); }
        }
    }
    Ok(out)
}

pub fn append_example(conn: &mut Connection, p: &ExampleAppendPayload, now: &str) -> ApiResult<Value> {
    let wp = WordAddPayload {
        lemma: p.lemma.clone(), surface: None, kind: p.kind.clone(), level: None,
        concept: p.concept.clone(), example: Some(p.example.clone()), source: p.source.clone(),
    };
    let res = add_word(conn, &wp, now)?;
    // 目标词不存在时 add_word 会新建词（last-write 可接受）；若已存在则追加例句
    Ok(res)
}

pub fn add_sentence(conn: &mut Connection, p: &SentenceAddPayload, now: &str) -> ApiResult<Value> {
    let text = p.text.trim().to_string();
    if text.is_empty() || text.chars().count() > 2000 {
        return Err(ApiError::validation("句子文本为空或超过 2000 字符"));
    }
    let norm = normalize_sentence(&text);
    let hash = sha256_hex(&norm);
    let tx = conn.transaction()?;
    let existing: Option<i64> = tx.query_row("SELECT item_id FROM sentences WHERE norm_hash=?1", [&hash], |r| r.get(0)).optional()?;
    if let Some(item_id) = existing {
        let status: String = tx.query_row("SELECT status FROM items WHERE id=?1", [item_id], |r| r.get(0))?;
        if status == "trashed" {
            tx.execute("UPDATE items SET status='active', deleted_at=NULL, updated_at=?2 WHERE id=?1", params![item_id, now])?;
            if let Some(src) = &p.source {
                if !src.url.trim().is_empty() {
                    let sid = source_upsert(&tx, &src.to_repo(), now)?;
                    item_link_source(&tx, item_id, sid, now)?;
                }
            }
            bump_snapshot_seq(&tx)?;
        }
        tx.commit()?;
        return Ok(json!({ "itemId": item_id, "wasCreated": false, "deduped": true, "structureStatus": "skipped" }));
    }
    let src_id = match &p.source { Some(s) if !s.url.trim().is_empty() => Some(source_upsert(&tx, &s.to_repo(), now)?), _ => None };
    tx.execute("INSERT INTO items(kind, status, lang, created_at, updated_at) VALUES('sentence','active','en',?1,?1)", [now])?;
    let item_id = tx.last_insert_rowid();
    let structure_status = match p.structure.as_ref() {
        Some(_) => "done",
        None => match p.structure_status.as_deref() {
            Some(s @ ("none" | "pending" | "done" | "failed" | "degraded")) => s,
            _ => "none",
        },
    };
    let structure_json = p.structure.as_ref().filter(|v| !v.is_null()).map(|v| v.to_string());
    tx.execute(
        "INSERT INTO sentences(item_id, text, norm_hash, translation, translation_lang, translation_source, structure_json, structure_status, structure_prompt_version, structure_model, grammar_tags_json, prev_sentence, level_at_capture) VALUES(?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13)",
        params![item_id, text, hash, p.translation, p.translation_lang.as_deref().unwrap_or("zh-CN"), p.translation_source, structure_json, structure_status, p.structure_prompt_version, p.structure_model, serde_json::to_string(&p.grammar_tags.clone().unwrap_or_default()).unwrap_or_else(|_| "[]".into()), p.prev_sentence, p.level],
    )?;
    review_ensure(&tx, item_id)?;
    if let Some(sid) = src_id { item_link_source(&tx, item_id, sid, now)?; }
    bump_snapshot_seq(&tx)?;
    tx.commit()?;
    Ok(json!({ "itemId": item_id, "wasCreated": true, "deduped": false, "structureStatus": structure_status }))
}

pub fn undo_mutation(conn: &mut Connection, target_mutation_id: &str, now: &str) -> ApiResult<Value> {
    let raw: Option<String> = conn.query_row("SELECT result_json FROM mutation_log WHERE mutation_id=?1", [target_mutation_id], |r| r.get(0)).optional()?;
    let raw = raw.ok_or_else(|| ApiError::not_found("目标操作记录不存在，无法撤销"))?;
    let data: Value = serde_json::from_str(&raw).unwrap_or(Value::Null);
    let op: Option<String> = conn.query_row("SELECT op FROM mutation_log WHERE mutation_id=?1", [target_mutation_id], |r| r.get(0)).optional()?;
    let tx = conn.transaction()?;
    if op.as_deref() == Some("example.append") || op.as_deref() == Some("word.add") {
        if let Some(eid) = data.get("exampleId").and_then(|v| v.as_i64()) {
            if data.get("exampleAdded").and_then(|v| v.as_bool()) == Some(true) {
                tx.execute("DELETE FROM examples WHERE id=?1", [eid])?;
                if let Some(item_id) = data.get("itemId").and_then(|v| v.as_i64()) {
                    touch_item(&tx, item_id, now)?;
                }
                bump_snapshot_seq(&tx)?;
                tx.commit()?;
                return Ok(json!({ "undone": "example", "itemId": data.get("itemId") }));
            }
        }
        if op.as_deref() == Some("word.add") && data.get("wasCreated").and_then(|v| v.as_bool()) == Some(true) {
            if let Some(item_id) = data.get("itemId").and_then(|v| v.as_i64()) {
                tx.execute("UPDATE items SET status='trashed', deleted_at=?2, updated_at=?2 WHERE id=?1", params![item_id, now])?;
                bump_snapshot_seq(&tx)?;
                tx.commit()?;
                return Ok(json!({ "undone": "word", "itemId": item_id }));
            }
        }
    }
    if op.as_deref() == Some("sentence.add") {
        if data.get("wasCreated").and_then(|v| v.as_bool()) == Some(true) {
            if let Some(item_id) = data.get("itemId").and_then(|v| v.as_i64()) {
                tx.execute("UPDATE items SET status='trashed', deleted_at=?2, updated_at=?2 WHERE id=?1", params![item_id, now])?;
                bump_snapshot_seq(&tx)?;
                tx.commit()?;
                return Ok(json!({ "undone": "sentence", "itemId": item_id }));
            }
        }
    }
    tx.commit()?;
    Ok(json!({ "undone": "noop", "reason": "该操作不可撤销或已被撤销" }))
}

pub fn apply_mutation(state: &AppState, client_id: &str, mutation_id: &str, op: &str, payload: &Value) -> Value {
    // 幂等：同一 mutationId 重放时返回存储结果
    let conn = match state.pool.get() {
        Ok(c) => c,
        Err(e) => return json!({ "mutationId": mutation_id, "ok": false, "code": "ER-1015", "message": e.to_string() }),
    };
    if let Ok(Some(raw)) = conn.query_row("SELECT result_json FROM mutation_log WHERE mutation_id=?1", [mutation_id], |r| r.get::<_, String>(0)).optional() {
        let data: Value = serde_json::from_str(&raw).unwrap_or(Value::Null);
        return json!({ "mutationId": mutation_id, "ok": true, "code": "ER-0000", "data": data });
    }
    let now = now_iso();
    let mut conn = conn;
    let started = std::time::Instant::now();
    let result: ApiResult<Value> = match op {
        "word.add" => serde_json::from_value::<WordAddPayload>(payload.clone()).map_err(|e| ApiError::validation(format!("载荷非法：{e}")))
            .and_then(|p| add_word(&mut conn, &p, &now)),
        "example.append" => serde_json::from_value::<ExampleAppendPayload>(payload.clone()).map_err(|e| ApiError::validation(format!("载荷非法：{e}")))
            .and_then(|p| append_example(&mut conn, &p, &now)),
        "sentence.add" => serde_json::from_value::<SentenceAddPayload>(payload.clone()).map_err(|e| ApiError::validation(format!("载荷非法：{e}")))
            .and_then(|p| add_sentence(&mut conn, &p, &now)),
        "undo" => {
            let target = payload.get("targetMutationId").and_then(|v| v.as_str()).unwrap_or("");
            if target.is_empty() { Err(ApiError::validation("缺少 targetMutationId")) } else { undo_mutation(&mut conn, target, &now) }
        }
        "setting.set" => {
            let key = payload.get("key").and_then(|v| v.as_str()).unwrap_or("");
            let value = payload.get("value").cloned().unwrap_or(Value::Null);
            if !["level.current", "annotation.density", "annotation.boldMode"].contains(&key) {
                Err(ApiError::new(ER_VALIDATION_FAILED, "该设置项不允许由扩展修改"))
            } else {
                let valid = match key {
                    "level.current" => matches!(value.as_str(), Some("L0" | "L1" | "L2" | "L3" | "L4" | "L5")),
                    "annotation.density" => matches!(value.as_str(), Some("light" | "standard" | "strong")),
                    "annotation.boldMode" => matches!(value.as_str(), Some("visual" | "weight")),
                    _ => false,
                };
                if !valid { Err(ApiError::validation("设置值非法")) } else {
                    (|| -> ApiResult<Value> {
                        setting_set(&conn, key, &value)?;
                        bump_snapshot_seq(&conn)?;
                        Ok(json!({ "key": key, "value": value }))
                    })()
                }
            }
        }
        _ => Err(ApiError::validation(format!("未知 mutation op：{op}"))),
    };
    let ms = started.elapsed().as_millis() as i64;
    let _ = ms;
    match result {
        Ok(data) => {
            let _ = conn.execute(
                "INSERT OR IGNORE INTO mutation_log(mutation_id, op, client_id, applied_at, result_json) VALUES(?1,?2,?3,?4,?5)",
                params![mutation_id, op, client_id, now, data.to_string()],
            );
            json!({ "mutationId": mutation_id, "ok": true, "code": "ER-0000", "data": data })
        }
        Err(e) => json!({ "mutationId": mutation_id, "ok": false, "code": e.code, "message": e.message }),
    }
}

// ───────────────────────── 复习 / 队列 / 会话 ─────────────────────────

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct QueueItemView {
    pub item_id: i64,
    pub queue: String,
    pub kind: String,
    pub title: String,
}

fn effective_quotas(conn: &Connection) -> (i64, i64, i64, i64, i64) {
    let new_words = setting_get_i64(conn, "review.newWordsPerDay", 15).clamp(0, 200);
    let review_words = setting_get_i64(conn, "review.reviewWordsPerDay", 80).clamp(0, 500);
    let new_sentences = setting_get_i64(conn, "review.newSentencesPerDay", 3).clamp(0, 50);
    let review_sentences = setting_get_i64(conn, "review.reviewSentencesPerDay", 10).clamp(0, 100);
    let probes = setting_get_i64(conn, "review.masteredProbesPerDay", 5).clamp(0, 50);
    (new_words, review_words, new_sentences, review_sentences, probes)
}

pub fn load_candidates(conn: &Connection) -> ApiResult<Vec<QueueCandidate>> {
    let mut out = Vec::new();
    let mut stmt = conn.prepare(
        "SELECT i.id, i.kind, r.state, r.due_day, r.stubborn, r.mastery, r.step_index, i.created_at, r.probe_index, r.loop_pending
         FROM items i JOIN reviews r ON r.item_id=i.id WHERE i.status='active'",
    )?;
    let rows = stmt.query_map([], |r| Ok(QueueCandidate {
        id: r.get(0)?, kind: r.get(1)?, state: r.get(2)?, due_day: r.get(3)?, stubborn: r.get::<_, i64>(4)? != 0,
        mastery: r.get(5)?, step_index: r.get(6)?, created_at: r.get(7)?, probe_index: r.get(8)?, loop_pending: r.get::<_, i64>(9)? != 0,
    }))?;
    for row in rows { out.push(row?); }
    Ok(out)
}

pub fn compute_queue(state: &AppState, conn: &Connection, today: &str) -> ApiResult<Vec<QueueEntry>> {
    let counters = counters_for_day(conn, today)?;
    let (nw, rw, ns, rs, probes) = effective_quotas(conn);
    let mut quotas = HashMap::new();
    quotas.insert("newWords".to_string(), nw);
    quotas.insert("reviewWords".to_string(), rw);
    quotas.insert("newSentences".to_string(), ns);
    quotas.insert("reviewSentences".to_string(), rs);
    let candidates = load_candidates(conn)?;
    Ok(build_queue_pure(today, &counters, &quotas, probes, &candidates))
}

fn queue_titles(conn: &Connection, entries: &[QueueEntry]) -> ApiResult<Vec<QueueItemView>> {
    let mut out = Vec::with_capacity(entries.len());
    for e in entries {
        let kind: String = conn.query_row("SELECT kind FROM items WHERE id=?1", [e.id], |r| r.get(0)).optional()?.unwrap_or_else(|| "word".into());
        let title: String = if kind == "word" {
            conn.query_row("SELECT lemma FROM words WHERE item_id=?1", [e.id], |r| r.get::<_, String>(0)).optional()?.unwrap_or_default()
        } else {
            let t: String = conn.query_row("SELECT text FROM sentences WHERE item_id=?1", [e.id], |r| r.get::<_, String>(0)).optional()?.unwrap_or_default();
            let chars: Vec<char> = t.chars().collect();
            if chars.len() > 90 { format!("{}…", chars[..90].iter().collect::<String>()) } else { t }
        };
        out.push(QueueItemView { item_id: e.id, queue: e.queue.clone(), kind, title });
    }
    Ok(out)
}

fn get_active_session(conn: &Connection, today: &str) -> ApiResult<Option<Value>> {
    let row = conn.query_row(
        "SELECT id, kind, day_key, queue_json, cursor, started_at, completed_at FROM sessions WHERE day_key=?1 AND completed_at IS NULL ORDER BY started_at DESC LIMIT 1",
        [today],
        |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?, r.get::<_, String>(2)?, r.get::<_, String>(3)?, r.get::<_, i64>(4)?, r.get::<_, String>(5)?, r.get::<_, Option<String>>(6)?)),
    ).optional()?;
    Ok(row.map(|(id, kind, day_key, queue_json, cursor, started_at, completed_at)| {
        let items: Vec<QueueItemView> = serde_json::from_str(&queue_json).unwrap_or_default();
        json!({ "id": id, "kind": kind, "dayKey": day_key, "cursor": cursor, "total": items.len(), "completedAt": completed_at, "items": items, "startedAt": started_at })
    }))
}

pub fn get_or_create_session(state: &AppState, conn: &Connection, kind: &str) -> ApiResult<Value> {
    let today = today_skewed(conn);
    if let Some(s) = get_active_session(conn, &today)? {
        // 同 kind 或 mixed 兼容；若已有队列直接返回（当天队列在会话创建时固化，符合“队列在开始时固化、当天不变”）
        return Ok(s);
    }
    let entries = compute_queue(state, conn, &today)?;
    let mut views = queue_titles(conn, &entries)?;
    // 分区顺序：review → new → loop（probe 归入 probeQueue 不进入会话）
    views.retain(|v| v.queue != "probe");
    if kind == "words" { views.retain(|v| v.kind == "word"); }
    if kind == "sentences" { views.retain(|v| v.kind == "sentence"); }
    let order = setting_get_str(conn, "review.order", "partition");
    if order == "partition" {
        views.sort_by_key(|v| match v.queue.as_str() { "review" => 0, "new" => 1, "loop" => 2, _ => 3 });
    }
    let id = uuid::Uuid::new_v4().to_string();
    conn.execute(
        "INSERT INTO sessions(id, kind, day_key, queue_json, cursor, started_at) VALUES(?1,?2,?3,?4,0,?5)",
        params![id, kind, today, serde_json::to_string(&views).unwrap_or_else(|_| "[]".into()), now_iso()],
    )?;
    Ok(json!({ "id": id, "kind": kind, "dayKey": today, "cursor": 0, "total": views.len(), "completedAt": Value::Null, "items": views }))
}

pub fn abandon_session(conn: &Connection, session_id: &str) -> ApiResult<()> {
    conn.execute("UPDATE sessions SET completed_at=?2 WHERE id=?1 AND completed_at IS NULL", params![session_id, now_iso()])?;
    Ok(())
}

pub fn rate_item(
    state: &AppState, item_id: i64, rating: &str, queue: &str, session_id: Option<&str>, elapsed_ms: Option<i64>,
) -> ApiResult<Value> {
    if !["again", "hard", "good", "skip"].contains(&rating) { return Err(ApiError::validation("rating 非法")); }
    if !["review", "new", "loop", "probe"].contains(&queue) { return Err(ApiError::validation("queue 非法")); }
    let mut conn = state.pool.get()?;
    let now = now_effective(&conn);
    let today = today_skewed(&conn);
    let tx = conn.transaction()?;
    let prev = review_get(&tx, item_id)?.ok_or_else(|| err_not_found("条目"))?;
    let speed = setting_get_str(&tx, "review.speed", "normal");
    let out = rate(&prev, rating, queue, &today, &now, &state.packs.review_rules, &state.packs.stubborn_rules, &speed);
    review_save(&tx, &out.next)?;

    let kind: String = tx.query_row("SELECT kind FROM items WHERE id=?1 AND status='active'", [item_id], |r| r.get(0)).optional()?.ok_or_else(|| err_not_found("条目"))?;
    let key = match (queue, kind.as_str()) {
        ("review", "word") => Some("review_words"),
        ("review", _) => Some("review_sentences"),
        ("new", "word") => Some("new_words"),
        ("new", _) => Some("new_sentences"),
        ("probe", "word") => Some("probe_words"),
        ("probe", _) => Some("probe_sentences"),
        _ => None,
    };
    if let Some(k) = key {
        if !out.skipped { counter_inc(&tx, &today, k)?; }
    }
    tx.execute(
        "INSERT INTO review_logs(item_id, day_key, queue, rating, counts_for_accuracy, elapsed_ms, day_shift_applied, prev_state_json, next_state_json, reviewed_at) VALUES(?1,?2,?3,?4,?5,?6,0,?7,?8,?9)",
        params![item_id, today, queue, rating, out.counts_for_accuracy as i64, elapsed_ms, serde_json::to_string(&prev).unwrap_or_default(), serde_json::to_string(&out.next).unwrap_or_default(), now],
    )?;
    let mut session_completed = false;
    let mut next_cursor: Option<i64> = None;
    if let Some(sid) = session_id {
        let row: Option<(String, i64)> = tx.query_row("SELECT queue_json, cursor FROM sessions WHERE id=?1 AND completed_at IS NULL", [sid], |r| Ok((r.get(0)?, r.get(1)?))).optional()?;
        if let Some((qjson, cursor)) = row {
            let items: Vec<QueueItemView> = serde_json::from_str(&qjson).unwrap_or_default();
            let new_cursor = cursor + 1;
            let completed = new_cursor >= items.len() as i64;
            tx.execute(
                "UPDATE sessions SET cursor=?2, completed_at=CASE WHEN ?3 THEN ?4 ELSE completed_at END WHERE id=?1",
                params![sid, new_cursor, completed as i64, now],
            )?;
            session_completed = completed;
            next_cursor = Some(new_cursor);
        }
    }
    tx.commit()?;
    let quota = quota_snapshot(state, &conn, &today)?;
    Ok(json!({
        "itemId": item_id,
        "next": out.next,
        "loopToday": out.loop_today,
        "stubbornChanged": out.stubborn_changed,
        "countsForAccuracy": out.counts_for_accuracy,
        "skipped": out.skipped,
        "sessionId": session_id,
        "nextCursor": next_cursor,
        "sessionCompleted": session_completed,
        "quota": quota,
        "snapshotSeq": snapshot_seq(&conn),
    }))
}

pub fn quota_snapshot(state: &AppState, conn: &Connection, today: &str) -> ApiResult<Value> {
    let counters = counters_for_day(conn, today)?;
    let (nw, rw, ns, rs, probes) = effective_quotas(conn);
    let due_review_words: i64 = conn.query_row("SELECT COUNT(*) FROM reviews r JOIN items i ON i.id=r.item_id WHERE i.status='active' AND i.kind='word' AND r.state IN ('learning','review') AND r.due_day IS NOT NULL AND r.due_day<=?1", [today], |r| r.get(0))?;
    let due_review_sentences: i64 = conn.query_row("SELECT COUNT(*) FROM reviews r JOIN items i ON i.id=r.item_id WHERE i.status='active' AND i.kind='sentence' AND r.state IN ('learning','review') AND r.due_day IS NOT NULL AND r.due_day<=?1", [today], |r| r.get(0))?;
    let due_overdue: i64 = conn.query_row("SELECT COUNT(*) FROM reviews r JOIN items i ON i.id=r.item_id WHERE i.status='active' AND r.state IN ('learning','review') AND r.due_day IS NOT NULL AND r.due_day<?1", [today], |r| r.get(0))?;
    let pause_threshold = setting_get_i64(conn, "review.overduePauseThreshold", 300);
    let days: Vec<String> = {
        let mut stmt = conn.prepare("SELECT DISTINCT day_key FROM review_logs WHERE counts_for_accuracy=1 ORDER BY day_key DESC LIMIT 400")?;
        let rows = stmt.query_map([], |r| r.get::<_, String>(0))?;
        let mut v = Vec::new(); for r in rows { v.push(r?); } v
    };
    let streak = compute_streak(&days, today);
    let level = setting_get_str(conn, "level.current", "L2");
    Ok(json!({
        "newWords": { "done": counters.get("new_words").copied().unwrap_or(0), "quota": nw },
        "reviewWords": { "done": counters.get("review_words").copied().unwrap_or(0), "quota": rw },
        "newSentences": { "done": counters.get("new_sentences").copied().unwrap_or(0), "quota": ns },
        "reviewSentences": { "done": counters.get("review_sentences").copied().unwrap_or(0), "quota": rs },
        "probeWords": { "done": counters.get("probe_words").copied().unwrap_or(0), "quota": probes },
        "probeSentences": { "done": counters.get("probe_sentences").copied().unwrap_or(0), "quota": probes },
        "dueReviewWords": due_review_words,
        "dueReviewSentences": due_review_sentences,
        "backlogWords": (due_review_words - rw).max(0),
        "backlogSentences": (due_review_sentences - rs).max(0),
        "streakDays": streak,
        "level": level,
        "pausedOverdue": due_overdue > pause_threshold,
    }))
}

pub fn effective_settings(conn: &Connection) -> ApiResult<Value> {
    let level = setting_get_str(conn, "level.current", "L2");
    let density = setting_get_str(conn, "annotation.density", "standard");
    let bold = setting_get_str(conn, "annotation.boldMode", "visual");
    let (nw, rw, ns, rs, probes) = effective_quotas(conn);
    Ok(json!({
        "level": level, "density": density, "boldMode": bold,
        "newWordsPerDay": nw, "reviewWordsPerDay": rw, "newSentencesPerDay": ns, "reviewSentencesPerDay": rs,
        "speed": setting_get_str(conn, "review.speed", "normal"), "masteredProbesPerDay": probes,
        "order": setting_get_str(conn, "review.order", "partition"),
        "annotation": {
            "enabled": setting_get_bool(conn, "annotation.enabled", true),
            "annotateSentences": setting_get_bool(conn, "annotation.annotateSentences", true),
            "markInLibrary": setting_get_bool(conn, "annotation.markInLibrary", true),
            "markStubborn": setting_get_bool(conn, "annotation.markStubborn", true),
            "phraseFirst": setting_get_bool(conn, "annotation.phraseFirst", true),
        },
        "ai": {
            "baseUrl": setting_get_str(conn, "ai.baseUrl", ""), "model": setting_get_str(conn, "ai.model", ""),
            "useForWords": setting_get_bool(conn, "ai.useForWords", true),
            "useForStructure": setting_get_bool(conn, "ai.useForStructure", true),
            "useForFallbackTranslate": setting_get_bool(conn, "ai.useForFallbackTranslate", false),
            "dailyCap": setting_get_i64(conn, "ai.dailyCap", 300), "timeoutMs": setting_get_i64(conn, "ai.timeoutMs", 20000),
            "concurrency": setting_get_i64(conn, "ai.concurrency", 2), "hasKey": crate::ai::has_api_key(),
        }
    }))
}

pub fn today_summary(state: &AppState, conn: &Connection) -> ApiResult<Value> {
    let today = today_skewed(conn);
    let entries = compute_queue(state, conn, &today)?;
    let mut probe_entries = Vec::new();
    let mut normal_entries = Vec::new();
    for e in entries { if e.queue == "probe" { probe_entries.push(e); } else { normal_entries.push(e); } }
    let mut views = queue_titles(conn, &normal_entries)?;
    views.sort_by_key(|v| match v.queue.as_str() { "review" => 0, "new" => 1, "loop" => 2, _ => 3 });
    let probe_views = queue_titles(conn, &probe_entries)?;
    Ok(json!({
        "dayKey": today,
        "level": setting_get_str(conn, "level.current", "L2"),
        "quota": quota_snapshot(state, conn, &today)?,
        "queue": views,
        "probeQueue": probe_views,
        "activeSession": get_active_session(conn, &today)?,
        "settings": effective_settings(conn)?,
        "snapshotSeq": snapshot_seq(conn),
    }))
}

// ───────────────────────── 快照 / 统计 ─────────────────────────

pub fn build_snapshot(state: &AppState, conn: &Connection) -> ApiResult<Value> {
    let seq = snapshot_seq(conn);
    let level = setting_get_str(conn, "level.current", "L2");
    let density = setting_get_str(conn, "annotation.density", "standard");
    let bold = setting_get_str(conn, "annotation.boldMode", "visual");
    let flags = json!({
        "annotate": setting_get_bool(conn, "annotation.enabled", true),
        "annotateSentences": setting_get_bool(conn, "annotation.annotateSentences", true),
        "markInLibrary": setting_get_bool(conn, "annotation.markInLibrary", true),
        "markStubborn": setting_get_bool(conn, "annotation.markStubborn", true),
        "phraseFirst": setting_get_bool(conn, "annotation.phraseFirst", true),
    });
    let mut words: Vec<Value> = Vec::new();
    {
        let mut stmt = conn.prepare(
            "SELECT w.lemma, w.word_kind, w.meaning_primary, w.meaning_source, w.phonetic, w.pos, r.stubborn, r.mastery, r.muted_until_day,
                    (SELECT COUNT(*) FROM examples e WHERE e.word_item_id=w.item_id AND e.is_hidden=0)
             FROM words w JOIN items i ON i.id=w.item_id JOIN reviews r ON r.item_id=w.item_id
             WHERE i.status='active' ORDER BY w.lemma_lower LIMIT 5001",
        )?;
        let rows = stmt.query_map([], |r| Ok(json!({
            "lemma": r.get::<_, String>(0)?, "kind": r.get::<_, String>(1)?, "meaning": r.get::<_, Option<String>>(2)?,
            "meaningSource": r.get::<_, String>(3)?, "phonetic": r.get::<_, Option<String>>(4)?, "pos": r.get::<_, Option<String>>(5)?,
            "stubborn": r.get::<_, i64>(6)? != 0, "mastery": r.get::<_, i64>(7)?, "mutedUntilDay": r.get::<_, Option<String>>(8)?,
            "exampleCount": r.get::<_, i64>(9)?, "status": "in_library",
        })))?;
        for row in rows { words.push(row?); }
    }
    let truncated = words.len() > 5000;
    if truncated { words.truncate(5000); }
    let mut deleted: Vec<Value> = Vec::new();
    {
        let mut stmt = conn.prepare(
            "SELECT w.lemma, w.word_kind FROM items i JOIN words w ON w.item_id=i.id WHERE i.status='trashed' AND i.kind='word' LIMIT 1000",
        )?;
        let rows = stmt.query_map([], |r| Ok(json!({ "lemma": r.get::<_, String>(0)?, "kind": r.get::<_, String>(1)? })))?;
        for row in rows { deleted.push(row?); }
    }
    Ok(json!({
        "seq": seq,
        "reading": { "level": level, "density": density, "boldMode": bold, "flags": flags, "levelPackVersion": state.packs.pack_version() },
        "vocab": { "packVersion": state.packs.pack_version() },
        "words": words,
        "deleted": deleted,
        "truncated": truncated,
    }))
}

pub fn stats_overview(state: &AppState, conn: &Connection) -> ApiResult<Value> {
    let today = today_skewed(conn);
    let quota = quota_snapshot(state, conn, &today)?;
    let total_words: i64 = conn.query_row("SELECT COUNT(*) FROM items WHERE kind='word' AND status='active'", [], |r| r.get(0))?;
    let total_sentences: i64 = conn.query_row("SELECT COUNT(*) FROM items WHERE kind='sentence' AND status='active'", [], |r| r.get(0))?;
    let mastered_words: i64 = conn.query_row("SELECT COUNT(*) FROM reviews r JOIN items i ON i.id=r.item_id WHERE i.status='active' AND i.kind='word' AND r.state='mastered'", [], |r| r.get(0))?;
    let mastered_sentences: i64 = conn.query_row("SELECT COUNT(*) FROM reviews r JOIN items i ON i.id=r.item_id WHERE i.status='active' AND i.kind='sentence' AND r.state='mastered'", [], |r| r.get(0))?;
    let stubborn_words: i64 = conn.query_row("SELECT COUNT(*) FROM reviews r JOIN items i ON i.id=r.item_id WHERE i.status='active' AND i.kind='word' AND r.stubborn=1", [], |r| r.get(0))?;
    let stubborn_sentences: i64 = conn.query_row("SELECT COUNT(*) FROM reviews r JOIN items i ON i.id=r.item_id WHERE i.status='active' AND i.kind='sentence' AND r.stubborn=1", [], |r| r.get(0))?;
    let trashed: i64 = conn.query_row("SELECT COUNT(*) FROM items WHERE status='trashed'", [], |r| r.get(0))?;

    let (reviewed_today, good_today, hard_today, again_today): (i64, i64, i64, i64) = conn.query_row(
        "SELECT COUNT(*), COALESCE(SUM(rating='good'),0), COALESCE(SUM(rating='hard'),0), COALESCE(SUM(rating='again'),0) FROM review_logs WHERE day_key=?1 AND counts_for_accuracy=1",
        [&today], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
    )?;
    let accuracy = if good_today + hard_today + again_today > 0 {
        good_today as f64 / (good_today + hard_today + again_today) as f64
    } else { 0.0 };

    // 近 28 天热力图
    let heatmap_days: Vec<String> = {
        let mut v = Vec::new();
        for i in (0..28).rev() { v.push(add_days(&today, -i as i64)); }
        v
    };
    let mut heatmap = Vec::new();
    for d in &heatmap_days {
        let c: i64 = conn.query_row("SELECT COUNT(*) FROM review_logs WHERE day_key=?1 AND counts_for_accuracy=1", [d], |r| r.get(0))?;
        heatmap.push(json!({ "day": d, "count": c }));
    }
    // 近 14 天记得率
    let mut trend = Vec::new();
    for i in (0..14).rev() {
        let d = add_days(&today, -i as i64);
        let (t, g): (i64, i64) = conn.query_row(
            "SELECT COUNT(*), COALESCE(SUM(rating='good'),0) FROM review_logs WHERE day_key=?1 AND counts_for_accuracy=1", [&d], |r| Ok((r.get(0)?, r.get(1)?)),
        )?;
        trend.push(json!({ "day": d, "total": t, "good": g, "accuracy": if t > 0 { g as f64 / t as f64 } else { 0.0 } }));
    }
    // 各等级分布（按 mastery）
    let mut mastery_dist = vec![0i64; 5];
    {
        let mut stmt = conn.prepare("SELECT r.mastery FROM reviews r JOIN items i ON i.id=r.item_id WHERE i.status='active' AND i.kind='word'")?;
        let rows = stmt.query_map([], |r| r.get::<_, i64>(0))?;
        for row in rows {
            let m = row?;
            let idx = if m <= 0 { 0 } else if m <= 20 { 1 } else if m <= 40 { 2 } else if m <= 60 { 3 } else { 4 };
            mastery_dist[idx] += 1;
        }
    }
    let ai_today: i64 = conn.query_row("SELECT COALESCE(SUM(request_count),0) FROM ai_usage WHERE day_key=?1", [&today], |r| r.get(0))?;
    Ok(json!({
        "dayKey": today,
        "quota": quota,
        "totals": { "words": total_words, "sentences": total_sentences, "masteredWords": mastered_words, "masteredSentences": mastered_sentences, "stubbornWords": stubborn_words, "stubbornSentences": stubborn_sentences, "trashed": trashed },
        "today": { "reviewed": reviewed_today, "good": good_today, "hard": hard_today, "again": again_today, "accuracy": accuracy },
        "heatmap": heatmap,
        "trend": trend,
        "masteryDist": mastery_dist,
        "aiToday": ai_today,
    }))
}

// thread-local 用于默认例句上限，避免改签名
thread_local! {
    pub static DEFAULT_EXAMPLE_LIMIT: std::cell::Cell<i64> = const { std::cell::Cell::new(20) };
}

pub fn maintenance_purge_trash(conn: &Connection) -> ApiResult<usize> {
    let days = setting_get_i64(conn, "data.trashRetentionDays", 30).clamp(1, 3650);
    let cutoff = chrono::Local::now() - chrono::Duration::days(days);
    let cutoff_str = cutoff.to_rfc3339_opts(chrono::SecondsFormat::Secs, false);
    let mut stmt = conn.prepare("SELECT id FROM items WHERE status='trashed' AND deleted_at IS NOT NULL AND deleted_at < ?1")?;
    let ids: Vec<i64> = stmt.query_map([&cutoff_str], |r| r.get::<_, i64>(0))?.filter_map(|r| r.ok()).collect();
    drop(stmt);
    for id in &ids { conn.execute("DELETE FROM items WHERE id=?1", [id])?; }
    if !ids.is_empty() { bump_snapshot_seq(conn)?; }
    Ok(ids.len())
}

pub fn backup_now(state: &AppState) -> ApiResult<String> {
    let dir = state.data_dir.join("backups");
    std::fs::create_dir_all(&dir)?;
    let stamp = chrono::Local::now().format("%Y%m%d-%H%M%S").to_string();
    let path = dir.join(format!("englishereader-{stamp}.sqlite"));
    let path_str = path.to_string_lossy().replace('\'', "''");
    let conn = state.pool.get()?;
    conn.execute(&format!("VACUUM INTO '{}'", path_str.replace('\\', "/")), [])?;
    Ok(path.to_string_lossy().to_string())
}

pub fn list_trash(conn: &Connection) -> ApiResult<Vec<Value>> {
    let mut stmt = conn.prepare(
        "SELECT i.id, i.kind, COALESCE(w.lemma, s.text), i.deleted_at FROM items i LEFT JOIN words w ON w.item_id=i.id LEFT JOIN sentences s ON s.item_id=i.id WHERE i.status='trashed' ORDER BY i.deleted_at DESC LIMIT 500",
    )?;
    let rows = stmt.query_map([], |r| Ok(json!({ "itemId": r.get::<_, i64>(0)?, "kind": r.get::<_, String>(1)?, "title": r.get::<_, Option<String>>(2)?, "deletedAt": r.get::<_, Option<String>>(3)? })))?;
    let mut out = Vec::new();
    for row in rows { out.push(row?); }
    Ok(out)
}

pub fn restore_item(conn: &Connection, item_id: i64, now: &str) -> ApiResult<()> {
    conn.execute("UPDATE items SET status='active', deleted_at=NULL, updated_at=?2 WHERE id=?1", params![item_id, now])?;
    bump_snapshot_seq(conn)?;
    Ok(())
}

pub fn purge_item(conn: &Connection, item_id: i64) -> ApiResult<()> {
    conn.execute("DELETE FROM items WHERE id=?1 AND status='trashed'", [item_id])?;
    bump_snapshot_seq(conn)?;
    Ok(())
}

pub fn list_cleanup(conn: &Connection, now: &str) -> ApiResult<usize> {
    Ok(conn.execute("DELETE FROM ai_memory_cache WHERE expires_at < ?1", [now])?)
}

pub fn check_sentence_duplicate(conn: &Connection, text: &str) -> ApiResult<Option<i64>> {
    let hash = sha256_hex(&normalize_sentence(text));
    Ok(conn.query_row("SELECT item_id FROM sentences WHERE norm_hash=?1", [&hash], |r| r.get(0)).optional()?)
}