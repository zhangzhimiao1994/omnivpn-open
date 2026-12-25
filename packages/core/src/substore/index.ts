/**
 * 内置 Sub-Store 级多订阅聚合、清洗、去重、智能标签与多格式导出引擎
 */
import yaml from 'js-yaml';
import type { SubStorePipelineConfig, UnifiedNode } from '../types/index.js';
import { encodeNodeToUri } from '../parsers/uri.js';
import { encodeBase64 } from '../utils.js';

interface RegionRule {
  code: string;
  name: string;
  emoji: string;
  pattern: RegExp;
}

const REGION_RULES: RegionRule[] = [
  { code: 'HK', name: '香港', emoji: '🇭🇰', pattern: /(香港|hong\s*kong|\bhk\b|hk\d)/i },
  { code: 'TW', name: '台湾', emoji: '🇹🇼', pattern: /(台湾|台灣|taiwan|\btw\b|tw\d|台北)/i },
  { code: 'SG', name: '新加坡', emoji: '🇸🇬', pattern: /(新加坡|狮城|singapore|\bsg\b|sg\d)/i },
  { code: 'JP', name: '日本', emoji: '🇯🇵', pattern: /(日本|东京|大阪|japan|tokyo|osaka|\bjp\b|jp\d)/i },
  { code: 'US', name: '美国', emoji: '🇺🇸', pattern: /(美国|美國|洛杉矶|硅谷|圣何塞|纽约|西雅图|united\s*states|america|\bus\b|us\d|usa|la\b|sjc|lax)/i },
  { code: 'KR', name: '韩国', emoji: '🇰🇷', pattern: /(韩国|首尔|korea|seoul|\bkr\b|kr\d)/i },
  { code: 'GB', name: '英国', emoji: '🇬🇧', pattern: /(英国|伦敦|united\s*kingdom|london|\buk\b|\bgb\b)/i },
  { code: 'DE', name: '德国', emoji: '🇩🇪', pattern: /(德国|法兰克福|germany|frankfurt|\bde\b|de\d)/i },
  { code: 'FR', name: '法国', emoji: '🇫🇷', pattern: /(法国|巴黎|france|paris|\bfr\b)/i },
  { code: 'NL', name: '荷兰', emoji: '🇳🇱', pattern: /(荷兰|阿姆斯特丹|netherlands|\bnl\b)/i },
  { code: 'CA', name: '加拿大', emoji: '🇨🇦', pattern: /(加拿大|多伦多|温哥华|canada|\bca\b)/i },
  { code: 'AU', name: '澳大利亚', emoji: '🇦🇺', pattern: /(澳大利亚|澳洲|悉尼|australia|\bau\b)/i },
  { code: 'TR', name: '土耳其', emoji: '🇹🇷', pattern: /(土耳其|turkey|\btr\b)/i },
  { code: 'AR', name: '阿根廷', emoji: '🇦🇷', pattern: /(阿根廷|argentina|\bar\b)/i },
  { code: 'IN', name: '印度', emoji: '🇮🇳', pattern: /(印度|india|\bin\b)/i },
  { code: 'RU', name: '俄罗斯', emoji: '🇷🇺', pattern: /(俄罗斯|莫斯科|russia|\bru\b)/i },
  { code: 'MY', name: '马来西亚', emoji: '🇲🇾', pattern: /(马来西亚|吉隆坡|malaysia|\bmy\b)/i },
  { code: 'TH', name: '泰国', emoji: '🇹🇭', pattern: /(泰国|曼谷|thailand|\bth\b)/i },
  { code: 'VN', name: '越南', emoji: '🇻🇳', pattern: /(越南|vietnam|\bvn\b)/i },
  { code: 'PH', name: '菲律宾', emoji: '🇵🇭', pattern: /(菲律宾|philippines|\bph\b)/i },
  { code: 'CH', name: '瑞士', emoji: '🇨🇭', pattern: /(瑞士|苏黎世|switzerland|\bch\b)/i },
  { code: 'SE', name: '瑞典', emoji: '🇸🇪', pattern: /(瑞典|sweden|\bse\b)/i },
  { code: 'IT', name: '意大利', emoji: '🇮🇹', pattern: /(意大利|italy|\bit\b)/i },
  { code: 'ES', name: '西班牙', emoji: '🇪🇸', pattern: /(西班牙|spain|\bes\b)/i },
  { code: 'BR', name: '巴西', emoji: '🇧🇷', pattern: /(巴西|brazil|\bbr\b)/i },
];

const INFO_NODE_PATTERN = /(剩余流量|套餐到期|过期时间|官网|最新地址|邀请返利|防失联|群组|通知|到期|traffic|expire|website|reset)/i;

const FEATURE_TAG_PATTERNS: Array<{ tag: string; pattern: RegExp }> = [
  { tag: 'IPLC/IEPL', pattern: /(iplc|iepl|专线|內网|内网)/i },
  { tag: '家宽', pattern: /(家宽|住宅|residential|双isp|\bisp\b)/i },
  { tag: '原生IP', pattern: /(原生|\bnative\b|clean\s*ip)/i },
  { tag: '低延迟', pattern: /(游戏|\bgame\b|\bbgp\b)/i },
];

export const DEFAULT_SUBSTORE_PIPELINE: SubStorePipelineConfig = {
  deduplicate: true,
  filterInvalidInfoNodes: true,
  autoDetectRegion: true,
  autoExtractMultiplier: true,
  autoTagFeatures: true,
};

/** 计算节点去重指纹 */
export function getNodeFingerprint(node: UnifiedNode): string {
  const cred = node.uuid || node.password || node.wireguard?.peerPublicKey || '';
  return `${node.protocol}|${node.server.toLowerCase()}|${node.port}|${cred.slice(0, 16)}`;
}

/** 识别节点地区、国旗、倍率与特色标签 */
export function enrichNodeMetadata(node: UnifiedNode, config: SubStorePipelineConfig): UnifiedNode {
  const enriched: UnifiedNode = { ...node, tags: [...(node.tags || [])] };
  const text = `${node.name} ${node.server}`;

  if (config.autoDetectRegion) {
    for (const rule of REGION_RULES) {
      if (rule.pattern.test(text)) {
        enriched.countryCode = rule.code;
        enriched.region = rule.name;
        enriched.emoji = rule.emoji;
        break;
      }
    }
    if (!enriched.region) {
      enriched.region = '其他';
      enriched.countryCode = 'UN';
      enriched.emoji = '🌐';
    }
  }

  if (config.autoExtractMultiplier) {
    const multMatch = node.name.match(/(\d+(?:\.\d+)?)\s*(?:x|倍|倍率)/i);
    if (multMatch) {
      const parsed = Number.parseFloat(multMatch[1]);
      if (Number.isFinite(parsed) && parsed > 0) {
        enriched.multiplier = parsed;
      }
    } else if (enriched.multiplier === undefined) {
      enriched.multiplier = 1;
    }
  }

  if (config.autoTagFeatures) {
    const tagSet = new Set(enriched.tags);
    for (const item of FEATURE_TAG_PATTERNS) {
      if (item.pattern.test(node.name)) {
        tagSet.add(item.tag);
      }
    }
    if (node.tls?.reality) tagSet.add('Reality');
    if (node.protocol === 'hysteria2' || node.protocol === 'tuic') tagSet.add('QUIC高速');
    if (node.protocol === 'amneziawg') tagSet.add('UDP混淆');
    enriched.tags = Array.from(tagSet);
  }

  if (config.renameTemplate) {
    const multStr = enriched.multiplier && enriched.multiplier !== 1 ? `${enriched.multiplier}x` : '';
    enriched.name = config.renameTemplate
      .replace(/\{emoji\}/g, enriched.emoji || '🌐')
      .replace(/\{region\}/g, enriched.region || '其他')
      .replace(/\{code\}/g, enriched.countryCode || 'UN')
      .replace(/\{protocol\}/g, enriched.protocol.toUpperCase())
      .replace(/\{name\}/g, node.name)
      .replace(/\{multiplier\}/g, multStr)
      .replace(/\s+/g, ' ')
      .trim();
  }

  return enriched;
}

/** 运行完整 Sub-Store 清洗管道 */
export function runSubStorePipeline(
  inputNodes: UnifiedNode[],
  config: SubStorePipelineConfig = DEFAULT_SUBSTORE_PIPELINE,
): { nodes: UnifiedNode[]; removedCount: number; deduplicatedCount: number } {
  let removedCount = 0;
  let deduplicatedCount = 0;

  let includeRe: RegExp | null = null;
  let excludeRe: RegExp | null = null;
  try {
    if (config.includeRegex?.trim()) includeRe = new RegExp(config.includeRegex.trim(), 'i');
  } catch { /* 忽略非法正则 */ }
  try {
    if (config.excludeRegex?.trim()) excludeRe = new RegExp(config.excludeRegex.trim(), 'i');
  } catch { /* 忽略非法正则 */ }

  const seen = new Set<string>();
  const result: UnifiedNode[] = [];

  for (const rawNode of inputNodes) {
    if (config.filterInvalidInfoNodes && INFO_NODE_PATTERN.test(rawNode.name)) {
      removedCount++;
      continue;
    }
    if (includeRe && !includeRe.test(rawNode.name)) {
      removedCount++;
      continue;
    }
    if (excludeRe && excludeRe.test(rawNode.name)) {
      removedCount++;
      continue;
    }

    if (config.deduplicate) {
      const fp = getNodeFingerprint(rawNode);
      if (seen.has(fp)) {
        deduplicatedCount++;
        continue;
      }
      seen.add(fp);
    }

    result.push(enrichNodeMetadata(rawNode, config));
  }

  return { nodes: result, removedCount, deduplicatedCount };
}

/** 将清洗后的节点一键导出为指定客户端格式 */
export function exportNodesToFormat(
  nodes: UnifiedNode[],
  format: 'uri' | 'base64-uri' | 'clash-yaml' | 'surge-ini',
): string {
  if (format === 'uri') {
    return nodes.map(encodeNodeToUri).join('\n');
  }
  if (format === 'base64-uri') {
    return encodeBase64(nodes.map(encodeNodeToUri).join('\n'));
  }
  if (format === 'surge-ini') {
    const lines = ['[Proxy]'];
    for (const n of nodes) {
      if (n.protocol === 'shadowsocks') {
        lines.push(`${n.name} = ss, ${n.server}, ${n.port}, encrypt-method=${n.method || 'aes-256-gcm'}, password=${n.password || ''}, udp-relay=true`);
      } else if (n.protocol === 'trojan') {
        lines.push(`${n.name} = trojan, ${n.server}, ${n.port}, password=${n.password || ''}, sni=${n.tls?.sni || n.server}`);
      } else if (n.protocol === 'hysteria2') {
        lines.push(`${n.name} = hysteria2, ${n.server}, ${n.port}, password=${n.password || ''}, sni=${n.tls?.sni || n.server}`);
      } else if (n.protocol === 'vmess') {
        lines.push(`${n.name} = vmess, ${n.server}, ${n.port}, username=${n.uuid || ''}, tls=${Boolean(n.tls?.enabled)}`);
      }
    }
    return lines.join('\n');
  }
  // clash-yaml
  const proxies = nodes.map((n) => ({
    name: n.name,
    type: n.protocol === 'shadowsocks' ? 'ss' : n.protocol === 'shadowsocksr' ? 'ssr' : n.protocol,
    server: n.server,
    port: n.port,
    ...(n.uuid ? { uuid: n.uuid } : {}),
    ...(n.password ? { password: n.password } : {}),
    ...(n.method ? { cipher: n.method } : {}),
    ...(n.tls?.sni ? { sni: n.tls.sni } : {}),
    udp: n.udp ?? true,
  }));
  return yaml.dump({ proxies }, { lineWidth: 120 });
}
