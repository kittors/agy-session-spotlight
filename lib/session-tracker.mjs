import { closeSync, existsSync, openSync, readdirSync, readSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { StringDecoder } from 'node:string_decoder';
import { requestLocalJson } from './http-client.mjs';
import { createTelemetryReader } from './telemetry.mjs';

const VALID_ID_RE = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,127}$/;
const STALE_RUNNING_FALLBACK_MS = 10 * 60 * 1000;
const BG_TASK_ACTIVE_WINDOW_MS = 2 * 60 * 60 * 1000;
const API_STICKY_CACHE_MS = 12 * 1000;
const API_ACTIVE_TTL_MS = 3 * 1000;
const API_IDLE_TTL_MS = 8 * 1000;
const API_ERROR_BACKOFF_BASE_MS = 6 * 1000;
const API_ERROR_BACKOFF_MAX_MS = 30 * 1000;
const SNAPSHOT_ACTIVE_TTL_MS = 2 * 1000;
const SNAPSHOT_IDLE_TTL_MS = 4500;
const BRAIN_SCAN_CACHE_TTL_MS = 15 * 1000;
const RECENT_TRANSCRIPT_LIMIT = 15;
const IDLE_DB_WARMUP_PER_TICK = 1;
const IDLE_DB_WARMUP_LIMIT = 12;
const COMPLETED_RETENTION_MS = 30 * 60 * 1000;
const CHUNK_READ_SIZE = 64 * 1024;
const MAX_REMAINDER_CHARS = 512 * 1024;
const SHARED_READ_BUF = Buffer.allocUnsafe(CHUNK_READ_SIZE);

const BG_TASK_START_RE = /Tool is running as a background task with task id:\s*([^\s\r\n]+)/i;
const BG_TASK_END_RE = /Task(?:\s+id)?\s+"([^"]+)"\s+(?:finished|completed|was canceled|was cancelled|canceled|cancelled|exited|failed)/gi;
const BG_STILL_RUNNING_RE = /Background command is still running after/i;
const SYSTEM_SENDER_RE = /\bsender=([^\s\]]+)/g;
const SERVER_RESTART_STOP_RE = /All your (?:subagents and )?background tasks have been stopped/i;
const SUBAGENT_START_RE = /Created the following subagent:[\s\S]*?"conversationId"\s*:\s*"([^"]+)"/i;
const SUBAGENT_END_RE = /sender=([a-zA-Z0-9_-]+)[\s\S]*?(?:COMPLETED|TASK_COMPLETED|FAILED|CANCELLED|STOPPED)/i;
const SUBAGENT_ERROR_ID_RE = /\bsubagent\b[\s\S]*?\bwith id\s+"([a-zA-Z0-9_-]+)"[\s\S]*?(?:encountered an error|stopped|failed|killed|canceled|cancelled)/gi;
const SUBAGENT_NO_LOG_GRACE_MS = 15 * 1000;

export function getAppDataDir(env = process.env) {
  return env.ANTIGRAVITY_APP_DATA_DIR || join(homedir(), '.gemini', 'antigravity');
}

export function getTranscriptPath(conversationId, appDataDir = getAppDataDir()) {
  return join(appDataDir, 'brain', conversationId, '.system_generated', 'logs', 'transcript.jsonl');
}

function parseIsoMs(value) {
  if (typeof value !== 'string' || !value.trim()) return null;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function extractPromptText(rawContent) {
  const text = typeof rawContent === 'string' ? rawContent : '';
  const match = text.match(/<USER_REQUEST>([\s\S]*?)<\/USER_REQUEST>/);
  return (match ? match[1] : text).replace(/\s+/g, ' ').trim();
}

function cleanAssistantText(rawContent) {
  if (typeof rawContent !== 'string') return '';
  return rawContent
    .replace(/```[\s\S]*?```/g, '[code]')
    .replace(/[#>*_`]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function describeToolCall(call, lang = 'zh-CN') {
  const name = String(call?.name || '').trim();
  const isZh = lang !== 'en';
  if (!name) return isZh ? '执行工具' : 'Running tool';
  if (/run_command|command_status|run_checks/.test(name)) return isZh ? '运行终端命令' : 'Running command';
  if (/read_file|read_slices|quick_outline/.test(name)) return isZh ? '读取代码文件' : 'Reading files';
  if (/edit_file|write_file|apply_edits/.test(name)) return isZh ? '修改代码文件' : 'Editing files';
  if (/search|grep|find|glob/.test(name)) return isZh ? '检索代码库' : 'Searching codebase';
  if (/browser|subagent|workflow/.test(name)) return isZh ? '协作子任务处理中' : 'Running subagent';
  return isZh ? `调用 ${name}` : `Calling ${name}`;
}

function extractGenericStepTimes(content) {
  if (typeof content !== 'string' || !content) return { createdMs: null, completedMs: null };
  const createdMatch = content.match(/^Created At:\s*([^\r\n]+)/m);
  const completedMatch = content.match(/^Completed At:\s*([^\r\n]+)/m);
  return {
    createdMs: createdMatch ? parseIsoMs(createdMatch[1]) : null,
    completedMs: completedMatch ? parseIsoMs(completedMatch[1]) : null
  };
}

function createTranscriptState() {
  return {
    firstPromptTitle: '',
    turnCount: 0,
    completedDurationSumMs: 0,
    currentTurn: null,
    lastModel: '',
    lastEventMs: null,
    remainder: '',
    inputTokens: 0,
    cacheReadTokens: 0,
    outputTokens: 0,
    requestCount: 0,
    daemonStepIndices: new Set(),
    subagentCallStepIndices: new Set(),
    pendingAskSteps: new Map(), // resultStepIndex -> { startedAtMs, turnNumber }
    activeBgTasks: new Map(),   // taskId -> { startedAtMs, turnNumber }
    activeSubagents: new Map()  // subId -> { startedAtMs, turnNumber }
  };
}

function pruneOldStepIndices(set, currentStepIndex) {
  if (!Number.isInteger(currentStepIndex) || set.size <= 32) return;
  const threshold = currentStepIndex - 128;
  for (const idx of set) {
    if (idx < threshold) set.delete(idx);
  }
}

function isDaemonToolArg(call) {
  const raw = call?.args?.IsDaemon;
  if (raw === true) return true;
  if (typeof raw === 'string' && raw.trim().toLowerCase() === 'true') return true;
  // 循环 cron 调度任务属于常驻后台任务，不视作阻塞当前会话的活跃执行
  if (call?.name === 'schedule' && call?.args?.CronExpression) return true;
  return false;
}

function trackBackgroundLifecycle(state, step, stepCreatedMs, fallbackMs, currentTurnNumber) {
  const content = typeof step.content === 'string' ? step.content : '';
  if (!content) return;

  if (step.type === 'SYSTEM_MESSAGE' && SERVER_RESTART_STOP_RE.test(content)) {
    state.activeBgTasks.clear();
    state.activeSubagents.clear();
    return;
  }

  // 仅在真实运行中的 GENERIC 工具步骤且非 IsDaemon 常驻服务时登记后台任务
  if (step.type === 'GENERIC' && step.status === 'RUNNING') {
    const isDaemon = state.daemonStepIndices.has(step.step_index);
    if (isDaemon) {
      state.daemonStepIndices.delete(step.step_index);
    } else {
      const startMatch = content.match(BG_TASK_START_RE);
      if (startMatch) {
        const taskId = startMatch[1].trim();
        if (taskId) {
          state.activeBgTasks.set(taskId, {
            startedAtMs: stepCreatedMs ?? fallbackMs,
            turnNumber: currentTurnNumber
          });
        }
      }
    }
  }

  // 仅在 invoke_subagent 对应的 GENERIC 结果步骤登记子代理
  if (step.type === 'GENERIC' && state.subagentCallStepIndices.has(step.step_index)) {
    state.subagentCallStepIndices.delete(step.step_index);
    const subStartMatch = content.match(SUBAGENT_START_RE);
    if (subStartMatch) {
      const subId = subStartMatch[1].trim();
      if (subId) {
        state.activeSubagents.set(subId, {
          startedAtMs: stepCreatedMs ?? fallbackMs,
          turnNumber: currentTurnNumber
        });
      }
    }
  }

  // 检测后台任务完成/取消回执（SYSTEM_MESSAGE 或 manage_task kill 返回）
  if (step.type === 'SYSTEM_MESSAGE' || (step.type === 'GENERIC' && /was canceled|cancelled/i.test(content))) {
    BG_TASK_END_RE.lastIndex = 0;
    let endMatch;
    while ((endMatch = BG_TASK_END_RE.exec(content)) !== null) {
      const taskId = endMatch[1].trim();
      if (taskId) state.activeBgTasks.delete(taskId);
    }
  }

  // 一次性定时器（schedule）、后台任务或任意子代理发回系统消息回执时清理活跃登记；
  // 排除 "Background command is still running after ..." 运行中进度提醒，同时捕获 sender=system 的子代理报错终止通知
  if (step.type === 'SYSTEM_MESSAGE') {
    const isStillRunningNotice = BG_STILL_RUNNING_RE.test(content);
    SYSTEM_SENDER_RE.lastIndex = 0;
    let senderMatch;
    while ((senderMatch = SYSTEM_SENDER_RE.exec(content)) !== null) {
      const senderId = senderMatch[1].trim();
      if (!senderId) continue;
      if (state.activeBgTasks.has(senderId)) {
        if (isStillRunningNotice) {
          const prev = state.activeBgTasks.get(senderId);
          state.activeBgTasks.set(senderId, {
            ...prev,
            lastHeartbeatMs: stepCreatedMs ?? fallbackMs
          });
        } else {
          state.activeBgTasks.delete(senderId);
        }
      }
      if (state.activeSubagents.has(senderId)) {
        state.activeSubagents.delete(senderId);
      }
    }

    SUBAGENT_ERROR_ID_RE.lastIndex = 0;
    let errSubMatch;
    while ((errSubMatch = SUBAGENT_ERROR_ID_RE.exec(content)) !== null) {
      const subId = errSubMatch[1].trim();
      if (subId) state.activeSubagents.delete(subId);
    }

    const subEndMatch = content.match(SUBAGENT_END_RE);
    if (subEndMatch) {
      state.activeSubagents.delete(subEndMatch[1].trim());
    }
  }
}

function applyStepToState(state, step, { fallbackMs, lang }) {
  const stepCreatedMs = parseIsoMs(step.created_at);
  if (stepCreatedMs !== null && (state.lastEventMs === null || stepCreatedMs > state.lastEventMs)) {
    state.lastEventMs = stepCreatedMs;
  }

  if (Number.isInteger(step.step_index)) {
    pruneOldStepIndices(state.daemonStepIndices, step.step_index);
    pruneOldStepIndices(state.subagentCallStepIndices, step.step_index);
  }

  let currentTurn = state.currentTurn;
  trackBackgroundLifecycle(state, step, stepCreatedMs, fallbackMs, currentTurn?.turnNumber || 0);

  if (step.type === 'USER_INPUT') {
    const content = typeof step.content === 'string' ? step.content : '';
    if (/^Error: The stream was interrupted/i.test(content)) return;

    if (currentTurn) {
      if (currentTurn.status === 'running') {
        currentTurn.status = 'complete';
        currentTurn.completedAtMs = currentTurn.lastActivityAtMs || stepCreatedMs || currentTurn.startedAtMs;
      }
      if (
        currentTurn.status !== 'running' &&
        currentTurn.startedAtMs !== null &&
        currentTurn.completedAtMs !== null &&
        currentTurn.completedAtMs >= currentTurn.startedAtMs
      ) {
        state.completedDurationSumMs += (currentTurn.completedAtMs - currentTurn.startedAtMs);
      }
    }

    const prompt = extractPromptText(content);
    const promptTitle = prompt.slice(0, 120);
    if (state.turnCount === 0) {
      state.firstPromptTitle = promptTitle;
    }
    state.turnCount++;
    const startedAtMs = stepCreatedMs ?? fallbackMs;
    currentTurn = {
      turnNumber: state.turnCount,
      promptTitle,
      startedAtMs,
      completedAtMs: null,
      lastActivityAtMs: startedAtMs,
      waitingPausedMs: 0,
      toolCalls: 0,
      lastStage: lang === 'en' ? 'Thinking & planning' : '正在思考与规划',
      assistantPreview: '',
      model: state.lastModel,
      status: 'running'
    };
    state.pendingAskSteps.clear();
    state.currentTurn = currentTurn;
    return;
  }

  if (!currentTurn) return;

  if (stepCreatedMs !== null && stepCreatedMs > (currentTurn.lastActivityAtMs || 0)) {
    currentTurn.lastActivityAtMs = stepCreatedMs;
  }

  if (step.type === 'PLANNER_RESPONSE') {
    if (typeof step.model === 'string' && step.model.trim()) {
      state.lastModel = step.model.trim();
      currentTurn.model = state.lastModel;
    }

    const inTok = Number(step.input_tokens);
    const cacheTok = Number(step.cache_read_tokens);
    const outTok = Number(step.output_tokens);
    if (Number.isFinite(inTok) && inTok > 0) state.inputTokens += inTok;
    if (Number.isFinite(cacheTok) && cacheTok > 0) state.cacheReadTokens += cacheTok;
    if (Number.isFinite(outTok) && outTok > 0) state.outputTokens += outTok;
    if ((inTok > 0 || cacheTok > 0 || outTok > 0)) state.requestCount++;

    const calls = Array.isArray(step.tool_calls) ? step.tool_calls : [];
    const preview = cleanAssistantText(step.content);
    if (preview) {
      currentTurn.assistantPreview = preview.slice(0, 220);
    }

    if (calls.length > 0) {
      if (Number.isInteger(step.step_index)) {
        for (let idx = 0; idx < calls.length; idx++) {
          const call = calls[idx];
          const resultStepIndex = step.step_index + 1 + idx;
          if (isDaemonToolArg(call)) {
            state.daemonStepIndices.add(resultStepIndex);
          }
          if (call?.name === 'invoke_subagent') {
            state.subagentCallStepIndices.add(resultStepIndex);
          }
          if (call?.name === 'manage_subagents') {
            if (call?.args?.Action === 'kill_all') {
              state.activeSubagents.clear();
            } else if (call?.args?.Action === 'kill' && Array.isArray(call?.args?.ConversationIds)) {
              for (const subId of call.args.ConversationIds) {
                if (typeof subId === 'string' && subId.trim()) {
                  state.activeSubagents.delete(subId.trim());
                }
              }
            }
          }
          if (call?.name === 'ask_question') {
            state.pendingAskSteps.set(resultStepIndex, {
              startedAtMs: stepCreatedMs ?? fallbackMs,
              turnNumber: currentTurn.turnNumber
            });
          }
        }
      }
      currentTurn.toolCalls += calls.length;
      currentTurn.lastStage = calls.some(c => c?.name === 'ask_question')
        ? (lang === 'en' ? 'Waiting for your reply' : '等待用户输入回答')
        : describeToolCall(calls[calls.length - 1], lang);
      // 只要继续发起工具调用，就一定仍在执行中，清空之前可能暂记的完成时间
      currentTurn.status = 'running';
      currentTurn.completedAtMs = null;
      return;
    }

    if (step.status === 'DONE' && preview) {
      currentTurn.status = 'complete';
      currentTurn.completedAtMs = Math.max(
        stepCreatedMs || 0,
        currentTurn.lastActivityAtMs || 0,
        currentTurn.startedAtMs || 0
      );
    }
    return;
  }

  if (step.type === 'GENERIC') {
    const { createdMs, completedMs } = extractGenericStepTimes(step.content);
    const latest = Math.max(createdMs || 0, completedMs || 0, stepCreatedMs || 0);
    if (latest > (currentTurn.lastActivityAtMs || 0)) {
      currentTurn.lastActivityAtMs = latest;
    }
    // 当 ask_question 的结果步骤落盘完成时，记录并累加本轮“等待用户输入”的暂停时长，以便后续执行时长精准扣减
    if (state.pendingAskSteps.has(step.step_index) && step.status === 'DONE') {
      const pending = state.pendingAskSteps.get(step.step_index);
      state.pendingAskSteps.delete(step.step_index);
      const waitStart = createdMs ?? pending?.startedAtMs ?? stepCreatedMs;
      const waitEnd = completedMs ?? latest;
      if (Number.isFinite(waitStart) && Number.isFinite(waitEnd) && waitEnd > waitStart) {
        currentTurn.waitingPausedMs = (currentTurn.waitingPausedMs || 0) + (waitEnd - waitStart);
      }
    }
    // 正在运行的工具步骤出现时确保状态仍为 running
    if (step.status === 'RUNNING') {
      currentTurn.status = 'running';
      currentTurn.completedAtMs = null;
    }
    return;
  }

  if (step.type === 'ERROR_MESSAGE') {
    currentTurn.status = 'error';
    currentTurn.completedAtMs = Math.max(
      stepCreatedMs || 0,
      currentTurn.lastActivityAtMs || 0,
      currentTurn.startedAtMs || 0
    );
  }
}

function parseLineIntoState(state, rawLine, { fallbackMs, lang }) {
  const trimmed = rawLine.trim();
  if (!trimmed) return;
  let step;
  try {
    step = JSON.parse(trimmed);
  } catch {
    return;
  }
  applyStepToState(state, step, { fallbackMs, lang });
}

function feedTranscriptChunk(state, chunkText, { fallbackMs, lang, flush = false }) {
  const incoming = String(chunkText || '');
  const combined = state.remainder ? (state.remainder + incoming) : incoming;
  let start = 0;
  let nl = combined.indexOf('\n', start);
  while (nl !== -1) {
    parseLineIntoState(state, combined.slice(start, nl), { fallbackMs, lang });
    start = nl + 1;
    nl = combined.indexOf('\n', start);
  }
  const tail = combined.slice(start);
  if (flush) {
    if (tail) parseLineIntoState(state, tail, { fallbackMs, lang });
    state.remainder = '';
  } else {
    state.remainder = tail.length <= MAX_REMAINDER_CHARS ? tail : '';
  }
}

function feedTranscriptFileRange(state, filePath, startOffset, length, { fallbackMs, lang }) {
  if (length <= 0) return;
  const fd = openSync(filePath, 'r');
  const decoder = new StringDecoder('utf8');
  let offset = startOffset;
  let remaining = length;
  try {
    while (remaining > 0) {
      const toRead = Math.min(CHUNK_READ_SIZE, remaining);
      const n = readSync(fd, SHARED_READ_BUF, 0, toRead, offset);
      if (n <= 0) break;
      offset += n;
      remaining -= n;
      const chunk = decoder.write(SHARED_READ_BUF.subarray(0, n));
      if (chunk) feedTranscriptChunk(state, chunk, { fallbackMs, lang, flush: false });
    }
    const tail = decoder.end();
    if (tail) feedTranscriptChunk(state, tail, { fallbackMs, lang, flush: false });
  } finally {
    closeSync(fd);
  }
}

function getTaskLogMtimeMs(appDataDir, conversationId, taskId) {
  if (!appDataDir || !conversationId || !taskId) return null;
  const suffix = String(taskId).split('/').pop();
  if (!suffix || !/^[a-zA-Z0-9_-]+$/.test(suffix)) return null;
  const logPath = join(appDataDir, 'brain', conversationId, '.system_generated', 'tasks', `${suffix}.log`);
  try {
    return statSync(logPath).mtimeMs;
  } catch {
    return null;
  }
}

function inspectSubagentTranscript(appDataDir, subId) {
  if (!appDataDir || !subId || !VALID_ID_RE.test(subId)) {
    return { exists: false, mtimeMs: null, finished: false };
  }
  const tPath = getTranscriptPath(subId, appDataDir);
  try {
    const st = statSync(tPath);
    let finished = false;
    if (st.size > 0) {
      const readLen = Math.min(st.size, 4096);
      const tail = readFileSliceUtf8(tPath, st.size - readLen, readLen);
      const lines = tail.split('\n').map(l => l.trim()).filter(Boolean);
      for (let i = lines.length - 1; i >= 0; i--) {
        try {
          const step = JSON.parse(lines[i]);
          if (step?.type === 'PLANNER_RESPONSE' && step.status === 'DONE') {
            const calls = Array.isArray(step.tool_calls) ? step.tool_calls : [];
            if (calls.length === 0) finished = true;
          }
          break;
        } catch {}
      }
    }
    return { exists: true, mtimeMs: st.mtimeMs, finished };
  } catch {
    return { exists: false, mtimeMs: null, finished: false };
  }
}

function finalizeTranscriptState(state, { fileMtimeMs = null, nowMs = Date.now(), appDataDir = '', conversationId = '', lang = 'zh-CN', apiMap = null } = {}) {
  const lastTurn = state.currentTurn;
  let currentTurnDurationMs = null;
  if (
    lastTurn &&
    lastTurn.status !== 'running' &&
    lastTurn.startedAtMs !== null &&
    lastTurn.completedAtMs !== null &&
    lastTurn.completedAtMs >= lastTurn.startedAtMs
  ) {
    currentTurnDurationMs = lastTurn.completedAtMs - lastTurn.startedAtMs;
  }
  let totalCompletedDurationMs = state.completedDurationSumMs + (currentTurnDurationMs || 0);

  // 评估仍在活跃窗口内的未完成后台任务与子代理
  let activeBgTaskCount = 0;
  let latestBgActivityMs = 0;
  for (const [taskId, meta] of state.activeBgTasks.entries()) {
    const logMtime = getTaskLogMtimeMs(appDataDir, conversationId, taskId);
    const refMs = Math.max(Number(logMtime) || 0, Number(meta?.lastHeartbeatMs) || 0, Number(meta?.startedAtMs) || 0);
    if (refMs > 0 && nowMs - refMs <= BG_TASK_ACTIVE_WINDOW_MS) {
      activeBgTaskCount++;
      if (refMs > latestBgActivityMs) latestBgActivityMs = refMs;
    }
  }

  let activeSubagentCount = 0;
  for (const [subId, meta] of state.activeSubagents.entries()) {
    const startedMs = Number(meta?.startedAtMs) || 0;
    const subApiState = apiMap?.get?.(subId)?.state?.runState || '';
    if (subApiState === 'RUN_STATE_IDLE') {
      continue;
    }
    if (appDataDir) {
      const subInfo = inspectSubagentTranscript(appDataDir, subId);
      if (!subInfo.exists) {
        // 超过 15 秒仍无任何子代理日志落盘（如启动即 404/失败），判定未启动成功不再锁死父会话
        if (startedMs > 0 && nowMs - startedMs > SUBAGENT_NO_LOG_GRACE_MS) {
          continue;
        }
      } else {
        if (subInfo.finished) continue;
        if (subInfo.mtimeMs !== null && nowMs - subInfo.mtimeMs > STALE_RUNNING_FALLBACK_MS) {
          continue;
        }
        const refMs = Math.max(Number(subInfo.mtimeMs) || 0, startedMs);
        if (refMs > 0 && nowMs - refMs <= BG_TASK_ACTIVE_WINDOW_MS) {
          activeSubagentCount++;
          if (refMs > latestBgActivityMs) latestBgActivityMs = refMs;
        }
        continue;
      }
    }
    if (startedMs > 0 && nowMs - startedMs <= BG_TASK_ACTIVE_WINDOW_MS) {
      activeSubagentCount++;
      if (startedMs > latestBgActivityMs) latestBgActivityMs = startedMs;
    }
  }

  const effectiveUpdatedAtMs = Math.max(
    Number(fileMtimeMs) || 0,
    Number(lastTurn?.completedAtMs) || 0,
    Number(lastTurn?.lastActivityAtMs) || 0,
    Number(state.lastEventMs) || 0,
    latestBgActivityMs
  ) || null;

  let lastTurnDurationMs = currentTurnDurationMs;
  let lastTurnCompletedAtMs = lastTurn?.completedAtMs ?? null;
  if (lastTurn && lastTurn.status === 'complete' && activeBgTaskCount === 0 && activeSubagentCount === 0 && fileMtimeMs && lastTurn.startedAtMs) {
    const mtimeElapsed = fileMtimeMs - lastTurn.startedAtMs;
    const recordedElapsed = lastTurnDurationMs ?? 0;
    if (
      mtimeElapsed > recordedElapsed &&
      mtimeElapsed <= 2 * 60 * 60 * 1000 &&
      (fileMtimeMs - (lastTurn.completedAtMs || lastTurn.startedAtMs)) < 15 * 60 * 1000
    ) {
      lastTurnCompletedAtMs = fileMtimeMs;
      lastTurnDurationMs = mtimeElapsed;
      totalCompletedDurationMs = Math.max(0, totalCompletedDurationMs - recordedElapsed + mtimeElapsed);
    }
  }

  const mainInferredRunning = Boolean(
    lastTurn &&
    lastTurn.status === 'running' &&
    effectiveUpdatedAtMs !== null &&
    nowMs - effectiveUpdatedAtMs <= STALE_RUNNING_FALLBACK_MS
  );
  const hasActiveBackground = activeBgTaskCount > 0 || activeSubagentCount > 0;

  // 若本轮存在尚未完成结果落盘的 ask_question 调用，则判定为待询问暂停态
  let pendingAskSinceMs = null;
  if (lastTurn && state.pendingAskSteps.size > 0) {
    for (const meta of state.pendingAskSteps.values()) {
      if (meta.turnNumber === lastTurn.turnNumber && Number.isFinite(meta.startedAtMs)) {
        if (pendingAskSinceMs === null || meta.startedAtMs < pendingAskSinceMs) {
          pendingAskSinceMs = meta.startedAtMs;
        }
      }
    }
  }

  const inferredRunning = mainInferredRunning || hasActiveBackground || pendingAskSinceMs !== null;

  const isZh = lang !== 'en';
  let currentStage = lastTurn?.lastStage || '';
  if (pendingAskSinceMs !== null) {
    currentStage = isZh ? '等待用户输入回答' : 'Waiting for your reply';
  } else if (!mainInferredRunning && activeBgTaskCount > 0) {
    currentStage = isZh
      ? `等待后台任务完成 (${activeBgTaskCount})`
      : `Waiting for background task (${activeBgTaskCount})`;
  } else if (!mainInferredRunning && activeSubagentCount > 0) {
    currentStage = isZh
      ? `等待子任务完成 (${activeSubagentCount})`
      : `Waiting for subagent (${activeSubagentCount})`;
  }

  const waitingPausedMs = Math.max(0, Number(lastTurn?.waitingPausedMs) || 0);
  if (lastTurn && lastTurn.status === 'complete' && lastTurnDurationMs !== null && waitingPausedMs > 0) {
    lastTurnDurationMs = Math.max(0, lastTurnDurationMs - waitingPausedMs);
  }

  return {
    firstPromptTitle: state.firstPromptTitle || '',
    turnCount: state.turnCount,
    currentTurnNumber: lastTurn?.turnNumber || 0,
    currentTurnToolCalls: lastTurn?.toolCalls || 0,
    currentStage,
    model: lastTurn?.model || state.lastModel || '',
    promptTitle: lastTurn?.promptTitle || '',
    assistantPreview: lastTurn?.assistantPreview || '',
    lastTurnStartedAtMs: lastTurn?.startedAtMs ?? null,
    lastTurnCompletedAtMs: hasActiveBackground || pendingAskSinceMs !== null ? null : lastTurnCompletedAtMs,
    lastTurnDurationMs: hasActiveBackground || pendingAskSinceMs !== null ? null : lastTurnDurationMs,
    totalTaskDurationMs: totalCompletedDurationMs,
    waitingPausedMs,
    pendingAskSinceMs,
    activeBgTaskCount,
    activeSubagentCount,
    inferredRunning,
    updatedAtMs: effectiveUpdatedAtMs,
    transcriptUsage: {
      model: lastTurn?.model || state.lastModel || '',
      inputTokens: state.inputTokens,
      cacheReadTokens: state.cacheReadTokens,
      outputTokens: state.outputTokens,
      requestCount: state.requestCount
    }
  };
}

/**
 * 解析完整 transcript.jsonl 文本，还原每轮任务的起止时间、工具调用次数与耗时。
 */
export function parseTranscriptText(text, { fileMtimeMs = null, nowMs = Date.now(), lang = 'zh-CN' } = {}) {
  const state = createTranscriptState();
  feedTranscriptChunk(state, text, { fallbackMs: fileMtimeMs ?? nowMs, lang, flush: true });
  return finalizeTranscriptState(state, { fileMtimeMs, nowMs, lang });
}

function readFileSliceUtf8(filePath, startOffset, length) {
  if (length <= 0) return '';
  const fd = openSync(filePath, 'r');
  try {
    const buf = length <= CHUNK_READ_SIZE ? SHARED_READ_BUF : Buffer.allocUnsafe(length);
    let totalRead = 0;
    while (totalRead < length) {
      const n = readSync(fd, buf, totalRead, length - totalRead, startOffset + totalRead);
      if (n <= 0) break;
      totalRead += n;
    }
    return buf.subarray(0, totalRead).toString('utf8');
  } finally {
    closeSync(fd);
  }
}

/**
 * 调用 Antigravity 官方本地 ConversationService/ListConversations 获取实时会话状态。
 */
export async function fetchOfficialConversations({
  lsAddress = process.env.ANTIGRAVITY_LS_ADDRESS || '',
  csrfToken = process.env.ANTIGRAVITY_CSRF_TOKEN || '',
  pageSize = 50,
  timeoutMs = 4500,
  fetchImpl = null
} = {}) {
  if (!lsAddress || !csrfToken) {
    return { available: false, conversations: [] };
  }
  const url = `http://${lsAddress}/product.v1.ConversationService/ListConversations`;
  const headers = {
    'Content-Type': 'application/json',
    'Connect-Protocol-Version': '1',
    'x-antigravity-csrf-token': csrfToken
  };
  const body = JSON.stringify({ pageSize, includeArchived: false });

  // 默认走原生 node:http keep-alive 客户端，彻底规避 Electron 内置 undici fetch 的 PartitionAlloc 线性内存滞留
  if (typeof fetchImpl !== 'function') {
    const res = await requestLocalJson({ url, method: 'POST', headers, body, timeoutMs });
    if (!res.ok) return { available: false, conversations: [] };
    const list = Array.isArray(res.data?.conversations) ? res.data.conversations : [];
    return { available: true, conversations: list };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetchImpl(url, {
      method: 'POST',
      headers,
      body,
      signal: controller.signal
    });
    if (!res.ok) {
      try { await res.body?.cancel?.(); } catch {}
      return { available: false, conversations: [] };
    }
    const data = await res.json();
    const list = Array.isArray(data?.conversations) ? data.conversations : [];
    return { available: true, conversations: list };
  } catch {
    return { available: false, conversations: [] };
  } finally {
    clearTimeout(timer);
  }
}

export function createSessionTracker({
  appDataDir = getAppDataDir(),
  env = process.env,
  fetchImpl = null,
  maxSessions = 50,
  apiActiveTtlMs = API_ACTIVE_TTL_MS,
  apiIdleTtlMs = API_IDLE_TTL_MS,
  snapshotActiveTtlMs = SNAPSHOT_ACTIVE_TTL_MS,
  snapshotIdleTtlMs = SNAPSHOT_IDLE_TTL_MS
} = {}) {
  // 按 (id, lang) 缓存增量解析状态：单条状态为 O(1) 紧凑对象 (~1.5KB)，上限须大于活跃窗口避免 LRU 雪崩重读大日志
  const transcriptCache = new Map();
  const telemetryReader = createTelemetryReader({ appDataDir, maxCache: Math.max(64, maxSessions + 16) });
  const prevActiveSessions = new Map(); // id -> { startedAtMs, lastStatus }
  const completedRecords = new Map();   // id -> { completedAtMs, durationMs }
  const priorityTelemetryIds = new Set(); // 前端悬停按需请求的会话 ID
  let lastGoodApi = { fetchedAtMs: 0, conversations: [], hadActive: false };
  let apiFetchState = { lastAttemptMs: 0, consecutiveFailures: 0, nextRetryMs: 0 };
  let brainScanCache = { scannedAtMs: 0, dirMtimeMs: -1, entries: [] };
  const snapshotCacheByKey = new Map();   // key -> { cachedAtMs, hasActive, data }
  const inFlightByKey = new Map();        // key -> Promise

  function readTranscriptIncremental(conversationId, nowMs, lang, apiMap = null) {
    const filePath = getTranscriptPath(conversationId, appDataDir);
    if (!existsSync(filePath)) return null;
    let stat;
    try {
      stat = statSync(filePath);
    } catch {
      return null;
    }

    const cacheKey = `${conversationId}\0${lang}`;
    let entry = transcriptCache.get(cacheKey);

    if (entry && entry.size === stat.size && entry.mtimeMs === stat.mtimeMs) {
      return finalizeTranscriptState(entry.state, {
        fileMtimeMs: stat.mtimeMs,
        nowMs,
        appDataDir,
        conversationId,
        lang,
        apiMap
      });
    }

    try {
      if (!entry || stat.size < entry.byteOffset) {
        const state = createTranscriptState();
        feedTranscriptFileRange(state, filePath, 0, stat.size, { fallbackMs: stat.mtimeMs ?? nowMs, lang });
        entry = { state, byteOffset: stat.size, size: stat.size, mtimeMs: stat.mtimeMs };
      } else if (stat.size > entry.byteOffset) {
        feedTranscriptFileRange(
          entry.state,
          filePath,
          entry.byteOffset,
          stat.size - entry.byteOffset,
          { fallbackMs: stat.mtimeMs ?? nowMs, lang }
        );
        entry.byteOffset = stat.size;
        entry.size = stat.size;
        entry.mtimeMs = stat.mtimeMs;
      } else {
        entry.mtimeMs = stat.mtimeMs;
      }

      // 保持最近使用的键在尾部，上限须大于单轮扫描上限避免 LRU 缓存雪崩
      transcriptCache.delete(cacheKey);
      transcriptCache.set(cacheKey, entry);
      const maxEntries = Math.max(64, maxSessions + 16);
      while (transcriptCache.size > maxEntries) {
        transcriptCache.delete(transcriptCache.keys().next().value);
      }

      return finalizeTranscriptState(entry.state, {
        fileMtimeMs: stat.mtimeMs,
        nowMs,
        appDataDir,
        conversationId,
        lang,
        apiMap
      });
    } catch {
      return null;
    }
  }

  function listLocalConversationEntries(nowMs, useCache) {
    const brainDir = join(appDataDir, 'brain');
    if (!existsSync(brainDir)) return [];
    let dirMtimeMs = -1;
    try {
      dirMtimeMs = statSync(brainDir).mtimeMs;
    } catch {}

    if (
      useCache &&
      brainScanCache.scannedAtMs > 0 &&
      brainScanCache.dirMtimeMs === dirMtimeMs &&
      nowMs - brainScanCache.scannedAtMs < BRAIN_SCAN_CACHE_TTL_MS
    ) {
      return brainScanCache.entries;
    }

    const results = [];
    let entries = [];
    try {
      entries = readdirSync(brainDir, { withFileTypes: true });
    } catch {
      return [];
    }
    for (const entry of entries) {
      if (!entry.isDirectory() || !VALID_ID_RE.test(entry.name)) continue;
      const tPath = getTranscriptPath(entry.name, appDataDir);
      try {
        const st = statSync(tPath);
        results.push({ id: entry.name, mtimeMs: st.mtimeMs });
      } catch {}
    }
    results.sort((a, b) => b.mtimeMs - a.mtimeMs);
    const sliced = results.slice(0, maxSessions);
    brainScanCache = { scannedAtMs: nowMs, dirMtimeMs, entries: sliced };
    return sliced;
  }

  async function resolveOfficialConversations(nowMs, forceApi = false) {
    const hasFreshCache = lastGoodApi.fetchedAtMs > 0;
    const ttlMs = lastGoodApi.hadActive ? apiActiveTtlMs : apiIdleTtlMs;

    if (!forceApi && hasFreshCache && nowMs - lastGoodApi.fetchedAtMs < ttlMs) {
      return { available: true, conversations: lastGoodApi.conversations };
    }

    // 连续失败指数退避，防止 language_server 繁忙或不可用时持续重试加剧负载
    if (!forceApi && apiFetchState.nextRetryMs > 0 && nowMs < apiFetchState.nextRetryMs) {
      if (hasFreshCache && nowMs - lastGoodApi.fetchedAtMs <= API_STICKY_CACHE_MS) {
        return { available: true, conversations: lastGoodApi.conversations };
      }
      return { available: false, conversations: [] };
    }

    apiFetchState.lastAttemptMs = nowMs;
    const apiResult = await fetchOfficialConversations({
      lsAddress: env.ANTIGRAVITY_LS_ADDRESS || '',
      csrfToken: env.ANTIGRAVITY_CSRF_TOKEN || '',
      pageSize: Math.min(50, maxSessions),
      fetchImpl
    });

    if (apiResult.available) {
      const hadActive = apiResult.conversations.some(c => {
        const rs = c?.state?.runState || '';
        return rs === 'RUN_STATE_RUNNING' || rs === 'RUN_STATE_CANCELLING';
      });
      lastGoodApi = { fetchedAtMs: nowMs, conversations: apiResult.conversations, hadActive };
      apiFetchState = { lastAttemptMs: nowMs, consecutiveFailures: 0, nextRetryMs: 0 };
      return apiResult;
    }

    apiFetchState.consecutiveFailures++;
    const backoffMs = Math.min(
      API_ERROR_BACKOFF_MAX_MS,
      API_ERROR_BACKOFF_BASE_MS * (2 ** Math.max(0, apiFetchState.consecutiveFailures - 1))
    );
    apiFetchState.nextRetryMs = nowMs + backoffMs;

    if (hasFreshCache && nowMs - lastGoodApi.fetchedAtMs <= API_STICKY_CACHE_MS) {
      // 偶发请求抖动时短期沿用上次有效官方状态，避免运行态闪断
      return { available: true, conversations: lastGoodApi.conversations };
    }
    return { available: false, conversations: [] };
  }

  async function computeSnapshot({ nowMs = Date.now(), lang = 'zh-CN', useApi = true, forceApi = false } = {}) {
    let apiResult = { available: false, conversations: [] };
    if (useApi) {
      apiResult = await resolveOfficialConversations(nowMs, forceApi);
    }

    const apiMap = new Map();
    for (const conv of apiResult.conversations) {
      if (conv?.id && VALID_ID_RE.test(conv.id)) {
        apiMap.set(conv.id, conv);
      }
    }

    // 官方 API 可用时以官方主会话列表为准，避免把 brain/ 下大量子代理目录当主会话反复读盘、开库并触发 LRU 缓存雪崩；
    // 仅在离线/API 不可用时回退扫描本地 brain/ 目录。
    const allIds = apiResult.available
      ? new Set([
          ...apiMap.keys(),
          ...completedRecords.keys(),
          ...prevActiveSessions.keys(),
          ...priorityTelemetryIds
        ])
      : new Set(listLocalConversationEntries(nowMs, useApi).map(e => e.id));
    const sessions = [];
    let idleDbWarmups = 0;
    let idleOrderIndex = 0;
    let visitIndex = 0;

    for (const id of allIds) {
      const apiConv = apiMap.get(id) || null;
      const apiRunState = apiConv?.state?.runState || '';
      const apiUpdateMs = parseIsoMs(apiConv?.state?.updateTime);
      const apiCreateMs = parseIsoMs(apiConv?.metadata?.createTime);
      const isPriority = priorityTelemetryIds.has(id);
      if (isPriority) priorityTelemetryIds.delete(id);
      const isCompletedPending = completedRecords.has(id);
      const cacheKey = `${id}\0${lang}`;
      const isRecentlyUpdated = apiUpdateMs === null || (nowMs - apiUpdateMs <= BG_TASK_ACTIVE_WINDOW_MS);
      const needsTranscript =
        !apiConv ||
        apiRunState !== 'RUN_STATE_IDLE' ||
        isRecentlyUpdated ||
        visitIndex < RECENT_TRANSCRIPT_LIMIT ||
        isCompletedPending ||
        isPriority ||
        transcriptCache.has(cacheKey);
      visitIndex++;

      const parsed = needsTranscript ? readTranscriptIncremental(id, nowMs, lang, apiMap) : null;

      let status = 'idle';
      let runStateSource = 'transcript';
      let activityKind = 'idle';
      const activeBgTaskCount = parsed?.activeBgTaskCount || 0;
      const activeSubagentCount = parsed?.activeSubagentCount || 0;
      const hasBackgroundWork = activeBgTaskCount > 0 || activeSubagentCount > 0;

      if (apiConv && apiRunState) {
        runStateSource = 'api';
        if (apiRunState === 'RUN_STATE_RUNNING') {
          status = 'running';
          activityKind = 'main';
        } else if (apiRunState === 'RUN_STATE_CANCELLING') {
          status = 'cancelling';
          activityKind = 'main';
        } else if (hasBackgroundWork) {
          // 官方接口对“等待后台任务/子代理回调”返回 RUN_STATE_IDLE，此处结合本地活跃任务保持运行高亮
          status = 'running';
          runStateSource = 'background';
          activityKind = activeBgTaskCount > 0 ? 'background' : 'subagent';
        } else {
          status = 'idle';
        }
      } else if (parsed?.inferredRunning) {
        status = 'running';
        activityKind = activeBgTaskCount > 0 ? 'background' : (activeSubagentCount > 0 ? 'subagent' : 'main');
      }

      const isActive = status === 'running' || status === 'cancelling';
      const needsImmediateDb = isActive || Boolean(parsed?.inferredRunning) || isCompletedPending || isPriority;

      let allowDb = needsImmediateDb;
      if (!allowDb) {
        if (telemetryReader.hasCachedDb(id)) {
          // 已缓存的历史会话直接复用内存缓存，零额外 DB I/O
          allowDb = false;
        } else if (idleOrderIndex < IDLE_DB_WARMUP_LIMIT && idleDbWarmups < IDLE_DB_WARMUP_PER_TICK) {
          // 仅对侧栏最常用的最近 12 条历史会话按每轮 1 条的节奏轻缓预热，保证首屏历史悬停秒开且不推高内存水位
          allowDb = true;
          idleDbWarmups++;
        }
        idleOrderIndex++;
      }

      const activeTurnStartedAtMs = isActive
        ? (parsed?.lastTurnStartedAtMs ?? apiUpdateMs ?? apiCreateMs ?? parsed?.updatedAtMs ?? nowMs)
        : null;

      let lastTurnDurationMs = isActive ? null : (parsed?.lastTurnDurationMs ?? null);
      if (!isActive && lastTurnDurationMs === null && parsed?.lastTurnStartedAtMs) {
        const endFallback = Math.max(apiUpdateMs || 0, parsed.updatedAtMs || 0);
        if (endFallback >= parsed.lastTurnStartedAtMs) {
          lastTurnDurationMs = endFallback - parsed.lastTurnStartedAtMs;
        }
      }

      const title =
        String(apiConv?.annotations?.title || '').trim() ||
        String(apiConv?.state?.summary || '').trim() ||
        parsed?.firstPromptTitle ||
        parsed?.promptTitle ||
        id;

      const updatedAtMs = Math.max(
        apiUpdateMs || 0,
        parsed?.updatedAtMs || 0,
        apiCreateMs || 0
      ) || null;

      const telemetry = telemetryReader.read(id, parsed?.transcriptUsage || {}, nowMs, {
        allowDb,
        checkWaiting: isActive || Boolean(parsed?.inferredRunning),
        force: isPriority
      });

      // 融合待询问 / 待确认（waiting）状态：SQLite status=9 或 transcript 未收口的 ask_question
      const dbWaitingStep = telemetry?.waitingStep || null;
      const hasPendingAsk = Number.isFinite(parsed?.pendingAskSinceMs);
      const isWaitingForUser = Boolean(
        (status === 'running' || hasPendingAsk) &&
        (dbWaitingStep || hasPendingAsk)
      );

      let waitingSinceMs = null;
      let pausedElapsedMs = null;
      let currentStage = parsed?.currentStage || '';
      const waitingPausedMs = parsed?.waitingPausedMs || 0;

      if (isWaitingForUser) {
        status = 'waiting';
        activityKind = 'waiting';
        waitingSinceMs = dbWaitingStep?.startedAtMs ?? (hasPendingAsk ? parsed.pendingAskSinceMs : null) ?? updatedAtMs ?? nowMs;
        if (parsed?.lastTurnStartedAtMs && waitingSinceMs >= parsed.lastTurnStartedAtMs) {
          pausedElapsedMs = Math.max(0, waitingSinceMs - parsed.lastTurnStartedAtMs - waitingPausedMs);
        } else {
          pausedElapsedMs = 0;
        }
        if (!currentStage || !/等待|waiting/i.test(currentStage)) {
          currentStage = lang === 'en' ? 'Waiting for confirmation' : '等待操作确认';
        }
      }

      const effectiveActiveStartedAtMs = (status === 'running' || status === 'cancelling') && activeTurnStartedAtMs
        ? Math.min(nowMs, activeTurnStartedAtMs + waitingPausedMs)
        : (status === 'waiting' ? activeTurnStartedAtMs : null);

      const isCurrentlyActive = status === 'running' || status === 'waiting' || status === 'cancelling';
      if (isCurrentlyActive) {
        prevActiveSessions.set(id, {
          startedAtMs: effectiveActiveStartedAtMs || activeTurnStartedAtMs || nowMs,
          lastStatus: status
        });
        completedRecords.delete(id);
      } else {
        const prev = prevActiveSessions.get(id);
        if (prev) {
          prevActiveSessions.delete(id);
          const inferredDuration = lastTurnDurationMs ?? Math.max(0, nowMs - prev.startedAtMs);
          completedRecords.set(id, {
            completedAtMs: parsed?.lastTurnCompletedAtMs || nowMs,
            durationMs: inferredDuration
          });
        }
      }

      let completedRecord = completedRecords.get(id) || null;
      if (completedRecord && nowMs - completedRecord.completedAtMs > COMPLETED_RETENTION_MS) {
        completedRecords.delete(id);
        completedRecord = null;
      }

      sessions.push({
        id,
        title: title.slice(0, 120),
        projectId: String(apiConv?.metadata?.projectId || ''),
        pinned: Boolean(apiConv?.annotations?.pinned),
        starred: Boolean(apiConv?.annotations?.starred),
        status,
        activityKind,
        activeBgTaskCount,
        activeSubagentCount,
        runStateSource,
        turnCount: parsed?.turnCount || 0,
        currentTurnNumber: parsed?.currentTurnNumber || 0,
        currentTurnToolCalls: parsed?.currentTurnToolCalls || 0,
        currentStage,
        model: telemetry.modelName || parsed?.model || '',
        promptTitle: parsed?.promptTitle || '',
        assistantPreview: parsed?.assistantPreview || '',
        activeTurnStartedAtMs: effectiveActiveStartedAtMs,
        waitingSinceMs,
        waitingPausedMs,
        pausedElapsedMs,
        completedAtMs: completedRecord ? completedRecord.completedAtMs : null,
        lastTurnStartedAtMs: parsed?.lastTurnStartedAtMs ?? null,
        lastTurnCompletedAtMs: isActive || isWaitingForUser ? null : (parsed?.lastTurnCompletedAtMs ?? null),
        lastTurnDurationMs: isActive || isWaitingForUser ? null : (lastTurnDurationMs ?? completedRecord?.durationMs ?? null),
        totalTaskDurationMs: parsed?.totalTaskDurationMs || 0,
        updatedAtMs,
        telemetry
      });
    }

    sessions.sort((a, b) => {
      const rank = s => (
        s.status === 'waiting'
          ? 0
          : s.status === 'running'
            ? 1
            : s.status === 'cancelling'
              ? 2
              : (s.completedAtMs ? 3 : 4)
      );
      const diffRank = rank(a) - rank(b);
      if (diffRank !== 0) return diffRank;
      return (b.updatedAtMs || 0) - (a.updatedAtMs || 0);
    });

    // 清理已脱出跟踪窗口的过期状态记录，避免长驻运行时 Map 缓慢增长
    for (const [id, rec] of completedRecords.entries()) {
      if (nowMs - rec.completedAtMs > COMPLETED_RETENTION_MS) {
        completedRecords.delete(id);
      }
    }
    for (const id of prevActiveSessions.keys()) {
      if (!allIds.has(id)) {
        prevActiveSessions.delete(id);
      }
    }

    const runningCount = sessions.filter(s => ['running', 'waiting', 'cancelling'].includes(s.status)).length;
    const completedCount = sessions.filter(s => Boolean(s.completedAtMs)).length;
    if (apiResult.available) {
      lastGoodApi.hadActive = runningCount > 0;
    }
    return {
      generatedAtMs: nowMs,
      apiConnected: apiResult.available,
      runningCount,
      completedCount,
      totalCount: sessions.length,
      sessions
    };
  }

  async function snapshot({ nowMs = Date.now(), lang = 'zh-CN', useApi = true, force = false } = {}) {
    const cacheKey = `${lang}\0${useApi ? '1' : '0'}`;
    if (useApi && !force && priorityTelemetryIds.size === 0) {
      const cached = snapshotCacheByKey.get(cacheKey);
      if (cached && nowMs >= cached.cachedAtMs && nowMs < cached.expiresAtMs) {
        return cached.data;
      }
    }

    const existingPromise = inFlightByKey.get(cacheKey);
    if (existingPromise && !force) {
      return existingPromise;
    }

    const task = computeSnapshot({ nowMs, lang, useApi, forceApi: force })
      .then(result => {
        if (useApi) {
          const ttl = result.runningCount > 0 ? snapshotActiveTtlMs : snapshotIdleTtlMs;
          let expiresAtMs = nowMs + ttl;
          if (lastGoodApi.fetchedAtMs > 0) {
            const apiTtl = lastGoodApi.hadActive ? apiActiveTtlMs : apiIdleTtlMs;
            const nextApiDueMs = lastGoodApi.fetchedAtMs + apiTtl;
            if (nextApiDueMs > nowMs) {
              expiresAtMs = Math.min(expiresAtMs, nextApiDueMs);
            }
          }
          if (apiFetchState.nextRetryMs > nowMs) {
            expiresAtMs = Math.min(expiresAtMs, apiFetchState.nextRetryMs);
          }
          snapshotCacheByKey.set(cacheKey, {
            cachedAtMs: nowMs,
            expiresAtMs,
            data: result
          });
        }
        return result;
      })
      .finally(() => {
        if (inFlightByKey.get(cacheKey) === task) {
          inFlightByKey.delete(cacheKey);
        }
      });

    inFlightByKey.set(cacheKey, task);
    return task;
  }

  function ackCompleted(conversationId) {
    const id = String(conversationId || '').trim();
    if (!id) return false;
    const removed = completedRecords.delete(id);
    if (removed) {
      snapshotCacheByKey.clear();
    }
    return removed;
  }

  function requestTelemetry(conversationId) {
    const id = String(conversationId || '').trim();
    if (!id || !VALID_ID_RE.test(id)) return false;
    if (telemetryReader.hasCachedDb(id)) return false;
    priorityTelemetryIds.add(id);
    if (priorityTelemetryIds.size > 12) {
      priorityTelemetryIds.delete(priorityTelemetryIds.values().next().value);
    }
    snapshotCacheByKey.clear();
    return true;
  }

  function getSessionTelemetry(conversationId, { nowMs = Date.now(), lang = 'zh-CN', force = false } = {}) {
    const id = String(conversationId || '').trim();
    if (!id || !VALID_ID_RE.test(id)) return null;
    const dbData = telemetryReader.read(id, {}, nowMs, {
      allowDb: true,
      checkWaiting: false,
      force
    });
    if (dbData && dbData.source === 'db') return dbData;
    const parsed = readTranscriptIncremental(id, nowMs, lang, null);
    return telemetryReader.read(id, parsed?.transcriptUsage || {}, nowMs, {
      allowDb: false,
      checkWaiting: false,
      force: false
    });
  }

  return { snapshot, ackCompleted, requestTelemetry, getSessionTelemetry };
}
