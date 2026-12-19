import { defineConfig } from 'wxt';
import react from '@vitejs/plugin-react';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const dirname = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  srcDir: '.',
  // The build wrapper points this at a fresh directory so WXT's unconditional
  // recursive cleanup of outDir never has to delete a populated tree (which
  // sandboxed runners reject). Local `wxt dev` keeps using the default.
  outDir: process.env.ER_WXT_OUT_DIR || '.output',
  vite: () => ({
    plugins: [react()],
    resolve: {
      alias: {
        '@er/shared': path.resolve(dirname, '../packages/shared/src/index.ts'),
      },
    },
    build: { target: 'chrome110' },
  }),
  manifest: {
    name: '外刊学习助手',
    description: '外刊阅读学习：双语翻译、生词标注、难句拆解、划词入库，本地优先零上传',
    version: '0.1.0',
    minimum_chrome_version: '110',
    icons: {
      16: 'icon/16.png',
      32: 'icon/32.png',
      48: 'icon/48.png',
      128: 'icon/128.png',
    },
    permissions: ['storage', 'sidePanel', 'alarms'],
    host_permissions: [
      // Required for the MV3 background worker to reach the local desktop API.
      'http://127.0.0.1/*',
      'https://translate.googleapis.com/*',
      'https://api-edge.cognitive.microsofttranslator.com/*',
      'https://edge.microsoft.com/*',
    ],
    side_panel: { default_path: 'sidepanel.html' },
    options_ui: { page: 'options.html', open_in_tab: true },
    content_security_policy: {
      extension_pages: "script-src 'self'; object-src 'none'; frame-src 'none'",
    },
    web_accessible_resources: [
      { resources: ['packs/*'], matches: ['https://*/*'] },
    ],
  },
});