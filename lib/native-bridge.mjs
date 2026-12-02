import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ENHANCER_PATH = resolve(dirname(fileURLToPath(import.meta.url)), 'native-sidebar-enhancer.js');
const HUB_TITLE_RE = /(?:(?:^| - |\(\d+\) )Antigravity(?:\s*(?:\([^)]+\)|\[[^\]]+\]))?)$/;
const HUB_PATH_RE = /^\/(?:$|c\/[a-zA-Z0-9][a-zA-Z0-9_-]{0,127}|powertools|customizations|automations)(?:\/|$)/;
const NON_HUB_PATH_RE = /^\/(?:devtools|panel|preload\.js|health|api\/)/i;
const MAX_CONSECUTIVE_FAILURES = 3;

export function resolveDevToolsPortFile(env = process.env, platform = process.platform, home = homedir()) {
  if (env.ANTIGRAVITY_CDP_PORT_FILE) return env.ANTIGRAVITY_CDP_PORT_FILE;
  if (env.AGY_BROWSER_ACTIVE_PORT_FILE) return env.AGY_BROWSER_ACTIVE_PORT_FILE;
  if (env.ANTIGRAVITY_USER_DATA_DIR) return join(env.ANTIGRAVITY_USER_DATA_DIR, 'DevToolsActivePort');
  if (platform === 'darwin') {
    return join(home, 'Library', 'Application Support', 'Antigravity', 'DevToolsActivePort');
  }
  if (platform === 'win32') {
    return join(env.APPDATA || join(home, 'AppData', 'Roaming'), 'Antigravity', 'DevToolsActivePort');
  }
  return join(env.XDG_CONFIG_HOME || join(home, '.config'), 'Antigravity', 'DevToolsActivePort');
}

function readLoopbackPort(portFile) {
  if (!portFile || !existsSync(portFile)) return null;
  try {
    const firstLine = readFileSync(portFile, 'utf8').split(/\r?\n/)[0]?.trim();
    const port = Number(firstLine);
    return Number.isInteger(port) && port > 0 && port <= 65535 ? port : null;
  } catch {
    return null;
  }
}

function isHubPageTarget(target) {
  if (!target || target.type !== 'page' || !target.webSocketDebuggerUrl) return false;
  try {
    const url = new URL(target.url || '');
    const isLoopback = ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname);
    if (!isLoopback) return false;
    if (NON_HUB_PATH_RE.test(url.pathname)) return false;
    return HUB_TITLE_RE.test(target.title || '') || HUB_PATH_RE.test(url.pathname);
  } catch {
    return false;
  }
}

function connectWs(wsUrl, timeoutMs = 4000) {
  return new Promise((resolvePromise, rejectPromise) => {
    if (typeof WebSocket !== 'function') {
      rejectPromise(new Error('WebSocket unavailable'));
      return;
    }
    const ws = new WebSocket(wsUrl);
    const pending = new Map();
    let seq = 0;

    const timer = setTimeout(() => {
      try { ws.close(); } catch {}
      rejectPromise(new Error('CDP connect timeout'));
    }, timeoutMs);

    ws.addEventListener('error', () => {
      clearTimeout(timer);
      rejectPromise(new Error('CDP socket error'));
    });

    ws.addEventListener('close', () => {
      for (const p of pending.values()) {
        clearTimeout(p.t);
        p.reject(new Error('CDP closed'));
      }
      pending.clear();
    });

    ws.addEventListener('message', event => {
      let msg;
      try { msg = JSON.parse(String(event.data)); } catch { return; }
      const item = pending.get(msg.id);
      if (!item) return;
      clearTimeout(item.t);
      pending.delete(msg.id);
      if (msg.error) item.reject(new Error(msg.error.message || 'CDP error'));
      else item.resolve(msg.result);
    });

    ws.addEventListener('open', () => {
      clearTimeout(timer);
      resolvePromise({
        isOpen: () => ws.readyState === WebSocket.OPEN,
        send(method, params = {}) {
          if (ws.readyState !== WebSocket.OPEN) return Promise.reject(new Error('CDP closed'));
          const id = ++seq;
          return new Promise((res, rej) => {
            const t = setTimeout(() => {
              pending.delete(id);
              rej(new Error(`${method} timeout`));
            }, 6000);
            pending.set(id, { resolve: res, reject: rej, t });
            ws.send(JSON.stringify({ id, method, params }));
          });
        },
        close() {
          try { ws.close(); } catch {}
        }
      });
    });
  });
}

function readEnhancerBundle() {
  const source = readFileSync(ENHANCER_PATH, 'utf8');
  const hash = createHash('sha256').update(source).digest('hex').slice(0, 12);
  return { source, hash };
}

/**
 * 可选原生侧栏伴生桥接器：
 * - 尾递归调度 + 并发互斥锁，彻底防止慢轮询堆叠超时
 * - 基于脚本内容指纹按需注入，常规轮询只推送数据，绝不重复销毁重建导致闪烁
 * - 连续失败达到阈值才重置连接，单次抖动保持界面稳定
 */
export function createNativeSidebarBridge({ env = process.env, getSettings, getSnapshot, onAckCompleted } = {}) {
  let bundle = readEnhancerBundle();
  const attachedTargets = new Map(); // targetId -> { conn, failures }
  let status = {
    connected: false,
    attachedCount: 0,
    reason: 'standby',
    lastSyncMs: 0
  };
  let timer = null;
  let running = false;
  let inFlight = null;
  let listFailures = 0;

  async function detachAll() {
    for (const [id, entry] of attachedTargets.entries()) {
      try {
        if (entry.conn.isOpen()) {
          await entry.conn.send('Runtime.evaluate', {
            expression: 'globalThis.__AGY_SESSION_SPOTLIGHT__?.destroy?.();',
            awaitPromise: false
          });
        }
      } catch {}
      try { entry.conn.close(); } catch {}
      attachedTargets.delete(id);
    }
    status = { ...status, connected: false, attachedCount: 0 };
  }

  async function runSyncOnce() {
    const settings = getSettings?.() || {};
    if (!settings.enabled || !settings.enhanceNativeSidebar) {
      if (attachedTargets.size > 0) await detachAll();
      status = { connected: false, attachedCount: 0, reason: 'disabled', lastSyncMs: Date.now() };
      return status;
    }

    // 开发模式下若源码变更，自动热加载新指纹
    try {
      bundle = readEnhancerBundle();
    } catch {}

    const portFile = resolveDevToolsPortFile(env);
    const port = readLoopbackPort(portFile);
    if (!port) {
      if (attachedTargets.size > 0) await detachAll();
      status = { connected: false, attachedCount: 0, reason: 'debug-port-unavailable', lastSyncMs: Date.now() };
      return status;
    }

    let targets = [];
    try {
      const res = await fetch(`http://127.0.0.1:${port}/json/list`, { signal: AbortSignal.timeout(2500) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      targets = await res.json();
      listFailures = 0;
    } catch {
      listFailures++;
      if (listFailures >= MAX_CONSECUTIVE_FAILURES && attachedTargets.size > 0) {
        await detachAll();
      }
      status = {
        connected: attachedTargets.size > 0,
        attachedCount: attachedTargets.size,
        reason: attachedTargets.size > 0 ? 'connected' : 'debug-port-unreachable',
        lastSyncMs: Date.now()
      };
      return status;
    }

    const hubTargets = Array.isArray(targets) ? targets.filter(isHubPageTarget) : [];
    const activeIds = new Set(hubTargets.map(t => t.id));

    for (const [id, entry] of attachedTargets.entries()) {
      if (!activeIds.has(id) || !entry.conn.isOpen()) {
        try { entry.conn.close(); } catch {}
        attachedTargets.delete(id);
      }
    }

    const snapshot = (await getSnapshot?.()) || { sessions: [] };
    const payloadJson = JSON.stringify({
      settings: {
        enabled: settings.enabled,
        highlightStyle: settings.highlightStyle,
        showInlineTimer: settings.showInlineTimer,
        showHoverDuration: settings.showHoverDuration,
        highlightCompleted: settings.highlightCompleted !== false,
        showActiveDock: settings.showActiveDock !== false,
        language: settings.language
      },
      sessions: snapshot.sessions
    });

    for (const target of hubTargets) {
      let entry = attachedTargets.get(target.id);
      if (!entry || !entry.conn.isOpen()) {
        try {
          const conn = await connectWs(target.webSocketDebuggerUrl);
          entry = { conn, failures: 0 };
          attachedTargets.set(target.id, entry);
        } catch {
          continue;
        }
      }

      try {
        // 先检查页面是否已挂载同一指纹版本；只有首次加载/页面重载/代码升级时才注入整包脚本
        const probe = await entry.conn.send('Runtime.evaluate', {
          expression: `globalThis.__AGY_SESSION_SPOTLIGHT__?.bundleHash === ${JSON.stringify(bundle.hash)}`,
          returnByValue: true,
          awaitPromise: false
        });
        const ready = probe?.result?.value === true;
        if (!ready) {
          await entry.conn.send('Runtime.evaluate', {
            expression: `${bundle.source}\nif (globalThis.__AGY_SESSION_SPOTLIGHT__) globalThis.__AGY_SESSION_SPOTLIGHT__.bundleHash = ${JSON.stringify(bundle.hash)};`,
            awaitPromise: false
          });
        }
        const syncRes = await entry.conn.send('Runtime.evaluate', {
          expression: `(() => { const sp = globalThis.__AGY_SESSION_SPOTLIGHT__; const acks = sp?.drainAckedCompletedIds?.() || []; sp?.updateState?.(${payloadJson}); return acks; })()`,
          returnByValue: true,
          awaitPromise: false
        });
        const acks = syncRes?.result?.value;
        if (Array.isArray(acks) && typeof onAckCompleted === 'function') {
          for (const id of acks) {
            try { onAckCompleted(id); } catch {}
          }
        }
        entry.failures = 0;
      } catch {
        entry.failures++;
        if (entry.failures >= MAX_CONSECUTIVE_FAILURES || !entry.conn.isOpen()) {
          try { entry.conn.close(); } catch {}
          attachedTargets.delete(target.id);
        }
      }
    }

    status = {
      connected: attachedTargets.size > 0,
      attachedCount: attachedTargets.size,
      reason: attachedTargets.size > 0 ? 'connected' : 'no-hub-window',
      lastSyncMs: Date.now()
    };
    return status;
  }

  function syncOnce() {
    if (inFlight) return inFlight;
    inFlight = runSyncOnce().finally(() => {
      inFlight = null;
    });
    return inFlight;
  }

  function scheduleNext(intervalMs) {
    if (!running) return;
    timer = setTimeout(async () => {
      timer = null;
      if (!running) return;
      await syncOnce().catch(() => {});
      scheduleNext(intervalMs);
    }, intervalMs);
    timer.unref?.();
  }

  return {
    getStatus() {
      return { ...status };
    },
    start(intervalMs = 2000) {
      if (running) return;
      running = true;
      void syncOnce().finally(() => scheduleNext(intervalMs));
    },
    async stop() {
      running = false;
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
      if (inFlight) {
        await inFlight.catch(() => {});
      }
      await detachAll();
    },
    syncOnce
  };
}
