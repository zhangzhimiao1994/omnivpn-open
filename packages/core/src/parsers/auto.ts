/**
 * 零门槛全格式自动嗅探导入入口
 * 支持一键识别：Clash YAML / sing-box JSON / Xray JSON / Surge & 圈X INI /
 * WireGuard & AmneziaWG .conf / OpenVPN .ovpn / Base64 订阅 / 混合多行 URI
 */
import type { ImportResult, UnifiedNode } from '../types/index.js';
import { decodeBase64, looksLikeBase64 } from '../utils.js';
import { parseClashYaml } from './clash.js';
import { parseSingBoxJson } from './singbox.js';
import { parseSurgeIni } from './surge.js';
import { parseNodeUri } from './uri.js';
import { parseOpenVpnConf, parseWireGuardConf } from './vpn.js';
import { parseXrayJson } from './xray.js';

export function autoImportContent(rawInput: string): ImportResult {
  const trimmed = rawInput.trim();
  if (!trimmed) {
    return {
      detectedFormat: 'unknown',
      nodes: [],
      rules: [],
      rewrites: [],
      warnings: ['输入内容为空'],
    };
  }

  // 1. OpenVPN (.ovpn)
  if (/^\s*client\b/im.test(trimmed) && /^\s*remote\s+\S+/im.test(trimmed)) {
    const node = parseOpenVpnConf(trimmed);
    return {
      detectedFormat: 'openvpn-ovpn',
      nodes: node ? [node] : [],
      rules: [],
      rewrites: [],
      warnings: node ? [] : ['检测到 OpenVPN 格式，但缺少有效 remote 地址'],
    };
  }

  // 2. WireGuard / AmneziaWG (.conf)
  if (/^\[Interface\]/im.test(trimmed) && /^\[Peer\]/im.test(trimmed)) {
    const node = parseWireGuardConf(trimmed);
    const isAmnezia = node?.protocol === 'amneziawg';
    return {
      detectedFormat: isAmnezia ? 'amneziawg-conf' : 'wireguard-conf',
      nodes: node ? [node] : [],
      rules: [],
      rewrites: [],
      warnings: node ? [] : ['检测到 WireGuard 配置，但缺少 PrivateKey / PublicKey / Endpoint'],
    };
  }

  // 3. JSON (sing-box vs Xray)
  if (trimmed.startsWith('{')) {
    try {
      const obj = JSON.parse(trimmed) as Record<string, unknown>;
      const outbounds = Array.isArray(obj.outbounds) ? obj.outbounds : [];
      const hasSingBoxType = outbounds.some((o) => o && typeof o === 'object' && 'type' in o && 'server_port' in o);
      const hasXrayProto = outbounds.some((o) => o && typeof o === 'object' && 'protocol' in o && 'settings' in o);

      if (hasSingBoxType || ('route' in obj && !hasXrayProto)) {
        const res = parseSingBoxJson(trimmed);
        return { detectedFormat: 'sing-box-json', nodes: res.nodes, rules: res.rules, rewrites: [], warnings: res.warnings };
      }
      if (hasXrayProto || 'routing' in obj) {
        const res = parseXrayJson(trimmed);
        return { detectedFormat: 'xray-json', nodes: res.nodes, rules: [], rewrites: [], warnings: res.warnings };
      }
    } catch {
      // 非合法 JSON，继续后续嗅探
    }
  }

  // 4. Surge / Shadowrocket / Quantumult X / Loon INI
  if (/^\[(Proxy|Rule|General|server_local|filter_local|URL Rewrite)\]/im.test(trimmed)) {
    const res = parseSurgeIni(trimmed);
    return {
      detectedFormat: 'surge-ini',
      nodes: res.nodes,
      rules: res.rules,
      rewrites: res.rewrites,
      warnings: res.warnings,
    };
  }

  // 5. Clash / Mihomo YAML（支持 proxies / proxy-groups / proxy-providers）
  if (/^\s*(proxies|proxy-groups|proxy-providers)\s*:/im.test(trimmed)) {
    const res = parseClashYaml(trimmed);
    return {
      detectedFormat: 'clash-yaml',
      nodes: res.nodes,
      rules: res.rules,
      rewrites: [],
      proxyProviderUrls: res.proxyProviderUrls,
      ruleProviderUrls: res.ruleProviderUrls,
      warnings: res.warnings,
    };
  }

  // 6. Base64 编码的订阅内容（可能内部是 URI 列表、Clash YAML 或其他格式）
  let textToScan = trimmed;
  if (looksLikeBase64(trimmed)) {
    const decoded = decodeBase64(trimmed);
    if (decoded.includes('://') || /^\s*(proxies|proxy-providers)\s*:/im.test(decoded)) {
      if (/^\s*(proxies|proxy-providers)\s*:/im.test(decoded)) {
        const res = parseClashYaml(decoded);
        return {
          detectedFormat: 'clash-yaml',
          nodes: res.nodes,
          rules: res.rules,
          rewrites: [],
          proxyProviderUrls: res.proxyProviderUrls,
          ruleProviderUrls: res.ruleProviderUrls,
          warnings: res.warnings,
        };
      }
      textToScan = decoded;
    }
  }

  // 7. 逐行扫描混合 URI 列表（也支持在粘贴文本中混杂注释/空行）
  const nodes: UnifiedNode[] = [];
  const warnings: string[] = [];
  for (const line of textToScan.split(/\r?\n/)) {
    const t = line.trim();
    if (!t || !t.includes('://')) continue;
    const parsed = parseNodeUri(t);
    if (parsed) {
      nodes.push(parsed);
    } else {
      warnings.push(`无法解析链接: ${t.slice(0, 48)}...`);
    }
  }

  return {
    detectedFormat: nodes.length > 0 ? 'uri-list' : 'unknown',
    nodes,
    rules: [],
    rewrites: [],
    warnings: nodes.length > 0 ? warnings : ['未能识别输入格式，请检查是否为有效节点链接、订阅或配置文件'],
  };
}
