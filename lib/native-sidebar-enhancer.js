/**
 * Antigravity 原生左侧边栏增强脚本（浏览器侧运行，零外部依赖）
 * - 遵循社区扩展隔离约定：所有注入节点标记 data-agy-ext-root="agy-session-spotlight"
 * - 融合后端权威状态与原生 2x2 四圆点指示器检测，避免任何漏判或闪断
 * - 计时胶囊精准贴靠行尾右侧（原生四圆点左侧），绝不推偏标题缩进
 */
(() => {
  const GLOBAL_KEY = '__AGY_SESSION_SPOTLIGHT__';
  const EXT_ROOT_ATTR = 'data-agy-ext-root';
  const EXT_ID = 'agy-session-spotlight';
  const STYLE_ID = 'agy-session-spotlight-style';
  const IDLE_GRACE_MS = 3500;
  const COMPLETED_STORAGE_KEY = 'agy-session-spotlight:completed:v1';
  const DOCK_COLLAPSED_STORAGE_KEY = 'agy-session-spotlight:dock-collapsed:v1';
  const COMPLETED_TTL_MS = 30 * 60 * 1000;
  const FOCUSED_COMPLETED_HOLD_MS = 6000;
  const REFOCUS_COMPLETED_HOLD_MS = 2500;

  if (globalThis[GLOBAL_KEY]?.destroy) {
    try {
      globalThis[GLOBAL_KEY].destroy();
    } catch {}
  }

  function clampMs(ms) {
    const n = Number(ms);
    return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
  }

  function formatCompact(ms) {
    const totalSec = Math.floor(clampMs(ms) / 1000);
    const h = Math.floor(totalSec / 3600);
    const m = Math.floor((totalSec % 3600) / 60);
    const s = totalSec % 60;
    const pad = n => String(n).padStart(2, '0');
    return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`;
  }

  function formatHuman(ms, lang = 'zh-CN') {
    const totalSec = Math.floor(clampMs(ms) / 1000);
    const h = Math.floor(totalSec / 3600);
    const m = Math.floor((totalSec % 3600) / 60);
    const s = totalSec % 60;
    const isZh = lang !== 'en';
    if (h > 0) return isZh ? `${h} 小时 ${m} 分 ${s} 秒` : `${h}h ${m}m ${s}s`;
    if (m > 0) return isZh ? `${m} 分 ${s} 秒` : `${m}m ${s}s`;
    return isZh ? `${s} 秒` : `${s}s`;
  }

  function formatClock(timestampMs, nowMs = Date.now()) {
    const ts = Number(timestampMs);
    if (!Number.isFinite(ts) || ts <= 0) return '';
    const d = new Date(ts);
    const now = new Date(nowMs);
    const pad = n => String(n).padStart(2, '0');
    if (
      d.getFullYear() === now.getFullYear() &&
      d.getMonth() === now.getMonth() &&
      d.getDate() === now.getDate()
    ) {
      return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
    }
    return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }

  function formatCompactTokens(value) {
    const n = Number(value);
    if (!Number.isFinite(n) || n <= 0) return '0';
    if (n >= 1e9) return `${(n / 1e9).toFixed(2).replace(/\.00$/, '')}B`;
    if (n >= 1e6) return `${(n / 1e6).toFixed(2).replace(/\.00$/, '').replace(/(\.\d)0$/, '$1')}M`;
    if (n >= 1e3) return `${(n / 1e3).toFixed(1).replace(/\.0$/, '')}K`;
    return String(Math.round(n));
  }

  function formatUsd(cost, hasTokens = true) {
    if (cost === null || cost === undefined || cost === '') return '—';
    const n = Number(cost);
    if (!Number.isFinite(n) || n < 0) return '—';
    if (n === 0) return hasTokens ? '$0.00' : '—';
    if (n < 0.01) return `$${n.toFixed(4)}`;
    if (n < 10) return `$${n.toFixed(2)}`;
    return `$${n.toFixed(1)}`;
  }

  function formatTtft(ms) {
    const n = Number(ms);
    if (!Number.isFinite(n) || n <= 0) return '';
    if (n >= 1000) return `${(n / 1000).toFixed(1)}s`;
    return `${Math.round(n)}ms`;
  }

  function shortModelLabel(name) {
    const raw = String(name || '').trim();
    if (!raw) return '';
    return raw.replace(/\s*\((?:XHigh|Extra High|High|Medium|Low|Thinking)\)\s*$/i, '').trim();
  }

  const UUID_LIKE_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  const OPAQUE_HEX_ID_RE = /^[0-9a-f]{24,}$/i;

  function isOpaqueProjectId(value) {
    const text = String(value || '').trim();
    if (!text) return true;
    return UUID_LIKE_RE.test(text) || OPAQUE_HEX_ID_RE.test(text);
  }

  function formatReadableProjectLabel(session) {
    const candidate = String(session?.projectName || session?.projectId || '').trim();
    if (!candidate || isOpaqueProjectId(candidate)) return '';
    return candidate;
  }

  const NATIVE_AGE_TEXT_RE = /^(?:刚刚|now|\d+\s*[smhdwy]|\d+\s*mo)$/i;

  /**
   * 查找原生行尾的相对时间节点（如 刚刚 / 2m / 28m / 13h / 10d）。
   * 当 Antigravity 宿主明确显示相对时间且无四圆点/终端图标时，表示该会话已结束空闲。
   */
  function findNativeRelativeAgeEl(row) {
    if (!row || typeof row.querySelectorAll !== 'function') return null;
    const rowRect = row.getBoundingClientRect?.() || null;
    for (const el of row.querySelectorAll('span, time, div')) {
      if (el.closest?.(`[${EXT_ROOT_ATTR}], [data-agy-powertools-root], .agy-row-actions`)) continue;
      if (el.children && el.children.length > 0) continue;
      const text = String(el.textContent || '').trim();
      if (!text || !NATIVE_AGE_TEXT_RE.test(text)) continue;
      if (rowRect && rowRect.width > 0) {
        const rect = el.getBoundingClientRect?.();
        if (rect && rect.width > 0 && rect.left >= rowRect.left + rowRect.width * 0.5) {
          return el;
        }
        // 已因完成胶囊暂时隐藏的原生相对时间节点（getBoundingClientRect 宽高为 0），仍应视为存在原生空闲时间
        if (el.getAttribute?.('data-agy-sp-muted-age') === 'true') {
          return el;
        }
      } else {
        return el;
      }
    }
    return null;
  }

  function hasNativeRelativeAge(row) {
    return Boolean(findNativeRelativeAgeEl(row));
  }

  function extractConversationId(href) {
    if (typeof href !== 'string') return '';
    const m = href.match(/\/c\/([a-zA-Z0-9][a-zA-Z0-9_-]{0,127})(?:[/?#]|$)/);
    return m ? m[1] : '';
  }

  function isInteractiveEl(el, root) {
    for (let cur = el; cur && cur !== root; cur = cur.parentElement) {
      const tag = String(cur.tagName || '').toUpperCase();
      if (tag === 'BUTTON' || tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') return true;
      if (cur.getAttribute?.('role') === 'button') return true;
    }
    return false;
  }

  /**
   * 精准判断行尾 SVG 是否为 `>_` 后台任务终端图标，绝不把未读红/绿点、对勾、星标、置顶或铃铛误判为运行中。
   */
  function isTerminalStatusSvg(svg) {
    if (!svg || typeof svg.querySelectorAll !== 'function') return false;
    const rawCls = typeof svg.className === 'string'
      ? svg.className
      : String(svg.className?.baseVal || svg.getAttribute?.('class') || '');
    const parentCls = typeof svg.parentElement?.className === 'string' ? svg.parentElement.className : '';
    const meta = [
      rawCls,
      parentCls,
      svg.getAttribute?.('data-testid') || '',
      svg.getAttribute?.('aria-label') || '',
      svg.parentElement?.getAttribute?.('data-testid') || '',
      svg.parentElement?.getAttribute?.('aria-label') || ''
    ].join(' ');

    if (/(?:unread|check|done|complete|pin|star|archive|bell|bookmark|dot|badge|alert|warn|error)/i.test(meta)) {
      return false;
    }
    if (/(?:lucide-terminal|terminal|background[-_ ]?task|subagent[-_ ]?running)/i.test(meta)) {
      return true;
    }

    // 几何特征精确匹配 Lucide / 标准 `>_` 终端图标（polyline + line，或两条独立路径且无圆/矩形）
    if (svg.querySelectorAll('circle, ellipse, rect').length > 0) return false;
    const polylines = svg.querySelectorAll('polyline');
    const lines = svg.querySelectorAll('line');
    if (polylines.length === 1 && lines.length === 1) return true;
    const paths = svg.querySelectorAll('path');
    if (paths.length === 2 && polylines.length === 0 && lines.length === 0) {
      const dAll = `${paths[0].getAttribute?.('d') || ''} ${paths[1].getAttribute?.('d') || ''}`;
      if (/[ML]\s*4\b[\s\S]*17/i.test(dAll) || /[ML]\s*12\b[\s\S]*19/i.test(dAll)) {
        return true;
      }
    }
    return false;
  }

  /**
   * 精准识别 Antigravity 原生侧栏行尾的活跃状态指示器：
   * 1. 主模型运行中：2x2 四圆点加载器（SVG / HTML 四圆点网格）
   * 2. 后台任务运行中：精准匹配行尾 `>_` 终端图标（排除未读圆点/完成勾号等其他 SVG）
   */
  function findNativeActivityIndicator(row) {
    if (!row || typeof row.querySelectorAll !== 'function') return null;

    const marked = row.querySelector('[data-agy-sb-native-spinner="true"]');
    if (marked && !marked.closest(`[${EXT_ROOT_ATTR}]`)) {
      return { el: marked, kind: 'spinner' };
    }

    const rowRect = row.getBoundingClientRect?.() || null;
    const candidates = [...row.querySelectorAll('*')];
    let trailingStatusSvg = null;

    for (let i = candidates.length - 1; i >= 0; i--) {
      const el = candidates[i];
      if (!el || el === row) continue;
      if (el.closest?.(`[${EXT_ROOT_ATTR}], [data-agy-powertools-root], .agy-row-actions`)) continue;
      const nearestRow = el.closest?.('.agy-sidebar-row, [data-testid="subagent-node"]');
      if (nearestRow && nearestRow !== row) continue;
      if (isInteractiveEl(el, row)) continue;

      const tag = String(el.tagName || '').toUpperCase();
      if (['A', 'PATH', 'CIRCLE', 'RECT', 'ELLIPSE', 'POLYLINE', 'LINE', 'POLYGON', 'G', 'DEFS'].includes(tag)) continue;
      if (el.querySelector?.('button, [role="button"], a[href]')) continue;
      if (String(el.textContent || '').trim()) continue;

      // Case 1: SVG 四圆点加载器 或 明确匹配的 `>_` 终端运行图标
      if (tag === 'SVG') {
        const rect = el.getBoundingClientRect?.();
        const smallEnough = !rect || (rect.width > 0 && rect.width <= 32 && rect.height > 0 && rect.height <= 32);
        if (!smallEnough) continue;

        const dots = el.querySelectorAll?.('circle, rect, ellipse') || [];
        if (dots.length >= 4) {
          return { el, kind: 'spinner' };
        }

        if (
          !trailingStatusSvg &&
          isTerminalStatusSvg(el) &&
          (!rowRect || rowRect.width <= 0 || !rect || rect.left >= rowRect.left + rowRect.width * 0.55)
        ) {
          trailingStatusSvg = el;
        }
        continue;
      }

      // Case 2: 2x2 HTML 四圆点容器（4 个无文本子圆点）
      const kids = el.children ? [...el.children] : [];
      if (
        kids.length === 4 &&
        kids.every(k => !String(k.textContent || '').trim() && !isInteractiveEl(k, row))
      ) {
        const rect = el.getBoundingClientRect?.();
        if (!rect || (rect.width > 0 && rect.width <= 32 && rect.height > 0 && rect.height <= 32)) {
          return { el, kind: 'spinner' };
        }
      }

      // Case 3: 明确类名 / aria 标记的 spinner 或终端运行图标
      const cls = typeof el.className === 'string'
        ? el.className
        : String(el.className?.baseVal || el.getAttribute?.('class') || '');
      const marker = `${el.getAttribute?.('data-testid') || ''} ${el.getAttribute?.('aria-label') || ''} ${cls}`;
      if (/(?:dot[-_ ]?spinner|loading[-_ ]?dots|running[-_ ]?indicator|status[-_ ]?spinner|four[-_ ]?dots|animate-spin|sb-native-dots)/i.test(marker)) {
        const rect = el.getBoundingClientRect?.();
        if (!rect || (rect.width <= 32 && rect.height <= 32)) {
          return { el, kind: 'spinner' };
        }
      }
    }

    if (trailingStatusSvg) {
      return { el: trailingStatusSvg, kind: 'background' };
    }
    return null;
  }

  function buildStyles() {
    return `
      @keyframes agy-sp-pulse {
        0%, 100% { opacity: 1; transform: scale(1); }
        50% { opacity: 0.42; transform: scale(0.84); }
      }
      @keyframes agy-sp-bar-breathe {
        0%, 100% { opacity: 0.96; }
        50% { opacity: 0.44; }
      }
      @keyframes agy-sp-aurora-sweep {
        0% { transform: translate3d(-100%, 0, 0); opacity: 0; }
        15% { opacity: 0.95; }
        85% { opacity: 0.95; }
        100% { transform: translate3d(220%, 0, 0); opacity: 0; }
      }

      [data-agy-sp-running="true"] {
        --agy-sp-row-bg: color-mix(in srgb, var(--primary, #2563eb) 8.5%, var(--agy-sp-opaque-base, #f7f7f8));
        --agy-sp-row-bg-hover: color-mix(in srgb, var(--primary, #2563eb) 13%, var(--agy-sp-opaque-base, #f7f7f8));
        position: relative !important;
        border-radius: 8px !important;
        transition: background-color 160ms ease, box-shadow 160ms ease;
      }

      /* 风格 1：原生呼吸指示条（默认，保持与普通会话完全一致的左缩进对齐） */
      html[data-agy-sp-style="accent-bar"] [data-agy-sp-running="true"] {
        background: var(--agy-sp-row-bg) !important;
        outline: 1px solid color-mix(in srgb, var(--primary, #2563eb) 24%, transparent);
        outline-offset: -1px;
      }
      html[data-agy-sp-style="accent-bar"] [data-agy-sp-running="true"]:hover,
      html[data-agy-sp-style="accent-bar"] [data-agy-sp-running="true"]:focus-within {
        background: var(--agy-sp-row-bg-hover) !important;
        outline: 1px solid color-mix(in srgb, var(--primary, #2563eb) 32%, transparent);
        outline-offset: -1px;
      }
      html[data-agy-sp-style="accent-bar"] [data-agy-sp-running="true"]::before {
        content: "";
        position: absolute;
        left: 2px;
        top: 6px;
        bottom: 6px;
        width: 2.5px;
        border-radius: 999px;
        background: var(--primary, #2563eb);
        box-shadow: 0 0 7px color-mix(in srgb, var(--primary, #2563eb) 52%, transparent);
        animation: agy-sp-bar-breathe 2.2s ease-in-out infinite;
        pointer-events: none;
        z-index: 4;
      }

      /* 风格 2：柔光微扫边 */
      html[data-agy-sp-style="aurora"] [data-agy-sp-running="true"] {
        --agy-sp-row-bg: color-mix(in srgb, var(--primary, #2563eb) 8%, var(--agy-sp-opaque-base, #f7f7f8));
        --agy-sp-row-bg-hover: color-mix(in srgb, var(--primary, #2563eb) 12.5%, var(--agy-sp-opaque-base, #f7f7f8));
        background: linear-gradient(
          90deg,
          color-mix(in srgb, var(--primary, #2563eb) 11%, var(--agy-sp-opaque-base, #f7f7f8)) 0%,
          var(--agy-sp-row-bg) 100%
        ) !important;
        outline: 1px solid color-mix(in srgb, var(--primary, #2563eb) 28%, transparent);
        outline-offset: -1px;
        overflow: hidden;
      }
      html[data-agy-sp-style="aurora"] [data-agy-sp-running="true"]:hover,
      html[data-agy-sp-style="aurora"] [data-agy-sp-running="true"]:focus-within {
        background: var(--agy-sp-row-bg-hover) !important;
      }
      html[data-agy-sp-style="aurora"] [data-agy-sp-running="true"]::after {
        content: "";
        position: absolute;
        left: 0;
        bottom: 0;
        width: 48%;
        height: 2px;
        border-radius: 999px;
        background: linear-gradient(90deg, transparent 0%, var(--primary, #2563eb) 50%, transparent 100%);
        animation: agy-sp-aurora-sweep 2.6s linear infinite;
        pointer-events: none;
        z-index: 4;
      }

      /* 风格 3：极简轻描边 */
      html[data-agy-sp-style="minimal-pill"] [data-agy-sp-running="true"] {
        --agy-sp-row-bg: color-mix(in srgb, var(--foreground, #1f2328) 4.5%, var(--agy-sp-opaque-base, #f7f7f8));
        --agy-sp-row-bg-hover: color-mix(in srgb, var(--foreground, #1f2328) 7.5%, var(--agy-sp-opaque-base, #f7f7f8));
        background: var(--agy-sp-row-bg) !important;
        outline: 1px solid color-mix(in srgb, var(--border, rgba(0, 0, 0, 0.14)) 100%, transparent);
        outline-offset: -1px;
      }
      html[data-agy-sp-style="minimal-pill"] [data-agy-sp-running="true"]:hover,
      html[data-agy-sp-style="minimal-pill"] [data-agy-sp-running="true"]:focus-within {
        background: var(--agy-sp-row-bg-hover) !important;
      }

      /* 零侵入变量重映射：完全保留原生 .agy-row-actions 的定位、排版与渐变遮罩结构，只将悬停态背景变量同步为 100% 不透明高亮底色 */
      [data-agy-sp-running="true"]:hover,
      [data-agy-sp-running="true"]:focus-within {
        --sidebar: var(--agy-sp-row-bg-hover);
        --sidebar-background: var(--agy-sp-row-bg-hover);
        --sidebar-muted: var(--agy-sp-row-bg-hover);
        --sidebar-accent: var(--agy-sp-row-bg-hover);
        --color-sidebar: var(--agy-sp-row-bg-hover);
        --color-sidebar-muted: var(--agy-sp-row-bg-hover);
        --color-sidebar-accent: var(--agy-sp-row-bg-hover);
        --accent: var(--agy-sp-row-bg-hover);
        --secondary: var(--agy-sp-row-bg-hover);
        --muted: var(--agy-sp-row-bg-hover);
        --color-accent: var(--agy-sp-row-bg-hover);
        --color-secondary: var(--agy-sp-row-bg-hover);
        --color-muted: var(--agy-sp-row-bg-hover);
        --card: var(--agy-sp-row-bg-hover);
        --background: var(--agy-sp-row-bg-hover);
      }
      [data-agy-sp-running="true"] .agy-row-actions button:hover,
      [data-agy-sp-running="true"] .agy-row-actions [role="button"]:hover {
        background: color-mix(in srgb, var(--primary, #2563eb) 16%, transparent) !important;
        color: var(--foreground, #1f2328) !important;
      }
      html[data-agy-sp-style="minimal-pill"] [data-agy-sp-running="true"] .agy-row-actions button:hover,
      html[data-agy-sp-style="minimal-pill"] [data-agy-sp-running="true"] .agy-row-actions [role="button"]:hover {
        background: color-mix(in srgb, var(--foreground, #1f2328) 10%, transparent) !important;
      }

      /* 待询问 / 待确认（waiting）状态：切换为柔和琥珀橙色，左竖条暂停脉冲并冻结计时 */
      [data-agy-sp-running="true"][data-agy-sp-status="waiting"] {
        --agy-sp-row-bg: color-mix(in srgb, #f59e0b 10.5%, var(--agy-sp-opaque-base, #f7f7f8)) !important;
        --agy-sp-row-bg-hover: color-mix(in srgb, #f59e0b 15.5%, var(--agy-sp-opaque-base, #f7f7f8)) !important;
        background: var(--agy-sp-row-bg) !important;
        outline: 1px solid color-mix(in srgb, #f59e0b 32%, transparent) !important;
        outline-offset: -1px;
      }
      [data-agy-sp-running="true"][data-agy-sp-status="waiting"]:hover,
      [data-agy-sp-running="true"][data-agy-sp-status="waiting"]:focus-within {
        background: var(--agy-sp-row-bg-hover) !important;
        outline: 1px solid color-mix(in srgb, #f59e0b 42%, transparent) !important;
        outline-offset: -1px;
      }
      [data-agy-sp-running="true"][data-agy-sp-status="waiting"]::before {
        background: #f59e0b !important;
        box-shadow: 0 0 7px rgba(245, 158, 11, 0.48) !important;
        animation: none !important;
        opacity: 0.95 !important;
      }
      [data-agy-sp-running="true"][data-agy-sp-status="waiting"]::after {
        background: linear-gradient(90deg, transparent 0%, #f59e0b 50%, transparent 100%) !important;
        animation: none !important;
        opacity: 0.72 !important;
      }
      [data-agy-sp-running="true"][data-agy-sp-status="waiting"] .agy-row-actions button:hover,
      [data-agy-sp-running="true"][data-agy-sp-status="waiting"] .agy-row-actions [role="button"]:hover {
        background: rgba(245, 158, 11, 0.20) !important;
      }

      /* 任务完成（completed）状态：切换为柔和翡翠绿，静止竖条表达已尘埃落定，悬停操作栏自动同色融合 */
      [data-agy-sp-running="true"][data-agy-sp-status="completed"] {
        --agy-sp-row-bg: color-mix(in srgb, #10b981 10%, var(--agy-sp-opaque-base, #f7f7f8)) !important;
        --agy-sp-row-bg-hover: color-mix(in srgb, #10b981 15%, var(--agy-sp-opaque-base, #f7f7f8)) !important;
        background: var(--agy-sp-row-bg) !important;
        outline: 1px solid color-mix(in srgb, #10b981 30%, transparent) !important;
        outline-offset: -1px;
      }
      [data-agy-sp-running="true"][data-agy-sp-status="completed"]:hover,
      [data-agy-sp-running="true"][data-agy-sp-status="completed"]:focus-within {
        background: var(--agy-sp-row-bg-hover) !important;
        outline: 1px solid color-mix(in srgb, #10b981 42%, transparent) !important;
        outline-offset: -1px;
      }
      [data-agy-sp-running="true"][data-agy-sp-status="completed"]::before {
        background: #10b981 !important;
        box-shadow: 0 0 7px rgba(16, 185, 129, 0.44) !important;
        animation: none !important;
        opacity: 0.96 !important;
      }
      [data-agy-sp-running="true"][data-agy-sp-status="completed"]::after {
        background: linear-gradient(90deg, transparent 0%, #10b981 50%, transparent 100%) !important;
        animation: none !important;
        opacity: 0.72 !important;
      }
      [data-agy-sp-running="true"][data-agy-sp-status="completed"] .agy-row-actions button:hover,
      [data-agy-sp-running="true"][data-agy-sp-status="completed"] .agy-row-actions [role="button"]:hover {
        background: rgba(16, 185, 129, 0.18) !important;
      }

      [data-agy-sp-running="true"][data-agy-sp-status="cancelling"]::before {
        background: #f59e0b !important;
        box-shadow: 0 0 6px rgba(245, 158, 11, 0.45) !important;
      }

      [data-agy-sp-running="true"] a[href^="/c/"] {
        font-weight: 560;
      }

      /* 侧栏行尾右侧紧凑实时计时胶囊（纯等宽数字，无左侧多余圆点） */
      .agy-sp-inline-timer {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        margin-left: 6px;
        margin-right: 4px;
        padding: 1px 7px;
        border-radius: 999px;
        border: 1px solid color-mix(in srgb, var(--primary, #2563eb) 28%, transparent);
        background: color-mix(in srgb, var(--primary, #2563eb) 10%, var(--agy-sp-opaque-base, #ffffff));
        color: var(--primary, #2563eb);
        font-size: 10.5px;
        font-weight: 560;
        line-height: 1.3;
        letter-spacing: 0.01em;
        font-variant-numeric: tabular-nums;
        white-space: nowrap;
        flex: none;
        position: relative;
        z-index: 3;
        pointer-events: none;
        user-select: none;
      }
      .agy-sp-inline-timer[data-placement="tail"] {
        margin-left: auto;
        margin-right: 2px;
      }
      .agy-sp-inline-timer[data-status="waiting"],
      .agy-sp-inline-timer[data-status="cancelling"] {
        border-color: rgba(245, 158, 11, 0.42);
        background: color-mix(in srgb, #f59e0b 14%, var(--agy-sp-opaque-base, #ffffff));
        color: #d97706;
      }
      .dark .agy-sp-inline-timer[data-status="waiting"],
      html.dark .agy-sp-inline-timer[data-status="waiting"] {
        color: #fbbf24;
      }
      .agy-sp-inline-timer[data-status="completed"] {
        border-color: rgba(16, 185, 129, 0.40);
        background: color-mix(in srgb, #10b981 13%, var(--agy-sp-opaque-base, #ffffff));
        color: #059669;
      }
      .dark .agy-sp-inline-timer[data-status="completed"],
      html.dark .agy-sp-inline-timer[data-status="completed"] {
        color: #34d399;
      }
      /* 展示耗时/完成胶囊且原生行尾显示相对时间（如 刚刚 / 1m）时静默让位，杜绝双时间重叠 */
      [data-agy-sp-muted-age="true"] {
        display: none !important;
      }

      /* Hover 到运行中会话行时，胶囊直接让位隐藏，避免与原生归档/置顶/更多按钮拥挤重叠 */
      .agy-sidebar-row:hover .agy-sp-inline-timer,
      .agy-sidebar-row:focus-within .agy-sp-inline-timer,
      [data-agy-sp-running="true"]:hover .agy-sp-inline-timer,
      [data-agy-sp-running="true"]:focus-within .agy-sp-inline-timer {
        display: none !important;
      }

      /* 悬停遥测浮卡（精致极简 Antigravity 原生 Popover 风格） */
      .agy-sp-hover-card {
        position: fixed;
        top: 0;
        left: 0;
        z-index: 10020;
        width: 274px;
        max-width: min(292px, calc(100vw - 24px));
        padding: 11px 12px 10px;
        border-radius: 12px;
        border: 1px solid color-mix(in srgb, var(--border, rgba(15, 23, 42, 0.1)) 95%, transparent);
        background: color-mix(in srgb, var(--popover, var(--card, #ffffff)) 96%, transparent);
        backdrop-filter: blur(12px);
        -webkit-backdrop-filter: blur(12px);
        color: var(--popover-foreground, var(--foreground, #1f2328));
        box-shadow: 0 8px 24px rgba(15, 23, 42, 0.10), 0 1px 3px rgba(15, 23, 42, 0.06);
        font-family: var(--font-sans, -apple-system, BlinkMacSystemFont, "SF Pro Text", "Segoe UI", Roboto, sans-serif);
        pointer-events: none;
        overflow: hidden;
        visibility: hidden;
        opacity: 0;
        transform: translate3d(-3px, 0, 0);
        transition: opacity 130ms ease, transform 130ms ease;
        box-sizing: border-box;
      }
      .dark .agy-sp-hover-card,
      html.dark .agy-sp-hover-card {
        box-shadow: 0 14px 34px rgba(0, 0, 0, 0.46), 0 2px 6px rgba(0, 0, 0, 0.28);
      }
      .agy-sp-hover-card[data-open="true"] {
        visibility: visible;
        opacity: 1;
        transform: translate3d(0, 0, 0);
      }
      .agy-sp-hover-card[data-compact="true"] {
        padding: 9px 11px;
      }
      .agy-sp-hc-eyebrow {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
        min-width: 0;
        overflow: hidden;
        margin-bottom: 4px;
      }
      .agy-sp-hc-title {
        font-size: 12.5px;
        font-weight: 600;
        line-height: 1.38;
        color: var(--foreground, #1f2328);
        display: -webkit-box;
        -webkit-line-clamp: 2;
        -webkit-box-orient: vertical;
        overflow: hidden;
        word-break: break-word;
      }
      .agy-sp-hc-badge {
        display: inline-flex;
        align-items: center;
        gap: 4px;
        flex: 0 1 auto;
        min-width: 0;
        max-width: 100%;
        overflow: hidden;
        font-size: 10.5px;
        font-weight: 560;
        line-height: 1.2;
        color: var(--muted-foreground, #6b7280);
      }
      .agy-sp-hc-badge::before {
        content: "";
        width: 5.5px;
        height: 5.5px;
        border-radius: 999px;
        flex: none;
        background: currentColor;
        opacity: 0.7;
      }
      .agy-sp-hc-badge-text {
        min-width: 0;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      }
      .agy-sp-hc-badge[data-status="running"] {
        color: var(--primary, #2563eb);
      }
      .agy-sp-hc-badge[data-status="running"]::before {
        opacity: 1;
      }
      .agy-sp-hc-badge[data-status="waiting"],
      .agy-sp-hc-badge[data-status="cancelling"] {
        color: #d97706;
      }
      .dark .agy-sp-hc-badge[data-status="waiting"],
      html.dark .agy-sp-hc-badge[data-status="waiting"] {
        color: #fbbf24;
      }
      .agy-sp-hc-badge[data-status="completed"] {
        color: #059669;
      }
      .agy-sp-hc-badge[data-status="completed"]::before {
        opacity: 1;
      }
      .dark .agy-sp-hc-badge[data-status="completed"],
      html.dark .agy-sp-hc-badge[data-status="completed"] {
        color: #34d399;
      }
      .agy-sp-hc-model {
        flex: 0 1 auto;
        min-width: 0;
        max-width: 48%;
        font-size: 10.5px;
        color: var(--muted-foreground, #7a818c);
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
        text-align: right;
      }
      /* 一体化细发丝分割线 2x2 指标盘（告别零碎的多重灰框） */
      .agy-sp-hc-grid {
        margin-top: 9px;
        display: grid;
        grid-template-columns: repeat(2, minmax(0, 1fr));
        gap: 1px;
        border-radius: 9px;
        overflow: hidden;
        border: 1px solid color-mix(in srgb, var(--border, rgba(15, 23, 42, 0.08)) 88%, transparent);
        background: color-mix(in srgb, var(--border, rgba(15, 23, 42, 0.08)) 82%, transparent);
      }
      .agy-sp-hover-card[data-compact="true"] .agy-sp-hc-grid {
        margin-top: 0;
      }
      .agy-sp-hc-cell {
        padding: 7px 9px;
        background: color-mix(in srgb, var(--secondary, #f7f7f8) 46%, var(--popover, var(--card, #ffffff)));
        min-width: 0;
      }
      .agy-sp-hc-cell-label {
        font-size: 10px;
        line-height: 1.2;
        color: var(--muted-foreground, #7a818c);
      }
      .agy-sp-hc-cell-value {
        margin-top: 2px;
        font-size: 13px;
        font-weight: 620;
        line-height: 1.25;
        letter-spacing: -0.01em;
        color: var(--foreground, #1f2328);
        font-variant-numeric: tabular-nums;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
      }
      .agy-sp-hc-cell-value[data-tone="good"] {
        color: #059669;
      }
      .dark .agy-sp-hc-cell-value[data-tone="good"],
      html.dark .agy-sp-hc-cell-value[data-tone="good"] {
        color: #34d399;
      }
      .agy-sp-hc-cell-sub {
        margin-top: 2px;
        font-size: 10px;
        line-height: 1.2;
        color: color-mix(in srgb, var(--muted-foreground, #7a818c) 82%, transparent);
        font-variant-numeric: tabular-nums;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
      }
      .agy-sp-hc-foot {
        margin-top: 8px;
        padding-top: 7px;
        border-top: 1px solid color-mix(in srgb, var(--border, rgba(15, 23, 42, 0.08)) 70%, transparent);
        display: flex;
        flex-direction: column;
        gap: 3px;
        font-size: 11px;
        line-height: 1.3;
        color: var(--muted-foreground, #7a818c);
        font-variant-numeric: tabular-nums;
      }
      .agy-sp-hc-meta-row {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
        min-width: 0;
      }
      .agy-sp-hc-meta-row > span {
        min-width: 0;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
      }
      .agy-sp-hc-duration-inline {
        flex: 0 0 auto;
        max-width: 56%;
        color: var(--foreground, #1f2328);
        font-weight: 530;
      }
      .agy-sp-hc-duration-inline[data-active="true"] {
        color: var(--primary, #2563eb);
      }
      .agy-sp-hc-duration-inline[data-status="waiting"] {
        color: #d97706;
      }
      .dark .agy-sp-hc-duration-inline[data-status="waiting"],
      html.dark .agy-sp-hc-duration-inline[data-status="waiting"] {
        color: #fbbf24;
      }
      .agy-sp-hc-duration-inline[data-status="completed"] {
        color: #059669;
      }
      .dark .agy-sp-hc-duration-inline[data-status="completed"],
      html.dark .agy-sp-hc-duration-inline[data-status="completed"] {
        color: #34d399;
      }
      .agy-sp-hc-stage {
        font-size: 10.5px;
        color: var(--muted-foreground, #7a818c);
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      }
      .agy-sp-hc-pending {
        margin-top: 9px;
        padding: 8px 10px;
        border-radius: 9px;
        border: 1px dashed color-mix(in srgb, var(--border, rgba(15, 23, 42, 0.12)) 95%, transparent);
        background: color-mix(in srgb, var(--secondary, #f7f7f8) 45%, transparent);
        font-size: 11px;
        color: var(--muted-foreground, #7a818c);
      }
      [data-agy-sp-suppressed-tip="true"] {
        opacity: 0 !important;
        visibility: hidden !important;
        pointer-events: none !important;
      }

      /* 侧栏顶部可折叠「活跃聚焦区」：1:1 复刻原生导航项行高/对齐/极细 SVG 图标，无外框无割裂横线 */
      .agy-sp-dock {
        display: flex;
        flex-direction: column;
        gap: 2px;
        width: 100%;
        min-width: 0;
        margin: 2px 0 6px;
        padding: 0;
        box-sizing: border-box;
        font-family: var(--font-sans, -apple-system, BlinkMacSystemFont, "SF Pro Text", "Segoe UI", Roboto, sans-serif);
      }
      .agy-sp-dock-head {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
        width: 100%;
        height: 32px;
        padding: 0 8px;
        border: 0;
        border-radius: 8px;
        background: transparent;
        color: var(--foreground, #1f2328);
        font: 500 13px/1.25 inherit;
        text-align: left;
        cursor: pointer;
        box-sizing: border-box;
        transition: background-color 140ms ease, color 140ms ease;
      }
      .agy-sp-dock-head:hover {
        background: var(--sidebar-muted, color-mix(in srgb, var(--foreground, #1f2328) 6%, transparent));
      }
      .agy-sp-dock-head:active {
        transform: scale(0.992);
      }
      .agy-sp-dock-head-left {
        display: inline-flex;
        align-items: center;
        gap: 8px;
        min-width: 0;
        flex: 1;
      }
      .agy-sp-dock-icon {
        width: 15px;
        height: 15px;
        flex: none;
        color: var(--muted-foreground, #6b7280);
        display: inline-flex;
        align-items: center;
        justify-content: center;
        transition: color 140ms ease;
      }
      .agy-sp-dock-head:hover .agy-sp-dock-icon {
        color: var(--foreground, #1f2328);
      }
      .agy-sp-dock-label {
        font-size: 13px;
        font-weight: 500;
        color: var(--foreground, #1f2328);
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
      }
      .agy-sp-dock-head-right {
        display: inline-flex;
        align-items: center;
        gap: 5px;
        flex: none;
      }
      .agy-sp-dock-chevron {
        width: 13px;
        height: 13px;
        flex: none;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        color: var(--muted-foreground, #8a919c);
        transform: rotate(0deg);
        transition: transform 210ms cubic-bezier(0.22, 1, 0.36, 1), color 140ms ease;
      }
      .agy-sp-dock-head:hover .agy-sp-dock-chevron {
        color: var(--foreground, #1f2328);
      }
      .agy-sp-dock[data-collapsed="true"] .agy-sp-dock-chevron {
        transform: rotate(-90deg);
      }
      .agy-sp-dock-counts {
        display: inline-flex;
        align-items: center;
        gap: 4px;
        flex: none;
        font-size: 11px;
        font-variant-numeric: tabular-nums;
      }
      .agy-sp-dock-count {
        display: inline-flex;
        align-items: center;
        gap: 4px;
        padding: 1px 6px;
        border-radius: 999px;
        font-size: 10.5px;
        font-weight: 560;
        line-height: 1.35;
      }
      .agy-sp-dock-count::before {
        content: "";
        width: 5px;
        height: 5px;
        border-radius: 999px;
        background: currentColor;
        flex: none;
      }
      .agy-sp-dock-count[data-kind="waiting"] {
        color: #d97706;
        background: rgba(245, 158, 11, 0.12);
      }
      .agy-sp-dock-count[data-kind="running"] {
        color: var(--primary, #2563eb);
        background: color-mix(in srgb, var(--primary, #2563eb) 11%, transparent);
      }
      .agy-sp-dock-count[data-kind="completed"] {
        color: #059669;
        background: rgba(16, 185, 129, 0.12);
      }
      .dark .agy-sp-dock-count[data-kind="waiting"],
      html.dark .agy-sp-dock-count[data-kind="waiting"] {
        color: #fbbf24;
        background: rgba(245, 158, 11, 0.16);
      }
      .dark .agy-sp-dock-count[data-kind="completed"],
      html.dark .agy-sp-dock-count[data-kind="completed"] {
        color: #34d399;
        background: rgba(16, 185, 129, 0.16);
      }

      /* 丝滑 Grid 0fr <-> 1fr 高度过渡，彻底消除 display:none 生硬闪跳 */
      .agy-sp-dock-collapse {
        display: grid;
        grid-template-rows: 1fr;
        opacity: 1;
        transition:
          grid-template-rows 220ms cubic-bezier(0.22, 1, 0.36, 1),
          opacity 180ms ease;
      }
      .agy-sp-dock[data-collapsed="true"] .agy-sp-dock-collapse {
        grid-template-rows: 0fr;
        opacity: 0;
        pointer-events: none;
      }
      .agy-sp-dock-collapse-inner {
        min-height: 0;
        overflow: hidden;
      }

      .agy-sp-dock-list {
        display: flex;
        flex-direction: column;
        gap: 1px;
        margin: 1px 0 3px 15px;
        padding: 2px 4px 2px 10px;
        border-left: 1px solid color-mix(in srgb, var(--border, rgba(15, 23, 42, 0.12)) 78%, transparent);
        max-height: 176px;
        overflow-y: auto;
        overflow-x: hidden;
        scrollbar-width: thin;
        scrollbar-color: transparent transparent;
        transform: translate3d(0, 0, 0);
        transition: transform 210ms cubic-bezier(0.22, 1, 0.36, 1);
      }
      .agy-sp-dock-list:hover {
        scrollbar-color: color-mix(in srgb, var(--muted-foreground, #7a818c) 34%, transparent) transparent;
      }
      .agy-sp-dock-list::-webkit-scrollbar,
      .agy-sp-dock-popover-list::-webkit-scrollbar {
        width: 4px;
        height: 4px;
      }
      .agy-sp-dock-list::-webkit-scrollbar-track,
      .agy-sp-dock-popover-list::-webkit-scrollbar-track {
        background: transparent;
      }
      .agy-sp-dock-list::-webkit-scrollbar-thumb,
      .agy-sp-dock-popover-list::-webkit-scrollbar-thumb {
        border-radius: 999px;
        background: transparent;
      }
      .agy-sp-dock-list:hover::-webkit-scrollbar-thumb,
      .agy-sp-dock-popover-list:hover::-webkit-scrollbar-thumb {
        background: color-mix(in srgb, var(--muted-foreground, #7a818c) 30%, transparent);
      }
      .agy-sp-dock-list::-webkit-scrollbar-thumb:hover,
      .agy-sp-dock-popover-list::-webkit-scrollbar-thumb:hover {
        background: color-mix(in srgb, var(--muted-foreground, #7a818c) 52%, transparent);
      }
      .agy-sp-dock[data-collapsed="true"] .agy-sp-dock-list {
        transform: translate3d(0, -4px, 0);
      }

      /* 极简原生素行：无彩色底块、无边框、无胶囊壳，仅以 6px 状态点与纯净等宽时间融入 Antigravity 侧栏 */
      .agy-sp-dock-item {
        position: relative;
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 7px;
        width: 100%;
        min-height: 29px;
        padding: 0 8px;
        border: 0;
        border-radius: 7px;
        text-decoration: none;
        color: var(--foreground, #1f2328);
        font: 450 12.5px/1.35 inherit;
        cursor: pointer;
        box-sizing: border-box;
        background: transparent;
        transition: background-color 120ms ease, color 120ms ease, transform 100ms ease;
      }
      .agy-sp-dock-item:hover {
        background: var(--sidebar-muted, color-mix(in srgb, var(--foreground, #1f2328) 6%, transparent));
      }
      .agy-sp-dock-item:active {
        transform: scale(0.992);
      }
      .agy-sp-dock-item[data-current="true"] {
        background: var(--sidebar-muted, color-mix(in srgb, var(--foreground, #1f2328) 7%, transparent));
        font-weight: 560;
      }
      .agy-sp-dock-dot {
        width: 6px;
        height: 6px;
        border-radius: 999px;
        flex: none;
        background: var(--primary, #2563eb);
        animation: agy-sp-pulse 1.8s ease-in-out infinite;
      }
      .agy-sp-dock-item[data-status="waiting"] .agy-sp-dock-dot {
        background: #f59e0b;
        box-shadow: 0 0 0 2.5px rgba(245, 158, 11, 0.16);
        animation: none;
      }
      .agy-sp-dock-item[data-status="cancelling"] .agy-sp-dock-dot {
        background: #f59e0b;
      }
      .agy-sp-dock-item[data-status="completed"] .agy-sp-dock-dot {
        background: #10b981;
        animation: none;
      }
      .dark .agy-sp-dock-item[data-status="waiting"] .agy-sp-dock-dot,
      html.dark .agy-sp-dock-item[data-status="waiting"] .agy-sp-dock-dot {
        background: #fbbf24;
        box-shadow: 0 0 0 2.5px rgba(251, 191, 36, 0.18);
      }
      .dark .agy-sp-dock-item[data-status="completed"] .agy-sp-dock-dot,
      html.dark .agy-sp-dock-item[data-status="completed"] .agy-sp-dock-dot {
        background: #34d399;
      }
      .agy-sp-dock-item-title {
        flex: 1;
        min-width: 0;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
      }
      .agy-sp-dock-item-time {
        flex: none;
        color: var(--muted-foreground, #7a818c);
        font-size: 11.5px;
        font-weight: 480;
        line-height: 1.25;
        font-variant-numeric: tabular-nums;
        white-space: nowrap;
        transition: color 120ms ease;
      }
      .agy-sp-dock-item:hover .agy-sp-dock-item-time,
      .agy-sp-dock-item[data-current="true"] .agy-sp-dock-item-time {
        color: color-mix(in srgb, var(--foreground, #1f2328) 76%, transparent);
      }
      .agy-sp-dock-item[data-status="waiting"] .agy-sp-dock-item-time,
      .agy-sp-dock-item[data-status="cancelling"] .agy-sp-dock-item-time {
        color: #d97706;
        font-weight: 520;
      }
      .dark .agy-sp-dock-item[data-status="waiting"] .agy-sp-dock-item-time,
      html.dark .agy-sp-dock-item[data-status="waiting"] .agy-sp-dock-item-time {
        color: #fbbf24;
      }
      .agy-sp-dock-item[data-status="completed"] .agy-sp-dock-item-time {
        color: #059669;
        font-weight: 520;
      }
      .dark .agy-sp-dock-item[data-status="completed"] .agy-sp-dock-item-time,
      html.dark .agy-sp-dock-item[data-status="completed"] .agy-sp-dock-item-time {
        color: #34d399;
      }

      /* 折叠态悬停快速切换浮层（与 2x2 遥测卡片同源毛玻璃原生 Popover 风格） */
      .agy-sp-dock-popover {
        position: fixed;
        top: 0;
        left: 0;
        z-index: 10018;
        width: 268px;
        max-width: min(286px, calc(100vw - 24px));
        padding: 8px;
        border-radius: 12px;
        border: 1px solid color-mix(in srgb, var(--border, rgba(15, 23, 42, 0.1)) 95%, transparent);
        background: color-mix(in srgb, var(--popover, var(--card, #ffffff)) 96%, transparent);
        backdrop-filter: blur(12px);
        -webkit-backdrop-filter: blur(12px);
        color: var(--popover-foreground, var(--foreground, #1f2328));
        box-shadow: 0 8px 24px rgba(15, 23, 42, 0.12), 0 1px 3px rgba(15, 23, 42, 0.06);
        font-family: var(--font-sans, -apple-system, BlinkMacSystemFont, "SF Pro Text", "Segoe UI", Roboto, sans-serif);
        visibility: hidden;
        opacity: 0;
        pointer-events: none;
        transform: translate3d(-4px, 0, 0) scale(0.985);
        transform-origin: left center;
        transition:
          opacity 150ms ease,
          transform 180ms cubic-bezier(0.22, 1, 0.36, 1);
        overflow: hidden;
        box-sizing: border-box;
      }
      .dark .agy-sp-dock-popover,
      html.dark .agy-sp-dock-popover {
        box-shadow: 0 14px 34px rgba(0, 0, 0, 0.46), 0 2px 6px rgba(0, 0, 0, 0.28);
      }
      .agy-sp-dock-popover[data-open="true"] {
        visibility: visible;
        opacity: 1;
        pointer-events: auto;
        transform: translate3d(0, 0, 0) scale(1);
      }
      .agy-sp-dock-popover-head {
        display: flex;
        align-items: center;
        justify-content: space-between;
        padding: 2px 4px 6px;
        font-size: 11px;
        font-weight: 560;
        color: var(--muted-foreground, #7a818c);
      }
      .agy-sp-dock-popover-list {
        display: flex;
        flex-direction: column;
        gap: 3px;
        padding-right: 4px;
        max-height: 260px;
        overflow-y: auto;
        overflow-x: hidden;
        scrollbar-width: thin;
        scrollbar-color: transparent transparent;
      }
      .agy-sp-dock-popover-list:hover {
        scrollbar-color: color-mix(in srgb, var(--muted-foreground, #7a818c) 34%, transparent) transparent;
      }
      @media (prefers-reduced-motion: reduce) {
        html[data-agy-sp-style="accent-bar"] [data-agy-sp-running="true"]::before,
        html[data-agy-sp-style="aurora"] [data-agy-sp-running="true"]::after,
        .agy-sp-dock-dot {
          animation: none !important;
        }
      }
    `;
  }

  function createEnhancer(doc = document, win = window) {
    let settings = {
      enabled: true,
      highlightStyle: 'accent-bar',
      showInlineTimer: true,
      showHoverDuration: true,
      highlightCompleted: true,
      showActiveDock: true,
      language: 'zh-CN'
    };
    const sessionMap = new Map();
    const localRunningSince = new Map();
    const localPausedElapsed = new Map();
    const lastActiveSeenMs = new Map();
    const domIdleObservedAt = new Map();  // id -> updatedAtMs（记录 DOM 明确观测到原生空闲相对时间时的后端时间戳，防止虚拟滚动卸载后被旧状态重新捞回）
    const activeObserved = new Map();     // id -> { startedAtMs, lastStatus }
    const completedSessions = new Map();  // id -> { completedAtMs, durationMs, autoClearAtMs, completedOnBlur }
    const ackedCompletedAt = new Map();   // id -> completedAtMs
    const recentClickAckMs = new Map();   // id -> clickAtMs（防止刚点击查看后因延迟落地而反常变绿）
    const pendingAckIds = new Set();      // 待回传给 Sidecar 后端同步消绿的会话 ID
    const pendingTelemetryIds = new Set(); // 悬停历史会话时按需请求 DB 遥测的会话 ID
    const requestedTelemetryIds = new Set();
    const suppressedTips = new Set();
    let dockEl = null;
    let dockPopover = null;
    let dockPopoverOpenTimer = null;
    let dockPopoverCloseTimer = null;
    let dockCollapsed = false;
    let lastDockItems = [];
    let hoverCard = null;
    let hoveredRow = null;
    let hoveredSessionId = '';
    let hoverOpenTimer = null;
    let tickTimer = null;
    let mutationObserver = null;
    let observedRoot = null;
    let tipSuppressObserver = null;
    let themeObserver = null;
    let colorProbeCtx = null;
    let lastOpaqueBaseSyncMs = 0;
    let lastPruneMs = 0;
    let idleTickCounter = 0;
    let syncScheduled = false;
    let destroyed = false;

    const NATIVE_TIP_SELECTOR = '[role="tooltip"], .react-tooltip, [data-radix-popper-content-wrapper], [data-floating-ui-portal], [data-base-ui-portal]';
    const COMPETING_CARD_SELECTOR = '.pt-run-hover-card, [data-testid="agy-sidebar-hover-card"]';

    function getCurrentConversationId() {
      try {
        return extractConversationId(win?.location?.pathname || '');
      } catch {
        return '';
      }
    }

    function isWindowFocused() {
      try {
        if (typeof doc?.hasFocus === 'function') return Boolean(doc.hasFocus());
      } catch {}
      return true;
    }

    function loadPersistedCompleted() {
      try {
        const raw = win?.sessionStorage?.getItem?.(COMPLETED_STORAGE_KEY);
        if (!raw) return;
        const parsed = JSON.parse(raw);
        if (!parsed || typeof parsed !== 'object') return;
        const nowMs = Date.now();
        for (const [id, entry] of Object.entries(parsed)) {
          if (!id || !entry || !Number.isFinite(entry.completedAtMs)) continue;
          if (nowMs - entry.completedAtMs > COMPLETED_TTL_MS) continue;
          completedSessions.set(id, {
            completedAtMs: entry.completedAtMs,
            durationMs: Number.isFinite(entry.durationMs) ? entry.durationMs : null,
            autoClearAtMs: Number.isFinite(entry.autoClearAtMs) ? entry.autoClearAtMs : null,
            completedOnBlur: Boolean(entry.completedOnBlur)
          });
        }
      } catch {}
    }

    function persistCompleted() {
      try {
        if (!win?.sessionStorage?.setItem) return;
        const payload = {};
        for (const [id, entry] of completedSessions.entries()) {
          payload[id] = entry;
        }
        win.sessionStorage.setItem(COMPLETED_STORAGE_KEY, JSON.stringify(payload));
      } catch {}
    }

    function acknowledgeCompleted(id, nowMs = Date.now()) {
      if (!id) return;
      const existing = completedSessions.get(id);
      const fromBackend = sessionMap.get(id);
      const ackTs = Math.max(
        existing?.completedAtMs || 0,
        fromBackend?.completedAtMs || 0,
        nowMs
      );
      ackedCompletedAt.set(id, ackTs);
      pendingAckIds.add(id);
      if (completedSessions.delete(id)) {
        persistCompleted();
      }
    }

    function markSessionCompleted(id, { completedAtMs, durationMs, nowMs }) {
      if (!id || settings.highlightCompleted === false) return;
      const ts = Number.isFinite(completedAtMs) ? completedAtMs : nowMs;
      const ackTs = ackedCompletedAt.get(id) || 0;
      if (ackTs >= ts) return;
      // 若用户刚刚在 3 秒内点击了该行打开查看，不因点击触发状态落地而反常亮绿
      const recentClick = recentClickAckMs.get(id) || 0;
      if (recentClick > 0 && nowMs - recentClick <= 3000) {
        acknowledgeCompleted(id, nowMs);
        return;
      }
      if (nowMs - ts > COMPLETED_TTL_MS) return;

      const existing = completedSessions.get(id);
      if (existing && existing.completedAtMs >= ts) return;

      const currentId = getCurrentConversationId();
      const focused = isWindowFocused();
      const isCurrent = Boolean(currentId && currentId === id);

      completedSessions.set(id, {
        completedAtMs: ts,
        durationMs: Number.isFinite(durationMs) && durationMs >= 0 ? durationMs : null,
        // 当前聚焦查看的会话完成后柔和展示 6 秒自动消退；后台会话或失焦期间完成的会话持续保留直到点开查看
        autoClearAtMs: isCurrent && focused ? nowMs + FOCUSED_COMPLETED_HOLD_MS : null,
        completedOnBlur: isCurrent && !focused
      });
      persistCompleted();
    }

    loadPersistedCompleted();

    try {
      dockCollapsed = win?.localStorage?.getItem?.(DOCK_COLLAPSED_STORAGE_KEY) === 'true';
    } catch {}

    function setDockCollapsed(next) {
      dockCollapsed = Boolean(next);
      try {
        win?.localStorage?.setItem?.(DOCK_COLLAPSED_STORAGE_KEY, String(dockCollapsed));
      } catch {}
      if (!dockCollapsed) hideDockPopover(true);
      scheduleSync();
    }

    function parseOpaqueRgb(bgStr) {
      if (typeof bgStr !== 'string') return '';
      const trimmed = bgStr.trim();
      if (!trimmed || trimmed === 'transparent' || trimmed === 'none') return '';

      // 兼容传统逗号 rgb(r, g, b[, a]) 与 CSS Color 4 空格 rgb(r g b [/ a])
      const m = trimmed.match(
        /^rgba?\(\s*([\d.]+)\s*[,\s]\s*([\d.]+)\s*[,\s]\s*([\d.]+)(?:\s*[,/]\s*([\d.]+%?))?\s*\)$/i
      );
      if (m) {
        let alpha = 1;
        if (m[4] !== undefined) {
          alpha = m[4].endsWith('%') ? Number(m[4].slice(0, -1)) / 100 : Number(m[4]);
        }
        if (!Number.isFinite(alpha) || alpha < 0.92) return '';
        return `rgb(${Math.round(Number(m[1]))}, ${Math.round(Number(m[2]))}, ${Math.round(Number(m[3]))})`;
      }

      // 兼容 Chromium / Tailwind v4 的 oklch(...)、lab(...)、color(srgb ...) 等现代色域
      try {
        if (!colorProbeCtx && typeof doc?.createElement === 'function') {
          const canvas = doc.createElement('canvas');
          canvas.width = 1;
          canvas.height = 1;
          colorProbeCtx = canvas.getContext?.('2d', { willReadFrequently: true }) || null;
        }
        if (colorProbeCtx) {
          colorProbeCtx.clearRect(0, 0, 1, 1);
          colorProbeCtx.fillStyle = 'rgba(0, 0, 0, 0)';
          colorProbeCtx.fillStyle = trimmed;
          colorProbeCtx.fillRect(0, 0, 1, 1);
          const data = colorProbeCtx.getImageData(0, 0, 1, 1).data;
          if (data[3] >= 235) {
            return `rgb(${data[0]}, ${data[1]}, ${data[2]})`;
          }
        }
      } catch {}

      return '';
    }

    /**
     * 向上解析侧边栏真实的 100% 不透明底色，确保 color-mix 永远混出不透明实色（彻底盖死底层文字）。
     */
    function syncOpaqueSidebarBase(sampleRow, force = false) {
      const nowMs = Date.now();
      if (!force && lastOpaqueBaseSyncMs > 0 && nowMs - lastOpaqueBaseSyncMs < 30_000) {
        return;
      }
      lastOpaqueBaseSyncMs = nowMs;
      let cur = sampleRow?.parentElement || doc.querySelector('aside, nav, [data-testid="sidebar"]') || doc.body;
      let resolved = '';
      while (cur && cur !== doc) {
        const bg = win.getComputedStyle?.(cur)?.backgroundColor || '';
        const opaque = parseOpaqueRgb(bg);
        if (opaque) {
          resolved = opaque;
          break;
        }
        cur = cur.parentElement;
      }
      if (!resolved) {
        const isDark = doc.documentElement.classList.contains('dark') || doc.documentElement.dataset.theme === 'dark';
        resolved = isDark ? '#18191d' : '#f7f7f8';
      }
      if (doc.documentElement.style.getPropertyValue('--agy-sp-opaque-base').trim() !== resolved) {
        doc.documentElement.style.setProperty('--agy-sp-opaque-base', resolved);
      }
    }

    function findSidebarContainer() {
      const byTestId = doc.querySelector?.('[data-testid="sidebar"]');
      if (byTestId) return byTestId;
      const sampleLink = doc.querySelector?.('a[href^="/c/"]');
      const byLink = sampleLink?.closest?.('aside, nav, [data-testid="sidebar"]');
      if (byLink) return byLink;
      return doc.querySelector?.('aside, nav') || null;
    }

    function bindSidebarMutationObserver() {
      if (!mutationObserver) return;
      const target = findSidebarContainer() || doc.body;
      if (!target || target === observedRoot) return;
      try { mutationObserver.disconnect(); } catch {}
      observedRoot = target;
      mutationObserver.observe(target, { childList: true, subtree: true });
    }

    function trimMapLimit(map, limit) {
      while (map.size > limit) {
        map.delete(map.keys().next().value);
      }
    }

    function pruneRuntimeMaps(nowMs, visibleIds) {
      if (nowMs - lastPruneMs < 60_000) return;
      lastPruneMs = nowMs;

      for (const [id, ts] of ackedCompletedAt.entries()) {
        if (nowMs - ts > COMPLETED_TTL_MS * 2) ackedCompletedAt.delete(id);
      }
      for (const [id, ts] of recentClickAckMs.entries()) {
        if (nowMs - ts > 60_000) recentClickAckMs.delete(id);
      }
      let completedDirty = false;
      for (const [id, entry] of completedSessions.entries()) {
        if (nowMs - entry.completedAtMs > COMPLETED_TTL_MS) {
          completedSessions.delete(id);
          completedDirty = true;
        }
      }
      if (completedDirty) persistCompleted();

      for (const id of domIdleObservedAt.keys()) {
        if (!sessionMap.has(id) && !visibleIds.has(id)) domIdleObservedAt.delete(id);
      }
      for (const id of lastActiveSeenMs.keys()) {
        if (nowMs - lastActiveSeenMs.get(id) > 120_000 && !sessionMap.has(id)) lastActiveSeenMs.delete(id);
      }
      for (const id of localRunningSince.keys()) {
        if (!sessionMap.has(id) && !visibleIds.has(id)) localRunningSince.delete(id);
      }
      for (const id of localPausedElapsed.keys()) {
        if (!sessionMap.has(id) && !visibleIds.has(id)) localPausedElapsed.delete(id);
      }
      for (const id of activeObserved.keys()) {
        if (!sessionMap.has(id) && !visibleIds.has(id)) activeObserved.delete(id);
      }

      trimMapLimit(ackedCompletedAt, 200);
      trimMapLimit(recentClickAckMs, 100);
      trimMapLimit(domIdleObservedAt, 200);
      trimMapLimit(completedSessions, 100);
      if (requestedTelemetryIds.size > 120) requestedTelemetryIds.clear();
    }

    function disconnectTipSuppressObserver() {
      if (tipSuppressObserver) {
        try { tipSuppressObserver.disconnect(); } catch {}
        tipSuppressObserver = null;
      }
    }

    function restoreSuppressedNativeTips() {
      disconnectTipSuppressObserver();
      for (const el of suppressedTips) {
        try { el.removeAttribute('data-agy-sp-suppressed-tip'); } catch {}
      }
      suppressedTips.clear();
    }

    function isNativePortalCandidate(el) {
      if (!el || typeof el.getAttribute !== 'function') return false;
      if (el.getAttribute('role') === 'tooltip') return true;
      if (
        el.hasAttribute?.('data-radix-popper-content-wrapper') ||
        el.hasAttribute?.('data-floating-ui-portal') ||
        el.hasAttribute?.('data-base-ui-portal')
      ) {
        return true;
      }
      return typeof el.className === 'string' && /\breact-tooltip\b/.test(el.className);
    }

    function suppressCompetingHoverCards(anchor, titleText) {
      if (!anchor || !doc.body) return;
      const mark = el => {
        if (!el || el === hoverCard) return;
        if (el.closest?.(`[${EXT_ROOT_ATTR}="${EXT_ID}"]`)) return;
        if (el.contains?.(anchor)) return;
        if (el.getAttribute?.('data-agy-sp-suppressed-tip') !== 'true') {
          el.setAttribute?.('data-agy-sp-suppressed-tip', 'true');
        }
        suppressedTips.add(el);
      };

      // 1. 压制重叠在原生侧栏行同位置的 Powertools 侧栏浮卡（移出本行或悬停 Powertools 分组时自动恢复）
      for (const el of doc.querySelectorAll?.(COMPETING_CARD_SELECTOR) || []) {
        mark(el);
      }

      // 2. 精准捕获原生通过 aria-describedby / data-tooltip-id 绑定的 Tooltip 节点
      const refIds = new Set();
      const collectRefs = node => {
        if (!node || typeof node.getAttribute !== 'function') return;
        for (const attr of ['aria-describedby', 'data-tooltip-id']) {
          const val = node.getAttribute(attr);
          if (val) {
            for (const id of String(val).split(/\s+/)) {
              if (id) refIds.add(id);
            }
          }
        }
      };
      collectRefs(anchor);
      collectRefs(anchor.parentElement);
      collectRefs(anchor.querySelector?.('a[href^="/c/"]'));
      for (const id of refIds) {
        const tipEl = doc.getElementById?.(id);
        if (tipEl) mark(tipEl);
      }

      // 3. 扫描原生 Tooltip / Radix / Floating UI / Base UI / react-tooltip 门户节点
      const needle = String(titleText || '').trim();
      const shortNeedle = needle.slice(0, 12);
      const candidates = new Set();
      for (const el of doc.querySelectorAll?.(NATIVE_TIP_SELECTOR) || []) {
        candidates.add(el);
      }
      for (const child of doc.body.children || []) {
        if (isNativePortalCandidate(child)) candidates.add(child);
      }
      for (const el of candidates) {
        if (!el || el === hoverCard) continue;
        if (el.closest?.(`[${EXT_ROOT_ATTR}="${EXT_ID}"]`)) continue;
        if (el.contains?.(anchor)) continue;
        const txt = String(el.textContent || '').trim();
        if (!txt || txt.length > 600) continue;
        const looksLikeSessionTip = Boolean(
          (shortNeedle && txt.includes(shortNeedle)) ||
          /(?:Updated\s+\d|更新于\s+\d|Working|Unread|未读|进行中|task running)/i.test(txt)
        );
        if (!looksLikeSessionTip) continue;
        mark(el);
      }
    }

    function startTipSuppression(anchor, titleText) {
      suppressCompetingHoverCards(anchor, titleText);
      disconnectTipSuppressObserver();
      if (typeof MutationObserver !== 'function' || !anchor || !doc.body) return;

      const onMutate = () => {
        if (destroyed || !hoveredRow || hoveredRow !== anchor) return;
        suppressCompetingHoverCards(anchor, sessionMap.get(hoveredSessionId)?.title || titleText || '');
      };
      tipSuppressObserver = new MutationObserver(onMutate);
      try {
        tipSuppressObserver.observe(doc.body, { childList: true });
      } catch {}

      const attrNodes = [anchor, anchor.querySelector?.('a[href^="/c/"]')];
      for (const node of attrNodes) {
        if (!node || node === doc.body || node === doc.documentElement) continue;
        try {
          tipSuppressObserver.observe(node, {
            attributes: true,
            attributeFilter: ['aria-describedby', 'data-tooltip-id', 'data-state']
          });
        } catch {}
      }

      for (const ptCard of doc.querySelectorAll?.(COMPETING_CARD_SELECTOR) || []) {
        try {
          tipSuppressObserver.observe(ptCard, {
            attributes: true,
            attributeFilter: ['data-open', 'style', 'class']
          });
        } catch {}
      }
    }

    const copy = () => {
      const isZh = settings.language !== 'en';
      return {
        running: isZh ? '执行中' : 'Running',
        background: isZh ? '后台任务' : 'Background',
        waiting: isZh ? '待询问' : 'Waiting',
        cancelling: isZh ? '停止中' : 'Stopping',
        completed: isZh ? '已完成' : 'Completed',
        idle: isZh ? '已完成' : 'Idle',
        dockTitle: isZh ? '活跃会话' : 'Active',
        dockPopoverTip: isZh ? '点击跳转' : 'Click to jump',
        dockWaitingShort: n => (isZh ? `${n} 待问` : `${n} wait`),
        dockRunningShort: n => (isZh ? `${n} 运行` : `${n} run`),
        dockDoneShort: n => (isZh ? `${n} 完成` : `${n} done`),
        activeLabel: isZh ? '已执行' : 'Elapsed',
        pausedLabel: isZh ? '已暂停' : 'Paused',
        lastLabel: isZh ? '上次耗时' : 'Last turn',
        totalTokensLabel: isZh ? '总 Token' : 'Tokens',
        cacheHitLabel: isZh ? '缓存命中' : 'Cache Hit',
        costLabel: isZh ? '估算费用' : 'Est. Cost',
        avgSpeedLabel: isZh ? '平均速度' : 'Avg Speed',
        inOutSub: (inp, out) => (isZh ? `入 ${inp} · 出 ${out}` : `In ${inp} · Out ${out}`),
        cacheReadSub: val => (isZh ? `缓存 ${val}` : `Cached ${val}`),
        reqSub: n => (isZh ? `${n} 次请求` : `${n} reqs`),
        ttftSub: val => `TTFT ${val}`,
        pendingTelemetry: isZh ? '等待首轮响应统计 Token 与吞吐速度…' : 'Waiting for first response telemetry…',
        startedAt: isZh ? '开始于' : 'Started',
        updatedAt: isZh ? '更新于' : 'Updated',
        totalShort: isZh ? '累计' : 'Total',
        bgFallbackStage: isZh ? '等待后台任务完成' : 'Waiting for background task',
        turnSummary: (turn, tools) =>
          isZh
            ? `第 ${turn || 1} 轮${tools > 0 ? ` · ${tools} 次工具` : ''}`
            : `Turn ${turn || 1}${tools > 0 ? ` · ${tools} tools` : ''}`
      };
    };

    function ensureStyle() {
      let el = doc.getElementById(STYLE_ID);
      if (!el) {
        el = doc.createElement('style');
        el.id = STYLE_ID;
        el.setAttribute(EXT_ROOT_ATTR, EXT_ID);
        doc.head?.appendChild(el);
      }
      const css = buildStyles();
      if (el.textContent !== css) {
        el.textContent = css;
      }
    }

    function findSidebarRows() {
      const rows = new Set();
      for (const el of doc.querySelectorAll('.agy-sidebar-row')) {
        if (el.closest?.(`[${EXT_ROOT_ATTR}="${EXT_ID}"]`)) continue;
        rows.add(el);
      }
      for (const link of doc.querySelectorAll('a[href^="/c/"]')) {
        if (link.closest?.(`[${EXT_ROOT_ATTR}="${EXT_ID}"]`)) continue;
        const container = link.closest('.agy-sidebar-row, [data-agy-spotlight-row], li, [role="listitem"]');
        if (container && !container.closest?.(`[${EXT_ROOT_ATTR}="${EXT_ID}"]`)) rows.add(container);
      }
      return [...rows];
    }

    function navigateToConversation(id) {
      if (!id) return;
      if (completedSessions.has(id)) {
        acknowledgeCompleted(id, Date.now());
      }
      hideDockPopover(true);
      hideHoverCard();

      // 优先点击原生侧栏中已存在的链接，触发 Antigravity 原生 SPA 路由 0 刷新丝滑切换
      const nativeLinks = doc.querySelectorAll?.('a[href^="/c/"]') || [];
      for (const link of nativeLinks) {
        if (link.closest?.(`[${EXT_ROOT_ATTR}="${EXT_ID}"]`)) continue;
        if (extractConversationId(link.getAttribute?.('href') || '') === id) {
          if (typeof link.click === 'function') {
            link.click();
            scheduleSync();
            return;
          }
        }
      }

      // 若该会话位于折叠项目或未展开的列表中，使用客户端 History API 触发无刷新路由跳转
      const targetPath = `/c/${encodeURIComponent(id)}`;
      try {
        if (typeof win?.history?.pushState === 'function') {
          win.history.pushState({}, '', targetPath);
          if (typeof win.dispatchEvent === 'function') {
            const Evt = typeof PopStateEvent === 'function' ? PopStateEvent : (typeof Event === 'function' ? Event : null);
            if (Evt) win.dispatchEvent(new Evt('popstate'));
          }
          scheduleSync();
          return;
        }
      } catch {}

      try {
        win?.location?.assign?.(targetPath);
      } catch {}
    }

    function findDockMountAnchor() {
      // 1. 优先贴合 Antigravity 2.0 原生导航区（位于「自定义」/ Powertools 入口之后、「项目」列表正上方）
      const customLink = doc.querySelector?.('a[href="/customizations"]');
      if (customLink?.parentElement) {
        const parent = customLink.parentElement;
        let afterNode = customLink;
        let cur = customLink.nextElementSibling;
        while (cur) {
          if (cur === dockEl || cur.getAttribute?.(EXT_ROOT_ATTR) === EXT_ID) {
            cur = cur.nextElementSibling;
            continue;
          }
          const href = cur.getAttribute?.('href') || cur.querySelector?.('a[href]')?.getAttribute?.('href') || '';
          const isTopNavLike = Boolean(
            href === '/powertools' ||
            href === '/automations' ||
            cur.getAttribute?.('data-agy-powertools-root') === 'management'
          );
          if (isTopNavLike) {
            afterNode = cur;
            cur = cur.nextElementSibling;
            continue;
          }
          break;
        }
        return { parent, before: afterNode.nextSibling || null };
      }

      const navGroup = doc.querySelector?.('[data-testid="sidebar-navigation-items"]');
      if (navGroup) {
        return { parent: navGroup, before: null };
      }

      // 2. 兼容预览沙盒或精简侧栏结构：放在侧栏首个列表分区标题之前
      const sidebar = doc.querySelector?.('[data-testid="sidebar"], aside, nav');
      if (sidebar) {
        const sectionLabel = sidebar.querySelector?.('.sb-section-label, #mock-sidebar-list');
        if (sectionLabel?.parentElement) {
          return { parent: sectionLabel.parentElement, before: sectionLabel };
        }
      }
      return null;
    }

    function ensureDockPopover() {
      if (dockPopover && dockPopover.isConnected) return dockPopover;
      dockPopover = doc.createElement('div');
      dockPopover.className = 'agy-sp-dock-popover';
      dockPopover.setAttribute(EXT_ROOT_ATTR, EXT_ID);
      dockPopover.setAttribute('aria-hidden', 'true');
      dockPopover.addEventListener?.('pointerenter', () => {
        if (dockPopoverCloseTimer) {
          clearTimeout(dockPopoverCloseTimer);
          dockPopoverCloseTimer = null;
        }
      });
      dockPopover.addEventListener?.('pointerleave', () => {
        scheduleHideDockPopover();
      });
      doc.body?.appendChild(dockPopover);
      return dockPopover;
    }

    function hideDockPopover(immediate = false) {
      if (dockPopoverOpenTimer) {
        clearTimeout(dockPopoverOpenTimer);
        dockPopoverOpenTimer = null;
      }
      if (dockPopoverCloseTimer) {
        clearTimeout(dockPopoverCloseTimer);
        dockPopoverCloseTimer = null;
      }
      if (!dockPopover) return;
      if (immediate) {
        dockPopover.setAttribute('data-open', 'false');
        dockPopover.setAttribute('aria-hidden', 'true');
        return;
      }
      dockPopover.setAttribute('data-open', 'false');
      dockPopover.setAttribute('aria-hidden', 'true');
    }

    function scheduleOpenDockPopover(anchor) {
      if (dockPopoverCloseTimer) {
        clearTimeout(dockPopoverCloseTimer);
        dockPopoverCloseTimer = null;
      }
      if (dockPopoverOpenTimer) clearTimeout(dockPopoverOpenTimer);
      dockPopoverOpenTimer = setTimeout(() => {
        dockPopoverOpenTimer = null;
        if (dockCollapsed && anchor?.isConnected && lastDockItems.length > 0) {
          openDockPopover(anchor, lastDockItems, Date.now());
        }
      }, 120);
    }

    function scheduleHideDockPopover() {
      if (dockPopoverOpenTimer) {
        clearTimeout(dockPopoverOpenTimer);
        dockPopoverOpenTimer = null;
      }
      if (dockPopoverCloseTimer) clearTimeout(dockPopoverCloseTimer);
      dockPopoverCloseTimer = setTimeout(() => {
        dockPopoverCloseTimer = null;
        hideDockPopover(true);
      }, 180);
    }

    function updateDockItemEl(el, item, nowMs, currentId) {
      if (el.getAttribute('data-status') !== item.status) {
        el.setAttribute('data-status', item.status);
      }
      if (currentId && currentId === item.id) {
        if (el.getAttribute('data-current') !== 'true') el.setAttribute('data-current', 'true');
      } else if (el.hasAttribute('data-current')) {
        el.removeAttribute('data-current');
      }

      const titleEl = el.querySelector?.('.agy-sp-dock-item-title');
      const nextTitle = item.title || item.id;
      if (titleEl && titleEl.textContent !== nextTitle) {
        titleEl.textContent = nextTitle;
      }

      let timeText = '';
      if (item.status === 'completed') {
        timeText = Number.isFinite(item.lastTurnDurationMs) && item.lastTurnDurationMs >= 0
          ? `✓ ${formatCompact(item.lastTurnDurationMs)}`
          : '✓';
      } else if (item.status === 'waiting') {
        timeText = formatCompact(Math.max(0, item.pausedElapsedMs || 0));
      } else if (item.activeTurnStartedAtMs) {
        timeText = formatCompact(Math.max(0, nowMs - item.activeTurnStartedAtMs));
      }

      let timeEl = el.querySelector?.('.agy-sp-dock-item-time');
      if (timeText && settings.showInlineTimer) {
        if (!timeEl) {
          timeEl = doc.createElement('span');
          timeEl.className = 'agy-sp-dock-item-time';
          el.appendChild(timeEl);
        }
        if (timeEl.textContent !== timeText) timeEl.textContent = timeText;
      } else if (timeEl) {
        timeEl.remove();
      }
    }

    function buildDockItemEl(item, nowMs, currentId) {
      const el = doc.createElement('a');
      el.className = 'agy-sp-dock-item';
      el.setAttribute(EXT_ROOT_ATTR, EXT_ID);
      el.setAttribute('href', `/c/${encodeURIComponent(item.id)}`);
      el.setAttribute('data-conversation-id', item.id);

      const dotEl = doc.createElement('span');
      dotEl.className = 'agy-sp-dock-dot';
      dotEl.setAttribute('aria-hidden', 'true');
      el.appendChild(dotEl);

      const titleEl = doc.createElement('span');
      titleEl.className = 'agy-sp-dock-item-title';
      el.appendChild(titleEl);

      updateDockItemEl(el, item, nowMs, currentId);

      el.addEventListener?.('click', event => {
        event?.preventDefault?.();
        event?.stopPropagation?.();
        navigateToConversation(item.id);
      });
      return el;
    }

    function reconcileDockList(listEl, items, nowMs, currentId) {
      const existingById = new Map();
      for (const child of [...(listEl.children || [])]) {
        const cid = child.getAttribute?.('data-conversation-id');
        if (cid) existingById.set(cid, child);
        else child.remove();
      }
      const nextIds = new Set(items.map(it => it.id));
      for (const [cid, node] of existingById.entries()) {
        if (!nextIds.has(cid)) {
          node.remove();
          existingById.delete(cid);
        }
      }
      for (let i = 0; i < items.length; i++) {
        const item = items[i];
        let node = existingById.get(item.id);
        if (node) {
          updateDockItemEl(node, item, nowMs, currentId);
        } else {
          node = buildDockItemEl(item, nowMs, currentId);
        }
        const currentAtIdx = listEl.children?.[i] || null;
        if (currentAtIdx !== node) {
          listEl.insertBefore(node, currentAtIdx);
        }
      }
    }

    function openDockPopover(anchor, items, nowMs) {
      if (!dockCollapsed || !anchor || !items.length) {
        hideDockPopover(true);
        return;
      }
      if (dockPopoverCloseTimer) {
        clearTimeout(dockPopoverCloseTimer);
        dockPopoverCloseTimer = null;
      }
      const pop = ensureDockPopover();
      const t = copy();
      const currentId = getCurrentConversationId();
      pop.textContent = '';

      const head = doc.createElement('div');
      head.className = 'agy-sp-dock-popover-head';
      const headTitle = doc.createElement('span');
      headTitle.textContent = `${t.dockTitle} (${items.length})`;
      const headTip = doc.createElement('span');
      headTip.textContent = t.dockPopoverTip;
      head.appendChild(headTitle);
      head.appendChild(headTip);
      pop.appendChild(head);

      const list = doc.createElement('div');
      list.className = 'agy-sp-dock-popover-list';
      for (const item of items) {
        list.appendChild(buildDockItemEl(item, nowMs, currentId));
      }
      pop.appendChild(list);

      const rect = anchor.getBoundingClientRect?.() || { left: 0, right: 240, top: 80 };
      const sidebarRect = anchor.closest?.('aside, nav, [data-testid="sidebar"]')?.getBoundingClientRect?.() || rect;
      const vw = Math.max(320, win.innerWidth || doc.documentElement.clientWidth || 1280);
      const vh = Math.max(240, win.innerHeight || doc.documentElement.clientHeight || 800);
      const pw = Math.max(220, pop.offsetWidth || 268);
      const ph = Math.max(64, pop.offsetHeight || 160);
      const left = Math.max(10, Math.min(vw - pw - 10, Math.max(rect.right, sidebarRect.right) + 10));
      const top = Math.max(10, Math.min(vh - ph - 10, rect.top - 4));
      pop.style.left = `${Math.round(left)}px`;
      pop.style.top = `${Math.round(top)}px`;
      pop.setAttribute('data-open', 'true');
      pop.setAttribute('aria-hidden', 'false');
    }

    function removeDock() {
      hideDockPopover(true);
      if (dockEl) {
        dockEl.remove();
        dockEl = null;
      }
      lastDockItems = [];
    }

    function collectDockSessions(resolvedById, nowMs) {
      const merged = new Map();

      // 1. 来自当前原生侧栏行已融合的最新状态
      for (const [id, session] of resolvedById.entries()) {
        if (['waiting', 'running', 'cancelling', 'completed'].includes(session.status)) {
          merged.set(id, session);
        }
      }

      // 2. 补充被折叠项目或虚拟滚动列表隐藏在 DOM 之外的后端活跃/刚完成会话
      // 注意：已在原生侧栏 DOM 出现并被 resolvedById 权威裁决为 idle 的行，绝不从后端陈旧状态强行捞回；
      // 若此前在 DOM 中明确观测为空闲且后端未产生更新，滚出视口后也保持一致不跳数。
      for (const [id, item] of sessionMap.entries()) {
        if (resolvedById.has(id) || merged.has(id)) continue;
        const isBackendActive = ['waiting', 'running', 'cancelling'].includes(item.status);
        if (isBackendActive) {
          const backendTrusted =
            item.runStateSource === 'api' ||
            item.status === 'waiting' ||
            item.activityKind === 'subagent';
          const idleObservedUpdatedAt = domIdleObservedAt.get(id);
          if (!backendTrusted && idleObservedUpdatedAt !== undefined) {
            if ((item.updatedAtMs || 0) <= idleObservedUpdatedAt) {
              continue;
            }
            domIdleObservedAt.delete(id);
          }
          merged.set(id, item);
          continue;
        }
        if (settings.highlightCompleted !== false) {
          if (Number.isFinite(item.completedAtMs)) {
            markSessionCompleted(id, {
              completedAtMs: item.completedAtMs,
              durationMs: item.lastTurnDurationMs,
              nowMs
            });
          }
          const comp = completedSessions.get(id);
          if (comp) {
            const expiredByTtl = nowMs - comp.completedAtMs > COMPLETED_TTL_MS;
            const expiredByAuto = Number.isFinite(comp.autoClearAtMs) && nowMs >= comp.autoClearAtMs;
            if (expiredByTtl || expiredByAuto) {
              acknowledgeCompleted(id, nowMs);
            } else {
              merged.set(id, {
                ...item,
                status: 'completed',
                completedAtMs: comp.completedAtMs,
                lastTurnDurationMs: item.lastTurnDurationMs ?? comp.durationMs ?? null
              });
            }
          }
        }
      }

      const rank = status => (
        status === 'waiting'
          ? 0
          : status === 'running'
            ? 1
            : status === 'cancelling'
              ? 2
              : 3
      );

      return [...merged.values()].sort((a, b) => {
        const diff = rank(a.status) - rank(b.status);
        if (diff !== 0) return diff;
        const tsA = a.completedAtMs || a.activeTurnStartedAtMs || a.updatedAtMs || 0;
        const tsB = b.completedAtMs || b.activeTurnStartedAtMs || b.updatedAtMs || 0;
        return tsB - tsA;
      });
    }

    function syncDock(resolvedById, nowMs) {
      if (!settings.enabled || settings.showActiveDock === false) {
        removeDock();
        return;
      }

      const items = collectDockSessions(resolvedById, nowMs);
      lastDockItems = items;
      if (items.length === 0) {
        removeDock();
        return;
      }

      const anchor = findDockMountAnchor();
      if (!anchor?.parent) {
        removeDock();
        return;
      }

      if (!dockEl || !dockEl.isConnected) {
        dockEl = doc.createElement('section');
        dockEl.className = 'agy-sp-dock';
        dockEl.setAttribute(EXT_ROOT_ATTR, EXT_ID);
        dockEl.setAttribute('data-testid', 'agy-sp-active-dock');
      }

      if (dockEl.parentElement !== anchor.parent) {
        anchor.parent.insertBefore(dockEl, anchor.before || null);
      }

      dockEl.setAttribute('data-collapsed', dockCollapsed ? 'true' : 'false');

      const waitingCount = items.filter(i => i.status === 'waiting').length;
      const runningCount = items.filter(i => i.status === 'running' || i.status === 'cancelling').length;
      const completedCount = items.filter(i => i.status === 'completed').length;
      const t = copy();
      const currentId = getCurrentConversationId();

      // 保持顶栏按钮与折叠箭头节点稳定常驻复用，确保 CSS transform 旋转动画和 Grid 0fr<->1fr 展开过渡 100% 连续不打断
      let headBtn = dockEl.querySelector?.('.agy-sp-dock-head');
      let listEl = dockEl.querySelector?.('.agy-sp-dock-list');
      if (!headBtn || !listEl) {
        const createSvg = (w, h, viewBox, shapes) => {
          const NS = 'http://www.w3.org/2000/svg';
          const svg = typeof doc.createElementNS === 'function'
            ? doc.createElementNS(NS, 'svg')
            : doc.createElement('svg');
          svg.setAttribute('width', String(w));
          svg.setAttribute('height', String(h));
          svg.setAttribute('viewBox', viewBox);
          svg.setAttribute('fill', 'none');
          svg.setAttribute('stroke', 'currentColor');
          svg.setAttribute('stroke-width', '1.8');
          svg.setAttribute('stroke-linecap', 'round');
          svg.setAttribute('stroke-linejoin', 'round');
          svg.setAttribute('aria-hidden', 'true');
          for (const [tag, attrs] of shapes) {
            const node = typeof doc.createElementNS === 'function'
              ? doc.createElementNS(NS, tag)
              : doc.createElement(tag);
            for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v));
            svg.appendChild(node);
          }
          return svg;
        };

        dockEl.textContent = '';
        headBtn = doc.createElement('button');
        headBtn.type = 'button';
        headBtn.className = 'agy-sp-dock-head';
        headBtn.setAttribute('data-testid', 'agy-sp-dock-toggle');

        const headLeft = doc.createElement('span');
        headLeft.className = 'agy-sp-dock-head-left';
        const iconWrap = doc.createElement('span');
        iconWrap.className = 'agy-sp-dock-icon';
        iconWrap.appendChild(createSvg(15, 15, '0 0 24 24', [
          ['polyline', { points: '22 12 18 12 15 20 9 4 6 12 2 12' }]
        ]));
        const label = doc.createElement('span');
        label.className = 'agy-sp-dock-label';
        headLeft.appendChild(iconWrap);
        headLeft.appendChild(label);
        headBtn.appendChild(headLeft);

        const headRight = doc.createElement('span');
        headRight.className = 'agy-sp-dock-head-right';
        const countsWrap = doc.createElement('span');
        countsWrap.className = 'agy-sp-dock-counts';
        const chevWrap = doc.createElement('span');
        chevWrap.className = 'agy-sp-dock-chevron';
        chevWrap.appendChild(createSvg(13, 13, '0 0 24 24', [
          ['polyline', { points: '6 9 12 15 18 9' }]
        ]));
        headRight.appendChild(countsWrap);
        headRight.appendChild(chevWrap);
        headBtn.appendChild(headRight);

        headBtn.addEventListener?.('click', event => {
          event?.preventDefault?.();
          event?.stopPropagation?.();
          hideDockPopover(true);
          setDockCollapsed(!dockCollapsed);
        });
        headBtn.addEventListener?.('pointerenter', () => {
          if (dockCollapsed && lastDockItems.length > 0) {
            scheduleOpenDockPopover(headBtn);
          }
        });
        headBtn.addEventListener?.('pointerleave', () => {
          if (dockCollapsed) scheduleHideDockPopover();
        });

        const collapseWrap = doc.createElement('div');
        collapseWrap.className = 'agy-sp-dock-collapse';
        const collapseInner = doc.createElement('div');
        collapseInner.className = 'agy-sp-dock-collapse-inner';
        listEl = doc.createElement('div');
        listEl.className = 'agy-sp-dock-list';
        collapseInner.appendChild(listEl);
        collapseWrap.appendChild(collapseInner);

        dockEl.appendChild(headBtn);
        dockEl.appendChild(collapseWrap);
      }

      headBtn.setAttribute('aria-expanded', String(!dockCollapsed));
      const labelEl = headBtn.querySelector?.('.agy-sp-dock-label');
      if (labelEl && labelEl.textContent !== t.dockTitle) {
        labelEl.textContent = t.dockTitle;
      }

      const countsKey = `${waitingCount}|${runningCount}|${completedCount}`;
      const countsWrap = headBtn.querySelector?.('.agy-sp-dock-counts');
      if (countsWrap && countsWrap.getAttribute('data-counts-key') !== countsKey) {
        countsWrap.setAttribute('data-counts-key', countsKey);
        countsWrap.textContent = '';
        const pushCount = (kind, n) => {
          if (n <= 0) return;
          const span = doc.createElement('span');
          span.className = 'agy-sp-dock-count';
          span.setAttribute('data-kind', kind);
          span.textContent = String(n);
          countsWrap.appendChild(span);
        };
        pushCount('waiting', waitingCount);
        pushCount('running', runningCount);
        pushCount('completed', completedCount);
      }

      // 列表内容始终保持就绪，让 Grid 0fr <-> 1fr 收起/展开动画全程带真实内容平滑滑入滑出
      reconcileDockList(listEl, items, nowMs, currentId);

      if (!dockCollapsed) {
        hideDockPopover(true);
      } else if (dockPopover?.getAttribute?.('data-open') === 'true') {
        openDockPopover(headBtn, items, nowMs);
      }
    }

    function getRowConversationId(row) {
      if (!row) return '';
      const attrId = row.getAttribute('data-conversation-id') || row.getAttribute('data-agy-conversation-id');
      if (attrId) return attrId.trim();
      const link = row.matches?.('a[href^="/c/"]') ? row : row.querySelector?.('a[href^="/c/"]');
      return extractConversationId(link?.getAttribute?.('href') || '');
    }

    function resolveRowSession(row, id, nowMs, indicator) {
      const fromBackend = sessionMap.get(id) || null;
      const sbState = row?.getAttribute?.('data-agy-sb-state') || '';
      const sbIsUnreadOrRead = sbState === 'unread' || sbState === 'read';
      const domRunning = Boolean(
        indicator?.el ||
        (row?.getAttribute?.('data-agy-sb-running') === 'true' && !sbIsUnreadOrRead) ||
        row?.getAttribute?.('data-native-running') === 'true'
      );
      const nativeAgeEl = !domRunning ? findNativeRelativeAgeEl(row) : null;
      const nativeShowsIdleAge = Boolean(nativeAgeEl);
      // 若原生行尾已恢复显示相对时间（如 2m / 13h）且无加载图标，通常表示宿主已结束该任务；
      // 但若官方 API 明确返回 RUN_STATE_RUNNING、处于待确认 waiting、或后端双层核验确认子代理仍在运行（宿主对等待子代理不画四圆点），则维持激活态，避免虚拟列表滚进/滚出时计数跳变。
      const domWaiting = row?.getAttribute?.('data-agy-sb-state') === 'waiting';
      const backendTrustedOverIdleAge = Boolean(
        fromBackend &&
        (
          fromBackend.runStateSource === 'api' ||
          fromBackend.status === 'waiting' ||
          fromBackend.activityKind === 'subagent'
        )
      );
      const backendActive = Boolean(
        fromBackend &&
        ['running', 'waiting', 'cancelling'].includes(fromBackend.status) &&
        (!nativeShowsIdleAge || backendTrustedOverIdleAge)
      );

      let isRunning = domRunning || domWaiting || backendActive;

      // 短暂防抖：仅在未恢复原生相对时间时防抖，避免已完成会话延迟熄灭
      if (isRunning) {
        lastActiveSeenMs.set(id, nowMs);
        domIdleObservedAt.delete(id);
      } else {
        const lastSeen = lastActiveSeenMs.get(id) || 0;
        if (!nativeShowsIdleAge && fromBackend?.runStateSource !== 'api' && lastSeen > 0 && nowMs - lastSeen <= IDLE_GRACE_MS) {
          isRunning = true;
          domIdleObservedAt.delete(id);
        } else {
          lastActiveSeenMs.delete(id);
          if (nativeShowsIdleAge) {
            domIdleObservedAt.set(id, fromBackend?.updatedAtMs || 0);
          }
        }
      }

      let status = 'idle';
      if (isRunning) {
        if (fromBackend?.status === 'waiting' || domWaiting) status = 'waiting';
        else if (fromBackend?.status === 'cancelling') status = 'cancelling';
        else status = 'running';
      }

      const activityKind = isRunning
        ? (status === 'waiting'
            ? 'waiting'
            : (fromBackend?.activityKind && fromBackend.activityKind !== 'idle'
                ? fromBackend.activityKind
                : (indicator?.kind === 'background' ? 'background' : 'main')))
        : 'idle';

      if (isRunning) {
        const started = fromBackend?.activeTurnStartedAtMs || fromBackend?.lastTurnStartedAtMs || localRunningSince.get(id) || nowMs;
        if (fromBackend?.activeTurnStartedAtMs) {
          localRunningSince.set(id, fromBackend.activeTurnStartedAtMs);
        } else if (fromBackend?.lastTurnStartedAtMs) {
          localRunningSince.set(id, fromBackend.lastTurnStartedAtMs);
        } else if (!localRunningSince.has(id)) {
          localRunningSince.set(id, nowMs);
        }
        activeObserved.set(id, { startedAtMs: started, lastStatus: status });
        if (completedSessions.delete(id)) {
          persistCompleted();
        }
      } else {
        const observed = activeObserved.get(id);
        const domUnread = row?.getAttribute?.('data-agy-sb-state') === 'unread' || row?.getAttribute?.('data-unread') === 'true';
        if (observed) {
          activeObserved.delete(id);
          const dur = Number.isFinite(fromBackend?.lastTurnDurationMs)
            ? fromBackend.lastTurnDurationMs
            : Math.max(0, nowMs - observed.startedAtMs);
          markSessionCompleted(id, {
            completedAtMs: fromBackend?.completedAtMs || fromBackend?.lastTurnCompletedAtMs || nowMs,
            durationMs: dur,
            nowMs
          });
        } else if (Number.isFinite(fromBackend?.completedAtMs)) {
          markSessionCompleted(id, {
            completedAtMs: fromBackend.completedAtMs,
            durationMs: fromBackend.lastTurnDurationMs,
            nowMs
          });
        } else if (domUnread) {
          markSessionCompleted(id, {
            completedAtMs: fromBackend?.lastTurnCompletedAtMs || fromBackend?.updatedAtMs || nowMs,
            durationMs: fromBackend?.lastTurnDurationMs,
            nowMs
          });
        }
        localRunningSince.delete(id);
        localPausedElapsed.delete(id);
      }

      // 检查是否处于「刚完成待查看」翡翠绿高亮态，并处理当前页已读 / 超时自动消退
      let completedEntry = settings.highlightCompleted !== false ? (completedSessions.get(id) || null) : null;
      if (completedEntry) {
        const currentId = getCurrentConversationId();
        const focused = isWindowFocused();
        const expiredByTtl = nowMs - completedEntry.completedAtMs > COMPLETED_TTL_MS;
        const expiredByAuto = Number.isFinite(completedEntry.autoClearAtMs) && nowMs >= completedEntry.autoClearAtMs;

        if (expiredByTtl || expiredByAuto) {
          acknowledgeCompleted(id, nowMs);
          completedEntry = null;
        } else if (currentId && currentId === id && focused) {
          if (completedEntry.completedOnBlur) {
            // 窗口失焦期间在当前页完成：重新聚焦后给 2.5s 绿灯余光再优雅淡出
            completedEntry.completedOnBlur = false;
            completedEntry.autoClearAtMs = nowMs + REFOCUS_COMPLETED_HOLD_MS;
            persistCompleted();
          } else if (!Number.isFinite(completedEntry.autoClearAtMs)) {
            // 后台会话完成后用户切入该会话：立即标记已读消绿
            acknowledgeCompleted(id, nowMs);
            completedEntry = null;
          }
        }
      }

      if (!isRunning && completedEntry) {
        status = 'completed';
      }

      const activeTurnStartedAtMs = isRunning
        ? (fromBackend?.activeTurnStartedAtMs || fromBackend?.lastTurnStartedAtMs || localRunningSince.get(id) || nowMs)
        : null;

      let pausedElapsedMs = null;
      if (status === 'waiting') {
        if (Number.isFinite(fromBackend?.pausedElapsedMs)) {
          pausedElapsedMs = Math.max(0, fromBackend.pausedElapsedMs);
          localPausedElapsed.set(id, pausedElapsedMs);
        } else if (localPausedElapsed.has(id)) {
          pausedElapsedMs = localPausedElapsed.get(id);
        } else {
          pausedElapsedMs = activeTurnStartedAtMs ? Math.max(0, nowMs - activeTurnStartedAtMs) : 0;
          localPausedElapsed.set(id, pausedElapsedMs);
        }
      } else {
        localPausedElapsed.delete(id);
      }

      const link = row?.querySelector?.('a[href^="/c/"]');
      const domTitle = String(link?.textContent || row?.textContent || '').trim();
      const t = copy();

      return {
        id,
        title: fromBackend?.title || domTitle || id,
        projectId: fromBackend?.projectId || '',
        status,
        activityKind,
        turnCount: fromBackend?.turnCount || 0,
        currentTurnNumber: fromBackend?.currentTurnNumber || 0,
        currentTurnToolCalls: fromBackend?.currentTurnToolCalls || 0,
        currentStage: fromBackend?.currentStage || (activityKind === 'background' ? t.bgFallbackStage : ''),
        model: fromBackend?.model || '',
        promptTitle: fromBackend?.promptTitle || '',
        activeTurnStartedAtMs,
        pausedElapsedMs,
        completedAtMs: completedEntry?.completedAtMs ?? null,
        lastTurnStartedAtMs: fromBackend?.lastTurnStartedAtMs ?? null,
        lastTurnDurationMs: fromBackend?.lastTurnDurationMs ?? completedEntry?.durationMs ?? null,
        totalTaskDurationMs: fromBackend?.totalTaskDurationMs || 0,
        updatedAtMs: fromBackend?.updatedAtMs ?? null,
        telemetry: fromBackend?.telemetry || null,
        nativeAgeEl
      };
    }

    function restoreMutedAge(row) {
      if (!row || typeof row.querySelectorAll !== 'function') return;
      for (const el of row.querySelectorAll('[data-agy-sp-muted-age="true"]')) {
        el.removeAttribute('data-agy-sp-muted-age');
      }
    }

    function clearRow(row) {
      row.removeAttribute('data-agy-sp-running');
      row.removeAttribute('data-agy-sp-status');
      restoreMutedAge(row);
      const badges = row.querySelectorAll(`[${EXT_ROOT_ATTR}="${EXT_ID}"].agy-sp-inline-timer`);
      for (const b of badges) b.remove();
    }

    function mountBadgeAtRowRight(row, badge, nativeSpinner) {
      // 必须挂载到行级宽容器（禁止插入到只有十几像素宽的窄图标槽，避免胶囊被硬裁切成 ":00"）
      if (nativeSpinner && nativeSpinner.parentElement && row.contains(nativeSpinner)) {
        const rowWidth = row.getBoundingClientRect?.()?.width || 0;
        let anchor = nativeSpinner;
        while (anchor.parentElement && anchor.parentElement !== row) {
          const parent = anchor.parentElement;
          const pRect = parent.getBoundingClientRect?.();
          const pStyle = win.getComputedStyle?.(parent);
          const isFlex = Boolean(pStyle && (pStyle.display === 'flex' || pStyle.display === 'inline-flex'));
          const clips = Boolean(pStyle && (pStyle.overflowX === 'hidden' || pStyle.overflowX === 'clip' || pStyle.overflow === 'hidden'));
          const wideEnough = !pRect || rowWidth <= 0 || (pRect.width >= Math.max(120, rowWidth * 0.55));
          if (isFlex && wideEnough && !clips) {
            break;
          }
          anchor = parent;
        }
        badge.setAttribute('data-placement', 'before-spinner');
        if (badge.parentElement !== anchor.parentElement || badge.nextElementSibling !== anchor) {
          anchor.parentElement.insertBefore(badge, anchor);
        }
        return;
      }

      badge.setAttribute('data-placement', 'tail');
      if (badge.parentElement !== row || row.lastElementChild !== badge) {
        row.appendChild(badge);
      }
    }

    function upsertInlineTimer(row, session, nowMs, nativeSpinner) {
      const existing = [...row.querySelectorAll(`[${EXT_ROOT_ATTR}="${EXT_ID}"].agy-sp-inline-timer`)];
      let badge = existing[0] || null;
      for (let i = 1; i < existing.length; i++) existing[i].remove();

      const isActiveStatus = ['running', 'waiting', 'cancelling'].includes(session.status);
      const isCompletedStatus = session.status === 'completed';
      const shouldShow =
        settings.enabled &&
        settings.showInlineTimer &&
        (
          (isActiveStatus && (session.status === 'waiting' ? Number.isFinite(session.pausedElapsedMs) : Boolean(session.activeTurnStartedAtMs))) ||
          isCompletedStatus
        );

      if (!shouldShow) {
        restoreMutedAge(row);
        if (badge) badge.remove();
        return;
      }

      if (!badge) {
        badge = doc.createElement('span');
        badge.className = 'agy-sp-inline-timer';
        badge.setAttribute(EXT_ROOT_ATTR, EXT_ID);
        badge.setAttribute('aria-hidden', 'true');
        const text = doc.createElement('span');
        text.className = 'agy-sp-inline-text';
        badge.appendChild(text);
      } else {
        const legacyDot = badge.querySelector('.agy-sp-inline-dot');
        if (legacyDot) legacyDot.remove();
      }

      const ageEl = !nativeSpinner ? (session.nativeAgeEl || findNativeRelativeAgeEl(row)) : null;
      if (isCompletedStatus || ageEl) {
        mountBadgeAtRowRight(row, badge, ageEl || null);
        // 挂载完成胶囊或等待子代理/待确认无原生加载图标时的耗时胶囊时，静默隐藏原生相对时间（如 刚刚 / 3m），避免双时间叠加
        for (const old of row.querySelectorAll('[data-agy-sp-muted-age="true"]')) {
          if (old !== ageEl) old.removeAttribute('data-agy-sp-muted-age');
        }
        if (ageEl && ageEl.getAttribute('data-agy-sp-muted-age') !== 'true') {
          ageEl.setAttribute('data-agy-sp-muted-age', 'true');
        }
      } else {
        restoreMutedAge(row);
        mountBadgeAtRowRight(row, badge, nativeSpinner);
      }

      badge.setAttribute('data-status', session.status);
      const textNode = badge.querySelector('.agy-sp-inline-text');
      let formatted = '';
      if (isCompletedStatus) {
        formatted = Number.isFinite(session.lastTurnDurationMs) && session.lastTurnDurationMs >= 0
          ? `✓ ${formatCompact(session.lastTurnDurationMs)}`
          : '✓';
      } else {
        const elapsedMs = session.status === 'waiting'
          ? Math.max(0, session.pausedElapsedMs || 0)
          : Math.max(0, nowMs - session.activeTurnStartedAtMs);
        formatted = formatCompact(elapsedMs);
      }
      if (textNode && textNode.textContent !== formatted) {
        textNode.textContent = formatted;
      }
    }

    function ensureHoverCard() {
      if (hoverCard && hoverCard.isConnected) return hoverCard;
      hoverCard = doc.createElement('div');
      hoverCard.className = 'agy-sp-hover-card';
      hoverCard.setAttribute(EXT_ROOT_ATTR, EXT_ID);
      hoverCard.setAttribute('role', 'tooltip');
      hoverCard.setAttribute('aria-hidden', 'true');
      doc.body?.appendChild(hoverCard);
      return hoverCard;
    }

    function positionHoverCard(anchor) {
      const card = ensureHoverCard();
      if (!card || !anchor) return;
      const rect = anchor.getBoundingClientRect();
      const vw = Math.max(320, win.innerWidth || doc.documentElement.clientWidth || 1280);
      const vh = Math.max(240, win.innerHeight || doc.documentElement.clientHeight || 800);
      const cw = Math.max(220, card.offsetWidth || 274);
      const ch = Math.max(60, card.offsetHeight || 110);
      const gap = 10;
      const pad = 10;

      const sidebarRect = anchor.closest('aside, nav, [data-testid="sidebar"]')?.getBoundingClientRect() || rect;
      let left = Math.max(rect.right, sidebarRect.right) + gap;
      if (left + cw > vw - pad && rect.left - cw - gap >= pad) {
        left = rect.left - cw - gap;
      }
      left = Math.max(pad, Math.min(vw - cw - pad, left));
      const top = Math.max(pad, Math.min(vh - ch - pad, rect.top - 4));

      card.style.left = `${Math.round(left)}px`;
      card.style.top = `${Math.round(top)}px`;
    }

    function renderHoverCard(row, sessionId) {
      if (!settings.enabled || !settings.showHoverDuration || !row || !sessionId) {
        hideHoverCard();
        return;
      }
      const nowMs = Date.now();
      const isDockRow = Boolean(row.classList?.contains?.('agy-sp-dock-item'));
      const indicator = isDockRow ? null : findNativeActivityIndicator(row);
      const session = isDockRow
        ? (lastDockItems.find(it => it.id === sessionId) || resolveRowSession(row, sessionId, nowMs, null))
        : resolveRowSession(row, sessionId, nowMs, indicator);
      if (session?.telemetry?.source !== 'db' && !requestedTelemetryIds.has(sessionId)) {
        requestedTelemetryIds.add(sessionId);
        pendingTelemetryIds.add(sessionId);
        if (pendingTelemetryIds.size > 12) {
          pendingTelemetryIds.delete(pendingTelemetryIds.values().next().value);
        }
      }
      const card = ensureHoverCard();
      const t = copy();
      const isActive = ['running', 'waiting', 'cancelling'].includes(session.status);

      card.setAttribute('data-compact', 'false');
      card.textContent = '';

      const eyebrow = doc.createElement('div');
      eyebrow.className = 'agy-sp-hc-eyebrow';

      const badge = doc.createElement('span');
      badge.className = 'agy-sp-hc-badge';
      badge.setAttribute('data-status', session.status);
      const statusText =
        session.status === 'waiting'
          ? t.waiting
          : session.status === 'cancelling'
            ? t.cancelling
            : session.status === 'completed'
              ? t.completed
              : session.status === 'running'
                ? (session.activityKind === 'background' ? t.background : t.running)
                : t.idle;
      const readableProject = formatReadableProjectLabel(session);
      const badgeText = doc.createElement('span');
      badgeText.className = 'agy-sp-hc-badge-text';
      badgeText.textContent = readableProject ? `${statusText} · ${readableProject}` : statusText;
      badge.appendChild(badgeText);
      eyebrow.appendChild(badge);

      const modelShort = shortModelLabel(session.model);
      if (modelShort) {
        const mEl = doc.createElement('span');
        mEl.className = 'agy-sp-hc-model';
        mEl.textContent = modelShort;
        eyebrow.appendChild(mEl);
      }
      card.appendChild(eyebrow);

      const title = doc.createElement('div');
      title.className = 'agy-sp-hc-title';
      title.textContent = session.title;
      card.appendChild(title);

      // 2x2 遥测指标网格：仅有真实统计数据时才渲染，刚启动未出首轮结果时显示轻量提示，避免 4 个空壳格子
      const tel = session.telemetry || {};
      const hasTokens = Number(tel.totalTokens) > 0;
      const hasAnyTelemetry = hasTokens || Number(tel.requestCount) > 0;

      if (hasAnyTelemetry) {
        const grid = doc.createElement('div');
        grid.className = 'agy-sp-hc-grid';

        const appendCell = (label, value, sub, tone = '') => {
          const cell = doc.createElement('div');
          cell.className = 'agy-sp-hc-cell';
          const lEl = doc.createElement('div');
          lEl.className = 'agy-sp-hc-cell-label';
          lEl.textContent = label;
          const vEl = doc.createElement('div');
          vEl.className = 'agy-sp-hc-cell-value';
          if (tone) vEl.setAttribute('data-tone', tone);
          vEl.textContent = value;
          cell.appendChild(lEl);
          cell.appendChild(vEl);
          if (sub) {
            const sEl = doc.createElement('div');
            sEl.className = 'agy-sp-hc-cell-sub';
            sEl.textContent = sub;
            cell.appendChild(sEl);
          }
          grid.appendChild(cell);
        };

        appendCell(
          t.totalTokensLabel,
          hasTokens ? formatCompactTokens(tel.totalTokens) : '—',
          hasTokens ? t.inOutSub(formatCompactTokens(tel.inputTokens), formatCompactTokens(tel.outputTokens)) : ''
        );

        const hasCacheHit = Number.isFinite(tel.cacheHitPercent);
        appendCell(
          t.cacheHitLabel,
          hasCacheHit ? `${tel.cacheHitPercent.toFixed(1)}%` : '—',
          Number(tel.cacheReadTokens) > 0 ? t.cacheReadSub(formatCompactTokens(tel.cacheReadTokens)) : '',
          hasCacheHit && tel.cacheHitPercent >= 70 ? 'good' : ''
        );

        appendCell(
          t.costLabel,
          formatUsd(tel.costUsd, hasTokens),
          Number(tel.requestCount) > 0 ? t.reqSub(tel.requestCount) : ''
        );

        const hasTps = Number.isFinite(tel.avgTps) && tel.avgTps > 0;
        const ttftText = formatTtft(tel.avgTtftMs);
        appendCell(
          t.avgSpeedLabel,
          hasTps ? `${tel.avgTps.toFixed(1)} tok/s` : '—',
          ttftText ? t.ttftSub(ttftText) : '',
          hasTps && tel.avgTps >= 80 ? 'good' : ''
        );

        card.appendChild(grid);
      } else {
        const pending = doc.createElement('div');
        pending.className = 'agy-sp-hc-pending';
        pending.textContent = t.pendingTelemetry;
        card.appendChild(pending);
      }

      // 精简底栏：单行耗时 + 轮次/时刻（不再堆叠多余文字与重复提问）
      const foot = doc.createElement('div');
      foot.className = 'agy-sp-hc-foot';

      const durationRow = doc.createElement('div');
      durationRow.className = 'agy-sp-hc-meta-row';
      const durSpan = doc.createElement('span');
      durSpan.className = 'agy-sp-hc-duration-inline';
      durSpan.setAttribute('data-active', isActive ? 'true' : 'false');
      durSpan.setAttribute('data-status', session.status);
      if (session.status === 'waiting' && Number.isFinite(session.pausedElapsedMs)) {
        durSpan.textContent = `${t.pausedLabel} ${formatHuman(session.pausedElapsedMs, settings.language)}`;
      } else if (isActive && session.activeTurnStartedAtMs) {
        durSpan.textContent = `${t.activeLabel} ${formatHuman(nowMs - session.activeTurnStartedAtMs, settings.language)}`;
      } else if (session.lastTurnDurationMs !== null) {
        durSpan.textContent = `${t.lastLabel} ${formatHuman(session.lastTurnDurationMs, settings.language)}`;
      }

      const startClock = formatClock(
        isActive ? session.activeTurnStartedAtMs : (session.lastTurnStartedAtMs || session.updatedAtMs),
        nowMs
      );
      const rightMeta = doc.createElement('span');
      const turnTag = session.turnCount > 0 ? t.turnSummary(session.currentTurnNumber || session.turnCount, 0) : '';
      rightMeta.textContent = [
        turnTag,
        startClock ? `${isActive ? t.startedAt : t.updatedAt} ${startClock}` : ''
      ].filter(Boolean).join(' · ');

      if (durSpan.textContent || rightMeta.textContent) {
        durationRow.appendChild(durSpan);
        durationRow.appendChild(rightMeta);
        foot.appendChild(durationRow);
      }

      if (isActive && session.currentStage) {
        const stageEl = doc.createElement('div');
        stageEl.className = 'agy-sp-hc-stage';
        stageEl.textContent = session.currentStage;
        foot.appendChild(stageEl);
      }

      if (foot.children.length > 0) {
        card.appendChild(foot);
      }

      card.setAttribute('data-open', 'true');
      card.setAttribute('aria-hidden', 'false');
      positionHoverCard(row);
      startTipSuppression(row, session.title);
    }

    function hideHoverCard() {
      if (hoverOpenTimer) {
        clearTimeout(hoverOpenTimer);
        hoverOpenTimer = null;
      }
      hoveredRow = null;
      hoveredSessionId = '';
      restoreSuppressedNativeTips();
      if (hoverCard) {
        hoverCard.setAttribute('data-open', 'false');
        hoverCard.setAttribute('aria-hidden', 'true');
      }
    }

    function syncAll() {
      if (destroyed) return;
      ensureStyle();
      const targetStyle = settings.highlightStyle || 'accent-bar';
      if (doc.documentElement.getAttribute('data-agy-sp-style') !== targetStyle) {
        doc.documentElement.setAttribute('data-agy-sp-style', targetStyle);
      }

      const nowMs = Date.now();
      if (mutationObserver && (!observedRoot || observedRoot === doc.body || !observedRoot.isConnected)) {
        bindSidebarMutationObserver();
      }
      const rows = findSidebarRows();
      if (rows.length > 0) {
        syncOpaqueSidebarBase(rows[0], false);
      }
      const resolvedById = new Map();
      const visibleIds = new Set();
      for (const row of rows) {
        if (!settings.enabled) {
          clearRow(row);
          continue;
        }
        const id = getRowConversationId(row);
        if (!id) continue;
        visibleIds.add(id);
        const indicator = findNativeActivityIndicator(row);
        const session = resolveRowSession(row, id, nowMs, indicator);
        resolvedById.set(id, session);
        const isHighlighted = ['running', 'waiting', 'cancelling', 'completed'].includes(session.status);
        if (isHighlighted) {
          if (row.getAttribute('data-agy-sp-running') !== 'true') {
            row.setAttribute('data-agy-sp-running', 'true');
          }
          if (row.getAttribute('data-agy-sp-status') !== session.status) {
            row.setAttribute('data-agy-sp-status', session.status);
          }
        } else {
          if (row.hasAttribute('data-agy-sp-running')) row.removeAttribute('data-agy-sp-running');
          if (row.hasAttribute('data-agy-sp-status')) row.removeAttribute('data-agy-sp-status');
        }
        upsertInlineTimer(row, session, nowMs, indicator?.el || null);
      }

      syncDock(resolvedById, nowMs);
      pruneRuntimeMaps(nowMs, visibleIds);

      if (hoveredRow && hoveredRow.isConnected && hoveredSessionId) {
        renderHoverCard(hoveredRow, hoveredSessionId);
      } else if (hoveredRow && !hoveredRow.isConnected) {
        hideHoverCard();
      }
    }

    function scheduleSync() {
      if (syncScheduled || destroyed) return;
      syncScheduled = true;
      win.requestAnimationFrame(() => {
        syncScheduled = false;
        syncAll();
      });
    }

    function onPointerOver(event) {
      if (!settings.enabled || !settings.showHoverDuration) return;
      const target = event.target instanceof Element ? event.target : null;
      const row = target?.closest?.('.agy-sidebar-row, [data-agy-spotlight-row], .agy-sp-dock-item');
      if (!row || row.closest?.('.agy-sp-dock-popover')) {
        if (hoveredRow) hideHoverCard();
        return;
      }
      // 鼠标移入归档/置顶/更多等行内交互按钮时收起遥测浮卡（排除行本体自带 role="button" 的情况）
      if (isInteractiveEl(target, row)) {
        if (hoveredRow) hideHoverCard();
        return;
      }
      const id = getRowConversationId(row);
      if (!id) return;
      if (row === hoveredRow && id === hoveredSessionId) return;

      if (hoverOpenTimer) clearTimeout(hoverOpenTimer);
      hoveredRow = row;
      hoveredSessionId = id;
      const cachedHoverSession = sessionMap.get(id);
      if (cachedHoverSession?.telemetry?.source !== 'db' && !requestedTelemetryIds.has(id)) {
        requestedTelemetryIds.add(id);
        pendingTelemetryIds.add(id);
        if (pendingTelemetryIds.size > 12) {
          pendingTelemetryIds.delete(pendingTelemetryIds.values().next().value);
        }
      }
      startTipSuppression(row, cachedHoverSession?.title || '');
      hoverOpenTimer = setTimeout(() => {
        hoverOpenTimer = null;
        if (hoveredRow === row && row.isConnected) {
          renderHoverCard(row, id);
        }
      }, 140);
    }

    function onPointerOut(event) {
      if (!hoveredRow) return;
      const related = event.relatedTarget instanceof Element ? event.relatedTarget : null;
      if (related && hoveredRow.contains(related) && !isInteractiveEl(related, hoveredRow)) {
        return;
      }
      const nextRow = related?.closest?.('.agy-sidebar-row, [data-agy-spotlight-row], .agy-sp-dock-item');
      if (nextRow && nextRow === hoveredRow && !isInteractiveEl(related, hoveredRow)) {
        return;
      }
      hideHoverCard();
    }

    function onRowClick(event) {
      const target = event.target instanceof Element ? event.target : null;
      const row = target?.closest?.('.agy-sidebar-row, [data-agy-spotlight-row]');
      if (!row || isInteractiveEl(target, row)) return;
      const id = getRowConversationId(row);
      if (!id) return;
      const nowMs = Date.now();
      recentClickAckMs.set(id, nowMs);
      if (completedSessions.has(id)) {
        acknowledgeCompleted(id, nowMs);
        scheduleSync();
      }
    }

    function onWindowFocus() {
      scheduleSync();
    }

    function onScrollOrBlur() {
      if (hoveredRow) hideHoverCard();
      hideDockPopover(true);
    }

    function onKeyDown(event) {
      if (event?.key === 'Escape') {
        if (hoveredRow) hideHoverCard();
        hideDockPopover(true);
      }
    }

    doc.addEventListener('pointerover', onPointerOver, true);
    doc.addEventListener('pointerout', onPointerOut, true);
    doc.addEventListener('pointerdown', onScrollOrBlur, true);
    doc.addEventListener('click', onRowClick, true);
    doc.addEventListener('keydown', onKeyDown, true);
    win.addEventListener('scroll', onScrollOrBlur, true);
    win.addEventListener('blur', onScrollOrBlur);
    win.addEventListener('focus', onWindowFocus);
    win.addEventListener('popstate', onWindowFocus);

    if (typeof MutationObserver === 'function' && doc.body) {
      mutationObserver = new MutationObserver(mutations => {
        for (const m of mutations) {
          if (m.target instanceof Element && m.target.closest?.(`[${EXT_ROOT_ATTR}="${EXT_ID}"]`)) {
            continue;
          }
          scheduleSync();
          break;
        }
      });
      bindSidebarMutationObserver();

      if (doc.documentElement) {
        themeObserver = new MutationObserver(() => {
          const sample = findSidebarRows()[0] || null;
          syncOpaqueSidebarBase(sample, true);
        });
        themeObserver.observe(doc.documentElement, {
          attributes: true,
          attributeFilter: ['class', 'data-theme', 'style']
        });
      }
    }

    tickTimer = setInterval(() => {
      if (destroyed || doc.hidden) return;
      const hasLiveWork = lastDockItems.length > 0 || completedSessions.size > 0 || Boolean(hoveredRow);
      if (!hasLiveWork) {
        idleTickCounter++;
        if (idleTickCounter < 5) return;
      }
      idleTickCounter = 0;
      syncAll();
    }, 1000);

    ensureStyle();
    syncAll();

    return {
      bundleHash: '',
      drainAckedCompletedIds() {
        const list = [...pendingAckIds];
        pendingAckIds.clear();
        return list;
      },
      drainPendingTelemetryIds() {
        const list = [...pendingTelemetryIds];
        pendingTelemetryIds.clear();
        return list;
      },
      updateState(payload = {}) {
        if (payload.settings && typeof payload.settings === 'object') {
          settings = { ...settings, ...payload.settings };
        }
        if (Array.isArray(payload.sessions)) {
          sessionMap.clear();
          for (const item of payload.sessions) {
            if (item?.id) sessionMap.set(item.id, item);
          }
        }
        syncAll();
      },
      destroy() {
        destroyed = true;
        if (tickTimer) clearInterval(tickTimer);
        if (hoverOpenTimer) clearTimeout(hoverOpenTimer);
        mutationObserver?.disconnect();
        observedRoot = null;
        themeObserver?.disconnect();
        disconnectTipSuppressObserver();
        doc.removeEventListener('pointerover', onPointerOver, true);
        doc.removeEventListener('pointerout', onPointerOut, true);
        doc.removeEventListener('pointerdown', onScrollOrBlur, true);
        doc.removeEventListener('click', onRowClick, true);
        doc.removeEventListener('keydown', onKeyDown, true);
        win.removeEventListener('scroll', onScrollOrBlur, true);
        win.removeEventListener('blur', onScrollOrBlur);
        win.removeEventListener('focus', onWindowFocus);
        win.removeEventListener('popstate', onWindowFocus);
        hideHoverCard();
        removeDock();
        domIdleObservedAt.clear();
        ackedCompletedAt.clear();
        recentClickAckMs.clear();
        localRunningSince.clear();
        localPausedElapsed.clear();
        lastActiveSeenMs.clear();
        activeObserved.clear();
        pendingAckIds.clear();
        pendingTelemetryIds.clear();
        requestedTelemetryIds.clear();
        colorProbeCtx = null;
        dockPopover?.remove();
        hoverCard?.remove();
        doc.getElementById(STYLE_ID)?.remove();
        doc.documentElement.style.removeProperty('--agy-sp-opaque-base');
        for (const row of findSidebarRows()) clearRow(row);
        doc.documentElement.removeAttribute('data-agy-sp-style');
        delete globalThis[GLOBAL_KEY];
      }
    };
  }

  globalThis[GLOBAL_KEY] = createEnhancer();
})();
