// JSON Schema → packages/shared/src/contracts/generated.ts（CI 可校验无漂移）
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { compileFromFile } from 'json-schema-to-typescript';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const schemaDir = path.join(root, 'data-packs/schema');
const outFile = path.join(root, 'packages/shared/src/contracts/generated.ts');
const checkMode = process.argv.includes('--check');

const header = `/* eslint-disable */\n/**\n * 本文件由 scripts/gen-ts-types.mjs 从 data-packs/schema/*.schema.json 生成。\n * 请勿手改；修改契约请改 schema 后执行 pnpm gen:types。\n */\n`;

let body = '';
for (const name of fs.readdirSync(schemaDir).filter((f) => f.endsWith('.schema.json')).sort()) {
  const ts = await compileFromFile(path.join(schemaDir, name), {
    bannerComment: '',
    additionalProperties: false,
    style: { singleQuote: true, printWidth: 100 },
  });
  body += `\n// ── ${name} ──\n${ts.trim()}\n`;
}
const content = header + body.replace(/^export interface /gm, 'export interface ');

if (checkMode) {
  const current = fs.existsSync(outFile) ? fs.readFileSync(outFile, 'utf8') : '';
  if (current !== content) {
    console.error('[gen-ts-types] 生成结果与提交文件不一致，请运行 pnpm gen:types');
    process.exit(1);
  }
  console.log('[gen-ts-types] OK: 无漂移');
} else {
  fs.mkdirSync(path.dirname(outFile), { recursive: true });
  fs.writeFileSync(outFile, content, 'utf8');
  console.log('[gen-ts-types] written', path.relative(root, outFile));
}