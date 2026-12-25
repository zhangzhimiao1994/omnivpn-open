/**
 * Surge / Shadowrocket / Quantumult X / Loon / Surfboard INI 配置与规则解析器
 */
import type { AdblockRewriteRule, RoutingRule, RuleMatchType, UnifiedNode } from '../types/index.js';
import { generateId, parsePort } from '../utils.js';

const RULE_SET = new Set<RuleMatchType>([
  'DOMAIN', 'DOMAIN-SUFFIX', 'DOMAIN-KEYWORD', 'IP-CIDR', 'GEOIP',
  'GEOSITE', 'PROCESS-NAME', 'APP-PACKAGE', 'DST-PORT', 'MATCH',
]);

export function parseSurgeIni(rawText: string): {
  nodes: UnifiedNode[];
  rules: RoutingRule[];
  rewrites: AdblockRewriteRule[];
  warnings: string[];
} {
  const nodes: UnifiedNode[] = [];
  const rules: RoutingRule[] = [];
  const rewrites: AdblockRewriteRule[] = [];
  const warnings: string[] = [];

  let section = '';

  for (const rawLine of rawText.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#') || line.startsWith(';') || line.startsWith('//')) continue;

    const secMatch = line.match(/^\[(.+)\]$/);
    if (secMatch) {
      section = secMatch[1].trim().toLowerCase();
      continue;
    }

    if (section === 'proxy' || section === 'server_local') {
      const eqIdx = line.indexOf('=');
      if (eqIdx < 0) continue;
      const name = line.slice(0, eqIdx).trim();
      const parts = line.slice(eqIdx + 1).split(',').map((s) => s.trim());
      if (parts.length < 3) continue;

      const rawType = parts[0].toLowerCase();
      const server = parts[1];
      const port = parsePort(parts[2], 443);

      const kv: Record<string, string> = {};
      for (const p of parts.slice(3)) {
        const idx = p.indexOf('=');
        if (idx > 0) {
          kv[p.slice(0, idx).trim().toLowerCase()] = p.slice(idx + 1).trim();
        }
      }

      if (rawType === 'ss' || rawType === 'shadowsocks') {
        nodes.push({
          id: generateId('surge'),
          name,
          protocol: 'shadowsocks',
          server,
          port,
          method: kv['encrypt-method'] || kv.method || 'aes-256-gcm',
          password: kv.password || '',
          udp: kv['udp-relay'] !== 'false',
        });
      } else if (rawType === 'trojan') {
        nodes.push({
          id: generateId('surge'),
          name,
          protocol: 'trojan',
          server,
          port,
          password: kv.password || '',
          udp: true,
          tls: { enabled: true, sni: kv.sni || undefined, insecure: kv['skip-cert-verify'] === 'true' },
        });
      } else if (rawType === 'vmess') {
        nodes.push({
          id: generateId('surge'),
          name,
          protocol: 'vmess',
          server,
          port,
          uuid: kv.username || kv.uuid || '',
          udp: true,
          tls: { enabled: kv.tls === 'true', sni: kv.sni || undefined },
        });
      } else if (rawType === 'hysteria2') {
        nodes.push({
          id: generateId('surge'),
          name,
          protocol: 'hysteria2',
          server,
          port,
          password: kv.password || '',
          udp: true,
          tls: { enabled: true, sni: kv.sni || undefined },
        });
      } else if (rawType === 'tuic') {
        nodes.push({
          id: generateId('surge'),
          name,
          protocol: 'tuic',
          server,
          port,
          uuid: kv.uuid || '',
          password: kv.password || '',
          udp: true,
          tls: { enabled: true, sni: kv.sni || undefined },
        });
      } else if (rawType === 'socks5' || rawType === 'http' || rawType === 'https') {
        nodes.push({
          id: generateId('surge'),
          name,
          protocol: rawType === 'socks5' ? 'socks5' : 'http',
          server,
          port,
          username: kv.username,
          password: kv.password,
        });
      }
    } else if (section === 'rule' || section === 'filter_local') {
      const parts = line.split(',').map((s) => s.trim());
      if (parts.length < 2) continue;
      let type = parts[0].toUpperCase();
      if (type === 'FINAL') type = 'MATCH';
      if (type === 'HOST-SUFFIX') type = 'DOMAIN-SUFFIX';
      if (type === 'HOST-KEYWORD') type = 'DOMAIN-KEYWORD';
      if (type === 'HOST') type = 'DOMAIN';
      if (!RULE_SET.has(type as RuleMatchType)) continue;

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
          type: type as RuleMatchType,
          value: parts[1],
          target: parts[2],
          enabled: true,
          source: 'imported',
        });
      }
    } else if (section === 'url rewrite' || section === 'rewrite_local') {
      const tokens = line.split(/\s+/);
      if (tokens.length >= 2) {
        const pattern = tokens[0];
        const actRaw = tokens[1].toLowerCase();
        const action = actRaw.includes('reject-200')
          ? 'reject-200'
          : actRaw.includes('reject-img')
            ? 'reject-img'
            : actRaw.includes('reject')
              ? 'reject'
              : 'redirect';
        rewrites.push({
          id: generateId('rw'),
          name: `导入重写 ${pattern.slice(0, 24)}`,
          pattern,
          action,
          replacement: action === 'redirect' ? tokens[1] : undefined,
          enabled: true,
        });
      }
    }
  }

  return { nodes, rules, rewrites, warnings };
}
