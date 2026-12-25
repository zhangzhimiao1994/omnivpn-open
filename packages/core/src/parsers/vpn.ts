/**
 * WireGuard (.conf) / AmneziaWG (.conf) / OpenVPN (.ovpn) 原生 VPN 配置文件解析器
 */
import type { UnifiedNode } from '../types/index.js';
import { generateId, parsePort } from '../utils.js';

/** 解析 WireGuard 与 AmneziaWG .conf 配置文件 */
export function parseWireGuardConf(rawText: string, defaultName = 'WireGuard-VPN'): UnifiedNode | null {
  let section = '';
  const iface: Record<string, string> = {};
  const peer: Record<string, string> = {};

  for (const rawLine of rawText.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#') || line.startsWith(';')) continue;
    const secMatch = line.match(/^\[(.+)\]$/);
    if (secMatch) {
      section = secMatch[1].trim().toLowerCase();
      continue;
    }
    const eqIdx = line.indexOf('=');
    if (eqIdx < 0) continue;
    const key = line.slice(0, eqIdx).trim().toLowerCase();
    const val = line.slice(eqIdx + 1).trim();
    if (section === 'interface') iface[key] = val;
    else if (section === 'peer') peer[key] = val;
  }

  const endpoint = peer.endpoint || '';
  if (!endpoint || !iface.privatekey || !peer.publickey) return null;

  let server = endpoint;
  let port = 51820;
  const lastColon = endpoint.lastIndexOf(':');
  if (lastColon > 0) {
    server = endpoint.slice(0, lastColon).replace(/^\[/, '').replace(/\]$/, '');
    port = parsePort(endpoint.slice(lastColon + 1), 51820);
  }

  const isAmnezia = Boolean(iface.jc || iface.jmin || iface.jmax || iface.h1 || iface.s1);

  return {
    id: generateId(isAmnezia ? 'awg' : 'wg'),
    name: isAmnezia ? `AmneziaWG-${server}` : `${defaultName}-${server}`,
    protocol: isAmnezia ? 'amneziawg' : 'wireguard',
    server,
    port,
    udp: true,
    wireguard: {
      privateKey: iface.privatekey,
      peerPublicKey: peer.publickey,
      presharedKey: peer.presharedkey || undefined,
      localAddresses: (iface.address || '10.0.0.2/32').split(',').map((s) => s.trim()),
      dns: iface.dns ? iface.dns.split(',').map((s) => s.trim()) : undefined,
      mtu: iface.mtu ? Number(iface.mtu) : 1280,
      allowedIPs: peer.allowedips ? peer.allowedips.split(',').map((s) => s.trim()) : ['0.0.0.0/0', '::/0'],
      amnezia: isAmnezia
        ? {
            jc: Number(iface.jc || 4),
            jmin: Number(iface.jmin || 40),
            jmax: Number(iface.jmax || 70),
            s1: Number(iface.s1 || 0),
            s2: Number(iface.s2 || 0),
            h1: Number(iface.h1 || 1),
            h2: Number(iface.h2 || 2),
            h3: Number(iface.h3 || 3),
            h4: Number(iface.h4 || 4),
          }
        : undefined,
    },
  };
}

/** 提取 OpenVPN 内联 XML 块（如 <ca>...</ca>） */
function extractXmlBlock(text: string, tag: string): string | undefined {
  const re = new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`, 'i');
  const match = text.match(re);
  return match ? match[1].trim() : undefined;
}

/** 解析标准 OpenVPN (.ovpn) 配置文件 */
export function parseOpenVpnConf(rawText: string, defaultName = 'OpenVPN'): UnifiedNode | null {
  const remoteMatch = rawText.match(/^\s*remote\s+(\S+)(?:\s+(\d+))?(?:\s+(udp|tcp\S*))?/im);
  if (!remoteMatch) return null;

  const server = remoteMatch[1];
  const port = parsePort(remoteMatch[2], 1194);
  const protoMatch = rawText.match(/^\s*proto\s+(udp|tcp)/im);
  const protoRaw = (remoteMatch[3] || protoMatch?.[1] || 'udp').toLowerCase();
  const proto: 'udp' | 'tcp' = protoRaw.startsWith('tcp') ? 'tcp' : 'udp';

  const cipherMatch = rawText.match(/^\s*(?:cipher|data-ciphers)\s+(\S+)/im);
  const authMatch = rawText.match(/^\s*auth\s+(\S+)/im);

  return {
    id: generateId('ovpn'),
    name: `${defaultName}-${server}:${port}`,
    protocol: 'openvpn',
    server,
    port,
    udp: proto === 'udp',
    openvpn: {
      proto,
      cipher: cipherMatch?.[1] || 'AES-256-GCM',
      auth: authMatch?.[1] || 'SHA256',
      ca: extractXmlBlock(rawText, 'ca'),
      cert: extractXmlBlock(rawText, 'cert'),
      key: extractXmlBlock(rawText, 'key'),
      tlsAuth: extractXmlBlock(rawText, 'tls-auth'),
      tlsCrypt: extractXmlBlock(rawText, 'tls-crypt'),
      rawConfig: rawText,
    },
  };
}
