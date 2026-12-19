import { defineBackground } from 'wxt/utils/define-background';
import { registerRouter } from '@/src/bg/router';
import { registerAlarms } from '@/src/bg/outbox-sync';
import { installDiagnostics } from '@/src/bg/diagnostics';

export default defineBackground(() => {
  installDiagnostics();
  registerRouter();
  registerAlarms();
});