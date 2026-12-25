/**
 * Xray / V2Ray JSON 配置解析器
 */
import type { UnifiedNode } from '../types/index.js';
import { generateId, parsePort } from '../utils.js';

export function parseXrayJson(rawText: string): { nodes: UnifiedNode[]; warnings: string[] } {
  const warnings: string[] = [];
  let doc: Record<string, unknown>;
  try {
    doc = JSON.parse(rawText) as Record<string, unknown>;
  } catch {
    return { nodes: [], warnings: ['Xray JSON 格式无效'] };
  }

  const nodes: UnifiedNode[] = [];
  const outbounds = Array.isArray(doc.outbounds) ? doc.outbounds : [];

  for (const item of outbounds) {
    if (!item || typeof item !== 'object') continue;
    const o = item as Record<string, unknown>;
    const proto = String(o.protocol || '').toLowerCase();
    const settings = (o.settings || {}) as Record<string, unknown>;
    const stream = (o.streamSettings || {}) as Record<string, unknown>;
    const security = String(stream.security || 'none').toLowerCase();
    const tlsSettings = (stream.tlsSettings || {}) as Record<string, unknown>;
    const realitySettings = (stream.realitySettings || {}) as Record<string, unknown>;

    const baseTls = {
      enabled: security === 'tls' || security === 'reality',
      sni: String(tlsSettings.serverName || realitySettings.serverName || '') || undefined,
      fingerprint: String(tlsSettings.fingerprint || realitySettings.fingerprint || '') || undefined,
      reality: security === 'reality'
        ? {
            publicKey: String(realitySettings.publicKey || ''),
            shortId: String(realitySettings.shortId || ''),
            spiderX: String(realitySettings.spiderX || '/'),
          }
        : undefined,
    };

    if (proto === 'vless' || proto === 'vmess') {
      const vnext = Array.isArray(settings.vnext) ? settings.vnext : [];
      for (const v of vnext) {
        const vo = v as Record<string, unknown>;
        const users = Array.isArray(vo.users) ? (vo.users as Record<string, unknown>[]) : [];
        const user = users[0] || {};
        nodes.push({
          id: generateId('xray'),
          name: String(o.tag || `${proto.toUpperCase()}-${vo.address}`),
          protocol: proto,
          server: String(vo.address || ''),
          port: parsePort(vo.port, 443),
          uuid: String(user.id || ''),
          flow: user.flow ? String(user.flow) : undefined,
          encryption: user.encryption ? String(user.encryption) : 'none',
          udp: true,
          tls: baseTls,
        });
      }
    } else if (proto === 'trojan' || proto === 'shadowsocks') {
      const servers = Array.isArray(settings.servers) ? settings.servers : [];
      for (const s of servers) {
        const so = s as Record<string, unknown>;
        nodes.push({
          id: generateId('xray'),
          name: String(o.tag || `${proto}-${so.address}`),
          protocol: proto,
          server: String(so.address || ''),
          port: parsePort(so.port, 443),
          password: String(so.password || ''),
          method: so.method ? String(so.method) : undefined,
          udp: true,
          tls: proto === 'trojan' ? baseTls : undefined,
        });
      }
    }
  }

  return { nodes, warnings };
}
