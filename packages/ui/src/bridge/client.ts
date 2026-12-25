/**
 * 六端自适应 Bridge 客户端
 * 支持：Electron IPC / Android JSInterface / iOS WKScriptMessageHandler /
 * HarmonyOS ArkWeb Proxy / Linux Daemon HTTP+WS / 浏览器本地 @omnivpn/core 回退
 */
import {
  APP_VERSION,
  BUILTIN_SCENARIOS,
  DEFAULT_SUBSTORE_PIPELINE,
  askAiAssistant,
  autoImportContent,
  compileRuntimeBundle,
  createDefaultSettings,
  exportNodesToFormat,
  extractSubscriptionUrl,
  generateId,
  mergeBuiltinScenarios,
  mergeSyncPayloads,
  parseGitHubReleaseToUpdateInfo,
  parseSubscriptionUserInfo,
  pullEncryptedVault,
  pushEncryptedVault,
  rankNodes,
  runSmartDiagnostics,
  runSubStorePipeline,
  testAiProviderConnection,
} from '@omnivpn/core';
import type {
  ActiveConnection,
  AppStateSnapshot,
  AppUpdateInfo,
  CoreBinaryInfo,
  PlatformBridge,
  SyncHttpClient,
  SyncPayload,
  UnifiedNode,
  UpdateDownloadProgress,
} from '@omnivpn/core';

declare global {
  interface Window {
    omniBridge?: PlatformBridge;
    omniAndroidBridge?: { invoke(method: string, payloadJson: string): string };
    omniHarmonyBridge?: { invoke(method: string, payloadJson: string): string };
    webkit?: {
      messageHandlers?: {
        omniIosBridge?: { postMessage(msg: unknown): void };
      };
    };
  }
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let idx = 0;
  let val = bytes;
  while (val >= 1024 && idx < units.length - 1) {
    val /= 1024;
    idx++;
  }
  return `${val.toFixed(val >= 100 ? 0 : 1)} ${units[idx]}`;
}

/** 隐藏/脱敏服务器 IP（如 144.229.29.123 -> 144.229.29.***） */
export function maskHost(host: string, enabled: boolean): string {
  if (!enabled) return host;
  if (/^\d+\.\d+\.\d+\.\d+$/.test(host)) {
    const p = host.split('.');
    return `${p[0]}.${p[1]}.${p[2]}.***`;
  }
  const parts = host.split('.');
  if (parts.length >= 2) {
    return `${parts[0].slice(0, 3)}***.${parts.slice(1).join('.')}`;
  }
  return '***';
}

// Android / iOS 原生非阻塞异步调用分发器（彻底避免同步调用卡死 WebView JS 线程）
const androidPendingReqs = new Map<string, { resolve: (v: unknown) => void; timer: ReturnType<typeof setTimeout> }>();
let androidListenerInstalled = false;
let androidReqSeq = 0;

function hasMobileNativeBridge(): boolean {
  return typeof window !== 'undefined' && Boolean(window.omniAndroidBridge || window.webkit?.messageHandlers?.omniIosBridge);
}

function ensureAndroidRespListener(): void {
  if (androidListenerInstalled || typeof window === 'undefined') return;
  androidListenerInstalled = true;
  window.addEventListener('omni-native-resp', (evt: Event) => {
    const detail = (evt as CustomEvent<{ reqId?: string; data?: unknown }>).detail;
    if (!detail?.reqId) return;
    const entry = androidPendingReqs.get(detail.reqId);
    if (entry) {
      clearTimeout(entry.timer);
      androidPendingReqs.delete(detail.reqId);
      entry.resolve(detail.data ?? {});
    }
  });
}

export function androidAsyncInvoke<T>(method: string, payload: Record<string, unknown>, timeoutMs = 15000): Promise<T> {
  ensureAndroidRespListener();
  return new Promise<T>((resolve) => {
    const isAndroid = Boolean(window.omniAndroidBridge);
    const iosHandler = window.webkit?.messageHandlers?.omniIosBridge;
    if (!isAndroid && !iosHandler) {
      resolve({ ok: false, error: 'Mobile native bridge unavailable' } as T);
      return;
    }
    const reqId = `r_${Date.now()}_${++androidReqSeq}`;
    const timer = setTimeout(() => {
      androidPendingReqs.delete(reqId);
      resolve({ ok: false, status: 0, latencyMs: -1, error: '请求超时' } as T);
    }, timeoutMs);
    androidPendingReqs.set(reqId, { resolve: resolve as (v: unknown) => void, timer });
    try {
      if (isAndroid && window.omniAndroidBridge) {
        window.omniAndroidBridge.invoke(method, JSON.stringify({ ...payload, reqId }));
      } else if (iosHandler) {
        iosHandler.postMessage({ method, payload: { ...payload, reqId } });
      }
    } catch (e) {
      clearTimeout(timer);
      androidPendingReqs.delete(reqId);
      resolve({ ok: false, error: e instanceof Error ? e.message : String(e) } as T);
    }
  });
}

// 串行锁：Android 测特定节点的解锁/带宽时临时切换 Clash API PROXY 出口，测完自动恢复
let androidSelectorQueue: Promise<unknown> = Promise.resolve();
function withAndroidClashNode<T>(
  apiPort: number,
  targetNodeId: string,
  activeNodeId: string | undefined,
  forceSwitch: boolean,
  fn: () => Promise<T>,
): Promise<T> {
  const task = androidSelectorQueue.then(async () => {
    const shouldSwitch = forceSwitch || Boolean(activeNodeId && targetNodeId !== activeNodeId);
    const putSelector = async (name: string) => {
      await androidAsyncInvoke(
        'httpRequestAsync',
        {
          url: `http://127.0.0.1:${apiPort}/proxies/PROXY`,
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ name }),
          connectTimeoutMs: 2500,
          useLocalProxy: false,
        },
        3500,
      );
    };
    if (shouldSwitch) {
      await putSelector(targetNodeId);
      await new Promise((r) => setTimeout(r, 120));
    }
    try {
      return await fn();
    } finally {
      if (!forceSwitch && shouldSwitch && activeNodeId) {
        await putSelector(activeNodeId);
      }
    }
  });
  androidSelectorQueue = task.catch(() => {});
  return task;
}

function createHttpDaemonBridge(baseUrl = ''): PlatformBridge {
  const api = async <T,>(path: string, method = 'GET', body?: unknown): Promise<T> => {
    const res = await fetch(`${baseUrl}${path}`, {
      method,
      headers: body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    if (!res.ok) {
      const txt = await res.text().catch(() => '');
      throw new Error(txt || `HTTP ${res.status}`);
    }
    return res.json() as Promise<T>;
  };

  return {
    getPlatform: () => 'linux',
    getState: () => api('/api/state'),
    connect: (params) => api('/api/connect', 'POST', params || {}),
    disconnect: () => api('/api/disconnect', 'POST'),
    selectNode: (nodeId) => api('/api/select-node', 'POST', { nodeId }),
    selectChain: (chainId) => api('/api/select-chain', 'POST', { chainId }),
    setProxyMode: (mode) => api('/api/proxy-mode', 'POST', { mode }),
    toggleSystemProxy: (enabled) => api('/api/system-proxy', 'POST', { enabled }),
    toggleTunMode: (enabled) => api('/api/tun-mode', 'POST', { enabled }),
    importContent: (rawText, subName, subUrl) => api('/api/import', 'POST', { rawText, subName, subUrl }),
    importSubscriptionUrl: (url, name) => api('/api/import-url', 'POST', { url, name }),
    refreshSubscription: (subId) => api(`/api/subscriptions/${encodeURIComponent(subId)}/refresh`, 'POST'),
    upsertNode: (node) => api('/api/nodes', 'POST', node),
    deleteNode: async (nodeId) => { await api(`/api/nodes/${encodeURIComponent(nodeId)}`, 'DELETE'); },
    deleteSubscription: async (subId) => { await api(`/api/subscriptions/${encodeURIComponent(subId)}`, 'DELETE'); },
    updateSubStorePipeline: (config) => api('/api/substore-pipeline', 'PUT', config),
    exportNodes: async (format) => (await api<{ content: string }>(`/api/export?format=${format}`)).content,
    testNodeLatency: async (nodeId) => (await api<{ latencyMs: number }>(`/api/probe/${encodeURIComponent(nodeId)}`, 'POST')).latencyMs,
    testAllNodes: () => api('/api/probe-all', 'POST'),
    testNodeSpeed: async (nodeId) => (await api<{ mbps: number }>(`/api/speed-test/${encodeURIComponent(nodeId)}`, 'POST')).mbps,
    cleanDeadNodes: async () => (await api<{ removed: number }>('/api/nodes/clean-dead', 'POST')).removed,
    checkConnectivity: () => api('/api/check-connectivity', 'POST'),
    saveProxyGroups: async (groups) => { await api('/api/proxy-groups', 'PUT', { groups }); },
    saveRules: async (rules) => { await api('/api/rules', 'PUT', { rules }); },
    saveScenarios: async (scenarios) => { await api('/api/scenarios', 'PUT', { scenarios }); },
    saveRewrites: async (rewrites) => { await api('/api/rewrites', 'PUT', { rewrites }); },
    saveChains: async (chains) => { await api('/api/chains', 'PUT', { chains }); },
    saveOverrideScripts: async (scripts) => { await api('/api/override-scripts', 'PUT', { scripts }); },
    saveSettings: (settings) => api('/api/settings', 'PUT', settings),
    exportFullBackup: async () => (await api<{ json: string }>('/api/backup')).json,
    importFullBackup: async (jsonText) => { await api('/api/backup', 'POST', { jsonText }); },
    listCores: () => api('/api/cores'),
    downloadCore: (core) => api('/api/cores/download', 'POST', { core }),
    setCoreBinaryPath: (core, binaryPath) => api('/api/cores/path', 'PUT', { core, binaryPath }),
    previewCompiledConfig: () => api('/api/compile', 'POST'),
    getConnections: () => api('/api/connections'),
    closeConnection: async (id) => { await api(`/api/connections/${encodeURIComponent(id)}`, 'DELETE'); },
    getRecentLogs: () => api('/api/logs'),
    clearLogs: async () => { await api('/api/logs/clear', 'POST'); },
    askAi: (prompt) => api('/api/ai/chat', 'POST', { prompt }),
    runDiagnostics: () => api('/api/ai/diagnostics', 'POST'),
    syncPush: () => api('/api/sync/push', 'POST'),
    syncPull: () => api('/api/sync/pull', 'POST'),
    checkAppUpdate: () => api('/api/update/check', 'POST'),
    downloadAndInstallUpdate: async () => ({ ok: false, message: 'Linux Daemon 请通过 Docker 或 tar.gz 更新' }),
    getMitmStatus: () => api('/api/mitm/status'),
    toggleMitm: (enabled) => api('/api/mitm/toggle', 'POST', { enabled }),
    generateMitmCa: () => api('/api/mitm/ca', 'POST'),
    exportMitmCaPem: async () => (await api<{ pem: string }>('/api/mitm/ca-pem')).pem,
    getTailscaleStatus: () => api('/api/tailscale/status'),
    tailscaleToggle: (up, authKey) => api('/api/tailscale/toggle', 'POST', { up, authKey }),
    tailscaleSetExitNode: (exitNodeIp) => api('/api/tailscale/exit-node', 'POST', { exitNodeIp }),
    tailscaleSetAcceptRoutes: (accept) => api('/api/tailscale/accept-routes', 'POST', { accept }),
    installTailscale: () => api('/api/tailscale/install', 'POST'),
  };
}

function createLocalCoreBridge(): PlatformBridge {
  const isAndroid = Boolean(window.omniAndroidBridge);
  const isHarmony = Boolean(window.omniHarmonyBridge);
  const isIos = Boolean(window.webkit?.messageHandlers?.omniIosBridge);
  const platform = isAndroid ? 'android' : isHarmony ? 'harmonyos' : isIos ? 'ios' : 'web';
  const STORAGE_KEY = 'omnivpn_local_state_v2';

  const loadSaved = (): Partial<AppStateSnapshot> => {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      return raw ? (JSON.parse(raw) as Partial<AppStateSnapshot>) : {};
    } catch {
      return {};
    }
  };

  const saved = loadSaved();
  const defaultSettings = createDefaultSettings(platform);
  const state: AppStateSnapshot = {
    status: {
      connected: false,
      connecting: false,
      proxyMode: saved.settings?.proxyMode || 'rule',
      systemProxy: false,
      tunMode: false,
      uptimeSec: 0,
      platform,
      traffic: { upBytesPerSec: 0, downBytesPerSec: 0, totalUpBytes: 0, totalDownBytes: 0, activeConnections: 0, timestamp: Date.now() },
    },
    settings: { ...defaultSettings, ...(saved.settings || {}) },
    subscriptions: saved.subscriptions || [],
    nodes: saved.nodes || [],
    proxyGroups: saved.proxyGroups || [],
    chains: saved.chains || [],
    rules: saved.rules || [],
    rewrites: saved.rewrites || [],
    scenarios: mergeBuiltinScenarios(saved.scenarios),
    subStorePipeline: saved.subStorePipeline || DEFAULT_SUBSTORE_PIPELINE,
    overrideScripts: saved.overrideScripts || [],
    cores: [
      { core: 'sing-box', displayName: 'sing-box 全能主核', installed: isAndroid || isIos || isHarmony, version: '1.14.9', supportedProtocols: ['shadowsocks', 'vmess', 'vless', 'trojan', 'hysteria', 'hysteria2', 'tuic', 'anytls', 'shadowtls', 'wireguard', 'ssh', 'socks5', 'http'] },
      { core: 'mihomo', displayName: 'Mihomo (Clash Meta)', installed: false, supportedProtocols: ['shadowsocks', 'shadowsocksr', 'vmess', 'vless', 'trojan', 'hysteria2', 'tuic', 'anytls', 'wireguard', 'mieru', 'ssh', 'socks5', 'http'] },
      { core: 'xray', displayName: 'Xray-core', installed: false, supportedProtocols: ['vless', 'vmess', 'trojan', 'shadowsocks', 'socks5'] },
      { core: 'amneziawg', displayName: 'AmneziaWG / WireGuard', installed: false, supportedProtocols: ['wireguard', 'amneziawg'] },
      { core: 'openvpn', displayName: 'OpenVPN', installed: false, supportedProtocols: ['openvpn'] },
      { core: 'yamabiko', displayName: 'Yamabiko (Tsubasa 非商业本地桥接)', installed: false, supportedProtocols: ['tsubasa'] },
    ],
    failoverEvents: [],
  };

  const logs: string[] = [`[${new Date().toLocaleTimeString()}] OmniVPN 核心引擎已就绪（平台：${platform}）`];

  const persist = () => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify({
        settings: state.settings,
        subscriptions: state.subscriptions,
        nodes: state.nodes,
        proxyGroups: state.proxyGroups,
        chains: state.chains,
        rules: state.rules,
        rewrites: state.rewrites,
        scenarios: state.scenarios,
        subStorePipeline: state.subStorePipeline,
        overrideScripts: state.overrideScripts,
      }));
    } catch { /* 忽略配额异常 */ }
  };

  const notifyNative = (method: string, payload: unknown) => {
    const json = JSON.stringify(payload);
    try {
      if (window.omniAndroidBridge) window.omniAndroidBridge.invoke(method, json);
      else if (window.omniHarmonyBridge) window.omniHarmonyBridge.invoke(method, json);
      else if (window.webkit?.messageHandlers?.omniIosBridge) {
        window.webkit.messageHandlers.omniIosBridge.postMessage({ method, payload });
      }
    } catch { /* 忽略原生调用异常 */ }
  };

  // 监听 Android / iOS 系统通知栏、快捷磁贴与 VPN 状态变化事件，实时同步前端连接状态
  let lastConnectInitiatedAt = 0;

  if (typeof window !== 'undefined' && (window.omniAndroidBridge || isIos)) {
    const syncNodeByName = (nodeName?: string) => {
      if (!nodeName) return;
      const matched = state.nodes.find((n) => n.name === nodeName);
      if (matched) state.status.activeNodeId = matched.id;
    };
    window.addEventListener('omni-vpn-stopped', () => {
      state.status.connected = false;
      state.status.traffic.upBytesPerSec = 0;
      state.status.traffic.downBytesPerSec = 0;
      loadedMainNodeIds.clear();
      logs.push(`[${new Date().toLocaleTimeString()}] [通知栏/磁贴] 已断开代理连接`);
    });
    window.addEventListener('omni-vpn-started', (evt: Event) => {
      const detail = (evt as CustomEvent<{ nodeName?: string }>).detail;
      state.status.connected = true;
      syncNodeByName(detail?.nodeName);
      logs.push(`[${new Date().toLocaleTimeString()}] [快捷磁贴] 已通过上次节点后台连接 (${detail?.nodeName || 'OmniVPN'})`);
    });
    window.addEventListener('omni-vpn-sync', (evt: Event) => {
      const detail = (evt as CustomEvent<{ connected?: boolean; nodeName?: string }>).detail;
      if (typeof detail?.connected === 'boolean') {
        if (detail.connected) {
          state.status.connected = true;
          syncNodeByName(detail.nodeName);
        } else if (Date.now() - lastConnectInitiatedAt > 4000) {
          state.status.connected = false;
          state.status.traffic.upBytesPerSec = 0;
          state.status.traffic.downBytesPerSec = 0;
        }
      }
    });
  }

  let loadedMainNodeIds = new Set<string>();
  let androidProbeIdleTimer: ReturnType<typeof setTimeout> | null = null;
  let androidProbeSig = '';
  let androidProbeRunning = false;

  const ensureAndroidProbeCore = async (
    targetNodeId: string,
  ): Promise<{ ready: boolean; mixedPort: number; apiPort: number; isMain: boolean }> => {
    if (state.status.connected && loadedMainNodeIds.has(targetNodeId)) {
      return {
        ready: true,
        mixedPort: state.settings.mixedPort || 7890,
        apiPort: state.settings.apiPort || 9090,
        isMain: true,
      };
    }
    if (!window.omniAndroidBridge) {
      return { ready: false, mixedPort: 17890, apiPort: 19090, isMain: false };
    }
    const refreshIdle = () => {
      if (androidProbeIdleTimer) clearTimeout(androidProbeIdleTimer);
      androidProbeIdleTimer = setTimeout(() => {
        androidProbeRunning = false;
        androidProbeSig = '';
        try { window.omniAndroidBridge?.invoke('stopProbeCore', '{}'); } catch { /* ignore */ }
      }, 20000);
    };
    const sig = state.nodes.map((n) => `${n.id}:${n.server}:${n.port}`).join('|');
    if (androidProbeRunning && androidProbeSig === sig) {
      refreshIdle();
      return { ready: true, mixedPort: 17890, apiPort: 19090, isMain: false };
    }
    const bundle = compileRuntimeBundle({
      nodes: state.nodes,
      activeNodeId: targetNodeId,
      proxyGroups: state.proxyGroups,
      chains: state.chains,
      rules: state.rules,
      scenarios: state.scenarios,
      settings: { ...state.settings, tunMode: false, fakeIp: false, mixedPort: 17890, apiPort: 19090 },
      overrideScripts: [],
    });
    const r = await androidAsyncInvoke<{ ok?: boolean }>(
      'startProbeCoreAsync',
      { config: bundle.configContent, mixedPort: 17890, apiPort: 19090 },
      5000,
    );
    androidProbeRunning = Boolean(r.ok);
    androidProbeSig = r.ok ? sig : '';
    if (r.ok) refreshIdle();
    return { ready: Boolean(r.ok), mixedPort: 17890, apiPort: 19090, isMain: false };
  };

  /** 判断云同步目标地址是否应优先直连（局域网 / 本机 / 坚果云等国内服务） */
  const shouldPreferDirectSync = (rawUrl: string): boolean => {
    try {
      const host = new URL(rawUrl).hostname.toLowerCase();
      if (
        host === 'localhost' ||
        host === '127.0.0.1' ||
        host === '::1' ||
        host.endsWith('.local') ||
        host.endsWith('.lan') ||
        host === 'dav.jianguoyun.com' ||
        host.endsWith('.jianguoyun.com')
      ) {
        return true;
      }
      if (/^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(host)) {
        return true;
      }
      return false;
    } catch {
      return false;
    }
  };

  /** 移动端原生 HTTP 同步客户端（自动根据目标选择直连/代理，遇网络不通自动回退另一通道） */
  const createMobileSyncHttpClient = (): SyncHttpClient | undefined => {
    if (!hasMobileNativeBridge()) return undefined;
    return async (req) => {
      const preferDirect = shouldPreferDirectSync(req.url);
      const firstUseProxy = preferDirect ? false : state.status.connected;
      const sendOnce = async (useLocalProxy: boolean) => {
        const r = await androidAsyncInvoke<{ ok?: boolean; status?: number; text?: string; error?: string }>(
          'httpRequestAsync',
          {
            url: req.url,
            method: req.method,
            headers: req.headers || {},
            ...(req.body !== undefined ? { body: req.body } : {}),
            connectTimeoutMs: 12000,
            useLocalProxy,
            proxyPort: state.settings.mixedPort || 7890,
          },
          18000,
        );
        return {
          ok: Boolean(r.ok),
          status: r.status || 0,
          text: r.text || '',
          error: r.error || '',
        };
      };

      const first = await sendOnce(firstUseProxy);
      if (first.status !== 0 || !state.status.connected) {
        return first;
      }
      // 连接失败(HTTP 0)且当前处于已连接状态时，自动回退另一通道再试一次
      const fallback = await sendOnce(!firstUseProxy);
      return fallback.status !== 0 ? fallback : first;
    };
  };

  const bridge: PlatformBridge = {
    getPlatform: () => platform,
    getState: async () => {
      // Android / iOS 始终与原生核心/系统 VPN 保持真实连接状态与流量同步
      if (window.omniAndroidBridge) {
        try {
          const st = JSON.parse(window.omniAndroidBridge.invoke('getTrafficStats', '{}')) as {
            ok?: boolean;
            running?: boolean;
            upBytesPerSec?: number;
            downBytesPerSec?: number;
            totalUpBytes?: number;
            totalDownBytes?: number;
            lastError?: string;
            timestamp?: number;
          };
          if (st.ok) {
            if (st.running) {
              state.status.connected = true;
            } else if (state.status.connected && Date.now() - lastConnectInitiatedAt > 4000) {
              state.status.connected = false;
            }
            if (st.lastError) state.status.lastError = st.lastError;
            if (state.status.connected) {
              state.status.traffic = {
                upBytesPerSec: st.upBytesPerSec || 0,
                downBytesPerSec: st.downBytesPerSec || 0,
                totalUpBytes: st.totalUpBytes || 0,
                totalDownBytes: st.totalDownBytes || 0,
                activeConnections: state.status.traffic.activeConnections,
                timestamp: st.timestamp || Date.now(),
              };
            }
          }
        } catch { /* ignore */ }
      } else if (isIos) {
        try {
          const st = await androidAsyncInvoke<{
            ok?: boolean;
            running?: boolean;
            upBytesPerSec?: number;
            downBytesPerSec?: number;
            totalUpBytes?: number;
            totalDownBytes?: number;
            lastError?: string;
            timestamp?: number;
          }>('getTrafficStatsAsync', { apiPort: state.settings.apiPort || 9090 }, 1500);
          if (st.ok) {
            if (st.running) {
              state.status.connected = true;
            } else if (state.status.connected && Date.now() - lastConnectInitiatedAt > 4000) {
              state.status.connected = false;
            }
            if (st.lastError) state.status.lastError = st.lastError;
            if (state.status.connected) {
              state.status.traffic = {
                upBytesPerSec: st.upBytesPerSec || 0,
                downBytesPerSec: st.downBytesPerSec || 0,
                totalUpBytes: st.totalUpBytes || 0,
                totalDownBytes: st.totalDownBytes || 0,
                activeConnections: state.status.traffic.activeConnections,
                timestamp: st.timestamp || Date.now(),
              };
            }
          }
        } catch { /* ignore */ }
      }
      return structuredClone(state);
    },
    connect: async (params) => {
      lastConnectInitiatedAt = Date.now();
      const effectiveSettings = isIos
        ? { ...state.settings, tunMode: true, tunStack: 'mixed' as const, tunMtu: 4064, strictRoute: false }
        : state.settings;
      const bundle = compileRuntimeBundle({
        nodes: state.nodes,
        activeNodeId: params?.nodeId || state.status.activeNodeId || state.nodes[0]?.id,
        proxyGroups: state.proxyGroups,
        chains: state.chains,
        activeChainId: params?.chainId ?? state.status.activeChainId,
        rules: state.rules,
        scenarios: state.scenarios,
        settings: effectiveSettings,
        overrideScripts: state.overrideScripts,
      });
      state.status.connected = true;
      state.status.activeCore = bundle.primaryCore;
      loadedMainNodeIds = new Set(state.nodes.map((n) => n.id));
      androidProbeRunning = false;
      androidProbeSig = '';
      const chosenId = params?.nodeId || state.status.activeNodeId || state.nodes[0]?.id;
      const chosenNode = state.nodes.find((n) => n.id === chosenId);
      state.status.activeNodeId = chosenId;
      state.status.activeChainId = params?.chainId ?? state.status.activeChainId;
      logs.push(`[${new Date().toLocaleTimeString()}] 已编译 ${bundle.primaryCore} 配置并启动隧道`);
      notifyNative('startVpn', {
        core: bundle.primaryCore,
        config: bundle.configContent,
        mixedPort: state.settings.mixedPort || 7890,
        apiPort: state.settings.apiPort || 9090,
        nodeName: chosenNode?.name || bundle.primaryCore,
        proxyMode: state.settings.proxyMode,
        bypassChinaApps: false,
        chinaBypassPackages: [],
        perAppMode: state.settings.perAppMode,
        perAppList: state.settings.perAppList,
      });
      return structuredClone(state.status);
    },
    disconnect: async () => {
      state.status.connected = false;
      loadedMainNodeIds.clear();
      state.status.traffic.upBytesPerSec = 0;
      state.status.traffic.downBytesPerSec = 0;
      logs.push(`[${new Date().toLocaleTimeString()}] 已断开代理连接`);
      notifyNative('stopVpn', {});
      return structuredClone(state.status);
    },
    selectNode: async (nodeId) => {
      state.status.activeNodeId = nodeId;
      state.status.activeChainId = undefined;
      if (state.status.connected) return bridge.connect({ nodeId });
      return structuredClone(state.status);
    },
    selectChain: async (chainId) => {
      state.status.activeChainId = chainId || undefined;
      if (state.status.connected) return bridge.connect({ chainId: chainId || undefined });
      return structuredClone(state.status);
    },
    setProxyMode: async (mode) => {
      state.settings.proxyMode = mode;
      state.status.proxyMode = mode;
      persist();
      if (state.status.connected) return bridge.connect();
      return structuredClone(state.status);
    },
    toggleSystemProxy: async (enabled) => {
      state.settings.systemProxy = enabled;
      state.status.systemProxy = enabled;
      persist();
      return structuredClone(state.status);
    },
    toggleTunMode: async (enabled) => {
      state.settings.tunMode = enabled;
      state.status.tunMode = enabled;
      persist();
      return structuredClone(state.status);
    },
    importContent: async (rawText, subName, subUrl) => {
      // 如果粘贴/分享的是其他软件的订阅链接或深链（clash:// / sub:// / https://...），自动拉取远程订阅！
      if (!subUrl) {
        const extracted = extractSubscriptionUrl(rawText);
        if (extracted) {
          return bridge.importSubscriptionUrl(extracted.url, subName || extracted.name);
        }
      }

      const res = autoImportContent(rawText);
      const subId = generateId('sub');
      const groupName = subName || 'Default';
      const cleaned = runSubStorePipeline(
        res.nodes.map((n) => ({ ...n, sourceSubId: subId, groupName: n.groupName || groupName })),
        state.subStorePipeline,
      );
      if (cleaned.nodes.length > 0) {
        state.subscriptions.push({
          id: subId,
          name: subName || `导入配置 (${res.detectedFormat})`,
          url: subUrl,
          format: res.detectedFormat,
          enabled: true,
          autoUpdateHours: 24,
          lastUpdatedAt: Date.now(),
          nodeCount: cleaned.nodes.length,
        });
        state.nodes = runSubStorePipeline([...state.nodes, ...cleaned.nodes], state.subStorePipeline).nodes;
      }
      if (res.rules.length > 0) state.rules.push(...res.rules);
      if (res.rewrites.length > 0) state.rewrites.push(...res.rewrites);
      persist();
      return { ...res, nodes: cleaned.nodes };
    },
    importSubscriptionUrl: async (rawUrl, name) => {
      const extracted = extractSubscriptionUrl(rawUrl);
      const url = extracted?.url || rawUrl.trim();
      const resolvedName = name || extracted?.name || (() => {
        try { return new URL(url).hostname; } catch { return '远程订阅'; }
      })();

      // 按主流客户端 UA 依次尝试拉取（Android 走原生 HttpURLConnection 绕过 WebView CORS）
      const uaList = ['clash-verge/v2.2.3', 'v2rayN/7.0', 'sing-box/1.11.0'];
      let bodyText = '';
      let userInfoHeader = '';
      let lastErr = '';

      for (const ua of uaList) {
        if (hasMobileNativeBridge()) {
          const resp = await androidAsyncInvoke<{ ok: boolean; status?: number; body?: string; userInfo?: string; error?: string }>(
            'httpFetchAsync',
            { url, userAgent: ua, connectTimeoutMs: 8000 },
            15000,
          );
          if (resp.ok && resp.body && !/^\s*<!doctype html|^\s*<html/i.test(resp.body)) {
            bodyText = resp.body;
            userInfoHeader = resp.userInfo || '';
            break;
          }
          lastErr = resp.error || `HTTP ${resp.status || 0}`;
        } else {
          try {
            const resp = await fetch(url, { headers: { 'User-Agent': ua } });
            if (resp.ok) {
              const txt = await resp.text();
              if (txt.trim() && !/^\s*<!doctype html|^\s*<html/i.test(txt)) {
                bodyText = txt;
                userInfoHeader = resp.headers.get('subscription-userinfo') || '';
                break;
              }
            } else {
              lastErr = `HTTP ${resp.status}`;
            }
          } catch (e) {
            lastErr = e instanceof Error ? e.message : String(e);
          }
        }
      }

      if (!bodyText) {
        throw new Error(`拉取订阅失败（${lastErr || '返回内容为空或网页'}），请检查链接或网络`);
      }

      const res = autoImportContent(bodyText);
      // 递归拉取 Clash proxy-providers 节点
      let allImportedNodes = [...res.nodes];
      if (res.proxyProviderUrls && res.proxyProviderUrls.length > 0) {
        for (const p of res.proxyProviderUrls) {
          try {
            let pBody = '';
            if (hasMobileNativeBridge()) {
              const pr = await androidAsyncInvoke<{ ok?: boolean; body?: string }>(
                'httpFetchAsync',
                { url: p.url, userAgent: 'clash-verge/v2.2.3', connectTimeoutMs: 8000 },
                15000,
              );
              if (pr.ok && pr.body) pBody = pr.body;
            } else {
              const pr = await fetch(p.url);
              if (pr.ok) pBody = await pr.text();
            }
            if (pBody) allImportedNodes = [...allImportedNodes, ...autoImportContent(pBody).nodes];
          } catch { /* 忽略单个 provider 拉取失败 */ }
        }
      }
      const userInfo = parseSubscriptionUserInfo(userInfoHeader);
      const existingSub = state.subscriptions.find((s) => s.url === url);
      const subId = existingSub?.id || generateId('sub');
      const cleaned = runSubStorePipeline(
        allImportedNodes.map((n) => ({ ...n, sourceSubId: subId, groupName: resolvedName })),
        state.subStorePipeline,
      );

      if (cleaned.nodes.length === 0) {
        throw new Error(`已拉取订阅内容，但未解析出有效节点（识别格式：${res.detectedFormat}）`);
      }

      const subRecord = {
        id: subId,
        name: resolvedName,
        url,
        format: res.detectedFormat,
        enabled: true,
        autoUpdateHours: 24,
        lastUpdatedAt: Date.now(),
        nodeCount: cleaned.nodes.length,
        ...userInfo,
      };
      state.subscriptions = existingSub
        ? state.subscriptions.map((s) => (s.id === subId ? subRecord : s))
        : [...state.subscriptions, subRecord];
      state.nodes = runSubStorePipeline(
        [...state.nodes.filter((n) => n.sourceSubId !== subId), ...cleaned.nodes],
        state.subStorePipeline,
      ).nodes;
      if (res.rules.length > 0) state.rules.push(...res.rules);
      if (res.rewrites.length > 0) state.rewrites.push(...res.rewrites);
      persist();
      return { ...res, nodes: cleaned.nodes };
    },
    refreshSubscription: async (subId) => {
      const sub = state.subscriptions.find((s) => s.id === subId);
      if (!sub?.url) throw new Error('该订阅不是远程 URL 订阅，无法在线刷新');
      return bridge.importSubscriptionUrl(sub.url, sub.name);
    },
    upsertNode: async (node) => {
      const idx = state.nodes.findIndex((n) => n.id === node.id);
      const savedNode: UnifiedNode = { ...node, groupName: node.groupName || 'Default' };
      if (idx >= 0) state.nodes[idx] = savedNode;
      else state.nodes.unshift(savedNode);
      persist();
      return structuredClone(savedNode);
    },
    deleteNode: async (nodeId) => {
      state.nodes = state.nodes.filter((n) => n.id !== nodeId);
      persist();
    },
    deleteSubscription: async (subId) => {
      state.subscriptions = state.subscriptions.filter((s) => s.id !== subId);
      state.nodes = state.nodes.filter((n) => n.sourceSubId !== subId);
      persist();
    },
    updateSubStorePipeline: async (config) => {
      state.subStorePipeline = config;
      state.nodes = runSubStorePipeline(state.nodes, config).nodes;
      persist();
      return structuredClone(state.nodes);
    },
    exportNodes: async (format) => exportNodesToFormat(state.nodes, format),
    testNodeLatency: async (nodeId) => {
      const node = state.nodes.find((n) => n.id === nodeId);
      if (!node) return -1;
      const testUrl = state.settings.connectivityTestUrl || 'https://www.google.com/generate_204';
      const timeoutMs = state.settings.probeTimeoutMs || 5000;
      let ms = -1;
      if (window.omniAndroidBridge) {
        const ports = await ensureAndroidProbeCore(nodeId);
        if (ports.ready) {
          const delayUrl = `http://127.0.0.1:${ports.apiPort}/proxies/${encodeURIComponent(node.id)}/delay?timeout=${timeoutMs}&url=${encodeURIComponent(testUrl)}`;
          const resp = await androidAsyncInvoke<{ ok?: boolean; body?: string; error?: string }>(
            'httpFetchAsync',
            { url: delayUrl, userAgent: 'OmniVPN', connectTimeoutMs: timeoutMs + 1000 },
            timeoutMs + 3000,
          );
          try {
            const parsed = resp.body ? (JSON.parse(resp.body) as { delay?: number; message?: string }) : {};
            if (resp.ok && typeof parsed.delay === 'number' && parsed.delay > 0) {
              ms = parsed.delay;
              logs.push(`[${new Date().toLocaleTimeString()}] [真测速] ${node.name} -> ${testUrl} : ${ms} ms${ports.isMain ? '' : '（临时内核）'}`);
            } else {
              logs.push(`[${new Date().toLocaleTimeString()}] [真测速] ERROR ${node.name} 失败：${parsed.message || resp.error || '超时'}`);
            }
          } catch {
            logs.push(`[${new Date().toLocaleTimeString()}] [真测速] ERROR ${node.name} 失败：${resp.error || 'Clash API 无响应'}`);
          }
        } else {
          const res = await androidAsyncInvoke<{ latencyMs?: number }>(
            'tcpPingAsync',
            { host: node.server, port: node.port, timeoutMs },
            timeoutMs + 2000,
          );
          ms = res.latencyMs ?? -1;
        }
      } else if (isIos) {
        if (state.status.connected && loadedMainNodeIds.has(nodeId)) {
          const apiPort = state.settings.apiPort || 9090;
          const delayUrl = `http://127.0.0.1:${apiPort}/proxies/${encodeURIComponent(node.id)}/delay?timeout=${timeoutMs}&url=${encodeURIComponent(testUrl)}`;
          const resp = await androidAsyncInvoke<{ ok?: boolean; body?: string; error?: string }>(
            'httpFetchAsync',
            { url: delayUrl, userAgent: 'OmniVPN', connectTimeoutMs: timeoutMs + 1000 },
            timeoutMs + 3000,
          );
          try {
            const parsed = resp.body ? (JSON.parse(resp.body) as { delay?: number; message?: string }) : {};
            if (resp.ok && typeof parsed.delay === 'number' && parsed.delay > 0) {
              ms = parsed.delay;
              logs.push(`[${new Date().toLocaleTimeString()}] [真测速] ${node.name} -> ${testUrl} : ${ms} ms`);
            } else {
              logs.push(`[${new Date().toLocaleTimeString()}] [真测速] ERROR ${node.name} 失败：${parsed.message || resp.error || '超时'}`);
            }
          } catch {
            logs.push(`[${new Date().toLocaleTimeString()}] [真测速] ERROR ${node.name} 失败：${resp.error || 'Clash API 无响应'}`);
          }
        } else {
          const res = await androidAsyncInvoke<{ latencyMs?: number }>(
            'tcpPingAsync',
            { host: node.server, port: node.port, timeoutMs },
            timeoutMs + 2000,
          );
          ms = res.latencyMs ?? -1;
        }
      } else {
        ms = -1;
      }
      node.metrics = { ...node.metrics, latencyMs: ms, lastTestedAt: Date.now() };
      state.nodes = rankNodes(state.nodes);
      persist();
      return ms;
    },
    testAllNodes: async () => {
      for (const n of state.nodes) {
        await bridge.testNodeLatency(n.id);
      }
      return structuredClone(state.nodes);
    },
    checkConnectivity: async () => {
      const testUrl = state.settings.connectivityTestUrl || 'https://www.google.com/generate_204';
      if (hasMobileNativeBridge()) {
        const p = await androidAsyncInvoke<{ ok?: boolean; status?: number; latencyMs?: number; error?: string }>(
          'httpProbeAsync',
          { url: testUrl, timeoutMs: 6000, useLocalProxy: state.status.connected, proxyPort: state.settings.mixedPort || 7890 },
          8000,
        );
        let exitIp: string | undefined;
        if (p.ok) {
          try {
            const ipR = await androidAsyncInvoke<{ ok?: boolean; body?: string }>(
              'httpFetchAsync',
              { url: 'https://api.ipify.org?format=json', userAgent: 'OmniVPN', connectTimeoutMs: 4000, useLocalProxy: state.status.connected, proxyPort: state.settings.mixedPort || 7890 },
              6000,
            );
            if (ipR.ok && ipR.body) exitIp = (JSON.parse(ipR.body) as { ip?: string }).ip;
          } catch { /* ignore */ }
        }
        const message = p.ok
          ? `访问正常 (HTTP ${p.status}，${p.latencyMs} ms)`
          : `探测失败：${p.error || `HTTP ${p.status || 0}`}`;
        logs.push(`[${new Date().toLocaleTimeString()}] [连通性检查] ${testUrl} -> ${message}`);
        return { ok: Boolean(p.ok), latencyMs: p.latencyMs ?? -1, exitIp, message };
      }
      return {
        ok: false,
        latencyMs: -1,
        message: '请在桌面端、Android 或 iOS 客户端执行真实外网连通性探测',
      };
    },
    saveProxyGroups: async (groups) => {
      state.proxyGroups = groups;
      persist();
      if (state.status.connected) await bridge.connect();
    },
    saveRules: async (rules) => {
      state.rules = rules;
      persist();
      if (state.status.connected) await bridge.connect();
    },
    saveScenarios: async (scenarios) => {
      state.scenarios = scenarios;
      persist();
      if (state.status.connected) await bridge.connect();
    },
    saveRewrites: async (rewrites) => { state.rewrites = rewrites; persist(); },
    saveChains: async (chains) => { state.chains = chains; persist(); },
    saveOverrideScripts: async (scripts) => {
      state.overrideScripts = scripts;
      persist();
      if (state.status.connected) await bridge.connect();
    },
    saveSettings: async (settings) => {
      const prev = state.settings;
      const needReconnect =
        state.status.connected &&
        (prev.bypassLocalNetworks !== settings.bypassLocalNetworks ||
          prev.adblockEnabled !== settings.adblockEnabled ||
          prev.strictAdblock !== settings.strictAdblock ||
          prev.sniffing !== settings.sniffing ||
          prev.domesticDns !== settings.domesticDns ||
          prev.remoteDns !== settings.remoteDns ||
          prev.perAppMode !== settings.perAppMode ||
          JSON.stringify(prev.perAppList) !== JSON.stringify(settings.perAppList) ||
          prev.proxyMode !== settings.proxyMode);
      state.settings = settings;
      state.status.proxyMode = settings.proxyMode;
      persist();
      if (needReconnect) {
        await bridge.connect();
      }
      return structuredClone(settings);
    },
    testNodeSpeed: async (nodeId) => {
      const node = state.nodes.find((n) => n.id === nodeId);
      if (!node) return -1;
      if (window.omniAndroidBridge) {
        const ports = await ensureAndroidProbeCore(nodeId);
        const res = ports.ready
          ? await withAndroidClashNode(
              ports.apiPort,
              nodeId,
              ports.isMain ? state.status.activeNodeId : undefined,
              !ports.isMain,
              () =>
                androidAsyncInvoke<{ ok?: boolean; mbps?: number; viaProxy?: boolean; error?: string }>(
                  'httpDownloadSpeedAsync',
                  { url: 'https://speed.cloudflare.com/__down?bytes=1500000', useLocalProxy: true, proxyPort: ports.mixedPort, timeoutMs: 10000 },
                  13000,
                ),
            )
          : await androidAsyncInvoke<{ ok?: boolean; mbps?: number; viaProxy?: boolean; error?: string }>(
              'httpDownloadSpeedAsync',
              { url: 'https://speed.cloudflare.com/__down?bytes=1500000', useLocalProxy: false, timeoutMs: 10000 },
              13000,
            );
        const mbps = res.ok && typeof res.mbps === 'number' && res.mbps > 0 ? res.mbps : -1;
        node.metrics = { ...node.metrics, downloadMbps: mbps > 0 ? mbps : undefined, lastTestedAt: Date.now() };
        logs.push(
          mbps > 0
            ? `[${new Date().toLocaleTimeString()}] [带宽测速] ${node.name}: ${mbps} Mbps（${res.viaProxy ? '经代理实测' : '直连'}）`
            : `[${new Date().toLocaleTimeString()}] [带宽测速] ERROR ${node.name} 失败：${res.error || '超时'}`,
        );
        persist();
        return mbps;
      } else if (isIos) {
        const apiPort = state.settings.apiPort || 9090;
        const mixedPort = state.settings.mixedPort || 7890;
        const res = state.status.connected
          ? await withAndroidClashNode(
              apiPort,
              nodeId,
              state.status.activeNodeId,
              false,
              () =>
                androidAsyncInvoke<{ ok?: boolean; mbps?: number; viaProxy?: boolean; error?: string }>(
                  'httpDownloadSpeedAsync',
                  { url: 'https://speed.cloudflare.com/__down?bytes=1500000', useLocalProxy: true, proxyPort: mixedPort, timeoutMs: 10000 },
                  13000,
                ),
            )
          : await androidAsyncInvoke<{ ok?: boolean; mbps?: number; viaProxy?: boolean; error?: string }>(
              'httpDownloadSpeedAsync',
              { url: 'https://speed.cloudflare.com/__down?bytes=1500000', useLocalProxy: false, timeoutMs: 10000 },
              13000,
            );
        const mbps = res.ok && typeof res.mbps === 'number' && res.mbps > 0 ? res.mbps : -1;
        node.metrics = { ...node.metrics, downloadMbps: mbps > 0 ? mbps : undefined, lastTestedAt: Date.now() };
        logs.push(
          mbps > 0
            ? `[${new Date().toLocaleTimeString()}] [带宽测速] ${node.name}: ${mbps} Mbps（${res.viaProxy ? '经代理实测' : '直连'}）`
            : `[${new Date().toLocaleTimeString()}] [带宽测速] ERROR ${node.name} 失败：${res.error || '超时'}`,
        );
        persist();
        return mbps;
      }
      const t0 = Date.now();
      try {
        const res = await fetch('https://speed.cloudflare.com/__down?bytes=500000');
        const buf = await res.arrayBuffer();
        const mbps = Math.round(((buf.byteLength * 8) / (Math.max(1, Date.now() - t0) / 1000) / 1_000_000) * 10) / 10;
        node.metrics = { ...node.metrics, downloadMbps: mbps, lastTestedAt: Date.now() };
        persist();
        return mbps;
      } catch {
        return -1;
      }
    },
    cleanDeadNodes: async () => {
      const alive = state.nodes.filter((n) => n.metrics?.latencyMs !== -1);
      const removed = state.nodes.length - alive.length;
      state.nodes = alive;
      persist();
      return removed;
    },
    exportFullBackup: async () => JSON.stringify({
      settings: state.settings,
      subscriptions: state.subscriptions,
      nodes: state.nodes,
      proxyGroups: state.proxyGroups,
      chains: state.chains,
      rules: state.rules,
      rewrites: state.rewrites,
      scenarios: state.scenarios,
    }, null, 2),
    importFullBackup: async (jsonText) => {
      const parsed = JSON.parse(jsonText) as Partial<AppStateSnapshot>;
      if (parsed.settings) state.settings = { ...defaultSettings, ...parsed.settings };
      if (parsed.subscriptions) state.subscriptions = parsed.subscriptions;
      if (parsed.nodes) state.nodes = parsed.nodes;
      if (parsed.proxyGroups) state.proxyGroups = parsed.proxyGroups;
      if (parsed.chains) state.chains = parsed.chains;
      if (parsed.rules) state.rules = parsed.rules;
      if (parsed.rewrites) state.rewrites = parsed.rewrites;
      if (parsed.scenarios) state.scenarios = parsed.scenarios;
      persist();
    },
    listCores: async () => structuredClone(state.cores),
    downloadCore: async (core) => {
      const target = state.cores.find((c) => c.core === core) as CoreBinaryInfo | undefined;
      if (target) {
        target.installed = true;
        target.version = 'latest';
      }
      return { ok: true, message: `已标记 ${core} 就绪`, info: target };
    },
    setCoreBinaryPath: async (core, binaryPath) => {
      const target = state.cores.find((c) => c.core === core)!;
      target.binaryPath = binaryPath;
      target.installed = Boolean(binaryPath);
      return structuredClone(target);
    },
    previewCompiledConfig: async () =>
      compileRuntimeBundle({
        nodes: state.nodes,
        activeNodeId: state.status.activeNodeId,
        proxyGroups: state.proxyGroups,
        chains: state.chains,
        activeChainId: state.status.activeChainId,
        rules: state.rules,
        scenarios: state.scenarios,
        settings: state.settings,
      }),
    getConnections: async (): Promise<ActiveConnection[]> => {
      if (hasMobileNativeBridge() && state.status.connected) {
        try {
          const r = await androidAsyncInvoke<{ ok?: boolean; body?: string }>(
            'httpFetchAsync',
            { url: `http://127.0.0.1:${state.settings.apiPort || 9090}/connections`, userAgent: 'OmniVPN', connectTimeoutMs: 2500 },
            4000,
          );
          if (r.ok && r.body) {
            const data = JSON.parse(r.body) as {
              connections?: Array<{
                id: string;
                upload: number;
                download: number;
                start: string;
                chains: string[];
                rule: string;
                metadata?: { host?: string; destinationIP?: string; destinationPort?: string; network?: string };
              }>;
            };
            return (data.connections || []).map((c) => ({
              id: c.id,
              host: c.metadata?.host || c.metadata?.destinationIP || 'unknown',
              destinationIp: c.metadata?.destinationIP,
              port: Number(c.metadata?.destinationPort || 0),
              network: c.metadata?.network === 'udp' ? 'udp' : 'tcp',
              rule: c.rule || 'MATCH',
              chain: c.chains || [],
              uploadBytes: c.upload || 0,
              downloadBytes: c.download || 0,
              startTime: Date.parse(c.start) || Date.now(),
            }));
          }
        } catch { /* ignore */ }
      }
      return [];
    },
    closeConnection: async () => {},
    getRecentLogs: async () => {
      if (window.omniAndroidBridge) {
        try {
          const r = JSON.parse(window.omniAndroidBridge.invoke('getCoreLogs', '{}')) as { logs?: string[] };
          if (Array.isArray(r.logs) && r.logs.length > 0) return [...logs, ...r.logs];
        } catch { /* ignore */ }
      } else if (isIos) {
        try {
          const r = await androidAsyncInvoke<{ logs?: string[] }>('getCoreLogsAsync', {}, 2000);
          if (Array.isArray(r.logs) && r.logs.length > 0) return [...logs, ...r.logs];
        } catch { /* ignore */ }
      }
      return [...logs];
    },
    clearLogs: async () => {
      logs.length = 0;
      if (window.omniAndroidBridge) {
        try { window.omniAndroidBridge.invoke('clearCoreLogs', '{}'); } catch { /* ignore */ }
      } else if (isIos) {
        notifyNative('clearCoreLogs', {});
      }
    },
    onLog: (cb: (line: string) => void) => {
      const handler = (evt: Event) => {
        const line = (evt as CustomEvent<string>).detail;
        if (typeof line === 'string' && line) cb(line);
      };
      window.addEventListener('omni-core-log', handler);
      return () => window.removeEventListener('omni-core-log', handler);
    },
    askAi: async (prompt) => {
      const recent = await bridge.getRecentLogs();
      const httpClient = hasMobileNativeBridge()
        ? async (
            url: string,
            opts: { method: string; headers: Record<string, string>; body: string; useProxy?: boolean },
          ) => {
            const firstProxy = Boolean(opts.useProxy && state.status.connected);
            let r = await androidAsyncInvoke<{ ok?: boolean; status?: number; text?: string; error?: string }>(
              'httpRequestAsync',
              {
                url,
                method: opts.method,
                headers: opts.headers,
                body: opts.body,
                connectTimeoutMs: 12000,
                useLocalProxy: firstProxy,
                proxyPort: state.settings.mixedPort || 7890,
              },
              22000,
            );
            if (!r.ok && state.status.connected) {
              r = await androidAsyncInvoke<{ ok?: boolean; status?: number; text?: string; error?: string }>(
                'httpRequestAsync',
                {
                  url,
                  method: opts.method,
                  headers: opts.headers,
                  body: opts.body,
                  connectTimeoutMs: 12000,
                  useLocalProxy: !firstProxy,
                  proxyPort: state.settings.mixedPort || 7890,
                },
                22000,
              );
            }
            return { ok: Boolean(r.ok), status: r.status || 0, text: r.text || '' };
          }
        : undefined;
      return askAiAssistant({
        prompt,
        config: state.settings.ai,
        nodes: state.nodes,
        status: state.status,
        settings: state.settings,
        cores: state.cores,
        recentLogs: recent,
        httpClient,
      });
    },
    runDiagnostics: async () =>
      runSmartDiagnostics({
        status: state.status,
        settings: state.settings,
        nodes: state.nodes,
        cores: state.cores,
        recentLogs: await bridge.getRecentLogs(),
      }),
    testAiConnection: async (cfg) => {
      const targetCfg = cfg || state.settings.ai;
      const httpClient = hasMobileNativeBridge()
        ? async (
            url: string,
            opts: { method: string; headers: Record<string, string>; body: string; useProxy?: boolean },
          ) => {
            const firstProxy = Boolean(opts.useProxy && state.status.connected);
            let r = await androidAsyncInvoke<{ ok?: boolean; status?: number; text?: string; error?: string }>(
              'httpRequestAsync',
              {
                url,
                method: opts.method,
                headers: opts.headers,
                body: opts.body,
                connectTimeoutMs: 10000,
                useLocalProxy: firstProxy,
                proxyPort: state.settings.mixedPort || 7890,
              },
              15000,
            );
            if (!r.ok && state.status.connected) {
              r = await androidAsyncInvoke<{ ok?: boolean; status?: number; text?: string; error?: string }>(
                'httpRequestAsync',
                {
                  url,
                  method: opts.method,
                  headers: opts.headers,
                  body: opts.body,
                  connectTimeoutMs: 10000,
                  useLocalProxy: !firstProxy,
                  proxyPort: state.settings.mixedPort || 7890,
                },
                15000,
              );
            }
            return { ok: Boolean(r.ok), status: r.status || 0, text: r.text || '' };
          }
        : undefined;
      return testAiProviderConnection(targetCfg, httpClient);
    },
    syncPush: async () => {
      const payload: SyncPayload = {
        schemaVersion: 1,
        updatedAt: Date.now(),
        deviceId: state.settings.sync.deviceId,
        devicePlatform: platform,
        subscriptions: state.subscriptions,
        nodes: state.nodes,
        proxyGroups: state.proxyGroups,
        chains: state.chains,
        rules: state.rules,
        rewrites: state.rewrites,
        overrideScripts: state.overrideScripts,
        scenarios: state.scenarios,
        subStorePipeline: state.subStorePipeline,
      };
      const mobileSyncClient = createMobileSyncHttpClient();
      const res = await pushEncryptedVault(state.settings.sync, payload, mobileSyncClient);
      if (res.vaultId && res.vaultId !== state.settings.sync.vaultId) {
        state.settings.sync.vaultId = res.vaultId;
      }
      state.settings.sync.lastSyncedAt = res.updatedAt;
      persist();
      return res;
    },
    syncPull: async () => {
      const mobileSyncClient = createMobileSyncHttpClient();
      const remote = await pullEncryptedVault(state.settings.sync, mobileSyncClient);
      const merged = mergeSyncPayloads(
        {
          schemaVersion: 1,
          updatedAt: state.settings.sync.lastSyncedAt || 0,
          deviceId: state.settings.sync.deviceId,
          devicePlatform: platform,
          subscriptions: state.subscriptions,
          nodes: state.nodes,
          proxyGroups: state.proxyGroups,
          chains: state.chains,
          rules: state.rules,
          rewrites: state.rewrites,
          overrideScripts: state.overrideScripts,
          scenarios: state.scenarios,
          subStorePipeline: state.subStorePipeline,
        },
        remote,
      );
      state.subscriptions = merged.subscriptions;
      state.nodes = merged.nodes;
      state.proxyGroups = merged.proxyGroups;
      state.chains = merged.chains;
      state.rules = merged.rules;
      state.rewrites = merged.rewrites;
      state.overrideScripts = merged.overrideScripts || state.overrideScripts;
      state.scenarios = merged.scenarios;
      state.subStorePipeline = merged.subStorePipeline;
      state.settings.sync.lastSyncedAt = Date.now();
      persist();
      return { ok: true, message: '已解密拉取并合并同步配置', mergedNodes: merged.nodes.length };
    },
    checkAppUpdate: async (): Promise<AppUpdateInfo> => {
      const cfg = state.settings.updater || { enabled: true, githubRepo: 'zhangzhimiao1994/omnivpn-open' };
      let currentVersion = APP_VERSION;
      let nativeVersion = APP_VERSION;
      let arch: 'arm64' | 'x64' = 'arm64';
      if (window.omniAndroidBridge) {
        try {
          const v = JSON.parse(window.omniAndroidBridge.invoke('getAppVersion', '{}')) as {
            version?: string;
            nativeVersion?: string;
            abi?: string;
          };
          if (v.version) currentVersion = v.version;
          if (v.nativeVersion) nativeVersion = v.nativeVersion;
          else nativeVersion = currentVersion;
          if (v.abi) arch = v.abi.includes('arm64') ? 'arm64' : 'x64';
        } catch { /* ignore */ }
      } else if (isIos) {
        try {
          const v = await androidAsyncInvoke<{ version?: string }>('getAppVersionAsync', {}, 2000);
          if (v.version) {
            currentVersion = v.version;
            nativeVersion = v.version;
          }
        } catch { /* ignore */ }
      }

      const apiUrl = `https://api.github.com/repos/${cfg.githubRepo.trim()}/releases/latest`;
      try {
        let body = '';
        let status = 0;
        if (hasMobileNativeBridge()) {
          let res = await androidAsyncInvoke<{ ok: boolean; status?: number; body?: string; error?: string }>(
            'httpFetchAsync',
            {
              url: apiUrl,
              userAgent: 'OmniVPN-Updater/1.0.6',
              authToken: cfg.githubToken || '',
              connectTimeoutMs: 6000,
              useLocalProxy: state.status.connected,
              proxyPort: state.settings.mixedPort || 7890,
            },
            10000,
          );
          if (!res.ok || !res.body) {
            res = await androidAsyncInvoke<{ ok: boolean; status?: number; body?: string; error?: string }>(
              'httpFetchAsync',
              {
                url: apiUrl,
                userAgent: 'OmniVPN-Updater/1.0.6',
                authToken: cfg.githubToken || '',
                connectTimeoutMs: 6000,
                useLocalProxy: false,
              },
              10000,
            );
          }
          status = res.status || 0;
          if (!res.ok || !res.body) {
            const hint = status === 404 ? '（私有仓库需填写 GitHub Token；公开库留空即可）' : '';
            return { currentVersion, latestVersion: currentVersion, hasUpdate: false, releaseNotes: '', error: `检查失败: ${res.error || `HTTP ${status}`}${hint}` };
          }
          body = res.body;
        } else {
          const headers: Record<string, string> = { Accept: 'application/vnd.github+json' };
          if (cfg.githubToken?.trim()) headers.Authorization = `Bearer ${cfg.githubToken.trim()}`;
          const res = await fetch(apiUrl, { headers });
          status = res.status;
          if (!res.ok) {
            const hint = status === 404 ? '（私有仓库需填写 GitHub Token；公开库留空即可）' : '';
            return { currentVersion, latestVersion: currentVersion, hasUpdate: false, releaseNotes: '', error: `检查失败: HTTP ${status}${hint}` };
          }
          body = await res.text();
        }

        const releaseJson = JSON.parse(body);
        return parseGitHubReleaseToUpdateInfo({
          releaseJson,
          currentVersion,
          nativeVersion,
          platform,
          arch,
          mirrorPrefix: cfg.mirrorPrefix,
        });
      } catch (e) {
        return {
          currentVersion,
          latestVersion: currentVersion,
          hasUpdate: false,
          releaseNotes: '',
          error: `检查更新失败: ${e instanceof Error ? e.message : String(e)}`,
        };
      }
    },
    downloadAndInstallUpdate: async (info) => {
      if (window.omniAndroidBridge && info.updateMode === 'ota-ui' && info.otaBundleUrl) {
        const res = JSON.parse(
          window.omniAndroidBridge.invoke(
            'downloadAndApplyOtaUi',
            JSON.stringify({
              url: info.otaBundleUrl,
              version: info.latestVersion,
              sha256: info.otaSha256 || '',
              authToken: state.settings.updater?.githubToken || '',
              expectedSize: info.otaBundleSize || 0,
              mirrorPrefix: state.settings.updater?.mirrorPrefix || '',
            }),
          ),
        ) as { ok: boolean; message?: string; error?: string };
        return { ok: res.ok, message: res.message || res.error || '已开始极速热更新（免重装）' };
      }
      if (!info.downloadUrl || !info.assetName) {
        return { ok: false, message: '未找到适配当前系统的安装包' };
      }
      if (window.omniAndroidBridge) {
        const res = JSON.parse(
          window.omniAndroidBridge.invoke(
            'downloadAndInstallApk',
            JSON.stringify({
              url: info.downloadUrl,
              fileName: info.assetName,
              authToken: state.settings.updater?.githubToken || '',
              expectedSize: info.assetSize || 0,
              mirrorPrefix: state.settings.updater?.mirrorPrefix || '',
            }),
          ),
        ) as { ok: boolean; message?: string; error?: string };
        return { ok: res.ok, message: res.message || res.error || '已触发应用内下载安装' };
      }
      if (isIos) {
        notifyNative('openExternalUrl', { url: info.downloadUrl });
        return { ok: true, message: '已在 Safari 中打开新版 .ipa 下载页，请通过 Xcode、TestFlight 或签名工具安装' };
      }
      return { ok: false, message: '请在桌面端或 Android 客户端中使用应用内自动安装' };
    },
    cancelUpdateDownload: async () => {
      if (window.omniAndroidBridge) {
        window.omniAndroidBridge.invoke('cancelUpdateDownload', '{}');
      }
    },
    onUpdateProgress: (cb: (p: UpdateDownloadProgress) => void) => {
      const handler = (evt: Event) => {
        const detail = (evt as CustomEvent<UpdateDownloadProgress>).detail;
        if (detail) cb(detail);
      };
      window.addEventListener('omni-update-progress', handler);
      return () => window.removeEventListener('omni-update-progress', handler);
    },
    getMitmStatus: async () => ({ enabled: false, running: false, port: 17899, caGenerated: false, totalIntercepted: 0, totalRewritten: 0, recentHits: [] }),
    toggleMitm: async () => ({ enabled: false, running: false, port: 17899, caGenerated: false, totalIntercepted: 0, totalRewritten: 0, recentHits: [] }),
    generateMitmCa: async () => ({ enabled: false, running: false, port: 17899, caGenerated: false, totalIntercepted: 0, totalRewritten: 0, recentHits: [] }),
    exportMitmCaPem: async () => '',
    getTailscaleStatus: async () => ({
      installed: false,
      running: false,
      backendState: 'NotInstalled',
      peers: [],
      error: '本机尚未安装 Tailscale，可点击一键下载安装，或直接使用下方免客户端 sing-box 原生 Tailscale 端点',
    }),
    tailscaleToggle: async () => ({ installed: false, running: false, backendState: 'NotInstalled', peers: [] }),
    tailscaleSetExitNode: async () => ({ installed: false, running: false, backendState: 'NotInstalled', peers: [] }),
    tailscaleSetAcceptRoutes: async () => ({ installed: false, running: false, backendState: 'NotInstalled', peers: [] }),
    installTailscale: async () => {
      if (typeof window !== 'undefined' && window.omniAndroidBridge) {
        try {
          const resp = await androidAsyncInvoke<{ ok?: boolean; body?: string; error?: string }>(
            'httpFetchAsync',
            {
              url: 'https://pkgs.tailscale.com/stable/?mode=json',
              connectTimeoutMs: 12000,
              useLocalProxy: state.status.connected,
              proxyPort: state.settings.mixedPort || 7890,
            },
            15000,
          );
          if (!resp.ok || !resp.body) {
            throw new Error(resp.error || '无法连接 pkgs.tailscale.com');
          }
          const meta = JSON.parse(resp.body) as { APKs?: { universal?: string }; APKsVersion?: string; Version?: string };
          const apkName = meta.APKs?.universal || '';
          if (!apkName) throw new Error('未在官方清单中找到 Android APK');
          const downloadUrl = `https://pkgs.tailscale.com/stable/${apkName}`;
          const dl = JSON.parse(
            window.omniAndroidBridge.invoke(
              'downloadAndInstallApk',
              JSON.stringify({ url: downloadUrl, fileName: apkName }),
            ),
          ) as { ok?: boolean; message?: string; error?: string };
          if (!dl.ok) throw new Error(dl.error || dl.message || '启动下载失败');
          return {
            ok: true,
            version: meta.APKsVersion || meta.Version,
            downloadUrl,
            message: `已开始在应用内下载 Tailscale Android 官方包 (${apkName})，完成后将自动拉起安装`,
          };
        } catch (e) {
          return {
            ok: false,
            message: `获取 Tailscale APK 失败：${e instanceof Error ? e.message : String(e)}`,
          };
        }
      }
      if (isIos) {
        const storeUrl = 'https://apps.apple.com/app/tailscale/id1470499037';
        window.webkit?.messageHandlers?.omniIosBridge?.postMessage({
          method: 'openExternalUrl',
          payload: { url: storeUrl },
        });
        return {
          ok: true,
          downloadUrl: storeUrl,
          message: '已打开 App Store 的 Tailscale 页面（iPhone 也可直接使用下方免客户端 sing-box 原生 Tailscale 端点）',
        };
      }
      if (typeof window !== 'undefined') {
        window.open('https://tailscale.com/download', '_blank', 'noopener');
      }
      return {
        ok: true,
        downloadUrl: 'https://tailscale.com/download',
        message: '已打开 Tailscale 官方下载页',
      };
    },
  };

  cachedLocalInitialState = structuredClone(state);
  return bridge;
}

let cachedBridge: PlatformBridge | null = null;
let cachedLocalInitialState: AppStateSnapshot | null = null;

/** 移动端/本地模式下同步返回首帧状态，消除“正在初始化”等待页 */
export function getInitialStateSync(): AppStateSnapshot | null {
  getBridge();
  return cachedLocalInitialState ? structuredClone(cachedLocalInitialState) : null;
}

export function getBridge(): PlatformBridge {
  if (cachedBridge) return cachedBridge;
  if (typeof window !== 'undefined' && window.omniBridge) {
    cachedBridge = window.omniBridge;
    return cachedBridge;
  }
  if (
    typeof window !== 'undefined' &&
    (window.location.protocol === 'http:' || window.location.protocol === 'https:') &&
    window.location.port !== '5173' &&
    !window.omniAndroidBridge &&
    !window.omniHarmonyBridge &&
    !window.webkit?.messageHandlers?.omniIosBridge
  ) {
    cachedBridge = createHttpDaemonBridge('');
    return cachedBridge;
  }
  cachedBridge = createLocalCoreBridge();
  return cachedBridge;
}
