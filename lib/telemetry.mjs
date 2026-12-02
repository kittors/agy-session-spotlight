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

// 轻量 protobuf 线格式解码器（仅读取 gen_metadata 所需字段）
function readProtobufFields(bytes) {
  const data = Buffer.from(bytes || []);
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
    let value;
    if (wireType === 0) {
      value = Number(BigInt.asIntN(64, readVarint()));
    } else if (wireType === 1 || wireType === 2 || wireType === 5) {
      const len = wireType === 2 ? Number(readVarint()) : wireType === 1 ? 8 : 4;
      if (len < 0 || offset + len > data.length) throw new Error('Truncated protobuf');
      value = data.subarray(offset, offset + len);
      offset += len;
    } else {
      throw new Error('Unsupported wire type');
    }
    if (!result.has(fieldNumber)) result.set(fieldNumber, []);
    result.get(fieldNumber).push(value);
  }
  return result;
}

const pbFirst = (map, num, fallback = null) => map.get(num)?.[0] ?? fallback;
const pbNested = (map, num) => readProtobufFields(pbFirst(map, num));
const pbString = (map, num) => Buffer.from(pbFirst(map, num, [])).toString('utf8');
function pbDurationMs(bytes) {
  if (!bytes) return null;
  const m = readProtobufFields(bytes);
  const sec = pbFirst(m, 1, 0);
  const nanos = pbFirst(m, 2, 0);
  const total = sec * 1000 + nanos / 1e6;
  return Number.isFinite(total) ? total : null;
}

function decodeGenerationRow(bytes) {
  const generation = readProtobufFields(bytes);
  const chat = pbNested(generation, 1);
  const plannerConfig = pbNested(generation, 3);
  const planExecute = pbNested(plannerConfig, 60);
  const usage = pbNested(chat, 4);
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

/**
 * 复用 Powertools 口径读取并汇总单会话遥测指标：
 * - 总 Token、新输入/缓存读/输出 Token
 * - 缓存命中率（cacheRead / (input + cacheRead)）
 * - 估算参考费用（USD）
 * - 平均吞吐速度（timedOutputTokens * 1000 / generationTimeMs，tok/s）与平均 TTFT
 */
export function createTelemetryReader({ appDataDir, maxCache = 80 } = {}) {
  const cache = new Map();
  let ratesCache = { loadedAtMs: 0, rates: BASELINE_RATES };

  function getRates(nowMs = Date.now()) {
    if (nowMs - ratesCache.loadedAtMs > 60_000) {
      ratesCache = { loadedAtMs: nowMs, rates: loadPricingRates(appDataDir) };
    }
    return ratesCache.rates;
  }

  function readFromDb(conversationId, nowMs = Date.now()) {
    if (!DatabaseSync || !appDataDir || !conversationId) return null;
    const dbPath = join(appDataDir, 'conversations', `${conversationId}.db`);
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
    if (cached && cached.stamp === stamp) {
      cache.delete(dbPath);
      cache.set(dbPath, cached);
      return cached.value;
    }

    let db;
    try {
      db = new DatabaseSync(dbPath, { readOnly: true });
      db.exec('PRAGMA query_only=ON; PRAGMA busy_timeout=500;');

      const rates = getRates(nowMs);
      let inputTokens = 0;
      let cacheReadTokens = 0;
      let outputTokens = 0;
      let thinkingTokens = 0;
      let timedOutputTokens = 0;
      let generationTimeMs = 0;
      let ttftSumMs = 0;
      let ttftCount = 0;
      let costUsdSum = 0;
      let pricedRequests = 0;
      let requestCount = 0;
      let latestModel = '';

      for (const row of db.prepare('SELECT data FROM gen_metadata ORDER BY idx').all()) {
        let g;
        try {
          g = decodeGenerationRow(row.data);
        } catch {
          continue;
        }
        requestCount++;
        if (g.modelName) latestModel = g.modelName;
        inputTokens += g.inputTokens;
        cacheReadTokens += g.cacheReadTokens;
        outputTokens += g.outputTokens;
        thinkingTokens += g.thinkingTokens;

        if (g.outputTokens > 0 && Number.isFinite(g.streamingMs) && g.streamingMs > 0) {
          timedOutputTokens += g.outputTokens;
          generationTimeMs += g.streamingMs;
          if (Number.isFinite(g.ttftMs) && g.ttftMs >= 0) {
            ttftSumMs += g.ttftMs;
            ttftCount++;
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
          costUsdSum += c;
          pricedRequests++;
        }
      }

      const totalInput = inputTokens + cacheReadTokens;
      const totalTokens = totalInput + outputTokens;

      // 检测是否存在等待用户确认/输入的步骤（Antigravity CORTEX_STEP_STATUS_WAITING = 9）
      let waitingStep = null;
      try {
        const wRow = db.prepare('SELECT idx, metadata FROM steps WHERE status = 9 ORDER BY idx DESC LIMIT 1').get();
        if (wRow) {
          let startedAtMs = null;
          try {
            const mf = readProtobufFields(wRow.metadata);
            startedAtMs = pbDurationMs(pbFirst(mf, 32)) ?? pbDurationMs(pbFirst(mf, 1));
          } catch {}
          waitingStep = { idx: wRow.idx, startedAtMs };
        }
      } catch {}

      const value = {
        source: 'db',
        modelName: latestModel,
        requestCount,
        inputTokens,
        cacheReadTokens,
        outputTokens,
        thinkingTokens,
        totalTokens,
        cacheHitPercent: totalInput > 0 ? Number(((cacheReadTokens / totalInput) * 100).toFixed(1)) : null,
        avgTps: generationTimeMs > 0 ? Number(((timedOutputTokens * 1000) / generationTimeMs).toFixed(1)) : null,
        avgTtftMs: ttftCount > 0 ? Math.round(ttftSumMs / ttftCount) : null,
        costUsd: pricedRequests > 0 ? Number(costUsdSum.toFixed(4)) : null,
        waitingStep
      };

      cache.delete(dbPath);
      if (cache.size >= maxCache) cache.delete(cache.keys().next().value);
      cache.set(dbPath, { stamp, value });
      return value;
    } catch {
      return null;
    } finally {
      try { db?.close(); } catch {}
    }
  }

  function buildFromFallback(fallback = {}, nowMs = Date.now()) {
    const inputTokens = Math.max(0, Number(fallback.inputTokens) || 0);
    const cacheReadTokens = Math.max(0, Number(fallback.cacheReadTokens) || 0);
    const outputTokens = Math.max(0, Number(fallback.outputTokens) || 0);
    const totalInput = inputTokens + cacheReadTokens;
    const totalTokens = totalInput + outputTokens;
    const rates = getRates(nowMs);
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

  return {
    read(conversationId, fallback = {}, nowMs = Date.now()) {
      const dbData = readFromDb(conversationId, nowMs);
      if (dbData && (dbData.totalTokens > 0 || dbData.requestCount > 0 || dbData.waitingStep)) {
        return dbData;
      }
      return buildFromFallback(fallback, nowMs);
    }
  };
}
