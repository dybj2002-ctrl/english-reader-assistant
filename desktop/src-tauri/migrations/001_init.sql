-- 001_init.sql — 架构 §4.1 / §4.2 全量 DDL（SQLite ≥ 3.35）
CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value_json TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  kind TEXT NOT NULL CHECK (kind IN ('word','sentence')),
  word_kind TEXT CHECK (word_kind IN ('word','phrase')),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','trashed')),
  lang TEXT NOT NULL DEFAULT 'en',
  text_hash TEXT,
  content_version INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  deleted_at TEXT
);
-- SQLite 不允许 DEFAULT 重复，重建为单 DEFAULT（保持幂等）
CREATE INDEX IF NOT EXISTS idx_items_kind_status ON items(kind, status, id);
CREATE INDEX IF NOT EXISTS idx_items_deleted ON items(deleted_at);

CREATE TABLE IF NOT EXISTS words (
  item_id INTEGER PRIMARY KEY REFERENCES items(id) ON DELETE CASCADE,
  lemma TEXT NOT NULL,
  lemma_lower TEXT NOT NULL,
  phonetic TEXT,
  pos TEXT,
  meaning_primary TEXT,
  meaning_alt_json TEXT NOT NULL DEFAULT '[]',
  meaning_source TEXT NOT NULL DEFAULT 'none' CHECK (meaning_source IN ('none','data_pack','ai','online','manual')),
  meaning_edited_by_user INTEGER NOT NULL DEFAULT 0,
  level_at_capture TEXT,
  origin TEXT NOT NULL DEFAULT 'web' CHECK (origin IN ('web','manual','import')),
  note TEXT,
  word_kind TEXT NOT NULL DEFAULT 'word' CHECK (word_kind IN ('word','phrase')),
  UNIQUE (lemma_lower, word_kind)
);
CREATE INDEX IF NOT EXISTS idx_words_lemma ON words(lemma_lower);

CREATE TABLE IF NOT EXISTS word_surfaces (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  word_item_id INTEGER NOT NULL REFERENCES words(item_id) ON DELETE CASCADE,
  surface TEXT NOT NULL,
  UNIQUE (word_item_id, surface)
);

CREATE TABLE IF NOT EXISTS examples (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  word_item_id INTEGER NOT NULL REFERENCES items(id) ON DELETE CASCADE,
  sentence_text TEXT NOT NULL,
  norm_hash TEXT NOT NULL,
  highlight_surface TEXT,
  highlight_start INTEGER,
  highlight_len INTEGER,
  is_truncated INTEGER NOT NULL DEFAULT 0,
  is_hidden INTEGER NOT NULL DEFAULT 0,
  seq INTEGER NOT NULL DEFAULT 0,
  source_id INTEGER,
  captured_at TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE (word_item_id, norm_hash)
);
CREATE INDEX IF NOT EXISTS idx_examples_word ON examples(word_item_id, is_hidden, seq);

CREATE TABLE IF NOT EXISTS sentences (
  item_id INTEGER PRIMARY KEY REFERENCES items(id) ON DELETE CASCADE,
  text TEXT NOT NULL,
  norm_hash TEXT NOT NULL UNIQUE,
  translation TEXT,
  translation_lang TEXT,
  translation_source TEXT,
  structure_json TEXT,
  structure_status TEXT NOT NULL DEFAULT 'none' CHECK (structure_status IN ('none','pending','done','failed','degraded')),
  structure_prompt_version TEXT,
  structure_model TEXT,
  grammar_tags_json TEXT NOT NULL DEFAULT '[]',
  prev_sentence TEXT,
  level_at_capture TEXT,
  note TEXT
);
CREATE INDEX IF NOT EXISTS idx_sentences_status ON sentences(structure_status);

CREATE TABLE IF NOT EXISTS sources (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  url_hash TEXT NOT NULL UNIQUE,
  url TEXT NOT NULL,
  title TEXT,
  site_domain TEXT NOT NULL DEFAULT '',
  site_key TEXT,
  first_seen_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS item_sources (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  item_id INTEGER NOT NULL REFERENCES items(id) ON DELETE CASCADE,
  source_id INTEGER NOT NULL REFERENCES sources(id) ON DELETE CASCADE,
  first_captured_at TEXT NOT NULL,
  UNIQUE (item_id, source_id)
);

CREATE TABLE IF NOT EXISTS reviews (
  item_id INTEGER PRIMARY KEY REFERENCES items(id) ON DELETE CASCADE,
  state TEXT NOT NULL DEFAULT 'new' CHECK (state IN ('new','learning','review','mastered','suspended')),
  step_index INTEGER NOT NULL DEFAULT 0,
  due_day TEXT,
  mastered_at TEXT,
  probe_index INTEGER NOT NULL DEFAULT 0,
  last_reviewed_at TEXT,
  review_count INTEGER NOT NULL DEFAULT 0,
  good_count INTEGER NOT NULL DEFAULT 0,
  hard_count INTEGER NOT NULL DEFAULT 0,
  forget_count INTEGER NOT NULL DEFAULT 0,
  consecutive_good INTEGER NOT NULL DEFAULT 0,
  consecutive_forget INTEGER NOT NULL DEFAULT 0,
  mastery INTEGER NOT NULL DEFAULT 0,
  stubborn INTEGER NOT NULL DEFAULT 0,
  stubborn_since TEXT,
  stubborn_cleared_at TEXT,
  muted_until_day TEXT,
  loop_day TEXT,
  loop_count INTEGER NOT NULL DEFAULT 0,
  loop_pending INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_reviews_due ON reviews(state, due_day);
CREATE INDEX IF NOT EXISTS idx_reviews_stubborn ON reviews(stubborn);

CREATE TABLE IF NOT EXISTS review_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  item_id INTEGER NOT NULL REFERENCES items(id) ON DELETE CASCADE,
  day_key TEXT NOT NULL,
  queue TEXT NOT NULL CHECK (queue IN ('review','new','loop','probe')),
  rating TEXT NOT NULL CHECK (rating IN ('again','hard','good','skip')),
  counts_for_accuracy INTEGER NOT NULL DEFAULT 1,
  elapsed_ms INTEGER,
  day_shift_applied INTEGER NOT NULL DEFAULT 0,
  prev_state_json TEXT NOT NULL,
  next_state_json TEXT NOT NULL,
  reviewed_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_review_logs_day ON review_logs(day_key, item_id);
CREATE INDEX IF NOT EXISTS idx_review_logs_item ON review_logs(item_id);

CREATE TABLE IF NOT EXISTS day_counters (
  day_key TEXT NOT NULL,
  counter_key TEXT NOT NULL,
  count INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (day_key, counter_key)
);

CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('words','sentences','mixed')),
  day_key TEXT NOT NULL,
  queue_json TEXT NOT NULL,
  cursor INTEGER NOT NULL DEFAULT 0,
  started_at TEXT NOT NULL,
  completed_at TEXT
);

CREATE TABLE IF NOT EXISTS ai_memory_cache (
  cache_key TEXT PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('word_meaning','sentence_structure','translate')),
  payload_json TEXT NOT NULL,
  prompt_version TEXT,
  model TEXT,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  hit_count INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS ai_usage (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  day_key TEXT NOT NULL,
  kind TEXT NOT NULL,
  provider TEXT NOT NULL DEFAULT 'openai-compatible',
  model TEXT,
  request_count INTEGER NOT NULL DEFAULT 0,
  tokens_estimate INTEGER NOT NULL DEFAULT 0,
  success INTEGER NOT NULL DEFAULT 1
);
CREATE INDEX IF NOT EXISTS idx_ai_usage_day ON ai_usage(day_key);

CREATE TABLE IF NOT EXISTS schema_meta (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS mutation_log (
  mutation_id TEXT PRIMARY KEY,
  op TEXT NOT NULL,
  client_id TEXT,
  applied_at TEXT NOT NULL,
  result_json TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS app_secrets (
  name TEXT PRIMARY KEY,
  value_hash TEXT NOT NULL,
  value_text TEXT,
  expires_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS paired_clients (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  origin TEXT,
  extension_version TEXT,
  created_at TEXT NOT NULL,
  last_seen_at TEXT,
  revoked_at TEXT
);

CREATE VIRTUAL TABLE IF NOT EXISTS words_fts USING fts5(lemma, meaning_primary);
CREATE VIRTUAL TABLE IF NOT EXISTS examples_fts USING fts5(sentence_text);