import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import {
  formatClockTime,
  formatCompactDuration,
  formatHumanDuration,
  formatRelativeAge
} from '../lib/format.mjs';
import { createSettingsStore, DEFAULT_SETTINGS, sanitizeSettings } from '../lib/settings.mjs';

test('formatCompactDuration formats seconds, minutes, and hours with zero padding', () => {
  assert.equal(formatCompactDuration(0), '00:00');
  assert.equal(formatCompactDuration(42_000), '00:42');
  assert.equal(formatCompactDuration(198_000), '03:18');
  assert.equal(formatCompactDuration(3_912_000), '1:05:12');
  assert.equal(formatCompactDuration(-100), '00:00');
});

test('formatHumanDuration formats Chinese and English durations clearly', () => {
  assert.equal(formatHumanDuration(42_000, 'zh-CN'), '42 秒');
  assert.equal(formatHumanDuration(198_000, 'zh-CN'), '3 分 18 秒');
  assert.equal(formatHumanDuration(3_912_000, 'zh-CN'), '1 小时 5 分 12 秒');
  assert.equal(formatHumanDuration(42_000, 'en'), '42s');
  assert.equal(formatHumanDuration(198_000, 'en'), '3m 18s');
  assert.equal(formatHumanDuration(3_912_000, 'en'), '1h 5m 12s');
});

test('formatRelativeAge and formatClockTime handle same-day and cross-day timestamps', () => {
  const now = new Date('2026-12-01T22:55:00+08:00').getTime();
  assert.equal(formatRelativeAge(now - 30_000, now), '30s');
  assert.equal(formatRelativeAge(now - 15 * 60_000, now), '15m');
  assert.equal(formatRelativeAge(now - 4 * 3600_000, now), '4h');
  assert.equal(formatRelativeAge(now - 6 * 86400_000, now), '6d');

  const sameDay = formatClockTime(now - 60_000, now);
  assert.match(sameDay, /^\d{2}:\d{2}:\d{2}$/);
  const prevDay = formatClockTime(now - 2 * 86400_000, now);
  assert.match(prevDay, /^\d{2}-\d{2} \d{2}:\d{2}$/);
});

test('settingsStore sanitizes values and persists atomically', () => {
  const dir = mkdtempSync(join(tmpdir(), 'agy-sp-settings-'));
  try {
    const store = createSettingsStore(dir);
    assert.deepEqual(store.get(), DEFAULT_SETTINGS);

    const updated = store.update({
      highlightStyle: 'aurora',
      showInlineTimer: false,
      invalidField: 'ignored'
    });
    assert.equal(updated.highlightStyle, 'aurora');
    assert.equal(updated.showInlineTimer, false);
    assert.equal(updated.invalidField, undefined);

    const sanitized = sanitizeSettings({ highlightStyle: 'not-a-style', language: 'fr' }, updated);
    assert.equal(sanitized.highlightStyle, 'aurora');
    assert.equal(sanitized.language, 'zh-CN');

    const reloaded = createSettingsStore(dir);
    assert.equal(reloaded.get().highlightStyle, 'aurora');
    assert.equal(reloaded.get().showInlineTimer, false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
