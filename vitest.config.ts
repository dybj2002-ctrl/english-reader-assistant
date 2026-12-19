import { defineConfig } from 'vitest/config';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const dirname = path.dirname(fileURLToPath(import.meta.url));

// Vitest writes transformed SSR modules into os.tmpdir()/<random-id>/ssr.
// Keep that scratch space and Vite's cache inside the project so sandboxed
// runners with a read-only OS temp directory still work. The EPERM race on
// the shared scratch file is handled by fileParallelism: false below.
const localTmp = path.resolve(dirname, '.tmp/vitest-cache');
const viteCacheDir = path.resolve(dirname, '.tmp/vite-cache');
fs.mkdirSync(localTmp, { recursive: true });
fs.mkdirSync(viteCacheDir, { recursive: true });
for (const key of ['TMPDIR', 'TEMP', 'TMP'] as const) {
  process.env[key] = localTmp;
}

export default defineConfig({
  cacheDir: viteCacheDir,
  resolve: {
    alias: {
      '@er/shared': path.resolve(dirname, 'packages/shared/src/index.ts'),
      // 扩展源码内部使用 '@/...' 别名（extension/tsconfig.json paths）
      '@': path.resolve(dirname, 'extension'),
    },
  },
  test: {
    include: ['tests/**/*.test.ts'],
    environment: 'node',
    // Vitest 2 writes transformed SSR modules to a shared scratch file per
    // module hash. Multiple workers fetching the same module concurrently can
    // hit Windows EPERM on that file. Running files sequentially removes the
    // race (the suite is small; this costs ~100ms).
    fileParallelism: false,
  },
});
