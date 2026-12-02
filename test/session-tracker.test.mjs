import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { startSidecarServer } from '../lib/panel-ui.mjs';
import { createSessionTracker, parseTranscriptText } from '../lib/session-tracker.mjs';
import { createSettingsStore } from '../lib/settings.mjs';

function writeTranscript(appDataDir, id, lines, mtimeDate) {
  const logsDir = join(appDataDir, 'brain', id, '.system_generated', 'logs');
  mkdirSync(logsDir, { recursive: true });
  const filePath = join(logsDir, 'transcript.jsonl');
  writeFileSync(filePath, `${lines.map(item => JSON.stringify(item)).join('\n')}\n`, 'utf8');
  if (mtimeDate) {
    utimesSync(filePath, mtimeDate, mtimeDate);
  }
  return filePath;
}

test('parseTranscriptText computes active running turn start time and tool calls', () => {
  const t0 = Date.parse('2026-12-01T14:50:00Z');
  const t1 = Date.parse('2026-12-01T14:51:15Z');
  const t2 = Date.parse('2026-12-01T14:54:00Z');
  const t3 = Date.parse('2026-12-01T14:54:20Z');
  const now = Date.parse('2026-12-01T14:56:00Z');

  const lines = [
    {
      step_index: 0,
      type: 'USER_INPUT',
      status: 'DONE',
      created_at: new Date(t0).toISOString(),
      content: '<USER_REQUEST>\n检查接口延迟问题\n</USER_REQUEST>'
    },
    {
      step_index: 1,
      type: 'PLANNER_RESPONSE',
      status: 'DONE',
      created_at: new Date(t1).toISOString(),
      model: 'gemini-4-neon',
      content: '已完成排查，原因是连接池上限过低。',
      tool_calls: []
    },
    {
      step_index: 2,
      type: 'USER_INPUT',
      status: 'DONE',
      created_at: new Date(t2).toISOString(),
      content: '<USER_REQUEST>\n帮我修改配置并跑测试\n</USER_REQUEST>'
    },
    {
      step_index: 3,
      type: 'PLANNER_RESPONSE',
      status: 'DONE',
      created_at: new Date(t3).toISOString(),
      model: 'gemini-4-neon',
      content: '正在运行测试套件。',
      tool_calls: [
        { name: 'edit_file', args: { Path: '/tmp/a.js' } },
        { name: 'run_command', args: { CommandLine: 'npm test' } }
      ]
    }
  ];

  const text = `${lines.map(l => JSON.stringify(l)).join('\n')}\n{broken json line`;
  const parsed = parseTranscriptText(text, { fileMtimeMs: t3, nowMs: now, lang: 'zh-CN' });

  assert.equal(parsed.turnCount, 2);
  assert.equal(parsed.currentTurnNumber, 2);
  assert.equal(parsed.currentTurnToolCalls, 2);
  assert.equal(parsed.currentStage, '运行终端命令');
  assert.equal(parsed.inferredRunning, true);
  assert.equal(parsed.lastTurnStartedAtMs, t2);
  assert.equal(parsed.totalTaskDurationMs, t1 - t0);
  assert.equal(parsed.promptTitle, '帮我修改配置并跑测试');
});

test('createSessionTracker merges official API runState with transcript duration metrics', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'agy-sp-tracker-'));
  try {
    const startRun = new Date('2026-12-01T14:54:00Z');
    const doneStart = new Date('2026-12-01T14:00:00Z');
    const doneEnd = new Date('2026-12-01T14:01:30Z');
    const nowMs = Date.parse('2026-12-01T14:56:00Z');

    writeTranscript(dir, 'conv-running', [
      {
        step_index: 0,
        type: 'USER_INPUT',
        status: 'DONE',
        created_at: startRun.toISOString(),
        content: '<USER_REQUEST>\n重构会话监控模块\n</USER_REQUEST>'
      }
    ], new Date(startRun.getTime() + 10_000));

    writeTranscript(dir, 'conv-done', [
      {
        step_index: 0,
        type: 'USER_INPUT',
        status: 'DONE',
        created_at: doneStart.toISOString(),
        content: '<USER_REQUEST>\n整理发布文档\n</USER_REQUEST>'
      },
      {
        step_index: 1,
        type: 'PLANNER_RESPONSE',
        status: 'DONE',
        created_at: doneEnd.toISOString(),
        content: '文档已更新。',
        tool_calls: []
      }
    ], doneEnd);

    const mockFetch = async () => ({
      ok: true,
      async json() {
        return {
          conversations: [
            {
              id: 'conv-running',
              metadata: { createTime: startRun.toISOString(), projectId: 'proj-alpha' },
              annotations: { title: '重构会话监控模块（官方标题）' },
              state: { runState: 'RUN_STATE_RUNNING', updateTime: new Date(nowMs - 5000).toISOString() }
            },
            {
              id: 'conv-done',
              metadata: { createTime: doneStart.toISOString(), projectId: 'proj-alpha' },
              annotations: {},
              state: { summary: '整理发布文档', runState: 'RUN_STATE_IDLE', updateTime: doneEnd.toISOString() }
            }
          ]
        };
      }
    });

    const tracker = createSessionTracker({
      appDataDir: dir,
      env: { ANTIGRAVITY_LS_ADDRESS: '127.0.0.1:5387', ANTIGRAVITY_CSRF_TOKEN: 'secret' },
      fetchImpl: mockFetch
    });

    const snap = await tracker.snapshot({ nowMs, lang: 'zh-CN' });
    assert.equal(snap.apiConnected, true);
    assert.equal(snap.runningCount, 1);
    assert.equal(snap.sessions[0].id, 'conv-running');
    assert.equal(snap.sessions[0].title, '重构会话监控模块（官方标题）');
    assert.equal(snap.sessions[0].status, 'running');
    assert.equal(snap.sessions[0].activeTurnStartedAtMs, startRun.getTime());

    assert.equal(snap.sessions[1].id, 'conv-done');
    assert.equal(snap.sessions[1].status, 'idle');
    assert.equal(snap.sessions[1].lastTurnDurationMs, 90_000);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('startSidecarServer serves UI, enforces token auth, and updates settings', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'agy-sp-server-'));
  const settingsStore = createSettingsStore(join(dir, 'data'));
  const tracker = createSessionTracker({ appDataDir: dir, env: {} });
  const server = await startSidecarServer({
    port: 49321,
    token: 'test-token-123',
    tracker,
    settingsStore
  });

  try {
    const health = await fetch(`http://127.0.0.1:${server.port}/health`).then(r => r.json());
    assert.equal(health.ok, true);

    const unauth = await fetch(`http://127.0.0.1:${server.port}/api/state`);
    assert.equal(unauth.status, 401);

    const authState = await fetch(`http://127.0.0.1:${server.port}/api/state`, {
      headers: { 'x-sidecar-token': 'test-token-123' }
    });
    assert.equal(authState.status, 200);
    const body = await authState.json();
    assert.equal(body.settings.highlightStyle, 'accent-bar');

    const updateRes = await fetch(`http://127.0.0.1:${server.port}/api/settings`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-sidecar-token': 'test-token-123'
      },
      body: JSON.stringify({ highlightStyle: 'minimal-pill', showInlineTimer: false })
    });
    assert.equal(updateRes.status, 200);
    const updated = await updateRes.json();
    assert.equal(updated.settings.highlightStyle, 'minimal-pill');
    assert.equal(updated.settings.showInlineTimer, false);
  } finally {
    await server.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('incremental transcript reader tracks appended steps and keeps mid-turn tool runs active', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'agy-sp-inc-'));
  try {
    const t0 = Date.parse('2026-12-01T15:00:00Z');
    const t1 = Date.parse('2026-12-01T15:00:10Z');
    const t2 = Date.parse('2026-12-01T15:00:25Z');
    const now = Date.parse('2026-12-01T15:01:00Z');

    const filePath = writeTranscript(dir, 'conv-long', [
      {
        step_index: 0,
        type: 'USER_INPUT',
        status: 'DONE',
        created_at: new Date(t0).toISOString(),
        content: '<USER_REQUEST>\n持续巡检与清理分支\n</USER_REQUEST>'
      },
      {
        step_index: 1,
        type: 'PLANNER_RESPONSE',
        status: 'DONE',
        created_at: new Date(t1).toISOString(),
        content: '正在继续检查下一个仓库…',
        tool_calls: []
      }
    ], new Date(t1));

    const tracker = createSessionTracker({ appDataDir: dir, env: {} });
    const snap1 = await tracker.snapshot({ nowMs: now, useApi: false });
    assert.equal(snap1.sessions[0].turnCount, 1);

    // 追加新的工具调用步（模拟长任务持续输出）
    const appendedLine = JSON.stringify({
      step_index: 2,
      type: 'PLANNER_RESPONSE',
      status: 'DONE',
      created_at: new Date(t2).toISOString(),
      model: 'gemini-4-neon',
      content: '',
      tool_calls: [{ name: 'run_command', args: { CommandLine: 'git status' } }]
    });
    const { appendFileSync } = await import('node:fs');
    appendFileSync(filePath, `${appendedLine}\n`, 'utf8');
    utimesSync(filePath, new Date(t2), new Date(t2));

    const snap2 = await tracker.snapshot({ nowMs: now, useApi: false });
    const conv = snap2.sessions[0];
    assert.equal(conv.status, 'running');
    assert.equal(conv.activeTurnStartedAtMs, t0);
    assert.equal(conv.lastTurnDurationMs, null);
    assert.equal(conv.currentTurnToolCalls, 1);
    assert.equal(conv.currentStage, '运行终端命令');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('createSessionTracker retains sticky API state across transient timeout', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'agy-sp-sticky-'));
  try {
    let callCount = 0;
    const t0 = Date.parse('2026-12-01T15:00:00Z');
    const mockFetch = async () => {
      callCount++;
      if (callCount === 1) {
        return {
          ok: true,
          async json() {
            return {
              conversations: [
                {
                  id: 'conv-sticky',
                  metadata: { createTime: new Date(t0).toISOString() },
                  annotations: { title: '长任务执行中' },
                  state: { runState: 'RUN_STATE_RUNNING', updateTime: new Date(t0 + 5000).toISOString() }
                }
              ]
            };
          }
        };
      }
      throw new Error('simulated transient timeout');
    };

    const tracker = createSessionTracker({
      appDataDir: dir,
      env: { ANTIGRAVITY_LS_ADDRESS: '127.0.0.1:5387', ANTIGRAVITY_CSRF_TOKEN: 'tok' },
      fetchImpl: mockFetch
    });

    const s1 = await tracker.snapshot({ nowMs: t0 + 10_000 });
    assert.equal(s1.apiConnected, true);
    assert.equal(s1.sessions[0].status, 'running');

    // 3 秒后 API 偶发超时，仍保持 running 不闪烁
    const s2 = await tracker.snapshot({ nowMs: t0 + 13_000 });
    assert.equal(s2.apiConnected, true);
    assert.equal(s2.sessions[0].status, 'running');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('createSessionTracker keeps background-task sessions active even when API reports RUN_STATE_IDLE', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'agy-sp-bg-'));
  try {
    const tUser = Date.parse('2026-12-01T23:52:55Z');
    const tBgStart = Date.parse('2026-12-02T01:37:25Z');
    const tReply = Date.parse('2026-12-02T01:37:43Z');
    const tNow = Date.parse('2026-12-02T01:38:30Z');
    const tDone = Date.parse('2026-12-02T01:40:00Z');

    const filePath = writeTranscript(dir, 'conv-deneb', [
      {
        step_index: 2232,
        type: 'USER_INPUT',
        status: 'DONE',
        created_at: new Date(tUser).toISOString(),
        content: '<USER_REQUEST>\n可以执行，后面测试没有问题，就推送合并到main分支，然后发版\n</USER_REQUEST>'
      },
      {
        step_index: 2340,
        type: 'GENERIC',
        status: 'RUNNING',
        created_at: new Date(tBgStart).toISOString(),
        content: 'Created At: 2026-12-02T09:37:25+08:00\nTool is running as a background task with task id: conv-deneb/task-2340\nTask logs are available at: file:///tmp/task-2340.log'
      },
      {
        step_index: 2341,
        type: 'PLANNER_RESPONSE',
        status: 'DONE',
        created_at: new Date(tReply).toISOString(),
        content: '已触发公仓 CI 重跑并正在本地逐包核验测试，等待完成结果。',
        tool_calls: []
      }
    ], new Date(tReply));

    const mockFetch = async () => ({
      ok: true,
      async json() {
        return {
          conversations: [
            {
              id: 'conv-deneb',
              metadata: { createTime: new Date(tUser).toISOString() },
              annotations: { title: '项目清理与代码合并检查' },
              state: { runState: 'RUN_STATE_IDLE', updateTime: new Date(tReply).toISOString() }
            }
          ]
        };
      }
    });

    const tracker = createSessionTracker({
      appDataDir: dir,
      env: { ANTIGRAVITY_LS_ADDRESS: '127.0.0.1:5387', ANTIGRAVITY_CSRF_TOKEN: 'tok' },
      fetchImpl: mockFetch
    });

    const snapActive = await tracker.snapshot({ nowMs: tNow, lang: 'zh-CN' });
    const activeConv = snapActive.sessions[0];
    assert.equal(activeConv.status, 'running');
    assert.equal(activeConv.activityKind, 'background');
    assert.equal(activeConv.activeBgTaskCount, 1);
    assert.equal(activeConv.activeTurnStartedAtMs, tUser);
    assert.match(activeConv.currentStage, /等待后台任务完成/);

    // 后台任务收到完成系统回执后立即恢复 idle
    const { appendFileSync } = await import('node:fs');
    appendFileSync(filePath, `${JSON.stringify({
      step_index: 2342,
      type: 'SYSTEM_MESSAGE',
      status: 'DONE',
      created_at: new Date(tDone).toISOString(),
      content: '<SYSTEM_MESSAGE>\n[Message] sender=conv-deneb/task-2340 content=Task id "conv-deneb/task-2340" finished with result:\nCommand exited with code 0.\n</SYSTEM_MESSAGE>'
    })}\n`, 'utf8');
    utimesSync(filePath, new Date(tDone), new Date(tDone));

    const snapDone = await tracker.snapshot({ nowMs: tDone + 5000, lang: 'zh-CN' });
    assert.equal(snapDone.sessions[0].status, 'idle');
    assert.equal(snapDone.sessions[0].activeBgTaskCount, 0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('createSessionTracker ignores IsDaemon=true dev servers when determining active state', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'agy-sp-daemon-'));
  try {
    const t0 = Date.parse('2026-12-02T01:00:00Z');
    const t1 = Date.parse('2026-12-02T01:00:05Z');
    const t2 = Date.parse('2026-12-02T01:00:10Z');
    const tNow = Date.parse('2026-12-02T01:30:00Z');

    writeTranscript(dir, 'conv-daemon', [
      {
        step_index: 10,
        type: 'USER_INPUT',
        status: 'DONE',
        created_at: new Date(t0).toISOString(),
        content: '<USER_REQUEST>\n启动本地 Vite 开发服务\n</USER_REQUEST>'
      },
      {
        step_index: 11,
        type: 'PLANNER_RESPONSE',
        status: 'DONE',
        created_at: new Date(t1).toISOString(),
        content: '',
        tool_calls: [{ name: 'run_command', args: { CommandLine: 'npm run dev', IsDaemon: 'true' } }]
      },
      {
        step_index: 12,
        type: 'GENERIC',
        status: 'RUNNING',
        created_at: new Date(t1).toISOString(),
        content: 'Created At: 2026-12-02T09:00:05+08:00\nTool is running as a background task with task id: conv-daemon/task-12'
      },
      {
        step_index: 13,
        type: 'PLANNER_RESPONSE',
        status: 'DONE',
        created_at: new Date(t2).toISOString(),
        content: 'Vite 开发服务已在后台启动。',
        tool_calls: []
      }
    ], new Date(t2));

    const tracker = createSessionTracker({ appDataDir: dir, env: {} });
    const snap = await tracker.snapshot({ nowMs: tNow, useApi: false });
    assert.equal(snap.sessions[0].status, 'idle');
    assert.equal(snap.sessions[0].activeBgTaskCount, 0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('createSessionTracker clears one-shot schedule timer when SYSTEM_MESSAGE arrives with sender=taskId', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'agy-sp-timer-'));
  try {
    const t0 = Date.parse('2026-12-02T02:15:00Z');
    const t1 = Date.parse('2026-12-02T02:15:09Z');
    const t2 = Date.parse('2026-12-02T02:15:47Z');
    const t3 = Date.parse('2026-12-02T02:16:10Z');

    writeTranscript(dir, 'conv-timer', [
      {
        step_index: 240,
        type: 'USER_INPUT',
        status: 'DONE',
        created_at: new Date(t0).toISOString(),
        content: '<USER_REQUEST>\n检查发布流水线状态\n</USER_REQUEST>'
      },
      {
        step_index: 241,
        type: 'GENERIC',
        status: 'RUNNING',
        created_at: new Date(t1).toISOString(),
        content: 'Created At: 2026-12-02T10:15:09+08:00\nTool is running as a background task with task id: conv-timer/task-241\nTask Description: Timer: 35s'
      },
      {
        step_index: 243,
        type: 'SYSTEM_MESSAGE',
        status: 'DONE',
        created_at: new Date(t2).toISOString(),
        content: '<SYSTEM_MESSAGE>\n[Message] timestamp=2026-12-02T02:15:47Z sender=conv-timer/task-241 priority=MESSAGE_PRIORITY_HIGH content=检查 CI 状态\n</SYSTEM_MESSAGE>'
      },
      {
        step_index: 244,
        type: 'PLANNER_RESPONSE',
        status: 'DONE',
        created_at: new Date(t3).toISOString(),
        content: 'CI 已全部通过。',
        tool_calls: []
      }
    ], new Date(t3));

    const tracker = createSessionTracker({ appDataDir: dir, env: {} });
    const snap = await tracker.snapshot({ nowMs: t3 + 120_000, useApi: false });
    assert.equal(snap.sessions[0].status, 'idle');
    assert.equal(snap.sessions[0].activeBgTaskCount, 0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('createSessionTracker pauses duration in waiting state on ask_question and subtracts wait time after reply', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'agy-sp-waiting-'));
  try {
    const tUser = Date.parse('2026-12-02T02:30:00Z');
    const tAsk = Date.parse('2026-12-02T02:32:00Z');       // 执行 2 分钟后发起询问
    const tWaitingNow = Date.parse('2026-12-02T02:37:00Z'); // 等待了 5 分钟
    const tReplyDone = Date.parse('2026-12-02T02:38:00Z');  // 6 分钟后用户回复完成
    const tResumeNow = Date.parse('2026-12-02T02:39:00Z');  // 恢复执行 1 分钟后

    const filePath = writeTranscript(dir, 'conv-ask', [
      {
        step_index: 10,
        type: 'USER_INPUT',
        status: 'DONE',
        created_at: new Date(tUser).toISOString(),
        content: '<USER_REQUEST>\n修复线路与点位显示逻辑\n</USER_REQUEST>'
      },
      {
        step_index: 11,
        type: 'PLANNER_RESPONSE',
        status: 'DONE',
        created_at: new Date(tAsk).toISOString(),
        content: '请确认以下口径：',
        tool_calls: [{ name: 'ask_question', args: { questions: [] } }]
      }
    ], new Date(tAsk));

    const tracker = createSessionTracker({ appDataDir: dir, env: {} });
    const snapWaiting = await tracker.snapshot({ nowMs: tWaitingNow, useApi: false });
    const wConv = snapWaiting.sessions[0];
    assert.equal(wConv.status, 'waiting');
    assert.equal(wConv.activityKind, 'waiting');
    assert.equal(wConv.pausedElapsedMs, 120_000); // 冻结在 2 分钟，不随等待 5 分钟增加

    // 用户回答完毕，继续执行工具
    const { appendFileSync } = await import('node:fs');
    appendFileSync(filePath, [
      JSON.stringify({
        step_index: 12,
        type: 'GENERIC',
        status: 'DONE',
        created_at: new Date(tAsk).toISOString(),
        content: `Created At: ${new Date(tAsk).toISOString()}\nCompleted At: ${new Date(tReplyDone).toISOString()}\nAnswer: Option 1`
      }),
      JSON.stringify({
        step_index: 13,
        type: 'PLANNER_RESPONSE',
        status: 'DONE',
        created_at: new Date(tReplyDone).toISOString(),
        content: '已收到确认，继续执行。',
        tool_calls: [{ name: 'edit_file', args: { Path: '/tmp/a.js' } }]
      })
    ].join('\n') + '\n', 'utf8');
    utimesSync(filePath, new Date(tReplyDone), new Date(tReplyDone));

    const snapResumed = await tracker.snapshot({ nowMs: tResumeNow, useApi: false });
    const rConv = snapResumed.sessions[0];
    assert.equal(rConv.status, 'running');
    assert.equal(rConv.waitingPausedMs, 360_000); // 扣除了 6 分钟用户思考等待时间
    // 有效耗时 = 9分钟总跨度 - 6分钟等待 = 3分钟 (180_000ms)
    assert.equal(tResumeNow - rConv.activeTurnStartedAtMs, 180_000);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('tracks active-to-idle completion transitions and clears on ackCompleted', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'agy-sp-completed-'));
  try {
    const t0 = Date.parse('2026-12-02T11:00:00Z');
    const t1 = Date.parse('2026-12-02T11:01:45Z');
    let apiState = 'RUN_STATE_RUNNING';

    writeTranscript(dir, 'conv-job', [
      {
        step_index: 0,
        type: 'USER_INPUT',
        status: 'DONE',
        created_at: new Date(t0).toISOString(),
        content: '<USER_REQUEST>\n运行完整回归测试\n</USER_REQUEST>'
      }
    ], new Date(t0));

    writeTranscript(dir, 'conv-old', [
      {
        step_index: 0,
        type: 'USER_INPUT',
        status: 'DONE',
        created_at: new Date(t0 - 3600_000).toISOString(),
        content: '<USER_REQUEST>\n历史旧任务\n</USER_REQUEST>'
      },
      {
        step_index: 1,
        type: 'PLANNER_RESPONSE',
        status: 'DONE',
        created_at: new Date(t0 - 3500_000).toISOString(),
        content: '已完成。',
        tool_calls: []
      }
    ], new Date(t0 - 3500_000));

    const mockFetch = async () => ({
      ok: true,
      async json() {
        return {
          conversations: [
            {
              id: 'conv-job',
              metadata: { createTime: new Date(t0).toISOString() },
              annotations: { title: '运行完整回归测试' },
              state: { runState: apiState, updateTime: new Date(t1).toISOString() }
            },
            {
              id: 'conv-old',
              metadata: { createTime: new Date(t0 - 3600_000).toISOString() },
              annotations: { title: '历史旧任务' },
              state: { runState: 'RUN_STATE_IDLE', updateTime: new Date(t0 - 3500_000).toISOString() }
            }
          ]
        };
      }
    });

    const tracker = createSessionTracker({
      appDataDir: dir,
      env: { ANTIGRAVITY_LS_ADDRESS: '127.0.0.1:5387', ANTIGRAVITY_CSRF_TOKEN: 'secret' },
      fetchImpl: mockFetch
    });

    // 1. 首次快照：conv-job 运行中，conv-old 空闲（不应被误标为刚完成）
    const snap1 = await tracker.snapshot({ nowMs: t0 + 30_000, lang: 'zh-CN' });
    const job1 = snap1.sessions.find(s => s.id === 'conv-job');
    const old1 = snap1.sessions.find(s => s.id === 'conv-old');
    assert.equal(job1.status, 'running');
    assert.equal(job1.completedAtMs, null);
    assert.equal(old1.completedAtMs, null);

    // 2. conv-job 完成后转为 IDLE，应记录 completedAtMs 且排在普通历史会话之前
    apiState = 'RUN_STATE_IDLE';
    const { appendFileSync } = await import('node:fs');
    const jobLog = join(dir, 'brain', 'conv-job', '.system_generated', 'logs', 'transcript.jsonl');
    appendFileSync(jobLog, `${JSON.stringify({
      step_index: 1,
      type: 'PLANNER_RESPONSE',
      status: 'DONE',
      created_at: new Date(t1).toISOString(),
      content: '全部测试通过。',
      tool_calls: []
    })}\n`, 'utf8');
    utimesSync(jobLog, new Date(t1), new Date(t1));

    const snap2 = await tracker.snapshot({ nowMs: t1 + 2000, lang: 'zh-CN' });
    assert.equal(snap2.completedCount, 1);
    const job2 = snap2.sessions.find(s => s.id === 'conv-job');
    assert.equal(job2.status, 'idle');
    assert.equal(job2.completedAtMs, t1);
    assert.equal(job2.lastTurnDurationMs, 105_000);
    assert.equal(snap2.sessions[0].id, 'conv-job');

    // 3. 用户点击已读后，completedAtMs 清零
    assert.equal(tracker.ackCompleted('conv-job'), true);
    const snap3 = await tracker.snapshot({ nowMs: t1 + 5000, lang: 'zh-CN' });
    assert.equal(snap3.completedCount, 0);
    assert.equal(snap3.sessions.find(s => s.id === 'conv-job').completedAtMs, null);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('clears research subagents on sender receipt without COMPLETED keyword and handles new server restart notice', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'agy-sp-subagent-end-'));
  try {
    const t0 = Date.parse('2026-12-02T13:56:55Z');
    const tReply = Date.parse('2026-12-02T14:07:52Z');
    const tDone = Date.parse('2026-12-02T14:08:50Z');
    const nowMs = Date.parse('2026-12-02T14:10:00Z');
    const subId = 'ff5dad5d-a34b-401f-bc62-333ecb1fa370';

    writeTranscript(dir, 'conv-review', [
      {
        step_index: 0,
        type: 'USER_INPUT',
        status: 'DONE',
        created_at: new Date(t0).toISOString(),
        content: '<USER_REQUEST>\n全仓库代码审查\n</USER_REQUEST>'
      },
      {
        step_index: 1,
        type: 'PLANNER_RESPONSE',
        status: 'DONE',
        created_at: new Date(t0 + 1000).toISOString(),
        content: '派出只读审查子代理。',
        tool_calls: [{ name: 'invoke_subagent', args: { TypeName: 'research', Role: 'Code Reviewer' } }]
      },
      {
        step_index: 2,
        type: 'GENERIC',
        status: 'DONE',
        created_at: new Date(t0 + 2000).toISOString(),
        content: `Created the following subagent:\n{\n  "conversationId": "${subId}"\n}`
      },
      {
        step_index: 3,
        type: 'SYSTEM_MESSAGE',
        status: 'DONE',
        created_at: new Date(tReply).toISOString(),
        content: `<SYSTEM_MESSAGE>\n[Message] timestamp=2026-12-02T06:07:52Z sender=${subId} priority=MESSAGE_PRIORITY_HIGH content=审查完毕，发现 3 处 P0 问题。\n</SYSTEM_MESSAGE>`
      },
      {
        step_index: 4,
        type: 'PLANNER_RESPONSE',
        status: 'DONE',
        created_at: new Date(tDone).toISOString(),
        content: '全部审查已完成并汇总。',
        tool_calls: []
      }
    ], new Date(tDone));

    // 新版重启通知文案（不含 "subagents and"）也应清空遗留任务
    writeTranscript(dir, 'conv-restart', [
      {
        step_index: 0,
        type: 'USER_INPUT',
        status: 'DONE',
        created_at: new Date(t0).toISOString(),
        content: '<USER_REQUEST>\n运行构建\n</USER_REQUEST>'
      },
      {
        step_index: 1,
        type: 'GENERIC',
        status: 'RUNNING',
        created_at: new Date(t0 + 1000).toISOString(),
        content: 'Tool is running as a background task with task id: conv-restart/task-1'
      },
      {
        step_index: 2,
        type: 'SYSTEM_MESSAGE',
        status: 'DONE',
        created_at: new Date(tReply).toISOString(),
        content: '[Notice] All your background tasks have been stopped due to server restart.'
      },
      {
        step_index: 3,
        type: 'PLANNER_RESPONSE',
        status: 'DONE',
        created_at: new Date(tDone).toISOString(),
        content: '服务已重启结束。',
        tool_calls: []
      }
    ], new Date(tDone));

    const tracker = createSessionTracker({ appDataDir: dir, env: {} });
    const snap = await tracker.snapshot({ nowMs, useApi: false });

    const review = snap.sessions.find(s => s.id === 'conv-review');
    assert.equal(review.status, 'idle');
    assert.equal(review.activeSubagentCount, 0);

    const restarted = snap.sessions.find(s => s.id === 'conv-restart');
    assert.equal(restarted.status, 'idle');
    assert.equal(restarted.activeBgTaskCount, 0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('clears failed subagent reported via sender=system and keeps active background command on still-running heartbeat', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'agy-sp-sub-err-'));
  try {
    const t0 = Date.parse('2026-12-02T14:53:48Z');
    const tErr = Date.parse('2026-12-02T14:56:29Z');
    const tDone = Date.parse('2026-12-02T15:00:30Z');
    const nowMs = Date.parse('2026-12-02T15:02:00Z');
    const failedSubId = '5cdb8d93-2349-477e-b818-409b53bb96b4';

    writeTranscript(dir, 'conv-sub-err', [
      {
        step_index: 0,
        type: 'USER_INPUT',
        status: 'DONE',
        created_at: new Date(t0).toISOString(),
        content: '<USER_REQUEST>\n视觉验收\n</USER_REQUEST>'
      },
      {
        step_index: 1,
        type: 'PLANNER_RESPONSE',
        status: 'DONE',
        created_at: new Date(t0 + 500).toISOString(),
        content: '派发浏览器子代理。',
        tool_calls: [{ name: 'invoke_subagent', args: { TypeName: 'browser', Role: 'Verifier' } }]
      },
      {
        step_index: 2,
        type: 'GENERIC',
        status: 'DONE',
        created_at: new Date(t0 + 1000).toISOString(),
        content: `Created the following subagent:\n{\n  "conversationId": "${failedSubId}"\n}`
      },
      {
        step_index: 3,
        type: 'SYSTEM_MESSAGE',
        status: 'DONE',
        created_at: new Date(tErr).toISOString(),
        content: `<SYSTEM_MESSAGE>\n[Message] timestamp=2026-12-02T06:56:29Z sender=system priority=MESSAGE_PRIORITY_HIGH content=The subagent Active Dock Verifier (browser) with id "${failedSubId}" encountered an error and has either stopped or failed to start execution: NOT_FOUND (code 404)\n</SYSTEM_MESSAGE>`
      },
      {
        step_index: 4,
        type: 'PLANNER_RESPONSE',
        status: 'DONE',
        created_at: new Date(tDone).toISOString(),
        content: '子代理 404 已处理完成。',
        tool_calls: []
      }
    ], new Date(tDone));

    // 后台长命令收到 "Background command is still running after 150s" 进度提醒时仍应保持 running
    writeTranscript(dir, 'conv-bg-heartbeat', [
      {
        step_index: 0,
        type: 'USER_INPUT',
        status: 'DONE',
        created_at: new Date(t0).toISOString(),
        content: '<USER_REQUEST>\n运行全平台 CI\n</USER_REQUEST>'
      },
      {
        step_index: 1,
        type: 'GENERIC',
        status: 'RUNNING',
        created_at: new Date(t0 + 1000).toISOString(),
        content: 'Tool is running as a background task with task id: conv-bg-heartbeat/task-1'
      },
      {
        step_index: 2,
        type: 'SYSTEM_MESSAGE',
        status: 'DONE',
        created_at: new Date(tDone).toISOString(),
        content: '<SYSTEM_MESSAGE>\n[Message] timestamp=2026-12-02T07:00:30Z sender=conv-bg-heartbeat/task-1 priority=MESSAGE_PRIORITY_HIGH content=Background command is still running after 150s: gh run watch\n</SYSTEM_MESSAGE>'
      },
      {
        step_index: 3,
        type: 'PLANNER_RESPONSE',
        status: 'DONE',
        created_at: new Date(tDone + 1000).toISOString(),
        content: '继续等待 CI 完成。',
        tool_calls: []
      }
    ], new Date(tDone + 1000));

    const tracker = createSessionTracker({ appDataDir: dir, env: {} });
    const snap = await tracker.snapshot({ nowMs, useApi: false });

    const errConv = snap.sessions.find(s => s.id === 'conv-sub-err');
    assert.equal(errConv.status, 'idle');
    assert.equal(errConv.activeSubagentCount, 0);

    const bgConv = snap.sessions.find(s => s.id === 'conv-bg-heartbeat');
    assert.equal(bgConv.status, 'running');
    assert.equal(bgConv.activeBgTaskCount, 1);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
