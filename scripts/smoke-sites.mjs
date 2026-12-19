// Offline DOM-injection smoke check over the six minimal site fixtures.
// Real-site/Playwright smoke is NOT performed here; see docs/spikes/S2.md.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dir = path.join(root, 'tests/fixtures/pages');
const expectedSources = ['sequoia', 'a16z', 'new-yorker', 'bbc', 'economist', 'vox'];

const attr = (html, name) => (html.match(new RegExp(`${name}="([^"]*)"`)) || [])[1] ?? '';
const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

let failures = 0;
console.log('[smoke-sites] offline DOM fixture check (no network, no Playwright)');
console.log('site        source      paragraphs  expected  matched  translation  status');
for (const source of expectedSources) {
  const file = path.join(dir, `${source}.html`);
  if (!fs.existsSync(file)) {
    console.log(`${source.padEnd(11)} ${'(missing)'.padEnd(11)} -          -         -        -            FAIL`);
    failures += 1;
    continue;
  }
  const html = fs.readFileSync(file, 'utf8');
  const actualSource = attr(html, 'data-source');
  const domain = attr(html, 'data-site-domain');
  const expected = Number(attr(html, 'data-expected-nodes'));
  const lemmas = attr(html, 'data-expected-annotatable').split(',').map((s) => s.trim()).filter(Boolean);
  const paragraphs = [...html.matchAll(/<p id="p\d+">([\s\S]*?)<\/p>/g)].map((m) => m[1]);
  const body = paragraphs.join(' ');
  const matched = lemmas.reduce((sum, lemma) => sum + (body.match(new RegExp(`\\b${escapeRe(lemma)}\\b`, 'gi')) || []).length, 0);
  const translationSlots = (html.match(/data-role="translation"/g) || []).length;
  const ok = actualSource === source && domain.length > 0 && paragraphs.length >= 2 && Number.isFinite(expected)
    && matched === expected && translationSlots === 1 && !/<script\b/i.test(html);
  if (!ok) failures += 1;
  console.log([
    source.padEnd(11), actualSource.padEnd(11), String(paragraphs.length).padEnd(10),
    String(expected).padEnd(8), String(matched).padEnd(7), String(translationSlots).padEnd(11), ok ? 'PASS' : 'FAIL',
  ].join(' '));
}
console.log(`[smoke-sites] ${expectedSources.length - failures}/${expectedSources.length} fixtures passed`);
process.exit(failures ? 1 : 0);
