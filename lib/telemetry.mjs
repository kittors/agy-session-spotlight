import { existsSync, readFileSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { homedir } from 'node:os';
import { join } from 'node:path';

let DatabaseSync = null;
try {
  ({ DatabaseSync } = process.getBuiltinModule?.('node:sqlite')
    || createRequire(import.meta.url)('node:sqlite'));
} catch {
  DatabaseSync = null;
}

// 与 agy-powertools 保持一致的 Antigravity 模型枚举映射
const KNOWN_MODEL_ENUMS = new Map([
  [342, 'GPT-OSS 120B (Medium)'],
  [1016, 'Gemini 3.1 Pro (High)'],
  [1026, 'Claude Opus 4.6 (Thinking)'],
  [1035, 'Claude Sonnet 4.6 (Thinking)'],
  [1071, 'Gemini 3.6 Flash (High)'],
  [1132, 'Gemini 3.5 Flash (High)'],
  [1298, 'Gemini 3.7 Flash'],
  [1318, 'Gemini 3.8 Flash'],
  [1319, 'Gemini 3.8 Flash (Medium)'],
  [1320, 'Gemini 3.8 Flash'],
  [1401, 'Claude Opus 5.5 (Medium)'],
  [1402, 'Claude Opus 5.5 (High)'],
  [1417, 'Gemini 4 Argon (High)'],
  [1418, 'Gemini 4 Argon (Medium)'],
  [1419, 'Gemini 4 Argon (Low)'],
  [1427, 'Gemini 4 Carbon (High)'],
  [1437, 'Gemini 4 Carbon (Medium)'],
  [1525, 'Gemini 4 Hydrogen (High)'],
  [1526, 'Gemini 4 Hydrogen (Medium)'],
  [1528, 'Gemini 4 Hydrogen (XHigh)'],
  [1530, 'Gemini 4 Hydrogen (High)'],
  [1532, 'Gemini 4 Neon (High)'],
  [1533, 'Gemini 4 Neon (Medium)'],
  [1535, 'Gemini 4 Neon (XHigh)'],
  [1537, 'Orchestrator (Neon)'],
  [1668, 'Orchestrator (Argon)'],
  [1669, 'Gemini 4 Hydrogen (Orchestrator)']
]);

// 官方标准参考单价（USD / 1M tokens），与 agy-powertools 基准表一致
const BASELINE_RATES = [
  { model: 'gemini-4-carbon', input: 4, cache: 0.2, output: 20 },
  { model: 'gemini-4-argon', input: 4, cache: 0.2, output: 20 },
  { model: 'gemini-4-neon', input: 3, cache: 0.15, output: 15 },
  { model: 'gemini-4-hydrogen', input: 1.5, cache: 0.075, output: 7.5 },
  { model: 'claude-opus-5-5', input: 4, cache: 0.2, output: 20 },
  { model: 'claude-sonnet-5-5', input: 2, cache: 0.1, output: 10 },
  { model: 'claude-opus-4-6', input: 5, cache: 0.5, output: 25 },
  { model: 'claude-sonnet-4-6', input: 3, cache: 0.3, output: 15 }
];

// 零拷贝轻量 protobuf 线格式解码器（仅读取所需字段，跳过超大无关 payload，绝不深拷贝 Buffer）
const UTF8_DECODER = new TextDecoder('utf-8');
const GEN_TOP_FIELDS = new Set([1, 3]);
const CHAT_FIELDS = new Set([3, 4, 11, 12, 19, 21]);
const PLANNER_CFG_FIELDS = new Set([60]);
const PLAN_EXEC_FIELDS = new Set([1]);
const USAGE_FIELDS = new Set([2, 3, 5, 9]);
const DURATION_FIELDS = new Set([1, 2]);
const STEP_META_FIELDS = new Set([1, 32]);

function readProtobufFields(bytes, wantedFields = null) {
  if (!bytes || bytes.length === 0) return new Map();
  const data = bytes instanceof Uint8Array ? bytes : Buffer.from(bytes);
  const result = new Map();
  let offset = 0;

  const readVarint = () => {
    let value = 0n;
    for (let shift = 0n; shift < 70n && offset < data.length; shift += 7n) {
      const byte = data[offset++];
      value |= BigInt(byte & 127) << shift;
      if (!(byte & 128)) return value;
    }
    throw new Error('Invalid protobuf varint');
  };

  while (offset < data.length) {
    const key = Number(readVarint());
    const fieldNumber = key >>> 3;
    const wireType = key & 7;
    if (!fieldNumber) throw new Error('Invalid protobuf field');
    const keep = !wantedFields || wantedFields.has(fieldNumber);
    let value;
    if (wireType === 0) {
      const v = Number(BigInt.asIntN(64, readVarint()));
      if (!keep) continue;
      value = v;
    } else if (wireType === 1 || wireType === 2 || wireType === 5) {
      const len = wireType === 2 ? Number(readVarint()) : wireType === 1 ? 8 : 4;
      if (len < 0 || offset + len > data.length) throw new Error('Truncated protobuf');
      if (keep) {
        value = data.subarray(offset, offset + len);
      }
      offset += len;
      if (!keep) continue;
    } else {
      throw new Error('Unsupported wire type');
    }
    if (!result.has(fieldNumber)) result.set(fieldNumber, []);
    result.get(fieldNumber).push(value);
  }
  return result;
}

const pbFirst = (map, num, fallback = null) => map.get(num)?.[0] ?? fallback;
const pbNested = (map, num, wanted = null) => readProtobufFields(pbFirst(map, num), wanted);
const pbString = (map, num) => {
  const raw = pbFirst(map, num, null);
  if (!raw || raw.length === 0) return '';
  return UTF8_DECODER.decode(raw);
};
function pbDurationMs(bytes) {
  if (!bytes || bytes.length === 0) return null;
  const m = readProtobufFields(bytes, DURATION_FIELDS);
  const sec = pbFirst(m, 1, 0);
  const nanos = pbFirst(m, 2, 0);
  const total = sec * 1000 + nanos / 1e6;
  return Number.isFinite(total) ? total : null;
}

function decodeGenerationRow(bytes) {
  const generation = readProtobufFields(bytes, GEN_TOP_FIELDS);
  const chat = pbNested(generation, 1, CHAT_FIELDS);
  const plannerConfig = pbNested(generation, 3, PLANNER_CFG_FIELDS);
  const planExecute = pbNested(plannerConfig, 60, PLAN_EXEC_FIELDS);
  const usage = pbNested(chat, 4, USAGE_FIELDS);
  const modelEnum = pbFirst(chat, 3, 0) || null;
  const executionModelEnum = pbFirst(planExecute, 1, 0) || null;
  const modelName = pbString(chat, 21) || pbString(chat, 19) || KNOWN_MODEL_ENUMS.get(modelEnum) || '';
  const role = executionModelEnum ? (modelEnum === executionModelEnum ? 'execution' : 'planner') : '';

  return {
    modelName,
    role,
    inputTokens: Math.max(0, Number(pbFirst(usage, 2, 0)) || 0),
    cacheReadTokens: Math.max(0, Number(pbFirst(usage, 5, 0)) || 0),
    outputTokens: Math.max(0, Number(pbFirst(usage, 3, 0)) || 0),
    thinkingTokens: Math.max(0, Number(pbFirst(usage, 9, 0)) || 0),
    ttftMs: pbDurationMs(pbFirst(chat, 11)),
    streamingMs: pbDurationMs(pbFirst(chat, 12))
  };
}

export function normalizePricingKey(modelLabel = '', role = '') {
  const raw = String(modelLabel || '').trim();
  if (/orchestrator/i.test(raw)) {
    if (role === 'execution' && /^orchestrator\b/i.test(raw)) return 'gemini-4-hydrogen';
    const claude = raw.match(/claude[\s-]*(opus|sonnet|haiku)[\s-]*(\d+)[.-](\d+)/i);
    if (claude) return `claude-${claude[1].toLowerCase()}-${claude[2]}-${claude[3]}`;
    if (/hydrogen/i.test(raw)) return 'gemini-4-hydrogen';
    if (/neon/i.test(raw)) return 'gemini-4-neon';
    if (/argon/i.test(raw)) return 'gemini-4-argon';
    if (/carbon/i.test(raw)) return 'gemini-4-carbon';
    return role === 'execution' ? 'gemini-4-hydrogen' : 'gemini-4-carbon';
  }
  return raw
    .toLowerCase()
    .replace(/\([^)]*\)/g, '')
    .trim()
    .replace(/\s+/g, '-')
    .replace(/(claude-(?:opus|sonnet|haiku)-\d+)\.(\d+)/, '$1-$2');
}

function loadPricingRates(appDataDir) {
  const merged = [...BASELINE_RATES];
  const powertoolsPricingPath = join(appDataDir || join(homedir(), '.gemini', 'antigravity'), 'plugin_data', 'agy-powertools', 'pricing.json');
  try {
    if (existsSync(powertoolsPricingPath)) {
      const parsed = JSON.parse(readFileSync(powertoolsPricingPath, 'utf8'));
      if (Array.isArray(parsed?.rates)) {
        const custom = parsed.rates
          .filter(r => r && typeof r.model === 'string')
          .map(r => {
            const active = r.next || r;
            return {
              model: r.model,
              input: Number(active.input),
              cache: Number(active.cache),
              output: Number(active.output)
            };
          })
          .filter(r => [r.input, r.cache, r.output].every(Number.isFinite));
        for (const rate of custom) {
          const idx = merged.findIndex(m => m.model === rate.model);
          if (idx >= 0) merged[idx] = rate;
          else merged.push(rate);
        }
      }
    }
  } catch {}
  return merged;
}

export function estimateUsageCostUsd({ model = '', role = '', inputTokens = 0, cacheReadTokens = 0, outputTokens = 0 }, rates = BASELINE_RATES) {
  const key = normalizePricingKey(model, role);
  if (!key) return null;
  let rate = rates.find(r => key === r.model) || null;
  if (!rate) {
    for (const candidate of rates) {
      if (key.startsWith(`${candidate.model}-`) && (!rate || candidate.model.length > rate.model.length)) {
        rate = candidate;
      }
    }
  }
  if (!rate) return null;
  const cost = (
    (Number(inputTokens) || 0) * rate.input +
    (Number(cacheReadTokens) || 0) * rate.cache +
    (Number(outputTokens) || 0) * rate.output
  ) / 1e6;
  return Number.isFinite(cost) ? cost : null;
}

function createDbAccumulator() {
  return {
    lastIdx: -1,
    inputTokens: 0,
    cacheReadTokens: 0,
    outputTokens: 0,
    thinkingTokens: 0,
    timedOutputTokens: 0,
    generationTimeMs: 0,
    ttftSumMs: 0,
    ttftCount: 0,
    costUsdSum: 0,
    pricedRequests: 0,
    requestCount: 0,
    latestModel: ''
  };
}

function buildTelemetryValueFromAcc(acc, waitingStep) {
  const totalInput = acc.inputTokens + acc.cacheReadTokens;
  const totalTokens = totalInput + acc.outputTokens;
  return {
    source: 'db',
    modelName: acc.latestModel,
    requestCount: acc.requestCount,
    inputTokens: acc.inputTokens,
    cacheReadTokens: acc.cacheReadTokens,
    outputTokens: acc.outputTokens,
    thinkingTokens: acc.thinkingTokens,
    totalTokens,
    cacheHitPercent: totalInput > 0 ? Number(((acc.cacheReadTokens / totalInput) * 100).toFixed(1)) : null,
    avgTps: acc.generationTimeMs > 0 ? Number(((acc.timedOutputTokens * 1000) / acc.generationTimeMs).toFixed(1)) : null,
    avgTtftMs: acc.ttftCount > 0 ? Math.round(acc.ttftSumMs / acc.ttftCount) : null,
    costUsd: acc.pricedRequests > 0 ? Number(acc.costUsdSum.toFixed(4)) : null,
    waitingStep
  };
}

/**
 * 复用 Powertools 口径读取并增量汇总单会话遥测指标：
 * - 总 Token、新输入/缓存读/输出 Token
 * - 缓存命中率（cacheRead / (input + cacheRead)）
 * - 估算参考费用（USD）
 * - 平均吞吐速度（timedOutputTokens * 1000 / generationTimeMs，tok/s）与平均 TTFT
 * 采用增量游标（WHERE idx > lastIdx）+ 流式 iterate() + 零拷贝解码 + 读取冷却，
 * 杜绝 WAL 每次写入时全表重扫上千条 BLOB 引发的内存尖峰与 SQLite 锁争抢。
 */
export function createTelemetryReader({ appDataDir, maxCache = 60, minReadIntervalMs = 4000 } = {}) {
  const cache = new Map();
  let ratesCache = { loadedAtMs: 0, rates: BASELINE_RATES };

  function getRates(nowMs = Date.now()) {
    if (nowMs - ratesCache.loadedAtMs > 60_000) {
      ratesCache = { loadedAtMs: nowMs, rates: loadPricingRates(appDataDir) };
    }
    return ratesCache;
  }

  function getDbPath(conversationId) {
    if (!appDataDir || !conversationId) return '';
    return join(appDataDir, 'conversations', `${conversationId}.db`);
  }

  function readFromDb(conversationId, nowMs = Date.now(), { checkWaiting = true, force = false } = {}) {
    if (!DatabaseSync || !appDataDir || !conversationId) return null;
    const dbPath = getDbPath(conversationId);
    if (!existsSync(dbPath)) return null;

    const stamp = [dbPath, `${dbPath}-wal`]
      .map(p => {
        try {
          const st = statSync(p);
          return `${st.mtimeMs}:${st.size}`;
        } catch {
          return '';
        }
      })
      .join('|');

    const cached = cache.get(dbPath);
    if (cached && cached.stamp === stamp && (!checkWaiting || cached.waitingChecked)) {
      cache.delete(dbPath);
      cache.set(dbPath, cached);
      return cached.value;
    }

    // 活跃会话 WAL 频繁写入时按最小冷却间隔节流，防止与 language_server 高频争抢 WAL 锁
    if (cached && !force && minReadIntervalMs > 0 && nowMs - cached.checkedAtMs < minReadIntervalMs) {
      if (!checkWaiting || cached.waitingChecked) {
        return cached.value;
      }
    }

    const rateInfo = getRates(nowMs);
    const rates = rateInfo.rates;

    let db;
    try {
      db = new DatabaseSync(dbPath, { readOnly: true });
      db.exec('PRAGMA query_only=ON; PRAGMA busy_timeout=300; PRAGMA cache_size=-256; PRAGMA mmap_size=0;');

      let acc = cached?.acc && cached.ratesLoadedAtMs === rateInfo.loadedAtMs
        ? cached.acc
        : createDbAccumulator();

      // 若 DB 被重写/截断（行数回退），重置累加器从头流式统计
      if (acc.lastIdx >= 0) {
        const meta = db.prepare('SELECT COUNT(*) AS cnt, MAX(idx) AS maxIdx FROM gen_metadata').get();
        const dbCount = Number(meta?.cnt) || 0;
        const dbMaxIdx = meta?.maxIdx === null || meta?.maxIdx === undefined ? -1 : Number(meta.maxIdx);
        if (dbCount < acc.requestCount || dbMaxIdx < acc.lastIdx) {
          acc = createDbAccumulator();
        }
      }

      const stmt = db.prepare('SELECT idx, data FROM gen_metadata WHERE idx > ? ORDER BY idx');
      for (const row of stmt.iterate(acc.lastIdx)) {
        const rowIdx = Number(row.idx);
        if (Number.isFinite(rowIdx) && rowIdx > acc.lastIdx) {
          acc.lastIdx = rowIdx;
        }
        let g;
        try {
          g = decodeGenerationRow(row.data);
        } catch {
          continue;
        }
        acc.requestCount++;
        if (g.modelName) acc.latestModel = g.modelName;
        acc.inputTokens += g.inputTokens;
        acc.cacheReadTokens += g.cacheReadTokens;
        acc.outputTokens += g.outputTokens;
        acc.thinkingTokens += g.thinkingTokens;

        if (g.outputTokens > 0 && Number.isFinite(g.streamingMs) && g.streamingMs > 0) {
          acc.timedOutputTokens += g.outputTokens;
          acc.generationTimeMs += g.streamingMs;
          if (Number.isFinite(g.ttftMs) && g.ttftMs >= 0) {
            acc.ttftSumMs += g.ttftMs;
            acc.ttftCount++;
          }
        }

        const c = estimateUsageCostUsd({
          model: g.modelName,
          role: g.role,
          inputTokens: g.inputTokens,
          cacheReadTokens: g.cacheReadTokens,
          outputTokens: g.outputTokens
        }, rates);
        if (c !== null) {
          acc.costUsdSum += c;
          acc.pricedRequests++;
        }
      }

      // 仅对活跃/可能待确认会话检查 steps.status = 9，历史空闲会话跳过避免多余表扫描
      let waitingStep = null;
      if (checkWaiting) {
        try {
          const wRow = db.prepare('SELECT idx, metadata FROM steps WHERE status = 9 ORDER BY idx DESC LIMIT 1').get();
          if (wRow) {
            let startedAtMs = null;
            try {
              const mf = readProtobufFields(wRow.metadata, STEP_META_FIELDS);
              startedAtMs = pbDurationMs(pbFirst(mf, 32)) ?? pbDurationMs(pbFirst(mf, 1));
            } catch {}
            waitingStep = { idx: wRow.idx, startedAtMs };
          }
        } catch {}
      }

      const value = buildTelemetryValueFromAcc(acc, waitingStep);

      cache.delete(dbPath);
      if (cache.size >= maxCache) cache.delete(cache.keys().next().value);
      cache.set(dbPath, {
        stamp,
        checkedAtMs: nowMs,
        ratesLoadedAtMs: rateInfo.loadedAtMs,
        waitingChecked: checkWaiting,
        acc,
        value
      });
      return value;
    } catch {
      return cached?.value || null;
    } finally {
      try { db?.exec('PRAGMA shrink_memory;'); } catch {}
      try { db?.close(); } catch {}
    }
  }

  function buildFromFallback(fallback = {}, nowMs = Date.now()) {
    const inputTokens = Math.max(0, Number(fallback.inputTokens) || 0);
    const cacheReadTokens = Math.max(0, Number(fallback.cacheReadTokens) || 0);
    const outputTokens = Math.max(0, Number(fallback.outputTokens) || 0);
    const totalInput = inputTokens + cacheReadTokens;
    const totalTokens = totalInput + outputTokens;
    const rates = getRates(nowMs).rates;
    const costUsd = totalTokens > 0
      ? estimateUsageCostUsd({
          model: fallback.model || '',
          inputTokens,
          cacheReadTokens,
          outputTokens
        }, rates)
      : null;

    return {
      source: 'transcript',
      modelName: fallback.model || '',
      requestCount: Math.max(0, Number(fallback.requestCount) || 0),
      inputTokens,
      cacheReadTokens,
      outputTokens,
      thinkingTokens: 0,
      totalTokens,
      cacheHitPercent: totalInput > 0 ? Number(((cacheReadTokens / totalInput) * 100).toFixed(1)) : null,
      avgTps: null,
      avgTtftMs: null,
      costUsd: costUsd !== null ? Number(costUsd.toFixed(4)) : null,
      waitingStep: null
    };
  }

  function hasCachedDb(conversationId) {
    const dbPath = getDbPath(conversationId);
    return Boolean(dbPath && cache.has(dbPath));
  }

  function peek(conversationId) {
    const dbPath = getDbPath(conversationId);
    if (!dbPath) return null;
    return cache.get(dbPath)?.value || null;
  }

  return {
    hasCachedDb,
    peek,
    read(conversationId, fallback = {}, nowMs = Date.now(), opts = {}) {
      const allowDb = opts.allowDb !== false;
      const dbData = allowDb
        ? readFromDb(conversationId, nowMs, {
            checkWaiting: opts.checkWaiting !== false,
            force: Boolean(opts.force)
          })
        : peek(conversationId);
      if (dbData && (dbData.totalTokens > 0 || dbData.requestCount > 0 || dbData.waitingStep)) {
        return dbData;
      }
      return buildFromFallback(fallback, nowMs);
    }
  };
}
