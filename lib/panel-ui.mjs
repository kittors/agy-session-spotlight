import { timingSafeEqual } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const PKG_VERSION = (() => {
  try {
    const pkgPath = resolve(dirname(fileURLToPath(import.meta.url)), '..', 'package.json');
    return JSON.parse(readFileSync(pkgPath, 'utf8')).version || '0.1.0';
  } catch {
    return '0.1.0';
  }
})();

function findSidecarPreloadJs(env = process.env) {
  const candidates = [
    env.ANTIGRAVITY_APP_DATA_DIR && join(env.ANTIGRAVITY_APP_DATA_DIR, 'lib', 'node_modules', 'sidecar_sdk', 'preload.js'),
    join(homedir(), '.gemini', 'antigravity', 'lib', 'node_modules', 'sidecar_sdk', 'preload.js')
  ].filter(Boolean);
  for (const file of candidates) {
    if (existsSync(file)) {
      try {
        return readFileSync(file, 'utf8');
      } catch {}
    }
  }
  return '';
}

function readJsonBody(req, maxBytes = 8192) {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', chunk => {
      raw += chunk;
      if (raw.length > maxBytes) {
        reject(new Error('Payload too large'));
        req.destroy();
      }
    });
    req.on('end', () => {
      if (!raw.trim()) {
        resolve({});
        return;
      }
      try {
        resolve(JSON.parse(raw));
      } catch {
        reject(new Error('Invalid JSON'));
      }
    });
    req.on('error', reject);
  });
}

export function renderPanelHtml({ version = PKG_VERSION, standalone = false } = {}) {
  return `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Session Spotlight</title>
  ${standalone ? '' : '<script src="/preload.js"></script>'}
  <style>
    :root {
      color-scheme: light dark;
      --sp-bg: var(--background, #ffffff);
      --sp-sidebar: var(--sidebar, #f7f7f8);
      --sp-surface: var(--card, #ffffff);
      --sp-popover: var(--popover, var(--card, #ffffff));
      --sp-muted-bg: var(--sidebar-muted, var(--secondary, #f2f3f5));
      --sp-fg: var(--foreground, #1f2328);
      --sp-muted: var(--muted-foreground, #7a818c);
      --sp-border: var(--border, rgba(15, 23, 42, 0.09));
      --sp-primary: var(--primary, #2563eb);
      --sp-warning: #d97706;
    }

    @media (prefers-color-scheme: dark) {
      :root:not([data-theme="light"]) {
        --sp-bg: var(--background, #141518);
        --sp-sidebar: var(--sidebar, #18191d);
        --sp-surface: var(--card, #1d1f24);
        --sp-popover: var(--popover, var(--card, #202228));
        --sp-muted-bg: var(--sidebar-muted, var(--secondary, #24262d));
        --sp-fg: var(--foreground, #eceef2);
        --sp-muted: var(--muted-foreground, #969da8);
        --sp-border: var(--border, rgba(255, 255, 255, 0.09));
        --sp-primary: var(--primary, #60a5fa);
      }
    }

    html[data-theme="dark"] {
      --sp-bg: #141518;
      --sp-sidebar: #18191d;
      --sp-surface: #1d1f24;
      --sp-popover: #202228;
      --sp-muted-bg: #24262d;
      --sp-fg: #eceef2;
      --sp-muted: #969da8;
      --sp-border: rgba(255, 255, 255, 0.09);
      --sp-primary: #60a5fa;
    }

    * { box-sizing: border-box; }
    [hidden] { display: none !important; }

    body {
      margin: 0;
      padding: 0;
      background: var(--sp-bg);
      color: var(--sp-fg);
      font: 13px/1.45 -apple-system, BlinkMacSystemFont, "SF Pro Text", "Segoe UI", Roboto, sans-serif;
      -webkit-font-smoothing: antialiased;
    }

    .app {
      display: flex;
      flex-direction: column;
      height: 100vh;
      overflow: hidden;
    }

    /* 顶部栏：与 Antigravity 原生辅助面板顶栏保持一致的高度与克制留白 */
    .topbar {
      flex: none;
      z-index: 20;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      padding: 10px 12px;
      background: color-mix(in srgb, var(--sp-bg) 92%, transparent);
      backdrop-filter: blur(8px);
      border-bottom: 1px solid var(--sp-border);
    }

    .topbar-left {
      display: flex;
      align-items: center;
      gap: 8px;
      min-width: 0;
    }

    .brand-icon {
      width: 18px;
      height: 18px;
      flex: none;
      color: var(--sp-fg);
    }

    .brand-title {
      font-size: 13px;
      font-weight: 600;
      letter-spacing: -0.01em;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }

    .count-pill {
      display: inline-flex;
      align-items: center;
      gap: 5px;
      padding: 1.5px 7px;
      border-radius: 999px;
      font-size: 11px;
      font-weight: 550;
      font-variant-numeric: tabular-nums;
      background: color-mix(in srgb, var(--sp-fg) 6%, transparent);
      color: var(--sp-muted);
      white-space: nowrap;
    }

    .count-pill[data-active="true"] {
      background: color-mix(in srgb, var(--sp-primary) 12%, transparent);
      color: var(--sp-primary);
    }

    .count-pill[data-completed="true"] {
      background: rgba(16, 185, 129, 0.12);
      color: #059669;
    }

    html[data-theme="dark"] .count-pill[data-completed="true"] {
      color: #34d399;
    }

    .pulse-dot {
      width: 6px;
      height: 6px;
      border-radius: 999px;
      background: currentColor;
      flex: none;
      animation: sp-pulse 1.5s ease-in-out infinite;
    }

    @keyframes sp-pulse {
      0%, 100% { opacity: 1; transform: scale(1); }
      50% { opacity: 0.42; transform: scale(0.84); }
    }

    @keyframes sp-bar-breathe {
      0%, 100% { opacity: 0.96; }
      50% { opacity: 0.42; }
    }

    @keyframes sp-aurora {
      0% { transform: translate3d(-100%, 0, 0); opacity: 0; }
      15% { opacity: 0.95; }
      85% { opacity: 0.95; }
      100% { transform: translate3d(220%, 0, 0); opacity: 0; }
    }

    .topbar-actions {
      display: flex;
      align-items: center;
      gap: 4px;
      flex: none;
    }

    .icon-btn {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      width: 26px;
      height: 26px;
      border: 1px solid transparent;
      border-radius: 7px;
      background: transparent;
      color: var(--sp-muted);
      cursor: pointer;
      padding: 0;
      transition: background-color 120ms ease, color 120ms ease, border-color 120ms ease;
    }

    .icon-btn:hover {
      background: var(--sp-muted-bg);
      color: var(--sp-fg);
    }

    .icon-btn[aria-expanded="true"] {
      background: var(--sp-muted-bg);
      color: var(--sp-fg);
      border-color: var(--sp-border);
    }

    /* 设置抽屉 */
    .settings-drawer {
      flex: none;
      padding: 10px 12px 12px;
      border-bottom: 1px solid var(--sp-border);
      background: var(--sp-sidebar);
      display: flex;
      flex-direction: column;
      gap: 10px;
    }

    .setting-row {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      font-size: 12px;
    }

    .setting-row-stack {
      flex-direction: column;
      align-items: stretch;
      gap: 6px;
    }

    .setting-label {
      color: var(--sp-fg);
      font-weight: 500;
    }

    .setting-desc {
      font-size: 11px;
      color: var(--sp-muted);
      margin-top: 1px;
    }

    .segmented {
      display: grid;
      grid-template-columns: repeat(3, minmax(0, 1fr));
      width: 100%;
      padding: 2px;
      border-radius: 8px;
      background: color-mix(in srgb, var(--sp-fg) 6%, transparent);
      border: 1px solid var(--sp-border);
      gap: 2px;
    }

    .seg-btn {
      border: 0;
      background: transparent;
      color: var(--sp-muted);
      font: 500 11.5px/1.25 inherit;
      padding: 5px 8px;
      border-radius: 6px;
      cursor: pointer;
      white-space: nowrap;
      text-align: center;
      transition: background-color 120ms ease, color 120ms ease;
    }

    .seg-btn[aria-pressed="true"] {
      background: var(--sp-surface);
      color: var(--sp-fg);
      box-shadow: 0 1px 2px rgba(0, 0, 0, 0.08);
    }

    .switch {
      position: relative;
      width: 32px;
      height: 18px;
      border-radius: 999px;
      border: 1px solid var(--sp-border);
      background: color-mix(in srgb, var(--sp-fg) 14%, transparent);
      cursor: pointer;
      padding: 0;
      flex: none;
      transition: background-color 150ms ease, border-color 150ms ease;
    }

    .switch::after {
      content: "";
      position: absolute;
      top: 2px;
      left: 2px;
      width: 12px;
      height: 12px;
      border-radius: 999px;
      background: #ffffff;
      box-shadow: 0 1px 2px rgba(0, 0, 0, 0.18);
      transition: transform 150ms ease;
    }

    .switch[aria-checked="true"] {
      background: var(--sp-primary);
      border-color: transparent;
    }

    .switch[aria-checked="true"]::after {
      transform: translateX(14px);
    }

    .bridge-banner {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      padding: 7px 9px;
      border-radius: 8px;
      border: 1px solid var(--sp-border);
      background: var(--sp-surface);
      font-size: 11px;
      color: var(--sp-muted);
    }

    .bridge-dot {
      width: 6px;
      height: 6px;
      border-radius: 999px;
      background: var(--sp-muted);
      flex: none;
    }

    .bridge-dot[data-connected="true"] {
      background: #10b981;
    }

    /* 主列表区 */
    .content {
      padding: 10px 8px 16px;
      display: flex;
      flex-direction: column;
      gap: 14px;
      flex: 1;
      min-height: 0;
      overflow-y: auto;
    }

    .section-head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      padding: 0 8px 5px;
      font-size: 11.5px;
      font-weight: 500;
      color: var(--sp-muted);
    }

    .session-list {
      display: flex;
      flex-direction: column;
      gap: 3px;
    }

    .session-row {
      position: relative;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      width: 100%;
      padding: 7px 10px;
      border: 1px solid transparent;
      border-radius: 8px;
      background: transparent;
      color: var(--sp-fg);
      text-align: left;
      cursor: pointer;
      font: inherit;
      transition: background-color 140ms ease, border-color 140ms ease, box-shadow 140ms ease;
    }

    .session-row:hover {
      background: var(--sp-muted-bg);
    }

    .session-row:focus-visible {
      outline: 2px solid var(--sp-primary);
      outline-offset: -2px;
    }

    /* 三种与原生侧栏增强一致的运行高亮风格 */
    .app[data-highlight-style="accent-bar"] .session-row[data-active="true"] {
      background: color-mix(in srgb, var(--sp-primary) 8.5%, transparent);
      border-color: color-mix(in srgb, var(--sp-primary) 22%, transparent);
      padding-left: 13px;
    }

    .app[data-highlight-style="accent-bar"] .session-row[data-active="true"]:hover {
      background: color-mix(in srgb, var(--sp-primary) 13%, transparent);
    }

    .app[data-highlight-style="accent-bar"] .session-row[data-active="true"]::before {
      content: "";
      position: absolute;
      left: 3.5px;
      top: 7px;
      bottom: 7px;
      width: 2.5px;
      border-radius: 999px;
      background: var(--sp-primary);
      box-shadow: 0 0 8px color-mix(in srgb, var(--sp-primary) 48%, transparent);
      animation: sp-bar-breathe 2.2s ease-in-out infinite;
    }

    .app[data-highlight-style="aurora"] .session-row[data-active="true"] {
      background: linear-gradient(
        90deg,
        color-mix(in srgb, var(--sp-primary) 10%, transparent) 0%,
        color-mix(in srgb, var(--sp-primary) 3.5%, transparent) 100%
      );
      border-color: color-mix(in srgb, var(--sp-primary) 26%, transparent);
      overflow: hidden;
    }

    .app[data-highlight-style="aurora"] .session-row[data-active="true"]::after {
      content: "";
      position: absolute;
      left: 0;
      bottom: 0;
      width: 48%;
      height: 2px;
      border-radius: 999px;
      background: linear-gradient(90deg, transparent, var(--sp-primary), transparent);
      animation: sp-aurora 2.5s linear infinite;
    }

    .app[data-highlight-style="minimal-pill"] .session-row[data-active="true"] {
      background: color-mix(in srgb, var(--sp-fg) 4%, transparent);
      border-color: var(--sp-border);
    }

    .row-main {
      min-width: 0;
      flex: 1;
      display: flex;
      flex-direction: column;
      gap: 2px;
    }

    .row-title {
      font-size: 13px;
      font-weight: 450;
      color: var(--sp-fg);
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }

    .session-row[data-active="true"] .row-title {
      font-weight: 560;
    }

    .row-sub {
      font-size: 11px;
      color: var(--sp-muted);
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
      font-variant-numeric: tabular-nums;
    }

    .row-right {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      flex: none;
    }

    .timer-pill {
      display: inline-flex;
      align-items: center;
      gap: 5px;
      padding: 2px 7px;
      border-radius: 999px;
      border: 1px solid color-mix(in srgb, var(--sp-primary) 28%, transparent);
      background: color-mix(in srgb, var(--sp-primary) 11%, var(--sp-bg));
      color: var(--sp-primary);
      font-size: 11px;
      font-weight: 560;
      font-variant-numeric: tabular-nums;
      line-height: 1.25;
    }

    .app .session-row[data-status="waiting"] {
      background: color-mix(in srgb, #f59e0b 10.5%, transparent) !important;
      border-color: color-mix(in srgb, #f59e0b 32%, transparent) !important;
    }

    .app .session-row[data-status="waiting"]::before {
      background: #f59e0b !important;
      box-shadow: 0 0 8px rgba(245, 158, 11, 0.48) !important;
      animation: none !important;
    }

    .timer-pill[data-status="waiting"],
    .timer-pill[data-status="cancelling"] {
      border-color: rgba(217, 119, 6, 0.38);
      background: rgba(245, 158, 11, 0.14);
      color: var(--sp-warning);
    }

    html[data-theme="dark"] .timer-pill[data-status="waiting"] {
      color: #fbbf24;
    }

    .app .session-row[data-status="completed"] {
      background: color-mix(in srgb, #10b981 10%, transparent) !important;
      border-color: color-mix(in srgb, #10b981 30%, transparent) !important;
    }

    .app .session-row[data-status="completed"]:hover {
      background: color-mix(in srgb, #10b981 15%, transparent) !important;
    }

    .app .session-row[data-status="completed"]::before {
      background: #10b981 !important;
      box-shadow: 0 0 8px rgba(16, 185, 129, 0.44) !important;
      animation: none !important;
    }

    .app .session-row[data-status="completed"]::after {
      background: linear-gradient(90deg, transparent, #10b981, transparent) !important;
      animation: none !important;
      opacity: 0.72;
    }

    .timer-pill[data-status="completed"] {
      border-color: rgba(16, 185, 129, 0.38);
      background: rgba(16, 185, 129, 0.13);
      color: #059669;
    }

    html[data-theme="dark"] .timer-pill[data-status="completed"] {
      color: #34d399;
    }

    .age-label {
      font-size: 11.5px;
      color: var(--sp-muted);
      font-variant-numeric: tabular-nums;
    }

    /* 原生四圆点精致版 */
    .four-dots {
      display: grid;
      grid-template-columns: repeat(2, 4px);
      gap: 2px;
      width: 10px;
      height: 10px;
      color: var(--sp-primary);
      flex: none;
    }

    .four-dots span {
      width: 4px;
      height: 4px;
      border-radius: 999px;
      background: currentColor;
      animation: sp-pulse 1.2s ease-in-out infinite;
    }

    .four-dots span:nth-child(2) { animation-delay: 0.2s; }
    .four-dots span:nth-child(3) { animation-delay: 0.4s; }
    .four-dots span:nth-child(4) { animation-delay: 0.6s; }

    .empty-box {
      margin: 0 4px;
      padding: 12px;
      border-radius: 8px;
      border: 1px dashed var(--sp-border);
      color: var(--sp-muted);
      font-size: 12px;
      text-align: center;
    }

    /* 悬停详情浮卡（与原生侧栏增强一致的一体化细发丝设计） */
    .hover-card {
      position: fixed;
      top: 0;
      left: 0;
      z-index: 999;
      width: 268px;
      max-width: calc(100vw - 20px);
      padding: 11px 12px 10px;
      border-radius: 12px;
      border: 1px solid var(--sp-border);
      background: color-mix(in srgb, var(--sp-popover) 96%, transparent);
      backdrop-filter: blur(12px);
      -webkit-backdrop-filter: blur(12px);
      color: var(--sp-fg);
      box-shadow: 0 8px 24px rgba(15, 23, 42, 0.12), 0 1px 3px rgba(15, 23, 42, 0.06);
      pointer-events: none;
      opacity: 0;
      visibility: hidden;
      transform: translate3d(0, 3px, 0);
      transition: opacity 130ms ease, transform 130ms ease;
    }

    .hover-card[data-open="true"] {
      opacity: 1;
      visibility: visible;
      transform: translate3d(0, 0, 0);
    }

    .hc-eyebrow {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      margin-bottom: 4px;
      font-size: 10.5px;
      color: var(--sp-muted);
    }

    .hc-badge {
      display: inline-flex;
      align-items: center;
      gap: 4px;
      font-weight: 560;
    }

    .hc-badge::before {
      content: "";
      width: 5.5px;
      height: 5.5px;
      border-radius: 999px;
      background: currentColor;
    }

    .hc-badge[data-active="true"] {
      color: var(--sp-primary);
    }

    .hc-badge[data-status="waiting"] {
      color: var(--sp-warning);
    }

    html[data-theme="dark"] .hc-badge[data-status="waiting"] {
      color: #fbbf24;
    }

    .hc-duration-inline[data-status="waiting"] {
      color: var(--sp-warning);
    }

    html[data-theme="dark"] .hc-duration-inline[data-status="waiting"] {
      color: #fbbf24;
    }

    .hc-badge[data-status="completed"],
    .hc-duration-inline[data-status="completed"] {
      color: #059669;
    }

    html[data-theme="dark"] .hc-badge[data-status="completed"],
    html[data-theme="dark"] .hc-duration-inline[data-status="completed"] {
      color: #34d399;
    }

    .hc-title {
      font-size: 12.5px;
      font-weight: 600;
      line-height: 1.38;
      display: -webkit-box;
      -webkit-line-clamp: 2;
      -webkit-box-orient: vertical;
      overflow: hidden;
      word-break: break-word;
    }

    .hc-grid {
      margin-top: 9px;
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: 1px;
      border-radius: 9px;
      overflow: hidden;
      border: 1px solid var(--sp-border);
      background: var(--sp-border);
    }

    .hc-cell {
      padding: 7px 9px;
      background: color-mix(in srgb, var(--sp-muted-bg) 46%, var(--sp-popover));
      min-width: 0;
    }

    .hc-cell-label {
      font-size: 10px;
      line-height: 1.2;
      color: var(--sp-muted);
    }

    .hc-cell-value {
      margin-top: 2px;
      font-size: 13px;
      font-weight: 620;
      line-height: 1.25;
      letter-spacing: -0.01em;
      font-variant-numeric: tabular-nums;
      color: var(--sp-fg);
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }

    .hc-cell-value[data-tone="good"] {
      color: #059669;
    }

    html[data-theme="dark"] .hc-cell-value[data-tone="good"] {
      color: #34d399;
    }

    .hc-cell-sub {
      margin-top: 2px;
      font-size: 10px;
      line-height: 1.2;
      color: var(--sp-muted);
      font-variant-numeric: tabular-nums;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }

    .hc-duration-inline {
      color: var(--sp-fg);
      font-weight: 530;
    }

    .hc-duration-inline[data-active="true"] {
      color: var(--sp-primary);
    }

    .hc-pending {
      margin-top: 9px;
      padding: 8px 10px;
      border-radius: 9px;
      border: 1px dashed var(--sp-border);
      background: color-mix(in srgb, var(--sp-muted-bg) 45%, transparent);
      font-size: 11px;
      color: var(--sp-muted);
    }

    .hc-meta {
      margin-top: 8px;
      padding-top: 7px;
      border-top: 1px solid var(--sp-border);
      display: flex;
      flex-direction: column;
      gap: 3px;
      font-size: 11px;
      color: var(--sp-muted);
      font-variant-numeric: tabular-nums;
    }

    .hc-meta-row {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
    }

    .hc-prompt {
      margin-top: 7px;
      padding-top: 7px;
      border-top: 1px solid var(--sp-border);
      font-size: 11.5px;
      color: var(--sp-muted);
      line-height: 1.38;
      display: -webkit-box;
      -webkit-line-clamp: 2;
      -webkit-box-orient: vertical;
      overflow: hidden;
    }

    .footer-note {
      flex: none;
      padding: 8px 12px;
      border-top: 1px solid var(--sp-border);
      background: var(--sp-bg);
      font-size: 11px;
      color: var(--sp-muted);
      display: flex;
      align-items: center;
      justify-content: space-between;
    }
  </style>
</head>
<body>
  <div class="app" id="app" data-highlight-style="accent-bar">
    <header class="topbar">
      <div class="topbar-left">
        <svg class="brand-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <circle cx="12" cy="12" r="8.5" opacity="0.32"></circle>
          <path d="M12 3.5A8.5 8.5 0 0 1 20.5 12"></path>
          <path d="M12 7.5V12L15 13.8"></path>
        </svg>
        <span class="brand-title">Session Spotlight</span>
        <span class="count-pill" id="running-pill" data-active="false">0 运行中</span>
      </div>
      <div class="topbar-actions">
        <button class="icon-btn" id="btn-refresh" title="立即刷新" aria-label="Refresh">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">
            <path d="M21 12a9 9 0 1 1-2.64-6.36"></path>
            <polyline points="21 3 21 9 15 9"></polyline>
          </svg>
        </button>
        <button class="icon-btn" id="btn-settings" title="外观与侧栏设置" aria-label="Settings" aria-expanded="false">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">
            <line x1="4" y1="7" x2="20" y2="7"></line>
            <circle cx="9" cy="7" r="2" fill="var(--sp-bg)"></circle>
            <line x1="4" y1="17" x2="20" y2="17"></line>
            <circle cx="15" cy="17" r="2" fill="var(--sp-bg)"></circle>
          </svg>
        </button>
      </div>
    </header>

    <section class="settings-drawer" id="settings-drawer" hidden>
      <div class="setting-row setting-row-stack">
        <div>
          <div class="setting-label" data-i18n="styleLabel">高亮视觉风格</div>
          <div class="setting-desc" data-i18n="styleDesc">同步应用于面板与左侧原生边栏</div>
        </div>
        <div class="segmented" id="style-segmented" role="group">
          <button class="seg-btn" data-style="accent-bar" aria-pressed="true">脉冲条</button>
          <button class="seg-btn" data-style="aurora" aria-pressed="false">柔光边</button>
          <button class="seg-btn" data-style="minimal-pill" aria-pressed="false">极简框</button>
        </div>
      </div>

      <div class="setting-row">
        <div>
          <div class="setting-label" data-i18n="inlineTimerLabel">行内实时计时胶囊</div>
          <div class="setting-desc" data-i18n="inlineTimerDesc">在运行中会话右侧显示 00:00 计时</div>
        </div>
        <button class="switch" id="sw-inline" role="switch" aria-checked="true"></button>
      </div>

      <div class="setting-row">
        <div>
          <div class="setting-label" data-i18n="hoverLabel">悬停显示用量与耗时详情</div>
          <div class="setting-desc" data-i18n="hoverDesc">Hover 展示 Token、缓存命中、费用、速度与耗时</div>
        </div>
        <button class="switch" id="sw-hover" role="switch" aria-checked="true"></button>
      </div>

      <div class="setting-row">
        <div>
          <div class="setting-label" data-i18n="completedLabel">完成后绿灯提醒</div>
          <div class="setting-desc" data-i18n="completedDesc">任务结束转为翡翠绿高亮，点击查看后自动消退</div>
        </div>
        <button class="switch" id="sw-completed" role="switch" aria-checked="true"></button>
      </div>

      <div class="setting-row">
        <div>
          <div class="setting-label" data-i18n="dockLabel">侧栏顶部活跃聚焦区</div>
          <div class="setting-desc" data-i18n="dockDesc">集中置顶待问/运行/刚完成会话，一键直达且可折叠</div>
        </div>
        <button class="switch" id="sw-dock" role="switch" aria-checked="true"></button>
      </div>

      <div class="setting-row">
        <div>
          <div class="setting-label" data-i18n="nativeLabel">同步增强原生左侧边栏</div>
          <div class="setting-desc" data-i18n="nativeDesc">客户端启用本地调试端口时自动生效</div>
        </div>
        <button class="switch" id="sw-native" role="switch" aria-checked="true"></button>
      </div>

      <div class="bridge-banner">
        <span style="display:inline-flex;align-items:center;gap:6px;">
          <span class="bridge-dot" id="bridge-dot" data-connected="false"></span>
          <span id="bridge-status-text">原生侧栏待连接</span>
        </span>
        <span id="api-source-text">本地日志</span>
      </div>
    </section>

    <main class="content">
      <section>
        <div class="section-head">
          <span data-i18n="runningSection">正在执行</span>
          <span id="running-hint"></span>
        </div>
        <div class="session-list" id="running-list"></div>
      </section>

      <section>
        <div class="section-head">
          <span data-i18n="recentSection">最近会话</span>
          <span id="recent-count"></span>
        </div>
        <div class="session-list" id="recent-list"></div>
      </section>
    </main>

    <footer class="footer-note">
      <span id="footer-tip">悬停会话查看 Token、缓存命中、费用与速度</span>
      <span>v${version}</span>
    </footer>
  </div>

  <div class="hover-card" id="hover-card" role="tooltip" aria-hidden="true"></div>

  <script>
    (() => {
      const appEl = document.getElementById('app');
      const runningPill = document.getElementById('running-pill');
      const runningListEl = document.getElementById('running-list');
      const recentListEl = document.getElementById('recent-list');
      const runningHintEl = document.getElementById('running-hint');
      const recentCountEl = document.getElementById('recent-count');
      const drawerEl = document.getElementById('settings-drawer');
      const btnSettings = document.getElementById('btn-settings');
      const btnRefresh = document.getElementById('btn-refresh');
      const hoverCard = document.getElementById('hover-card');
      const bridgeDot = document.getElementById('bridge-dot');
      const bridgeStatusText = document.getElementById('bridge-status-text');
      const apiSourceText = document.getElementById('api-source-text');

      let state = {
        sessions: [],
        settings: {
          enabled: true,
          highlightStyle: 'accent-bar',
          showInlineTimer: true,
          showHoverDuration: true,
          highlightCompleted: true,
          showActiveDock: true,
          enhanceNativeSidebar: true,
          language: 'zh-CN'
        },
        bridge: { connected: false, reason: 'standby' },
        apiConnected: false
      };

      let hoveredSessionId = '';
      let hoveredAnchor = null;

      function apiFetch(url, options = {}) {
        if (window.sidecar && typeof window.sidecar.fetch === 'function') {
          return window.sidecar.fetch(url, options);
        }
        const params = new URLSearchParams(window.location.search);
        const token = params.get('token');
        const headers = new Headers(options.headers || {});
        headers.set('Content-Type', 'application/json');
        if (token) headers.set('X-Sidecar-Token', token);
        return fetch(url, { ...options, headers });
      }

      function formatCompact(ms) {
        const total = Math.max(0, Math.floor((Number(ms) || 0) / 1000));
        const h = Math.floor(total / 3600);
        const m = Math.floor((total % 3600) / 60);
        const s = total % 60;
        const pad = n => String(n).padStart(2, '0');
        return h > 0 ? h + ':' + pad(m) + ':' + pad(s) : pad(m) + ':' + pad(s);
      }

      function formatHuman(ms) {
        const total = Math.max(0, Math.floor((Number(ms) || 0) / 1000));
        const h = Math.floor(total / 3600);
        const m = Math.floor((total % 3600) / 60);
        const s = total % 60;
        if (h > 0) return h + ' 小时 ' + m + ' 分 ' + s + ' 秒';
        if (m > 0) return m + ' 分 ' + s + ' 秒';
        return s + ' 秒';
      }

      function formatAge(ts, now) {
        if (!ts) return '';
        const sec = Math.max(0, Math.floor((now - ts) / 1000));
        if (sec < 60) return sec + 's';
        const min = Math.floor(sec / 60);
        if (min < 60) return min + 'm';
        const hr = Math.floor(min / 60);
        if (hr < 24) return hr + 'h';
        return Math.floor(hr / 24) + 'd';
      }

      function formatClock(ts, now) {
        if (!ts) return '';
        const d = new Date(ts);
        const cur = new Date(now);
        const pad = n => String(n).padStart(2, '0');
        if (d.getFullYear() === cur.getFullYear() && d.getMonth() === cur.getMonth() && d.getDate() === cur.getDate()) {
          return pad(d.getHours()) + ':' + pad(d.getMinutes()) + ':' + pad(d.getSeconds());
        }
        return pad(d.getMonth() + 1) + '-' + pad(d.getDate()) + ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes());
      }

      function formatCompactTokens(value) {
        const n = Number(value);
        if (!Number.isFinite(n) || n <= 0) return '0';
        if (n >= 1e9) return (n / 1e9).toFixed(2).replace(/\.00$/, '') + 'B';
        if (n >= 1e6) return (n / 1e6).toFixed(2).replace(/\.00$/, '').replace(/(\.\d)0$/, '$1') + 'M';
        if (n >= 1e3) return (n / 1e3).toFixed(1).replace(/\.0$/, '') + 'K';
        return String(Math.round(n));
      }

      function formatUsd(cost, hasTokens) {
        if (cost === null || cost === undefined || cost === '') return '—';
        const n = Number(cost);
        if (!Number.isFinite(n) || n < 0) return '—';
        if (n === 0) return hasTokens ? '$0.00' : '—';
        if (n < 0.01) return '$' + n.toFixed(4);
        if (n < 10) return '$' + n.toFixed(2);
        return '$' + n.toFixed(1);
      }

      function formatTtft(ms) {
        const n = Number(ms);
        if (!Number.isFinite(n) || n <= 0) return '';
        return n >= 1000 ? (n / 1000).toFixed(1) + 's' : Math.round(n) + 'ms';
      }

      function openConversation(id) {
        const target = state.sessions.find(s => s.id === id);
        if (target?.completedAtMs) {
          target.completedAtMs = null;
          renderLists();
          void apiFetch('/api/ack-completed', {
            method: 'POST',
            body: JSON.stringify({ conversationId: id })
          }).catch(() => {});
        }
        if (window.sidecar?.ui?.toggleConversation) {
          window.sidecar.ui.toggleConversation(id);
          return;
        }
        window.parent?.postMessage({ type: 'spotlight-select-conversation', conversationId: id }, '*');
      }

      function resolveDisplayStatus(session) {
        if (['running', 'waiting', 'cancelling'].includes(session.status)) return session.status;
        if (state.settings.highlightCompleted !== false && Number.isFinite(session.completedAtMs)) {
          return 'completed';
        }
        return 'idle';
      }

      function buildRow(session, now) {
        const displayStatus = resolveDisplayStatus(session);
        const isActive = ['running', 'waiting', 'cancelling'].includes(displayStatus);
        const isCompleted = displayStatus === 'completed';
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'session-row';
        btn.dataset.id = session.id;
        btn.dataset.active = isActive || isCompleted ? 'true' : 'false';
        btn.dataset.status = displayStatus;

        const main = document.createElement('div');
        main.className = 'row-main';

        const title = document.createElement('div');
        title.className = 'row-title';
        title.textContent = session.title || session.id;
        main.appendChild(title);

        if (isActive && session.currentStage) {
          const sub = document.createElement('div');
          sub.className = 'row-sub';
          sub.textContent = session.currentStage + (session.currentTurnToolCalls ? ' · ' + session.currentTurnToolCalls + ' 次工具' : '');
          main.appendChild(sub);
        } else if (isCompleted) {
          const sub = document.createElement('div');
          sub.className = 'row-sub';
          sub.textContent = session.lastTurnDurationMs !== null
            ? '已完成 · 耗时 ' + formatHuman(session.lastTurnDurationMs)
            : '任务已完成，点击查看';
          main.appendChild(sub);
        }

        const right = document.createElement('div');
        right.className = 'row-right';

        if (isActive) {
          if (state.settings.showInlineTimer && (displayStatus === 'waiting' ? Number.isFinite(session.pausedElapsedMs) : Boolean(session.activeTurnStartedAtMs))) {
            const pill = document.createElement('span');
            pill.className = 'timer-pill';
            pill.dataset.status = displayStatus;
            const txt = document.createElement('span');
            if (displayStatus === 'waiting') {
              txt.textContent = formatCompact(session.pausedElapsedMs || 0);
            } else {
              txt.className = 'js-live-timer';
              txt.dataset.startedAt = String(session.activeTurnStartedAtMs);
              txt.textContent = formatCompact(now - session.activeTurnStartedAtMs);
            }
            pill.appendChild(txt);
            right.appendChild(pill);
          } else {
            const dots = document.createElement('span');
            dots.className = 'four-dots';
            dots.innerHTML = '<span></span><span></span><span></span><span></span>';
            right.appendChild(dots);
          }
        } else if (isCompleted) {
          const pill = document.createElement('span');
          pill.className = 'timer-pill';
          pill.dataset.status = 'completed';
          pill.textContent = Number.isFinite(session.lastTurnDurationMs)
            ? '✓ ' + formatCompact(session.lastTurnDurationMs)
            : '✓';
          right.appendChild(pill);
        } else {
          const age = document.createElement('span');
          age.className = 'age-label';
          age.textContent = formatAge(session.updatedAtMs, now);
          right.appendChild(age);
        }

        btn.appendChild(main);
        btn.appendChild(right);

        btn.addEventListener('click', () => openConversation(session.id));
        btn.addEventListener('pointerenter', () => {
          if (!state.settings.showHoverDuration) return;
          hoveredSessionId = session.id;
          hoveredAnchor = btn;
          renderHoverCard();
          void fetchTelemetryOnDemand(session);
        });
        btn.addEventListener('pointerleave', () => {
          if (hoveredAnchor === btn) hideHoverCard();
        });

        return btn;
      }

      function positionHoverCard(anchor) {
        const rect = anchor.getBoundingClientRect();
        const vw = window.innerWidth;
        const vh = window.innerHeight;
        const cw = hoverCard.offsetWidth || 268;
        const ch = hoverCard.offsetHeight || 128;
        const pad = 10;

        let top = rect.bottom + 6;
        if (top + ch > vh - pad) {
          top = Math.max(pad, rect.top - ch - 6);
        }
        const left = Math.max(pad, Math.min(vw - cw - pad, rect.left + (rect.width - cw) / 2));
        hoverCard.style.left = Math.round(left) + 'px';
        hoverCard.style.top = Math.round(top) + 'px';
      }

      function renderHoverCard() {
        if (!hoveredSessionId || !hoveredAnchor || !state.settings.showHoverDuration) {
          hideHoverCard();
          return;
        }
        const session = state.sessions.find(s => s.id === hoveredSessionId);
        if (!session) {
          hideHoverCard();
          return;
        }

        const now = Date.now();
        const displayStatus = resolveDisplayStatus(session);
        const isActive = ['running', 'waiting', 'cancelling'].includes(displayStatus);
        const tel = session.telemetry || {};

        hoverCard.textContent = '';

        const eyebrow = document.createElement('div');
        eyebrow.className = 'hc-eyebrow';
        const badge = document.createElement('span');
        badge.className = 'hc-badge';
        badge.dataset.active = isActive ? 'true' : 'false';
        badge.dataset.status = displayStatus;
        badge.textContent = displayStatus === 'waiting'
          ? '待询问'
          : (isActive
              ? (session.activityKind === 'background' ? '后台任务' : '执行中')
              : '已完成');
        eyebrow.appendChild(badge);
        const shortModel = String(session.model || '').replace(/\s*\((?:XHigh|Extra High|High|Medium|Low|Thinking)\)\s*$/i, '').trim();
        if (shortModel) {
          const m = document.createElement('span');
          m.textContent = shortModel;
          eyebrow.appendChild(m);
        }
        hoverCard.appendChild(eyebrow);

        const title = document.createElement('div');
        title.className = 'hc-title';
        title.textContent = session.title || session.id;
        hoverCard.appendChild(title);

        const hasTokens = Number(tel.totalTokens) > 0;
        const hasAnyTelemetry = hasTokens || Number(tel.requestCount) > 0;

        if (hasAnyTelemetry) {
          const grid = document.createElement('div');
          grid.className = 'hc-grid';
          const appendCell = (label, value, sub, tone) => {
            const cell = document.createElement('div');
            cell.className = 'hc-cell';
            const l = document.createElement('div');
            l.className = 'hc-cell-label';
            l.textContent = label;
            const v = document.createElement('div');
            v.className = 'hc-cell-value';
            if (tone) v.dataset.tone = tone;
            v.textContent = value;
            cell.appendChild(l);
            cell.appendChild(v);
            if (sub) {
              const s = document.createElement('div');
              s.className = 'hc-cell-sub';
              s.textContent = sub;
              cell.appendChild(s);
            }
            grid.appendChild(cell);
          };

          appendCell(
            '总 Token',
            hasTokens ? formatCompactTokens(tel.totalTokens) : '—',
            hasTokens ? '入 ' + formatCompactTokens(tel.inputTokens) + ' · 出 ' + formatCompactTokens(tel.outputTokens) : ''
          );

          const hasCache = Number.isFinite(tel.cacheHitPercent);
          appendCell(
            '缓存命中',
            hasCache ? tel.cacheHitPercent.toFixed(1) + '%' : '—',
            Number(tel.cacheReadTokens) > 0 ? '缓存 ' + formatCompactTokens(tel.cacheReadTokens) : '',
            hasCache && tel.cacheHitPercent >= 70 ? 'good' : ''
          );

          appendCell(
            '估算费用',
            formatUsd(tel.costUsd, hasTokens),
            Number(tel.requestCount) > 0 ? tel.requestCount + ' 次请求' : ''
          );

          const hasTps = Number.isFinite(tel.avgTps) && tel.avgTps > 0;
          const ttftStr = formatTtft(tel.avgTtftMs);
          appendCell(
            '平均速度',
            hasTps ? tel.avgTps.toFixed(1) + ' tok/s' : '—',
            ttftStr ? 'TTFT ' + ttftStr : '',
            hasTps && tel.avgTps >= 80 ? 'good' : ''
          );

          hoverCard.appendChild(grid);
        } else {
          const pending = document.createElement('div');
          pending.className = 'hc-pending';
          pending.textContent = '等待首轮响应统计 Token 与吞吐速度…';
          hoverCard.appendChild(pending);
        }

        const meta = document.createElement('div');
        meta.className = 'hc-meta';

        const r1 = document.createElement('div');
        r1.className = 'hc-meta-row';
        const durEl = document.createElement('span');
        durEl.className = 'hc-duration-inline';
        durEl.dataset.active = isActive ? 'true' : 'false';
        durEl.dataset.status = displayStatus;
        if (session.status === 'waiting' && Number.isFinite(session.pausedElapsedMs)) {
          durEl.textContent = '已暂停 ' + formatHuman(session.pausedElapsedMs);
        } else if (isActive && session.activeTurnStartedAtMs) {
          durEl.textContent = '已执行 ' + formatHuman(now - session.activeTurnStartedAtMs);
        } else if (session.lastTurnDurationMs !== null) {
          durEl.textContent = '上次耗时 ' + formatHuman(session.lastTurnDurationMs);
        }
        const clock = formatClock(isActive ? session.activeTurnStartedAtMs : (session.lastTurnStartedAtMs || session.updatedAtMs), now);
        const clockEl = document.createElement('span');
        const turnTag = session.turnCount > 0 ? '第 ' + (session.currentTurnNumber || session.turnCount) + ' 轮' : '';
        clockEl.textContent = [turnTag, clock ? (isActive ? '开始于 ' : '更新于 ') + clock : ''].filter(Boolean).join(' · ');
        if (durEl.textContent || clockEl.textContent) {
          r1.appendChild(durEl);
          r1.appendChild(clockEl);
          meta.appendChild(r1);
        }

        if (isActive && session.currentStage) {
          const r2 = document.createElement('div');
          r2.className = 'hc-meta-row';
          r2.textContent = session.currentStage;
          meta.appendChild(r2);
        }

        if (meta.children.length > 0) hoverCard.appendChild(meta);

        hoverCard.dataset.open = 'true';
        hoverCard.setAttribute('aria-hidden', 'false');
        positionHoverCard(hoveredAnchor);
      }

      function hideHoverCard() {
        hoveredSessionId = '';
        hoveredAnchor = null;
        hoverCard.dataset.open = 'false';
        hoverCard.setAttribute('aria-hidden', 'true');
      }

      function syncSettingsUi() {
        const s = state.settings;
        appEl.dataset.highlightStyle = s.highlightStyle || 'accent-bar';
        for (const btn of document.querySelectorAll('#style-segmented .seg-btn')) {
          btn.setAttribute('aria-pressed', btn.dataset.style === s.highlightStyle ? 'true' : 'false');
        }
        document.getElementById('sw-inline').setAttribute('aria-checked', String(Boolean(s.showInlineTimer)));
        document.getElementById('sw-hover').setAttribute('aria-checked', String(Boolean(s.showHoverDuration)));
        document.getElementById('sw-completed').setAttribute('aria-checked', String(s.highlightCompleted !== false));
        document.getElementById('sw-dock').setAttribute('aria-checked', String(s.showActiveDock !== false));
        document.getElementById('sw-native').setAttribute('aria-checked', String(Boolean(s.enhanceNativeSidebar)));

        const connected = Boolean(state.bridge?.connected);
        bridgeDot.dataset.connected = String(connected);
        if (!s.enhanceNativeSidebar) {
          bridgeStatusText.textContent = '原生侧栏增强已关闭';
        } else if (connected) {
          bridgeStatusText.textContent = '原生左侧栏已接入 (' + (state.bridge.attachedCount || 1) + ' 窗口)';
        } else {
          bridgeStatusText.textContent = '原生侧栏待连接（当前纯辅助面板模式）';
        }
        apiSourceText.textContent = state.apiConnected ? 'Official API + 日志' : '本地日志解析';
      }

      function renderLists() {
        const now = Date.now();
        const running = state.sessions.filter(s => ['running', 'waiting', 'cancelling'].includes(s.status));
        const completed = state.settings.highlightCompleted !== false
          ? state.sessions.filter(s => !['running', 'waiting', 'cancelling'].includes(s.status) && Number.isFinite(s.completedAtMs))
          : [];
        const recent = state.sessions.filter(s => !['running', 'waiting', 'cancelling'].includes(s.status)).slice(0, 24);

        runningPill.dataset.active = running.length > 0 ? 'true' : 'false';
        runningPill.dataset.completed = running.length === 0 && completed.length > 0 ? 'true' : 'false';
        runningPill.innerHTML = running.length > 0
          ? '<span class="pulse-dot"></span><span>' + running.length + ' 运行中</span>'
          : (completed.length > 0
              ? '<span>✓ ' + completed.length + ' 已完成</span>'
              : '<span>空闲</span>');

        runningHintEl.textContent = running.length > 0 ? running.length + ' 项' : '';
        recentCountEl.textContent = recent.length > 0 ? String(recent.length) : '';

        runningListEl.textContent = '';
        if (running.length === 0) {
          const empty = document.createElement('div');
          empty.className = 'empty-box';
          empty.textContent = '当前没有正在执行的会话';
          runningListEl.appendChild(empty);
        } else {
          for (const item of running) runningListEl.appendChild(buildRow(item, now));
        }

        recentListEl.textContent = '';
        if (recent.length === 0) {
          const empty = document.createElement('div');
          empty.className = 'empty-box';
          empty.textContent = '暂无最近会话记录';
          recentListEl.appendChild(empty);
        } else {
          for (const item of recent) recentListEl.appendChild(buildRow(item, now));
        }

        syncSettingsUi();
      }

      async function patchSettings(patch) {
        state.settings = { ...state.settings, ...patch };
        renderLists();
        try {
          const res = await apiFetch('/api/settings', {
            method: 'POST',
            body: JSON.stringify(patch)
          });
          if (res.ok) {
            const data = await res.json();
            if (data.settings) state.settings = data.settings;
            if (data.bridge) state.bridge = data.bridge;
            syncSettingsUi();
          }
        } catch {}
      }

      const telemetryRequestedIds = new Set();
      async function fetchTelemetryOnDemand(session) {
        if (!session?.id || session.telemetry?.source === 'db' || telemetryRequestedIds.has(session.id)) return;
        telemetryRequestedIds.add(session.id);
        if (telemetryRequestedIds.size > 60) {
          telemetryRequestedIds.delete(telemetryRequestedIds.values().next().value);
        }
        try {
          const res = await apiFetch('/api/telemetry?id=' + encodeURIComponent(session.id), { method: 'GET' });
          if (!res.ok) return;
          const data = await res.json();
          if (data?.telemetry) {
            const target = state.sessions.find(s => s.id === session.id);
            if (target) {
              target.telemetry = data.telemetry;
              if (hoveredSessionId === session.id) renderHoverCard();
            }
          }
        } catch {}
      }

      let pollTimer = null;
      let pollInFlight = false;
      function scheduleNextPoll() {
        if (pollTimer) {
          clearTimeout(pollTimer);
          pollTimer = null;
        }
        if (document.hidden) return;
        const hasActive = state.sessions.some(s => ['running', 'waiting', 'cancelling'].includes(s.status));
        const delay = hasActive ? 4000 : 8000;
        pollTimer = setTimeout(() => {
          pollTimer = null;
          void poll(false);
        }, delay);
      }

      async function poll(force = false) {
        if (pollInFlight) return;
        if (document.hidden && !force) return;
        pollInFlight = true;
        try {
          const url = force ? '/api/state?force=1' : '/api/state';
          const res = await apiFetch(url, { method: 'GET' });
          if (!res.ok) return;
          const data = await res.json();
          state = {
            sessions: Array.isArray(data.sessions) ? data.sessions : [],
            settings: data.settings ? { ...state.settings, ...data.settings } : state.settings,
            bridge: data.bridge || state.bridge,
            apiConnected: Boolean(data.apiConnected)
          };
          renderLists();
        } catch {} finally {
          pollInFlight = false;
          scheduleNextPoll();
        }
      }

      btnSettings.addEventListener('click', () => {
        const nextOpen = drawerEl.hidden;
        drawerEl.hidden = !nextOpen;
        btnSettings.setAttribute('aria-expanded', String(nextOpen));
      });

      btnRefresh.addEventListener('click', () => void poll(true));

      for (const btn of document.querySelectorAll('#style-segmented .seg-btn')) {
        btn.addEventListener('click', () => void patchSettings({ highlightStyle: btn.dataset.style }));
      }

      document.getElementById('sw-inline').addEventListener('click', () => {
        void patchSettings({ showInlineTimer: !state.settings.showInlineTimer });
      });
      document.getElementById('sw-hover').addEventListener('click', () => {
        void patchSettings({ showHoverDuration: !state.settings.showHoverDuration });
      });
      document.getElementById('sw-completed').addEventListener('click', () => {
        void patchSettings({ highlightCompleted: state.settings.highlightCompleted === false });
      });
      document.getElementById('sw-dock').addEventListener('click', () => {
        void patchSettings({ showActiveDock: state.settings.showActiveDock === false });
      });
      document.getElementById('sw-native').addEventListener('click', () => {
        void patchSettings({ enhanceNativeSidebar: !state.settings.enhanceNativeSidebar });
      });

      const initialThemeParam = new URLSearchParams(window.location.search).get('theme');
      if (initialThemeParam === 'light' || initialThemeParam === 'dark') {
        document.documentElement.dataset.theme = initialThemeParam;
      }

      window.addEventListener('scroll', hideHoverCard, true);
      window.addEventListener('blur', hideHoverCard);
      window.addEventListener('message', event => {
        if (event.data?.type === 'spotlight-set-theme') {
          document.documentElement.dataset.theme = event.data.theme;
        } else if (event.data?.type === 'spotlight-sync-now') {
          void poll();
        }
      });

      // 仅在面板可见且有活跃计时器或悬停浮卡时才每秒刷新 UI，后台不可见时零消耗
      setInterval(() => {
        if (document.hidden) return;
        const liveEls = document.querySelectorAll('.js-live-timer');
        if (liveEls.length === 0 && !hoveredSessionId) return;
        const now = Date.now();
        for (const el of liveEls) {
          const started = Number(el.dataset.startedAt || 0);
          if (started > 0) el.textContent = formatCompact(now - started);
        }
        if (hoveredSessionId) renderHoverCard();
      }, 1000);

      document.addEventListener('visibilitychange', () => {
        if (document.hidden) {
          if (pollTimer) {
            clearTimeout(pollTimer);
            pollTimer = null;
          }
          hideHoverCard();
        } else {
          void poll(false);
        }
      });

      void poll(false);
    })();
  </script>
</body>
</html>`;
}

export function startSidecarServer({
  port = Number(process.env.ANTIGRAVITY_SIDECAR_WEB_PORT || 0),
  token = process.env.ANTIGRAVITY_SIDECAR_UI_TOKEN || '',
  version = PKG_VERSION,
  tracker,
  settingsStore,
  bridge,
  env = process.env,
  standalone = false
} = {}) {
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    return Promise.resolve({ port: 0, close: async () => {} });
  }

  const preloadJs = findSidecarPreloadJs(env);
  const cleanToken = typeof token === 'string' ? token.trim() : '';

  const isAuthorized = (req, url) => {
    if (standalone || !cleanToken) return true;
    if (url.pathname === '/preload.js' || url.pathname === '/health') return true;
    const rawHeader = req.headers['x-sidecar-token'];
    const provided = String((Array.isArray(rawHeader) ? rawHeader[0] : rawHeader) || url.searchParams.get('token') || '');
    const a = Buffer.from(provided, 'utf8');
    const b = Buffer.from(cleanToken, 'utf8');
    return a.length === b.length && timingSafeEqual(a, b);
  };

  const server = createServer(async (req, res) => {
    const url = new URL(req.url || '/', `http://127.0.0.1:${port}`);

    if (req.method === 'GET' && url.pathname === '/health') {
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ok: true, version }));
      return;
    }

    if (req.method === 'GET' && url.pathname === '/preload.js') {
      res.writeHead(200, { 'Content-Type': 'application/javascript; charset=utf-8' });
      res.end(preloadJs);
      return;
    }

    if (req.method === 'GET' && url.pathname === '/') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(renderPanelHtml({ version, standalone }));
      return;
    }

    if (!isAuthorized(req, url)) {
      res.writeHead(401, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ error: 'unauthorized' }));
      return;
    }

    if (req.method === 'GET' && url.pathname === '/api/state') {
      try {
        const settings = settingsStore.get();
        const force = url.searchParams.get('force') === '1';
        const snap = await tracker.snapshot({ lang: settings.language, force });
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({
          version,
          settings,
          bridge: bridge ? bridge.getStatus() : { connected: false, reason: 'disabled' },
          ...snap
        }));
      } catch (err) {
        res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ error: err.message }));
      }
      return;
    }

    if (req.method === 'GET' && url.pathname === '/api/telemetry') {
      try {
        const id = String(url.searchParams.get('id') || '').trim();
        const telemetry = id ? tracker?.getSessionTelemetry?.(id) : null;
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: Boolean(telemetry), id, telemetry }));
      } catch (err) {
        res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ error: err.message }));
      }
      return;
    }

    if (req.method === 'POST' && url.pathname === '/api/settings') {
      try {
        const patch = await readJsonBody(req);
        const settings = settingsStore.update(patch);
        const bridgeStatus = bridge ? await bridge.syncOnce() : { connected: false, reason: 'disabled' };
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: true, settings, bridge: bridgeStatus }));
      } catch (err) {
        res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ error: err.message }));
      }
      return;
    }

    if (req.method === 'POST' && url.pathname === '/api/ack-completed') {
      try {
        const body = await readJsonBody(req);
        const acked = Boolean(tracker?.ackCompleted?.(body?.conversationId));
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: true, acked }));
      } catch (err) {
        res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ error: err.message }));
      }
      return;
    }

    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Not found');
  });

  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => {
      const addr = server.address();
      resolve({
        port: typeof addr === 'object' && addr ? addr.port : port,
        close: () => new Promise(done => {
          server.closeAllConnections?.();
          server.close(() => done());
        })
      });
    });
  });
}
