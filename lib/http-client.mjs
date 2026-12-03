import { Agent, request as httpRequest } from 'node:http';

const LOCAL_HTTP_AGENT = new Agent({
  keepAlive: true,
  keepAliveMsecs: 15_000,
  maxSockets: 2,
  maxFreeSockets: 2
});

/**
 * 基于 Node.js 原生 node:http (keep-alive) 的轻量回环 JSON 请求客户端。
 * 规避 Electron Antigravity Helper 内置 globalThis.fetch (undici) 在高频轮询下
 * 持续在 Chromium PartitionAlloc 中滞留原生内存的线性增长问题。
 */
export function requestLocalJson({
  url,
  method = 'GET',
  headers = {},
  body = null,
  timeoutMs = 4500,
  agent = LOCAL_HTTP_AGENT
} = {}) {
  return new Promise(resolvePromise => {
    let parsed;
    try {
      parsed = new URL(url);
    } catch {
      resolvePromise({ ok: false, status: 0, data: null });
      return;
    }

    if (parsed.protocol !== 'http:') {
      resolvePromise({ ok: false, status: 0, data: null });
      return;
    }

    const payload = typeof body === 'string'
      ? Buffer.from(body, 'utf8')
      : (Buffer.isBuffer(body) ? body : null);

    const reqHeaders = { ...headers };
    if (payload && reqHeaders['Content-Length'] === undefined && reqHeaders['content-length'] === undefined) {
      reqHeaders['Content-Length'] = String(payload.byteLength);
    }

    let settled = false;
    const finish = result => {
      if (settled) return;
      settled = true;
      resolvePromise(result);
    };

    const req = httpRequest(
      {
        hostname: parsed.hostname,
        port: parsed.port || 80,
        path: `${parsed.pathname}${parsed.search}`,
        method,
        headers: reqHeaders,
        agent
      },
      res => {
        const status = res.statusCode || 0;
        if (status < 200 || status >= 300) {
          // 必须排空非 2xx 响应体，确保 keep-alive socket 干净归还连接池
          res.resume();
          res.once('end', () => finish({ ok: false, status, data: null }));
          res.once('error', () => finish({ ok: false, status, data: null }));
          return;
        }

        let raw = '';
        res.setEncoding('utf8');
        res.on('data', chunk => {
          raw += chunk;
        });
        res.once('end', () => {
          try {
            finish({ ok: true, status, data: raw ? JSON.parse(raw) : null });
          } catch {
            finish({ ok: false, status, data: null });
          }
        });
        res.once('error', () => finish({ ok: false, status, data: null }));
      }
    );

    if (Number.isFinite(timeoutMs) && timeoutMs > 0) {
      req.setTimeout(timeoutMs, () => {
        req.destroy(new Error('HTTP timeout'));
      });
    }

    req.once('error', () => finish({ ok: false, status: 0, data: null }));

    if (payload) req.end(payload);
    else req.end();
  });
}

export function destroyLocalHttpAgent() {
  try {
    LOCAL_HTTP_AGENT.destroy();
  } catch {}
}
