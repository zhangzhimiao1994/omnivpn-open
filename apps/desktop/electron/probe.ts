/**
 * 中性本地网络连通性与延迟诊断引擎
 * - 仅提供 TCP 握手延迟、标准 HTTP 204 延迟与下载速率测试
 * - 不包含任何针对特定海外商业/流媒体/AI 平台的解锁探测逻辑
 */
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import tls from 'node:tls';
import type { UnifiedNode } from '@omnivpn/core';

/** 探测单个节点真实 TCP 握手延迟 (ms)，失败返回 -1 */
export function probeTcpLatency(host: string, port: number, timeoutMs = 4000): Promise<number> {
  return new Promise((resolve) => {
    const start = Date.now();
    const socket = net.createConnection({ host, port });
    let settled = false;

    const finish = (ms: number) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolve(ms);
    };

    socket.setTimeout(timeoutMs);
    socket.on('connect', () => finish(Math.max(1, Date.now() - start)));
    socket.on('timeout', () => finish(-1));
    socket.on('error', () => finish(-1));
  });
}

/** 并发批量探测全部节点 TCP 延迟 */
export async function probeAllNodes(
  nodes: UnifiedNode[],
  timeoutMs = 4000,
  concurrency = 8,
): Promise<Map<string, number>> {
  const results = new Map<string, number>();
  let idx = 0;

  const workers = Array.from({ length: Math.min(concurrency, Math.max(1, nodes.length)) }, async () => {
    while (idx < nodes.length) {
      const current = nodes[idx++];
      if (!current) break;
      const ms = await probeTcpLatency(current.server, current.port, timeoutMs);
      results.set(current.id, ms);
    }
  });

  await Promise.all(workers);
  return results;
}

/** 真实 HTTP 连通性与出口 IP 检查（已连接内核时经本机混合代理端口探测） */
export async function checkRealConnectivity(
  testUrl: string,
  timeoutMs = 5000,
  proxyPort?: number,
): Promise<{
  ok: boolean;
  latencyMs: number;
  exitIp?: string;
  message: string;
}> {
  const target = testUrl || 'https://www.gstatic.com/generate_204';
  try {
    const res = await httpsProbeRequest(target, proxyPort, timeoutMs, 4096);
    let exitIp: string | undefined;
    try {
      const ipRes = await httpsProbeRequest('https://api.ipify.org?format=json', proxyPort, 3500, 2048);
      if (ipRes.status >= 200 && ipRes.status < 300) {
        const data = JSON.parse(ipRes.body) as { ip?: string };
        exitIp = data.ip;
      }
    } catch { /* 忽略出口 IP 查询失败 */ }
    const ok = res.status >= 200 && res.status < 400;
    return {
      ok,
      latencyMs: res.durationMs,
      exitIp,
      message: ok
        ? `${proxyPort ? '经代理' : '直连'}连通正常（HTTP ${res.status}，${res.durationMs} ms）`
        : `${proxyPort ? '经代理' : '直连'}返回异常 HTTP ${res.status}`,
    };
  } catch (err) {
    return {
      ok: false,
      latencyMs: -1,
      message: `${proxyPort ? `经代理(127.0.0.1:${proxyPort})` : '直连'}探测失败：${err instanceof Error ? err.message : String(err)}`,
    };
  }
}

/** 经由本机 HTTP/Mixed 代理隧道（或直连）发起 HTTPS GET 探测 */
function httpsProbeRequest(
  targetUrl: string,
  proxyPort?: number,
  timeoutMs = 4500,
  maxBytes = 32768,
  redirectsLeft = 3,
  readFullBody = false,
): Promise<{
  status: number;
  body: string;
  bytesRead: number;
  durationMs: number;
  headers: Record<string, string>;
  finalUrl: string;
}> {
  return new Promise((resolve, reject) => {
    const u = new URL(targetUrl);
    const host = u.hostname;
    const port = Number(u.port) || 443;
    const t0 = Date.now();
    let settled = false;
    let activeReq: http.ClientRequest | null = null;
    let activeConnectReq: http.ClientRequest | null = null;
    let activeSock: net.Socket | null = null;

    const cleanupSockets = () => {
      try { activeReq?.destroy(); } catch { /* ignore */ }
      try { activeConnectReq?.destroy(); } catch { /* ignore */ }
      try { activeSock?.destroy(); } catch { /* ignore */ }
    };

    const done = (fn: () => void, shouldCleanup = false) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (shouldCleanup) cleanupSockets();
      fn();
    };
    const timer = setTimeout(() => done(() => reject(new Error('timeout')), true), timeoutMs);

    const doHttps = (socket?: net.Socket) => {
      if (settled) {
        try { socket?.destroy(); } catch { /* ignore */ }
        return;
      }
      const req = https.request(
        {
          host,
          port,
          path: `${u.pathname}${u.search}`,
          method: 'GET',
          headers: {
            Host: u.host,
            'User-Agent': 'OmniVPN-Open/1.0',
            Connection: 'close',
          },
          ...(socket
            ? {
                createConnection: () =>
                  tls.connect({ socket, servername: host, rejectUnauthorized: false }),
              }
            : { rejectUnauthorized: false }),
        },
        (res) => {
          const status = res.statusCode || 0;
          const headers: Record<string, string> = {};
          for (const [k, v] of Object.entries(res.headers)) {
            if (typeof v === 'string') headers[k.toLowerCase()] = v;
            else if (Array.isArray(v)) headers[k.toLowerCase()] = v.join(', ');
          }
          if (status >= 301 && status <= 308 && headers.location && redirectsLeft > 0) {
            res.resume();
            try {
              const nextUrl = new URL(headers.location, targetUrl).toString();
              done(() => {
                httpsProbeRequest(
                  nextUrl,
                  proxyPort,
                  Math.max(1800, timeoutMs - (Date.now() - t0)),
                  maxBytes,
                  redirectsLeft - 1,
                  readFullBody,
                )
                  .then(resolve)
                  .catch(reject);
              }, true);
              return;
            } catch { /* fall through */ }
          }
          const chunks: Buffer[] = [];
          let bytesRead = 0;
          const finishOk = () =>
            done(
              () =>
                resolve({
                  status,
                  body: Buffer.concat(chunks).toString('utf8'),
                  bytesRead,
                  durationMs: Math.max(1, Date.now() - t0),
                  headers,
                  finalUrl: targetUrl,
                }),
              true,
            );
          res.on('data', (c: Buffer) => {
            if (settled) return;
            bytesRead += c.length;
            if (chunks.length === 0 || bytesRead - c.length < maxBytes) {
              chunks.push(c);
            }
            if (!readFullBody && bytesRead >= maxBytes) {
              finishOk();
            }
          });
          res.on('end', () => finishOk());
          res.on('error', (e) => done(() => reject(e), true));
        },
      );
      activeReq = req;
      req.on('error', (e) => done(() => reject(e), true));
      req.end();
    };

    if (!proxyPort) {
      doHttps();
      return;
    }

    const connectReq = http.request({
      host: '127.0.0.1',
      port: proxyPort,
      method: 'CONNECT',
      path: `${host}:${port}`,
    });
    activeConnectReq = connectReq;
    connectReq.on('connect', (res, sock) => {
      activeSock = sock;
      if (res.statusCode !== 200) {
        done(() => reject(new Error(`proxy CONNECT ${res.statusCode}`)), true);
        return;
      }
      doHttps(sock);
    });
    connectReq.on('error', (e) => done(() => reject(e), true));
    connectReq.end();
  });
}

/** 基础吞吐量测试（返回 Mbps，失败返回 -1） */
export async function probeDownloadSpeedMbps(proxyPort?: number): Promise<number> {
  try {
    const res = await httpsProbeRequest(
      'https://speed.cloudflare.com/__down?bytes=2000000',
      proxyPort,
      8000,
      4096,
      3,
      true,
    );
    if (res.status < 200 || res.status >= 400 || res.bytesRead <= 0) return -1;
    const mbps = (res.bytesRead * 8) / (res.durationMs / 1000) / 1_000_000;
    return Math.round(mbps * 10) / 10;
  } catch {
    return -1;
  }
}
