/**
 * OmniVPN 运行时安全加密与防滥用模块（纯 WebCrypto 标准 API，全平台通用）
 * 提供：
 * 1. AES-256-GCM + PBKDF2-SHA256 + AAD 应用身份绑定加密信封（防篡改、防异壳解密）
 * 2. 自托管私有订阅 HMAC-SHA256 防盗链令牌签发与过期校验
 * 3. 按 IP 滑动窗口防刷限流器（保护 /sub 与 OmniSync 服务端）
 * 4. 纯开源非商业版本与核心完整性元数据契约
 */
import { decodeBase64, encodeBase64 } from '../utils.js';

export const APP_IDENTITY = 'com.omnivpn.app';

export interface SealedEnvelope {
  format: 'omnivpn-seal-v1';
  alg: 'AES-256-GCM';
  kdf: 'PBKDF2-SHA256';
  iterations: number;
  salt: string;
  iv: string;
  aad: string;
  ciphertext: string;
  createdAt: number;
}

export interface CoreEditionInfo {
  edition: 'open' | 'community';
  sealed: boolean;
  appId: string;
  protectedModules: string[];
  integrityHash?: string;
  builtAt?: number;
}

const PBKDF2_ITERATIONS = 120_000;

function bytesToBase64(bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return encodeBase64(bin);
}

function base64ToBytes(b64: string): Uint8Array {
  const bin = decodeBase64(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function bytesToHex(bytes: Uint8Array): string {
  let hex = '';
  for (let i = 0; i < bytes.length; i++) {
    hex += bytes[i].toString(16).padStart(2, '0');
  }
  return hex;
}

function constantTimeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

async function deriveAesKey(secret: string, salt: Uint8Array, iterations: number): Promise<CryptoKey> {
  const enc = new TextEncoder();
  const baseKey = await crypto.subtle.importKey(
    'raw',
    enc.encode(secret),
    { name: 'PBKDF2' },
    false,
    ['deriveKey'],
  );
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt: salt as BufferSource, iterations, hash: 'SHA-256' },
    baseKey,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
}

/** 使用 PBKDF2-SHA256 + AES-256-GCM + AAD 封装敏感配置或核心负载 */
export async function sealPayload(
  plaintext: string,
  secret: string,
  aad: string = APP_IDENTITY,
): Promise<SealedEnvelope> {
  if (!secret || secret.length < 8) {
    throw new Error('加密密钥长度至少需要 8 个字符');
  }
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await deriveAesKey(secret, salt, PBKDF2_ITERATIONS);
  const enc = new TextEncoder();
  const cipherBuf = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv: iv as BufferSource, additionalData: enc.encode(aad) as BufferSource },
    key,
    enc.encode(plaintext),
  );
  return {
    format: 'omnivpn-seal-v1',
    alg: 'AES-256-GCM',
    kdf: 'PBKDF2-SHA256',
    iterations: PBKDF2_ITERATIONS,
    salt: bytesToBase64(salt),
    iv: bytesToBase64(iv),
    aad,
    ciphertext: bytesToBase64(new Uint8Array(cipherBuf)),
    createdAt: Date.now(),
  };
}

/** 解封并校验 AAD 与密文完整性（任何 1 字节篡改或异壳 AAD 均直接拒绝） */
export async function unsealPayload(
  envelope: SealedEnvelope,
  secret: string,
  expectedAad: string = APP_IDENTITY,
): Promise<string> {
  if (envelope.format !== 'omnivpn-seal-v1' || envelope.alg !== 'AES-256-GCM') {
    throw new Error('无效的加密信封格式');
  }
  if (envelope.aad !== expectedAad) {
    throw new Error('应用身份校验失败（AAD 不匹配，疑似异壳篡改）');
  }
  const salt = base64ToBytes(envelope.salt);
  const iv = base64ToBytes(envelope.iv);
  const cipherBytes = base64ToBytes(envelope.ciphertext);
  const key = await deriveAesKey(secret, salt, envelope.iterations || PBKDF2_ITERATIONS);
  const enc = new TextEncoder();
  const plainBuf = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: iv as BufferSource, additionalData: enc.encode(expectedAad) as BufferSource },
    key,
    cipherBytes as BufferSource,
  );
  return new TextDecoder().decode(plainBuf);
}

/** 签发自托管私有订阅防盗链 HMAC-SHA256 令牌 */
export async function signSubscriptionToken(
  serverId: string,
  userId: string,
  secret: string,
  expiresAtSec: number,
): Promise<string> {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    'raw',
    enc.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const payload = `${serverId}:${userId}:${expiresAtSec}`;
  const sig = await crypto.subtle.sign('HMAC', key, enc.encode(payload));
  return bytesToHex(new Uint8Array(sig));
}

/** 校验订阅防盗链令牌（常量时间比对 + 过期拦截） */
export async function verifySubscriptionToken(
  serverId: string,
  userId: string,
  secret: string,
  expiresAtSec: number,
  sig: string,
  nowSec: number = Math.floor(Date.now() / 1000),
): Promise<{ valid: boolean; reason?: string }> {
  if (!sig || !Number.isFinite(expiresAtSec)) {
    return { valid: false, reason: '缺少有效签名参数' };
  }
  if (expiresAtSec < nowSec) {
    return { valid: false, reason: '订阅签名已过期' };
  }
  const expected = await signSubscriptionToken(serverId, userId, secret, expiresAtSec);
  if (!constantTimeEqual(expected, sig.trim().toLowerCase())) {
    return { valid: false, reason: '订阅签名校验失败' };
  }
  return { valid: true };
}

/** 轻量级滑动窗口防刷限流器（按 IP / 设备防爆破与防白嫖） */
export class SlidingWindowRateLimiter {
  private readonly buckets = new Map<string, number[]>();

  constructor(
    private readonly maxRequests = 30,
    private readonly windowMs = 60_000,
  ) {}

  allow(key: string, nowMs: number = Date.now()): {
    allowed: boolean;
    remaining: number;
    retryAfterSec: number;
  } {
    const cutoff = nowMs - this.windowMs;
    const list = (this.buckets.get(key) || []).filter((ts) => ts > cutoff);
    if (list.length >= this.maxRequests) {
      const oldest = list[0] || nowMs;
      const retryAfterSec = Math.max(1, Math.ceil((oldest + this.windowMs - nowMs) / 1000));
      this.buckets.set(key, list);
      return { allowed: false, remaining: 0, retryAfterSec };
    }
    list.push(nowMs);
    this.buckets.set(key, list);
    // 定期清理过期桶防止内存增长
    if (this.buckets.size > 2000) {
      for (const [k, v] of this.buckets) {
        if (v.length === 0 || v[v.length - 1] <= cutoff) this.buckets.delete(k);
      }
    }
    return {
      allowed: true,
      remaining: Math.max(0, this.maxRequests - list.length),
      retryAfterSec: 0,
    };
  }
}
