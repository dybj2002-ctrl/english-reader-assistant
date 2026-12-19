use crate::db::{normalize_sentence, now_iso, sha256_hex, today_local};
use crate::error::{ApiError, ApiResult, ER_AI_NOT_CONFIGURED, ER_AI_QUOTA_EXCEEDED, ER_AI_TIMEOUT, ER_AI_UPSTREAM_ERROR};
use crate::repo::{setting_get_bool, setting_get_i64, setting_get_str};
use crate::state::AppState;
use rusqlite::{params, Connection, OptionalExtension};
use serde_json::{json, Value};
use std::time::Duration;

const KEYRING_SERVICE: &str = "com.englishreader.desktop.ai";
const KEYRING_USER: &str = "api-key";

pub fn has_api_key() -> bool {
    keyring::Entry::new(KEYRING_SERVICE, KEYRING_USER).ok().and_then(|e| e.get_password().ok()).map(|p| !p.is_empty()).unwrap_or(false)
}

pub fn get_api_key() -> Option<String> {
    keyring::Entry::new(KEYRING_SERVICE, KEYRING_USER).ok().and_then(|e| e.get_password().ok()).filter(|p| !p.is_empty())
}

pub fn set_api_key(key: Option<&str>) -> ApiResult<()> {
    let entry = keyring::Entry::new(KEYRING_SERVICE, KEYRING_USER).map_err(|e| ApiError::internal(format!("凭据库不可用：{e}")))?;
    match key {
        Some(k) if !k.trim().is_empty() => entry.set_password(k.trim()).map_err(|e| ApiError::internal(format!("保存密钥失败：{e}"))),
        _ => {
            let _ = entry.delete_credential();
            Ok(())
        }
    }
}

pub fn mask_key(key: &str) -> String {
    let chars: Vec<char> = key.chars().collect();
    if chars.len() <= 8 { return "••••".to_string(); }
    let head: String = chars[..3].iter().collect();
    let tail: String = chars[chars.len() - 4..].iter().collect();
    format!("{head}••••{tail}")
}

#[derive(Clone, Debug)]
pub struct AiConfig {
    pub base_url: String,
    pub model: String,
    pub api_key: String,
    pub timeout_ms: u64,
    pub daily_cap: i64,
    pub use_for_words: bool,
    pub use_for_structure: bool,
    pub use_for_fallback: bool,
    pub concurrency: i64,
}

impl AiConfig {
    pub fn load(conn: &Connection) -> Self {
        Self {
            base_url: setting_get_str(conn, "ai.baseUrl", "").trim().trim_end_matches('/').to_string(),
            model: setting_get_str(conn, "ai.model", "").trim().to_string(),
            api_key: get_api_key().unwrap_or_default(),
            timeout_ms: setting_get_i64(conn, "ai.timeoutMs", 20000).clamp(3000, 60000) as u64,
            daily_cap: setting_get_i64(conn, "ai.dailyCap", 300).clamp(0, 100000),
            use_for_words: setting_get_bool(conn, "ai.useForWords", true),
            use_for_structure: setting_get_bool(conn, "ai.useForStructure", true),
            use_for_fallback: setting_get_bool(conn, "ai.useForFallbackTranslate", false),
            concurrency: setting_get_i64(conn, "ai.concurrency", 2).clamp(1, 8),
        }
    }
    pub fn configured(&self) -> bool { !self.base_url.is_empty() && !self.model.is_empty() && !self.api_key.is_empty() }
}

#[derive(Debug)]
pub enum AiFail {
    NotConfigured,
    Quota,
    Timeout,
    Upstream(String),
    Retryable(String),
}

impl AiFail {
    pub fn code(&self) -> &'static str {
        match self {
            AiFail::NotConfigured => ER_AI_NOT_CONFIGURED,
            AiFail::Quota => ER_AI_QUOTA_EXCEEDED,
            AiFail::Timeout => ER_AI_TIMEOUT,
            AiFail::Upstream(_) | AiFail::Retryable(_) => ER_AI_UPSTREAM_ERROR,
        }
    }
    pub fn retryable(&self) -> bool { matches!(self, AiFail::Retryable(_) | AiFail::Timeout) }
    pub fn message(&self) -> String {
        match self {
            AiFail::NotConfigured => "未配置 AI 模型（需要 Base URL / 模型名 / API Key）".into(),
            AiFail::Quota => "今日 AI 额度已用完，可在桌面端设置中调整".into(),
            AiFail::Timeout => "AI 请求超时，请稍后重试".into(),
            AiFail::Upstream(s) | AiFail::Retryable(s) => format!("AI 服务返回异常：{s}"),
        }
    }
}

pub fn daily_used(conn: &Connection) -> i64 {
    conn.query_row("SELECT COALESCE(SUM(request_count),0) FROM ai_usage WHERE day_key=?1", [today_local()], |r| r.get(0)).unwrap_or(0)
}

fn record_usage(conn: &Connection, kind: &str, model: &str, count: i64, success: bool) {
    let _ = conn.execute(
        "INSERT INTO ai_usage(day_key, kind, model, request_count, tokens_estimate, success) VALUES(?1,?2,?3,?4,0,?5)",
        params![today_local(), kind, model, count, success as i64],
    );
}

fn check_quota(conn: &Connection, cfg: &AiConfig) -> Result<(), AiFail> {
    if daily_used(conn) >= cfg.daily_cap { Err(AiFail::Quota) } else { Ok(()) }
}

/// OpenAI 兼容 /chat/completions 调用（DeepSeek / 通义 / OpenAI / 自定义）
async fn chat(state: &AppState, cfg: &AiConfig, system: &str, user: &str, temperature: f64, max_tokens: i64, timeout_ms: u64) -> Result<String, AiFail> {
    if !cfg.configured() { return Err(AiFail::NotConfigured); }
    let url = format!("{}/chat/completions", cfg.base_url);
    let body = json!({
        "model": cfg.model,
        "temperature": temperature,
        "max_tokens": max_tokens,
        "messages": [
            { "role": "system", "content": system },
            { "role": "user", "content": user }
        ]
    });
    let send = state.http.post(&url)
        .bearer_auth(&cfg.api_key)
        .header("Content-Type", "application/json")
        .timeout(Duration::from_millis(timeout_ms))
        .json(&body)
        .send();
    let resp = match tokio::time::timeout(Duration::from_millis(timeout_ms + 500), send).await {
        Err(_) => return Err(AiFail::Timeout),
        Ok(Err(e)) => {
            if e.is_timeout() { return Err(AiFail::Timeout); }
            return Err(AiFail::Retryable(format!("网络错误：{e}")));
        }
        Ok(Ok(r)) => r,
    };
    let status = resp.status();
    let text = resp.text().await.unwrap_or_default();
    if !status.is_success() {
        // 脱敏：不回显可能包含密钥的内容
        let snippet: String = text.chars().take(200).collect();
        let msg = format!("HTTP {} {}", status.as_u16(), snippet.replace(&cfg.api_key, "[REDACTED]"));
        return if status.as_u16() == 429 || status.is_server_error() { Err(AiFail::Retryable(msg)) } else { Err(AiFail::Upstream(msg)) };
    }
    let v: Value = serde_json::from_str(&text).map_err(|e| AiFail::Upstream(format!("响应非 JSON：{e}")))?;
    // 兼容 OpenAI choices / 部分国产 responses / output 结构
    let content = v["choices"][0]["message"]["content"].as_str()
        .or_else(|| v["choices"][0]["text"].as_str())
        .or_else(|| v["output_text"].as_str())
        .or_else(|| v["output"]["text"].as_str())
        .map(|s| s.to_string())
        .ok_or_else(|| AiFail::Upstream("响应缺少 choices[0].message.content".into()))?;
    Ok(content)
}

/// 从 LLM 文本中稳健提取 JSON 对象（去 markdown 围栏 / 前后解释）
pub fn extract_json(text: &str) -> Option<Value> {
    let t = text.trim();
    let cleaned = t.trim_start_matches("```json").trim_start_matches("```").trim_end_matches("```").trim();
    if let Ok(v) = serde_json::from_str::<Value>(cleaned) { return Some(v); }
    let start = cleaned.find('{')?;
    let end = cleaned.rfind('}')?;
    if end <= start { return None; }
    serde_json::from_str::<Value>(&cleaned[start..=end]).ok()
}

fn cache_get(conn: &Connection, key: &str) -> Option<Value> {
    let raw: Option<String> = conn.query_row("SELECT payload_json FROM ai_memory_cache WHERE cache_key=?1 AND expires_at>?2", params![key, now_iso()], |r| r.get(0)).optional().ok().flatten();
    let v = raw.and_then(|s| serde_json::from_str::<Value>(&s).ok());
    if v.is_some() {
        let _ = conn.execute("UPDATE ai_memory_cache SET hit_count=hit_count+1 WHERE cache_key=?1", [key]);
    }
    v
}

fn cache_put(conn: &Connection, key: &str, kind: &str, payload: &Value, prompt_version: &str, model: &str, ttl_days: i64) {
    let now = chrono::Local::now();
    let expires = (now + chrono::Duration::days(ttl_days)).to_rfc3339_opts(chrono::SecondsFormat::Secs, false);
    let _ = conn.execute(
        "INSERT INTO ai_memory_cache(cache_key, kind, payload_json, prompt_version, model, created_at, expires_at) VALUES(?1,?2,?3,?4,?5,?6,?7)
         ON CONFLICT(cache_key) DO UPDATE SET payload_json=excluded.payload_json, expires_at=excluded.expires_at, created_at=excluded.created_at",
        params![key, kind, payload.to_string(), prompt_version, model, now_iso(), expires],
    );
}

fn build_prompt(template: &str, input: &Value) -> String {
    template.replace("{{INPUT_JSON}}", &input.to_string())
}

fn validate_word_items(v: &Value, expected: &[String]) -> Vec<Value> {
    let mut out = Vec::new();
    let Some(items) = v.get("items").and_then(|i| i.as_array()) else { return out; };
    for it in items {
        let lemma = it.get("lemma").and_then(|s| s.as_str()).unwrap_or("").trim();
        let zh = it.get("meaningZh").or_else(|| it.get("meaning_zh")).and_then(|s| s.as_str()).unwrap_or("").trim();
        if lemma.is_empty() || zh.is_empty() { continue; }
        let lemma_lower = lemma.to_lowercase();
        if !expected.iter().any(|e| e == &lemma_lower) { continue; }
        let zh_chars: String = zh.chars().take(40).collect();
        out.push(json!({
            "lemma": lemma_lower,
            "ipa": it.get("ipa").and_then(|s| s.as_str()).unwrap_or("").chars().take(60).collect::<String>(),
            "pos": it.get("pos").and_then(|s| s.as_str()).unwrap_or("").chars().take(12).collect::<String>(),
            "meaningZh": zh_chars,
            "confidence": it.get("confidence").and_then(|c| c.as_f64()).unwrap_or(0.7).clamp(0.0, 1.0),
        }));
    }
    out
}

pub async fn ai_word_meanings(state: &AppState, body: &Value) -> ApiResult<Value> {
    let conn = state.pool.get()?;
    let cfg = AiConfig::load(&conn);
    let items = body.get("items").and_then(|i| i.as_array()).cloned().unwrap_or_default();
    if items.is_empty() { return Err(ApiError::validation("items 不能为空")); }
    if items.len() > 20 { return Err(ApiError::validation("单次最多 20 个词")); }
    if !cfg.configured() || !cfg.use_for_words {
        return Ok(json!({ "status": "failed", "errorCode": ER_AI_NOT_CONFIGURED, "retryable": false, "message": "未配置 AI 模型或已关闭 AI 词义补全", "items": [] }));
    }
    if let Err(f) = check_quota(&conn, &cfg) {
        return Ok(json!({ "status": "failed", "errorCode": f.code(), "retryable": f.retryable(), "message": f.message(), "items": [] }));
    }
    let prompt = &state.packs.prompts.word_meaning;
    let base_key = |lemma: &str| sha256_hex(&format!("word|{}|{}|{}", prompt.prompt_version, cfg.model, lemma));
    let mut results: Vec<Value> = Vec::new();
    let mut misses: Vec<Value> = Vec::new();
    let mut miss_keys: Vec<(String, String)> = Vec::new();
    let mut cached_count = 0;
    for it in &items {
        let lemma = it.get("lemma").and_then(|s| s.as_str()).unwrap_or("").trim().to_lowercase();
        if lemma.is_empty() { continue; }
        if let Some(v) = cache_get(&conn, &base_key(&lemma)) {
            results.push(v);
            cached_count += 1;
        } else {
            misses.push(json!({
                "lemma": lemma,
                "kind": it.get("kind").and_then(|s| s.as_str()).unwrap_or("word"),
                "pos": it.get("pos").cloned().unwrap_or(Value::Null),
                "context": it.get("context").and_then(|s| s.as_str()).map(|c| c.chars().take(160).collect::<String>()),
            }));
            miss_keys.push((lemma.clone(), base_key(&lemma)));
        }
    }
    let mut used = 0i64;
    let mut upstream_err: Option<AiFail> = None;
    if !misses.is_empty() {
        let expected: Vec<String> = misses.iter().filter_map(|m| m["lemma"].as_str().map(|s| s.to_string())).collect();
        let user = build_prompt(&prompt.content, &json!({ "level": body.get("level").cloned().unwrap_or(json!("L2")), "items": misses }));
        let _guard = state.ai_lock.lock().await;
        let res = chat(state, &cfg, "You output strict JSON only.", &user, prompt.params.temperature, prompt.params.max_tokens, cfg.timeout_ms.min(12000)).await;
        match res {
            Ok(text) => {
                used = 1;
                if let Some(parsed) = extract_json(&text) {
                    let valid = validate_word_items(&parsed, &expected);
                    record_usage(&conn, "word_meaning", &cfg.model, 1, true);
                    for v in valid {
                        let lemma = v["lemma"].as_str().unwrap_or("").to_string();
                        if let Some((_, key)) = miss_keys.iter().find(|(l, _)| l == &lemma) {
                            cache_put(&conn, key, "word_meaning", &v, &prompt.prompt_version, &cfg.model, 90);
                        }
                        results.push(v);
                    }
                } else {
                    record_usage(&conn, "word_meaning", &cfg.model, 1, false);
                    upstream_err = Some(AiFail::Upstream("模型返回无法解析为 JSON".into()));
                }
            }
            Err(f) => {
                if matches!(f, AiFail::Retryable(_) | AiFail::Timeout) {
                    // 自动重试一次
                    match chat(state, &cfg, "You output strict JSON only.", &user, prompt.params.temperature, prompt.params.max_tokens, cfg.timeout_ms.min(12000)).await {
                        Ok(text) => {
                            used = 1;
                            record_usage(&conn, "word_meaning", &cfg.model, 1, true);
                            if let Some(parsed) = extract_json(&text) {
                                let valid = validate_word_items(&parsed, &expected);
                                for v in valid {
                                    let lemma = v["lemma"].as_str().unwrap_or("").to_string();
                                    if let Some((_, key)) = miss_keys.iter().find(|(l, _)| l == &lemma) {
                                        cache_put(&conn, key, "word_meaning", &v, &prompt.prompt_version, &cfg.model, 90);
                                    }
                                    results.push(v);
                                }
                            } else { upstream_err = Some(AiFail::Upstream("模型返回无法解析为 JSON".into())); }
                        }
                        Err(f2) => upstream_err = Some(f2),
                    }
                } else {
                    upstream_err = Some(f);
                }
            }
        }
    }
    let remaining = (cfg.daily_cap - daily_used(&conn)).max(0);
    let requested = items.len();
    let status = if upstream_err.is_some() {
        if results.is_empty() { "failed" } else { "degraded" }
    } else if results.len() >= requested { "done" } else if !results.is_empty() { "degraded" } else { "failed" };
    let mut out = json!({
        "status": status, "items": results, "cached": cached_count, "usedRequests": used, "dailyRemaining": remaining
    });
    if let Some(f) = upstream_err {
        out["errorCode"] = json!(f.code());
        out["retryable"] = json!(f.retryable());
        out["message"] = json!(f.message());
    }
    Ok(out)
}

fn validate_structure(v: &Value) -> Option<Value> {
    let s = v.get("structure").unwrap_or(v);
    let spine = s.get("spine").and_then(|x| x.as_str())?.chars().take(200).collect::<String>();
    let arr_obj = |key: &str, req: &[&str]| -> Vec<Value> {
        s.get(key).and_then(|x| x.as_array()).map(|arr| arr.iter().filter_map(|it| {
            let mut m = serde_json::Map::new();
            for f in req {
                let val = it.get(*f).and_then(|z| z.as_str()).unwrap_or("");
                m.insert((*f).to_string(), json!(val.chars().take(200).collect::<String>()));
            }
            Some(Value::Object(m))
        }).collect()).unwrap_or_default()
    };
    let clauses = arr_obj("clauses", &["type", "text", "note"]);
    let modifiers = arr_obj("modifiers", &["text", "target", "note"]);
    let notes: Vec<Value> = s.get("notes").and_then(|x| x.as_array()).map(|a| a.iter().filter_map(|n| n.as_str()).take(3).map(|n| json!(n.chars().take(200).collect::<String>())).collect()).unwrap_or_default();
    let tags: Vec<Value> = s.get("tags").and_then(|x| x.as_array()).map(|a| a.iter().filter_map(|n| n.as_str()).take(12).map(|n| json!(n.chars().take(40).collect::<String>())).collect()).unwrap_or_default();
    Some(json!({
        "spine": spine,
        "clauses": clauses.into_iter().take(8).collect::<Vec<_>>(),
        "modifiers": modifiers.into_iter().take(12).collect::<Vec<_>>(),
        "notes": notes,
        "tags": tags,
    }))
}

pub async fn ai_sentence_structure(state: &AppState, body: &Value) -> ApiResult<Value> {
    let conn = state.pool.get()?;
    let cfg = AiConfig::load(&conn);
    let text = body.get("text").and_then(|t| t.as_str()).unwrap_or("").trim().to_string();
    if text.is_empty() || text.chars().count() > 800 { return Err(ApiError::validation("句子文本为空或超过 800 字符")); }
    let translation = body.get("translation").and_then(|t| t.as_str()).map(|s| s.to_string());
    let prompt = &state.packs.prompts.sentence_structure;
    if !cfg.configured() || !cfg.use_for_structure {
        return Ok(json!({ "status": "failed", "errorCode": ER_AI_NOT_CONFIGURED, "retryable": false, "message": "未配置 AI 模型或已关闭 AI 句法拆解", "structure": Value::Null }));
    }
    let cache_key = sha256_hex(&format!("struct|{}|{}|{}", prompt.prompt_version, cfg.model, normalize_sentence(&text)));
    if let Some(v) = cache_get(&conn, &cache_key) {
        return Ok(json!({ "status": "done", "structure": v, "cached": true, "model": cfg.model, "promptVersion": prompt.prompt_version }));
    }
    if let Err(f) = check_quota(&conn, &cfg) {
        return Ok(json!({ "status": "failed", "errorCode": f.code(), "retryable": f.retryable(), "message": f.message(), "structure": Value::Null }));
    }
    let user = build_prompt(&prompt.content, &json!({ "text": text, "translation": translation, "level": body.get("level").cloned().unwrap_or(json!("L2")) }));
    let _guard = state.ai_lock.lock().await;
    let mut last_err: Option<AiFail> = None;
    for attempt in 0..2 {
        match chat(state, &cfg, "You are a precise linguistics assistant. Output strict JSON only.", &user, prompt.params.temperature, prompt.params.max_tokens, cfg.timeout_ms).await {
            Ok(raw) => {
                record_usage(&conn, "sentence_structure", &cfg.model, 1, true);
                let parsed = extract_json(&raw);
                if let Some(p) = parsed {
                    if let Some(structure) = validate_structure(&p) {
                        cache_put(&conn, &cache_key, "sentence_structure", &structure, &prompt.prompt_version, &cfg.model, 180);
                        return Ok(json!({ "status": "done", "structure": structure, "cached": false, "model": cfg.model, "promptVersion": prompt.prompt_version }));
                    }
                }
                last_err = Some(AiFail::Upstream("结构拆解结果不符合 schema".into()));
                break;
            }
            Err(f) => {
                let retry = f.retryable() && attempt == 0;
                last_err = Some(f);
                if !retry { break; }
                tokio::time::sleep(Duration::from_millis(800)).await;
            }
        }
    }
    let f = last_err.unwrap_or(AiFail::Upstream("未知错误".into()));
    record_usage(&conn, "sentence_structure", &cfg.model, 0, false);
    Ok(json!({
        "status": "failed", "errorCode": f.code(), "retryable": f.retryable(), "message": f.message(),
        "structure": Value::Null, "rawText": Value::Null, "model": cfg.model, "promptVersion": prompt.prompt_version
    }))
}

pub async fn ai_translate(state: &AppState, body: &Value) -> ApiResult<Value> {
    let conn = state.pool.get()?;
    let cfg = AiConfig::load(&conn);
    if !cfg.configured() || !cfg.use_for_fallback {
        return Ok(json!({ "status": "failed", "errorCode": ER_AI_NOT_CONFIGURED, "retryable": false, "message": "未开启 AI 兜底翻译" }));
    }
    let texts: Vec<String> = body.get("texts").and_then(|t| t.as_array()).map(|a| a.iter().filter_map(|x| x.as_str().map(|s| s.to_string())).collect()).unwrap_or_default();
    if texts.is_empty() || texts.len() > 20 { return Err(ApiError::validation("texts 数量须为 1–20")); }
    if let Err(f) = check_quota(&conn, &cfg) {
        return Ok(json!({ "status": "failed", "errorCode": f.code(), "retryable": f.retryable(), "message": f.message() }));
    }
    let target = body.get("targetLang").and_then(|s| s.as_str()).unwrap_or("zh-CN");
    let system = "You are a translation engine. Return strict JSON only: {\"translations\":[\"...\"]} preserving count and order.";
    let user = json!({ "targetLang": target, "texts": texts }).to_string();
    let _guard = state.ai_lock.lock().await;
    match chat(state, &cfg, system, &user, 0.2, 1200, cfg.timeout_ms.min(20000)).await {
        Ok(raw) => {
            record_usage(&conn, "translate", &cfg.model, 1, true);
            let parsed = extract_json(&raw);
            let trs: Vec<String> = parsed.as_ref().and_then(|p| p.get("translations")).and_then(|t| t.as_array()).map(|a| a.iter().filter_map(|x| x.as_str().map(|s| s.to_string())).collect()).unwrap_or_default();
            if trs.len() == texts.len() {
                let remaining = (cfg.daily_cap - daily_used(&conn)).max(0);
                Ok(json!({ "status": "done", "translations": trs, "dailyRemaining": remaining }))
            } else {
                Ok(json!({ "status": "failed", "errorCode": ER_AI_UPSTREAM_ERROR, "retryable": true, "message": "译文数量不匹配" }))
            }
        }
        Err(f) => Ok(json!({ "status": "failed", "errorCode": f.code(), "retryable": f.retryable(), "message": f.message() })),
    }
}

pub fn ai_status(conn: &Connection) -> Value {
    let cfg = AiConfig::load(conn);
    let used = daily_used(conn);
    json!({
        "available": cfg.configured(), "configured": cfg.configured(),
        "useForWords": cfg.use_for_words, "useForStructure": cfg.use_for_structure, "useForFallbackTranslate": cfg.use_for_fallback,
        "model": if cfg.model.is_empty() { Value::Null } else { json!(cfg.model) },
        "dailyCap": cfg.daily_cap, "dailyUsed": used, "dailyRemaining": (cfg.daily_cap - used).max(0),
    })
}

/// 桌面端“测试连接”：轻量 chat 调用，验证 Base URL / 模型 / Key 是否可用。不消耗日配额。
pub async fn test_connection(state: &AppState) -> ApiResult<Value> {
    let cfg = {
        let conn = state.pool.get()?;
        AiConfig::load(&conn)
    };
    if !cfg.configured() {
        return Ok(json!({ "ok": false, "errorCode": ER_AI_NOT_CONFIGURED, "retryable": false, "message": "请先填写 Base URL、模型名与 API Key" }));
    }
    let started = std::time::Instant::now();
    let res = chat(state, &cfg, "You reply with strict JSON only.", "Return exactly {\"ok\":true}", 0.0, 16, cfg.timeout_ms.min(15000)).await;
    let latency_ms = started.elapsed().as_millis() as i64;
    match res {
        Ok(text) => Ok(json!({ "ok": true, "latencyMs": latency_ms, "model": cfg.model, "message": "连接成功", "sample": text.chars().take(80).collect::<String>() })),
        Err(f) => Ok(json!({ "ok": false, "errorCode": f.code(), "retryable": f.retryable(), "message": f.message(), "latencyMs": latency_ms })),
    }
}