/**
 * OmniVPN Open 核心类型定义
 * 纯中性、非商业、开源网络隧道与路由调试核心模型（不内置服务器，不包含商业/解锁/开服模块）
 */

/** 支持的标准代理、隧道与实验性弱网传输协议 */
export type ProtocolType =
  | 'shadowsocks'
  | 'shadowsocksr'
  | 'vmess'
  | 'vless'
  | 'trojan'
  | 'hysteria'
  | 'hysteria2'
  | 'tuic'
  | 'anytls'
  | 'shadowtls'
  | 'wireguard'
  | 'amneziawg'
  | 'openvpn'
  | 'ssh'
  | 'naive'
  | 'juicity'
  | 'mieru'
  | 'tsubasa'
  | 'socks5'
  | 'http'
  | 'tailscale';

/** 支持的底层网络核心与可选本地桥接侧车 */
export type CoreType =
  | 'sing-box'
  | 'mihomo'
  | 'xray'
  | 'wireguard'
  | 'amneziawg'
  | 'openvpn'
  | 'yamabiko'
  | 'plugin';

/** 目标运行平台 */
export type PlatformOS = 'windows' | 'macos' | 'linux' | 'android' | 'ios' | 'harmonyos' | 'web';

/** 代理运行模式 */
export type ProxyMode = 'rule' | 'global' | 'direct';

/** 传输层配置 */
export interface TransportConfig {
  type: 'tcp' | 'ws' | 'grpc' | 'h2' | 'httpupgrade' | 'xhttp' | 'splithttp' | 'quic' | 'kcp';
  path?: string;
  host?: string;
  serviceName?: string;
  headers?: Record<string, string>;
  mode?: string;
}

/** TLS / Reality 配置 */
export interface TlsConfig {
  enabled: boolean;
  sni?: string;
  alpn?: string[];
  fingerprint?: string;
  insecure?: boolean;
  reality?: {
    publicKey: string;
    shortId?: string;
    spiderX?: string;
  };
}

/** 节点基础连通性与延迟指标（仅中性网络诊断） */
export interface NodeMetrics {
  latencyMs?: number;       // TCP/代理握手延迟 (ms)，-1 表示超时不可达
  jitterMs?: number;        // 延迟抖动 (ms)
  packetLoss?: number;      // 丢包率 0..1
  downloadMbps?: number;    // 实测下行速率
  lastTestedAt?: number;    // 上次测速时间戳
  consecutiveFailures?: number;
  score?: number;           // 0..100 基础连通评分
}

/** 统一节点中间表示 (Unified Node IR) */
export interface UnifiedNode {
  id: string;
  name: string;
  protocol: ProtocolType;
  server: string;
  port: number;

  // 通用认证凭据
  uuid?: string;
  password?: string;
  username?: string;
  method?: string; // Shadowsocks 加密方式，如 aes-256-gcm, 2022-blake3-aes-128-gcm
  alterId?: number;
  flow?: string;   // 如 xtls-rprx-vision
  encryption?: string;

  // 传输与安全
  transport?: TransportConfig;
  tls?: TlsConfig;
  udp?: boolean;

  // Shadowsocks 插件 (SIP003)
  ssPlugin?: string;
  ssPluginOpts?: string;

  // ShadowsocksR 扩展
  ssr?: {
    protocol: string;
    protocolParam?: string;
    obfs: string;
    obfsParam?: string;
  };

  // Hysteria / Hysteria2 扩展
  hysteria?: {
    upMbps?: number;
    downMbps?: number;
    obfs?: string;
    obfsPassword?: string;
    ports?: string; // 端口跳跃 mport
  };

  // TUIC 扩展
  tuic?: {
    version?: 4 | 5;
    congestionControl?: 'bbr' | 'cubic' | 'new_reno';
    udpRelayMode?: 'native' | 'quic';
    zeroRttHandshake?: boolean;
  };

  // AnyTLS 扩展
  anytls?: {
    idleSessionCheckInterval?: string;
    idleSessionTimeout?: string;
    minIdleSession?: number;
  };

  // ShadowTLS 扩展
  shadowtls?: {
    version: 1 | 2 | 3;
    detourNodeId?: string;
  };

  // WireGuard & AmneziaWG 扩展
  wireguard?: {
    privateKey: string;
    peerPublicKey: string;
    presharedKey?: string;
    localAddresses: string[];
    reserved?: number[];
    mtu?: number;
    dns?: string[];
    allowedIPs?: string[];
    // AmneziaWG 抗 DPI 混淆参数
    amnezia?: {
      jc: number;
      jmin: number;
      jmax: number;
      s1: number;
      s2: number;
      h1: number;
      h2: number;
      h3: number;
      h4: number;
    };
  };

  // OpenVPN 扩展
  openvpn?: {
    proto: 'udp' | 'tcp';
    cipher?: string;
    auth?: string;
    ca?: string;
    cert?: string;
    key?: string;
    tlsAuth?: string;
    tlsCrypt?: string;
    rawConfig?: string;
  };

  // SSH 隧道扩展
  ssh?: {
    privateKey?: string;
    privateKeyPassphrase?: string;
    hostKey?: string[];
  };

  // NaiveProxy 扩展
  naive?: {
    scheme: 'https' | 'quic';
    extraHeaders?: Record<string, string>;
  };

  // Juicity 扩展
  juicity?: {
    congestionControl?: 'bbr' | 'cubic';
    pinnedCertChainSha256?: string;
  };

  // Mieru 扩展
  mieru?: {
    transport: 'TCP' | 'UDP';
    portRange?: string;
    multiplexing?: 'MULTIPLEXING_OFF' | 'MULTIPLEXING_LOW' | 'MULTIPLEXING_MIDDLE' | 'MULTIPLEXING_HIGH';
  };

  // Tsubasa (非商业弱网 FEC 隧道，桌面端通过按需下载的官方 yamabiko 本地桥接)
  tsubasa?: {
    obfs?: 'tls' | 'none' | 'quic';
    sni?: string;
    ip?: string;
    paths?: number;
    via?: string;
    transport?: 'udp' | 'faketcp' | 'faketcp-auto';
    fec?: boolean;
  };

  // Tailscale / Mesh 扩展
  tailscale?: {
    exitNode?: string;
    authKey?: string;
    advertiseRoutes?: string[];
  };

  // 元数据（Sub-Store 清洗与智能分流使用）
  groupName?: string;    // 所属配置项分组（如 Default / 高级 / 订阅名）
  region?: string;       // 如 '美国', '日本', '新加坡'
  countryCode?: string;  // 如 'US', 'JP', 'SG'
  emoji?: string;        // 如 '🇺🇸'
  multiplier?: number;   // 倍率，如 0.5, 1, 2
  tags?: string[];       // 如 ['家宽', '原生', 'IPLC', 'AI', '流媒体']
  sourceSubId?: string;
  metrics?: NodeMetrics;
}

/** 订阅源定义 */
export interface SubscriptionSource {
  id: string;
  name: string;
  url?: string;
  format?: string;
  enabled: boolean;
  autoUpdateHours: number;
  lastUpdatedAt?: number;
  nodeCount: number;
  uploadBytes?: number;
  downloadBytes?: number;
  totalBytes?: number;
  expireAt?: number;
}

/** Sub-Store 级聚合清洗流水线配置 */
export interface SubStorePipelineConfig {
  deduplicate: boolean;
  filterInvalidInfoNodes: boolean; // 过滤“剩余流量/官网/过期时间”等非真实节点
  includeRegex?: string;
  excludeRegex?: string;
  autoDetectRegion: boolean;
  autoExtractMultiplier: boolean;
  autoTagFeatures: boolean;
  renameTemplate?: string; // 如 "{emoji} {region} | {protocol} | {name} {multiplier}"
}

/** 分流规则类型 */
export type RuleMatchType =
  | 'DOMAIN'
  | 'DOMAIN-SUFFIX'
  | 'DOMAIN-KEYWORD'
  | 'IP-CIDR'
  | 'GEOIP'
  | 'GEOSITE'
  | 'PROCESS-NAME'
  | 'APP-PACKAGE'
  | 'DST-PORT'
  | 'MATCH';

/** 分流动作/目标 */
export type RuleAction = 'PROXY' | 'DIRECT' | 'REJECT' | string; // string 可为场景策略组名或具体节点 ID

/** 单条分流规则 */
export interface RoutingRule {
  id: string;
  type: RuleMatchType;
  value: string;
  target: RuleAction;
  enabled: boolean;
  comment?: string;
  source?: 'builtin' | 'user' | 'ai' | 'imported';
}

/** 智能场景分流配置 */
export interface ScenarioProfile {
  id: string;
  name: string;
  icon: string;
  description: string;
  enabled: boolean;
  strategy: 'auto-best' | 'manual' | 'direct' | 'reject';
  preferredRegions?: string[];
  excludedRegions?: string[];
  preferredProtocols?: ProtocolType[];
  targetNodeId?: string;
  rules: Omit<RoutingRule, 'id' | 'target' | 'enabled'>[];
}

/** 去广告 / MITM URL 重写规则 */
export interface AdblockRewriteRule {
  id: string;
  name: string;
  pattern: string;
  action: 'reject' | 'reject-200' | 'reject-img' | 'redirect' | 'header-replace';
  replacement?: string;
  enabled: boolean;
}

/** 自定义策略组配置（select / url-test / fallback / load-balance） */
export interface ProxyGroupConfig {
  id: string;
  name: string;
  type: 'select' | 'url-test' | 'fallback' | 'load-balance';
  nodeIds: string[];
  url?: string;
  intervalSec?: number;
  toleranceMs?: number;
  icon?: string;
}

/** 可视化链式代理配置 */
export interface ChainProxyConfig {
  id: string;
  name: string;
  enabled: boolean;
  /** 按顺序排列的跳点节点 ID，至少 2 个：[前置中转节点, ..., 落地 VPS 节点] */
  hopNodeIds: string[];
  description?: string;
}

/** 无感故障切换配置 */
export interface FailoverConfig {
  enabled: boolean;
  checkIntervalSec: number;
  maxLatencyMs: number;
  failureThreshold: number;
  cooldownSec: number;
  minSwitchIntervalSec: number;
}

/** 故障切换事件记录 */
export interface FailoverEvent {
  timestamp: number;
  fromNodeId: string;
  toNodeId: string;
  reason: string;
}

/** AI 模型提供方类型 */
export type AiProviderMode =
  | 'offline'
  | 'deepseek'
  | 'openai'
  | 'gemini'
  | 'claude'
  | 'siliconflow'
  | 'qwen'
  | 'openrouter'
  | 'ollama';

/** AI 智能助手配置 */
export interface AiAssistantConfig {
  mode: AiProviderMode;
  apiBaseUrl: string;
  apiKey?: string;
  model: string;
  autoExecuteSafeActions?: boolean;
}

/** 六端加密云同步配置 */
export interface SyncConfig {
  enabled: boolean;
  provider: 'webdav' | 'gist' | 'omnisync';
  endpoint: string;
  username?: string;
  token?: string;
  vaultId?: string;
  encryptionPassphrase: string;
  autoSyncOnChange: boolean;
  lastSyncedAt?: number;
  deviceId: string;
  devicePlatform: PlatformOS;
}

/** JS 订阅与配置覆写脚本 */
export interface OverrideScript {
  id: string;
  name: string;
  enabled: boolean;
  code: string;
  updatedAt: number;
}

/** 同步数据包结构 */
export interface SyncPayload {
  schemaVersion: number;
  updatedAt: number;
  deviceId: string;
  devicePlatform: PlatformOS;
  subscriptions: SubscriptionSource[];
  nodes: UnifiedNode[];
  proxyGroups: ProxyGroupConfig[];
  chains: ChainProxyConfig[];
  rules: RoutingRule[];
  rewrites: AdblockRewriteRule[];
  scenarios: ScenarioProfile[];
  subStorePipeline: SubStorePipelineConfig;
  overrideScripts?: OverrideScript[];
}

/** 内核状态描述 */
export interface CoreBinaryInfo {
  core: CoreType;
  displayName: string;
  installed: boolean;
  version?: string;
  binaryPath?: string;
  supportedProtocols: ProtocolType[];
  downloadUrl?: string;
}

/** 全局应用设置 */
export interface AppSettings {
  proxyMode: ProxyMode;
  /** 本地局域网与保留地址直连（默认开启） */
  bypassLocalNetworks?: boolean;
  /** 用户自定义的本地应用绕过包名列表（默认为空，不硬编码第三方名单） */
  bypassAppPackages?: string[];
  preferredCore: 'auto' | CoreType;
  mixedPort: number;
  socksPort?: number;
  httpPort?: number;
  apiPort: number;
  allowLan: boolean;
  lanAuth: {
    enabled: boolean;
    username: string;
    password: string;
  };
  maskServerIp: boolean;
  connectivityTestUrl: string;
  probeTimeoutMs: number;
  probeConcurrency: number;
  systemProxy: boolean;
  tunMode: boolean;
  tunStack: 'system' | 'gvisor' | 'mixed';
  tunMtu: number;
  strictRoute: boolean;
  bypassLan: boolean;
  fakeIp: boolean;
  fakeIpRange: string;
  ipv6: boolean;
  ipv6Mode: 'disable' | 'prefer_ipv4' | 'prefer_ipv6' | 'only_ipv6';
  domesticDns: string;
  remoteDns: string;
  dnsStrategy: 'prefer_ipv4' | 'ipv4_only' | 'prefer_ipv6';
  customHosts: Record<string, string>;
  sniffing: boolean;
  mux: {
    enabled: boolean;
    protocol: 'h2mux' | 'smux' | 'yamux';
    maxConnections: number;
    padding: boolean;
  };
  tlsFragment: {
    enabled: boolean;
    length: string;
    interval: string;
  };
  defaultFingerprint: 'chrome' | 'firefox' | 'safari' | 'ios' | 'edge' | 'random';
  geoRules: {
    autoUpdate: boolean;
    geoipUrl: string;
    geositeUrl: string;
    useProxyToUpdate: boolean;
  };
  adblockEnabled: boolean;
  /** 严格全网去广告（加载 geosite-category-ads-all，默认关闭避免误伤部分 App 开屏/小程序） */
  strictAdblock?: boolean;
  perAppMode: 'off' | 'whitelist' | 'blacklist';
  perAppList: string[];
  autoStart: boolean;
  minimizeToTrayOnClose: boolean;
  silentStart: boolean;
  theme: 'dark' | 'light';
  failover: FailoverConfig;
  ai: AiAssistantConfig;
  sync: SyncConfig;
  updater: {
    enabled: boolean;
    githubRepo: string;
    mirrorPrefix?: string;
    githubToken?: string;
  };
}

/** 实时活跃连接项 */
export interface ActiveConnection {
  id: string;
  host: string;
  destinationIp?: string;
  port: number;
  network: 'tcp' | 'udp';
  rule: string;
  chain: string[];
  processName?: string;
  uploadBytes: number;
  downloadBytes: number;
  startTime: number;
}

/** 实时流量快照 */
export interface TrafficSnapshot {
  upBytesPerSec: number;
  downBytesPerSec: number;
  totalUpBytes: number;
  totalDownBytes: number;
  activeConnections: number;
  timestamp: number;
}

/** 运行时状态 */
export interface RuntimeStatus {
  connected: boolean;
  connecting: boolean;
  activeCore?: CoreType;
  activeNodeId?: string;
  activeChainId?: string;
  proxyMode: ProxyMode;
  systemProxy: boolean;
  tunMode: boolean;
  uptimeSec: number;
  platform: PlatformOS;
  lastError?: string;
  traffic: TrafficSnapshot;
}

/** 统一导入解析结果 */
export interface ImportResult {
  detectedFormat: 'uri-list' | 'clash-yaml' | 'sing-box-json' | 'xray-json' | 'surge-ini' | 'wireguard-conf' | 'amneziawg-conf' | 'openvpn-ovpn' | 'unknown';
  nodes: UnifiedNode[];
  rules: RoutingRule[];
  rewrites: AdblockRewriteRule[];
  proxyProviderUrls?: Array<{ name: string; url: string }>;
  ruleProviderUrls?: Array<{ name: string; url: string; behavior?: string }>;
  warnings: string[];
}

/** 多内核编译输出结果 */
export interface CompiledCoreBundle {
  primaryCore: CoreType;
  configFormat: 'json' | 'yaml' | 'conf' | 'ovpn';
  configContent: string;
  sidecarPlugins: Array<{
    plugin: 'naive' | 'juicity' | 'mieru' | 'shadowtls' | 'yamabiko';
    localPort: number;
    configContent: string;
    configExt?: 'json' | 'toml';
    serverHost?: string;
    args: string[];
  }>;
  warnings: string[];
}

/** HTTPS MITM 去广告与正文重写代理状态 */
export interface MitmStatus {
  enabled: boolean;
  running: boolean;
  port: number;
  caGenerated: boolean;
  caCertPath?: string;
  caFingerprint?: string;
  totalIntercepted: number;
  totalRewritten: number;
  recentHits: Array<{
    time: number;
    url: string;
    action: string;
    ruleName: string;
  }>;
}

/** Tailscale 异地组网节点信息 */
export interface TailscalePeer {
  id: string;
  hostName: string;
  dnsName: string;
  tailscaleIps: string[];
  os: string;
  online: boolean;
  exitNode: boolean;
  exitNodeOption: boolean;
  relay?: string;
  rxBytes?: number;
  txBytes?: number;
}

/** Tailscale 异地组网运行状态 */
export interface TailscaleStatus {
  installed: boolean;
  running: boolean;
  backendState: string;
  version?: string;
  self?: TailscalePeer;
  peers: TailscalePeer[];
  currentExitNodeId?: string;
  acceptRoutes?: boolean;
  error?: string;
}

/** AI 可执行的本地管理动作 */
export interface AiSuggestedAction {
  type:
    | 'set_proxy_mode'
    | 'switch_node'
    | 'clean_dead_nodes'
    | 'run_speedtest'
    | 'reconnect';
  label: string;
  proxyMode?: ProxyMode;
  enabled?: boolean;
  nodeId?: string;
  nodeName?: string;
}

/** AI 对话响应 */
export interface AiAssistantReply {
  message: string;
  suggestedRules?: RoutingRule[];
  suggestedRewrites?: AdblockRewriteRule[];
  actions?: AiSuggestedAction[];
  providerUsed?: string;
  diagnostics?: Array<{
    level: 'ok' | 'warn' | 'error';
    title: string;
    detail: string;
    fixAction?: string;
  }>;
  usedFallbackOffline: boolean;
}
