import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';

export const HIGHLIGHT_STYLES = ['accent-bar', 'aurora', 'minimal-pill'];
export const SUPPORTED_LANGUAGES = ['zh-CN', 'en'];

export const DEFAULT_SETTINGS = Object.freeze({
  enabled: true,
  highlightStyle: 'accent-bar',
  showInlineTimer: true,
  showHoverDuration: true,
  highlightCompleted: true,
  showActiveDock: true,
  enhanceNativeSidebar: true,
  language: 'zh-CN'
});

export function resolveDataDir(env = process.env) {
  if (env.AGY_SPOTLIGHT_DATA_DIR) return env.AGY_SPOTLIGHT_DATA_DIR;
  const appData = env.ANTIGRAVITY_APP_DATA_DIR || join(homedir(), '.gemini', 'antigravity');
  return join(appData, 'plugin_data', 'agy-session-spotlight');
}

export function sanitizeSettings(input = {}, base = DEFAULT_SETTINGS) {
  const next = { ...DEFAULT_SETTINGS, ...base };
  if (typeof input.enabled === 'boolean') next.enabled = input.enabled;
  if (typeof input.highlightStyle === 'string' && HIGHLIGHT_STYLES.includes(input.highlightStyle)) {
    next.highlightStyle = input.highlightStyle;
  }
  if (typeof input.showInlineTimer === 'boolean') next.showInlineTimer = input.showInlineTimer;
  if (typeof input.showHoverDuration === 'boolean') next.showHoverDuration = input.showHoverDuration;
  if (typeof input.highlightCompleted === 'boolean') next.highlightCompleted = input.highlightCompleted;
  if (typeof input.showActiveDock === 'boolean') next.showActiveDock = input.showActiveDock;
  if (typeof input.enhanceNativeSidebar === 'boolean') next.enhanceNativeSidebar = input.enhanceNativeSidebar;
  if (typeof input.language === 'string' && SUPPORTED_LANGUAGES.includes(input.language)) {
    next.language = input.language;
  }
  return next;
}

function atomicWriteJson(filePath, payload) {
  mkdirSync(dirname(filePath), { recursive: true });
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  writeFileSync(tmpPath, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');
  renameSync(tmpPath, filePath);
}

export function createSettingsStore(dataDir = resolveDataDir()) {
  const filePath = join(dataDir, 'settings.json');
  let cached = { ...DEFAULT_SETTINGS };

  const load = () => {
    try {
      if (existsSync(filePath)) {
        const raw = JSON.parse(readFileSync(filePath, 'utf8'));
        cached = sanitizeSettings(raw, DEFAULT_SETTINGS);
      }
    } catch {
      cached = { ...DEFAULT_SETTINGS };
    }
    return { ...cached };
  };

  load();

  return {
    filePath,
    get() {
      return { ...cached };
    },
    reload() {
      return load();
    },
    update(patch = {}) {
      cached = sanitizeSettings(patch, cached);
      atomicWriteJson(filePath, cached);
      return { ...cached };
    }
  };
}
