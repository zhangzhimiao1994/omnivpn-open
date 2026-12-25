/**
 * OmniVPN Open 智能诊断与节点评分基础实现（纯开源非商业版）
 */
import type {
  AiAssistantConfig,
  AiAssistantReply,
  AppSettings,
  ChainProxyConfig,
  CoreBinaryInfo,
  FailoverConfig,
  FailoverEvent,
  RoutingRule,
  ScenarioProfile,
  UnifiedNode,
} from '../types/index.js';
import { AI_PROVIDER_PRESETS } from '../smart/scenarios.js';

export type AiHttpClient = (
  url: string,
  opts: {
    method: string;
    headers: Record<string, string>;
    body: string;
    useProxy?: boolean;
  },
) => Promise<{ ok: boolean; status: number; text: string }>;

export function scoreNode(node: UnifiedNode): number {
  const lat = node.metrics?.latencyMs;
  if (lat === undefined || lat < 0) return 0;
  return Math.max(1, Math.min(100, Math.round(100 - lat / 10)));
}

export function rankNodes(nodes: UnifiedNode[], _scenario?: ScenarioProfile): UnifiedNode[] {
  return [...nodes]
    .map((n) => ({ ...n, metrics: { ...n.metrics, score: scoreNode(n) } }))
    .sort((a, b) => (b.metrics?.score || 0) - (a.metrics?.score || 0));
}

export class FailoverManager {
  private events: FailoverEvent[] = [];
  constructor(private config: FailoverConfig) {}

  updateConfig(config: FailoverConfig): void {
    this.config = config;
  }

  getEvents(): FailoverEvent[] {
    return [...this.events];
  }

  reportProbeResult(_params: {
    currentNodeId: string;
    latencyMs: number;
    allNodes: UnifiedNode[];
    now?: number;
  }): {
    shouldSwitch: boolean;
    nextNodeId?: string;
    reason?: string;
    event?: FailoverEvent;
  } {
    void this.config;
    return { shouldSwitch: false };
  }
}

export function validateChainProxy(
  chain: ChainProxyConfig,
  nodes: UnifiedNode[],
): { valid: boolean; errors: string[]; warnings: string[] } {
  const errors: string[] = [];
  if (chain.hopNodeIds.length < 2) errors.push('链式代理至少需要 2 个节点');
  const seen = new Set<string>();
  for (const id of chain.hopNodeIds) {
    if (seen.has(id)) errors.push(`检测到环路节点：${id}`);
    seen.add(id);
    if (!nodes.some((n) => n.id === id)) errors.push(`节点不存在：${id}`);
  }
  return { valid: errors.length === 0, errors, warnings: [] };
}

export function getChainEffectiveTarget(chain: ChainProxyConfig): string | undefined {
  return chain.hopNodeIds[chain.hopNodeIds.length - 1];
}

export function parseNaturalLanguageToRules(_prompt: string, _nodes: UnifiedNode[]): { rules: RoutingRule[]; summary: string } {
  return { rules: [], summary: '请直接在「分流规则」页面手动添加自定义域名或 IP 规则。' };
}

export function runSmartDiagnostics(params: {
  status?: unknown;
  settings: AppSettings;
  nodes: UnifiedNode[];
  cores: CoreBinaryInfo[];
  recentLogs: string[];
}): AiAssistantReply {
  return {
    message: `本地诊断状态：已加载 ${params.nodes.length} 个配置节点、${params.cores.filter((c) => c.installed).length} 个核心组件。`,
    suggestedRules: [],
    diagnostics: [],
    usedFallbackOffline: true,
  };
}

export async function testAiProviderConnection(
  config: AiAssistantConfig,
  httpClient?: AiHttpClient,
): Promise<{ ok: boolean; latencyMs: number; message: string }> {
  if (config.mode === 'offline') {
    return { ok: true, latencyMs: 1, message: '本地离线诊断引擎就绪' };
  }
  const preset = AI_PROVIDER_PRESETS.find((p) => p.id === config.mode);
  if (preset?.needsKey && !config.apiKey?.trim()) {
    return { ok: false, latencyMs: -1, message: '请先填写 API Key' };
  }
  const baseUrl = (config.apiBaseUrl || preset?.defaultBaseUrl || '').replace(/\/$/, '');
  const model = (config.model || preset?.defaultModel || 'gpt-4o-mini').trim();
  const apiKey = (config.apiKey || '').trim();
  const endpoint =
    config.mode === 'gemini'
      ? `${baseUrl}/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`
      : config.mode === 'claude'
        ? `${baseUrl}/messages`
        : `${baseUrl}/chat/completions`;
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (config.mode === 'claude') {
    headers['x-api-key'] = apiKey;
    headers['anthropic-version'] = '2023-06-01';
  } else if (config.mode !== 'gemini' && apiKey) {
    headers.Authorization = `Bearer ${apiKey}`;
  }
  const body =
    config.mode === 'gemini'
      ? JSON.stringify({ contents: [{ parts: [{ text: 'ping' }] }] })
      : config.mode === 'claude'
        ? JSON.stringify({ model, max_tokens: 16, messages: [{ role: 'user', content: 'ping' }] })
        : JSON.stringify({ model, messages: [{ role: 'user', content: 'ping' }], max_tokens: 16 });
  const t0 = Date.now();
  try {
    const r = httpClient
      ? await httpClient(endpoint, { method: 'POST', headers, body, useProxy: Boolean(preset?.needsProxy) })
      : await fetch(endpoint, { method: 'POST', headers, body }).then(async (resp) => ({
          ok: resp.ok,
          status: resp.status,
          text: await resp.text(),
        }));
    const ms = Math.max(1, Date.now() - t0);
    return r.ok
      ? { ok: true, latencyMs: ms, message: `连接成功（${ms} ms）· ${model}` }
      : { ok: false, latencyMs: -1, message: `连接失败：HTTP ${r.status}` };
  } catch (e) {
    return { ok: false, latencyMs: -1, message: `连接失败：${e instanceof Error ? e.message : String(e)}` };
  }
}

export async function askAiAssistant(params: {
  prompt: string;
  config?: AiAssistantConfig;
  status?: unknown;
  settings: AppSettings;
  nodes: UnifiedNode[];
  cores: CoreBinaryInfo[];
  recentLogs: string[];
  httpClient?: AiHttpClient;
}): Promise<AiAssistantReply> {
  return runSmartDiagnostics(params);
}
