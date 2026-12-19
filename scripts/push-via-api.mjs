// 通过 GitHub REST API 把本地 HEAD 提交完整搬运到远端仓库（绕过被代理拦截的 git 协议）
// 原理：git ls-tree 枚举每个 blob → POST /git/blobs (base64) → POST /git/trees → POST /git/commits → PATCH /git/refs
// 用法：node scripts/push-via-api.mjs
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const ROOT = resolve(import.meta.dirname, '..');
const OWNER = 'dybj2002-ctrl';
const REPO = 'english-reader-assistant';
const BRANCH = 'main';
const API = `https://api.github.com/repos/${OWNER}/${REPO}`;

function ghApi(method, path, body) {
  const args = ['api', '--method', method, path, '--cache', '1h'];
  if (body !== undefined) {
    args.push('--input', '-');
  }
  const out = execFileSync('gh', args, {
    cwd: ROOT,
    input: body === undefined ? undefined : JSON.stringify(body),
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  return out.trim() ? JSON.parse(out) : null;
}

// 枚举 HEAD 树里所有文件（含模式：100644/100755/120000）
const tree = execFileSync('git', ['ls-tree', '-r', '-z', 'HEAD'], { cwd: ROOT, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
const entries = tree.split('\0').filter(Boolean).map((line) => {
  const [meta, path] = line.split('\t');
  const [mode, type, sha] = meta.split(' ');
  return { mode, type, sha, path };
});
console.log(`[push] ${entries.length} files in HEAD tree`);

// 逐个上传 blob（base64）
const treeItems = [];
for (let i = 0; i < entries.length; i++) {
  const e = entries[i];
  const content = readFileSync(resolve(ROOT, e.path));
  const blob = ghApi('POST', `${API}/git/blobs`, {
    content: content.toString('base64'),
    encoding: 'base64',
  });
  treeItems.push({ path: e.path, mode: e.mode, type: 'blob', sha: blob.sha });
  if ((i + 1) % 25 === 0 || i + 1 === entries.length) console.log(`[push] blobs ${i + 1}/${entries.length}`);
}

// 创建 tree
const newTree = ghApi('POST', `${API}/git/trees`, { tree: treeItems });
console.log(`[push] tree ${newTree.sha}`);

// 读本地 commit message 与作者信息
const msg = execFileSync('git', ['log', '-1', '--format=%B'], { cwd: ROOT, encoding: 'utf8' }).trim();
const authorName = execFileSync('git', ['log', '-1', '--format=%an'], { cwd: ROOT, encoding: 'utf8' }).trim();
const authorEmail = execFileSync('git', ['log', '-1', '--format=%ae'], { cwd: ROOT, encoding: 'utf8' }).trim();

// 查远端分支当前 HEAD（空仓库可能没有 ref）
let baseSha = null;
try {
  const ref = ghApi('GET', `${API}/git/ref/heads/${BRANCH}`);
  baseSha = ref.object.sha;
} catch { /* 空仓库无 ref */ }

const commitBody = {
  message: msg,
  tree: newTree.sha,
  author: { name: authorName, email: authorEmail },
};
if (baseSha) commitBody.parents = [baseSha];
const commit = ghApi('POST', `${API}/git/commits`, commitBody);
console.log(`[push] commit ${commit.sha}`);

// 更新 ref（空仓库用 POST 创建，已有用 PATCH 更新）
if (baseSha) {
  ghApi('PATCH', `${API}/git/refs/heads/${BRANCH}`, { sha: commit.sha, force: false });
} else {
  ghApi('POST', `${API}/git/refs`, { ref: `refs/heads/${BRANCH}`, sha: commit.sha });
}
console.log(`[push] DONE → https://github.com/${OWNER}/${REPO}/commit/${commit.sha}`);
