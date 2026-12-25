/**
 * OmniSync 六端零知识加密同步服务端
 * 1. 仅接收与持久化客户端本地 PBKDF2 + AES-256-GCM 加密后的密文信封，服务端永不接触明文
 * 2. 内置按 IP 滑动窗口防刷限流（60次/分钟）与 5MB 请求体上限，防止公网暴露后被恶意刷写
 */
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.OMNISYNC_PORT || 8787);
const HOST = process.env.OMNISYNC_HOST || '127.0.0.1';
const AUTH_TOKEN = process.env.OMNISYNC_TOKEN || '';
const VAULT_DIR = process.env.OMNISYNC_DIR || path.resolve(__dirname, '../../data/vaults');
const MAX_BODY_BYTES = 5 * 1024 * 1024;
const RATE_LIMIT_MAX = Number(process.env.OMNISYNC_RATE_LIMIT || 60);
const RATE_LIMIT_WINDOW_MS = 60_000;

fs.mkdirSync(VAULT_DIR, { recursive: true });

const rateBuckets = new Map<string, number[]>();
function checkRateLimit(ip: string): { allowed: boolean; retryAfterSec: number } {
  const now = Date.now();
  const cutoff = now - RATE_LIMIT_WINDOW_MS;
  const list = (rateBuckets.get(ip) || []).filter((ts) => ts > cutoff);
  if (list.length >= RATE_LIMIT_MAX) {
    const retryAfterSec = Math.max(1, Math.ceil(((list[0] || now) + RATE_LIMIT_WINDOW_MS - now) / 1000));
    rateBuckets.set(ip, list);
    return { allowed: false, retryAfterSec };
  }
  list.push(now);
  rateBuckets.set(ip, list);
  return { allowed: true, retryAfterSec: 0 };
}

function safeVaultFile(vaultId: string): string {
  const cleaned = vaultId.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 64) || 'default';
  return path.join(VAULT_DIR, `${cleaned}.json`);
}

const server = http.createServer((req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, PUT, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');

  if (req.method === 'OPTIONS') {
    res.writeHead(204);
    res.end();
    return;
  }

  const clientIp =
    (req.headers['x-forwarded-for'] as string)?.split(',')[0]?.trim() ||
    req.socket.remoteAddress ||
    'unknown';
  const rl = checkRateLimit(clientIp);
  if (!rl.allowed) {
    res.writeHead(429, { 'Content-Type': 'application/json', 'Retry-After': String(rl.retryAfterSec) });
    res.end(JSON.stringify({ error: 'Too Many Requests', retryAfterSec: rl.retryAfterSec }));
    return;
  }

  if (AUTH_TOKEN && req.headers.authorization !== `Bearer ${AUTH_TOKEN}`) {
    res.writeHead(401, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: 'Unauthorized' }));
    return;
  }

  const url = new URL(req.url || '/', `http://${req.headers.host || '127.0.0.1'}`);
  const match = url.pathname.match(/^\/api\/vault\/([^/]+)$/);
  if (!match) {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ service: 'OmniSync', status: 'ok' }));
    return;
  }

  const filePath = safeVaultFile(decodeURIComponent(match[1]));

  if (req.method === 'GET') {
    if (!fs.existsSync(filePath)) {
      res.writeHead(404, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Vault not found' }));
      return;
    }
    res.writeHead(200, { 'Content-Type': 'application/json' });
    fs.createReadStream(filePath).pipe(res);
    return;
  }

  if (req.method === 'PUT') {
    const chunks: Buffer[] = [];
    let totalBytes = 0;
    let aborted = false;
    req.on('data', (c: Buffer) => {
      totalBytes += c.length;
      if (totalBytes > MAX_BODY_BYTES) {
        aborted = true;
        res.writeHead(413, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Payload too large (max 5MB)' }));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => {
      if (aborted) return;
      try {
        const raw = Buffer.concat(chunks).toString('utf8');
        const parsed = JSON.parse(raw) as { format?: string; ciphertext?: string };
        if (parsed.format !== 'omnivpn-vault-v1' || !parsed.ciphertext) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'Invalid encrypted vault envelope' }));
          return;
        }
        fs.writeFileSync(filePath, raw, 'utf8');
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true }));
      } catch {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Invalid JSON' }));
      }
    });
    return;
  }

  res.writeHead(405);
  res.end();
});

server.listen(PORT, HOST, () => {
  console.log(`OmniSync zero-knowledge vault server listening on http://${HOST}:${PORT}`);
});
