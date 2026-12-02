import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createNativeSidebarBridge } from '../../lib/native-bridge.mjs';
import { startSidecarServer } from '../../lib/panel-ui.mjs';
import { createSessionTracker } from '../../lib/session-tracker.mjs';
import { createSettingsStore } from '../../lib/settings.mjs';

const PKG_VERSION = (() => {
  try {
    return JSON.parse(readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', 'package.json'), 'utf8')).version || '0.1.0';
  } catch {
    return '0.1.0';
  }
})();
const VERSION = process.env.AGY_SESSION_SPOTLIGHT_VERSION || PKG_VERSION;

async function main() {
  const settingsStore = createSettingsStore();
  const tracker = createSessionTracker();
  const bridge = createNativeSidebarBridge({
    getSettings: () => settingsStore.get(),
    getSnapshot: () => tracker.snapshot({ lang: settingsStore.get().language })
  });

  const server = await startSidecarServer({
    version: VERSION,
    tracker,
    settingsStore,
    bridge
  });

  bridge.start(2000);

  let closing = false;
  const shutdown = async () => {
    if (closing) return;
    closing = true;
    const forceTimer = setTimeout(() => process.exit(0), 1500);
    forceTimer.unref?.();
    await Promise.allSettled([bridge.stop(), server.close()]);
    process.exit(0);
  };

  process.on('SIGINT', () => void shutdown());
  process.on('SIGTERM', () => void shutdown());
}

main().catch(err => {
  console.error('[agy-session-spotlight] sidecar fatal error:', err);
  process.exit(1);
});
