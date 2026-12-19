// Build the MV3 extension without triggering recursive-delete guards.
// WXT always wipes its outDir, so we give it a fresh directory and then copy
// the produced chrome-mv3 bundle into extension/.output/chrome-mv3 file by file.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const extensionDir = path.join(root, 'extension');
const buildId = `${Date.now()}-${process.pid}`;
const outDir = path.join(root, '.tmp', 'wxt-build', buildId);
const builtBundle = path.join(outDir, 'chrome-mv3');
const finalBundle = path.join(extensionDir, '.output', 'chrome-mv3');

/** Recursively copy files, overwriting existing destinations in place. */
function syncDir(from, to) {
  fs.mkdirSync(to, { recursive: true });
  for (const ent of fs.readdirSync(from, { withFileTypes: true })) {
    const source = path.join(from, ent.name);
    const target = path.join(to, ent.name);
    if (ent.isDirectory()) syncDir(source, target);
    else fs.copyFileSync(source, target);
  }
}

const pnpmCommand = process.platform === 'win32' ? 'pnpm.cmd' : 'pnpm';
const result = spawnSync(pnpmCommand, ['--filter', '@er/extension', 'build'], {
  cwd: root,
  env: { ...process.env, ER_WXT_OUT_DIR: outDir },
  stdio: 'inherit',
  shell: process.platform === 'win32',
});
if (result.error) throw result.error;
if (result.status !== 0) process.exit(result.status ?? 1);

if (!fs.existsSync(path.join(builtBundle, 'manifest.json'))) {
  throw new Error(`[build-extension] missing manifest.json in ${builtBundle}`);
}
syncDir(builtBundle, finalBundle);
console.log(`[build-extension] copied ${builtBundle} -> ${finalBundle}`);
