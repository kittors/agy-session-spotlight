import { readFileSync, realpathSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { destroyLocalHttpAgent } from '../../lib/http-client.mjs';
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

function resolveParentWatchIntervalMs(env = process.env) {
  const raw = Number(env?.AGY_SPOTLIGHT_PARENT_WATCH_MS);
  if (Number.isFinite(raw) && raw >= 50) {
    return Math.min(60000, Math.round(raw));
  }
  return 1000;
}

export function watchParentExit({
  onParentExit,
  initialParentPid = process.ppid,
  intervalMs = resolveParentWatchIntervalMs(),
  platform = process.platform,
  getPpid = () => process.ppid,
  kill = process.kill
} = {}) {
  if (typeof onParentExit !== 'function' || !Number.isInteger(initialParentPid) || initialParentPid <= 1) {
    return () => {};
  }

  let stopped = false;
  const check = () => {
    if (stopped) return;
    let parentGone = false;
    if (platform !== 'win32') {
      const currentPpid = getPpid();
      if (!Number.isInteger(currentPpid) || currentPpid <= 1 || currentPpid !== initialParentPid) {
        parentGone = true;
      }
    }
    if (!parentGone) {
      try {
        kill(initialParentPid, 0);
      } catch (err) {
        if (err?.code === 'ESRCH') {
          parentGone = true;
        }
      }
    }
    if (parentGone) {
      stop();
      onParentExit();
    }
  };

  const timer = setInterval(check, intervalMs);
  timer.unref?.();

  const stop = () => {
    if (stopped) return;
    stopped = true;
    clearInterval(timer);
  };

  return stop;
}

async function main() {
  const settingsStore = createSettingsStore();
  const tracker = createSessionTracker();
  const bridge = createNativeSidebarBridge({
    getSettings: () => settingsStore.get(),
    getSnapshot: () => tracker.snapshot({ lang: settingsStore.get().language }),
    onAckCompleted: id => tracker.ackCompleted(id),
    onRequestTelemetry: id => tracker.requestTelemetry(id)
  });

  const server = await startSidecarServer({
    version: VERSION,
    tracker,
    settingsStore,
    bridge
  });

  bridge.start({ activeIntervalMs: 3000, idleIntervalMs: 6000 });

  let closing = false;
  let stopParentWatch = () => {};
  const shutdown = async () => {
    if (closing) return;
    closing = true;
    stopParentWatch();
    const forceTimer = setTimeout(() => process.exit(0), 1500);
    forceTimer.unref?.();
    await Promise.allSettled([bridge.stop(), server.close()]);
    destroyLocalHttpAgent();
    process.exit(0);
  };

  stopParentWatch = watchParentExit({
    onParentExit: () => void shutdown()
  });

  process.on('SIGINT', () => void shutdown());
  process.on('SIGTERM', () => void shutdown());
}

const isDirectRun = (() => {
  if (!process.argv[1]) return false;
  const norm = p => {
    let resolved = resolve(p);
    try { resolved = realpathSync(resolved); } catch {}
    return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
  };
  return norm(fileURLToPath(import.meta.url)) === norm(process.argv[1]);
})();

if (isDirectRun) {
  main().catch(err => {
    console.error('[agy-session-spotlight] sidecar fatal error:', err);
    process.exit(1);
  });
}
