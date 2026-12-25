/**
 * 跨平台通用工具函数（纯 JS 实现，兼容浏览器/WebView/Node/Electron/鸿蒙 ArkWeb）
 */

/** 生成稳定的短 ID */
export function generateId(prefix = 'id'): string {
  const rand = Math.random().toString(36).slice(2, 10);
  const ts = Date.now().toString(36);
  return `${prefix}_${ts}_${rand}`;
}

/** 兼容 URL-Safe 与无补齐的 Base64 解码为 UTF-8 字符串 */
export function decodeBase64(input: string): string {
  const cleaned = input.trim().replace(/-/g, '+').replace(/_/g, '/');
  const padLen = (4 - (cleaned.length % 4)) % 4;
  const padded = cleaned + '='.repeat(padLen);

  const binary = globalThis.atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new TextDecoder('utf-8', { fatal: false }).decode(bytes);
}

/** UTF-8 字符串编码为标准 Base64 */
export function encodeBase64(input: string): string {
  const bytes = new TextEncoder().encode(input);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return globalThis.btoa(binary);
}

/** 安全 URL 解码 */
export function safeDecodeURIComponent(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

/** 判断字符串是否可能是 Base64 编码的节点列表 */
export function looksLikeBase64(raw: string): boolean {
  const trimmed = raw.trim();
  if (trimmed.length < 16 || trimmed.includes('://') || trimmed.includes('\n')) {
    return false;
  }
  return /^[A-Za-z0-9+/=_-]+$/.test(trimmed);
}

/** 安全解析端口号 */
export function parsePort(value: unknown, fallback = 443): number {
  const num = typeof value === 'number' ? value : Number.parseInt(String(value ?? ''), 10);
  if (Number.isFinite(num) && num >= 1 && num <= 65535) {
    return num;
  }
  return fallback;
}
