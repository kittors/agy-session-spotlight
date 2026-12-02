import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const ENHANCER_PATH = resolve(dirname(fileURLToPath(import.meta.url)), '..', 'lib', 'native-sidebar-enhancer.js');
const ENHANCER_SOURCE = readFileSync(ENHANCER_PATH, 'utf8');

class FakeClassList {
  constructor(el) {
    this.el = el;
  }
  get _list() {
    return String(this.el.className || '').split(/\s+/).filter(Boolean);
  }
  contains(cls) {
    return this._list.includes(cls);
  }
  add(...names) {
    const set = new Set(this._list);
    for (const n of names) set.add(n);
    this.el.className = [...set].join(' ');
  }
}

class FakeStyle {
  constructor() {
    this._map = new Map();
  }
  setProperty(k, v) {
    this._map.set(k, String(v));
  }
  getPropertyValue(k) {
    return this._map.get(k) || '';
  }
  removeProperty(k) {
    this._map.delete(k);
  }
}

class FakeElement {
  constructor(tagName, doc) {
    this.tagName = String(tagName || 'div').toUpperCase();
    this.ownerDocument = doc;
    this.attrs = new Map();
    this.children = [];
    this.parentElement = null;
    this.style = new FakeStyle();
    this.classList = new FakeClassList(this);
    this.dataset = {};
    this._text = '';
    this._rect = { left: 0, top: 20, right: 240, bottom: 52, width: 240, height: 32 };
    this.offsetWidth = 274;
    this.offsetHeight = 140;
  }
  get id() { return this.attrs.get('id') || ''; }
  set id(v) { this.attrs.set('id', String(v)); }
  get className() { return this.attrs.get('class') || ''; }
  set className(v) { this.attrs.set('class', String(v)); }
  get isConnected() {
    let cur = this;
    while (cur) {
      if (cur === this.ownerDocument.documentElement) return true;
      cur = cur.parentElement;
    }
    return false;
  }
  get textContent() {
    if (this.children.length === 0) return this._text;
    return this._text + this.children.map(c => c.textContent).join('');
  }
  set textContent(v) {
    this.children = [];
    this._text = String(v ?? '');
  }
  get lastElementChild() {
    return this.children[this.children.length - 1] || null;
  }
  get nextElementSibling() {
    if (!this.parentElement) return null;
    const idx = this.parentElement.children.indexOf(this);
    return idx >= 0 ? (this.parentElement.children[idx + 1] || null) : null;
  }
  setAttribute(k, v) {
    this.attrs.set(k, String(v));
  }
  getAttribute(k) {
    return this.attrs.has(k) ? this.attrs.get(k) : null;
  }
  hasAttribute(k) {
    return this.attrs.has(k);
  }
  removeAttribute(k) {
    this.attrs.delete(k);
  }
  appendChild(child) {
    if (child.parentElement) child.remove();
    child.parentElement = this;
    this.children.push(child);
    return child;
  }
  insertBefore(child, ref) {
    if (child.parentElement) child.remove();
    const idx = ref ? this.children.indexOf(ref) : -1;
    child.parentElement = this;
    if (idx === -1) this.children.push(child);
    else this.children.splice(idx, 0, child);
    return child;
  }
  remove() {
    if (!this.parentElement) return;
    const idx = this.parentElement.children.indexOf(this);
    if (idx >= 0) this.parentElement.children.splice(idx, 1);
    this.parentElement = null;
  }
  contains(node) {
    let cur = node;
    while (cur) {
      if (cur === this) return true;
      cur = cur.parentElement;
    }
    return false;
  }
  getBoundingClientRect() {
    return this._rect;
  }
  matches(selector) {
    return selector.split(',').some(part => matchSimpleSelector(this, part.trim()));
  }
  closest(selector) {
    let cur = this;
    while (cur) {
      if (cur.matches(selector)) return cur;
      cur = cur.parentElement;
    }
    return null;
  }
  querySelectorAll(selector) {
    const out = [];
    const walk = node => {
      for (const child of node.children) {
        if (child.matches(selector)) out.push(child);
        walk(child);
      }
    };
    walk(this);
    return out;
  }
  querySelector(selector) {
    return this.querySelectorAll(selector)[0] || null;
  }
}

function matchSimpleSelector(el, sel) {
  if (!sel) return false;
  if (sel === '*') return true;
  // 拆分为单段组合选择器（忽略后代空格，测试仅使用单元素/复合属性选择器）
  const tagMatch = sel.match(/^([a-zA-Z0-9_-]+)/);
  if (tagMatch && el.tagName !== tagMatch[1].toUpperCase()) return false;
  for (const m of sel.matchAll(/\.([a-zA-Z0-9_-]+)/g)) {
    if (!el.classList.contains(m[1])) return false;
  }
  for (const m of sel.matchAll(/\[([^\]=~*^$|]+)(?:([*^$]?=)"([^"]*)")?\]/g)) {
    const [, attr, op, val] = m;
    const actual = el.getAttribute(attr);
    if (actual === null) return false;
    if (op === '=' && actual !== val) return false;
    if (op === '^=' && !actual.startsWith(val)) return false;
  }
  return true;
}

function createFakeEnv({ sidebarBg = 'rgb(247 247 248 / 1)' } = {}) {
  const listeners = new Map();
  const doc = {
    documentElement: null,
    head: null,
    body: null,
    createElement(tag) {
      return new FakeElement(tag, doc);
    },
    getElementById(id) {
      return doc.documentElement.querySelectorAll('*').find(el => el.id === id) || null;
    },
    querySelectorAll(sel) {
      return doc.documentElement.querySelectorAll(sel);
    },
    querySelector(sel) {
      return doc.documentElement.querySelector(sel);
    },
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      listeners.get(type)?.delete(fn);
    },
    dispatch(type, event) {
      for (const fn of listeners.get(type) || []) fn(event);
    }
  };
  doc.documentElement = new FakeElement('html', doc);
  doc.head = new FakeElement('head', doc);
  doc.body = new FakeElement('body', doc);
  doc.documentElement.appendChild(doc.head);
  doc.documentElement.appendChild(doc.body);

  const sidebar = doc.createElement('aside');
  sidebar.setAttribute('data-testid', 'sidebar');
  sidebar._computedBg = sidebarBg;
  doc.body.appendChild(sidebar);

  const row = doc.createElement('div');
  row.className = 'agy-sidebar-row';
  row.setAttribute('role', 'button'); // 模拟宿主行本体带 role="button"
  row.setAttribute('data-conversation-id', 'conv-1');
  const link = doc.createElement('a');
  link.setAttribute('href', '/c/conv-1');
  link.textContent = '项目清理与代码合并检查';
  row.appendChild(link);

  const actions = doc.createElement('div');
  actions.className = 'agy-row-actions';
  const archiveBtn = doc.createElement('button');
  archiveBtn.setAttribute('data-testid', 'conversation-archive-button');
  actions.appendChild(archiveBtn);
  row.appendChild(actions);
  sidebar.appendChild(row);

  const ptCard = doc.createElement('div');
  ptCard.className = 'pt-run-hover-card';
  ptCard.setAttribute('data-testid', 'agy-sidebar-hover-card');
  ptCard.setAttribute('data-open', 'true');
  doc.body.appendChild(ptCard);

  const nativeTip = doc.createElement('div');
  nativeTip.id = 'native-row-tip-1';
  nativeTip.textContent = '项目清理与代码合并检查 · Updated 1m ago';
  doc.body.appendChild(nativeTip);
  link.setAttribute('aria-describedby', 'native-row-tip-1');

  const observers = [];
  class FakeMutationObserver {
    constructor(cb) {
      this.cb = cb;
      this.observed = [];
      observers.push(this);
    }
    observe(target, opts) {
      this.observed.push({ target, opts });
    }
    disconnect() {
      this.observed = [];
    }
    trigger(records = []) {
      this.cb(records, this);
    }
  }

  const win = {
    innerWidth: 1280,
    innerHeight: 800,
    requestAnimationFrame: fn => setTimeout(fn, 0),
    addEventListener() {},
    removeEventListener() {},
    getComputedStyle(el) {
      return {
        backgroundColor: el?._computedBg || 'rgba(0, 0, 0, 0)',
        display: 'flex',
        overflowX: 'visible',
        overflow: 'visible'
      };
    }
  };

  const sandbox = {
    window: win,
    document: doc,
    Element: FakeElement,
    MutationObserver: FakeMutationObserver,
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
    Date,
    Math,
    Number,
    String,
    Boolean,
    Array,
    Object,
    Map,
    Set,
    RegExp,
    JSON
  };
  sandbox.globalThis = sandbox;

  vm.runInNewContext(ENHANCER_SOURCE, sandbox);
  const api = sandbox.__AGY_SESSION_SPOTLIGHT__;
  return { api, doc, win, row, link, archiveBtn, ptCard, nativeTip, observers };
}

test('parses space-separated opaque sidebar rgb and suppresses competing hover cards without breaking role=button rows', async () => {
  const { api, doc, row, link, archiveBtn, ptCard, nativeTip } = createFakeEnv({
    sidebarBg: 'rgb(245 246 248 / 1)'
  });

  try {
    api.updateState({
      settings: { enabled: true, showHoverDuration: true, showInlineTimer: true, language: 'zh-CN' },
      sessions: [{
        id: 'conv-1',
        title: '项目清理与代码合并检查',
        status: 'running',
        activityKind: 'background',
        activeTurnStartedAtMs: Date.now() - 65_000,
        model: 'Gemini 4 Neon (XHigh)',
        turnCount: 3,
        telemetry: { totalTokens: 1_200_000, inputTokens: 80_000, outputTokens: 20_000, cacheReadTokens: 1_100_000, cacheHitPercent: 93.2, avgTps: 140.5, avgTtftMs: 920, costUsd: 0.48, requestCount: 12 }
      }]
    });

    // 1. 空格语法 rgb(245 246 248 / 1) 正确解析为真实不透明底色
    assert.equal(doc.documentElement.style.getPropertyValue('--agy-sp-opaque-base'), 'rgb(245, 246, 248)');

    // 2. 悬停在带 role="button" 行的标题链接上，立即压制竞争卡片与 aria-describedby 原生 Tooltip
    doc.dispatch('pointerover', { target: link });
    assert.equal(ptCard.getAttribute('data-agy-sp-suppressed-tip'), 'true');
    assert.equal(nativeTip.getAttribute('data-agy-sp-suppressed-tip'), 'true');

    // 等待 140ms 浮卡打开
    await new Promise(r => setTimeout(r, 170));
    const spCard = doc.querySelector('.agy-sp-hover-card');
    assert.equal(spCard?.getAttribute('data-open'), 'true');
    assert.equal(spCard?.getAttribute('data-compact'), 'false');

    // 3. 移入行内快捷归档按钮时，自动收起浮卡并恢复压制状态
    doc.dispatch('pointerover', { target: archiveBtn });
    assert.equal(spCard?.getAttribute('data-open'), 'false');
    assert.equal(ptCard.getAttribute('data-agy-sp-suppressed-tip'), null);
    assert.equal(nativeTip.getAttribute('data-agy-sp-suppressed-tip'), null);

    // 4. 移回标题区后再次压制，离开行后彻底还原
    doc.dispatch('pointerover', { target: link });
    assert.equal(ptCard.getAttribute('data-agy-sp-suppressed-tip'), 'true');
    doc.dispatch('pointerout', { target: row, relatedTarget: doc.body });
    assert.equal(ptCard.getAttribute('data-agy-sp-suppressed-tip'), null);
    assert.equal(nativeTip.getAttribute('data-agy-sp-suppressed-tip'), null);
  } finally {
    api.destroy();
  }
});

test('ignores semi-transparent sidebar background and falls back to opaque theme base', () => {
  const { api, doc } = createFakeEnv({ sidebarBg: 'rgba(247, 247, 248, 0.5)' });
  try {
    assert.equal(doc.documentElement.style.getPropertyValue('--agy-sp-opaque-base'), '#f7f7f8');
  } finally {
    api.destroy();
  }
});

test('transitions running background session to green completed state, mutes native age, and clears on row click', () => {
  const { api, doc, win, row, link } = createFakeEnv({ sidebarBg: 'rgb(247, 247, 248)' });
  win.location = { pathname: '/c/other-session' };
  doc.hasFocus = () => true;

  // 在行尾挂一个原生相对时间节点（任务完成后由宿主恢复显示）
  const ageEl = doc.createElement('span');
  ageEl.textContent = '1m';
  ageEl._rect = { left: 205, top: 24, right: 230, bottom: 44, width: 25, height: 20 };

  try {
    const t0 = Date.now() - 95_000;
    // 1. 先处于运行中（蓝色）
    api.updateState({
      settings: { enabled: true, showInlineTimer: true, showHoverDuration: true, highlightCompleted: true, language: 'zh-CN' },
      sessions: [{
        id: 'conv-1',
        title: '项目清理与代码合并检查',
        status: 'running',
        activityKind: 'main',
        runStateSource: 'api',
        activeTurnStartedAtMs: t0
      }]
    });
    assert.equal(row.getAttribute('data-agy-sp-running'), 'true');
    assert.equal(row.getAttribute('data-agy-sp-status'), 'running');

    // 2. 任务结束进入 idle，宿主行尾出现原生相对时间 "1m" -> 应自动切换为翡翠绿 completed 态并静默隐藏原生 "1m"
    row.appendChild(ageEl);
    api.updateState({
      sessions: [{
        id: 'conv-1',
        title: '项目清理与代码合并检查',
        status: 'idle',
        activityKind: 'idle',
        runStateSource: 'api',
        completedAtMs: Date.now(),
        lastTurnDurationMs: 95_000
      }]
    });
    assert.equal(row.getAttribute('data-agy-sp-running'), 'true');
    assert.equal(row.getAttribute('data-agy-sp-status'), 'completed');
    assert.equal(ageEl.getAttribute('data-agy-sp-muted-age'), 'true');
    const badge = row.querySelector('.agy-sp-inline-timer');
    assert.equal(badge?.getAttribute('data-status'), 'completed');
    assert.equal(badge?.textContent, '✓ 01:35');

    // 3. 用户点击该行查看 -> 立即清除绿色高亮与胶囊，并完整还原原生 "1m"
    doc.dispatch('click', { target: link });
    api.updateState({});
    assert.equal(row.getAttribute('data-agy-sp-running'), null);
    assert.equal(row.getAttribute('data-agy-sp-status'), null);
    assert.equal(ageEl.getAttribute('data-agy-sp-muted-age'), null);
    assert.equal(row.querySelector('.agy-sp-inline-timer'), null);
  } finally {
    api.destroy();
  }
});

test('does not misclassify trailing unread SVG badge as running terminal icon and turns green immediately without clicking', () => {
  const { api, doc, win, row } = createFakeEnv({ sidebarBg: 'rgb(247, 247, 248)' });
  win.location = { pathname: '/c/other-session' };
  doc.hasFocus = () => true;

  try {
    // 1. 先处于运行中（蓝色）
    api.updateState({
      settings: { enabled: true, showInlineTimer: true, showHoverDuration: true, highlightCompleted: true, language: 'zh-CN' },
      sessions: [{
        id: 'conv-1',
        title: 'Today Accomplishments Summary',
        status: 'running',
        activityKind: 'subagent',
        runStateSource: 'background',
        activeTurnStartedAtMs: Date.now() - 831_000
      }]
    });
    assert.equal(row.getAttribute('data-agy-sp-status'), 'running');

    // 2. 后台任务结束，宿主在行尾显示一个未读小圆点 SVG（非 >_ 终端图标），此时用户尚未点击该项
    const unreadSvg = doc.createElement('svg');
    unreadSvg._rect = { left: 215, top: 28, right: 227, bottom: 40, width: 12, height: 12 };
    const dotCircle = doc.createElement('circle');
    unreadSvg.appendChild(dotCircle);
    row.appendChild(unreadSvg);

    api.updateState({
      sessions: [{
        id: 'conv-1',
        title: 'Today Accomplishments Summary',
        status: 'idle',
        activityKind: 'idle',
        runStateSource: 'api',
        completedAtMs: Date.now(),
        lastTurnDurationMs: 831_000
      }]
    });

    // 无需点击即自动转为翡翠绿 completed，且绝不被误判成 running
    assert.equal(row.getAttribute('data-agy-sp-running'), 'true');
    assert.equal(row.getAttribute('data-agy-sp-status'), 'completed');
    assert.equal(row.querySelector('.agy-sp-inline-timer')?.textContent, '✓ 13:51');

    // 3. 若换回标准 >_ 终端 SVG（polyline + line），仍应精准识别为 background 运行态
    unreadSvg.remove();
    const termSvg = doc.createElement('svg');
    termSvg._rect = { left: 214, top: 28, right: 228, bottom: 42, width: 14, height: 14 };
    termSvg.appendChild(doc.createElement('polyline'));
    termSvg.appendChild(doc.createElement('line'));
    row.appendChild(termSvg);

    api.updateState({
      sessions: [{
        id: 'conv-1',
        title: 'Today Accomplishments Summary',
        status: 'idle',
        activityKind: 'idle',
        runStateSource: 'api'
      }]
    });
    assert.equal(row.getAttribute('data-agy-sp-running'), 'true');
    assert.equal(row.getAttribute('data-agy-sp-status'), 'running');
  } finally {
    api.destroy();
  }
});

test('renders collapsible active dock ordered waiting -> running -> completed, reuses nodes, and navigates on click', () => {
  const { api, doc, win, row, link } = createFakeEnv({ sidebarBg: 'rgb(247, 247, 248)' });
  win.location = { pathname: '/c/other-session' };
  doc.hasFocus = () => true;

  // 模拟原生侧栏顶部导航锚点（a[href="/customizations"]）
  const sidebar = doc.querySelector('[data-testid="sidebar"]');
  const navWrap = doc.createElement('div');
  const customLink = doc.createElement('a');
  customLink.setAttribute('href', '/customizations');
  navWrap.appendChild(customLink);
  sidebar.insertBefore(navWrap, row);

  let nativeClickCount = 0;
  link.click = () => { nativeClickCount++; };

  // 给 FakeElement 补支持事件监听以验证 dock 点击行为
  const attachClickSupport = () => {
    for (const el of doc.querySelectorAll('.agy-sp-dock-head, .agy-sp-dock-item')) {
      if (el._listeners) continue;
      el._listeners = new Map();
      el.addEventListener = (type, fn) => {
        if (!el._listeners.has(type)) el._listeners.set(type, []);
        el._listeners.get(type).push(fn);
      };
    }
  };
  const origCreate = doc.createElement.bind(doc);
  doc.createElement = tag => {
    const el = origCreate(tag);
    el._listeners = new Map();
    el.addEventListener = (type, fn) => {
      if (!el._listeners.has(type)) el._listeners.set(type, []);
      el._listeners.get(type).push(fn);
    };
    return el;
  };
  attachClickSupport();

  try {
    const now = Date.now();
    api.updateState({
      settings: { enabled: true, showInlineTimer: true, showHoverDuration: true, highlightCompleted: true, showActiveDock: true, language: 'zh-CN' },
      sessions: [
        {
          id: 'conv-done',
          title: '已完成任务',
          status: 'idle',
          completedAtMs: now - 10_000,
          lastTurnDurationMs: 120_000
        },
        {
          id: 'conv-1',
          title: '正在执行的任务',
          status: 'running',
          activityKind: 'main',
          runStateSource: 'api',
          activeTurnStartedAtMs: now - 30_000
        },
        {
          id: 'conv-wait',
          title: '待确认任务',
          status: 'waiting',
          activityKind: 'waiting',
          pausedElapsedMs: 65_000
        }
      ]
    });

    const dock = doc.querySelector('[data-testid="agy-sp-active-dock"]');
    assert.ok(dock, 'active dock should mount');
    const items = dock.querySelectorAll('.agy-sp-dock-item');
    assert.equal(items.length, 3);
    // 严格按 橙(waiting) -> 蓝(running) -> 绿(completed) 排序
    assert.deepEqual(
      items.map(el => [el.getAttribute('data-conversation-id'), el.getAttribute('data-status')]),
      [
        ['conv-wait', 'waiting'],
        ['conv-1', 'running'],
        ['conv-done', 'completed']
      ]
    );

    // 再次更新时 DOM 节点应原地复用（不破坏悬停与点击）
    const firstRunningNode = items[1];
    api.updateState({});
    assert.equal(dock.querySelectorAll('.agy-sp-dock-item')[1], firstRunningNode);

    // 点击 dock 中映射到原生行的条目应直接触发原生 link.click() 实现无刷新跳转
    for (const fn of firstRunningNode._listeners.get('click') || []) {
      fn({ preventDefault() {}, stopPropagation() {} });
    }
    assert.equal(nativeClickCount, 1);

    // 点击折叠按钮后进入单行折叠态
    const headBtn = dock.querySelector('[data-testid="agy-sp-dock-toggle"]');
    for (const fn of headBtn._listeners.get('click') || []) {
      fn({ preventDefault() {}, stopPropagation() {} });
    }
    api.updateState({});
    assert.equal(dock.getAttribute('data-collapsed'), 'true');

    // 关闭 showActiveDock 后聚焦区自动彻底卸载
    api.updateState({ settings: { showActiveDock: false } });
    assert.equal(doc.querySelector('[data-testid="agy-sp-active-dock"]'), null);
  } finally {
    api.destroy();
  }
});
