// Generate the deterministic seed fixtures used by contract/engine tests.
// Run: node scripts/seed-fixtures.mjs
// Check only: node scripts/seed-fixtures.mjs --check
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const outDir = path.join(root, 'tests', 'fixtures');

// Synthetic vocabulary. Fields follow the JSON camelCase convention; see
// `_meta.dbColumns` for the mapping to 001_init.sql words/ table columns and
// to data-packs/schema/vocab-pack.schema.json entries.
const WORDS = [
  ['subsidy', 'word', 'L2', '/ˈsʌbsədi/', 'n.', '补贴；补助金'],
  ['distort', 'word', 'L2', '/dɪˈstɔːt/', 'v.', '扭曲；使失真'],
  ['scrutiny', 'word', 'L4', '/ˈskruːtəni/', 'n.', '仔细审查'],
  ['subsidies', 'word', 'L3', '/ˈsʌbsədiz/', 'n.', '补贴（复数）'],
  ['regulator', 'word', 'L3', '/ˈreɡjuleɪtə/', 'n.', '监管机构'],
  ['compliance', 'word', 'L4', '/kəmˈplaɪəns/', 'n.', '合规；遵从'],
  ['ambiguous', 'word', 'L4', '/æmˈbɪɡjuəs/', 'adj.', '模棱两可的'],
  ['incentive', 'word', 'L3', '/ɪnˈsentɪv/', 'n.', '激励；动机'],
  ['red tape', 'phrase', 'L3', '/ˌred ˈteɪp/', 'n.', '繁文缛节'],
  ['take into account', 'phrase', 'L2', '/teɪk ˈɪntuː əˈkaʊnt/', 'phr.', '考虑到'],
  ['precipitous', 'word', 'L5', '/prɪˈsɪpɪtəs/', 'adj.', '急剧的；陡峭的'],
  ['ubiquitous', 'word', 'L5', '/juːˈbɪkwɪtəs/', 'adj.', '无处不在的'],
  ['resilient', 'word', 'L3', '/rɪˈzɪliənt/', 'adj.', '有韧性的'],
  ['threshold', 'word', 'L3', '/ˈθreʃhəʊld/', 'n.', '门槛；阈值'],
  ['allocation', 'word', 'L4', '/ˌæləˈkeɪʃn/', 'n.', '分配；配置'],
  ['transparency', 'word', 'L4', '/trænsˈpærənsi/', 'n.', '透明度'],
  ['infrastructure', 'word', 'L4', '/ˈɪnfrəstrʌktʃə/', 'n.', '基础设施'],
  ['volatility', 'word', 'L5', '/ˌvɒləˈtɪləti/', 'n.', '波动性'],
  ['marginal', 'word', 'L3', '/ˈmɑːdʒɪnl/', 'adj.', '边际的；微小的'],
  ['concession', 'word', 'L4', '/kənˈseʃn/', 'n.', '让步；特许'],
  ['accountable', 'word', 'L3', '/əˈkaʊntəbl/', 'adj.', '负有责任的'],
  ['deteriorate', 'word', 'L5', '/dɪˈtɪəriəreɪt/', 'v.', '恶化'],
  ['plausible', 'word', 'L4', '/ˈplɔːzəbl/', 'adj.', '看似合理的'],
  ['proliferation', 'word', 'L5', '/prəˌlɪfəˈreɪʃn/', 'n.', '激增；扩散'],
  ['mitigate', 'word', 'L4', '/ˈmɪtɪɡeɪt/', 'v.', '缓解；减轻'],
  ['stagnant', 'word', 'L4', '/ˈstæɡnənt/', 'adj.', '停滞的'],
  ['stringent', 'word', 'L5', '/ˈstrɪndʒənt/', 'adj.', '严格的'],
  ['discretion', 'word', 'L5', '/dɪˈskreʃn/', 'n.', '酌情决定权'],
  ['on balance', 'phrase', 'L2', '/ɒn ˈbæləns/', 'phr.', '总的来说'],
  ['in the wake of', 'phrase', 'L3', '/ɪn ðə weɪk ɒv/', 'phr.', '紧随……之后'],
];

const SITES = [
  ['sequoia.com', 'https://example.org/sites/sequoia.html', 'Sequoia Cap'],
  ['a16z.com', 'https://example.org/sites/a16z.html', 'a16z'],
  ['newyorker.com', 'https://example.org/sites/new-yorker.html', 'New Yorker'],
  ['bbc.com', 'https://example.org/sites/bbc.html', 'BBC'],
  ['economist.com', 'https://example.org/sites/economist.html', 'Economist'],
  ['vox.com', 'https://example.org/sites/vox.html', 'Vox'],
];

const SENTENCES = [
  ['The government introduced a subsidy to help firms offset rising energy costs.', '政府推出补贴，帮助企业抵消不断上涨的能源成本。', 'The government introduced a subsidy'],
  ['Critics argue that the scheme distorts competition rather than fixing it.', '批评者认为该计划扭曲了竞争，而非解决问题。', 'Critics argue that the scheme distorts competition'],
  ['Regulators said the new rules would increase scrutiny of large platforms.', '监管者称新规将加强对大型平台的审查。', 'Regulators said the new rules would increase scrutiny'],
  ['Had the bill passed, companies would have had to disclose more data.', '如果法案通过，公司将不得不披露更多数据。', 'companies would have had to disclose more data'],
  ['The policy remains ambiguous, and firms are waiting for clearer guidance.', '该政策仍不明确，企业正等待更清晰的指引。', 'The policy remains ambiguous'],
  ['On balance, the reforms have improved transparency without adding red tape.', '总的来说，这些改革提高了透明度，却没有增加繁文缛节。', 'the reforms have improved transparency'],
  ['In the wake of the outage, the provider promised to strengthen its infrastructure.', '故障之后，该供应商承诺加强其基础设施。', 'the provider promised to strengthen its infrastructure'],
  ['Investors are watching volatility closely, but the market remains resilient.', '投资者正密切关注波动性，但市场仍具韧性。', 'the market remains resilient'],
  ['Because the threshold is low, even marginal changes can trigger a review.', '由于门槛很低，即使是微小变化也会触发审查。', 'even marginal changes can trigger a review'],
  ['The agency has discretion to decide whether a concession is accountable to voters.', '该机构可酌情决定某项让步是否需向选民负责。', 'The agency has discretion to decide'],
  ['Unless costs are mitigated quickly, the project could deteriorate into a crisis.', '除非迅速降低成本，否则该项目可能恶化成危机。', 'the project could deteriorate into a crisis'],
  ['What looked plausible at first proved to be a proliferation of unverified claims.', '起初看似合理的说法，后来被证明不过是大量未经证实的断言。', 'What looked plausible at first'],
];

function buildSeed() {
  const words = WORDS.map(([lemma, kind, level, phonetic, pos, meaning], index) => ({
    lemma,
    kind,
    level,
    phonetic,
    pos,
    meaning,
    meaningSource: 'data_pack',
    origin: index % 3 === 0 ? 'manual' : 'web',
  }));
  const sentences = SENTENCES.map(([text, translation, spine], index) => {
    const [siteDomain, url, title] = SITES[index % SITES.length];
    return {
      text,
      translation,
      translationLang: 'zh-CN',
      translationSource: index % 2 === 0 ? 'google-gtx' : 'manual',
      prevSentence: null,
      level: index % 3 === 0 ? 'L2' : index % 3 === 1 ? 'L3' : 'L4',
      structure: {
        spine,
        clauses: index % 4 === 3
          ? [{ type: 'conditional_inversion', text: text.split(',')[0], note: '省略 if 的虚拟条件倒装' }]
          : [],
        modifiers: [],
        notes: index % 4 === 3 ? ['倒装还原为 If 从句'] : [],
        tags: index % 4 === 3 ? ['inversion', 'subjunctive'] : [],
      },
      structureStatus: index % 4 === 3 ? 'done' : 'none',
      source: { url, title, siteDomain },
    };
  });

  return {
    words: {
      _meta: {
        generatedBy: 'scripts/seed-fixtures.mjs',
        contract: 'packages/shared/src/contracts/generated.ts (VocabPack.entries) + desktop/src-tauri/migrations/001_init.sql (words)',
        jsonFieldConvention: 'camelCase (docs/03 §2.1)',
        dbColumns: {
          lemma: 'words.lemma / words.lemma_lower',
          kind: 'words.word_kind',
          phonetic: 'words.phonetic',
          pos: 'words.pos',
          meaning: 'words.meaning_primary',
          meaningSource: 'words.meaning_source',
          level: 'words.level_at_capture',
          origin: 'words.origin',
        },
        vocabPackEntryMapping: { lemma: 'entries key', phonetic: 'ipa', pos: 'pos', meaning: 'meaningZh', meaningSource: 'source' },
        note: '合成样例，不来自真实文章；正式词表许可见 docs/compliance/vocab-licenses.md',
      },
      words,
    },
    sentences: {
      _meta: {
        generatedBy: 'scripts/seed-fixtures.mjs',
        contract: 'packages/shared/src/types.ts (SentenceEntry) + 001_init.sql (sentences/sources)',
        jsonFieldConvention: 'camelCase (docs/03 §2.1)',
        dbColumns: {
          text: 'sentences.text',
          translation: 'sentences.translation',
          translationLang: 'sentences.translation_lang',
          translationSource: 'sentences.translation_source',
          structure: 'sentences.structure_json',
          structureStatus: 'sentences.structure_status',
          level: 'sentences.level_at_capture',
          source: 'sources.url/title/site_domain',
        },
        note: '合成句子，避免复制真实站点正文；仅用于 DOM 注入/契约形状测试',
      },
      sentences,
    },
  };
}

const seed = buildSeed();
const targets = [
  [path.join(outDir, 'seed-words.json'), seed.words],
  [path.join(outDir, 'seed-sentences.json'), seed.sentences],
];
const checkOnly = process.argv.includes('--check');
let failed = false;
for (const [file, value] of targets) {
  const text = `${JSON.stringify(value, null, 2)}\n`;
  if (checkOnly) {
    const ok = fs.existsSync(file) && fs.readFileSync(file, 'utf8') === text;
    console.log(`[seed-fixtures] ${ok ? 'OK' : 'STALE'} ${path.relative(root, file)}`);
    if (!ok) failed = true;
  } else {
    fs.writeFileSync(file, text);
    console.log(`[seed-fixtures] wrote ${path.relative(root, file)} (${value.words?.length ?? value.sentences.length} entries)`);
  }
}
process.exit(failed ? 1 : 0);
