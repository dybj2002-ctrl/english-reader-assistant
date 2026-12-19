use english_reader_lib::{api, db, packs::PackBundle, services, state::AppState};
use serde_json::{json, Value};
use std::sync::Arc;

fn temp_state() -> Arc<AppState> {
    let dir = std::env::temp_dir().join(format!("er-smoke-{}", uuid::Uuid::new_v4()));
    let log_dir = dir.join("logs");
    std::fs::create_dir_all(&log_dir).unwrap();
    let pool = db::init_memory_pool().unwrap();
    Arc::new(AppState::new(pool, dir, log_dir, PackBundle::load().unwrap()))
}

#[test]
fn services_core_flow() {
    let state = temp_state();
    let mut conn = state.pool.get().unwrap();
    let now = db::now_iso();
    let w = services::add_word(&mut conn, &serde_json::from_value(json!({
        "lemma": "ubiquitous", "surface": "Ubiquitous", "kind": "word", "level": "L3",
        "concept": { "phonetic": "/juːˈbɪkwɪtəs/", "pos": "adj.", "meaningZh": "无处不在的" },
        "example": { "sentenceText": "Smartphones are ubiquitous in modern life." },
        "source": { "url": "https://www.economist.com/leaders/2026/12/17/test?utm_source=x", "title": "Test article" }
    })).unwrap(), &now).unwrap();
    let wid = w["itemId"].as_i64().or_else(|| w["id"].as_i64()).expect("word item id");
    // 重复添加同一词应走追加例句路径
    let w2 = services::add_word(&mut conn, &serde_json::from_value(json!({
        "lemma": "Ubiquitous", "kind": "word",
        "example": { "sentenceText": "Drones are becoming ubiquitous." }
    })).unwrap(), &now).unwrap();
    assert_eq!(w2["itemId"].as_i64().or_else(|| w2["id"].as_i64()), Some(wid));

    let s = services::add_sentence(&mut conn, &serde_json::from_value(json!({
        "text": "The quick brown fox jumps over the lazy dog.",
        "translation": "敏捷的棕色狐狸跳过了懒狗。",
        "source": { "url": "https://www.economist.com/leaders/2026/12/17/test", "title": "Test article" }
    })).unwrap(), &now).unwrap();
    assert!(s["itemId"].as_i64().is_some());
    assert!(services::check_sentence_duplicate(&conn, "The quick brown fox jumps over the lazy dog.").unwrap().is_some());

    let sum = services::today_summary(&state, &conn).unwrap();
    assert!(sum["quota"].is_object());
    let sess = services::get_or_create_session(&state, &conn, "mixed").unwrap();
    assert!(sess["total"].as_i64().unwrap() >= 2);
    let rated = services::rate_item(&state, wid, "good", "new", sess["id"].as_str(), Some(1200)).unwrap();
    assert_eq!(rated["countsForAccuracy"], json!(true));
    let snap = services::build_snapshot(&state, &conn).unwrap();
    assert!(snap["reading"].is_object());
    assert_eq!(snap["words"].as_array().unwrap().len(), 1);
    let stats = services::stats_overview(&state, &conn).unwrap();
    assert!(stats["totals"].is_object());
    assert_eq!(services::list_trash(&conn).unwrap().len(), 0);
    assert_eq!(services::list_cleanup(&conn, &now).unwrap(), 0);
    let b = services::backup_now(&state).unwrap();
    assert!(std::path::Path::new(&b).exists());

    // apply_mutation + 幂等 + 撤销
    let m1 = services::apply_mutation(&state, "c1", "m-1", "word.add", &json!({ "lemma": "ephemeral", "kind": "word", "concept": { "meaningZh": "短暂的" } }));
    assert_eq!(m1["ok"], json!(true));
    let m1b = services::apply_mutation(&state, "c1", "m-1", "word.add", &json!({ "lemma": "ephemeral", "kind": "word" }));
    assert_eq!(m1b["ok"], json!(true));
    let m2 = services::apply_mutation(&state, "c1", "m-2", "setting.set", &json!({ "key": "level.current", "value": "L4" }));
    assert_eq!(m2["ok"], json!(true));
    let m3 = services::apply_mutation(&state, "c1", "m-3", "example.append", &json!({ "lemma": "ubiquitous", "kind": "word", "example": { "sentenceText": "Change is ubiquitous." } }));
    assert_eq!(m3["ok"], json!(true));
    let m4 = services::apply_mutation(&state, "c1", "m-4", "undo", &json!({ "targetMutationId": "m-1" }));
    assert_eq!(m4["ok"], json!(true));
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn http_api_flow() {
    let state = temp_state();
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    let router = api::build_router(state.clone());
    tokio::spawn(async move { let _ = axum::serve(listener, router).await; });
    let base = format!("http://{addr}");
    let c = reqwest::Client::new();

    // health（公开端点）
    let r = c.get(format!("{base}/v1/health")).header("x-er-client", "ext/0.1.0").send().await.unwrap();
    assert_eq!(r.status(), 200);
    let v: Value = r.json().await.unwrap();
    assert_eq!(v["ok"], json!(true));

    // 缺 token → 401
    let r = c.get(format!("{base}/v1/snapshot")).header("x-er-client", "ext/0.1.0").send().await.unwrap();
    assert_eq!(r.status(), 401);
    // 旧版本扩展 → 426
    let r = c.get(format!("{base}/v1/snapshot")).header("x-er-client", "ext/0.0.1").send().await.unwrap();
    assert_eq!(r.status(), 426);
    // 非法 Origin → 403
    let r = c.post(format!("{base}/v1/pair/claim")).header("Origin", "https://evil.example").header("x-er-client", "ext/0.1.0").json(&json!({"code":"000000"})).send().await.unwrap();
    assert_eq!(r.status(), 403);

    // 配对
    let code = api::generate_pair_code(&state).unwrap();
    let pcode = code["code"].as_str().unwrap().to_string();
    assert_eq!(pcode.len(), 6);
    let r = c.post(format!("{base}/v1/pair/claim")).header("x-er-client", "ext/0.1.0").json(&json!({"code": pcode, "clientName": "Smoke", "clientVersion": "0.1.0"})).send().await.unwrap();
    let status = r.status();
    let v: Value = r.json().await.unwrap();
    assert_eq!(status, 200, "claim failed: {v}");
    let token = v["data"]["token"].as_str().unwrap().to_string();
    let auth = format!("Bearer {token}");

    // snapshot
    let r = c.get(format!("{base}/v1/snapshot")).header("x-er-client", "ext/0.1.0").header("authorization", &auth).send().await.unwrap();
    let st = r.status();
    let sv: Value = r.json().await.unwrap();
    assert_eq!(st, 200, "snapshot failed: {sv}");
    assert!(sv["data"]["words"].is_array());

    // mutations
    let r = c.post(format!("{base}/v1/mutations")).header("x-er-client", "ext/0.1.0").header("authorization", &auth)
        .json(&json!({"clientId": "smoke", "mutations": [
            {"mutationId": "sm-1", "op": "word.add", "capturedAt": db::now_iso(), "payload": {"lemma": "resilient", "surface": "Resilient", "kind": "word", "concept": {"meaningZh": "有韧性的"}, "example": {"sentenceText": "The economy proved resilient."}}},
            {"mutationId": "sm-2", "op": "sentence.add", "capturedAt": db::now_iso(), "payload": {"text": "This is a smoke test sentence for the API."}}
        ]})).send().await.unwrap();
    let st = r.status();
    let mv: Value = r.json().await.unwrap();
    assert_eq!(st, 200, "mutations failed: {mv}");
    assert_eq!(mv["data"]["results"][0]["ok"], json!(true));
    assert_eq!(mv["data"]["results"][1]["ok"], json!(true));

    // AI（未配置 Key 时也应返回 200 + 结构化错误，不崩溃）
    let r = c.get(format!("{base}/v1/ai/status")).header("x-er-client", "ext/0.1.0").header("authorization", &auth).send().await.unwrap();
    let st = r.status();
    let av: Value = r.json().await.unwrap();
    assert_eq!(st, 200);
    assert_eq!(av["data"]["configured"], json!(false));
    let r = c.post(format!("{base}/v1/ai/translate")).header("x-er-client", "ext/0.1.0").header("authorization", &auth).json(&json!({"texts": ["Hello world."]})).send().await.unwrap();
    assert_eq!(r.status(), 200);
    let tv: Value = r.json().await.unwrap();
    assert_eq!(tv["data"]["status"], json!("failed"));

    // revoke 后旧 token 401
    let r = c.post(format!("{base}/v1/pair/revoke")).header("x-er-client", "ext/0.1.0").header("authorization", &auth).send().await.unwrap();
    assert_eq!(r.status(), 200);
    let r = c.get(format!("{base}/v1/snapshot")).header("x-er-client", "ext/0.1.0").header("authorization", &auth).send().await.unwrap();
    assert_eq!(r.status(), 401);
}