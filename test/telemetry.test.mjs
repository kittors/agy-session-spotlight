import assert from 'node:assert/strict';
import test from 'node:test';
import { createTelemetryReader, estimateUsageCostUsd, normalizePricingKey } from '../lib/telemetry.mjs';

test('normalizePricingKey aligns model labels with Powertools pricing table keys', () => {
  assert.equal(normalizePricingKey('Gemini 4 Neon (XHigh)'), 'gemini-4-neon');
  assert.equal(normalizePricingKey('Claude Opus 5.5 (High)'), 'claude-opus-5-5');
  assert.equal(normalizePricingKey('Orchestrator (Neon)'), 'gemini-4-neon');
  assert.equal(normalizePricingKey('Orchestrator', 'execution'), 'gemini-4-hydrogen');
});

test('estimateUsageCostUsd computes exact USD cost for input, cache read, and output tokens', () => {
  // gemini-4-neon: input $3/M, cache $0.15/M, output $15/M
  const cost = estimateUsageCostUsd({
    model: 'Gemini 4 Neon (XHigh)',
    inputTokens: 100_000,      // $0.30
    cacheReadTokens: 1_000_000, // $0.15
    outputTokens: 10_000        // $0.15
  });
  assert.equal(Number(cost.toFixed(4)), 0.6);
});

test('createTelemetryReader falls back cleanly to transcript token totals when DB is absent', () => {
  const reader = createTelemetryReader({ appDataDir: '/nonexistent-dir-for-test' });
  const result = reader.read('missing-conv', {
    model: 'gemini-4-neon-xhigh',
    inputTokens: 50_000,
    cacheReadTokens: 450_000,
    outputTokens: 10_000,
    requestCount: 6
  });
  assert.equal(result.source, 'transcript');
  assert.equal(result.totalTokens, 510_000);
  assert.equal(result.cacheHitPercent, 90.0);
  assert.equal(result.requestCount, 6);
  assert.ok(result.costUsd > 0);
});
