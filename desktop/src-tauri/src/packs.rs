use crate::review::{ReviewRules, StubbornRules};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AnnotationCfg {
    pub words_per_paragraph: Vec<i64>,
    pub sentences_per_article: Vec<i64>,
    pub density_scale: HashMap<String, f64>,
    #[serde(default = "default_two")]
    pub max_same_word_per_page: i64,
    #[serde(default = "default_five")]
    pub max_in_library_per_paragraph: i64,
    #[serde(default = "default_150")]
    pub short_article_words: i64,
    #[serde(default = "default_five")]
    pub short_article_limit: i64,
}
fn default_two() -> i64 { 2 }
fn default_five() -> i64 { 5 }
fn default_150() -> i64 { 150 }

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MeaningCfg { pub granularity: String, pub max_zh_chars: i64 }

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LevelDef {
    pub id: String,
    pub name: String,
    pub cefr: String,
    pub vocab_pack_id: String,
    #[serde(default)]
    pub recommended_sources: Vec<String>,
    pub annotation: AnnotationCfg,
    pub meaning: MeaningCfg,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LevelsPack { pub pack_version: String, pub schema_version: i64, pub levels: Vec<LevelDef> }

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PromptParams { pub temperature: f64, pub max_tokens: i64, pub output_schema_id: String }

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PromptDef { pub prompt_version: String, pub content: String, pub params: PromptParams }

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PromptsPack { pub word_meaning: PromptDef, pub sentence_structure: PromptDef }

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PackBundle {
    pub levels: LevelsPack,
    pub review_rules: ReviewRules,
    pub stubborn_rules: StubbornRules,
    #[serde(default)]
    pub sentence_weights: serde_json::Value,
    pub prompts: PromptsPack,
}

const BUNDLE_JSON: &str = include_str!("../packs/pack-bundle.json");
pub const MANIFEST_JSON: &str = include_str!("../packs/pack-manifest.json");

impl PackBundle {
    pub fn load() -> anyhow::Result<Self> {
        let bundle: PackBundle = serde_json::from_str(BUNDLE_JSON)?;
        if bundle.levels.levels.is_empty() {
            anyhow::bail!("pack bundle 缺少 levels");
        }
        Ok(bundle)
    }
    pub fn level(&self, id: &str) -> &LevelDef {
        self.levels.levels.iter().find(|l| l.id == id).unwrap_or(&self.levels.levels[2.min(self.levels.levels.len() - 1)])
    }
    pub fn pack_version(&self) -> &str { &self.levels.pack_version }
    pub fn manifest_hash() -> String { crate::db::sha256_hex(MANIFEST_JSON) }
}