/**
 * 多内核调度与进程管理器
 * 1. 自动扫描本地 data/cores/ 与系统 PATH 发现 sing-box / Mihomo / Xray / WireGuard / AmneziaWG / OpenVPN / 插件
 * 2. 支持客户端代理内核 + 可选本地协议侧车（如 yamabiko 非商业桥接）启动/热切换/优雅退出
 * 3. 轮询主核 External Controller API 采集实时流量与活跃连接
 */
import { type ChildProcess, execFile, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import type {
  ActiveConnection,
  CompiledCoreBundle,
  CoreBinaryInfo,
  CoreType,
  TrafficSnapshot,
} from '@omnivpn/core';

const execFileAsync = promisify(execFile);

const isWin = process.platform === 'win32';
const exe = (name: string) => (isWin ? `${name}.exe` : name);
const stripAnsi = (s: string) => s.replace(/\x1b\[[0-9;]*[a-zA-Z]/g, '');

const CORE_SPECS: Array<{
  core: CoreType;
  displayName: string;
  binNames: string[];
  supportedProtocols: CoreBinaryInfo['supportedProtocols'];
  releaseUrl: string;
}> = [
  {
    core: 'sing-box',
    displayName: 'sing-box 全能主核',
    binNames: [exe('sing-box')],
    supportedProtocols: ['shadowsocks', 'vmess', 'vless', 'trojan', 'hysteria', 'hysteria2', 'tuic', 'anytls', 'shadowtls', 'wireguard', 'ssh', 'socks5', 'http'],
    releaseUrl: 'https://api.github.com/repos/SagerNet/sing-box/releases/latest',
  },
  {
    core: 'mihomo',
    displayName: 'Mihomo (Clash Meta)',
    binNames: [exe('mihomo'), exe('clash-meta')],
    supportedProtocols: ['shadowsocks', 'shadowsocksr', 'vmess', 'vless', 'trojan', 'hysteria2', 'tuic', 'anytls', 'wireguard', 'mieru', 'ssh', 'socks5', 'http'],
    releaseUrl: 'https://api.github.com/repos/MetaCubeX/mihomo/releases/latest',
  },
  {
    core: 'xray',
    displayName: 'Xray-core',
    binNames: [exe('xray'), exe('v2ray')],
    supportedProtocols: ['vless', 'vmess', 'trojan', 'shadowsocks', 'socks5'],
    releaseUrl: 'https://api.github.com/repos/XTLS/Xray-core/releases/latest',
  },
  {
    core: 'amneziawg',
    displayName: 'AmneziaWG / WireGuard',
    binNames: [exe('amneziawg-go'), exe('wireguard')],
    supportedProtocols: ['wireguard', 'amneziawg'],
    releaseUrl: 'https://api.github.com/repos/amnezia-vpn/amneziawg-go/releases/latest',
  },
  {
    core: 'openvpn',
    displayName: 'OpenVPN',
    binNames: [exe('openvpn')],
    supportedProtocols: ['openvpn'],
    releaseUrl: 'https://openvpn.net/community-downloads/',
  },
  {
    core: 'yamabiko',
    displayName: 'Yamabiko (Tsubasa 非商业本地桥接)',
    binNames: [exe('yamabiko')],
    supportedProtocols: ['tsubasa'],
    releaseUrl: 'https://api.github.com/repos/AFK-in-RL/yamabiko/releases/latest',
  },
];

export class CoreProcessManager {
  private readonly coresDir: string;
  private readonly bundledCoresDir?: string;
  private readonly runtimeDir: string;
  private customPaths = new Map<CoreType, string>();
  private clientProc: ChildProcess | null = null;
  private probeProc: ChildProcess | null = null;
  private probeIdleTimer: ReturnType<typeof setTimeout> | null = null;
  private probeLoadedKey = '';
  private sidecarProcs: ChildProcess[] = [];
  private logs: string[] = [];
  private logListeners = new Set<(line: string) => void>();
  private exitListeners = new Set<(code: number | null, lastError: string) => void>();
  private lastClientErrLine = '';
  private cachedCores: CoreBinaryInfo[] | null = null;

  constructor(dataDir: string, bundledCoresDir?: string) {
    this.coresDir = path.join(dataDir, 'cores');
    this.bundledCoresDir = bundledCoresDir;
    this.runtimeDir = path.join(dataDir, 'runtime');
    fs.mkdirSync(this.coresDir, { recursive: true });
    fs.mkdirSync(this.runtimeDir, { recursive: true });
  }

  onLog(cb: (line: string) => void): () => void {
    this.logListeners.add(cb);
    return () => this.logListeners.delete(cb);
  }

  onClientExit(cb: (code: number | null, lastError: string) => void): () => void {
    this.exitListeners.add(cb);
    return () => this.exitListeners.delete(cb);
  }

  isClientRunning(): boolean {
    return Boolean(this.clientProc && this.clientProc.exitCode === null && !this.clientProc.killed);
  }

  isProbeRunning(): boolean {
    return Boolean(this.probeProc && this.probeProc.exitCode === null && !this.probeProc.killed);
  }

  stopProbeCore(): void {
    if (this.probeIdleTimer) {
      clearTimeout(this.probeIdleTimer);
      this.probeIdleTimer = null;
    }
    this.probeLoadedKey = '';
    if (this.probeProc) {
      try { this.probeProc.kill(); } catch { /* ignore */ }
      this.probeProc = null;
    }
  }

  private probeStartPromise: Promise<{ ok: boolean; mixedPort: number; apiPort: number }> | null = null;

  touchProbeCoreIdle(): void {
    if (!this.isProbeRunning()) return;
    if (this.probeIdleTimer) clearTimeout(this.probeIdleTimer);
    this.probeIdleTimer = setTimeout(() => this.stopProbeCore(), 45000);
  }

  /** 启动无感临时测速内核（并发互斥、剥离远程规则集 200ms 极速就绪、空闲 45s 自动退出） */
  async ensureProbeCore(
    bundle: CompiledCoreBundle,
    key: string,
    probeMixedPort = 17899,
    probeApiPort = 19099,
  ): Promise<{ ok: boolean; mixedPort: number; apiPort: number }> {
    if (this.isProbeRunning() && this.probeLoadedKey === key) {
      this.touchProbeCoreIdle();
      return { ok: true, mixedPort: probeMixedPort, apiPort: probeApiPort };
    }
    // 并发互斥：多个测速任务同时拉起临时内核时复用同一次启动，防止互相 kill
    if (this.probeStartPromise) {
      const pending = await this.probeStartPromise;
      if (pending.ok && this.isProbeRunning() && this.probeLoadedKey === key) {
        this.touchProbeCoreIdle();
        return pending;
      }
    }

    const startTask = (async (): Promise<{ ok: boolean; mixedPort: number; apiPort: number }> => {
      if (this.isProbeRunning() && this.probeLoadedKey === key) {
        this.touchProbeCoreIdle();
        return { ok: true, mixedPort: probeMixedPort, apiPort: probeApiPort };
      }
      this.stopProbeCore();

      const binPath = this.findCoreBinary('sing-box');
      if (!binPath || bundle.configFormat !== 'json') {
        return { ok: false, mixedPort: probeMixedPort, apiPort: probeApiPort };
      }

      try {
        const cfg = JSON.parse(bundle.configContent) as {
          inbounds?: Array<Record<string, unknown>>;
          route?: Record<string, unknown>;
          experimental?: { clash_api?: Record<string, unknown> };
        };
        const inbounds = (cfg.inbounds || []).filter((i) => i.type !== 'tun');
        const mixed = inbounds.find((i) => i.type === 'mixed');
        if (mixed) {
          mixed.listen = '127.0.0.1';
          mixed.listen_port = probeMixedPort;
        } else {
          inbounds.push({ type: 'mixed', tag: 'mixed-in', listen: '127.0.0.1', listen_port: probeMixedPort });
        }
        cfg.inbounds = inbounds;
        // 临时测速内核不加载 geosite/geoip 规则集，避免拉取远程 .srs 阻塞启动并保证 100% 经 PROXY 出口探测
        cfg.route = {
          auto_detect_interface: true,
          default_domain_resolver: 'local-dns',
          final: 'PROXY',
          rules: [{ protocol: 'dns', action: 'hijack-dns' }],
        };
        cfg.experimental = cfg.experimental || {};
        delete (cfg.experimental as Record<string, unknown>).cache_file;
        cfg.experimental.clash_api = {
          ...(cfg.experimental.clash_api || {}),
          external_controller: `127.0.0.1:${probeApiPort}`,
        };
        const cfgPath = path.join(this.runtimeDir, 'probe-sing-box.json');
        fs.writeFileSync(cfgPath, JSON.stringify(cfg, null, 2), 'utf8');
        if (process.platform !== 'win32') {
          try { fs.chmodSync(binPath, 0o755); } catch { /* ignore */ }
        }
        const proc = spawn(binPath, ['run', '-c', cfgPath], {
          cwd: this.runtimeDir,
          shell: false,
          env: { ...process.env, NO_COLOR: '1' },
        });
        proc.stdout?.resume();
        proc.stderr?.resume();
        this.probeProc = proc;
        this.probeLoadedKey = key;

        const deadline = Date.now() + 3500;
        let ready = false;
        while (Date.now() < deadline) {
          if (proc.exitCode !== null || proc.killed) break;
          try {
            const r = await fetch(`http://127.0.0.1:${probeApiPort}/version`, { signal: AbortSignal.timeout(350) });
            if (r.ok) {
              ready = true;
              break;
            }
          } catch { /* wait */ }
          await new Promise((r) => setTimeout(r, 90));
        }
        if (ready && this.isProbeRunning()) {
          this.touchProbeCoreIdle();
          return { ok: true, mixedPort: probeMixedPort, apiPort: probeApiPort };
        }
        this.stopProbeCore();
        return { ok: false, mixedPort: probeMixedPort, apiPort: probeApiPort };
      } catch {
        this.stopProbeCore();
        return { ok: false, mixedPort: probeMixedPort, apiPort: probeApiPort };
      }
    })();

    this.probeStartPromise = startTask;
    try {
      return await startTask;
    } finally {
      if (this.probeStartPromise === startTask) {
        this.probeStartPromise = null;
      }
    }
  }

  getLogs(): string[] {
    return [...this.logs];
  }

  clearLogs(): void {
    this.logs = [];
  }

  appendLog(line: string): void {
    const clean = stripAnsi(line);
    const formatted = `[${new Date().toLocaleTimeString()}] ${clean}`;
    this.logs.push(formatted);
    if (this.logs.length > 500) this.logs.shift();
    for (const cb of this.logListeners) cb(formatted);
  }

  setCustomPath(core: CoreType, binaryPath: string): void {
    this.customPaths.set(core, binaryPath);
    this.cachedCores = null;
  }

  findCoreBinary(core: CoreType): string | undefined {
    const custom = this.customPaths.get(core);
    if (custom && fs.existsSync(custom)) return custom;

    const spec = CORE_SPECS.find((s) => s.core === core);
    if (!spec) return undefined;

    for (const binName of spec.binNames) {
      const localPath = path.join(this.coresDir, binName);
      if (fs.existsSync(localPath)) return localPath;
    }

    if (this.bundledCoresDir) {
      for (const binName of spec.binNames) {
        const bundledPath = path.join(this.bundledCoresDir, binName);
        if (fs.existsSync(bundledPath)) return bundledPath;
      }
    }

    const pathEnv = (process.env.PATH || '').split(path.delimiter);
    for (const dir of pathEnv) {
      if (!dir) continue;
      for (const binName of spec.binNames) {
        const candidate = path.join(dir, binName);
        if (fs.existsSync(candidate)) return candidate;
      }
    }
    return undefined;
  }

  listCores(forceRefresh = false): CoreBinaryInfo[] {
    if (!forceRefresh && this.cachedCores) {
      return this.cachedCores;
    }
    this.cachedCores = CORE_SPECS.map((s) => {
      const binPath = this.findCoreBinary(s.core);
      return {
        core: s.core,
        displayName: s.displayName,
        installed: Boolean(binPath),
        version: binPath ? '已就绪' : undefined,
        binaryPath: binPath,
        supportedProtocols: s.supportedProtocols,
        downloadUrl: s.releaseUrl,
      };
    });
    return this.cachedCores;
  }

  /** 一键从 GitHub Releases 下载并解压 sing-box / mihomo / xray 内核二进制到 data/cores/ */
  async downloadCore(core: CoreType): Promise<{ ok: boolean; message: string; info?: CoreBinaryInfo }> {
    const spec = CORE_SPECS.find((s) => s.core === core);
    if (!spec) return { ok: false, message: `未知内核: ${core}` };
    if (!spec.releaseUrl.includes('api.github.com')) {
      return { ok: false, message: `请前往官方页面安装 ${spec.displayName}：${spec.releaseUrl}`, info: this.listCores().find((c) => c.core === core) };
    }

    try {
      this.appendLog(`正在查询 ${core} 最新版本...`);
      const relRes = await fetch(spec.releaseUrl, {
        headers: { 'User-Agent': 'OmniVPN-CoreDownloader' },
        signal: AbortSignal.timeout(15000),
      });
      if (!relRes.ok) throw new Error(`GitHub API HTTP ${relRes.status}`);
      const rel = (await relRes.json()) as { tag_name?: string; assets?: Array<{ name: string; browser_download_url: string }> };
      const assets = rel.assets || [];

      const osKey = process.platform === 'win32' ? 'windows' : process.platform === 'darwin' ? 'darwin' : 'linux';
      const archKey = process.arch === 'arm64' ? 'arm64' : 'amd64';
      const asset = assets.find((a) => {
        const n = a.name.toLowerCase();
        const matchOs = n.includes(osKey) || (osKey === 'windows' && n.includes('win64'));
        const matchArch = n.includes(archKey) || (archKey === 'amd64' && (n.includes('64') || n.includes('x86_64')));
        const matchExt = n.endsWith('.zip') || n.endsWith('.tar.gz') || n.endsWith('.gz');
        return matchOs && matchArch && matchExt && !n.includes('fips') && !n.includes('compatible');
      });
      if (!asset) {
        return { ok: false, message: `未匹配到 ${osKey}-${archKey} 预编译包，请手动放入 ${this.coresDir}` };
      }

      this.appendLog(`正在下载 ${asset.name}...`);
      const dlRes = await fetch(asset.browser_download_url, { signal: AbortSignal.timeout(60000) });
      if (!dlRes.ok) throw new Error(`下载失败 HTTP ${dlRes.status}`);
      const buf = Buffer.from(await dlRes.arrayBuffer());
      const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), `omnivpn-core-${core}-`));
      const archivePath = path.join(tmpDir, asset.name);
      fs.writeFileSync(archivePath, buf);

      const extractDir = path.join(tmpDir, 'out');
      fs.mkdirSync(extractDir, { recursive: true });
      if (asset.name.endsWith('.zip')) {
        if (process.platform === 'win32') {
          await execFileAsync('powershell.exe', ['-NoProfile', '-Command', `Expand-Archive -Path '${archivePath}' -DestinationPath '${extractDir}' -Force`]);
        } else {
          await execFileAsync('unzip', ['-o', archivePath, '-d', extractDir]);
        }
      } else if (asset.name.endsWith('.tar.gz')) {
        await execFileAsync('tar', ['-xzf', archivePath, '-C', extractDir]);
      }

      // 递归寻找解压后的目标可执行文件
      const findExe = (dir: string): string | null => {
        for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
          const full = path.join(dir, entry.name);
          if (entry.isDirectory()) {
            const sub = findExe(full);
            if (sub) return sub;
          } else if (spec.binNames.some((b) => entry.name.toLowerCase() === b.toLowerCase()) || entry.name.toLowerCase().startsWith(core)) {
            if (!entry.name.endsWith('.zip') && !entry.name.endsWith('.gz') && !entry.name.endsWith('.txt')) {
              return full;
            }
          }
        }
        return null;
      };

      const found = findExe(extractDir);
      if (found) {
        const targetBin = path.join(this.coresDir, spec.binNames[0]);
        fs.copyFileSync(found, targetBin);
        if (process.platform !== 'win32') fs.chmodSync(targetBin, 0o755);
        fs.rmSync(tmpDir, { recursive: true, force: true });
        this.cachedCores = null;
        this.appendLog(`${core} (${rel.tag_name || 'latest'}) 安装成功 -> ${targetBin}`);
        return { ok: true, message: `${core} ${rel.tag_name || ''} 已下载安装完成`, info: this.listCores(true).find((c) => c.core === core) };
      }
      fs.rmSync(tmpDir, { recursive: true, force: true });
      return { ok: false, message: `解压完成但未找到 ${spec.binNames[0]}，请手动放入 ${this.coresDir}` };
    } catch (err) {
      const msg = `下载 ${core} 失败：${err instanceof Error ? err.message : String(err)}`;
      this.appendLog(msg);
      return { ok: false, message: msg, info: this.listCores().find((c) => c.core === core) };
    }
  }

  /** 启动客户端代理内核与协议侧车插件 */
  async startClient(bundle: CompiledCoreBundle): Promise<{ ok: boolean; error?: string }> {
    this.stopProbeCore();
    await this.stopClient();

    // 1. 写出侧车插件配置并尝试启动（支持 json 与 yamabiko 的 toml 配置）
    for (const sc of bundle.sidecarPlugins) {
      const cfgExt = sc.configExt || 'json';
      const cfgFile = path.join(this.runtimeDir, `${sc.plugin}-${sc.localPort}.${cfgExt}`);
      fs.writeFileSync(cfgFile, sc.configContent, 'utf8');
      const localBin = path.join(this.coresDir, exe(sc.plugin));
      const pathDirs = (process.env.PATH || '').split(path.delimiter).filter(Boolean);
      const pathBin = pathDirs.map((d) => path.join(d, exe(sc.plugin))).find((p) => fs.existsSync(p));
      const pluginBin = fs.existsSync(localBin) ? localBin : pathBin;
      if (pluginBin) {
        const proc = spawn(pluginBin, sc.args, { cwd: this.runtimeDir, shell: false });
        this.wireLogs(`plugin:${sc.plugin}`, proc);
        this.sidecarProcs.push(proc);
      } else if (sc.plugin === 'yamabiko') {
        const msg = '未检测到 yamabiko 本地桥接核心（Tsubasa 协议，仅限非商业学习）。请前往「内核与同步」按需从官方仓库下载。';
        this.appendLog(msg);
        return { ok: false, error: msg };
      } else {
        this.appendLog(`提示：侧车插件 ${sc.plugin} 二进制未安装，已生成配置至 ${cfgFile}`);
      }
    }

    // 2. 写出主内核配置文件（零内置区域规则集重写）
    const ext = bundle.configFormat;
    const configPath = path.join(this.runtimeDir, `active-${bundle.primaryCore}.${ext}`);
    const finalConfigContent = bundle.configContent;
    fs.writeFileSync(configPath, finalConfigContent, 'utf8');

    const binPath = this.findCoreBinary(bundle.primaryCore);
    if (!binPath) {
      const msg = `已编译 ${bundle.primaryCore} 配置至 ${configPath}，但未检测到 ${bundle.primaryCore} 二进制。请前往「内核与同步」下载或指定本地路径。`;
      this.appendLog(msg);
      return { ok: false, error: msg };
    }

    let launchBinPath = binPath;
    if (bundle.primaryCore === 'sing-box' && process.platform === 'darwin') {
      let hasTunInbound = false;
      try {
        const parsedCfg = JSON.parse(finalConfigContent) as { inbounds?: Array<{ type?: string }> };
        hasTunInbound = Boolean(parsedCfg.inbounds?.some((i) => i.type === 'tun'));
      } catch { /* ignore */ }
      if (hasTunInbound) {
        const elevated = await this.ensureMacTunBinary(binPath);
        if (!elevated.ok) {
          this.appendLog(`ERROR: ${elevated.error}`);
          return { ok: false, error: elevated.error };
        }
        launchBinPath = elevated.binPath;
      }
    }

    const args =
      bundle.primaryCore === 'sing-box'
        ? ['run', '-c', configPath]
        : bundle.primaryCore === 'mihomo'
          ? ['-f', configPath]
          : bundle.primaryCore === 'xray'
            ? ['run', '-c', configPath]
            : bundle.primaryCore === 'openvpn'
              ? ['--config', configPath]
              : [configPath];

    this.lastClientErrLine = '';
    this.appendLog(`启动内核 ${bundle.primaryCore} (${launchBinPath})，配置文件：${configPath}`);
    if (process.platform !== 'win32' && launchBinPath === binPath) {
      try { fs.chmodSync(launchBinPath, 0o755); } catch { /* 只读目录忽略 */ }
    }
    const proc = spawn(launchBinPath, args, {
      cwd: this.runtimeDir,
      shell: false,
      env: { ...process.env, NO_COLOR: '1' },
    });
    this.wireLogs(bundle.primaryCore, proc, true);
    this.clientProc = proc;

    // 轮询校验内核真正就绪，避免 Wintun 等初始化滞后失败仍误报“已连接”
    let clashApiPort: number | null = null;
    if (bundle.primaryCore === 'sing-box' && bundle.configFormat === 'json') {
      try {
        const parsedCfg = JSON.parse(finalConfigContent) as {
          experimental?: { clash_api?: { external_controller?: string } };
        };
        const ctrl = parsedCfg.experimental?.clash_api?.external_controller;
        if (typeof ctrl === 'string') {
          const m = ctrl.match(/:(\d+)$/);
          if (m) clashApiPort = Number(m[1]);
        }
      } catch { /* ignore */ }
    }

    const formatExitError = (): string => {
      const raw = stripAnsi(this.lastClientErrLine).trim();
      if (process.platform === 'win32' && /access is denied|configure tun|wintun/i.test(raw)) {
        return 'Windows 开启 TUN 虚拟网卡需要管理员权限（请点击重试并允许管理员提权，或关闭 TUN 改用「系统代理」模式）。';
      }
      return raw || `内核 ${bundle.primaryCore} 启动后立即退出 (code=${proc.exitCode})`;
    };

    if (clashApiPort && clashApiPort > 0) {
      const deadline = Date.now() + 2500;
      let apiReady = false;
      while (Date.now() < deadline) {
        if (proc.exitCode !== null || proc.killed) break;
        try {
          const r = await fetch(`http://127.0.0.1:${clashApiPort}/version`, { signal: AbortSignal.timeout(300) });
          if (r.ok) {
            apiReady = true;
            break;
          }
        } catch { /* 等待启动 */ }
        await new Promise((r) => setTimeout(r, 80));
      }
      if (apiReady && proc.exitCode === null && !proc.killed) {
        await new Promise((r) => setTimeout(r, 120));
      }
    } else {
      const deadline = Date.now() + 800;
      while (Date.now() < deadline) {
        if (proc.exitCode !== null || proc.killed) break;
        await new Promise((r) => setTimeout(r, 100));
      }
    }

    if (proc.exitCode !== null || proc.killed) {
      const errMsg = formatExitError();
      this.appendLog(`ERROR: ${errMsg}`);
      this.clientProc = null;
      return { ok: false, error: errMsg };
    }
    return { ok: true };
  }

  /** 通过主核 Clash External Controller API 经由指定节点直测外网目标 URL（真代理测速） */
  async testProxyDelayViaClashApi(
    apiPort: number,
    nodeTag: string,
    testUrl: string,
    timeoutMs = 5000,
  ): Promise<{ latencyMs: number; error?: string }> {
    try {
      const url = `http://127.0.0.1:${apiPort}/proxies/${encodeURIComponent(nodeTag)}/delay?timeout=${timeoutMs}&url=${encodeURIComponent(testUrl)}`;
      const res = await fetch(url, { signal: AbortSignal.timeout(timeoutMs + 1500) });
      const data = (await res.json().catch(() => ({}))) as { delay?: number; message?: string };
      if (res.ok && typeof data.delay === 'number' && data.delay > 0) {
        return { latencyMs: data.delay };
      }
      const err = data.message || `HTTP ${res.status}`;
      return { latencyMs: -1, error: err };
    } catch (err) {
      return { latencyMs: -1, error: err instanceof Error ? err.message : String(err) };
    }
  }

  async stopClient(): Promise<void> {
    this.stopProbeCore();
    if (this.clientProc) {
      this.clientProc.kill();
      this.clientProc = null;
    }
    for (const p of this.sidecarProcs) {
      try { p.kill(); } catch { /* ignore */ }
    }
    this.sidecarProcs = [];
  }

  async stopAll(): Promise<void> {
    await this.stopClient();
  }

  /** 从主核 External Controller 查询真实活跃连接与流量 */
  async fetchClashApiConnections(apiPort: number): Promise<{
    connections: ActiveConnection[];
    traffic: Partial<TrafficSnapshot>;
  }> {
    try {
      const res = await fetch(`http://127.0.0.1:${apiPort}/connections`, { signal: AbortSignal.timeout(1500) });
      if (!res.ok) return { connections: [], traffic: {} };
      const data = (await res.json()) as {
        uploadTotal?: number;
        downloadTotal?: number;
        connections?: Array<{
          id: string;
          upload: number;
          download: number;
          start: string;
          chains: string[];
          rule: string;
          metadata?: { host?: string; destinationIP?: string; destinationPort?: string; network?: string; processPath?: string };
        }>;
      };

      const connections: ActiveConnection[] = (data.connections || []).map((c) => ({
        id: c.id,
        host: c.metadata?.host || c.metadata?.destinationIP || 'unknown',
        destinationIp: c.metadata?.destinationIP,
        port: Number(c.metadata?.destinationPort || 0),
        network: c.metadata?.network === 'udp' ? 'udp' : 'tcp',
        rule: c.rule || 'MATCH',
        chain: c.chains || [],
        processName: c.metadata?.processPath ? path.basename(c.metadata.processPath) : undefined,
        uploadBytes: c.upload || 0,
        downloadBytes: c.download || 0,
        startTime: Date.parse(c.start) || Date.now(),
      }));

      return {
        connections,
        traffic: {
          totalUpBytes: data.uploadTotal || 0,
          totalDownBytes: data.downloadTotal || 0,
          activeConnections: connections.length,
        },
      };
    } catch {
      return { connections: [], traffic: {} };
    }
  }

  private wireLogs(tag: string, proc: ChildProcess, isClient = false): void {
    proc.stdout?.on('data', (d: Buffer) => {
      for (const line of d.toString('utf8').split(/\r?\n/)) {
        const trimmed = stripAnsi(line).trim();
        if (!trimmed) continue;
        this.appendLog(`[${tag}] ${trimmed}`);
        if (isClient && /fatal|error/i.test(trimmed)) {
          this.lastClientErrLine = trimmed;
        }
      }
    });
    proc.stderr?.on('data', (d: Buffer) => {
      for (const line of d.toString('utf8').split(/\r?\n/)) {
        const trimmed = stripAnsi(line).trim();
        if (!trimmed) continue;
        this.appendLog(`[${tag}] ${trimmed}`);
        if (isClient) {
          this.lastClientErrLine = trimmed;
        }
        if (process.platform === 'win32' && /access is denied|operation not permitted|configure tun|wintun/i.test(trimmed)) {
          this.appendLog('[提示] Windows 下开启 TUN 虚拟网卡模式需要以管理员身份运行 OmniVPN。');
        } else if (process.platform === 'darwin' && /operation not permitted|configure tun|bad tun name/i.test(trimmed)) {
          this.appendLog('[提示] macOS 下开启 TUN 虚拟网卡需要管理员授权，否则请改用「系统代理」模式。');
        }
      }
    });
    proc.on('exit', (code) => {
      this.appendLog(`[${tag}] 进程已退出 (code=${code ?? 'null'})`);
      if (isClient && this.clientProc === proc) {
        this.clientProc = null;
        for (const cb of this.exitListeners) cb(code, stripAnsi(this.lastClientErrLine));
      }
    });
  }

  /** macOS TUN 模式一次性提权：将 sing-box 复制到可写目录并授予 root setuid，后续无需重复输入密码 */
  private async ensureMacTunBinary(binPath: string): Promise<{ ok: boolean; binPath: string; error?: string }> {
    if (process.platform !== 'darwin' || (typeof process.getuid === 'function' && process.getuid() === 0)) {
      return { ok: true, binPath };
    }
    const elevatedPath = path.join(this.coresDir, 'sing-box-tun');
    const isReady = (): boolean => {
      try {
        const srcStat = fs.statSync(binPath);
        const dstStat = fs.statSync(elevatedPath);
        return dstStat.size === srcStat.size && dstStat.uid === 0 && (dstStat.mode & 0o4000) !== 0;
      } catch {
        return false;
      }
    };
    if (isReady()) {
      return { ok: true, binPath: elevatedPath };
    }
    try {
      const escSh = (p: string) => `'${p.replace(/'/g, "'\\''")}'`;
      const cmd = `cp -f ${escSh(binPath)} ${escSh(elevatedPath)} && chown root:wheel ${escSh(elevatedPath)} && chmod 4755 ${escSh(elevatedPath)}`;
      const appleScript = `do shell script "${cmd.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}" with prompt "OmniVPN 需要一次管理员授权以启用 macOS TUN 虚拟网卡模式" with administrator privileges`;
      this.appendLog('macOS TUN 模式首次启用，正在请求系统管理员授权...');
      await execFileAsync('osascript', ['-e', appleScript], { timeout: 60000 });
      if (isReady()) {
        this.appendLog(`macOS TUN 提权核心已就绪：${elevatedPath}`);
        return { ok: true, binPath: elevatedPath };
      }
    } catch {
      // 用户取消或授权失败
    }
    return {
      ok: false,
      binPath,
      error: 'macOS 开启 TUN 虚拟网卡需要管理员授权（或请关闭 TUN，改用「系统代理」模式）',
    };
  }
}
