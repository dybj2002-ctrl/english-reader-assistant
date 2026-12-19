use crate::ai;
use crate::db::{now_iso, sha256_hex};
use crate::error::*;
use crate::services;
use crate::state::AppState;
use axum::extract::{Request, State};
use axum::http::{HeaderMap, HeaderValue, Method, StatusCode};
use axum::middleware::{self, Next};
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};
use axum::{Json, Router};
use base64::Engine;
use rand::RngCore;
use rusqlite::{params, OptionalExtension};
use serde::Deserialize;
use serde_json::{json, Value};
use std::sync::Arc;

pub const API_VERSION: &str = "1.0";
pub const APP_VERSION: &str = "0.1.0";
pub const MIN_EXTENSION_VERSION: &str = "0.1.0";
const MAX_BODY_BYTES: usize = 2 * 1024 * 1024;
const PAIR_CODE_TTL_SECS: i64 = 300;
const PAIR_MAX_FAILURES: i64 = 5;
const PAIR_FAIL_WINDOW_SECS: i64 = 600;

pub fn build_router(state: Arc<AppState>) -> Router {
    let api = Router::new()
        .route("/v1/health", get(health))
        .route("/v1/pair/claim", post(pair_claim))
        .route("/v1/pair/revoke", post(pair_revoke))
        .route("/v1/snapshot", get(get_snapshot))
        .route("/v1/mutations", post(post_mutations))
        .route("/v1/ai/word-meanings", post(ai_word_meanings))
        .route("/v1/ai/sentence-structure", post(ai_sentence_structure))
        .route("/v1/ai/status", get(ai_status))
        .route("/v1/ai/translate", post(ai_translate))
        .layer(middleware::from_fn_with_state(state.clone(), guard))
        .with_state(state);
    api
}

fn cors_headers(resp: &mut Response, origin: Option<&str>) {
    if let Some(o) = origin {
        if let Ok(v) = HeaderValue::from_str(o) { resp.headers_mut().insert("access-control-allow-origin", v); }
        resp.headers_mut().insert("vary", HeaderValue::from_static("Origin"));
        resp.headers_mut().insert("access-control-allow-methods", HeaderValue::from_static("GET, POST, OPTIONS"));
        resp.headers_mut().insert("access-control-allow-headers", HeaderValue::from_static("authorization, content-type, x-er-client"));
        resp.headers_mut().insert("access-control-max-age", HeaderValue::from_static("600"));
    }
}

fn origin_allowed(origin: &str) -> bool {
    origin.starts_with("chrome-extension://") || origin.starts_with("moz-extension://")
}

fn compare_semver(a: &str, b: &str) -> i32 {
    let pa: Vec<i32> = a.split(['.', '-', '+']).take(3).map(|x| x.parse().unwrap_or(0)).collect();
    let pb: Vec<i32> = b.split(['.', '-', '+']).take(3).map(|x| x.parse().unwrap_or(0)).collect();
    for i in 0..3 {
        let x = pa.get(i).copied().unwrap_or(0);
        let y = pb.get(i).copied().unwrap_or(0);
        if x != y { return if x < y { -1 } else { 1 }; }
    }
    0
}

fn err_response(e: ApiError, origin: Option<&str>) -> Response {
    let mut resp = e.into_response();
    cors_headers(&mut resp, origin);
    resp
}

async fn guard(State(state): State<Arc<AppState>>, mut req: Request, next: Next) -> Response {
    let origin = req.headers().get("origin").and_then(|v| v.to_str().ok()).map(|s| s.to_string());
    let method = req.method().clone();
    let path = req.uri().path().to_string();

    // 1) Origin：存在则必须为扩展来源
    if let Some(o) = &origin {
        if !origin_allowed(o) {
            return err_response(ApiError::new(ER_ORIGIN_NOT_ALLOWED, "来源校验未通过"), None);
        }
    }
    // 2) 预检
    if method == Method::OPTIONS {
        let mut resp = StatusCode::NO_CONTENT.into_response();
        cors_headers(&mut resp, origin.as_deref());
        return resp;
    }
    // 3) 主机：仅回环（Host 头必须 127.0.0.1:<port> 或 localhost:<port>）
    if let Some(host) = req.headers().get("host").and_then(|v| v.to_str().ok()) {
        let ok = host.starts_with("127.0.0.1:") || host.starts_with("localhost:");
        if !ok { return err_response(ApiError::new(ER_ORIGIN_NOT_ALLOWED, "Host 校验失败"), origin.as_deref()); }
    }
    // 4) X-ER-Client
    let client_hdr = req.headers().get("x-er-client").and_then(|v| v.to_str().ok()).unwrap_or("").to_string();
    if client_hdr.is_empty() || !(client_hdr.starts_with("ext/") || client_hdr.starts_with("desktop/")) {
        return err_response(ApiError::validation("缺少或非法的 X-ER-Client 头"), origin.as_deref());
    }
    if let Some(ver) = client_hdr.strip_prefix("ext/") {
        if compare_semver(ver, MIN_EXTENSION_VERSION) < 0 {
            return err_response(ApiError::new(ER_VERSION_UNSUPPORTED, "扩展版本过低，请升级"), origin.as_deref());
        }
        if ver.split('.').next().unwrap_or("0").parse::<i32>().unwrap_or(0) > 9 {
            return err_response(ApiError::new(ER_VERSION_UNSUPPORTED, "不支持的协议主版本"), origin.as_deref());
        }
    }
    // 5) 体积
    if let Some(len) = req.headers().get("content-length").and_then(|v| v.to_str().ok()).and_then(|s| s.parse::<usize>().ok()) {
        if len > MAX_BODY_BYTES {
            return err_response(ApiError::new(ER_PAYLOAD_TOO_LARGE, "请求体超过 2MB"), origin.as_deref());
        }
    }
    // 6) 鉴权（health / pair/claim 豁免）
    let public = path == "/v1/health" || path == "/v1/pair/claim";
    if !public {
        let token = req.headers().get("authorization").and_then(|v| v.to_str().ok()).and_then(|s| s.strip_prefix("Bearer ")).map(|s| s.trim().to_string()).unwrap_or_default();
        if token.is_empty() {
            return err_response(ApiError::unauthorized("缺少访问令牌"), origin.as_deref());
        }
        let token_hash = sha256_hex(&token);
        let client: Result<Option<String>, anyhow::Error> = (|| {
            let conn = state.pool.get()?;
            let id: Option<String> = conn.query_row("SELECT id FROM paired_clients WHERE token_hash=?1 AND revoked_at IS NULL", [&token_hash], |r| r.get(0)).optional()?;
            if id.is_some() {
                let _ = conn.execute("UPDATE paired_clients SET last_seen_at=?2 WHERE token_hash=?1", params![token_hash, now_iso()]);
            }
            Ok(id)
        })();
        match client {
            Ok(Some(id)) => { req.extensions_mut().insert(ClientId(id)); }
            Ok(None) => return err_response(ApiError::unauthorized("令牌无效或已吊销，请重新配对"), origin.as_deref()),
            Err(_) => return err_response(ApiError::internal("鉴权查询失败"), origin.as_deref()),
        }
    }
    let mut resp = next.run(req).await;
    cors_headers(&mut resp, origin.as_deref());
    resp
}

#[derive(Clone, Debug)]
pub struct ClientId(pub String);

fn ok_json<T: serde::Serialize>(data: T) -> Json<Value> {
    Json(json!({ "ok": true, "data": data }))
}

async fn health(State(state): State<Arc<AppState>>) -> Json<Value> {
    let paired = state.pool.get().ok().and_then(|c| c.query_row("SELECT COUNT(*) FROM paired_clients WHERE revoked_at IS NULL", [], |r| r.get::<_, i64>(0)).ok()).unwrap_or(0) > 0;
    ok_json(json!({
        "apiVersion": API_VERSION, "appVersion": APP_VERSION, "minExtensionVersion": MIN_EXTENSION_VERSION,
        "paired": paired, "serverTime": now_iso(),
        "uptimeSec": state.started_at.elapsed().as_secs(),
    }))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct PairClaimRequest { code: String, #[serde(default)] client_name: String, #[serde(default)] client_version: String }

fn random_code() -> String {
    let mut rng = rand::thread_rng();
    format!("{:06}", rng.next_u32() % 1_000_000)
}

fn random_token() -> String {
    let mut bytes = [0u8; 32];
    rand::thread_rng().fill_bytes(&mut bytes);
    base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(bytes)
}

pub fn generate_pair_code(state: &AppState) -> ApiResult<Value> {
    let _guard = state.pair_lock.lock();
    let conn = state.pool.get()?;
    let code = random_code();
    let now = chrono::Local::now();
    let expires = (now + chrono::Duration::seconds(PAIR_CODE_TTL_SECS)).to_rfc3339_opts(chrono::SecondsFormat::Secs, false);
    conn.execute(
        "INSERT INTO app_secrets(name, value_hash, value_text, expires_at, created_at, updated_at) VALUES('pair_code',?1,NULL,?2,?3,?3)
         ON CONFLICT(name) DO UPDATE SET value_hash=excluded.value_hash, expires_at=excluded.expires_at, updated_at=excluded.updated_at",
        params![sha256_hex(&format!("er-pair:{code}")), expires, now.to_rfc3339_opts(chrono::SecondsFormat::Secs, false)],
    )?;
    Ok(json!({ "code": code, "expiresAt": expires, "ttlSec": PAIR_CODE_TTL_SECS }))
}

pub fn pairing_status(state: &AppState) -> ApiResult<Value> {
    let conn = state.pool.get()?;
    let mut stmt = conn.prepare("SELECT id, name, origin, extension_version, created_at, last_seen_at FROM paired_clients WHERE revoked_at IS NULL ORDER BY created_at DESC")?;
    let rows = stmt.query_map([], |r| Ok(json!({
        "id": r.get::<_, String>(0)?, "name": r.get::<_, String>(1)?, "origin": r.get::<_, Option<String>>(2)?,
        "extensionVersion": r.get::<_, Option<String>>(3)?, "createdAt": r.get::<_, String>(4)?, "lastSeenAt": r.get::<_, Option<String>>(5)?,
    })))?;
    let mut clients = Vec::new();
    for row in rows { clients.push(row?); }
    Ok(json!({ "clients": clients, "paired": !clients.is_empty() }))
}

async fn pair_claim(State(state): State<Arc<AppState>>, Json(body): Json<PairClaimRequest>) -> Response {
    let result: ApiResult<Value> = (|| {
        let _guard = state.pair_lock.lock();
        let conn = state.pool.get()?;
        let code: String = body.code.chars().filter(|c| c.is_ascii_digit()).collect();
        if code.len() != 6 { return Err(ApiError::new(ER_PAIR_CODE_INVALID, "配对码格式不正确")); }
        let now = chrono::Local::now();
        // 失败冷却检查
        let fail_row: Option<(String, String)> = conn.query_row("SELECT value_text, updated_at FROM app_secrets WHERE name='pair_fail'", [], |r| Ok((r.get::<_, Option<String>>(0)?.unwrap_or_default(), r.get(1)?))).optional()?;
        if let Some((cnt, ts)) = &fail_row {
            if let (Ok(n), Ok(dt)) = (cnt.parse::<i64>(), chrono::DateTime::parse_from_rfc3339(ts)) {
                if n >= PAIR_MAX_FAILURES && (now.signed_duration_since(dt.with_timezone(&chrono::Local))) < chrono::Duration::seconds(PAIR_FAIL_WINDOW_SECS) {
                    return Err(ApiError::new(ER_RATE_LIMITED, "配对失败次数过多，请稍后再试"));
                }
            }
        }
        let record: Option<(String, Option<String>)> = conn.query_row("SELECT value_hash, expires_at FROM app_secrets WHERE name='pair_code'", [], |r| Ok((r.get(0)?, r.get(1)?))).optional()?;
        let (stored_hash, expires_at) = match record {
            Some(r) => r,
            None => return Err(ApiError::new(ER_PAIR_CODE_EXPIRED, "配对码未生成或已使用")),
        };
        let expired = expires_at.as_deref().and_then(|s| chrono::DateTime::parse_from_rfc3339(s).ok()).map(|dt| now > dt.with_timezone(&chrono::Local)).unwrap_or(true);
        let candidate_hash = sha256_hex(&format!("er-pair:{code}"));
        if expired {
            let _ = conn.execute("DELETE FROM app_secrets WHERE name='pair_code'", []);
            return Err(ApiError::new(ER_PAIR_CODE_EXPIRED, "配对码已过期，请在桌面端重新生成"));
        }
        if candidate_hash != stored_hash {
            let prev_count: i64 = conn.query_row("SELECT COALESCE(CAST(value_text AS INTEGER),0) FROM app_secrets WHERE name='pair_fail'", [], |r| r.get(0)).optional()?.unwrap_or(0);
            let new_count = prev_count + 1;
            let _ = conn.execute("INSERT INTO app_secrets(name,value_hash,value_text,expires_at,created_at,updated_at) VALUES('pair_fail','',?1,NULL,?2,?2) ON CONFLICT(name) DO UPDATE SET value_text=excluded.value_text, updated_at=excluded.updated_at", params![new_count.to_string(), now.to_rfc3339_opts(chrono::SecondsFormat::Secs, false)]);
            return Err(ApiError::new(ER_PAIR_CODE_INVALID, "配对码不正确"));
        }
        // 成功：签发令牌，配对码一次性作废
        let token = random_token();
        let client_id = uuid::Uuid::new_v4().to_string();
        let token_hash = sha256_hex(&token);
        let created = now.to_rfc3339_opts(chrono::SecondsFormat::Secs, false);
        conn.execute("INSERT INTO paired_clients(id, name, token_hash, origin, extension_version, created_at, last_seen_at) VALUES(?1,?2,?3,NULL,?4,?5,?5)",
            params![client_id, if body.client_name.is_empty() { "Chrome Extension".to_string() } else { body.client_name.clone() }, token_hash, body.client_version, created])?;
        conn.execute("DELETE FROM app_secrets WHERE name IN ('pair_code','pair_fail')", [])?;
        setting_set_meta(&conn, "paired_at", &created);
        Ok(json!({ "token": token, "clientId": client_id, "apiVersion": API_VERSION, "appVersion": APP_VERSION }))
    })();
    match result {
        Ok(data) => Json(json!({ "ok": true, "data": data })).into_response(),
        Err(e) => {
            // 注意：return 前未加 CORS 头时由 guard 统一补齐（guard 在最外层）
            e.into_response()
        }
    }
}

fn setting_set_meta(conn: &rusqlite::Connection, key: &str, value: &str) {
    let _ = conn.execute("INSERT INTO schema_meta(key,value) VALUES(?1,?2) ON CONFLICT(key) DO UPDATE SET value=excluded.value", params![key, value]);
}

async fn pair_revoke(State(state): State<Arc<AppState>>, req: Request) -> Response {
    let client_id = req.extensions().get::<ClientId>().map(|c| c.0.clone());
    let res: ApiResult<Value> = (|| {
        let conn = state.pool.get()?;
        if let Some(id) = client_id {
            conn.execute("UPDATE paired_clients SET revoked_at=?2 WHERE id=?1 AND revoked_at IS NULL", params![id, now_iso()])?;
        }
        Ok(json!({ "revoked": true }))
    })();
    match res { Ok(d) => ok_json(d).into_response(), Err(e) => e.into_response() }
}

async fn get_snapshot(State(state): State<Arc<AppState>>) -> Response {
    let res: ApiResult<Value> = (|| {
        let conn = state.pool.get()?;
        services::build_snapshot(&state, &conn)
    })();
    match res { Ok(d) => ok_json(d).into_response(), Err(e) => e.into_response() }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct MutationEnvelopeDto { mutation_id: String, op: String, #[serde(default)] captured_at: String, #[serde(default)] payload: Value }

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct MutationsRequest { #[serde(default)] client_id: String, mutations: Vec<MutationEnvelopeDto> }

async fn post_mutations(State(state): State<Arc<AppState>>, Json(body): Json<MutationsRequest>) -> Response {
    let res: ApiResult<Value> = (|| {
        if body.mutations.len() > 200 { return Err(ApiError::new(ER_PAYLOAD_TOO_LARGE, "单批最多 200 条变更")); }
        let mut results = Vec::with_capacity(body.mutations.len());
        for m in &body.mutations {
            if m.mutation_id.trim().is_empty() || m.mutation_id.len() > 80 {
                results.push(json!({ "mutationId": m.mutation_id, "ok": false, "code": ER_VALIDATION_FAILED, "message": "mutationId 非法" }));
                continue;
            }
            results.push(services::apply_mutation(&state, &body.client_id, &m.mutation_id, &m.op, &m.payload));
        }
        Ok(json!({ "results": results }))
    })();
    match res { Ok(d) => ok_json(d).into_response(), Err(e) => e.into_response() }
}

async fn ai_word_meanings(State(state): State<Arc<AppState>>, Json(body): Json<Value>) -> Response {
    match ai::ai_word_meanings(state.as_ref(), &body).await {
        Ok(d) => ok_json(d).into_response(),
        Err(e) => e.into_response(),
    }
}

async fn ai_sentence_structure(State(state): State<Arc<AppState>>, Json(body): Json<Value>) -> Response {
    match ai::ai_sentence_structure(state.as_ref(), &body).await {
        Ok(d) => ok_json(d).into_response(),
        Err(e) => e.into_response(),
    }
}

async fn ai_translate(State(state): State<Arc<AppState>>, Json(body): Json<Value>) -> Response {
    match ai::ai_translate(state.as_ref(), &body).await {
        Ok(d) => ok_json(d).into_response(),
        Err(e) => e.into_response(),
    }
}

async fn ai_status(State(state): State<Arc<AppState>>) -> Response {
    match state.pool.get() {
        Ok(conn) => ok_json(ai::ai_status(&conn)).into_response(),
        Err(e) => ApiError::internal(e.to_string()).into_response(),
    }
}

pub fn startup_pair_code_cleanup(state: &AppState) {
    if let Ok(conn) = state.pool.get() {
        let _ = conn.execute("DELETE FROM app_secrets WHERE name='pair_code'", []);
    }
}

pub fn _unused_headers(_h: &HeaderMap) {}
