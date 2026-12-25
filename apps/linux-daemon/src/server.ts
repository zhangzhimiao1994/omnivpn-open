/**
 * OmniVPN Linux / NAS / Docker / OpenWrt 守护进程与 Web 控制台
 * - 托管 @omnivpn/ui 静态前端资源
 * - 暴露完整 /api/* 控制面（与桌面端同构）
 * - 暴露 /sub/:serverId/:userId 私有订阅分发端点（供 Android / iOS / 鸿蒙直接扫码订阅自托管服务器！）
 */
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import {
  APP_VERSION,
  BUILTIN_SCENARIOS,
  DEFAULT_SUBSTORE_PIPELINE,
  SlidingWindowRateLimiter,
  askAiAssistant,
  autoImportContent,
  compileRuntimeBundle,
  createDefaultSettings,
  exportNodesToFormat,
  extractSubscriptionUrl,
  generateId,
  mergeSyncPayloads,
  parseGitHubReleaseToUpdateInfo,
  parseSubscriptionUserInfo,
  pullEncryptedVault,
  pushEncryptedVault,
  rankNodes,
  runSmartDiagnostics,
  runSubStorePipeline,
} from '@omnivpn/core';
import type {
  AppStateSnapshot,
  SyncPayload,
  UnifiedNode,
} from '@omnivpn/core';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.OMNIVPN_PORT || 19090);
const HOST = process.env.OMNIVPN_HOST || '127.0.0.1';
const DATA_DIR = process.env.OMNIVPN_DATA_DIR || path.resolve(__dirname, '../../../data/linux-daemon');
const PUBLIC_DIR = path.resolve(__dirname, '../public');

fs.mkdirSync(DATA_DIR, { recursive: true });
const STATE_FILE = path.join(DATA_DIR, 'daemon-state.json');

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};

function loadState(): AppStateSnapshot {
  const defaults: AppStateSnapshot = {
    status: {
      connected: false,
      connecting: false,
      proxyMode: 'rule',
      systemProxy: false,
      tunMode: false,
      uptimeSec: 0,
      platform: 'linux',
      traffic: { upBytesPerSec: 0, downBytesPerSec: 0, totalUpBytes: 0, totalDownBytes: 0, activeConnections: 0, timestamp: Date.now() },
    },
    settings: createDefaultSettings('linux'),
    subscriptions: [],
    nodes: [],
    proxyGroups: [],
    chains: [],
    rules: [],
    rewrites: [],
    scenarios: BUILTIN_SCENARIOS,
    subStorePipeline: DEFAULT_SUBSTORE_PIPELINE,
    overrideScripts: [],
    cores: [
      { core: 'sing-box', displayName: 'sing-box 全能主核', installed: false, supportedProtocols: ['shadowsocks', 'vmess', 'vless', 'trojan', 'hysteria2', 'tuic', 'anytls', 'wireguard', 'ssh'] },
      { core: 'mihomo', displayName: 'Mihomo (Clash Meta)', installed: false, supportedProtocols: ['shadowsocks', 'shadowsocksr', 'vmess', 'vless', 'trojan', 'hysteria2', 'tuic', 'anytls', 'mieru'] },
      { core: 'xray', displayName: 'Xray-core', installed: false, supportedProtocols: ['vless', 'vmess', 'trojan', 'shadowsocks'] },
      { core: 'amneziawg', displayName: 'AmneziaWG / WireGuard', installed: false, supportedProtocols: ['wireguard', 'amneziawg'] },
      { core: 'openvpn', displayName: 'OpenVPN', installed: false, supportedProtocols: ['openvpn'] },
      { core: 'yamabiko', displayName: 'Yamabiko (Tsubasa 非商业本地桥接)', installed: false, supportedProtocols: ['tsubasa'] },
    ],
    failoverEvents: [],
  };

  try {
    if (fs.existsSync(STATE_FILE)) {
      const saved = JSON.parse(fs.readFileSync(STATE_FILE, 'utf8')) as Partial<AppStateSnapshot>;
      return {
        ...defaults,
        ...saved,
        settings: { ...defaults.settings, ...(saved.settings || {}) },
      };
    }
  } catch { /* 回退默认 */ }
  return defaults;
}

const state = loadState();
const logs: string[] = [`[${new Date().toLocaleTimeString()}] OmniVPN Linux Daemon 已启动 (${HOST}:${PORT})`];

function persist(): void {
  fs.writeFileSync(STATE_FILE, JSON.stringify(state, null, 2), 'utf8');
}

function readJsonBody<T = Record<string, unknown>>(req: http.IncomingMessage): Promise<T> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => {
      try {
        const text = Buffer.concat(chunks).toString('utf8');
        resolve((text ? JSON.parse(text) : {}) as T);
      } catch (e) {
        reject(e);
      }
    });
    req.on('error', reject);
  });
}

function sendJson(res: http.ServerResponse, code: number, data: unknown): void {
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(data));
}

function probeTcp(host: string, port: number, timeoutMs = 3000): Promise<number> {
  return new Promise((resolve) => {
    const t0 = Date.now();
    const sock = net.createConnection({ host, port });
    let done = false;
    const end = (ms: number) => {
      if (done) return;
      done = true;
      sock.destroy();
      resolve(ms);
    };
    sock.setTimeout(timeoutMs);
    sock.on('connect', () => end(Math.max(1, Date.now() - t0)));
    sock.on('timeout', () => end(-1));
    sock.on('error', () => end(-1));
  });
}

const SUB_SECRET = process.env.OMNIVPN_SUB_SECRET || '';
const subRateLimiter = new SlidingWindowRateLimiter(30, 60_000);

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url || '/', `http://${req.headers.host || '127.0.0.1'}`);
    const pathname = url.pathname;
    const method = req.method || 'GET';

    // 2. REST API 路由
    if (pathname === '/api/state' && method === 'GET') return sendJson(res, 200, state);

    if (pathname === '/api/connect' && method === 'POST') {
      const body = await readJsonBody<{ nodeId?: string; chainId?: string }>(req);
      if (body.nodeId) {
        state.status.activeNodeId = body.nodeId;
        state.status.activeChainId = undefined;
      }
      if (body.chainId !== undefined) state.status.activeChainId = body.chainId || undefined;
      const bundle = compileRuntimeBundle({
        nodes: state.nodes,
        activeNodeId: state.status.activeNodeId || state.nodes[0]?.id,
        proxyGroups: state.proxyGroups,
        chains: state.chains,
        activeChainId: state.status.activeChainId,
        rules: state.rules,
        scenarios: state.scenarios,
        settings: state.settings,
        overrideScripts: state.overrideScripts || [],
      });
      fs.writeFileSync(path.join(DATA_DIR, `active-${bundle.primaryCore}.${bundle.configFormat}`), bundle.configContent, 'utf8');
      state.status.connected = true;
      state.status.activeCore = bundle.primaryCore;
      state.status.lastError = undefined;
      logs.push(`[${new Date().toLocaleTimeString()}] Linux Daemon 已编译并下发 ${bundle.primaryCore} 配置`);
      persist();
      return sendJson(res, 200, state.status);
    }

    if (pathname === '/api/disconnect' && method === 'POST') {
      state.status.connected = false;
      state.status.uptimeSec = 0;
      logs.push(`[${new Date().toLocaleTimeString()}] Linux Daemon 已断开代理连接`);
      persist();
      return sendJson(res, 200, state.status);
    }

    if (pathname === '/api/select-node' && method === 'POST') {
      const body = await readJsonBody<{ nodeId: string }>(req);
      state.status.activeNodeId = body.nodeId;
      state.status.activeChainId = undefined;
      persist();
      return sendJson(res, 200, state.status);
    }

    if (pathname === '/api/select-chain' && method === 'POST') {
      const body = await readJsonBody<{ chainId: string | null }>(req);
      state.status.activeChainId = body.chainId || undefined;
      persist();
      return sendJson(res, 200, state.status);
    }

    if (pathname === '/api/proxy-mode' && method === 'POST') {
      const body = await readJsonBody<{ mode: AppStateSnapshot['settings']['proxyMode'] }>(req);
      state.settings.proxyMode = body.mode;
      state.status.proxyMode = body.mode;
      persist();
      return sendJson(res, 200, state.status);
    }

    if (pathname === '/api/system-proxy' && method === 'POST') {
      const body = await readJsonBody<{ enabled: boolean }>(req);
      state.settings.systemProxy = Boolean(body.enabled);
      state.status.systemProxy = Boolean(body.enabled) && state.status.connected;
      persist();
      return sendJson(res, 200, state.status);
    }

    if (pathname === '/api/tun-mode' && method === 'POST') {
      const body = await readJsonBody<{ enabled: boolean }>(req);
      state.settings.tunMode = Boolean(body.enabled);
      state.status.tunMode = Boolean(body.enabled);
      persist();
      return sendJson(res, 200, state.status);
    }

    if (pathname === '/api/import-url' && method === 'POST') {
      const body = await readJsonBody<{ url: string; name?: string }>(req);
      const extracted = extractSubscriptionUrl(body.url || '');
      const url = extracted?.url || (body.url || '').trim();
      const resolvedName = body.name || extracted?.name || new URL(url).hostname;
      let txt = '';
      let userInfoHeader = '';
      for (const ua of ['clash-verge/v2.2.3', 'v2rayN/7.0', 'sing-box/1.11.0']) {
        const resp = await fetch(url, { headers: { 'User-Agent': ua }, signal: AbortSignal.timeout(15000) }).catch(() => null);
        if (resp?.ok) {
          const b = await resp.text();
          if (b.trim() && !/^\s*<!doctype html|^\s*<html/i.test(b)) {
            txt = b;
            userInfoHeader = resp.headers.get('subscription-userinfo') || '';
            break;
          }
        }
      }
      if (!txt) return sendJson(res, 502, { error: '拉取远程订阅失败或返回网页' });
      const parsed = autoImportContent(txt);
      const userInfo = parseSubscriptionUserInfo(userInfoHeader);
      const existing = state.subscriptions.find((s) => s.url === url);
      const subId = existing?.id || generateId('sub');
      const cleaned = runSubStorePipeline(
        parsed.nodes.map((n) => ({ ...n, sourceSubId: subId, groupName: resolvedName })),
        state.subStorePipeline,
      );
      const rec = { id: subId, name: resolvedName, url, format: parsed.detectedFormat, enabled: true, autoUpdateHours: 24, lastUpdatedAt: Date.now(), nodeCount: cleaned.nodes.length, ...userInfo };
      state.subscriptions = existing ? state.subscriptions.map((s) => (s.id === subId ? rec : s)) : [...state.subscriptions, rec];
      state.nodes = runSubStorePipeline([...state.nodes.filter((n) => n.sourceSubId !== subId), ...cleaned.nodes], state.subStorePipeline).nodes;
      persist();
      return sendJson(res, 200, { ...parsed, nodes: cleaned.nodes });
    }

    const refreshSubMatch = pathname.match(/^\/api\/subscriptions\/([^/]+)\/refresh$/);
    if (refreshSubMatch && method === 'POST') {
      const sub = state.subscriptions.find((s) => s.id === decodeURIComponent(refreshSubMatch[1]));
      if (!sub?.url) return sendJson(res, 400, { error: '该订阅无远程地址' });
      const resp = await fetch(sub.url, { headers: { 'User-Agent': 'clash-verge/v2.2.3' }, signal: AbortSignal.timeout(15000) });
      if (!resp.ok) return sendJson(res, 502, { error: `HTTP ${resp.status}` });
      const parsed = autoImportContent(await resp.text());
      const cleaned = runSubStorePipeline(parsed.nodes.map((n) => ({ ...n, sourceSubId: sub.id, groupName: sub.name })), state.subStorePipeline);
      sub.nodeCount = cleaned.nodes.length;
      sub.lastUpdatedAt = Date.now();
      state.nodes = runSubStorePipeline([...state.nodes.filter((n) => n.sourceSubId !== sub.id), ...cleaned.nodes], state.subStorePipeline).nodes;
      persist();
      return sendJson(res, 200, { ...parsed, nodes: cleaned.nodes });
    }

    if (pathname.startsWith('/api/subscriptions/') && method === 'DELETE') {
      const id = decodeURIComponent(pathname.slice('/api/subscriptions/'.length));
      state.subscriptions = state.subscriptions.filter((s) => s.id !== id);
      state.nodes = state.nodes.filter((n) => n.sourceSubId !== id);
      persist();
      return sendJson(res, 200, { ok: true });
    }

    if (pathname === '/api/substore-pipeline' && method === 'PUT') {
      const cfg = await readJsonBody<AppStateSnapshot['subStorePipeline']>(req);
      state.subStorePipeline = cfg;
      state.nodes = runSubStorePipeline(state.nodes, cfg).nodes;
      persist();
      return sendJson(res, 200, state.nodes);
    }

    if (pathname === '/api/probe-all' && method === 'POST') {
      for (const n of state.nodes) {
        const ms = await probeTcp(n.server, n.port, state.settings.probeTimeoutMs || 3500);
        n.metrics = { ...n.metrics, latencyMs: ms, lastTestedAt: Date.now() };
      }
      state.nodes = rankNodes(state.nodes);
      persist();
      return sendJson(res, 200, state.nodes);
    }

    if (pathname === '/api/import' && method === 'POST') {
      const body = await readJsonBody<{ rawText: string; subName?: string; subUrl?: string }>(req);
      if (!body.subUrl) {
        const ext = extractSubscriptionUrl(body.rawText || '');
        if (ext) {
          const resp = await fetch(ext.url, { headers: { 'User-Agent': 'clash-verge/v2.2.3' }, signal: AbortSignal.timeout(15000) });
          if (resp.ok) {
            body.rawText = await resp.text();
            body.subUrl = ext.url;
            body.subName = body.subName || ext.name || new URL(ext.url).hostname;
          }
        }
      }
      const parsed = autoImportContent(body.rawText || '');
      const subId = generateId('sub');
      const cleaned = runSubStorePipeline(
        parsed.nodes.map((n) => ({ ...n, sourceSubId: subId, groupName: n.groupName || body.subName || 'Default' })),
        state.subStorePipeline,
      );
      if (cleaned.nodes.length > 0) {
        state.subscriptions.push({
          id: subId,
          name: body.subName || `导入 (${parsed.detectedFormat})`,
          url: body.subUrl,
          format: parsed.detectedFormat,
          enabled: true,
          autoUpdateHours: 24,
          lastUpdatedAt: Date.now(),
          nodeCount: cleaned.nodes.length,
        });
        state.nodes = runSubStorePipeline([...state.nodes, ...cleaned.nodes], state.subStorePipeline).nodes;
      }
      state.rules.push(...parsed.rules);
      state.rewrites.push(...parsed.rewrites);
      persist();
      return sendJson(res, 200, { ...parsed, nodes: cleaned.nodes });
    }

    if (pathname === '/api/nodes' && method === 'POST') {
      const node = await readJsonBody<UnifiedNode>(req);
      const idx = state.nodes.findIndex((n) => n.id === node.id);
      if (idx >= 0) state.nodes[idx] = node;
      else state.nodes.unshift(node);
      persist();
      return sendJson(res, 200, node);
    }

    if (pathname.startsWith('/api/nodes/') && method === 'DELETE') {
      const id = decodeURIComponent(pathname.slice('/api/nodes/'.length));
      state.nodes = state.nodes.filter((n) => n.id !== id);
      persist();
      return sendJson(res, 200, { ok: true });
    }

    if (pathname === '/api/proxy-groups' && method === 'PUT') {
      const body = await readJsonBody<{ groups: AppStateSnapshot['proxyGroups'] }>(req);
      state.proxyGroups = body.groups || [];
      persist();
      return sendJson(res, 200, { ok: true });
    }

    if (pathname === '/api/chains' && method === 'PUT') {
      const body = await readJsonBody<{ chains: AppStateSnapshot['chains'] }>(req);
      state.chains = body.chains || [];
      persist();
      return sendJson(res, 200, { ok: true });
    }

    if (pathname === '/api/rules' && method === 'PUT') {
      const body = await readJsonBody<{ rules: AppStateSnapshot['rules'] }>(req);
      state.rules = body.rules || [];
      persist();
      return sendJson(res, 200, { ok: true });
    }

    if (pathname === '/api/scenarios' && method === 'PUT') {
      const body = await readJsonBody<{ scenarios: AppStateSnapshot['scenarios'] }>(req);
      state.scenarios = body.scenarios || [];
      persist();
      return sendJson(res, 200, { ok: true });
    }

    if (pathname === '/api/rewrites' && method === 'PUT') {
      const body = await readJsonBody<{ rewrites: AppStateSnapshot['rewrites'] }>(req);
      state.rewrites = body.rewrites || [];
      persist();
      return sendJson(res, 200, { ok: true });
    }

    if (pathname === '/api/settings' && method === 'PUT') {
      const s = await readJsonBody<AppStateSnapshot['settings']>(req);
      state.settings = { ...state.settings, ...s };
      persist();
      return sendJson(res, 200, state.settings);
    }

    if (pathname === '/api/compile' && method === 'POST') {
      const bundle = compileRuntimeBundle({
        nodes: state.nodes,
        activeNodeId: state.status.activeNodeId,
        proxyGroups: state.proxyGroups,
        chains: state.chains,
        activeChainId: state.status.activeChainId,
        rules: state.rules,
        scenarios: state.scenarios,
        settings: state.settings,
      });
      return sendJson(res, 200, bundle);
    }

    if (pathname === '/api/export' && method === 'GET') {
      const fmt = (url.searchParams.get('format') || 'clash-yaml') as 'uri' | 'base64-uri' | 'clash-yaml' | 'surge-ini';
      return sendJson(res, 200, { content: exportNodesToFormat(state.nodes, fmt) });
    }

    if (pathname.startsWith('/api/probe/') && method === 'POST') {
      const id = decodeURIComponent(pathname.slice('/api/probe/'.length));
      const node = state.nodes.find((n) => n.id === id);
      const latencyMs = node ? await probeTcp(node.server, node.port, state.settings.probeTimeoutMs) : -1;
      if (node) {
        node.metrics = { ...node.metrics, latencyMs, lastTestedAt: Date.now() };
        state.nodes = rankNodes(state.nodes);
        persist();
      }
      return sendJson(res, 200, { latencyMs });
    }

    if (pathname === '/api/ai/chat' && method === 'POST') {
      const body = await readJsonBody<{ prompt: string }>(req);
      const reply = await askAiAssistant({
        prompt: body.prompt || '',
        config: state.settings.ai,
        nodes: state.nodes,
        status: state.status,
        settings: state.settings,
        cores: state.cores,
        recentLogs: logs,
      });
      return sendJson(res, 200, reply);
    }

    if (pathname === '/api/ai/diagnostics' && method === 'POST') {
      return sendJson(res, 200, runSmartDiagnostics({
        status: state.status,
        settings: state.settings,
        nodes: state.nodes,
        cores: state.cores,
        recentLogs: logs,
      }));
    }

    if (pathname === '/api/sync/push' && method === 'POST') {
      const payload: SyncPayload = {
        schemaVersion: 1,
        updatedAt: Date.now(),
        deviceId: state.settings.sync.deviceId,
        devicePlatform: 'linux',
        subscriptions: state.subscriptions,
        nodes: state.nodes,
        proxyGroups: state.proxyGroups,
        chains: state.chains,
        rules: state.rules,
        rewrites: state.rewrites,
        scenarios: state.scenarios,
        subStorePipeline: state.subStorePipeline,
      };
      const syncRes = await pushEncryptedVault(state.settings.sync, payload);
      if (syncRes.vaultId && syncRes.vaultId !== state.settings.sync.vaultId) {
        state.settings.sync.vaultId = syncRes.vaultId;
      }
      state.settings.sync.lastSyncedAt = syncRes.updatedAt;
      persist();
      return sendJson(res, 200, syncRes);
    }

    if (pathname === '/api/sync/pull' && method === 'POST') {
      const remote = await pullEncryptedVault(state.settings.sync);
      const merged = mergeSyncPayloads(
        {
          schemaVersion: 1,
          updatedAt: state.settings.sync.lastSyncedAt || 0,
          deviceId: state.settings.sync.deviceId,
          devicePlatform: 'linux',
          subscriptions: state.subscriptions,
          nodes: state.nodes,
          proxyGroups: state.proxyGroups,
          chains: state.chains,
          rules: state.rules,
          rewrites: state.rewrites,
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
      state.scenarios = merged.scenarios;
      persist();
      return sendJson(res, 200, { ok: true, message: '已同步合并', mergedNodes: merged.nodes.length });
    }

    if (pathname === '/api/update/check' && method === 'POST') {
      const cfg = state.settings.updater || { enabled: true, githubRepo: 'zhangzhimiao1994/omnivpn-open' };
      const headers: Record<string, string> = { 'User-Agent': 'OmniVPN-Updater', Accept: 'application/vnd.github+json' };
      if (cfg.githubToken?.trim()) headers.Authorization = `Bearer ${cfg.githubToken.trim()}`;
      const resp = await fetch(`https://api.github.com/repos/${cfg.githubRepo.trim()}/releases/latest`, { headers, signal: AbortSignal.timeout(12000) });
      if (!resp.ok) {
        return sendJson(res, 200, { currentVersion: APP_VERSION, latestVersion: APP_VERSION, hasUpdate: false, releaseNotes: '', error: `HTTP ${resp.status}` });
      }
      const rel = await resp.json();
      return sendJson(res, 200, parseGitHubReleaseToUpdateInfo({ releaseJson: rel, currentVersion: APP_VERSION, platform: 'linux', mirrorPrefix: cfg.mirrorPrefix }));
    }

    if (pathname === '/api/override-scripts' && method === 'PUT') {
      const body = await readJsonBody<{ scripts: AppStateSnapshot['overrideScripts'] }>(req);
      state.overrideScripts = body.scripts || [];
      persist();
      return sendJson(res, 200, { ok: true });
    }

    if (pathname === '/api/nodes/clean-dead' && method === 'POST') {
      const alive = state.nodes.filter((n) => n.metrics?.latencyMs !== -1);
      const removed = state.nodes.length - alive.length;
      state.nodes = alive;
      persist();
      return sendJson(res, 200, { removed });
    }

    const speedMatch = pathname.match(/^\/api\/speed-test\/([^/]+)$/);
    if (speedMatch && method === 'POST') {
      const id = decodeURIComponent(speedMatch[1]);
      const node = state.nodes.find((n) => n.id === id);
      if (!node) return sendJson(res, 404, { error: 'Node not found' });
      try {
        const t0 = Date.now();
        const r = await fetch('https://speed.cloudflare.com/__down?bytes=1000000', { signal: AbortSignal.timeout(7000) });
        const buf = await r.arrayBuffer();
        const mbps = Math.round(((buf.byteLength * 8) / (Math.max(1, Date.now() - t0) / 1000) / 1_000_000) * 10) / 10;
        node.metrics = { ...node.metrics, downloadMbps: mbps, lastTestedAt: Date.now() };
        persist();
        return sendJson(res, 200, { mbps });
      } catch {
        return sendJson(res, 200, { mbps: -1 });
      }
    }

    if (pathname === '/api/mitm/status' && method === 'GET') {
      return sendJson(res, 200, { enabled: false, running: false, port: 17899, caGenerated: false, totalIntercepted: 0, totalRewritten: 0, recentHits: [] });
    }
    if (pathname === '/api/mitm/toggle' && method === 'POST') {
      return sendJson(res, 200, { enabled: false, running: false, port: 17899, caGenerated: false, totalIntercepted: 0, totalRewritten: 0, recentHits: [] });
    }
    if (pathname === '/api/mitm/ca' && method === 'POST') {
      return sendJson(res, 200, { enabled: false, running: false, port: 17899, caGenerated: false, totalIntercepted: 0, totalRewritten: 0, recentHits: [] });
    }
    if (pathname === '/api/mitm/ca-pem' && method === 'GET') {
      return sendJson(res, 200, { pem: '' });
    }

    if (pathname === '/api/tailscale/install' && method === 'POST') {
      try {
        const execFileAsync = promisify(execFile);
        const metaRes = await fetch('https://pkgs.tailscale.com/stable/?mode=json', { signal: AbortSignal.timeout(15000) });
        if (!metaRes.ok) throw new Error(`拉取官方版本清单失败 (HTTP ${metaRes.status})`);
        const meta = (await metaRes.json()) as { Version?: string; Tarballs?: Record<string, string> };
        const archKey = process.arch === 'arm64' ? 'arm64' : process.arch === 'arm' ? 'arm' : 'amd64';
        const filename = meta.Tarballs?.[archKey] || meta.Tarballs?.amd64 || '';
        if (!filename) throw new Error(`未找到适配架构 (${process.arch}) 的 Linux 官方包`);
        const downloadUrl = `https://pkgs.tailscale.com/stable/${filename}`;
        const dlRes = await fetch(downloadUrl, { signal: AbortSignal.timeout(120000) });
        if (!dlRes.ok) throw new Error(`下载安装包失败 (HTTP ${dlRes.status})`);
        const buf = Buffer.from(await dlRes.arrayBuffer());
        const binDir = path.join(DATA_DIR, 'bin');
        const tmpDir = path.join(DATA_DIR, `ts-tmp-${Date.now()}`);
        fs.mkdirSync(binDir, { recursive: true });
        fs.mkdirSync(tmpDir, { recursive: true });
        const tgzPath = path.join(tmpDir, filename);
        fs.writeFileSync(tgzPath, buf);
        try {
          await execFileAsync('tar', ['-xzf', tgzPath, '-C', tmpDir], { timeout: 30000 });
          const entries = fs.readdirSync(tmpDir).filter((f) => f !== filename);
          const root = entries.length === 1 && fs.statSync(path.join(tmpDir, entries[0])).isDirectory()
            ? path.join(tmpDir, entries[0])
            : tmpDir;
          for (const b of ['tailscale', 'tailscaled']) {
            const src = path.join(root, b);
            if (fs.existsSync(src)) {
              const dst = path.join(binDir, b);
              fs.copyFileSync(src, dst);
              fs.chmodSync(dst, 0o755);
            }
          }
        } finally {
          fs.rmSync(tmpDir, { recursive: true, force: true });
        }
        return sendJson(res, 200, {
          ok: true,
          version: meta.Version,
          filePath: path.join(binDir, 'tailscale'),
          downloadUrl,
          message: `已自动下载并安装 Tailscale v${meta.Version || ''} CLI 至 ${binDir}`,
        });
      } catch (e) {
        return sendJson(res, 200, {
          ok: false,
          message: `安装 Tailscale 失败：${e instanceof Error ? e.message : String(e)}`,
        });
      }
    }
    if (pathname === '/api/tailscale/status' && method === 'GET') {
      return sendJson(res, 200, {
        installed: fs.existsSync(path.join(DATA_DIR, 'bin', 'tailscale')),
        running: false,
        backendState: fs.existsSync(path.join(DATA_DIR, 'bin', 'tailscale')) ? 'Stopped' : 'NotInstalled',
        peers: [],
        error: fs.existsSync(path.join(DATA_DIR, 'bin', 'tailscale'))
          ? undefined
          : '宿主机尚未安装 Tailscale，可点击「一键下载安装 Tailscale」或使用下方 sing-box 原生端点',
      });
    }
    if (pathname.startsWith('/api/tailscale/') && method === 'POST') {
      return sendJson(res, 200, { installed: false, running: false, backendState: 'NotInstalled', peers: [], error: '请在宿主机安装 tailscale CLI' });
    }

    if (pathname === '/api/logs' && method === 'GET') return sendJson(res, 200, logs);
    if (pathname === '/api/logs/clear' && method === 'POST') {
      logs.length = 0;
      return sendJson(res, 200, { ok: true });
    }
    if (pathname === '/api/connections' && method === 'GET') return sendJson(res, 200, []);
    if (pathname === '/api/cores' && method === 'GET') return sendJson(res, 200, state.cores);
    if (pathname === '/api/backup' && method === 'GET') return sendJson(res, 200, { json: JSON.stringify(state, null, 2) });

    // 3. 托管 @omnivpn/ui 静态前端
    const relPath = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
    const filePath = path.resolve(PUBLIC_DIR, relPath);
    if (filePath.startsWith(PUBLIC_DIR) && fs.existsSync(filePath) && fs.statSync(filePath).isFile()) {
      const ext = path.extname(filePath);
      res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream' });
      fs.createReadStream(filePath).pipe(res);
      return;
    }

    const fallbackIndex = path.join(PUBLIC_DIR, 'index.html');
    if (fs.existsSync(fallbackIndex)) {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      fs.createReadStream(fallbackIndex).pipe(res);
      return;
    }

    sendJson(res, 404, { error: 'Not Found' });
  } catch (err) {
    sendJson(res, 500, { error: err instanceof Error ? err.message : String(err) });
  }
});

server.listen(PORT, HOST, () => {
  console.log(`OmniVPN Linux Daemon listening on http://${HOST}:${PORT}`);
});
