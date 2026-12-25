/**
 * sing-box JSON 配置解析器
 */
import type { ProtocolType, RoutingRule, UnifiedNode } from '../types/index.js';
import { generateId, parsePort } from '../utils.js';

const SINGBOX_TYPE_MAP: Record<string, ProtocolType> = {
  shadowsocks: 'shadowsocks',
  vmess: 'vmess',
  vless: 'vless',
  trojan: 'trojan',
  hysteria: 'hysteria',
  hysteria2: 'hysteria2',
  tuic: 'tuic',
  anytls: 'anytls',
  shadowtls: 'shadowtls',
  wireguard: 'wireguard',
  ssh: 'ssh',
  socks: 'socks5',
  http: 'http',
};

export function parseSingBoxJson(rawText: string): { nodes: UnifiedNode[]; rules: RoutingRule[]; warnings: string[] } {
  const warnings: string[] = [];
  let doc: Record<string, unknown>;
  try {
    doc = JSON.parse(rawText) as Record<string, unknown>;
  } catch {
    return { nodes: [], rules: [], warnings: ['sing-box JSON 格式无效'] };
  }

  const nodes: UnifiedNode[] = [];
  const outbounds = Array.isArray(doc.outbounds) ? doc.outbounds : [];

  for (const item of outbounds) {
    if (!item || typeof item !== 'object') continue;
    const o = item as Record<string, unknown>;
    const rawType = String(o.type || '').toLowerCase();
    const protocol = SINGBOX_TYPE_MAP[rawType];
    if (!protocol) continue;

    const server = String(o.server || '');
    const port = parsePort(o.server_port, 443);
    if (!server) continue;

    const tlsObj = o.tls as Record<string, unknown> | undefined;
    const realityObj = tlsObj?.reality as Record<string, unknown> | undefined;
    const transportObj = o.transport as Record<string, unknown> | undefined;

    const node: UnifiedNode = {
      id: generateId('sb'),
      name: String(o.tag || `${protocol}-${server}`),
      protocol,
      server,
      port,
      uuid: o.uuid ? String(o.uuid) : undefined,
      password: o.password ? String(o.password) : undefined,
      username: o.username ? String(o.username) : (o.user ? String(o.user) : undefined),
      method: o.method ? String(o.method) : (o.security ? String(o.security) : undefined),
      flow: o.flow ? String(o.flow) : undefined,
      udp: true,
      transport: transportObj
        ? {
            type: (String(transportObj.type || 'tcp') as UnifiedNode['transport'] extends infer T ? T extends { type: infer X } ? X : never : never),
            path: transportObj.path ? String(transportObj.path) : undefined,
            serviceName: transportObj.service_name ? String(transportObj.service_name) : undefined,
          }
        : undefined,
      tls: tlsObj
        ? {
            enabled: Boolean(tlsObj.enabled),
            sni: tlsObj.server_name ? String(tlsObj.server_name) : undefined,
            insecure: Boolean(tlsObj.insecure),
            alpn: Array.isArray(tlsObj.alpn) ? tlsObj.alpn.map(String) : undefined,
            fingerprint: (tlsObj.utls as Record<string, unknown> | undefined)?.fingerprint
              ? String((tlsObj.utls as Record<string, unknown>).fingerprint)
              : undefined,
            reality: realityObj?.enabled
              ? {
                  publicKey: String(realityObj.public_key || ''),
                  shortId: String(realityObj.short_id || ''),
                }
              : undefined,
          }
        : undefined,
    };

    if (protocol === 'wireguard') {
      node.wireguard = {
        privateKey: String(o.private_key || ''),
        peerPublicKey: String(o.peer_public_key || ''),
        presharedKey: o.pre_shared_key ? String(o.pre_shared_key) : undefined,
        localAddresses: Array.isArray(o.local_address) ? o.local_address.map(String) : ['10.0.0.2/32'],
        mtu: o.mtu ? Number(o.mtu) : 1280,
      };
    }

    nodes.push(node);
  }

  const rules: RoutingRule[] = [];
  const route = doc.route as Record<string, unknown> | undefined;
  const rawRules = Array.isArray(route?.rules) ? route.rules : [];
  for (const r of rawRules) {
    if (!r || typeof r !== 'object') continue;
    const ruleObj = r as Record<string, unknown>;
    const outbound = String(ruleObj.outbound || 'PROXY');
    if (Array.isArray(ruleObj.domain_suffix)) {
      for (const d of ruleObj.domain_suffix) {
        rules.push({
          id: generateId('rule'),
          type: 'DOMAIN-SUFFIX',
          value: String(d),
          target: outbound,
          enabled: true,
          source: 'imported',
        });
      }
    }
    if (Array.isArray(ruleObj.domain)) {
      for (const d of ruleObj.domain) {
        rules.push({
          id: generateId('rule'),
          type: 'DOMAIN',
          value: String(d),
          target: outbound,
          enabled: true,
          source: 'imported',
        });
      }
    }
    if (Array.isArray(ruleObj.ip_cidr)) {
      for (const cidr of ruleObj.ip_cidr) {
        rules.push({
          id: generateId('rule'),
          type: 'IP-CIDR',
          value: String(cidr),
          target: outbound,
          enabled: true,
          source: 'imported',
        });
      }
    }
  }

  return { nodes, rules, warnings };
}
