use crate::db::add_days;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;

fn default_state() -> String { "new".into() }

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct ReviewState {
    pub item_id: i64,
    pub state: String,
    pub step_index: i64,
    pub due_day: Option<String>,
    pub mastered_at: Option<String>,
    pub probe_index: i64,
    pub last_reviewed_at: Option<String>,
    pub review_count: i64,
    pub good_count: i64,
    pub hard_count: i64,
    pub forget_count: i64,
    pub consecutive_good: i64,
    pub consecutive_forget: i64,
    pub mastery: i64,
    pub stubborn: bool,
    pub stubborn_since: Option<String>,
    pub stubborn_cleared_at: Option<String>,
    pub muted_until_day: Option<String>,
    pub loop_day: Option<String>,
    pub loop_count: i64,
    pub loop_pending_today: bool,
}

impl Default for ReviewState {
    fn default() -> Self {
        Self {
            item_id: 0, state: default_state(), step_index: 0, due_day: None, mastered_at: None, probe_index: 0,
            last_reviewed_at: None, review_count: 0, good_count: 0, hard_count: 0, forget_count: 0,
            consecutive_good: 0, consecutive_forget: 0, mastery: 0, stubborn: false, stubborn_since: None,
            stubborn_cleared_at: None, muted_until_day: None, loop_day: None, loop_count: 0, loop_pending_today: false,
        }
    }
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MasteryWeights { pub step_weight: i64, pub good_weight: i64, pub forget_weight: i64, pub mastered_at: i64 }

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Quotas { pub new_words: i64, pub review_words: i64, pub new_sentences: i64, pub review_sentences: i64 }

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ReviewRules {
    pub steps: Vec<i64>,
    pub speed_factor: HashMap<String, f64>,
    pub hard_factor: f64,
    pub again_revert: String,
    pub max_loops_per_day: i64,
    pub mastery: MasteryWeights,
    pub mastered_min_consecutive_good: i64,
    pub mastered_probe_days: Vec<i64>,
    pub mastered_probe_min_days: i64,
    pub mastered_probes_per_day: i64,
    pub quotas: Quotas,
    pub limits: HashMap<String, i64>,
}

impl ReviewRules {
    pub fn speed(&self, speed: &str) -> f64 { *self.speed_factor.get(speed).unwrap_or(&1.0) }
    pub fn limit(&self, key: &str, default: i64) -> i64 { *self.limits.get(key).unwrap_or(&default) }
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StubbornRules {
    pub total_forget_gte: i64,
    pub consecutive_forget_gte: i64,
    pub mastery_lte: i64,
    pub mastery_review_count_gte: i64,
    pub clear_consecutive_good_gte: i64,
    pub clear_mastery_gte: i64,
    pub mute_days: i64,
}

impl Default for StubbornRules {
    fn default() -> Self {
        Self { total_forget_gte: 3, consecutive_forget_gte: 2, mastery_lte: 20, mastery_review_count_gte: 3, clear_consecutive_good_gte: 2, clear_mastery_gte: 60, mute_days: 7 }
    }
}

#[derive(Clone, Debug)]
pub struct RateOutcome {
    pub next: ReviewState,
    pub loop_today: bool,
    pub stubborn_changed: bool,
    pub counts_for_accuracy: bool,
    pub skipped: bool,
}

fn clamp(v: i64, lo: i64, hi: i64) -> i64 { v.max(lo).min(hi) }

pub fn effective_steps(rules: &ReviewRules, speed: &str) -> Vec<i64> {
    let f = rules.speed(speed);
    rules.steps.iter().map(|&s| ((s as f64 * f).round() as i64).max(1)).collect()
}

pub fn compute_mastery(r: &ReviewState, rules: &ReviewRules) -> i64 {
    let m = &rules.mastery;
    clamp(r.step_index.max(0) * m.step_weight + r.consecutive_good * m.good_weight - r.forget_count * m.forget_weight, 0, 100)
}

pub fn is_stubborn(r: &ReviewState, sr: &StubbornRules) -> bool {
    r.forget_count >= sr.total_forget_gte
        || r.consecutive_forget >= sr.consecutive_forget_gte
        || (r.mastery <= sr.mastery_lte && r.review_count >= sr.mastery_review_count_gte)
}

pub fn is_stubborn_cleared(r: &ReviewState, sr: &StubbornRules) -> bool {
    r.consecutive_good >= sr.clear_consecutive_good_gte || r.mastery >= sr.clear_mastery_gte
}

fn update_stubborn(r: &mut ReviewState, sr: &StubbornRules, now: &str) {
    let now_stubborn = is_stubborn(r, sr);
    let cleared_now = is_stubborn_cleared(r, sr);
    if !r.stubborn && now_stubborn {
        r.stubborn = true;
        r.stubborn_since = Some(now.to_string());
        r.stubborn_cleared_at = None;
    } else if r.stubborn && cleared_now {
        r.stubborn = false;
        r.stubborn_cleared_at = Some(now.to_string());
    }
}

/// 调度核心纯函数（与 packages/shared/src/review.ts 同算法，scheduler-cases.json 对拍）
pub fn rate(
    input: &ReviewState,
    rating: &str,
    queue: &str,
    today: &str,
    now_in: &str,
    rules: &ReviewRules,
    sr: &StubbornRules,
    speed: &str,
) -> RateOutcome {
    let mut r = input.clone();
    if rating == "skip" {
        return RateOutcome { next: r, loop_today: false, stubborn_changed: false, counts_for_accuracy: false, skipped: true };
    }
    let mut now = now_in.to_string();
    if let Some(last) = &r.last_reviewed_at {
        if now.as_str() < last.as_str() { now = last.clone(); }
    }
    let steps = effective_steps(rules, speed);
    let probe_days = &rules.mastered_probe_days;
    let was_stubborn = r.stubborn;
    let mut loop_today = false;

    let apply_loop = |r: &mut ReviewState, loop_today: &mut bool| {
        if r.loop_day.as_deref() != Some(today) {
            r.loop_day = Some(today.to_string());
            r.loop_count = 0;
        }
        if r.loop_count < rules.max_loops_per_day {
            r.loop_pending_today = true;
            r.loop_count += 1;
            *loop_today = true;
        }
    };

    let is_probe = r.state == "mastered" && queue == "probe";
    if is_probe {
        r.review_count += 1;
        r.last_reviewed_at = Some(now.clone());
        match rating {
            "good" => {
                r.consecutive_good += 1;
                r.consecutive_forget = 0;
                r.good_count += 1;
                let max_idx = probe_days.len().saturating_sub(1) as i64;
                r.probe_index = (r.probe_index + 1).min(max_idx);
                let days = *probe_days.get(r.probe_index as usize).unwrap_or(&30);
                r.due_day = Some(add_days(today, days));
                r.state = "mastered".into();
            }
            "hard" => {
                r.consecutive_good = 0;
                r.hard_count += 1;
                // D2：按当前档抽查间隔折半，再回退一档
                let cur = r.probe_index.min(probe_days.len().saturating_sub(1) as i64).max(0) as usize;
                let half = (*probe_days.get(cur).unwrap_or(&30) as f64 * rules.hard_factor).round() as i64;
                r.probe_index = (r.probe_index - 1).max(0);
                r.due_day = Some(add_days(today, rules.mastered_probe_min_days.max(half)));
                r.state = "mastered".into();
            }
            _ => {
                r.consecutive_forget += 1;
                r.consecutive_good = 0;
                r.forget_count += 1;
                r.state = "review".into();
                r.mastered_at = None;
                r.probe_index = 0;
                r.step_index = if rules.again_revert == "halved" { (r.step_index / 2 - 1).max(0) } else { 0 };
                let idx = (r.step_index as usize).min(steps.len().saturating_sub(1));
                r.due_day = Some(add_days(today, *steps.get(idx).unwrap_or(&1)));
                apply_loop(&mut r, &mut loop_today);
            }
        }
        r.mastery = compute_mastery(&r, rules);
        update_stubborn(&mut r, sr, &now);
        if rating == "good" || rating == "hard" { r.state = "mastered".into(); }
        return RateOutcome { stubborn_changed: was_stubborn != r.stubborn, next: r, loop_today, counts_for_accuracy: true, skipped: false };
    }

    // 常规路径（review / new / loop）
    let max_idx = steps.len().saturating_sub(1) as i64;
    let idx = clamp(r.step_index, 0, max_idx) as usize;
    match rating {
        "good" => {
            r.consecutive_good += 1;
            r.consecutive_forget = 0;
            r.good_count += 1;
            r.due_day = Some(add_days(today, *steps.get(idx).unwrap_or(&1)));
            r.step_index = (r.step_index + 1).min(max_idx);
        }
        "hard" => {
            r.consecutive_good = 0;
            r.hard_count += 1;
            let days = ((*steps.get(idx).unwrap_or(&1) as f64) * rules.hard_factor).ceil() as i64;
            r.due_day = Some(add_days(today, days.max(1)));
        }
        _ => {
            r.consecutive_forget += 1;
            r.consecutive_good = 0;
            r.forget_count += 1;
            r.step_index = if rules.again_revert == "halved" { (r.step_index / 2 - 1).max(0) } else { 0 };
            let ni = (r.step_index as usize).min(steps.len().saturating_sub(1));
            r.due_day = Some(add_days(today, *steps.get(ni).unwrap_or(&1)));
            r.mastered_at = None;
            r.probe_index = 0;
            apply_loop(&mut r, &mut loop_today);
        }
    }
    r.review_count += 1;
    r.last_reviewed_at = Some(now.clone());
    r.mastery = compute_mastery(&r, rules);

    if r.mastery >= rules.mastery.mastered_at && r.consecutive_good >= rules.mastered_min_consecutive_good {
        if r.state != "mastered" {
            r.state = "mastered".into();
            r.mastered_at = Some(now.clone());
            r.probe_index = 0;
            r.due_day = Some(add_days(today, *probe_days.first().unwrap_or(&30)));
        } else {
            r.state = "mastered".into();
        }
    } else if r.step_index >= 3 {
        r.state = "review".into();
    } else {
        r.state = "learning".into();
    }
    if queue == "loop" { r.loop_pending_today = false; }
    update_stubborn(&mut r, sr, &now);
    let stubborn_changed = was_stubborn != r.stubborn;
    RateOutcome { next: r, loop_today, stubborn_changed, counts_for_accuracy: true, skipped: false }
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct QueueCandidate {
    pub id: i64,
    pub kind: String,
    pub state: String,
    pub due_day: Option<String>,
    #[serde(default)]
    pub stubborn: bool,
    #[serde(default)]
    pub mastery: i64,
    #[serde(default)]
    pub step_index: i64,
    #[serde(default)]
    pub created_at: String,
    #[serde(default)]
    pub probe_index: i64,
    #[serde(default)]
    pub loop_pending: bool,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct QueueEntry {
    pub id: i64,
    pub queue: String,
    pub kind: String,
}

/// 队列构建纯函数（与 TS buildQueuePure 对拍）
pub fn build_queue_pure(
    today: &str,
    counters: &HashMap<String, i64>,
    quotas: &HashMap<String, i64>,
    probe_limit: i64,
    items: &[QueueCandidate],
) -> Vec<QueueEntry> {
    let mut out = Vec::new();
    for kind in ["word", "sentence"] {
        let pool: Vec<&QueueCandidate> = items.iter().filter(|i| i.kind == kind).collect();
        let (review_key, new_key, probe_key, quota_review, quota_new) = if kind == "word" {
            ("review_words", "new_words", "probe_words", *quotas.get("reviewWords").unwrap_or(&80), *quotas.get("newWords").unwrap_or(&15))
        } else {
            ("review_sentences", "new_sentences", "probe_sentences", *quotas.get("reviewSentences").unwrap_or(&10), *quotas.get("newSentences").unwrap_or(&3))
        };

        let mut due: Vec<&QueueCandidate> = pool.iter().filter(|i| {
            (i.state == "learning" || i.state == "review") && i.due_day.as_deref().map_or(false, |d| d <= today)
        }).copied().collect();
        due.sort_by(|a, b| {
            (b.stubborn as i32).cmp(&(a.stubborn as i32))
                .then(a.due_day.cmp(&b.due_day))
                .then(a.mastery.cmp(&b.mastery))
                .then(a.id.cmp(&b.id))
        });
        let always: Vec<&QueueCandidate> = due.iter().filter(|i| i.stubborn).copied().collect();
        let normal: Vec<&QueueCandidate> = due.iter().filter(|i| !i.stubborn).copied().collect();
        let review_quota = (quota_review - counters.get(review_key).copied().unwrap_or(0)).max(0) as usize;
        for i in always.iter().chain(normal.iter().take(review_quota)) {
            out.push(QueueEntry { id: i.id, queue: "review".into(), kind: kind.into() });
        }

        let mut new_cands: Vec<&QueueCandidate> = pool.iter().filter(|i| i.state == "new").copied().collect();
        new_cands.sort_by(|a, b| a.created_at.cmp(&b.created_at).then_with(|| a.id.cmp(&b.id)));
        let new_quota = (quota_new - counters.get(new_key).copied().unwrap_or(0)).max(0) as usize;
        for i in new_cands.into_iter().take(new_quota) {
            out.push(QueueEntry { id: i.id, queue: "new".into(), kind: kind.into() });
        }

        let mut loops: Vec<&QueueCandidate> = pool.iter().filter(|i| i.loop_pending).copied().collect();
        loops.sort_by_key(|i| i.id);
        for i in loops {
            out.push(QueueEntry { id: i.id, queue: "loop".into(), kind: kind.into() });
        }

        let mut probe_due: Vec<&QueueCandidate> = pool.iter().filter(|i| {
            i.state == "mastered" && i.due_day.as_deref().map_or(false, |d| d <= today)
        }).copied().collect();
        probe_due.sort_by(|a, b| a.due_day.cmp(&b.due_day).then_with(|| a.probe_index.cmp(&b.probe_index)).then_with(|| a.id.cmp(&b.id)));
        let probe_quota = (probe_limit - counters.get(probe_key).copied().unwrap_or(0)).max(0) as usize;
        for i in probe_due.into_iter().take(probe_quota) {
            out.push(QueueEntry { id: i.id, queue: "probe".into(), kind: kind.into() });
        }
    }
    out
}

pub fn compute_streak(active_days: &[String], today: &str) -> i64 {
    use std::collections::HashSet;
    let set: HashSet<&str> = active_days.iter().map(|s| s.as_str()).collect();
    let mut cursor = if set.contains(today) { today.to_string() } else { add_days(today, -1) };
    if !set.contains(cursor.as_str()) { return 0; }
    let mut n = 0;
    while set.contains(cursor.as_str()) {
        n += 1;
        cursor = add_days(&cursor, -1);
    }
    n
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::Value;

    const REVIEW_RULES_JSON: &str = include_str!("../../../data-packs/src/rules/review-rules.json");
    const STUBBORN_RULES_JSON: &str = include_str!("../../../data-packs/src/rules/stubborn-rules.json");
    const CASES_JSON: &str = include_str!("../../../tests/fixtures/scheduler-cases.json");

    fn merge(base: &Value, patch: &Value) -> Value {
        let mut out = base.clone();
        if let (Some(o), Some(p)) = (out.as_object_mut(), patch.as_object()) {
            for (k, v) in p {
                o.insert(k.clone(), v.clone());
            }
        }
        out
    }

    fn state_from(partial: &Value, base: &Value) -> ReviewState {
        let merged = merge(base, partial);
        serde_json::from_value(merged).expect("parse state")
    }

    fn rules_from(patch: Option<&Value>) -> ReviewRules {
        let base: Value = serde_json::from_str(REVIEW_RULES_JSON).unwrap();
        let merged = match patch { Some(p) => merge(&base, p), None => base };
        serde_json::from_value(merged).expect("parse rules")
    }

    fn stubborn_from(patch: Option<&Value>) -> StubbornRules {
        let base: Value = serde_json::from_str(STUBBORN_RULES_JSON).unwrap();
        let merged = match patch { Some(p) => merge(&base, p), None => base };
        serde_json::from_value(merged).expect("parse stubborn rules")
    }

    fn assert_expect(next: &ReviewState, outcome: &RateOutcome, expect: &Value, case_id: &str) {
        let actual = serde_json::to_value(next).unwrap();
        let extra = serde_json::json!({
            "loopToday": outcome.loop_today,
            "stubbornChanged": outcome.stubborn_changed,
            "countsForAccuracy": outcome.counts_for_accuracy,
            "skipped": outcome.skipped,
        });
        for (k, v) in expect.as_object().unwrap() {
            let got = actual.get(k).or_else(|| extra.get(k)).cloned().unwrap_or(Value::Null);
            assert_eq!(&got, v, "case {case_id} field {k}: expected {v}, got {got}");
        }
    }

    #[test]
    fn scheduler_cases_match_fixture() {
        let v: Value = serde_json::from_str(CASES_JSON).unwrap();
        let base = serde_json::json!({ "itemId": 1 });
        let cases = v["cases"].as_array().unwrap();
        assert_eq!(cases.len(), 33, "fixture 应包含 33 条 rate 用例");
        for c in cases {
            let id = c["id"].as_str().unwrap();
            let state = state_from(&c["state"], &base);
            let rules = rules_from(c.get("rules").filter(|r| !r.is_null()));
            let sr = stubborn_from(c.get("stubbornRules").filter(|r| !r.is_null()));
            let today = c.get("today").and_then(|t| t.as_str()).unwrap_or(v["today"].as_str().unwrap());
            let now = c.get("now").and_then(|t| t.as_str()).unwrap_or(v["now"].as_str().unwrap());
            let speed = c.get("speed").and_then(|s| s.as_str()).unwrap_or("normal");
            let out = rate(&state, c["rating"].as_str().unwrap(), c["queue"].as_str().unwrap(), today, now, &rules, &sr, speed);
            assert_expect(&out.next, &out, &c["expect"], id);
        }
    }

    #[test]
    fn queue_cases_match_fixture() {
        let v: Value = serde_json::from_str(CASES_JSON).unwrap();
        for c in v["queueCases"].as_array().unwrap() {
            let id = c["id"].as_str().unwrap();
            let counters: HashMap<String, i64> = c["counters"].as_object().unwrap().iter().map(|(k, v)| (k.clone(), v.as_i64().unwrap())).collect();
            let quotas: HashMap<String, i64> = c["quotas"].as_object().unwrap().iter().map(|(k, v)| (k.clone(), v.as_i64().unwrap())).collect();
            let items: Vec<QueueCandidate> = serde_json::from_value(c["items"].clone()).unwrap();
            let out = build_queue_pure(c["today"].as_str().unwrap(), &counters, &quotas, c["probeLimit"].as_i64().unwrap(), &items);
            let order: Vec<String> = out.iter().map(|e| format!("{}:{}", e.queue, e.id)).collect();
            let expected: Vec<String> = c["queueExpect"]["order"].as_array().unwrap().iter().map(|x| x.as_str().unwrap().to_string()).collect();
            assert_eq!(order, expected, "queue case {id}");
        }
    }

    #[test]
    fn streak_counts_backwards_from_today_or_yesterday() {
        let days = vec!["2026-12-15".to_string(), "2026-12-16".to_string(), "2026-12-17".to_string()];
        assert_eq!(compute_streak(&days, "2026-12-17"), 3);
        assert_eq!(compute_streak(&days, "2026-12-18"), 3);
        assert_eq!(compute_streak(&days, "2026-12-19"), 0);
    }
}