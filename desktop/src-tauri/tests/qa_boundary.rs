//! QA-authored boundary checks, independent of the shipped fixture runner.
//! Mirrors tests/qa-boundary.test.ts so TS and Rust can be compared by hand.

use english_reader_lib::{db, packs::PackBundle, review, services, state::AppState};
use review::{ReviewRules, ReviewState, StubbornRules};
use serde_json::{json, Value};
use std::sync::Arc;

fn rules() -> ReviewRules {
    serde_json::from_str(include_str!("../../../data-packs/src/rules/review-rules.json")).unwrap()
}

fn temp_state() -> Arc<AppState> {
    let dir = std::env::temp_dir().join(format!("er-qa-{}", uuid::Uuid::new_v4()));
    let log_dir = dir.join("logs");
    std::fs::create_dir_all(&log_dir).unwrap();
    Arc::new(AppState::new(
        db::init_memory_pool().unwrap(),
        dir,
        log_dir,
        PackBundle::load().unwrap(),
    ))
}

#[test]
fn qa_first_learning_chain_is_1_2_4_days() {
    let (r, sr) = (rules(), StubbornRules::default());
    let mut s = ReviewState::default();
    let out = review::rate(&s, "good", "new", "2026-12-17", "2026-12-17T09:00:00+08:00", &r, &sr, "normal");
    s = out.next;
    assert_eq!(s.state, "learning");
    assert_eq!(s.due_day.as_deref(), Some("2026-12-18"));

    let out = review::rate(&s, "good", "review", "2026-12-18", "2026-12-18T09:00:00+08:00", &r, &sr, "normal");
    s = out.next;
    assert_eq!(s.step_index, 2);
    assert_eq!(s.due_day.as_deref(), Some("2026-12-20"));

    let out = review::rate(&s, "good", "review", "2026-12-20", "2026-12-20T09:00:00+08:00", &r, &sr, "normal");
    s = out.next;
    assert_eq!(s.state, "review");
    assert_eq!(s.due_day.as_deref(), Some("2026-12-24"));
}

#[test]
fn qa_mastered_probe_then_again_reverts_to_review() {
    let (r, sr) = (rules(), StubbornRules::default());
    let mut s = ReviewState {
        item_id: 2,
        state: "mastered".into(),
        step_index: 4,
        probe_index: 0,
        due_day: Some("2027-01-15".into()),
        consecutive_good: 3,
        good_count: 5,
        review_count: 5,
        mastery: 80,
        mastered_at: Some("2026-12-16T09:00:00+08:00".into()),
        ..Default::default()
    };

    let out = review::rate(&s, "good", "probe", "2027-01-15", "2027-01-15T09:00:00+08:00", &r, &sr, "normal");
    s = out.next;
    assert_eq!(s.state, "mastered");
    assert_eq!(s.probe_index, 1);
    assert_eq!(s.due_day.as_deref(), Some("2027-04-15"));

    let out = review::rate(&s, "good", "probe", "2027-04-15", "2027-04-15T09:00:00+08:00", &r, &sr, "normal");
    s = out.next;
    assert_eq!(s.probe_index, 2);
    assert_eq!(s.due_day.as_deref(), Some("2027-10-12"));

    let out = review::rate(&s, "again", "probe", "2027-10-12", "2027-10-12T09:00:00+08:00", &r, &sr, "normal");
    assert_eq!(out.next.state, "review");
    assert_eq!(out.next.mastered_at, None);
    assert_eq!(out.next.probe_index, 0);
    assert_eq!(out.next.step_index, 0);
    assert_eq!(out.next.due_day.as_deref(), Some("2027-10-13"));
    assert!(out.loop_today);
}

#[test]
fn qa_mutation_whitelist_idempotency_and_undo_deviation() {
    let state = temp_state();
    let apply = |id: &str, op: &str, payload: Value| {
        services::apply_mutation(&state, "qa-client", id, op, &payload)
    };

    // Unknown key must be rejected by the same whitelist as the TS constant.
    let bad = apply("qa-bad", "setting.set", json!({ "key": "ai.baseUrl", "value": "https://evil.example" }));
    assert_eq!(bad["ok"], json!(false));
    assert!(bad["message"].as_str().unwrap().contains("不允许"));

    let good = apply(
        "qa-1",
        "setting.set",
        json!({ "key": "annotation.density", "value": "strong" }),
    );
    assert_eq!(good["ok"], json!(true));

    // Replay with the same mutationId but a different value returns the stored result.
    let replay = apply(
        "qa-1",
        "setting.set",
        json!({ "key": "annotation.density", "value": "light" }),
    );
    assert_eq!(replay["ok"], json!(true));
    assert_eq!(replay["data"]["value"], json!("strong"));

    // Documented deviation: undo of setting.set returns noop (not ER-1009).
    let undo = apply("qa-2", "undo", json!({ "targetMutationId": "qa-1" }));
    assert_eq!(undo["ok"], json!(true));
    assert_eq!(undo["data"]["undone"], json!("noop"));
}
