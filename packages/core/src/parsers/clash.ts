/**
 * Clash / Mihomo (Clash Meta) YAML 订阅解析器
 */
import yaml from 'js-yaml';
import type { ProtocolType, RoutingRule, RuleMatchType, UnifiedNode } from '../types/index.js';
import { generateId, parsePort } from '../utils.js';

const CLASH_TYPE_MAP: Record<string, ProtocolType> = {
  ss: 'shadowsocks',
  ssr: 'shadowsocksr',
  vmess: 'vmess',
  vless: 'vless',
  trojan: 'trojan',
  hysteria: 'hysteria',
  hysteria2: 'hysteria2',
  tuic: 'tuic',
  anytls: 'anytls',
  wireguard: 'wireguard',
  ssh: 'ssh',
  mieru: 'mieru',
  socks5: 'socks5',
  http: 'http',
};

const VALID_RULE_TYPES = new Set<RuleMatchType>([
  'DOMAIN', 'DOMAIN-SUFFIX', 'DOMAIN-KEYWORD', 'IP-CIDR', 'GEOIP',
  'GEOSITE', 'PROCESS-NAME', 'APP-PACKAGE', 'DST-PORT', 'MATCH',
]);

export function parseClashYaml(rawText: string): {
  nodes: UnifiedNode[];
  rules: RoutingRule[];
  proxyProviderUrls: Array<{ name: string; url: string }>;
  ruleProviderUrls: Array<{ name: string; url: string; behavior?: string }>;
  warnings: string[];
} {
  const warnings: string[] = [];
  const doc = yaml.load(rawText) as Record<string, unknown> | null;
  if (!doc || typeof doc !== 'object') {
    return { nodes: [], rules: [], proxyProviderUrls: [], ruleProviderUrls: [], warnings: ['无法解析 Clash YAML 内容'] };
  }

  const nodes: UnifiedNode[] = [];
  const rawProxies = Array.isArray(doc.proxies) ? doc.proxies : [];

  for (const item of rawProxies) {
    if (!item || typeof item !== 'object') continue;
    const p = item as Record<string, unknown>;
    const rawType = String(p.type || '').toLowerCase();
    const protocol = CLASH_TYPE_MAP[rawType];
    if (!protocol) {
      warnings.push(`跳过未识别的 Clash 节点类型: ${rawType}`);
      continue;
    }

    const server = String(p.server || '');
    const port = parsePort(p.port, 443);
    if (!server) continue;

    const realityOpts = p['reality-opts'] as Record<string, unknown> | undefined;
    const wsOpts = p['ws-opts'] as Record<string, unknown> | undefined;
    const grpcOpts = p['grpc-opts'] as Record<string, unknown> | undefined;
    const network = String(p.network || 'tcp').toLowerCase();

    const node: UnifiedNode = {
      id: generateId('clash'),
      name: String(p.name || `${protocol}-${server}`),
      protocol,
      server,
      port,
      uuid: p.uuid ? String(p.uuid) : undefined,
      password: p.password ? String(p.password) : undefined,
      username: p.username ? String(p.username) : undefined,
      method: p.cipher ? String(p.cipher) : undefined,
      alterId: p.alterId !== undefined ? Number(p.alterId) : undefined,
      flow: p.flow ? String(p.flow) : undefined,
      udp: p.udp !== undefined ? Boolean(p.udp) : true,
      transport: {
        type: (network === 'ws' || network === 'grpc' || network === 'h2' ? network : 'tcp'),
        path: wsOpts?.path ? String(wsOpts.path) : undefined,
        host: (wsOpts?.headers as Record<string, string> | undefined)?.Host,
        serviceName: grpcOpts?.['grpc-service-name'] ? String(grpcOpts['grpc-service-name']) : undefined,
      },
      tls: {
        enabled: Boolean(p.tls) || protocol === 'trojan' || protocol === 'hysteria2' || protocol === 'tuic' || protocol === 'anytls' || Boolean(realityOpts),
        sni: p.sni ? String(p.sni) : (p.servername ? String(p.servername) : undefined),
        insecure: Boolean(p['skip-cert-verify']),
        fingerprint: p['client-fingerprint'] ? String(p['client-fingerprint']) : undefined,
        alpn: Array.isArray(p.alpn) ? p.alpn.map(String) : undefined,
        reality: realityOpts
          ? {
              publicKey: String(realityOpts['public-key'] || ''),
              shortId: realityOpts['short-id'] ? String(realityOpts['short-id']) : '',
            }
          : undefined,
      },
    };

    if (protocol === 'shadowsocksr') {
      node.ssr = {
        protocol: String(p.protocol || 'origin'),
        protocolParam: p['protocol-param'] ? String(p['protocol-param']) : undefined,
        obfs: String(p.obfs || 'plain'),
        obfsParam: p['obfs-param'] ? String(p['obfs-param']) : undefined,
      };
    }

    if (protocol === 'hysteria2' || protocol === 'hysteria') {
      node.hysteria = {
        obfs: p.obfs ? String(p.obfs) : undefined,
        obfsPassword: p['obfs-password'] ? String(p['obfs-password']) : undefined,
        ports: p.ports ? String(p.ports) : undefined,
      };
    }

    if (protocol === 'wireguard') {
      node.wireguard = {
        privateKey: String(p['private-key'] || ''),
        peerPublicKey: String(p['public-key'] || ''),
        presharedKey: p['pre-shared-key'] ? String(p['pre-shared-key']) : undefined,
        localAddresses: [String(p.ip || '10.0.0.2/32')],
        mtu: p.mtu ? Number(p.mtu) : 1280,
      };
    }

    nodes.push(node);
  }

  const rules: RoutingRule[] = [];
  const rawRules = Array.isArray(doc.rules) ? doc.rules : [];
  for (const r of rawRules) {
    if (typeof r !== 'string') continue;
    const parts = r.split(',').map((s) => s.trim());
    if (parts.length < 2) continue;
    const type = parts[0].toUpperCase() as RuleMatchType;
    if (!VALID_RULE_TYPES.has(type)) continue;
    if (type === 'MATCH') {
      rules.push({
        id: generateId('rule'),
        type: 'MATCH',
        value: '',
        target: parts[1] || 'PROXY',
        enabled: true,
        source: 'imported',
      });
    } else if (parts.length >= 3) {
      rules.push({
        id: generateId('rule'),
        type,
        value: parts[1],
        target: parts[2],
        enabled: true,
        source: 'imported',
      });
    }
  }

  const proxyProviderUrls: Array<{ name: string; url: string }> = [];
  const rawProxyProviders = doc['proxy-providers'];
  if (rawProxyProviders && typeof rawProxyProviders === 'object') {
    for (const [pName, pVal] of Object.entries(rawProxyProviders as Record<string, unknown>)) {
      if (pVal && typeof pVal === 'object') {
        const u = (pVal as Record<string, unknown>).url;
        if (typeof u === 'string' && /^https?:\/\//i.test(u.trim())) {
          proxyProviderUrls.push({ name: pName, url: u.trim() });
        }
      }
    }
  }

  const ruleProviderUrls: Array<{ name: string; url: string; behavior?: string }> = [];
  const rawRuleProviders = doc['rule-providers'];
  if (rawRuleProviders && typeof rawRuleProviders === 'object') {
    for (const [rName, rVal] of Object.entries(rawRuleProviders as Record<string, unknown>)) {
      if (rVal && typeof rVal === 'object') {
        const obj = rVal as Record<string, unknown>;
        if (typeof obj.url === 'string' && /^https?:\/\//i.test(obj.url.trim())) {
          ruleProviderUrls.push({
            name: rName,
            url: obj.url.trim(),
            behavior: typeof obj.behavior === 'string' ? obj.behavior : undefined,
          });
        }
      }
    }
  }

  return { nodes, rules, proxyProviderUrls, ruleProviderUrls, warnings };
}
