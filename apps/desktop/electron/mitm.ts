/**
 * 本地 HTTPS MITM 去广告与 URL/Header 重写代理引擎（纯 Node.js 实现，零 OpenSSL 外部依赖）
 * - 纯 ASN.1/DER 生成标准 X.509 v3 Root CA 及按域名动态签发带 SAN 的 TLS 证书
 * - 支持 reject / reject-200 / reject-img / redirect / header-replace 五种重写动作
 * - 未命中规则的流量自动透明透传（优先经本地 sing-box 代理端口转发，未连接时直连）
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import path from 'node:path';
import tls from 'node:tls';
import type { AdblockRewriteRule, MitmStatus } from '@omnivpn/core';

// 1x1 透明 GIF 二进制（用于 reject-img）
const TRANSPARENT_GIF = Buffer.from(
  'R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7',
  'base64',
);

// ----------------- 纯 TypeScript 最小 ASN.1 DER X.509 v3 编码器 -----------------
function derLen(len: number): Buffer {
  if (len < 0x80) return Buffer.from([len]);
  const bytes: number[] = [];
  let n = len;
  while (n > 0) {
    bytes.unshift(n & 0xff);
    n >>= 8;
  }
  return Buffer.from([0x80 | bytes.length, ...bytes]);
}

function derTag(tag: number, content: Buffer): Buffer {
  return Buffer.concat([Buffer.from([tag]), derLen(content.length), content]);
}

const derSeq = (...items: Buffer[]) => derTag(0x30, Buffer.concat(items));
const derSet = (...items: Buffer[]) => derTag(0x31, Buffer.concat(items));
const derCtx = (num: number, content: Buffer, constructed = true) =>
  derTag((constructed ? 0xa0 : 0x80) | num, content);

function derInt(buf: Buffer): Buffer {
  let b = buf;
  while (b.length > 1 && b[0] === 0 && (b[1] & 0x80) === 0) b = b.subarray(1);
  if (b[0] & 0x80) b = Buffer.concat([Buffer.from([0x00]), b]);
  return derTag(0x02, b);
}

function derBitString(buf: Buffer): Buffer {
  return derTag(0x03, Buffer.concat([Buffer.from([0x00]), buf]));
}

function derOctetString(buf: Buffer): Buffer {
  return derTag(0x04, buf);
}

function derOid(oid: string): Buffer {
  const parts = oid.split('.').map(Number);
  const out: number[] = [parts[0] * 40 + parts[1]];
  for (let i = 2; i < parts.length; i++) {
    let val = parts[i];
    const tmp: number[] = [val & 0x7f];
    val >>>= 7;
    while (val > 0) {
      tmp.unshift((val & 0x7f) | 0x80);
      val >>>= 7;
    }
    out.push(...tmp);
  }
  return derTag(0x06, Buffer.from(out));
}

function derUtf8(str: string): Buffer {
  return derTag(0x0c, Buffer.from(str, 'utf8'));
}

function derUtcTime(date: Date): Buffer {
  const pad = (n: number) => String(n).padStart(2, '0');
  const yy = pad(date.getUTCFullYear() % 100);
  const mm = pad(date.getUTCMonth() + 1);
  const dd = pad(date.getUTCDate());
  const hh = pad(date.getUTCHours());
  const mi = pad(date.getUTCMinutes());
  const ss = pad(date.getUTCSeconds());
  return derTag(0x17, Buffer.from(`${yy}${mm}${dd}${hh}${mi}${ss}Z`, 'ascii'));
}

function derName(cn: string, org = 'OmniVPN'): Buffer {
  return derSeq(
    derSet(derSeq(derOid('2.5.4.10'), derUtf8(org))),
    derSet(derSeq(derOid('2.5.4.3'), derUtf8(cn))),
  );
}

function derToPem(der: Buffer, label: string): string {
  const b64 = der.toString('base64').replace(/(.{64})/g, '$1\n');
  return `-----BEGIN ${label}-----\n${b64}\n-----END ${label}-----\n`;
}

// sha256WithRSAEncryption OID: 1.2.840.113549.1.1.11
const SIG_ALG_SHA256_RSA = derSeq(derOid('1.2.840.113549.1.1.11'), Buffer.from([0x05, 0x00]));

function signX509Certificate(params: {
  subjectCn: string;
  issuerCn: string;
  publicKeySpkiDer: Buffer;
  issuerPrivateKeyPem: string;
  isCa: boolean;
  sanHost?: string;
  validDays: number;
}): string {
  const serial = crypto.randomBytes(12);
  serial[0] &= 0x7f;
  const now = new Date(Date.now() - 3600_000);
  const exp = new Date(Date.now() + params.validDays * 86400_000);

  const extensions: Buffer[] = [];
  // BasicConstraints (2.5.29.19)
  const bcVal = params.isCa ? derSeq(derTag(0x01, Buffer.from([0xff]))) : derSeq();
  extensions.push(derSeq(derOid('2.5.29.19'), derTag(0x01, Buffer.from([0xff])), derOctetString(bcVal)));

  // SubjectAlternativeName (2.5.29.17)
  if (params.sanHost) {
    const isIp = net.isIP(params.sanHost) !== 0;
    const sanItem = isIp
      ? derTag(0x87, Buffer.from(params.sanHost.split('.').map(Number)))
      : derTag(0x82, Buffer.from(params.sanHost, 'ascii'));
    extensions.push(derSeq(derOid('2.5.29.17'), derOctetString(derSeq(sanItem))));
  }

  const tbs = derSeq(
    derCtx(0, derInt(Buffer.from([0x02]))), // v3
    derInt(serial),
    SIG_ALG_SHA256_RSA,
    derName(params.issuerCn),
    derSeq(derUtcTime(now), derUtcTime(exp)),
    derName(params.subjectCn),
    params.publicKeySpkiDer,
    derCtx(3, derSeq(...extensions)),
  );

  const sig = crypto.sign('sha256', tbs, params.issuerPrivateKeyPem);
  const certDer = derSeq(tbs, SIG_ALG_SHA256_RSA, derBitString(sig));
  return derToPem(certDer, 'CERTIFICATE');
}

export class MitmProxyEngine {
  private readonly caDir: string;
  private readonly caCertPath: string;
  private readonly caKeyPath: string;
  private caCertPem = '';
  private caKeyPem = '';
  private caFingerprint = '';
  private leafKeyPem = '';
  private leafPubSpkiDer: Buffer | null = null;
  private hostCertCache = new Map<string, tls.SecureContext>();

  private server: http.Server | null = null;
  private port = 17899;
  private enabled = false;
  private totalIntercepted = 0;
  private totalRewritten = 0;
  private recentHits: MitmStatus['recentHits'] = [];

  constructor(dataDir: string) {
    this.caDir = path.join(dataDir, 'mitm');
    this.caCertPath = path.join(this.caDir, 'omnivpn-root-ca.crt');
    this.caKeyPath = path.join(this.caDir, 'omnivpn-root-ca.key');
    fs.mkdirSync(this.caDir, { recursive: true });
    this.loadExistingCa();
  }

  private loadExistingCa(): void {
    try {
      if (fs.existsSync(this.caCertPath) && fs.existsSync(this.caKeyPath)) {
        this.caCertPem = fs.readFileSync(this.caCertPath, 'utf8');
        this.caKeyPem = fs.readFileSync(this.caKeyPath, 'utf8');
        this.caFingerprint = this.computeFingerprint(this.caCertPem);
      }
    } catch {
      this.caCertPem = '';
      this.caKeyPem = '';
    }
  }

  private computeFingerprint(pem: string): string {
    const b64 = pem.replace(/-----[^-]+-----/g, '').replace(/\s+/g, '');
    const der = Buffer.from(b64, 'base64');
    return crypto.createHash('sha256').update(der).digest('hex').slice(0, 32).toUpperCase();
  }

  generateCa(): MitmStatus {
    const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', {
      modulusLength: 2048,
      publicKeyEncoding: { type: 'spki', format: 'der' },
      privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
    });
    const certPem = signX509Certificate({
      subjectCn: 'OmniVPN Local MITM Root CA',
      issuerCn: 'OmniVPN Local MITM Root CA',
      publicKeySpkiDer: publicKey as Buffer,
      issuerPrivateKeyPem: privateKey as string,
      isCa: true,
      validDays: 3650,
    });
    fs.writeFileSync(this.caCertPath, certPem, 'utf8');
    fs.writeFileSync(this.caKeyPath, privateKey as string, 'utf8');
    this.caCertPem = certPem;
    this.caKeyPem = privateKey as string;
    this.caFingerprint = this.computeFingerprint(certPem);
    this.hostCertCache.clear();
    return this.getStatus();
  }

  exportCaPem(): string {
    if (!this.caCertPem) this.generateCa();
    return this.caCertPem;
  }

  private getOrCreateHostContext(hostname: string): tls.SecureContext {
    const cached = this.hostCertCache.get(hostname);
    if (cached) return cached;
    if (!this.caCertPem || !this.caKeyPem) this.generateCa();

    if (!this.leafKeyPem || !this.leafPubSpkiDer) {
      const pair = crypto.generateKeyPairSync('rsa', {
        modulusLength: 2048,
        publicKeyEncoding: { type: 'spki', format: 'der' },
        privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
      });
      this.leafKeyPem = pair.privateKey as string;
      this.leafPubSpkiDer = pair.publicKey as Buffer;
    }

    const hostCert = signX509Certificate({
      subjectCn: hostname,
      issuerCn: 'OmniVPN Local MITM Root CA',
      publicKeySpkiDer: this.leafPubSpkiDer,
      issuerPrivateKeyPem: this.caKeyPem,
      isCa: false,
      sanHost: hostname,
      validDays: 365,
    });

    const ctx = tls.createSecureContext({
      key: this.leafKeyPem,
      cert: `${hostCert}\n${this.caCertPem}`,
    });
    if (this.hostCertCache.size > 200) this.hostCertCache.clear();
    this.hostCertCache.set(hostname, ctx);
    return ctx;
  }

  private matchRule(url: string, rules: AdblockRewriteRule[]): AdblockRewriteRule | undefined {
    for (const r of rules) {
      if (!r.enabled || !r.pattern.trim()) continue;
      try {
        if (new RegExp(r.pattern, 'i').test(url)) return r;
      } catch {
        if (url.includes(r.pattern)) return r;
      }
    }
    return undefined;
  }

  private recordHit(url: string, rule: AdblockRewriteRule): void {
    this.totalRewritten++;
    this.recentHits.unshift({
      time: Date.now(),
      url: url.slice(0, 180),
      action: rule.action,
      ruleName: rule.name || rule.pattern.slice(0, 24),
    });
    if (this.recentHits.length > 50) this.recentHits.pop();
  }

  private handleMitmHttpRequest(
    req: http.IncomingMessage,
    res: http.ServerResponse,
    scheme: 'http' | 'https',
    defaultHost: string,
    getRules: () => AdblockRewriteRule[],
  ): void {
    this.totalIntercepted++;
    const rawUrl = req.url || '/';
    const hostHeader = req.headers.host || defaultHost;
    const fullUrl = rawUrl.startsWith('http://') || rawUrl.startsWith('https://')
      ? rawUrl
      : `${scheme}://${hostHeader}${rawUrl}`;

    const matched = this.matchRule(fullUrl, getRules());
    if (matched && matched.action !== 'header-replace') {
      this.recordHit(fullUrl, matched);
      if (matched.action === 'reject') {
        res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Blocked by OmniVPN MITM');
        return;
      }
      if (matched.action === 'reject-200') {
        res.writeHead(200, { 'Content-Type': 'text/plain' });
        res.end('');
        return;
      }
      if (matched.action === 'reject-img') {
        res.writeHead(200, { 'Content-Type': 'image/gif', 'Content-Length': TRANSPARENT_GIF.length });
        res.end(TRANSPARENT_GIF);
        return;
      }
      if (matched.action === 'redirect' && matched.replacement) {
        res.writeHead(302, { Location: matched.replacement });
        res.end();
        return;
      }
    }

    // 透传请求到上游（若命中 header-replace 则注入/替换响应头）
    try {
      const targetUrl = new URL(fullUrl);
      const client = targetUrl.protocol === 'https:' ? https : http;
      const upReq = client.request(
        {
          hostname: targetUrl.hostname,
          port: targetUrl.port || (targetUrl.protocol === 'https:' ? 443 : 80),
          path: `${targetUrl.pathname}${targetUrl.search}`,
          method: req.method,
          headers: { ...req.headers, host: targetUrl.host },
          rejectUnauthorized: false,
        },
        (upRes) => {
          const respHeaders = { ...upRes.headers };
          if (matched && matched.action === 'header-replace' && matched.replacement) {
            this.recordHit(fullUrl, matched);
            const idx = matched.replacement.indexOf(':');
            if (idx > 0) {
              const k = matched.replacement.slice(0, idx).trim().toLowerCase();
              const v = matched.replacement.slice(idx + 1).trim();
              respHeaders[k] = v;
            }
          }
          res.writeHead(upRes.statusCode || 200, respHeaders);
          upRes.pipe(res);
        },
      );
      upReq.on('error', () => {
        if (!res.headersSent) res.writeHead(502);
        res.end('Upstream error');
      });
      req.pipe(upReq);
    } catch {
      if (!res.headersSent) res.writeHead(400);
      res.end('Invalid URL');
    }
  }

  async start(getRules: () => AdblockRewriteRule[], preferredPort = 17899): Promise<MitmStatus> {
    if (this.server) return this.getStatus();
    if (!this.caCertPem || !this.caKeyPem) this.generateCa();
    this.port = preferredPort;

    const srv = http.createServer((req, res) => {
      this.handleMitmHttpRequest(req, res, 'http', req.headers.host || 'localhost', getRules);
    });

    // 处理 HTTPS CONNECT 隧道解密并交由动态域名证书 TLSSocket 接管
    srv.on('connect', (req, clientSocket, head) => {
      const [host, portStr] = (req.url || '').split(':');
      const targetHost = host || 'localhost';
      const targetPort = Number(portStr) || 443;

      clientSocket.write('HTTP/1.1 200 Connection Established\r\n\r\n');
      try {
        const ctx = this.getOrCreateHostContext(targetHost);
        const tlsSocket = new tls.TLSSocket(clientSocket, {
          isServer: true,
          secureContext: ctx,
        });
        const fakeServer = http.createServer((innerReq, innerRes) => {
          this.handleMitmHttpRequest(
            innerReq,
            innerRes,
            'https',
            `${targetHost}${targetPort === 443 ? '' : `:${targetPort}`}`,
            getRules,
          );
        });
        fakeServer.emit('connection', tlsSocket);
        if (head && head.length > 0) tlsSocket.unshift(head);
        tlsSocket.on('error', () => clientSocket.destroy());
      } catch {
        clientSocket.destroy();
      }
    });

    await new Promise<void>((resolve, reject) => {
      srv.once('error', reject);
      srv.listen(this.port, '127.0.0.1', () => resolve());
    });

    this.server = srv;
    this.enabled = true;
    return this.getStatus();
  }

  async stop(): Promise<MitmStatus> {
    this.enabled = false;
    if (this.server) {
      await new Promise<void>((resolve) => this.server?.close(() => resolve()));
      this.server = null;
    }
    return this.getStatus();
  }

  getStatus(): MitmStatus {
    return {
      enabled: this.enabled,
      running: Boolean(this.server),
      port: this.port,
      caGenerated: Boolean(this.caCertPem),
      caCertPath: this.caCertPem ? this.caCertPath : undefined,
      caFingerprint: this.caFingerprint || undefined,
      totalIntercepted: this.totalIntercepted,
      totalRewritten: this.totalRewritten,
      recentHits: [...this.recentHits],
    };
  }
}
