import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, utimesSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createTelemetryReader, estimateUsageCostUsd, normalizePricingKey } from '../lib/telemetry.mjs';

let DatabaseSync = null;
try {
  ({ DatabaseSync } = process.getBuiltinModule?.('node:sqlite')
    || createRequire(import.meta.url)('node:sqlite'));
} catch {
  DatabaseSync = null;
}

function encodeVarint(value) {
  let v = BigInt(value);
  const out = [];
  do {
    let byte = Number(v & 0x7fn);
    v >>= 7n;
    if (v > 0n) byte |= 0x80;
    out.push(byte);
  } while (v > 0n);
  return Buffer.from(out);
}

function pbVarintField(fieldNum, value) {
  return Buffer.concat([encodeVarint((fieldNum << 3) | 0), encodeVarint(value)]);
}

function pbBytesField(fieldNum, payload) {
  const buf = Buffer.isBuffer(payload) ? payload : Buffer.from(payload);
  return Buffer.concat([encodeVarint((fieldNum << 3) | 2), encodeVarint(buf.length), buf]);
}

function encodeGenMetadataRow({ modelName = 'Gemini 4 Neon (XHigh)', inputTokens = 1000, cacheReadTokens = 9000, outputTokens = 200, streamingSec = 2, ttftSec = 1 }) {
  const usage = Buffer.concat([
    pbVarintField(2, inputTokens),
    pbVarintField(3, outputTokens),
    pbVarintField(5, cacheReadTokens)
  ]);
  const ttft = pbVarintField(1, ttftSec);
  const streaming = pbVarintField(1, streamingSec);
  const chat = Buffer.concat([
    pbBytesField(4, usage),
    pbBytesField(11, ttft),
    pbBytesField(12, streaming),
    pbBytesField(21, Buffer.from(modelName, 'utf8'))
  ]);
  // 附带一段无关大字段模拟 plannerConfig 中冗余内容，验证零拷贝与按需跳字段
  const unusedPadding = pbBytesField(99, Buffer.alloc(16 * 1024, 0x41));
  return Buffer.concat([pbBytesField(1, chat), unusedPadding]);
}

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

test('createTelemetryReader incrementally aggregates SQLite gen_metadata by idx cursor and honors read cooldown', { skip: !DatabaseSync }, () => {
  const dir = mkdtempSync(join(tmpdir(), 'agy-sp-tel-inc-'));
  try {
    const convDir = join(dir, 'conversations');
    mkdirSync(convDir, { recursive: true });
    const dbPath = join(convDir, 'conv-inc.db');

    const db = new DatabaseSync(dbPath);
    db.exec('CREATE TABLE gen_metadata (idx INTEGER PRIMARY KEY, data BLOB);');
    db.exec('CREATE TABLE steps (idx INTEGER PRIMARY KEY, status INTEGER, metadata BLOB);');
    const insertGen = db.prepare('INSERT INTO gen_metadata (idx, data) VALUES (?, ?)');
    insertGen.run(1, encodeGenMetadataRow({ inputTokens: 1000, cacheReadTokens: 9000, outputTokens: 200, streamingSec: 2, ttftSec: 1 }));
    insertGen.run(2, encodeGenMetadataRow({ inputTokens: 2000, cacheReadTokens: 8000, outputTokens: 400, streamingSec: 2, ttftSec: 1 }));
    db.close();

    const t0 = 1_700_000_000_000;
    const reader = createTelemetryReader({ appDataDir: dir, minReadIntervalMs: 4000 });

    // 1. 首次读取聚合前 2 行
    const r1 = reader.read('conv-inc', {}, t0, { checkWaiting: false });
    assert.equal(r1.source, 'db');
    assert.equal(r1.requestCount, 2);
    assert.equal(r1.inputTokens, 3000);
    assert.equal(r1.cacheReadTokens, 17000);
    assert.equal(r1.outputTokens, 600);
    assert.equal(r1.totalTokens, 20600);
    assert.equal(r1.avgTps, 150);
    assert.equal(reader.hasCachedDb('conv-inc'), true);

    // 2. 追加第 3 行并更新文件时间戳
    const db2 = new DatabaseSync(dbPath);
    db2.prepare('INSERT INTO gen_metadata (idx, data) VALUES (?, ?)').run(
      3,
      encodeGenMetadataRow({ inputTokens: 500, cacheReadTokens: 4500, outputTokens: 300, streamingSec: 1, ttftSec: 1 })
    );
    db2.close();
    utimesSync(dbPath, new Date(t0 + 2000), new Date(t0 + 2000));

    // 3. 在 4 秒冷却期内不重复打扰 SQLite，直接返回缓存值
    const rCooldown = reader.read('conv-inc', {}, t0 + 1500, { checkWaiting: false });
    assert.equal(rCooldown.requestCount, 2);

    // 4. 冷却期过后仅增量读取 idx > 2 的新增行，不重复累加前 2 行
    const r2 = reader.read('conv-inc', {}, t0 + 5000, { checkWaiting: false });
    assert.equal(r2.requestCount, 3);
    assert.equal(r2.inputTokens, 3500);
    assert.equal(r2.cacheReadTokens, 21500);
    assert.equal(r2.outputTokens, 900);
    assert.equal(r2.totalTokens, 25900);
    assert.equal(r2.avgTps, 180);

    // 5. allowDb=false 时直接命中内存缓存而不打开磁盘 DB
    const rCached = reader.read('conv-inc', {}, t0 + 99_000, { allowDb: false });
    assert.equal(rCached.source, 'db');
    assert.equal(rCached.requestCount, 3);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
