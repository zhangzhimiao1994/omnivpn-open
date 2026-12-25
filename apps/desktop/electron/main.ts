/**
 * OmniVPN 桌面端 Electron 主进程
 * 整合多内核管理、本机自托管 VPN 服务端、系统代理、托盘、真测速、无感故障切换、SSH 部署与六端云同步
 */
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import { BrowserWindow, Menu, app, dialog, ipcMain, net, shell } from 'electron';
import {
  APP_VERSION,
  FailoverManager,
  askAiAssistant,
  autoImportContent,
  compileRuntimeBundle,
  exportNodesToFormat,
  extractSubscriptionUrl,
  generateId,
  mergeSyncPayloads,
  parseSubscriptionUserInfo,
  pullEncryptedVault,
  pushEncryptedVault,
  rankNodes,
  runSmartDiagnostics,
  runSubStorePipeline,
  testAiProviderConnection,
} from '@omnivpn/core';
import type {
  AppSettings,
  AppStateSnapshot,
  CoreType,
  OverrideScript,
  ProxyMode,
  RuntimeStatus,
  SyncPayload,
  UnifiedNode,
} from '@omnivpn/core';
import { CoreProcessManager } from './core-manager.js';
import { MitmProxyEngine } from './mitm.js';
import {
  checkRealConnectivity,
  probeAllNodes,
  probeDownloadSpeedMbps,
  probeTcpLatency,
} from './probe.js';
import { DesktopStore, detectDesktopPlatform } from './store.js';
import { setSystemProxy } from './sysproxy.js';
import {
  getTailscaleStatus,
  installTailscale,
  registerTailscaleBinDir,
  tailscaleSetAcceptRoutes,
  tailscaleSetExitNode,
  tailscaleToggle,
} from './tailscale.js';
import { OmniTray } from './tray.js';
import {
  cancelDesktopUpdateDownload,
  checkDesktopUpdate,
  clearDesktopOta,
  downloadAndInstallDesktopUpdate,
  getDesktopOtaState,
} from './updater.js';

const execFileAsync = promisify(execFile);
const isSmokeTest = process.env.OMNIVPN_SMOKE_TEST === '1';
const stripAnsi = (s: string) => s.replace(/\x1b\[[0-9;]*[a-zA-Z]/g, '');

const appRoot = app.getAppPath();
const dataDir = process.env.OMNIVPN_DATA_DIR
  ? path.resolve(process.env.OMNIVPN_DATA_DIR)
  : app.isPackaged
    ? app.getPath('userData')
    : path.resolve(appRoot, '../../data');
const bundledCoresDir = app.isPackaged
  ? path.join(process.resourcesPath, 'cores')
  : path.resolve(appRoot, 'resources', 'cores');

const store = new DesktopStore(dataDir);
const coreManager = new CoreProcessManager(dataDir, bundledCoresDir);
const mitmEngine = new MitmProxyEngine(dataDir);
const failoverManager = new FailoverManager(store.get().settings.failover);

let mainWindow: BrowserWindow | null = null;
let tray: OmniTray | null = null;
let isQuitting = false;
let connectedAt = 0;
let loadedMainNodeIds = new Set<string>();
let lastTrafficUpTotal = 0;
let lastTrafficDownTotal = 0;
let lastTrafficSampleAt = 0;
let lastFailoverCheckAt = 0;

function applyAutoStart(settings: AppSettings): void {
  if (process.platform === 'win32' || process.platform === 'darwin') {
    try {
      app.setLoginItemSettings({
        openAtLogin: Boolean(settings.autoStart),
        openAsHidden: Boolean(settings.silentStart),
      });
    } catch { /* 开发模式忽略 */ }
  }
}

const runtimeStatus: RuntimeStatus = {
  connected: false,
  connecting: false,
  proxyMode: store.get().settings.proxyMode,
  systemProxy: false,
  tunMode: store.get().settings.tunMode,
  uptimeSec: 0,
  platform: detectDesktopPlatform(),
  traffic: { upBytesPerSec: 0, downBytesPerSec: 0, totalUpBytes: 0, totalDownBytes: 0, activeConnections: 0, timestamp: Date.now() },
};

function getSnapshot(): AppStateSnapshot {
  const d = store.get();
  return {
    status: {
      ...runtimeStatus,
      activeNodeId: d.activeNodeId,
      activeChainId: d.activeChainId,
      uptimeSec: runtimeStatus.connected && connectedAt ? Math.floor((Date.now() - connectedAt) / 1000) : 0,
    },
    settings: d.settings,
    subscriptions: d.subscriptions,
    nodes: d.nodes,
    proxyGroups: d.proxyGroups,
    chains: d.chains,
    rules: d.rules,
    rewrites: d.rewrites,
    scenarios: d.scenarios,
    subStorePipeline: d.subStorePipeline,
    overrideScripts: d.overrideScripts || [],
    cores: coreManager.listCores(),
    failoverEvents: failoverManager.getEvents(),
  };
}

function broadcastStatus(): void {
  tray?.refresh({
    connected: runtimeStatus.connected,
    proxyMode: runtimeStatus.proxyMode,
    systemProxy: runtimeStatus.systemProxy,
  });
  mainWindow?.webContents.send('omni:status', getSnapshot().status);
}

let cachedWinAdmin: boolean | null = null;

/** 检测当前进程在 Windows 下是否具备管理员权限（结果按进程生命周期缓存） */
async function isWindowsAdmin(): Promise<boolean> {
  if (process.platform !== 'win32') return true;
  if (cachedWinAdmin !== null) return cachedWinAdmin;
  try {
    await execFileAsync('net', ['session'], { timeout: 3000 });
    cachedWinAdmin = true;
  } catch {
    cachedWinAdmin = false;
  }
  return cachedWinAdmin;
}

/** Windows 下以管理员身份重启当前应用并自动开启 TUN 连接 */
async function relaunchAsWindowsAdmin(): Promise<boolean> {
  if (process.platform !== 'win32') return false;
  const escPs = (v: string) => `'${v.replace(/'/g, "''")}'`;
  const launchArgs = app.isPackaged
    ? ['--auto-connect-tun']
    : [...process.argv.slice(1).filter((a) => a !== '--auto-connect-tun'), '--auto-connect-tun'];
  const argListExpr = launchArgs.map(escPs).join(', ');
  const psCmd = `Start-Process -FilePath ${escPs(process.execPath)} -ArgumentList @(${argListExpr}) -Verb RunAs`;

  app.releaseSingleInstanceLock();
  try {
    await execFileAsync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', psCmd], { timeout: 60000 });
    coreManager.appendLog('[提示] 已触发管理员 UAC 提权，当前进程即将退出并由管理员实例接管 TUN 连接');
    isQuitting = true;
    await coreManager.stopClient().catch(() => {});
    if (runtimeStatus.systemProxy) {
      await setSystemProxy(false, store.get().settings.mixedPort).catch(() => {});
      runtimeStatus.systemProxy = false;
    }
    app.exit(0);
    return true;
  } catch {
    // 用户取消 UAC 或提权失败，重新获取单实例锁
    app.requestSingleInstanceLock();
    return false;
  }
}

/** Windows TUN 模式启动前置权限核查：无管理员权限时友好弹窗引导提权或一键回退系统代理 */
async function ensureWindowsTunPermission(): Promise<'proceed' | 'fallback_sysproxy' | 'relaunching' | 'cancelled'> {
  if (process.platform !== 'win32' || !store.get().settings.tunMode) return 'proceed';
  if (await isWindowsAdmin()) return 'proceed';
  if (!mainWindow || mainWindow.isDestroyed()) return 'fallback_sysproxy';

  const res = await dialog.showMessageBox(mainWindow, {
    type: 'question',
    title: '需要管理员权限以开启 TUN 虚拟网卡',
    message: 'Windows 开启 TUN 虚拟网卡模式需要管理员权限',
    detail:
      '选择「以管理员身份重启并开启 TUN」将弹出系统 UAC 授权提示，授权后自动重启并立即开启 TUN 连接；\n如果只想代理浏览器与常用软件，选择「改用系统代理连接」无需管理员权限即可直接上网。',
    buttons: ['以管理员身份重启并开启 TUN', '改用系统代理连接（无需管理员）', '取消'],
    defaultId: 0,
    cancelId: 2,
    noLink: true,
  });

  if (res.response === 0) {
    const ok = await relaunchAsWindowsAdmin();
    return ok ? 'relaunching' : 'fallback_sysproxy';
  }
  if (res.response === 1) {
    return 'fallback_sysproxy';
  }
  return 'cancelled';
}

async function doConnect(params?: { nodeId?: string; chainId?: string }): Promise<RuntimeStatus> {
  if (params?.nodeId) store.save({ activeNodeId: params.nodeId, activeChainId: undefined });
  if (params?.chainId !== undefined) store.save({ activeChainId: params.chainId || undefined });

  const preCheck = await ensureWindowsTunPermission();
  if (preCheck === 'relaunching') {
    return getSnapshot().status;
  }
  if (preCheck === 'cancelled') {
    const cur = store.get();
    store.save({ settings: { ...cur.settings, tunMode: false } });
    runtimeStatus.tunMode = false;
    runtimeStatus.connecting = false;
    runtimeStatus.lastError = undefined;
    broadcastStatus();
    return getSnapshot().status;
  }
  if (preCheck === 'fallback_sysproxy') {
    const cur = store.get();
    coreManager.appendLog('[提示] Windows TUN 模式未获管理员权限，已自动切换为「系统代理」模式连接');
    store.save({ settings: { ...cur.settings, tunMode: false, systemProxy: true } });
    runtimeStatus.tunMode = false;
  }

  const latest = store.get();
  const activeNode = latest.nodes.find((n) => n.id === (latest.activeNodeId || latest.nodes[0]?.id));
  coreManager.appendLog(
    `准备连接：节点=${activeNode ? `${activeNode.name} (${activeNode.protocol} ${activeNode.server}:${activeNode.port})` : '无'}，模式=${latest.settings.proxyMode}，系统代理=${latest.settings.systemProxy}，TUN=${latest.settings.tunMode}`,
  );
  const bundle = compileRuntimeBundle({
    nodes: latest.nodes,
    activeNodeId: latest.activeNodeId || latest.nodes[0]?.id,
    proxyGroups: latest.proxyGroups,
    chains: latest.chains,
    activeChainId: latest.activeChainId,
    rules: latest.rules,
    scenarios: latest.scenarios,
    settings: latest.settings,
    overrideScripts: latest.overrideScripts || [],
  });

  runtimeStatus.connecting = true;
  runtimeStatus.lastError = undefined;
  const started = await coreManager.startClient(bundle);
  if (
    !started.ok &&
    latest.settings.tunMode &&
    process.platform === 'darwin' &&
    /管理员授权|operation not permitted|configure tun|bad tun name/i.test(started.error || '')
  ) {
    coreManager.appendLog('[提示] macOS TUN 模式未获管理员授权或初始化失败，已自动回退到「系统代理」模式重新连接');
    store.save({ settings: { ...latest.settings, tunMode: false, systemProxy: true } });
    runtimeStatus.tunMode = false;
    runtimeStatus.connecting = false;
    return doConnect(params);
  }
  runtimeStatus.connecting = false;
  runtimeStatus.activeCore = bundle.primaryCore;
  runtimeStatus.connected = started.ok;
  runtimeStatus.lastError = started.error ? stripAnsi(started.error) : undefined;

  if (started.ok) {
    loadedMainNodeIds = new Set(latest.nodes.map((n) => n.id));
    connectedAt = Date.now();
    if (latest.settings.systemProxy) {
      try {
        await setSystemProxy(true, latest.settings.mixedPort);
        runtimeStatus.systemProxy = true;
        coreManager.appendLog(`已接管系统代理 -> 127.0.0.1:${latest.settings.mixedPort}`);
      } catch (err) {
        coreManager.appendLog(`WARN: 设置系统代理失败：${err instanceof Error ? err.message : String(err)}`);
      }
    } else if (!latest.settings.tunMode) {
      coreManager.appendLog('[提示] 内核已运行，但「系统代理」与「TUN」均未开启，浏览器流量不会走代理；请在总览页打开系统代理开关。');
    }
  } else if (runtimeStatus.systemProxy) {
    // 启动失败时必须同步清理可能残留的系统代理，防止用户正常网页打不开
    try {
      await setSystemProxy(false, latest.settings.mixedPort);
    } catch { /* ignore */ }
    runtimeStatus.systemProxy = false;
  }
  broadcastStatus();
  return getSnapshot().status;
}

async function doDisconnect(): Promise<RuntimeStatus> {
  await coreManager.stopClient();
  if (runtimeStatus.systemProxy) {
    try {
      await setSystemProxy(false, store.get().settings.mixedPort);
    } catch { /* ignore */ }
    runtimeStatus.systemProxy = false;
  }
  runtimeStatus.connected = false;
  loadedMainNodeIds.clear();
  connectedAt = 0;
  lastTrafficUpTotal = 0;
  lastTrafficDownTotal = 0;
  lastTrafficSampleAt = 0;
  runtimeStatus.traffic = {
    upBytesPerSec: 0,
    downBytesPerSec: 0,
    totalUpBytes: 0,
    totalDownBytes: 0,
    activeConnections: 0,
    timestamp: Date.now(),
  };
  broadcastStatus();
  return getSnapshot().status;
}

function registerIpc(): void {
  ipcMain.handle('omni:getState', () => getSnapshot());
  ipcMain.handle('omni:connect', (_e, p) => doConnect(p));
  ipcMain.handle('omni:disconnect', () => doDisconnect());
  ipcMain.handle('omni:selectNode', async (_e, nodeId: string) => {
    store.save({ activeNodeId: nodeId, activeChainId: undefined });
    if (runtimeStatus.connected) return doConnect({ nodeId });
    broadcastStatus();
    return getSnapshot().status;
  });
  ipcMain.handle('omni:selectChain', async (_e, chainId: string | null) => {
    store.save({ activeChainId: chainId || undefined });
    if (runtimeStatus.connected) return doConnect({ chainId: chainId || undefined });
    broadcastStatus();
    return getSnapshot().status;
  });
  ipcMain.handle('omni:setProxyMode', async (_e, mode: ProxyMode) => {
    const d = store.get();
    store.save({ settings: { ...d.settings, proxyMode: mode } });
    runtimeStatus.proxyMode = mode;
    if (runtimeStatus.connected) await doConnect();
    else broadcastStatus();
    return getSnapshot().status;
  });
  ipcMain.handle('omni:toggleSystemProxy', async (_e, enabled: boolean) => {
    const d = store.get();
    store.save({ settings: { ...d.settings, systemProxy: enabled } });
    if (runtimeStatus.connected || !enabled) {
      try {
        await setSystemProxy(enabled, d.settings.mixedPort);
        runtimeStatus.systemProxy = enabled && runtimeStatus.connected;
      } catch (err) {
        coreManager.appendLog(`WARN: 切换系统代理失败：${err instanceof Error ? err.message : String(err)}`);
      }
    } else {
      runtimeStatus.systemProxy = false;
    }
    broadcastStatus();
    return getSnapshot().status;
  });
  ipcMain.handle('omni:toggleTunMode', async (_e, enabled: boolean) => {
    const d = store.get();
    store.save({ settings: { ...d.settings, tunMode: enabled } });
    runtimeStatus.tunMode = enabled;
    if (runtimeStatus.connected) await doConnect();
    else broadcastStatus();
    return getSnapshot().status;
  });

  const fetchAndImportSubscription = async (rawUrl: string, name?: string) => {
    const extracted = extractSubscriptionUrl(rawUrl);
    const url = extracted?.url || rawUrl.trim();
    const resolvedName = name || extracted?.name || (() => {
      try { return new URL(url).hostname; } catch { return '远程订阅'; }
    })();

    const uaList = ['clash-verge/v2.2.3', 'v2rayN/7.0', 'sing-box/1.11.0'];
    let txt = '';
    let userInfoHeader = '';
    let lastErr = '';
    for (const ua of uaList) {
      try {
        const resp = await fetch(url, {
          headers: { 'User-Agent': ua, Accept: '*/*' },
          signal: AbortSignal.timeout(15000),
        });
        if (resp.ok) {
          const body = await resp.text();
          if (body.trim() && !/^\s*<!doctype html|^\s*<html/i.test(body)) {
            txt = body;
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
    if (!txt) throw new Error(`拉取订阅失败（${lastErr || '内容为空或返回网页'}）`);

    const d = store.get();
    const res = autoImportContent(txt);

    // 递归拉取 Clash proxy-providers 二级订阅节点（单层深度，单项失败不影响主订阅）
    let mergedNodes = [...res.nodes];
    if (res.proxyProviderUrls && res.proxyProviderUrls.length > 0) {
      const providerResults = await Promise.allSettled(
        res.proxyProviderUrls.map(async (p) => {
          const r = await fetch(p.url, {
            headers: { 'User-Agent': 'clash-verge/v2.2.3', Accept: '*/*' },
            signal: AbortSignal.timeout(12000),
          });
          if (!r.ok) return [];
          const body = await r.text();
          return autoImportContent(body).nodes;
        }),
      );
      for (const item of providerResults) {
        if (item.status === 'fulfilled' && item.value.length > 0) {
          mergedNodes = [...mergedNodes, ...item.value];
        }
      }
    }

    const userInfo = parseSubscriptionUserInfo(userInfoHeader);
    const existingSub = d.subscriptions.find((s) => s.url === url);
    const subId = existingSub?.id || generateId('sub');
    const cleaned = runSubStorePipeline(
      mergedNodes.map((n) => ({ ...n, sourceSubId: subId, groupName: resolvedName })),
      d.subStorePipeline,
    );
    if (cleaned.nodes.length === 0) {
      throw new Error(`订阅拉取成功，但未识别出有效节点（格式：${res.detectedFormat}）`);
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
    const nextSubs = existingSub
      ? d.subscriptions.map((s) => (s.id === subId ? subRecord : s))
      : [...d.subscriptions, subRecord];
    store.save({
      subscriptions: nextSubs,
      nodes: runSubStorePipeline([...d.nodes.filter((n) => n.sourceSubId !== subId), ...cleaned.nodes], d.subStorePipeline).nodes,
      rules: [...d.rules, ...res.rules],
      rewrites: [...d.rewrites, ...res.rewrites],
    });
    return { ...res, nodes: cleaned.nodes };
  };

  ipcMain.handle('omni:importContent', async (_e, rawText: string, subName?: string, subUrl?: string) => {
    if (!subUrl) {
      const extracted = extractSubscriptionUrl(rawText);
      if (extracted) {
        return fetchAndImportSubscription(extracted.url, subName || extracted.name);
      }
    }
    const d = store.get();
    const res = autoImportContent(rawText);
    const subId = generateId('sub');
    const groupName = subName || 'Default';
    const cleaned = runSubStorePipeline(
      res.nodes.map((n) => ({ ...n, sourceSubId: subId, groupName: n.groupName || groupName })),
      d.subStorePipeline,
    );
    const subscriptions = cleaned.nodes.length > 0
      ? [
          ...d.subscriptions,
          {
            id: subId,
            name: subName || `导入配置 (${res.detectedFormat})`,
            url: subUrl,
            format: res.detectedFormat,
            enabled: true,
            autoUpdateHours: 24,
            lastUpdatedAt: Date.now(),
            nodeCount: cleaned.nodes.length,
          },
        ]
      : d.subscriptions;
    const nodes = runSubStorePipeline([...d.nodes, ...cleaned.nodes], d.subStorePipeline).nodes;
    store.save({
      subscriptions,
      nodes,
      rules: [...d.rules, ...res.rules],
      rewrites: [...d.rewrites, ...res.rewrites],
    });
    return { ...res, nodes: cleaned.nodes };
  });

  ipcMain.handle('omni:importSubscriptionUrl', (_e, url: string, name?: string) =>
    fetchAndImportSubscription(url, name),
  );

  ipcMain.handle('omni:refreshSubscription', (_e, subId: string) => {
    const sub = store.get().subscriptions.find((s) => s.id === subId);
    if (!sub?.url) throw new Error('该订阅无远程地址');
    return fetchAndImportSubscription(sub.url, sub.name);
  });

  ipcMain.handle('omni:upsertNode', (_e, node: UnifiedNode) => {
    const d = store.get();
    const idx = d.nodes.findIndex((n) => n.id === node.id);
    const next = [...d.nodes];
    if (idx >= 0) next[idx] = node;
    else next.unshift(node);
    store.save({ nodes: next });
    return node;
  });

  ipcMain.handle('omni:deleteNode', (_e, nodeId: string) => {
    const d = store.get();
    store.save({ nodes: d.nodes.filter((n) => n.id !== nodeId) });
  });

  ipcMain.handle('omni:deleteSubscription', (_e, subId: string) => {
    const d = store.get();
    store.save({
      subscriptions: d.subscriptions.filter((s) => s.id !== subId),
      nodes: d.nodes.filter((n) => n.sourceSubId !== subId),
    });
  });

  ipcMain.handle('omni:updateSubStorePipeline', (_e, cfg) => {
    const d = store.get();
    const cleaned = runSubStorePipeline(d.nodes, cfg).nodes;
    store.save({ subStorePipeline: cfg, nodes: cleaned });
    return cleaned;
  });

  ipcMain.handle('omni:exportNodes', (_e, fmt) => exportNodesToFormat(store.get().nodes, fmt));

  ipcMain.handle('omni:testNodeLatency', async (_e, nodeId: string) => {
    const d = store.get();
    const node = d.nodes.find((n) => n.id === nodeId);
    if (!node) return -1;
    const testUrl = d.settings.connectivityTestUrl || 'https://www.google.com/generate_204';
    let ms = -1;
    const ports = await resolveProbePorts(d, nodeId);
    if (ports.ready) {
      coreManager.touchProbeCoreIdle();
      const r = await coreManager.testProxyDelayViaClashApi(ports.apiPort, node.id, testUrl, d.settings.probeTimeoutMs);
      ms = r.latencyMs;
      coreManager.appendLog(
        ms > 0
          ? `[真测速] ${node.name} -> ${testUrl} : ${ms} ms${ports.isMain ? '' : '（临时内核）'}`
          : `[真测速] ERROR ${node.name} -> ${testUrl} 失败：${r.error || '超时'}`,
      );
    } else if (runtimeStatus.connected && runtimeStatus.tunMode) {
      // TUN 虚拟网卡活跃时直连 TCP 握手会被本机 TUN 立即应答成假 1-2ms，故直接跳过不写假延迟
      ms = -1;
      coreManager.appendLog(`[真测速] WARN ${node.name}：临时测速内核未就绪，已跳过 TUN 假 TCP 握手`);
    } else {
      ms = await probeTcpLatency(node.server, node.port, d.settings.probeTimeoutMs);
      coreManager.appendLog(
        ms > 0
          ? `[TCP握手] ${node.name} (${node.server}:${node.port}) : ${ms} ms`
          : `[TCP握手] ERROR ${node.name} (${node.server}:${node.port}) 超时`,
      );
    }
    node.metrics = { ...node.metrics, latencyMs: ms, lastTestedAt: Date.now() };
    store.save({ nodes: rankNodes(d.nodes) });
    return ms;
  });

  ipcMain.handle('omni:testAllNodes', async () => {
    const d = store.get();
    const testUrl = d.settings.connectivityTestUrl || 'https://www.google.com/generate_204';
    const firstId = d.nodes[0]?.id || '';
    const ports = firstId ? await resolveProbePorts(d, firstId) : { ready: false, mixedPort: 0, apiPort: 0, isMain: false };
    if (ports.ready) {
      coreManager.appendLog(`[批量真测速] 开始经代理直测 ${d.nodes.length} 个节点 -> ${testUrl}`);
      const concurrency = Math.max(1, Math.min(8, d.settings.probeConcurrency || 6));
      let idx = 0;
      const workers = Array.from({ length: Math.min(concurrency, d.nodes.length) }, async () => {
        while (idx < d.nodes.length) {
          const n = d.nodes[idx++];
          if (!n) break;
          const r = await coreManager.testProxyDelayViaClashApi(ports.apiPort, n.id, testUrl, d.settings.probeTimeoutMs);
          n.metrics = { ...n.metrics, latencyMs: r.latencyMs, lastTestedAt: Date.now() };
          if (r.latencyMs < 0 && r.error) {
            coreManager.appendLog(`[真测速] ${n.name} 失败：${r.error}`);
          }
        }
      });
      await Promise.all(workers);
    } else {
      coreManager.appendLog(`[批量TCP测速] 正在测 TCP 握手延迟`);
      const map = await probeAllNodes(d.nodes, d.settings.probeTimeoutMs, d.settings.probeConcurrency);
      for (const n of d.nodes) {
        const ms = map.get(n.id);
        if (ms !== undefined) n.metrics = { ...n.metrics, latencyMs: ms, lastTestedAt: Date.now() };
      }
    }
    const ranked = rankNodes(d.nodes);
    store.save({ nodes: ranked });
    return ranked;
  });

  // 串行锁：临时通过 Clash API 切换 PROXY 出口到指定节点执行实测，结束后自动恢复原节点
  let selectorProbeQueue: Promise<unknown> = Promise.resolve();
  const withClashSelectedNode = <T>(
    apiPort: number,
    targetNodeId: string,
    activeNodeId: string | undefined,
    forceSwitch: boolean,
    fn: () => Promise<T>,
  ): Promise<T> => {
    const task = selectorProbeQueue.then(async () => {
      const shouldSwitch = forceSwitch || Boolean(activeNodeId && targetNodeId !== activeNodeId);
      const putSelector = async (name: string) => {
        try {
          await fetch(`http://127.0.0.1:${apiPort}/proxies/PROXY`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ name }),
            signal: AbortSignal.timeout(2500),
          });
        } catch { /* ignore */ }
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
    selectorProbeQueue = task.catch(() => {});
    return task;
  };

  const resolveProbePorts = async (
    d: ReturnType<typeof store.get>,
    targetNodeId: string,
  ): Promise<{ ready: boolean; mixedPort: number; apiPort: number; isMain: boolean }> => {
    if (runtimeStatus.connected && coreManager.isClientRunning() && loadedMainNodeIds.has(targetNodeId)) {
      return { ready: true, mixedPort: d.settings.mixedPort, apiPort: d.settings.apiPort, isMain: true };
    }
    const key = d.nodes.map((n) => `${n.id}:${n.server}:${n.port}`).join('|');
    const bundle = compileRuntimeBundle({
      nodes: d.nodes,
      activeNodeId: targetNodeId,
      proxyGroups: d.proxyGroups,
      chains: d.chains,
      rules: d.rules,
      scenarios: d.scenarios,
      settings: { ...d.settings, tunMode: false, fakeIp: false, mixedPort: 17899, apiPort: 19099 },
      overrideScripts: [],
    });
    const r = await coreManager.ensureProbeCore(bundle, key, 17899, 19099);
    return { ready: r.ok, mixedPort: r.mixedPort, apiPort: r.apiPort, isMain: false };
  };

  ipcMain.handle('omni:testNodeSpeed', async (_e, nodeId: string) => {
    const d = store.get();
    const node = d.nodes.find((n) => n.id === nodeId);
    if (!node) return -1;
    const ports = await resolveProbePorts(d, nodeId);
    const mbps = ports.ready
      ? await withClashSelectedNode(ports.apiPort, nodeId, ports.isMain ? d.activeNodeId : undefined, !ports.isMain, () =>
          probeDownloadSpeedMbps(ports.mixedPort),
        )
      : await probeDownloadSpeedMbps(undefined);
    node.metrics = { ...node.metrics, downloadMbps: mbps > 0 ? mbps : undefined, lastTestedAt: Date.now() };
    store.save({ nodes: rankNodes(d.nodes) });
    return mbps;
  });

  ipcMain.handle('omni:cleanDeadNodes', () => {
    const d = store.get();
    const alive = d.nodes.filter((n) => n.metrics?.latencyMs !== -1);
    const removed = d.nodes.length - alive.length;
    if (removed > 0) store.save({ nodes: alive });
    return removed;
  });

  ipcMain.handle('omni:checkConnectivity', async () => {
    const d = store.get();
    const proxyPort = runtimeStatus.connected ? d.settings.mixedPort : undefined;
    const res = await checkRealConnectivity(d.settings.connectivityTestUrl, d.settings.probeTimeoutMs, proxyPort);
    coreManager.appendLog(`[连通性检查] ${res.message}${res.exitIp ? ` · 出口IP=${res.exitIp}` : ''}`);
    return res;
  });

  ipcMain.handle('omni:saveProxyGroups', async (_e, proxyGroups) => {
    store.save({ proxyGroups });
    if (runtimeStatus.connected) await doConnect();
  });
  ipcMain.handle('omni:saveRules', async (_e, rules) => {
    store.save({ rules });
    if (runtimeStatus.connected) await doConnect();
  });
  ipcMain.handle('omni:saveScenarios', async (_e, scenarios) => {
    store.save({ scenarios });
    if (runtimeStatus.connected) await doConnect();
  });
  ipcMain.handle('omni:saveRewrites', (_e, rewrites) => { store.save({ rewrites }); });
  ipcMain.handle('omni:saveChains', (_e, chains) => { store.save({ chains }); });
  ipcMain.handle('omni:saveOverrideScripts', async (_e, overrideScripts: OverrideScript[]) => {
    store.save({ overrideScripts });
    if (runtimeStatus.connected) await doConnect();
  });
  ipcMain.handle('omni:saveSettings', async (_e, settings: AppSettings) => {
    const prev = store.get().settings;
    const needReload =
      runtimeStatus.connected &&
      (prev.bypassLocalNetworks !== settings.bypassLocalNetworks ||
        prev.adblockEnabled !== settings.adblockEnabled ||
        prev.strictAdblock !== settings.strictAdblock ||
        prev.sniffing !== settings.sniffing ||
        prev.domesticDns !== settings.domesticDns ||
        prev.remoteDns !== settings.remoteDns ||
        prev.perAppMode !== settings.perAppMode ||
        JSON.stringify(prev.perAppList) !== JSON.stringify(settings.perAppList) ||
        prev.proxyMode !== settings.proxyMode);
    failoverManager.updateConfig(settings.failover);
    applyAutoStart(settings);
    store.save({ settings });
    if (needReload) await doConnect();
    return settings;
  });
  ipcMain.handle('omni:exportFullBackup', () => JSON.stringify(store.get(), null, 2));
  ipcMain.handle('omni:importFullBackup', (_e, jsonText: string) => {
    const parsed = JSON.parse(jsonText);
    store.save(parsed);
  });

  ipcMain.handle('omni:listCores', () => coreManager.listCores(true));
  ipcMain.handle('omni:downloadCore', (_e, core: CoreType) => coreManager.downloadCore(core));
  ipcMain.handle('omni:setCoreBinaryPath', (_e, core: CoreType, binPath: string) => {
    coreManager.setCustomPath(core, binPath);
    return coreManager.listCores().find((c) => c.core === core);
  });
  ipcMain.handle('omni:previewCompiledConfig', () => {
    const d = store.get();
    return compileRuntimeBundle({
      nodes: d.nodes,
      activeNodeId: d.activeNodeId,
      proxyGroups: d.proxyGroups,
      chains: d.chains,
      activeChainId: d.activeChainId,
      rules: d.rules,
      scenarios: d.scenarios,
      settings: d.settings,
      overrideScripts: d.overrideScripts || [],
    });
  });

  ipcMain.handle('omni:getConnections', async () => {
    const res = await coreManager.fetchClashApiConnections(store.get().settings.apiPort);
    return res.connections;
  });
  ipcMain.handle('omni:closeConnection', async (_e, id: string) => {
    await fetch(`http://127.0.0.1:${store.get().settings.apiPort}/connections/${encodeURIComponent(id)}`, { method: 'DELETE' }).catch(() => {});
  });
  ipcMain.handle('omni:getRecentLogs', () => coreManager.getLogs());
  ipcMain.handle('omni:clearLogs', () => { coreManager.clearLogs(); });

  ipcMain.handle('omni:askAi', (_e, prompt: string) => {
    const snap = getSnapshot();
    return askAiAssistant({
      prompt,
      config: snap.settings.ai,
      nodes: snap.nodes,
      status: snap.status,
      settings: snap.settings,
      cores: snap.cores,
      recentLogs: coreManager.getLogs(),
    });
  });
  ipcMain.handle('omni:runDiagnostics', () => {
    const snap = getSnapshot();
    return runSmartDiagnostics({
      status: snap.status,
      settings: snap.settings,
      nodes: snap.nodes,
      cores: snap.cores,
      recentLogs: coreManager.getLogs(),
    });
  });
  ipcMain.handle('omni:testAiConnection', (_e, cfg?: AppSettings['ai']) =>
    testAiProviderConnection(cfg || store.get().settings.ai),
  );

  // 端到端加密配置云同步
  ipcMain.handle('omni:syncPush', async () => {
    const d = store.get();
    const payload: SyncPayload = {
      schemaVersion: 1,
      updatedAt: Date.now(),
      deviceId: d.settings.sync.deviceId,
      devicePlatform: detectDesktopPlatform(),
      subscriptions: d.subscriptions,
      nodes: d.nodes,
      proxyGroups: d.proxyGroups,
      chains: d.chains,
      rules: d.rules,
      rewrites: d.rewrites,
      overrideScripts: d.overrideScripts || [],
      scenarios: d.scenarios,
      subStorePipeline: d.subStorePipeline,
    };
    const res = await pushEncryptedVault(d.settings.sync, payload);
    const nextSync = {
      ...d.settings.sync,
      ...(res.vaultId ? { vaultId: res.vaultId } : {}),
      lastSyncedAt: res.updatedAt,
    };
    store.save({ settings: { ...d.settings, sync: nextSync } });
    return res;
  });
  ipcMain.handle('omni:syncPull', async () => {
    const d = store.get();
    const remote = await pullEncryptedVault(d.settings.sync);
    const merged = mergeSyncPayloads(
      {
        schemaVersion: 1,
        updatedAt: d.settings.sync.lastSyncedAt || 0,
        deviceId: d.settings.sync.deviceId,
        devicePlatform: detectDesktopPlatform(),
        subscriptions: d.subscriptions,
        nodes: d.nodes,
        proxyGroups: d.proxyGroups,
        chains: d.chains,
        rules: d.rules,
        rewrites: d.rewrites,
        overrideScripts: d.overrideScripts || [],
        scenarios: d.scenarios,
        subStorePipeline: d.subStorePipeline,
      },
      remote,
    );
    store.save({
      subscriptions: merged.subscriptions,
      nodes: merged.nodes,
      proxyGroups: merged.proxyGroups,
      chains: merged.chains,
      rules: merged.rules,
      rewrites: merged.rewrites,
      overrideScripts: merged.overrideScripts || d.overrideScripts || [],
      scenarios: merged.scenarios,
      subStorePipeline: merged.subStorePipeline,
      settings: { ...d.settings, sync: { ...d.settings.sync, lastSyncedAt: Date.now() } },
    });
    return { ok: true, message: '已解密拉取并合并同步配置', mergedNodes: merged.nodes.length };
  });

  // 应用内 GitHub 自动更新（零浏览器跳转）
  ipcMain.handle('omni:checkAppUpdate', () =>
    checkDesktopUpdate(store.get().settings.updater, detectDesktopPlatform()),
  );
  ipcMain.handle('omni:downloadAndInstallUpdate', (_e, info) =>
    downloadAndInstallDesktopUpdate({
      info,
      config: store.get().settings.updater,
      onProgress: (p) => mainWindow?.webContents.send('omni:update-progress', p),
      onOtaApplied: (otaIndexPath) => {
        if (mainWindow && !mainWindow.isDestroyed()) {
          setTimeout(() => {
            mainWindow?.loadFile(otaIndexPath).catch(() => {});
          }, 350);
        }
      },
      onInstallerLaunched: () => {
        // Windows 下拉起 NSIS 安装程序后主动退出托盘常驻，防止文件占用导致覆盖安装失败
        if (process.platform === 'win32') {
          setTimeout(() => {
            isQuitting = true;
            app.quit();
          }, 1500);
        }
      },
    }),
  );
  ipcMain.handle('omni:cancelUpdateDownload', () => {
    cancelDesktopUpdateDownload();
  });

  // HTTPS MITM 去广告与正文重写代理
  ipcMain.handle('omni:getMitmStatus', () => mitmEngine.getStatus());
  ipcMain.handle('omni:toggleMitm', (_e, enabled: boolean) =>
    enabled ? mitmEngine.start(() => store.get().rewrites) : mitmEngine.stop(),
  );
  ipcMain.handle('omni:generateMitmCa', () => mitmEngine.generateCa());
  ipcMain.handle('omni:exportMitmCaPem', () => mitmEngine.exportCaPem());

  // Tailscale 异地组网 CLI 控制与一键集成下载安装
  registerTailscaleBinDir(path.join(app.getPath('userData'), 'bin'));
  ipcMain.handle('omni:getTailscaleStatus', () => getTailscaleStatus());
  ipcMain.handle('omni:tailscaleToggle', (_e, up: boolean, authKey?: string) => tailscaleToggle(up, authKey));
  ipcMain.handle('omni:tailscaleSetExitNode', (_e, ip: string) => tailscaleSetExitNode(ip));
  ipcMain.handle('omni:tailscaleSetAcceptRoutes', (_e, accept: boolean) => tailscaleSetAcceptRoutes(accept));

  ipcMain.handle('omni:installTailscale', () =>
    installTailscale({
      downloadDir: path.join(app.getPath('userData'), 'downloads'),
      binDir: path.join(app.getPath('userData'), 'bin'),
      onProgress: (p) => {
        mainWindow?.webContents.send('omni:tailscale-install-progress', p);
      },
    }),
  );

  // 订阅定时自动刷新（每 10 分钟检查一次到期订阅）
  setInterval(async () => {
    const d = store.get();
    const now = Date.now();
    for (const sub of d.subscriptions) {
      if (!sub.enabled || !sub.url || !sub.autoUpdateHours || sub.autoUpdateHours <= 0) continue;
      const due = (sub.lastUpdatedAt || 0) + sub.autoUpdateHours * 3600_000;
      if (now >= due) {
        try {
          await fetchAndImportSubscription(sub.url, sub.name);
          coreManager.appendLog(`[订阅自动更新] 已刷新订阅「${sub.name}」`);
        } catch (err) {
          coreManager.appendLog(`[订阅自动更新] 刷新「${sub.name}」失败：${err instanceof Error ? err.message : String(err)}`);
        }
      }
    }
  }, 10 * 60_000);
}

function createWindow(): void {
  const winIco = path.join(appRoot, 'build', 'icon.ico');
  const pngIcon = path.join(appRoot, 'build', 'icon.png');
  const iconFile = process.platform === 'win32' && fs.existsSync(winIco) ? winIco : pngIcon;
  mainWindow = new BrowserWindow({
    width: 1240,
    height: 820,
    minWidth: 920,
    minHeight: 640,
    show: false,
    autoHideMenuBar: true,
    backgroundColor: '#020617',
    icon: fs.existsSync(iconFile) ? iconFile : undefined,
    title: 'OmniVPN',
    webPreferences: {
      preload: path.join(appRoot, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  if (process.platform !== 'darwin') {
    Menu.setApplicationMenu(null);
  }
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) {
      shell.openExternal(url).catch(() => {});
    }
    return { action: 'deny' };
  });
  mainWindow.webContents.on('before-input-event', (event, input) => {
    if (input.key === 'F12' || (input.control && input.shift && input.key.toLowerCase() === 'i')) {
      mainWindow?.webContents.toggleDevTools();
      event.preventDefault();
    }
  });
  mainWindow.once('ready-to-show', () => {
    if (!isSmokeTest && !store.get().settings.silentStart) {
      mainWindow?.show();
    }
  });

  const distUiIndex = path.join(appRoot, 'dist-ui', 'index.html');
  const nativeVer = app.isPackaged ? app.getVersion() : APP_VERSION;
  const otaState = !isSmokeTest ? getDesktopOtaState(app.getPath('userData'), nativeVer) : null;
  let loadedFromOta = false;

  if (otaState && fs.existsSync(otaState.indexPath)) {
    loadedFromOta = true;
    mainWindow.loadFile(otaState.indexPath);
  } else if (fs.existsSync(distUiIndex)) {
    mainWindow.loadFile(distUiIndex);
  } else {
    mainWindow.loadURL('http://127.0.0.1:5173');
  }

  // 若 OTA 热更新页面加载失败，自动清除并无缝回退到内置 dist-ui，绝不白屏
  mainWindow.webContents.on('did-fail-load', () => {
    if (loadedFromOta) {
      loadedFromOta = false;
      clearDesktopOta(app.getPath('userData'));
      if (fs.existsSync(distUiIndex)) {
        mainWindow?.loadFile(distUiIndex).catch(() => {});
      }
    }
  });

  mainWindow.on('close', (e) => {
    if (!isQuitting && store.get().settings.minimizeToTrayOnClose) {
      e.preventDefault();
      mainWindow?.hide();
    }
  });
}

const gotSingleInstanceLock = isSmokeTest ? true : app.requestSingleInstanceLock();
if (!gotSingleInstanceLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.show();
      mainWindow.focus();
    }
  });

app.whenReady().then(() => {
  if (!isSmokeTest) {
    applyAutoStart(store.get().settings);
  }
  registerIpc();
  createWindow();

  if (isSmokeTest && mainWindow) {
    const rendererErrors: string[] = [];
    mainWindow.webContents.on('console-message', (_e, level, msg) => {
      if (level >= 3) rendererErrors.push(msg);
    });
    mainWindow.webContents.once('did-finish-load', async () => {
      try {
        await new Promise((r) => setTimeout(r, 600));
        const res = await mainWindow!.webContents.executeJavaScript(`
          (async () => {
            const hasBridge = Boolean(window.omniBridge);
            const state = hasBridge ? await window.omniBridge.getState() : null;
            const cores = hasBridge ? await window.omniBridge.listCores() : [];
            const singBox = cores.find((c) => c.core === 'sing-box');
            return {
              hasOmniBridge: hasBridge,
              platform: state?.status?.platform || null,
              singBoxInstalled: Boolean(singBox?.installed),
              singBoxPath: singBox?.binaryPath || null,
              title: document.title,
              rootTextLen: (document.body?.innerText || '').trim().length,
            };
          })()
        `);
        const isAdmin = await isWindowsAdmin();
        console.log('SMOKE_OK ' + JSON.stringify({ ...res, isWindowsAdmin: isAdmin, rendererErrors }));
        app.exit(res.hasOmniBridge && res.rootTextLen > 20 && rendererErrors.length === 0 ? 0 : 2);
      } catch (err) {
        console.error('SMOKE_FAIL', err);
        app.exit(3);
      }
    });
    return;
  }

  coreManager.onLog((line) => mainWindow?.webContents.send('omni:log', line));
  coreManager.onClientExit((code, lastErr) => {
    if (runtimeStatus.connected) {
      runtimeStatus.connected = false;
      runtimeStatus.lastError = stripAnsi(lastErr || `代理内核意外退出 (code=${code ?? 'null'})`);
      if (runtimeStatus.systemProxy) {
        setSystemProxy(false, store.get().settings.mixedPort).catch(() => {});
        runtimeStatus.systemProxy = false;
      }
      broadcastStatus();
    }
  });

  if (process.argv.includes('--auto-connect-tun')) {
    setTimeout(() => {
      doConnect().catch(() => {});
    }, 500);
  }

  // 1 秒实时流量轮询 + 定时无感故障切换循环
  setInterval(async () => {
    if (!runtimeStatus.connected) return;
    const d = store.get();
    const now = Date.now();
    try {
      const { traffic } = await coreManager.fetchClashApiConnections(d.settings.apiPort);
      const upTotal = traffic.totalUpBytes ?? lastTrafficUpTotal;
      const downTotal = traffic.totalDownBytes ?? lastTrafficDownTotal;
      const elapsedSec = lastTrafficSampleAt > 0 ? Math.max(0.2, (now - lastTrafficSampleAt) / 1000) : 1;
      const upRate = lastTrafficSampleAt > 0 && upTotal >= lastTrafficUpTotal ? Math.round((upTotal - lastTrafficUpTotal) / elapsedSec) : 0;
      const downRate = lastTrafficSampleAt > 0 && downTotal >= lastTrafficDownTotal ? Math.round((downTotal - lastTrafficDownTotal) / elapsedSec) : 0;
      lastTrafficUpTotal = upTotal;
      lastTrafficDownTotal = downTotal;
      lastTrafficSampleAt = now;
      runtimeStatus.traffic = {
        upBytesPerSec: upRate,
        downBytesPerSec: downRate,
        totalUpBytes: upTotal,
        totalDownBytes: downTotal,
        activeConnections: traffic.activeConnections ?? 0,
        timestamp: now,
      };
      broadcastStatus();
    } catch { /* 忽略单次拉取超时 */ }

    // FailoverManager 定时探活与故障自动切换
    const foCfg = d.settings.failover;
    const intervalMs = Math.max(15, foCfg.checkIntervalSec || 30) * 1000;
    if (foCfg.enabled && d.activeNodeId && !d.activeChainId && now - lastFailoverCheckAt >= intervalMs) {
      lastFailoverCheckAt = now;
      const activeNode = d.nodes.find((n) => n.id === d.activeNodeId);
      if (activeNode) {
        const ms = await probeTcpLatency(activeNode.server, activeNode.port, d.settings.probeTimeoutMs);
        const decision = failoverManager.reportProbeResult({
          currentNodeId: activeNode.id,
          latencyMs: ms,
          allNodes: d.nodes,
          now,
        });
        if (decision.shouldSwitch && decision.nextNodeId) {
          coreManager.appendLog(`[故障自动切换] ${decision.reason} -> 切换至节点 ${decision.nextNodeId}`);
          await doConnect({ nodeId: decision.nextNodeId }).catch(() => {});
        }
      }
    }
  }, 1000);

  tray = new OmniTray({
    onShowWindow: () => { mainWindow?.show(); mainWindow?.focus(); },
    onToggleConnect: () => { runtimeStatus.connected ? doDisconnect() : doConnect(); },
    onSetMode: (mode) => {
      const d = store.get();
      store.save({ settings: { ...d.settings, proxyMode: mode } });
      runtimeStatus.proxyMode = mode;
      if (runtimeStatus.connected) doConnect();
      else broadcastStatus();
    },
    onToggleSystemProxy: async () => {
      const d = store.get();
      const next = !(runtimeStatus.connected ? runtimeStatus.systemProxy : d.settings.systemProxy);
      store.save({ settings: { ...d.settings, systemProxy: next } });
      if (runtimeStatus.connected || !next) {
        await setSystemProxy(next, d.settings.mixedPort).catch(() => {});
        runtimeStatus.systemProxy = next && runtimeStatus.connected;
      } else {
        runtimeStatus.systemProxy = false;
      }
      broadcastStatus();
    },
    onQuit: async () => {
      isQuitting = true;
      await mitmEngine.stop().catch(() => {});
      await doDisconnect();
      await coreManager.stopAll();
      app.quit();
    },
  }, path.join(appRoot, 'build', 'icon.png'));
});

app.on('before-quit', async () => {
  isQuitting = true;
  await mitmEngine.stop().catch(() => {});
  await doDisconnect().catch(() => {});
  await coreManager.stopAll().catch(() => {});
});
}
