import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { renderPanelHtml } from '../lib/panel-ui.mjs';
import { createSessionTracker } from '../lib/session-tracker.mjs';
import { createSettingsStore } from '../lib/settings.mjs';

const ROOT_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const PKG_VERSION = JSON.parse(readFileSync(join(ROOT_DIR, 'package.json'), 'utf8')).version || '0.1.0';
const ENHANCER_JS = readFileSync(join(ROOT_DIR, 'lib', 'native-sidebar-enhancer.js'), 'utf8');
const PORT = Number(process.env.PORT || 4177);

const settingsStore = createSettingsStore();
const tracker = createSessionTracker();

const demoStartedA = Date.now() - 313 * 1000; // 05:13 前开始
const demoStartedB = Date.now() - 166 * 1000; // 02:46 前开始

function buildPureHistorySessions(now) {
  return [
    {
      id: 'demo-idle-auth',
      title: 'OAuth2 PKCE Refresh Token Rotation',
      projectId: 'api-gateway',
      status: 'idle',
      activityKind: 'idle',
      runStateSource: 'api',
      turnCount: 6,
      currentTurnNumber: 6,
      currentTurnToolCalls: 9,
      currentStage: '',
      model: 'Gemini 4 Neon (XHigh)',
      promptTitle: 'Verify token refresh race condition under concurrent requests',
      activeTurnStartedAtMs: null,
      completedAtMs: now - 45_000,
      lastTurnStartedAtMs: now - 45_000 - 134_000,
      lastTurnCompletedAtMs: now - 45_000,
      lastTurnDurationMs: 134_000,
      totalTaskDurationMs: 315000,
      updatedAtMs: now - 45_000,
      telemetry: {
        totalTokens: 2180000,
        inputTokens: 164000,
        cacheReadTokens: 1982000,
        outputTokens: 34000,
        cacheHitPercent: 92.4,
        avgTps: 128.6,
        avgTtftMs: 1210,
        costUsd: 1.2993,
        requestCount: 22
      }
    },
    {
      id: 'demo-idle-cache',
      title: 'Redis Cluster Connection Pool Tuning',
      projectId: 'api-gateway',
      status: 'idle',
      activityKind: 'idle',
      runStateSource: 'api',
      turnCount: 4,
      currentTurnNumber: 4,
      currentTurnToolCalls: 5,
      currentStage: '',
      model: 'Gemini 4 Neon (High)',
      promptTitle: 'Reduce tail latency when idle connections recycle',
      activeTurnStartedAtMs: null,
      lastTurnStartedAtMs: now - 7 * 3600 * 1000 - 28000,
      lastTurnCompletedAtMs: now - 7 * 3600 * 1000,
      lastTurnDurationMs: 28000,
      totalTaskDurationMs: 146000,
      updatedAtMs: now - 7 * 3600 * 1000,
      telemetry: {
        totalTokens: 960000,
        inputTokens: 82000,
        cacheReadTokens: 861000,
        outputTokens: 17000,
        cacheHitPercent: 91.3,
        avgTps: 119.2,
        avgTtftMs: 980,
        costUsd: 0.6302,
        requestCount: 11
      }
    },
    {
      id: 'demo-idle-table',
      title: 'Virtual Table Keyboard Navigation',
      projectId: 'web-dashboard',
      status: 'idle',
      activityKind: 'idle',
      runStateSource: 'api',
      turnCount: 3,
      currentTurnNumber: 3,
      currentTurnToolCalls: 4,
      currentStage: '',
      model: 'Gemini 4 Hydrogen (High)',
      promptTitle: 'Add Home/End and PageUp/PageDown focus support',
      activeTurnStartedAtMs: null,
      lastTurnStartedAtMs: now - 14 * 3600 * 1000 - 19000,
      lastTurnCompletedAtMs: now - 14 * 3600 * 1000,
      lastTurnDurationMs: 19000,
      totalTaskDurationMs: 84000,
      updatedAtMs: now - 14 * 3600 * 1000,
      telemetry: {
        totalTokens: 612000,
        inputTokens: 61000,
        cacheReadTokens: 539000,
        outputTokens: 12000,
        cacheHitPercent: 89.8,
        avgTps: 144.8,
        avgTtftMs: 740,
        costUsd: 0.2219,
        requestCount: 9
      }
    },
    {
      id: 'demo-idle-theme',
      title: 'Dark Mode Contrast & Token Audit',
      projectId: 'web-dashboard',
      status: 'idle',
      activityKind: 'idle',
      runStateSource: 'api',
      turnCount: 5,
      currentTurnNumber: 5,
      currentTurnToolCalls: 6,
      currentStage: '',
      model: 'Gemini 4 Neon (XHigh)',
      promptTitle: 'Align popover elevation and subtle border contrast with native shell',
      activeTurnStartedAtMs: null,
      lastTurnStartedAtMs: now - 2 * 86400 * 1000 - 34000,
      lastTurnCompletedAtMs: now - 2 * 86400 * 1000,
      lastTurnDurationMs: 34000,
      totalTaskDurationMs: 212000,
      updatedAtMs: now - 2 * 86400 * 1000,
      telemetry: {
        totalTokens: 1340000,
        inputTokens: 109000,
        cacheReadTokens: 1209000,
        outputTokens: 22000,
        cacheHitPercent: 91.7,
        avgTps: 131.5,
        avgTtftMs: 1090,
        costUsd: 0.8384,
        requestCount: 15
      }
    }
  ];
}

function buildDemoSessions(realSessions, { pure = false } = {}) {
  const now = Date.now();
  const demoRunning = [
    {
      id: 'demo-waiting-schema',
      title: 'Database Migration Lock Confirmation',
      projectId: 'api-gateway',
      status: 'waiting',
      activityKind: 'waiting',
      runStateSource: 'transcript',
      turnCount: 2,
      currentTurnNumber: 2,
      currentTurnToolCalls: 5,
      currentStage: '等待用户输入回答',
      model: 'Gemini 4 Neon (XHigh)',
      promptTitle: 'Confirm zero-downtime column migration strategy before running ALTER TABLE',
      activeTurnStartedAtMs: demoStartedB,
      pausedElapsedMs: 148_000,
      lastTurnStartedAtMs: demoStartedB,
      lastTurnCompletedAtMs: null,
      lastTurnDurationMs: null,
      totalTaskDurationMs: 148_000,
      updatedAtMs: now - 15_000,
      telemetry: {
        totalTokens: 734000,
        inputTokens: 69000,
        cacheReadTokens: 651000,
        outputTokens: 14000,
        cacheHitPercent: 90.4,
        avgTps: 132.8,
        avgTtftMs: 1050,
        costUsd: 0.4512,
        requestCount: 10
      }
    },
    {
      id: 'demo-running-gateway',
      title: 'API Gateway Retry Backoff & Rate Limit Fix',
      projectId: 'api-gateway',
      status: 'running',
      activityKind: 'main',
      runStateSource: 'api',
      turnCount: 3,
      currentTurnNumber: 3,
      currentTurnToolCalls: 7,
      currentStage: 'Running command',
      model: 'Gemini 4 Neon (XHigh)',
      promptTitle: 'Audit upstream retry logs and fix exponential backoff jitter',
      activeTurnStartedAtMs: demoStartedA,
      lastTurnStartedAtMs: demoStartedA,
      lastTurnCompletedAtMs: null,
      lastTurnDurationMs: null,
      totalTaskDurationMs: 285000,
      updatedAtMs: now - 2000,
      telemetry: {
        totalTokens: 1428000,
        inputTokens: 118500,
        cacheReadTokens: 1286000,
        outputTokens: 23500,
        cacheHitPercent: 91.6,
        avgTps: 121.4,
        avgTtftMs: 1380,
        costUsd: 0.9009,
        requestCount: 16
      }
    },
    {
      id: 'demo-running-dashboard',
      title: 'Chart Rendering Performance & Zoom Polish',
      projectId: 'web-dashboard',
      status: 'running',
      activityKind: 'background',
      activeBgTaskCount: 1,
      runStateSource: 'background',
      turnCount: 2,
      currentTurnNumber: 2,
      currentTurnToolCalls: 4,
      currentStage: 'Waiting for background task (1)',
      model: 'Gemini 4 Neon (XHigh)',
      promptTitle: 'Optimize large dataset bar chart frame rate and verify zoom interaction',
      activeTurnStartedAtMs: demoStartedB,
      lastTurnStartedAtMs: demoStartedB,
      lastTurnCompletedAtMs: null,
      lastTurnDurationMs: null,
      totalTaskDurationMs: 92000,
      updatedAtMs: now - 1000,
      telemetry: {
        totalTokens: 486200,
        inputTokens: 54200,
        cacheReadTokens: 421000,
        outputTokens: 11000,
        cacheHitPercent: 88.6,
        avgTps: 115.5,
        avgTtftMs: 1120,
        costUsd: 0.3908,
        requestCount: 8
      }
    }
  ];

  if (pure) {
    return [...demoRunning, ...buildPureHistorySessions(now)];
  }

  const mappedReal = realSessions.slice(0, 12).map((s, idx) => ({
    ...s,
    projectId: s.projectId || (idx < 3 ? 'api-gateway' : 'web-dashboard')
  }));

  return [...demoRunning, ...mappedReal];
}

function renderWorkbenchHtml() {
  return `<!doctype html>
<html lang="zh-CN" data-theme="light">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Session Spotlight — Antigravity UI 预览沙盒</title>
  <style>
    :root {
      --background: #ffffff;
      --sidebar: #f7f7f8;
      --sidebar-muted: #eceef1;
      --secondary: #f2f3f5;
      --card: #ffffff;
      --popover: #ffffff;
      --popover-foreground: #1f2328;
      --foreground: #1f2328;
      --muted-foreground: #7a818c;
      --border: rgba(15, 23, 42, 0.09);
      --primary: #2563eb;
      --font-sans: -apple-system, BlinkMacSystemFont, "SF Pro Text", "Segoe UI", Roboto, sans-serif;
    }

    html.dark, html[data-theme="dark"] {
      --background: #141518;
      --sidebar: #18191d;
      --sidebar-muted: #24262d;
      --secondary: #22242b;
      --card: #1d1f24;
      --popover: #202228;
      --popover-foreground: #eceef2;
      --foreground: #eceef2;
      --muted-foreground: #969da8;
      --border: rgba(255, 255, 255, 0.09);
      --primary: #60a5fa;
    }

    * { box-sizing: border-box; }
    body {
      margin: 0;
      height: 100vh;
      overflow: hidden;
      background: var(--background);
      color: var(--foreground);
      font: 13px/1.45 var(--font-sans);
      display: grid;
      grid-template-columns: 276px 1fr 330px;
    }

    /* 左侧：高仿 Antigravity 2.0 原生侧边栏 */
    .mock-sidebar {
      background: var(--sidebar);
      border-right: 1px solid var(--border);
      display: flex;
      flex-direction: column;
      height: 100vh;
      overflow: hidden;
      padding: 10px 8px;
      gap: 6px;
    }

    .sb-top-item {
      display: flex;
      align-items: center;
      gap: 8px;
      height: 32px;
      padding: 0 8px;
      border-radius: 8px;
      font-size: 13px;
      font-weight: 500;
      color: var(--foreground);
    }

    .sb-top-item svg {
      color: var(--muted-foreground);
      flex: none;
    }

    .sb-top-nav {
      display: flex;
      flex-direction: column;
      gap: 2px;
    }

    .sb-section-label {
      display: flex;
      align-items: center;
      justify-content: space-between;
      padding: 8px 10px 4px;
      font-size: 11.5px;
      color: var(--muted-foreground);
    }

    .sb-scroll {
      flex: 1;
      overflow-y: auto;
      display: flex;
      flex-direction: column;
      gap: 2px;
      padding-right: 2px;
    }

    .sb-project {
      display: flex;
      align-items: center;
      gap: 7px;
      padding: 8px 10px 4px;
      font-size: 12.5px;
      font-weight: 500;
      color: var(--muted-foreground);
    }

    .agy-sidebar-row {
      position: relative;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 6px;
      padding: 6px 10px 6px 22px;
      border-radius: 8px;
      cursor: pointer;
    }

    .agy-sidebar-row:hover {
      background: var(--sidebar-muted);
    }

    /* 模拟原生 Antigravity 悬停操作栏（引用 --sidebar-muted 实现自动同色融合） */
    .agy-sidebar-row .agy-row-actions {
      position: absolute;
      right: 1px;
      top: 1px;
      bottom: 1px;
      display: flex;
      align-items: center;
      gap: 2px;
      padding: 0 4px 0 6px;
      border-radius: 0 7px 7px 0;
      background: var(--sidebar-muted);
      opacity: 0;
      pointer-events: none;
      transition: opacity 120ms ease;
    }

    .agy-sidebar-row .agy-row-actions::before {
      content: "";
      position: absolute;
      right: 100%;
      top: 0;
      bottom: 0;
      width: 24px;
      background: linear-gradient(90deg, transparent 0%, var(--sidebar-muted) 100%);
      pointer-events: none;
    }

    .agy-sidebar-row:hover .agy-row-actions,
    .agy-sidebar-row:focus-within .agy-row-actions {
      opacity: 1;
      pointer-events: auto;
    }

    .agy-row-actions button {
      width: 22px;
      height: 22px;
      border: 0;
      border-radius: 6px;
      background: transparent;
      color: var(--muted-foreground);
      display: inline-flex;
      align-items: center;
      justify-content: center;
      cursor: pointer;
      padding: 0;
    }

    .agy-row-actions button:hover {
      background: rgba(127, 127, 127, 0.14);
      color: var(--foreground);
    }

    /* 仅在 ?stress=1 时用于模拟 Powertools 150ms 延迟竞争卡片与原生 Tooltip 压制验收 */
    .pt-run-hover-card {
      position: fixed;
      width: 296px;
      padding: 12px 14px;
      border-radius: 10px;
      border: 1px solid var(--border);
      background: var(--popover);
      color: var(--popover-foreground);
      box-shadow: 0 10px 28px rgba(0, 0, 0, 0.18);
      z-index: 9999;
      pointer-events: none;
      visibility: hidden;
      opacity: 0;
    }
    .pt-run-hover-card[data-open="true"] {
      visibility: visible;
      opacity: 1;
    }
    .mock-native-tip {
      position: fixed;
      padding: 8px 10px;
      border-radius: 8px;
      border: 1px solid var(--border);
      background: var(--popover);
      color: var(--popover-foreground);
      box-shadow: 0 6px 18px rgba(0, 0, 0, 0.12);
      z-index: 9990;
      font-size: 12px;
      pointer-events: none;
    }

    .agy-sidebar-row a[href^="/c/"] {
      flex: 1;
      min-width: 0;
      text-decoration: none;
      color: var(--foreground);
      font-size: 13px;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }

    .sb-age {
      font-size: 11.5px;
      color: var(--muted-foreground);
      font-variant-numeric: tabular-nums;
      flex: none;
    }

    .sb-native-dots {
      display: grid;
      grid-template-columns: repeat(2, 3.5px);
      gap: 2px;
      width: 9px;
      height: 9px;
      color: var(--muted-foreground);
      flex: none;
    }

    .sb-native-dots span {
      width: 3.5px;
      height: 3.5px;
      border-radius: 999px;
      background: currentColor;
      opacity: 0.55;
    }

    .sb-native-dots span:nth-child(1),
    .sb-native-dots span:nth-child(3) {
      opacity: 0.95;
    }

    /* 中央画布区 */
    .canvas {
      padding: 28px 32px;
      overflow-y: auto;
      display: flex;
      flex-direction: column;
      gap: 18px;
    }

    .hero-card {
      max-width: 640px;
      padding: 20px 22px;
      border-radius: 12px;
      border: 1px solid var(--border);
      background: var(--card);
    }

    .hero-card h1 {
      margin: 0 0 6px;
      font-size: 17px;
      font-weight: 600;
      letter-spacing: -0.02em;
    }

    .hero-card p {
      margin: 0;
      font-size: 13px;
      color: var(--muted-foreground);
      line-height: 1.55;
    }

    .controls {
      display: flex;
      flex-wrap: wrap;
      gap: 8px;
      margin-top: 14px;
    }

    .btn {
      padding: 6px 11px;
      border-radius: 8px;
      border: 1px solid var(--border);
      background: var(--secondary);
      color: var(--foreground);
      font: 500 12px/1.3 var(--font-sans);
      cursor: pointer;
    }

    .btn[data-active="true"] {
      background: var(--primary);
      border-color: transparent;
      color: #ffffff;
    }

    .hint-list {
      margin: 14px 0 0;
      padding-left: 18px;
      font-size: 12.5px;
      color: var(--muted-foreground);
      line-height: 1.7;
    }

    .aux-frame {
      width: 100%;
      height: 100vh;
      border: 0;
      border-left: 1px solid var(--border);
      background: var(--background);
    }
  </style>
</head>
<body>
  <aside class="mock-sidebar" data-testid="sidebar">
    <div class="sb-top-nav">
      <div class="sb-top-item">
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8">
          <circle cx="12" cy="12" r="9"></circle>
          <polyline points="12 7 12 12 15 14"></polyline>
        </svg>
        <span>自动化</span>
      </div>
      <a class="sb-top-item" href="/customizations" style="text-decoration:none;" onclick="event.preventDefault()">
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8">
          <rect x="4" y="4" width="16" height="16" rx="3"></rect>
          <path d="M9 12h6"></path>
        </svg>
        <span>自定义</span>
      </a>
      <a class="sb-top-item" href="/powertools" style="text-decoration:none;" onclick="event.preventDefault()">
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8">
          <line x1="4" y1="7" x2="20" y2="7"></line>
          <circle cx="9" cy="7" r="2"></circle>
          <line x1="4" y1="17" x2="20" y2="17"></line>
          <circle cx="15" cy="17" r="2"></circle>
        </svg>
        <span>Powertools</span>
      </a>
    </div>
    <div class="sb-section-label"><span>项目</span></div>
    <div class="sb-scroll" id="mock-sidebar-list"></div>
  </aside>

  <main class="canvas">
    <div class="hero-card">
      <h1>Session Spotlight — 原生 UI 一致性预览</h1>
      <p>
        左侧为模拟的 Antigravity 原生侧边栏（直接挂载真实的 <code>lib/native-sidebar-enhancer.js</code>），右侧为官方 Sidecar 辅助面板。
        将鼠标悬停到左侧任意会话行，即可看到实时跳动的任务执行时长浮卡。
      </p>
      <div class="controls">
        <button class="btn" id="btn-theme">切换深色 / 浅色</button>
        <button class="btn" id="btn-demo" data-active="true">模拟运行中会话：开</button>
        <button class="btn" data-style-btn="accent-bar" data-active="true">脉冲条</button>
        <button class="btn" data-style-btn="aurora">柔光边</button>
        <button class="btn" data-style-btn="minimal-pill">极简框</button>
      </div>
      <ul class="hint-list">
        <li>悬停正在执行的会话（如 <strong>API Gateway Retry Backoff &amp; Rate Limit Fix</strong>），查看 Token 用量、缓存命中率、估算费用、平均速度与实时执行时长。</li>
        <li>悬停已完成的历史会话，查看「上次任务耗时」与累计耗时。</li>
        <li>在右侧 Sidecar 面板点右上角设置图标，所有外观选项与左侧原生侧栏实时同步。</li>
      </ul>
    </div>
  </main>

  <iframe class="aux-frame" id="aux-frame" src="/panel?theme=light"></iframe>

  <script src="/enhancer.js"></script>
  <script>
    (() => {
      const listEl = document.getElementById('mock-sidebar-list');
      const auxFrame = document.getElementById('aux-frame');
      let demoMode = true;
      let darkMode = false;

      function formatAge(ts, now) {
        if (!ts) return '';
        const sec = Math.max(0, Math.floor((now - ts) / 1000));
        if (sec < 60) return sec + 's';
        const m = Math.floor(sec / 60);
        if (m < 60) return m + 'm';
        const h = Math.floor(m / 60);
        if (h < 24) return h + 'h';
        return Math.floor(h / 24) + 'd';
      }

      function renderMockSidebar(sessions) {
        const now = Date.now();
        const groups = new Map();
        for (const s of sessions) {
          const proj = s.projectId || '默认工作区';
          if (!groups.has(proj)) groups.set(proj, []);
          groups.get(proj).push(s);
        }

        listEl.textContent = '';
        for (const [proj, items] of groups.entries()) {
          const head = document.createElement('div');
          head.className = 'sb-project';
          head.innerHTML = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/></svg>';
          const span = document.createElement('span');
          span.textContent = proj;
          head.appendChild(span);
          listEl.appendChild(head);

          for (const item of items) {
            const row = document.createElement('div');
            row.className = 'agy-sidebar-row';
            row.dataset.conversationId = item.id;
            const link = document.createElement('a');
            link.href = '/c/' + item.id;
            link.textContent = item.title || item.id;
            link.addEventListener('click', e => e.preventDefault());
            row.appendChild(link);

            if (item.status === 'running' && item.activityKind === 'background') {
              const term = document.createElement('span');
              term.style.cssText = 'display:inline-flex;align-items:center;color:var(--muted-foreground);flex:none;';
              term.innerHTML = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="4 17 10 11 4 5"></polyline><line x1="12" y1="19" x2="20" y2="19"></line></svg>';
              row.appendChild(term);
            } else if (item.status === 'running') {
              const dots = document.createElement('span');
              dots.className = 'sb-native-dots';
              dots.innerHTML = '<span></span><span></span><span></span><span></span>';
              row.appendChild(dots);
            } else {
              const age = document.createElement('span');
              age.className = 'sb-age';
              age.textContent = formatAge(item.updatedAtMs, now);
              row.appendChild(age);
            }

            const actions = document.createElement('div');
            actions.className = 'agy-row-actions';
            actions.innerHTML =
              '<button type="button" data-testid="conversation-archive-button" title="归档" aria-label="Archive">' +
              '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><rect x="3" y="4" width="18" height="4" rx="1"></rect><path d="M5 8v10a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8"></path><line x1="10" y1="12" x2="14" y2="12"></line></svg>' +
              '</button>' +
              '<button type="button" title="置顶" aria-label="Pin">' +
              '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M12 17v5"></path><path d="M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16h14v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1z"></path></svg>' +
              '</button>' +
              '<button type="button" title="更多" aria-label="More">' +
              '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="5" r="1"></circle><circle cx="12" cy="12" r="1"></circle><circle cx="12" cy="19" r="1"></circle></svg>' +
              '</button>';
            row.appendChild(actions);

            listEl.appendChild(row);
          }
        }
      }

      const params = new URLSearchParams(window.location.search);
      const pureMode = params.get('pure') === '1';
      const stressMode = params.get('stress') === '1';
      if (pureMode) {
        auxFrame.src = '/panel?theme=light&pure=1';
      }

      // 压力回归验证模式：模拟 Powertools 150ms 延迟浮卡 + 原生 aria-describedby Tooltip，验证 0 重影压制
      if (stressMode) {
        const ptCard = document.createElement('div');
        ptCard.className = 'pt-run-hover-card';
        ptCard.setAttribute('data-testid', 'agy-sidebar-hover-card');
        ptCard.setAttribute('data-agy-powertools-root', 'sidebar-hover-card');
        ptCard.textContent = 'Simulated Competing Powertools Card (296px)';
        document.body.appendChild(ptCard);

        let ptTimer = null;
        let nativeTip = null;
        document.addEventListener('pointerover', e => {
          const row = e.target?.closest?.('.agy-sidebar-row');
          if (!row) return;
          if (e.target?.closest?.('button, [role="button"]')) {
            if (ptTimer) clearTimeout(ptTimer);
            ptCard.setAttribute('data-open', 'false');
            row.removeAttribute('aria-describedby');
            nativeTip?.remove();
            nativeTip = null;
            return;
          }
          if (ptTimer) clearTimeout(ptTimer);
          const rect = row.getBoundingClientRect();
          const sbRect = document.querySelector('.mock-sidebar')?.getBoundingClientRect() || rect;
          ptTimer = setTimeout(() => {
            ptCard.style.left = Math.round(sbRect.right + 10) + 'px';
            ptCard.style.top = Math.round(rect.top - 6) + 'px';
            ptCard.setAttribute('data-open', 'true');

            if (!nativeTip) {
              nativeTip = document.createElement('div');
              nativeTip.id = 'mock-native-session-tip';
              nativeTip.className = 'mock-native-tip';
              nativeTip.setAttribute('role', 'tooltip');
              document.body.appendChild(nativeTip);
            }
            nativeTip.textContent = (row.querySelector('a')?.textContent || '') + ' · Updated 1m ago';
            nativeTip.style.left = Math.round(sbRect.right + 12) + 'px';
            nativeTip.style.top = Math.round(rect.top - 10) + 'px';
            row.setAttribute('aria-describedby', 'mock-native-session-tip');
          }, 150);
        }, true);

        document.addEventListener('pointerout', e => {
          const row = e.target?.closest?.('.agy-sidebar-row');
          if (!row) return;
          if (e.relatedTarget && row.contains(e.relatedTarget)) return;
          if (ptTimer) clearTimeout(ptTimer);
          ptCard.setAttribute('data-open', 'false');
          row.removeAttribute('aria-describedby');
          nativeTip?.remove();
          nativeTip = null;
        }, true);
      }

      async function refresh() {
        const res = await fetch('/api/state?demo=' + (demoMode ? '1' : '0') + (pureMode ? '&pure=1' : ''));
        const data = await res.json();
        renderMockSidebar(data.sessions || []);
        window.__AGY_SESSION_SPOTLIGHT__?.updateState?.({
          settings: data.settings,
          sessions: data.sessions
        });
        for (const btn of document.querySelectorAll('[data-style-btn]')) {
          btn.dataset.active = String(btn.dataset.styleBtn === data.settings?.highlightStyle);
        }
      }

      auxFrame.addEventListener('load', () => {
        auxFrame.contentWindow?.postMessage({ type: 'spotlight-set-theme', theme: darkMode ? 'dark' : 'light' }, '*');
      });

      document.getElementById('btn-theme').addEventListener('click', () => {
        darkMode = !darkMode;
        document.documentElement.dataset.theme = darkMode ? 'dark' : 'light';
        document.documentElement.classList.toggle('dark', darkMode);
        auxFrame.contentWindow?.postMessage({ type: 'spotlight-set-theme', theme: darkMode ? 'dark' : 'light' }, '*');
      });

      document.getElementById('btn-demo').addEventListener('click', e => {
        demoMode = !demoMode;
        e.currentTarget.dataset.active = String(demoMode);
        e.currentTarget.textContent = '模拟运行中会话：' + (demoMode ? '开' : '关');
        void refresh();
        auxFrame.contentWindow?.postMessage({ type: 'spotlight-sync-now' }, '*');
      });

      for (const btn of document.querySelectorAll('[data-style-btn]')) {
        btn.addEventListener('click', async () => {
          await fetch('/api/settings', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ highlightStyle: btn.dataset.styleBtn })
          });
          await refresh();
          auxFrame.contentWindow?.postMessage({ type: 'spotlight-sync-now' }, '*');
        });
      }

      void refresh();
      setInterval(refresh, 2500);
    })();
  </script>
</body>
</html>`;
}

const server = createServer(async (req, res) => {
  const url = new URL(req.url || '/', `http://127.0.0.1:${PORT}`);

  if (req.method === 'GET' && url.pathname === '/') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(renderWorkbenchHtml());
    return;
  }

  if (req.method === 'GET' && url.pathname === '/panel') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(renderPanelHtml({ version: `${PKG_VERSION}-preview`, standalone: true }));
    return;
  }

  if (req.method === 'GET' && url.pathname === '/enhancer.js') {
    res.writeHead(200, { 'Content-Type': 'application/javascript; charset=utf-8' });
    res.end(ENHANCER_JS);
    return;
  }

  if (req.method === 'GET' && url.pathname === '/api/state') {
    const settings = settingsStore.get();
    const isPure = url.searchParams.get('pure') === '1' || req.headers.referer?.includes('pure=1');
    const snap = isPure
      ? { sessions: [] }
      : await tracker.snapshot({ lang: settings.language, useApi: false });
    const useDemo = url.searchParams.get('demo') !== '0' || isPure;
    const sessions = useDemo ? buildDemoSessions(snap.sessions, { pure: isPure }) : snap.sessions;
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({
      version: `${PKG_VERSION}-preview`,
      settings,
      bridge: { connected: true, attachedCount: 1, reason: 'preview-sandbox' },
      apiConnected: false,
      runningCount: sessions.filter(s => s.status === 'running').length,
      totalCount: sessions.length,
      sessions
    }));
    return;
  }

  if (req.method === 'POST' && url.pathname === '/api/settings') {
    let raw = '';
    for await (const chunk of req) raw += chunk;
    const patch = raw ? JSON.parse(raw) : {};
    const settings = settingsStore.update(patch);
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ ok: true, settings, bridge: { connected: true, attachedCount: 1 } }));
    return;
  }

  if (req.method === 'POST' && url.pathname === '/api/ack-completed') {
    let raw = '';
    for await (const chunk of req) raw += chunk;
    const body = raw ? JSON.parse(raw) : {};
    tracker.ackCompleted(body?.conversationId);
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ ok: true }));
    return;
  }

  res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
  res.end('Not found');
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`Session Spotlight preview ready at http://127.0.0.1:${PORT}`);
});
