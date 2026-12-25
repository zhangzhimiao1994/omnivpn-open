/**
 * 中性本地网络场景预设与默认设置（纯开源非商业版本）
 * - 不内置任何区域定向分流规则集、不硬编码任何第三方应用绕过清单
 * - 默认仅保留 RFC 1918 / Loopback 局域网保留地址直连，全部规则由用户自主配置
 */
import type {
  AiProviderMode,
  AppSettings,
  PlatformOS,
  ScenarioProfile,
  UnifiedNode,
} from '../types/index.js';
import { generateId } from '../utils.js';

/** 通用 AI 模型接口预设（仅作为用户自填 API Key 的本地客户端参数模板） */
export interface AiProviderPreset {
  id: AiProviderMode;
  name: string;
  defaultBaseUrl: string;
  defaultModel: string;
  needsKey: boolean;
  needsProxy: boolean;
  placeholderKey: string;
}

export const AI_PROVIDER_PRESETS: AiProviderPreset[] = [
  {
    id: 'offline',
    name: '内置离线诊断（免 Key）',
    defaultBaseUrl: '',
    defaultModel: 'builtin-offline',
    needsKey: false,
    needsProxy: false,
    placeholderKey: '离线模式无需填写',
  },
  {
    id: 'ollama',
    name: '本地 Ollama（免 Key）',
    defaultBaseUrl: 'http://127.0.0.1:11434/v1',
    defaultModel: 'qwen2.5:7b',
    needsKey: false,
    needsProxy: false,
    placeholderKey: '本地无需填写',
  },
  {
    id: 'deepseek',
    name: 'DeepSeek API',
    defaultBaseUrl: 'https://api.deepseek.com/v1',
    defaultModel: 'deepseek-chat',
    needsKey: true,
    needsProxy: false,
    placeholderKey: 'sk-...',
  },
  {
    id: 'qwen',
    name: '通义千问 DashScope API',
    defaultBaseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
    defaultModel: 'qwen-plus',
    needsKey: true,
    needsProxy: false,
    placeholderKey: 'sk-...',
  },
  {
    id: 'siliconflow',
    name: 'SiliconFlow API',
    defaultBaseUrl: 'https://api.siliconflow.cn/v1',
    defaultModel: 'Qwen/Qwen2.5-72B-Instruct',
    needsKey: true,
    needsProxy: false,
    placeholderKey: 'sk-...',
  },
  {
    id: 'openai',
    name: 'OpenAI 兼容接口',
    defaultBaseUrl: 'https://api.openai.com/v1',
    defaultModel: 'gpt-4o-mini',
    needsKey: true,
    needsProxy: false,
    placeholderKey: 'sk-...',
  },
  {
    id: 'gemini',
    name: 'Google Gemini API',
    defaultBaseUrl: 'https://generativelanguage.googleapis.com/v1beta',
    defaultModel: 'gemini-2.5-flash',
    needsKey: true,
    needsProxy: false,
    placeholderKey: 'AIza...',
  },
  {
    id: 'claude',
    name: 'Anthropic Claude API',
    defaultBaseUrl: 'https://api.anthropic.com/v1',
    defaultModel: 'claude-3-5-sonnet-latest',
    needsKey: true,
    needsProxy: false,
    placeholderKey: 'sk-ant-...',
  },
  {
    id: 'openrouter',
    name: 'OpenRouter API',
    defaultBaseUrl: 'https://openrouter.ai/api/v1',
    defaultModel: 'openai/gpt-4o-mini',
    needsKey: true,
    needsProxy: false,
    placeholderKey: 'sk-or-...',
  },
];

/** 仅保留标准局域网私有地址直连预设 */
export const BUILTIN_SCENARIOS: ScenarioProfile[] = [
  {
    id: 'lan-direct',
    name: '局域网与保留地址直连',
    icon: 'Home',
    description: 'RFC 1918 私有网段与本地回环地址直接连接，不经过本地隧道',
    enabled: true,
    strategy: 'direct',
    rules: [
      { type: 'IP-CIDR', value: '10.0.0.0/8' },
      { type: 'IP-CIDR', value: '127.0.0.0/8' },
      { type: 'IP-CIDR', value: '172.16.0.0/12' },
      { type: 'IP-CIDR', value: '192.168.0.0/16' },
      { type: 'DOMAIN-SUFFIX', value: 'local' },
      { type: 'DOMAIN-SUFFIX', value: 'localhost' },
    ],
  },
];

export function createDefaultSettings(platform: PlatformOS = 'windows'): AppSettings {
  const isDesktop = platform === 'windows' || platform === 'macos' || platform === 'linux';
  return {
    proxyMode: 'rule',
    bypassLocalNetworks: true,
    bypassAppPackages: [],
    preferredCore: 'sing-box',
    mixedPort: 7890,
    socksPort: 7891,
    httpPort: 7892,
    apiPort: 9090,
    allowLan: false,
    lanAuth: { enabled: false, username: '', password: '' },
    maskServerIp: false,
    connectivityTestUrl: 'https://www.gstatic.com/generate_204',
    probeTimeoutMs: 5000,
    probeConcurrency: 6,
    systemProxy: isDesktop,
    tunMode: false,
    tunStack: 'mixed',
    tunMtu: 4064,
    strictRoute: false,
    bypassLan: true,
    fakeIp: false,
    fakeIpRange: '198.18.0.0/15',
    ipv6: false,
    ipv6Mode: 'prefer_ipv4',
    domesticDns: '1.1.1.1',
    remoteDns: '8.8.8.8',
    dnsStrategy: 'prefer_ipv4',
    customHosts: {},
    sniffing: true,
    mux: { enabled: false, protocol: 'h2mux', maxConnections: 4, padding: true },
    tlsFragment: { enabled: false, length: '100-200', interval: '10-20' },
    defaultFingerprint: 'chrome',
    geoRules: {
      autoUpdate: false,
      geoipUrl: '',
      geositeUrl: '',
      useProxyToUpdate: false,
    },
    adblockEnabled: false,
    strictAdblock: false,
    perAppMode: 'off',
    perAppList: [],
    autoStart: false,
    minimizeToTrayOnClose: true,
    silentStart: false,
    theme: 'dark',
    failover: {
      enabled: false,
      checkIntervalSec: 30,
      maxLatencyMs: 800,
      failureThreshold: 2,
      cooldownSec: 120,
      minSwitchIntervalSec: 15,
    },
    ai: {
      mode: 'offline',
      apiBaseUrl: 'http://127.0.0.1:11434/v1',
      apiKey: '',
      model: 'qwen2.5:7b',
      autoExecuteSafeActions: false,
    },
    sync: {
      enabled: false,
      provider: 'webdav',
      endpoint: '',
      username: '',
      token: '',
      vaultId: '',
      encryptionPassphrase: '',
      autoSyncOnChange: false,
      deviceId: generateId('dev'),
      devicePlatform: platform,
    },
    updater: {
      enabled: true,
      githubRepo: 'zhangzhimiao1994/omnivpn-open',
      mirrorPrefix: '',
      githubToken: '',
    },
  };
}

/** 合并内置场景（保留用户已有配置，并补齐标准局域网预设） */
export function mergeBuiltinScenarios(existing?: ScenarioProfile[]): ScenarioProfile[] {
  if (!Array.isArray(existing) || existing.length === 0) {
    return BUILTIN_SCENARIOS.map((s) => ({ ...s, rules: [...s.rules] }));
  }
  const allowedIds = new Set(BUILTIN_SCENARIOS.map((s) => s.id));
  const merged = existing
    .filter((s) => allowedIds.has(s.id) || s.id.startsWith('custom-'))
    .map((s) => ({ ...s }));
  const map = new Map(merged.map((s) => [s.id, s]));
  for (const builtin of BUILTIN_SCENARIOS) {
    if (!map.has(builtin.id)) {
      merged.push({ ...builtin, rules: [...builtin.rules] });
    }
  }
  return merged;
}

/** 按延迟排序可用节点 */
export function resolveScenarioNodes(_scenario: ScenarioProfile, nodes: UnifiedNode[]): UnifiedNode[] {
  return [...nodes]
    .filter((n) => n.metrics?.latencyMs !== -1)
    .sort((a, b) => (a.metrics?.latencyMs || 99999) - (b.metrics?.latencyMs || 99999));
}

export function buildBuiltinDefaultRules(): {
  rules: import('../types/index.js').RoutingRule[];
  scenarios: ScenarioProfile[];
} {
  return {
    rules: [],
    scenarios: BUILTIN_SCENARIOS.map((s) => ({ ...s, rules: [...s.rules] })),
  };
}
