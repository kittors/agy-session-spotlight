/**
 * 会话持续时间与时间戳格式化工具（供后端与前端共享一致语义）
 */

export function clampDurationMs(ms) {
  const value = Number(ms);
  if (!Number.isFinite(value) || value < 0) return 0;
  return Math.floor(value);
}

/**
 * 紧凑型等宽计时胶囊：00:42 / 03:18 / 1:05:12
 */
export function formatCompactDuration(ms) {
  const totalSec = Math.floor(clampDurationMs(ms) / 1000);
  const hours = Math.floor(totalSec / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  const pad = n => String(n).padStart(2, '0');
  if (hours > 0) {
    return `${hours}:${pad(mins)}:${pad(secs)}`;
  }
  return `${pad(mins)}:${pad(secs)}`;
}

/**
 * 悬停详情卡片用人性化持续时间
 * 中文示例：42 秒 / 3 分 18 秒 / 1 小时 5 分 12 秒
 * 英文示例：42s / 3m 18s / 1h 5m 12s
 */
export function formatHumanDuration(ms, lang = 'zh-CN') {
  const totalSec = Math.floor(clampDurationMs(ms) / 1000);
  const hours = Math.floor(totalSec / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  const isZh = lang !== 'en';

  if (hours > 0) {
    if (isZh) return `${hours} 小时 ${mins} 分 ${secs} 秒`;
    return `${hours}h ${mins}m ${secs}s`;
  }
  if (mins > 0) {
    if (isZh) return `${mins} 分 ${secs} 秒`;
    return `${mins}m ${secs}s`;
  }
  return isZh ? `${secs} 秒` : `${secs}s`;
}

/**
 * 仿 Antigravity 原生侧栏相对时间：now / 5m / 4h / 6d
 */
export function formatRelativeAge(timestampMs, nowMs = Date.now()) {
  const ts = Number(timestampMs);
  if (!Number.isFinite(ts) || ts <= 0) return '';
  const diffSec = Math.max(0, Math.floor((nowMs - ts) / 1000));
  if (diffSec < 60) return `${diffSec}s`;
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m`;
  const diffHour = Math.floor(diffMin / 60);
  if (diffHour < 24) return `${diffHour}h`;
  const diffDay = Math.floor(diffHour / 24);
  return `${diffDay}d`;
}

/**
 * 精确开始时刻：当天 22:54:53，跨天 12-01 22:54
 */
export function formatClockTime(timestampMs, nowMs = Date.now()) {
  const ts = Number(timestampMs);
  if (!Number.isFinite(ts) || ts <= 0) return '';
  const d = new Date(ts);
  const now = new Date(nowMs);
  const pad = n => String(n).padStart(2, '0');
  const time = `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
  if (
    d.getFullYear() === now.getFullYear() &&
    d.getMonth() === now.getMonth() &&
    d.getDate() === now.getDate()
  ) {
    return time;
  }
  return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
