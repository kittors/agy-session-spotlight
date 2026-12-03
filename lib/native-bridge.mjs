import { createHash } from 'node:crypto';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { requestLocalJson } from './http-client.mjs';

const ENHANCER_PATH = resolve(dirname(fileURLToPath(import.meta.url)), 'native-sidebar-enhancer.js');
const HUB_TITLE_RE = /(?:(?:^| - |\(\d+\) )Antigravity(?:\s*(?:\([^)]+\)|\[[^\]]+\]))?)$/;
const HUB_PATH_RE = /^\/(?:$|c\/[a-zA-Z0-9][a-zA-Z0-9_-]{0,127}|powertools|customizations|automations)(?:\/|$)/;
const NON_HUB_PATH_RE = /^\/(?:devtools|panel|preload\.js|health|api\/)/i;
const MAX_CONSECUTIVE_FAILURES = 3;
const TARGET_DISCOVERY_INTERVAL_MS = 15_000;
const DEFAULT_ACTIVE_INTERVAL_MS = 3000;
const DEFAULT_IDLE_INTERVAL_MS = 6000;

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
      clearTimeout(timer);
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

let cachedBundleMeta = { stamp: '', hash: '' };

function readEnhancerBundleMeta() {
  let stamp = '';
  try {
    const st = statSync(ENHANCER_PATH);
    stamp = `${st.mtimeMs}:${st.size}`;
  } catch {}
  if (stamp && cachedBundleMeta.stamp === stamp && cachedBundleMeta.hash) {
    return { hash: cachedBundleMeta.hash };
  }
  const source = readFileSync(ENHANCER_PATH, 'utf8');
  const hash = createHash('sha256').update(source).digest('hex').slice(0, 12);
  cachedBundleMeta = { stamp, hash };
  return { hash };
}

function readEnhancerBundleSource() {
  return readFileSync(ENHANCER_PATH, 'utf8');
}

function buildBridgePayload(settings, sessions = []) {
  const leanSessions = Array.isArray(sessions)
    ? sessions.map(s => ({
        id: s.id,
        title: s.title,
        projectId: s.projectId || '',
        status: s.status,
        activityKind: s.activityKind,
        runStateSource: s.runStateSource,
        turnCount: s.turnCount || 0,
        currentTurnNumber: s.currentTurnNumber || 0,
        currentTurnToolCalls: s.currentTurnToolCalls || 0,
        currentStage: s.currentStage || '',
        model: s.model || '',
        activeTurnStartedAtMs: s.activeTurnStartedAtMs ?? null,
        pausedElapsedMs: s.pausedElapsedMs ?? null,
        completedAtMs: s.completedAtMs ?? null,
        lastTurnStartedAtMs: s.lastTurnStartedAtMs ?? null,
        lastTurnDurationMs: s.lastTurnDurationMs ?? null,
        updatedAtMs: s.updatedAtMs ?? null,
        telemetry: s.telemetry
          ? {
              source: s.telemetry.source,
              totalTokens: s.telemetry.totalTokens || 0,
              inputTokens: s.telemetry.inputTokens || 0,
              outputTokens: s.telemetry.outputTokens || 0,
              cacheReadTokens: s.telemetry.cacheReadTokens || 0,
              cacheHitPercent: s.telemetry.cacheHitPercent ?? null,
              costUsd: s.telemetry.costUsd ?? null,
              requestCount: s.telemetry.requestCount || 0,
              avgTps: s.telemetry.avgTps ?? null,
              avgTtftMs: s.telemetry.avgTtftMs ?? null
            }
          : null
      }))
    : [];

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
    sessions: leanSessions
  });
  const payloadHash = createHash('sha256').update(payloadJson).digest('hex').slice(0, 16);
  return { payloadJson, payloadHash };
}

/**
 * 可选原生侧栏伴生桥接器：
 * - 尾递归自适应调度（活跃 3s / 空闲 6s）+ 并发互斥锁，彻底防止慢轮询堆叠
 * - 目标列表 /json/list 节流（15s）+ Bundle statSync 缓存，极大减少磁盘与网络 I/O
 * - Payload 精简 + SHA-256 指纹去重：状态未变化时绝不向 Electron 渲染进程反复 eval 大 JSON
 * - 连续失败达到阈值才重置连接，单次抖动保持界面稳定
 */
export function createNativeSidebarBridge({
  env = process.env,
  getSettings,
  getSnapshot,
  onAckCompleted,
  onRequestTelemetry,
  fetchImpl = null,
  discoveryIntervalMs = TARGET_DISCOVERY_INTERVAL_MS
} = {}) {
  let bundleMeta = readEnhancerBundleMeta();
  const attachedTargets = new Map(); // targetId -> { conn, failures, target, lastPayloadHash, lastBundleHash }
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
  let lastDiscoveryMs = 0;
  let lastRunningCount = 0;
  let immediateFollowupRequested = false;
  let activeIntervalMs = DEFAULT_ACTIVE_INTERVAL_MS;
  let idleIntervalMs = DEFAULT_IDLE_INTERVAL_MS;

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
    lastDiscoveryMs = 0;
    status = { ...status, connected: false, attachedCount: 0 };
  }

  async function discoverHubTargets(port, nowMs) {
    const hasHealthyTargets = attachedTargets.size > 0 && [...attachedTargets.values()].every(e => e.conn.isOpen());
    if (hasHealthyTargets && nowMs - lastDiscoveryMs < discoveryIntervalMs) {
      return [...attachedTargets.values()].map(e => e.target);
    }

    const url = `http://127.0.0.1:${port}/json/list`;
    let targets = null;
    if (typeof fetchImpl === 'function') {
      const res = await fetchImpl(url, { signal: AbortSignal.timeout(2500) });
      if (!res.ok) {
        try { await res.body?.cancel?.(); } catch {}
        throw new Error(`HTTP ${res.status}`);
      }
      targets = await res.json();
    } else {
      const res = await requestLocalJson({ url, method: 'GET', timeoutMs: 2500 });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      targets = res.data;
    }
    listFailures = 0;
    lastDiscoveryMs = nowMs;
    return Array.isArray(targets) ? targets.filter(isHubPageTarget) : [];
  }

  async function runSyncOnce() {
    const nowMs = Date.now();
    const settings = getSettings?.() || {};
    if (!settings.enabled || !settings.enhanceNativeSidebar) {
      if (attachedTargets.size > 0) await detachAll();
      lastRunningCount = 0;
      status = { connected: false, attachedCount: 0, reason: 'disabled', lastSyncMs: nowMs };
      return status;
    }

    // 仅在源码 stat 指纹变化时才临时读盘更新 12 字节 hash，常驻零 100 KB 源码内存占用
    try {
      bundleMeta = readEnhancerBundleMeta();
    } catch {}

    const portFile = resolveDevToolsPortFile(env);
    const port = readLoopbackPort(portFile);
    if (!port) {
      if (attachedTargets.size > 0) await detachAll();
      lastRunningCount = 0;
      status = { connected: false, attachedCount: 0, reason: 'debug-port-unavailable', lastSyncMs: nowMs };
      return status;
    }

    let hubTargets = [];
    try {
      hubTargets = await discoverHubTargets(port, nowMs);
    } catch {
      listFailures++;
      if (listFailures >= MAX_CONSECUTIVE_FAILURES && attachedTargets.size > 0) {
        await detachAll();
      }
      status = {
        connected: attachedTargets.size > 0,
        attachedCount: attachedTargets.size,
        reason: attachedTargets.size > 0 ? 'connected' : 'debug-port-unreachable',
        lastSyncMs: nowMs
      };
      return status;
    }

    const activeIds = new Set(hubTargets.map(t => t.id));
    for (const [id, entry] of attachedTargets.entries()) {
      if (!activeIds.has(id) || !entry.conn.isOpen()) {
        try { entry.conn.close(); } catch {}
        attachedTargets.delete(id);
      }
    }

    if (hubTargets.length === 0) {
      lastRunningCount = 0;
      status = {
        connected: false,
        attachedCount: 0,
        reason: 'no-hub-window',
        lastSyncMs: nowMs
      };
      return status;
    }

    const snapshot = (await getSnapshot?.()) || { sessions: [], runningCount: 0 };
    lastRunningCount = Number(snapshot.runningCount) || 0;
    const { payloadJson, payloadHash } = buildBridgePayload(settings, snapshot.sessions);

    let needsFastFollowup = false;
    let lazyBundleSource = null;
    for (const target of hubTargets) {
      let entry = attachedTargets.get(target.id);
      if (!entry || !entry.conn.isOpen()) {
        try {
          const conn = await connectWs(target.webSocketDebuggerUrl);
          entry = { conn, failures: 0, target, lastPayloadHash: '', lastBundleHash: '' };
          attachedTargets.set(target.id, entry);
        } catch {
          lastDiscoveryMs = 0;
          continue;
        }
      } else {
        entry.target = target;
      }

      try {
        // 单次轻量探针同时完成：检查脚本版本指纹 + 回收前端 ack / 悬停按需遥测请求
        const probeRes = await entry.conn.send('Runtime.evaluate', {
          expression: `(() => { const sp = globalThis.__AGY_SESSION_SPOTLIGHT__; if (!sp) return { ready: false }; return { ready: sp.bundleHash === ${JSON.stringify(bundleMeta.hash)}, acks: sp.drainAckedCompletedIds?.() || [], tels: sp.drainPendingTelemetryIds?.() || [] }; })()`,
          returnByValue: true,
          awaitPromise: false
        });
        const probeVal = probeRes?.result?.value || {};
        const ready = probeVal.ready === true;

        if (Array.isArray(probeVal.acks) && typeof onAckCompleted === 'function') {
          for (const id of probeVal.acks) {
            try {
              if (onAckCompleted(id)) needsFastFollowup = true;
            } catch {}
          }
        }
        if (Array.isArray(probeVal.tels) && typeof onRequestTelemetry === 'function') {
          for (const id of probeVal.tels) {
            try {
              if (onRequestTelemetry(id)) needsFastFollowup = true;
            } catch {}
          }
        }

        if (!ready) {
          if (lazyBundleSource === null) {
            lazyBundleSource = readEnhancerBundleSource();
          }
          await entry.conn.send('Runtime.evaluate', {
            expression: `${lazyBundleSource}\nif (globalThis.__AGY_SESSION_SPOTLIGHT__) globalThis.__AGY_SESSION_SPOTLIGHT__.bundleHash = ${JSON.stringify(bundleMeta.hash)};`,
            awaitPromise: false
          });
          entry.lastBundleHash = bundleMeta.hash;
          entry.lastPayloadHash = '';
        }

        // 仅在首次注入或载荷指纹确实变化时才向 Electron 渲染进程下发 updateState，杜绝重复 eval 大 JSON
        if (!ready || entry.lastPayloadHash !== payloadHash) {
          await entry.conn.send('Runtime.evaluate', {
            expression: `globalThis.__AGY_SESSION_SPOTLIGHT__?.updateState?.(${payloadJson});`,
            awaitPromise: false
          });
          entry.lastPayloadHash = payloadHash;
        }

        entry.failures = 0;
      } catch {
        entry.failures++;
        if (entry.failures >= MAX_CONSECUTIVE_FAILURES || !entry.conn.isOpen()) {
          try { entry.conn.close(); } catch {}
          attachedTargets.delete(target.id);
          lastDiscoveryMs = 0;
        }
      }
    }

    if (needsFastFollowup) {
      immediateFollowupRequested = true;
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

  function resolveNextDelay() {
    if (immediateFollowupRequested) {
      immediateFollowupRequested = false;
      return 350;
    }
    return lastRunningCount > 0 ? activeIntervalMs : idleIntervalMs;
  }

  function scheduleNext() {
    if (!running) return;
    const delay = resolveNextDelay();
    timer = setTimeout(async () => {
      timer = null;
      if (!running) return;
      await syncOnce().catch(() => {});
      scheduleNext();
    }, delay);
    timer.unref?.();
  }

  return {
    getStatus() {
      return { ...status };
    },
    start(options = DEFAULT_ACTIVE_INTERVAL_MS) {
      if (running) return;
      if (typeof options === 'number' && Number.isFinite(options) && options > 0) {
        activeIntervalMs = options;
        idleIntervalMs = Math.max(options, Math.min(10_000, Math.round(options * 2)));
      } else if (options && typeof options === 'object') {
        if (Number.isFinite(options.activeIntervalMs) && options.activeIntervalMs > 0) {
          activeIntervalMs = options.activeIntervalMs;
        }
        if (Number.isFinite(options.idleIntervalMs) && options.idleIntervalMs > 0) {
          idleIntervalMs = options.idleIntervalMs;
        }
      }
      running = true;
      void syncOnce().finally(() => scheduleNext());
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
