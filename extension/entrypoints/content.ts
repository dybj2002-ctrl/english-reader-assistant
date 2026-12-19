import { defineContentScript } from 'wxt/utils/define-content-script';
import { bootstrap } from '@/src/content/bootstrap';

export default defineContentScript({
  matches: ['https://*/*'],
  excludeMatches: ['https://*.google.com/*', 'https://*.bing.com/*'],
  runAt: 'document_idle',
  allFrames: false,
  main() {
    void bootstrap();
  },
});