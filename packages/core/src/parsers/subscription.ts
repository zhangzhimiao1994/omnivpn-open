/**
 * 订阅链接识别、其他客户端深链解包与 Subscription-Userinfo 响应头解析
 * 支持：clash://, clashmeta://, sing-box://, hiddify://, shadowrocket://, sub://, v2rayng://, karing:// 以及普通 http(s):// 订阅地址
 */
import { decodeBase64, safeDecodeURIComponent } from '../utils.js';

export interface ExtractedSubscription {
  url: string;
  name?: string;
}

export interface SubscriptionUserInfo {
  uploadBytes?: number;
  downloadBytes?: number;
  totalBytes?: number;
  expireAt?: number;
}

/** 判断一个 http(s):// URL 是否更像订阅链接，而非 HTTP 代理节点 */
export function isLikelySubscriptionUrl(raw: string): boolean {
  const trimmed = raw.trim();
  if (!/^https?:\/\//i.test(trimmed)) return false;
  try {
    const u = new URL(trimmed);
    // 带用户名密码且无路径、无查询参数的，通常是 HTTP 代理节点（如 https://user:pass@host:8443）
    if ((u.username || u.password) && (u.pathname === '/' || !u.pathname) && !u.search) {
      return false;
    }
    // 包含路径、查询参数或典型订阅后缀/关键词，一律视为订阅 URL
    if (
      u.search.length > 1 ||
      (u.pathname && u.pathname !== '/') ||
      /subscribe|sub|clash|v2ray|sing|yaml|yml|json|txt|conf/i.test(trimmed)
    ) {
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

/**
 * 从任意粘贴文本、剪贴板内容、其他软件分享深链或带中文说明的分享文案中提取远程订阅 URL
 */
export function extractSubscriptionUrl(rawText: string): ExtractedSubscription | null {
  const trimmed = rawText.trim();
  if (!trimmed) return null;

  // 若包含多行代理协议节点（如 vless:// + hy2://），不是单个订阅 URL
  const nonEmptyLines = trimmed.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const proxyLineCount = nonEmptyLines.filter((l) =>
    /^(vless|vmess|ss|ssr|trojan|hy2|hysteria2|hysteria|tuic|anytls|shadowtls|wg|wireguard|amneziawg|ssh|naive\+|juicity|mieru|socks5?):\/\//i.test(l),
  ).length;
  if (proxyLineCount > 0) return null;

  // 1. 解析主流客户端深链
  // clash://install-config?url=...&name=...
  // clashmeta://install-config?url=...
  // sing-box://import-remote-profile?url=...#name
  // v2rayng://install-sub?url=...&name=...
  // karing://install-config?url=...
  const deepLinkMatch = trimmed.match(
    /(clash|clashmeta|clash-verge|sing-box|v2rayng|karing|nekobox|stash):\/\/[^\s]+/i,
  );
  if (deepLinkMatch) {
    try {
      const u = new URL(deepLinkMatch[0]);
      const targetUrl = u.searchParams.get('url') || u.searchParams.get('uri');
      if (targetUrl && /^https?:\/\//i.test(targetUrl)) {
        const name =
          u.searchParams.get('name') ||
          (u.hash ? safeDecodeURIComponent(u.hash.slice(1)) : undefined) ||
          undefined;
        return { url: targetUrl, name };
      }
    } catch { /* ignore */ }
  }

  // 2. hiddify://import/https://...
  const hiddifyMatch = trimmed.match(/hiddify:\/\/import\/(https?:\/\/[^\s]+)/i);
  if (hiddifyMatch) {
    const rawUrl = hiddifyMatch[1];
    const hashIdx = rawUrl.indexOf('#');
    return {
      url: hashIdx >= 0 ? rawUrl.slice(0, hashIdx) : rawUrl,
      name: hashIdx >= 0 ? safeDecodeURIComponent(rawUrl.slice(hashIdx + 1)) : undefined,
    };
  }

  // 3. shadowrocket://add/sub://base64 或 sub://base64#name
  const subSchemeMatch = trimmed.match(/(?:shadowrocket:\/\/add\/)?sub:\/\/([A-Za-z0-9+/=_-]+)(?:#([^\s]+))?/i);
  if (subSchemeMatch) {
    try {
      const decoded = decodeBase64(subSchemeMatch[1]).trim();
      if (/^https?:\/\//i.test(decoded)) {
        const name = subSchemeMatch[2] ? safeDecodeURIComponent(subSchemeMatch[2]) : undefined;
        return { url: decoded, name };
      }
    } catch { /* ignore */ }
  }

  // 4. 直接粘贴的 http(s):// 订阅链接，或混在分享文案中的单个订阅链接
  if (nonEmptyLines.length <= 4 && !/^\s*(proxies|outbounds|\[Interface\]|\[Proxy\]|client\b)/im.test(trimmed)) {
    const httpMatches = trimmed.match(/https?:\/\/[^\s"'<>]+/gi);
    if (httpMatches && httpMatches.length === 1 && isLikelySubscriptionUrl(httpMatches[0])) {
      const rawUrl = httpMatches[0];
      const hashIdx = rawUrl.indexOf('#');
      const cleanUrl = hashIdx >= 0 ? rawUrl.slice(0, hashIdx) : rawUrl;
      const hashName = hashIdx >= 0 ? safeDecodeURIComponent(rawUrl.slice(hashIdx + 1)) : undefined;
      return { url: cleanUrl, name: hashName };
    }
  }

  return null;
}

/** 解析机场响应头 Subscription-Userinfo: upload=123; download=456; total=789; expire=1799999999 */
export function parseSubscriptionUserInfo(headerValue: string | null | undefined): SubscriptionUserInfo {
  if (!headerValue) return {};
  const result: SubscriptionUserInfo = {};
  for (const part of headerValue.split(';')) {
    const [k, v] = part.split('=').map((s) => s.trim().toLowerCase());
    const num = Number(v);
    if (!Number.isFinite(num)) continue;
    if (k === 'upload') result.uploadBytes = num;
    else if (k === 'download') result.downloadBytes = num;
    else if (k === 'total') result.totalBytes = num;
    else if (k === 'expire' && num > 0) result.expireAt = num * 1000;
  }
  return result;
}
