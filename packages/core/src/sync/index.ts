/**
 * 六端零知识端到端加密云同步协议 (Windows / macOS / Linux / Android / iOS / HarmonyOS)
 * 采用标准 Web Crypto API (PBKDF2-SHA256 + AES-256-GCM)，服务端永远无法获知节点与规则明文
 */
import type { SyncConfig, SyncPayload } from '../types/index.js';
import { getNodeFingerprint } from '../substore/index.js';

export interface EncryptedVaultEnvelope {
  format: 'omnivpn-vault-v1';
  salt: string;       // Base64
  iv: string;         // Base64
  ciphertext: string; // Base64
  updatedAt: number;
  deviceId: string;
  devicePlatform: string;
}

/** 自定义 HTTP 客户端接口（Android/iOS 端可传入原生客户端绕过 WebView CORS） */
export type SyncHttpClient = (req: {
  url: string;
  method: 'GET' | 'POST' | 'PUT' | 'PATCH';
  headers?: Record<string, string>;
  body?: string;
}) => Promise<{ ok: boolean; status: number; text: string; error?: string }>;

const defaultSyncHttpClient: SyncHttpClient = async (req) => {
  try {
    const res = await fetch(req.url, {
      method: req.method,
      headers: req.headers,
      body: req.body,
    });
    return { ok: res.ok, status: res.status, text: await res.text() };
  } catch (err) {
    return {
      ok: false,
      status: 0,
      text: '',
      error: err instanceof Error ? err.message : String(err),
    };
  }
};

export interface SyncConfigStatus {
  configured: boolean;
  canPush: boolean;
  canPull: boolean;
  providerLabel: string;
  reason?: string;
}

const MOBILE_PLATFORMS = new Set(['android', 'ios', 'harmonyos']);

function getProviderLabel(provider: SyncConfig['provider']): string {
  if (provider === 'gist') return 'GitHub Gist';
  if (provider === 'webdav') return 'WebDAV';
  return 'OmniSync';
}

function isLocalhostEndpoint(endpoint: string): boolean {
  const trimmed = endpoint.trim();
  if (!trimmed) return false;
  try {
    const host = new URL(trimmed).hostname.toLowerCase();
    return host === '127.0.0.1' || host === 'localhost' || host === '::1';
  } catch {
    return /\b(127\.0\.0\.1|localhost)\b/i.test(trimmed);
  }
}

/** 检测云同步配置就绪状态（区分可推送/可拉取与手机端误配 127.0.0.1） */
export function getSyncConfigStatus(config: SyncConfig, platform?: string): SyncConfigStatus {
  const providerLabel = getProviderLabel(config.provider);
  const passphrase = (config.encryptionPassphrase || '').trim();
  if (passphrase.length < 4) {
    return {
      configured: false,
      canPush: false,
      canPull: false,
      providerLabel,
      reason: '请先设置至少 4 位的端到端加密口令',
    };
  }

  if (config.provider === 'gist') {
    if (!config.token?.trim()) {
      return {
        configured: false,
        canPush: false,
        canPull: false,
        providerLabel,
        reason: '请填写具有 gist 权限的 GitHub Token',
      };
    }
    const gistId = (config.vaultId || '').trim();
    if (!gistId || gistId === 'default') {
      return {
        configured: true,
        canPush: true,
        canPull: false,
        providerLabel,
        reason: '尚未生成 Gist ID，请先点「加密推送」自动创建，或扫码导入另一台设备的配对码',
      };
    }
    return { configured: true, canPush: true, canPull: true, providerLabel };
  }

  if (config.provider === 'webdav') {
    if (!config.endpoint?.trim()) {
      return {
        configured: false,
        canPush: false,
        canPull: false,
        providerLabel,
        reason: '请填写 WebDAV 目录地址（如坚果云 https://dav.jianguoyun.com/dav/OmniVPN）',
      };
    }
    if (!config.username?.trim() || !config.token?.trim()) {
      return {
        configured: false,
        canPush: false,
        canPull: false,
        providerLabel,
        reason: '请填写 WebDAV 用户名与应用密码',
      };
    }
    return { configured: true, canPush: true, canPull: true, providerLabel };
  }

  // omnisync
  if (!config.endpoint?.trim()) {
    return {
      configured: false,
      canPush: false,
      canPull: false,
      providerLabel,
      reason: '请填写自建 OmniSync 服务端地址',
    };
  }
  const activePlatform = (platform || config.devicePlatform || '').toLowerCase();
  if (MOBILE_PLATFORMS.has(activePlatform) && isLocalhostEndpoint(config.endpoint)) {
    return {
      configured: false,
      canPush: false,
      canPull: false,
      providerLabel,
      reason: '手机端无法连接本机 127.0.0.1，请改用 GitHub Gist / 坚果云 WebDAV，或填写局域网/公网地址',
    };
  }
  return { configured: true, canPush: true, canPull: true, providerLabel };
}

function formatSyncHttpError(
  providerLabel: string,
  action: '推送' | '拉取',
  res: { status: number; text: string; error?: string },
): string {
  if (res.status === 0) {
    const detail = res.error?.trim();
    return `${providerLabel}${action}失败：无法连接服务器（请检查网络/代理或服务端地址${detail ? `：${detail}` : ''}）`;
  }
  if (res.status === 401 || res.status === 403) {
    return `${providerLabel}${action}失败：认证失败（HTTP ${res.status}），请检查 Token 或账号应用密码及权限`;
  }
  if (res.status === 404) {
    return `${providerLabel}${action}失败：云端尚未找到同步文件（HTTP 404），请先在已有配置的设备点「加密推送」`;
  }
  if (res.status === 409) {
    return `${providerLabel}${action}失败：目标目录不存在（HTTP 409），请先在网盘中新建对应文件夹`;
  }
  return `${providerLabel}${action}失败：HTTP ${res.status}`;
}

function bytesToBase64(bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return globalThis.btoa(bin);
}

function base64ToBytes(b64: string): Uint8Array {
  const bin = globalThis.atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

async function deriveAesKey(passphrase: string, salt: Uint8Array): Promise<CryptoKey> {
  const cryptoApi = globalThis.crypto;
  const keyMaterial = await cryptoApi.subtle.importKey(
    'raw',
    new TextEncoder().encode(passphrase),
    'PBKDF2',
    false,
    ['deriveKey'],
  );
  return cryptoApi.subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt: salt as BufferSource,
      iterations: 100_000,
      hash: 'SHA-256',
    },
    keyMaterial,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
}

/** 端到端加密同步负载 */
export async function encryptSyncPayload(
  payload: SyncPayload,
  passphrase: string,
): Promise<EncryptedVaultEnvelope> {
  if (!passphrase || passphrase.length < 4) {
    throw new Error('同步加密口令至少需要 4 个字符');
  }
  const cryptoApi = globalThis.crypto;
  const salt = cryptoApi.getRandomValues(new Uint8Array(16));
  const iv = cryptoApi.getRandomValues(new Uint8Array(12));
  const key = await deriveAesKey(passphrase, salt);
  const plaintext = new TextEncoder().encode(JSON.stringify(payload));
  const encrypted = await cryptoApi.subtle.encrypt({ name: 'AES-GCM', iv }, key, plaintext);

  return {
    format: 'omnivpn-vault-v1',
    salt: bytesToBase64(salt),
    iv: bytesToBase64(iv),
    ciphertext: bytesToBase64(new Uint8Array(encrypted)),
    updatedAt: payload.updatedAt,
    deviceId: payload.deviceId,
    devicePlatform: payload.devicePlatform,
  };
}

/** 端到端解密同步负载 */
export async function decryptSyncPayload(
  envelope: EncryptedVaultEnvelope,
  passphrase: string,
): Promise<SyncPayload> {
  if (envelope.format !== 'omnivpn-vault-v1') {
    throw new Error('不支持的同步密文版本');
  }
  try {
    const salt = base64ToBytes(envelope.salt);
    const iv = base64ToBytes(envelope.iv);
    const ciphertext = base64ToBytes(envelope.ciphertext);
    const key = await deriveAesKey(passphrase, salt);
    const decrypted = await globalThis.crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: iv as BufferSource },
      key,
      ciphertext as BufferSource,
    );
    return JSON.parse(new TextDecoder().decode(decrypted)) as SyncPayload;
  } catch {
    throw new Error('解密失败：端到端加密口令不匹配，或云端同步数据已损坏');
  }
}

/**
 * 六端冲突合并算法（保留两边新增节点/规则，同指纹节点以较新时间戳为准）
 */
export function mergeSyncPayloads(local: SyncPayload, remote: SyncPayload): SyncPayload {
  const preferRemote = remote.updatedAt >= local.updatedAt;

  // 合并节点（按指纹去重）
  const nodeMap = new Map<string, SyncPayload['nodes'][number]>();
  const firstNodes = preferRemote ? local.nodes : remote.nodes;
  const secondNodes = preferRemote ? remote.nodes : local.nodes;
  for (const n of firstNodes) nodeMap.set(getNodeFingerprint(n), n);
  for (const n of secondNodes) nodeMap.set(getNodeFingerprint(n), n);

  // 合并订阅源（按 ID）
  const subMap = new Map<string, SyncPayload['subscriptions'][number]>();
  for (const s of preferRemote ? local.subscriptions : remote.subscriptions) subMap.set(s.id, s);
  for (const s of preferRemote ? remote.subscriptions : local.subscriptions) subMap.set(s.id, s);

  // 合并策略组（按 ID）
  const groupMap = new Map<string, SyncPayload['proxyGroups'][number]>();
  for (const g of preferRemote ? (local.proxyGroups || []) : (remote.proxyGroups || [])) groupMap.set(g.id, g);
  for (const g of preferRemote ? (remote.proxyGroups || []) : (local.proxyGroups || [])) groupMap.set(g.id, g);

  // 合并链式代理（按 ID）
  const chainMap = new Map<string, SyncPayload['chains'][number]>();
  for (const c of preferRemote ? local.chains : remote.chains) chainMap.set(c.id, c);
  for (const c of preferRemote ? remote.chains : local.chains) chainMap.set(c.id, c);

  // 合并规则（按 type+value+target）
  const ruleMap = new Map<string, SyncPayload['rules'][number]>();
  const rKey = (r: SyncPayload['rules'][number]) => `${r.type}|${r.value}|${r.target}`;
  for (const r of preferRemote ? local.rules : remote.rules) ruleMap.set(rKey(r), r);
  for (const r of preferRemote ? remote.rules : local.rules) ruleMap.set(rKey(r), r);

  // 合并重写规则
  const rwMap = new Map<string, SyncPayload['rewrites'][number]>();
  for (const rw of preferRemote ? local.rewrites : remote.rewrites) rwMap.set(rw.pattern, rw);
  for (const rw of preferRemote ? remote.rewrites : local.rewrites) rwMap.set(rw.pattern, rw);

  // 合并 JS 覆写脚本
  const ovMap = new Map<string, NonNullable<SyncPayload['overrideScripts']>[number]>();
  for (const ov of preferRemote ? (local.overrideScripts || []) : (remote.overrideScripts || [])) ovMap.set(ov.id, ov);
  for (const ov of preferRemote ? (remote.overrideScripts || []) : (local.overrideScripts || [])) ovMap.set(ov.id, ov);

  return {
    schemaVersion: Math.max(local.schemaVersion, remote.schemaVersion),
    updatedAt: Math.max(local.updatedAt, remote.updatedAt),
    deviceId: local.deviceId,
    devicePlatform: local.devicePlatform,
    subscriptions: Array.from(subMap.values()),
    nodes: Array.from(nodeMap.values()),
    proxyGroups: Array.from(groupMap.values()),
    chains: Array.from(chainMap.values()),
    rules: Array.from(ruleMap.values()),
    rewrites: Array.from(rwMap.values()),
    overrideScripts: Array.from(ovMap.values()),
    scenarios: preferRemote ? remote.scenarios : local.scenarios,
    subStorePipeline: preferRemote ? remote.subStorePipeline : local.subStorePipeline,
  };
}

/** 编码跨端同步配对二维码链接 (omnivpn-sync://...) */
export function encodeSyncPairingUri(config: SyncConfig): string {
  const payload = {
    v: 1,
    provider: config.provider,
    endpoint: config.endpoint,
    username: config.username || '',
    token: config.token || '',
    vaultId: config.vaultId || '',
    encryptionPassphrase: config.encryptionPassphrase || '',
  };
  const bytes = new TextEncoder().encode(JSON.stringify(payload));
  return `omnivpn-sync://${bytesToBase64(bytes)}`;
}

/** 解码跨端同步配对链接 */
export function decodeSyncPairingUri(raw: string): Partial<SyncConfig> | null {
  const trimmed = raw.trim();
  if (!trimmed.startsWith('omnivpn-sync://')) return null;
  try {
    const b64 = trimmed.slice('omnivpn-sync://'.length).trim();
    const json = new TextDecoder().decode(base64ToBytes(b64));
    const parsed = JSON.parse(json) as {
      provider?: SyncConfig['provider'];
      endpoint?: string;
      username?: string;
      token?: string;
      vaultId?: string;
      encryptionPassphrase?: string;
    };
    if (!parsed.provider || !['omnisync', 'webdav', 'gist'].includes(parsed.provider)) return null;
    return {
      enabled: true,
      provider: parsed.provider,
      endpoint: parsed.endpoint || '',
      username: parsed.username || '',
      token: parsed.token || '',
      vaultId: parsed.vaultId || '',
      encryptionPassphrase: parsed.encryptionPassphrase || '',
    };
  } catch {
    return null;
  }
}

/** 推送加密数据包到 WebDAV / GitHub Gist / OmniSync */
export async function pushEncryptedVault(
  config: SyncConfig,
  payload: SyncPayload,
  httpClient: SyncHttpClient = defaultSyncHttpClient,
): Promise<{ ok: boolean; updatedAt: number; vaultId?: string; message: string }> {
  const envelope = await encryptSyncPayload(payload, config.encryptionPassphrase);
  const body = JSON.stringify(envelope);

  if (config.provider === 'omnisync') {
    if (!config.endpoint?.trim()) throw new Error('请填写 OmniSync 服务端地址');
    const url = `${config.endpoint.replace(/\/$/, '')}/api/vault/${encodeURIComponent(config.vaultId || 'default')}`;
    const res = await httpClient({
      url,
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        ...(config.token ? { Authorization: `Bearer ${config.token}` } : {}),
      },
      body,
    });
    if (!res.ok) throw new Error(formatSyncHttpError('OmniSync', '推送', res));
    return {
      ok: true,
      updatedAt: envelope.updatedAt,
      vaultId: config.vaultId || 'default',
      message: '已加密推送到 OmniSync 六端同步中枢',
    };
  }

  if (config.provider === 'webdav') {
    if (!config.endpoint?.trim()) throw new Error('请填写 WebDAV 目录地址');
    const url = `${config.endpoint.replace(/\/$/, '')}/omnivpn-vault.json`;
    const auth = bytesToBase64(new TextEncoder().encode(`${config.username || ''}:${config.token || ''}`));
    const res = await httpClient({
      url,
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Basic ${auth}` },
      body,
    });
    if (!res.ok) throw new Error(formatSyncHttpError('WebDAV', '推送', res));
    return { ok: true, updatedAt: envelope.updatedAt, message: '已加密推送到 WebDAV 网盘' };
  }

  // GitHub Gist：若未填 Gist ID 则自动创建一个私有 Gist 并返回 ID
  if (!config.token?.trim()) throw new Error('请填写具有 gist 权限的 GitHub Token');
  const existingGistId = (config.vaultId || '').trim();
  const isCreate = !existingGistId || existingGistId === 'default';
  const url = isCreate
    ? 'https://api.github.com/gists'
    : `https://api.github.com/gists/${encodeURIComponent(existingGistId)}`;
  const res = await httpClient({
    url,
    method: isCreate ? 'POST' : 'PATCH',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/vnd.github+json',
      Authorization: `Bearer ${config.token.trim()}`,
    },
    body: JSON.stringify({
      ...(isCreate ? { description: 'OmniVPN Encrypted Multi-Device Sync Vault', public: false } : {}),
      files: { 'omnivpn-vault.json': { content: body } },
    }),
  });
  if (!res.ok) throw new Error(formatSyncHttpError('GitHub Gist', '推送', res));
  let createdId = existingGistId;
  try {
    const parsed = JSON.parse(res.text) as { id?: string };
    if (parsed.id) createdId = parsed.id;
  } catch { /* ignore */ }
  return {
    ok: true,
    updatedAt: envelope.updatedAt,
    vaultId: createdId,
    message: isCreate ? `已自动创建私有 Gist (${createdId}) 并加密推送` : '已加密推送到 GitHub Gist',
  };
}

/** 从远程拉取并解密六端同步数据包 */
export async function pullEncryptedVault(
  config: SyncConfig,
  httpClient: SyncHttpClient = defaultSyncHttpClient,
): Promise<SyncPayload> {
  if (!config.encryptionPassphrase || config.encryptionPassphrase.trim().length < 4) {
    throw new Error('同步加密口令至少需要 4 个字符，请先完成云同步配置');
  }
  let envelope: EncryptedVaultEnvelope;

  if (config.provider === 'omnisync') {
    if (!config.endpoint?.trim()) throw new Error('请填写 OmniSync 服务端地址');
    const url = `${config.endpoint.replace(/\/$/, '')}/api/vault/${encodeURIComponent(config.vaultId || 'default')}`;
    const res = await httpClient({
      url,
      method: 'GET',
      headers: config.token ? { Authorization: `Bearer ${config.token}` } : {},
    });
    if (!res.ok) throw new Error(formatSyncHttpError('OmniSync', '拉取', res));
    envelope = JSON.parse(res.text) as EncryptedVaultEnvelope;
  } else if (config.provider === 'webdav') {
    if (!config.endpoint?.trim()) throw new Error('请填写 WebDAV 目录地址');
    const url = `${config.endpoint.replace(/\/$/, '')}/omnivpn-vault.json`;
    const auth = bytesToBase64(new TextEncoder().encode(`${config.username || ''}:${config.token || ''}`));
    const res = await httpClient({
      url,
      method: 'GET',
      headers: { Authorization: `Basic ${auth}` },
    });
    if (!res.ok) throw new Error(formatSyncHttpError('WebDAV', '拉取', res));
    envelope = JSON.parse(res.text) as EncryptedVaultEnvelope;
  } else {
    const gistId = (config.vaultId || '').trim();
    if (!config.token?.trim() || !gistId || gistId === 'default') {
      throw new Error('请填写 GitHub Token 与 Gist ID（或先点「加密推送」自动创建，或扫码导入配对码）');
    }
    const url = `https://api.github.com/gists/${encodeURIComponent(gistId)}`;
    const res = await httpClient({
      url,
      method: 'GET',
      headers: {
        Accept: 'application/vnd.github+json',
        Authorization: `Bearer ${config.token.trim()}`,
      },
    });
    if (!res.ok) throw new Error(formatSyncHttpError('GitHub Gist', '拉取', res));
    const gist = JSON.parse(res.text) as { files?: Record<string, { content?: string }> };
    const content = gist.files?.['omnivpn-vault.json']?.content;
    if (!content) throw new Error('Gist 中未找到 omnivpn-vault.json');
    envelope = JSON.parse(content) as EncryptedVaultEnvelope;
  }

  return decryptSyncPayload(envelope, config.encryptionPassphrase);
}
