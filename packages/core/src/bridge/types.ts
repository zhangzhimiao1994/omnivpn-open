/**
 * OmniVPN Open 共享桥接接口契约 (PlatformBridge)
 * 纯中性、非商业开源网络工具接口：不含 unlock / VPS / cloud / hostedServers 等高风险能力
 */
import type { AppUpdateInfo, UpdateDownloadProgress } from '../updater/index.js';
import type {
  ActiveConnection,
  AdblockRewriteRule,
  AiAssistantReply,
  AppSettings,
  ChainProxyConfig,
  CompiledCoreBundle,
  CoreBinaryInfo,
  CoreType,
  FailoverEvent,
  ImportResult,
  MitmStatus,
  OverrideScript,
  PlatformOS,
  ProxyGroupConfig,
  RoutingRule,
  RuntimeStatus,
  ScenarioProfile,
  SubStorePipelineConfig,
  SubscriptionSource,
  TailscaleStatus,
  UnifiedNode,
} from '../types/index.js';

export interface AppStateSnapshot {
  status: RuntimeStatus;
  settings: AppSettings;
  subscriptions: SubscriptionSource[];
  nodes: UnifiedNode[];
  proxyGroups: ProxyGroupConfig[];
  chains: ChainProxyConfig[];
  rules: RoutingRule[];
  rewrites: AdblockRewriteRule[];
  scenarios: ScenarioProfile[];
  subStorePipeline: SubStorePipelineConfig;
  overrideScripts: OverrideScript[];
  cores: CoreBinaryInfo[];
  failoverEvents: FailoverEvent[];
}

export interface PlatformBridge {
  getPlatform(): PlatformOS;
  getState(): Promise<AppStateSnapshot>;

  // 连接与运行控制
  connect(params?: { nodeId?: string; chainId?: string }): Promise<RuntimeStatus>;
  disconnect(): Promise<RuntimeStatus>;
  selectNode(nodeId: string): Promise<RuntimeStatus>;
  selectChain(chainId: string | null): Promise<RuntimeStatus>;
  setProxyMode(mode: AppSettings['proxyMode']): Promise<RuntimeStatus>;
  toggleSystemProxy(enabled: boolean): Promise<RuntimeStatus>;
  toggleTunMode(enabled: boolean): Promise<RuntimeStatus>;

  // 节点与订阅管理
  importContent(rawText: string, subName?: string, subUrl?: string): Promise<ImportResult>;
  importSubscriptionUrl(url: string, name?: string): Promise<ImportResult>;
  refreshSubscription(subId: string): Promise<ImportResult>;
  upsertNode(node: UnifiedNode): Promise<UnifiedNode>;
  deleteNode(nodeId: string): Promise<void>;
  deleteSubscription(subId: string): Promise<void>;
  updateSubStorePipeline(config: SubStorePipelineConfig): Promise<UnifiedNode[]>;
  exportNodes(format: 'uri' | 'base64-uri' | 'clash-yaml' | 'surge-ini'): Promise<string>;

  // 中性延迟与连通性诊断
  testNodeLatency(nodeId: string): Promise<number>;
  testAllNodes(): Promise<UnifiedNode[]>;
  testNodeSpeed(nodeId: string): Promise<number>;
  cleanDeadNodes(): Promise<number>;
  checkConnectivity(): Promise<{ ok: boolean; latencyMs: number; exitIp?: string; message: string }>;

  // 规则、场景、策略组、重写与链式代理
  saveProxyGroups(groups: ProxyGroupConfig[]): Promise<void>;
  saveRules(rules: RoutingRule[]): Promise<void>;
  saveScenarios(scenarios: ScenarioProfile[]): Promise<void>;
  saveRewrites(rewrites: AdblockRewriteRule[]): Promise<void>;
  saveChains(chains: ChainProxyConfig[]): Promise<void>;
  saveOverrideScripts(scripts: OverrideScript[]): Promise<void>;
  saveSettings(settings: AppSettings): Promise<AppSettings>;
  exportFullBackup(): Promise<string>;
  importFullBackup(jsonText: string): Promise<void>;

  // 多内核与本地桥接侧车管理
  listCores(): Promise<CoreBinaryInfo[]>;
  downloadCore(core: CoreType): Promise<{ ok: boolean; message: string; info?: CoreBinaryInfo }>;
  setCoreBinaryPath(core: CoreType, binaryPath: string): Promise<CoreBinaryInfo>;
  previewCompiledConfig(): Promise<CompiledCoreBundle>;

  // 实时监控与日志
  getConnections(): Promise<ActiveConnection[]>;
  closeConnection(connectionId: string): Promise<void>;
  getRecentLogs(): Promise<string[]>;
  clearLogs(): Promise<void>;
  onLog?(cb: (line: string) => void): () => void;
  onStatus?(cb: (status: RuntimeStatus) => void): () => void;

  // 本地诊断助手
  askAi(prompt: string): Promise<AiAssistantReply>;
  runDiagnostics(): Promise<AiAssistantReply>;
  testAiConnection?(config?: AppSettings['ai']): Promise<{ ok: boolean; latencyMs: number; message: string }>;

  // 端到端加密配置备份同步
  syncPush(): Promise<{ ok: boolean; message: string; updatedAt?: number }>;
  syncPull(): Promise<{ ok: boolean; message: string; mergedNodes?: number }>;

  // 应用内更新检查
  checkAppUpdate(): Promise<AppUpdateInfo>;
  downloadAndInstallUpdate(info: AppUpdateInfo): Promise<{ ok: boolean; message: string }>;
  cancelUpdateDownload?(): Promise<void>;
  onUpdateProgress?(cb: (progress: UpdateDownloadProgress) => void): () => void;

  // 本地 HTTPS 重写代理
  getMitmStatus(): Promise<MitmStatus>;
  toggleMitm(enabled: boolean): Promise<MitmStatus>;
  generateMitmCa(): Promise<MitmStatus>;
  exportMitmCaPem(): Promise<string>;

  // Tailscale 异地组网控制
  getTailscaleStatus(): Promise<TailscaleStatus>;
  tailscaleToggle(up: boolean, authKey?: string): Promise<TailscaleStatus>;
  tailscaleSetExitNode(exitNodeIp: string): Promise<TailscaleStatus>;
  tailscaleSetAcceptRoutes(accept: boolean): Promise<TailscaleStatus>;
  installTailscale?(): Promise<{
    ok: boolean;
    message: string;
    version?: string;
    filePath?: string;
    downloadUrl?: string;
  }>;
  onTailscaleInstallProgress?(
    cb: (progress: { percent: number; downloadedBytes: number; totalBytes: number; stage: string }) => void,
  ): () => void;
}
