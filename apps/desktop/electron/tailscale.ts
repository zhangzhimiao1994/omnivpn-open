/**
 * Tailscale 异地组网 CLI 控制器
 * 对接本机 tailscale 命令：查询设备拓扑、一键启停、切换 Exit Node、开启/关闭子网路由访问家庭 NAS
 */
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import { net, shell } from 'electron';
import type { TailscalePeer, TailscaleStatus } from '@omnivpn/core';

const execFileAsync = promisify(execFile);
const extraBinDirs: string[] = [];

export function registerTailscaleBinDir(dir: string): void {
  if (dir && !extraBinDirs.includes(dir)) {
    extraBinDirs.unshift(dir);
  }
}

function findTailscaleBin(): string | null {
  const exeName = process.platform === 'win32' ? 'tailscale.exe' : 'tailscale';
  const extraCandidates = extraBinDirs.map((d) => path.join(d, exeName));
  const candidates =
    process.platform === 'win32'
      ? [
          ...extraCandidates,
          'C:\\Program Files\\Tailscale\\tailscale.exe',
          'C:\\Program Files (x86)\\Tailscale\\tailscale.exe',
          'tailscale.exe',
        ]
      : process.platform === 'darwin'
        ? [
            ...extraCandidates,
            '/Applications/Tailscale.app/Contents/MacOS/Tailscale',
            '/opt/homebrew/bin/tailscale',
            '/usr/local/bin/tailscale',
            'tailscale',
          ]
        : [...extraCandidates, '/usr/bin/tailscale', '/usr/local/bin/tailscale', 'tailscale'];

  for (const c of candidates) {
    if (c.includes('/') || c.includes('\\')) {
      if (fs.existsSync(c)) return c;
    } else {
      return c;
    }
  }
  return null;
}

async function runTailscale(args: string[]): Promise<{ ok: boolean; stdout: string; stderr: string }> {
  const bin = findTailscaleBin();
  if (!bin) return { ok: false, stdout: '', stderr: '未检测到 Tailscale CLI' };
  try {
    const { stdout, stderr } = await execFileAsync(bin, args, { timeout: 10000, windowsHide: true });
    return { ok: true, stdout: stdout.trim(), stderr: stderr.trim() };
  } catch (err) {
    const e = err as { stdout?: string; stderr?: string; message?: string; code?: string };
    return {
      ok: false,
      stdout: e.stdout?.trim() || '',
      stderr: e.stderr?.trim() || e.message || '执行失败',
    };
  }
}

export async function getTailscaleStatus(): Promise<TailscaleStatus> {
  const res = await runTailscale(['status', '--json']);
  if (!res.ok) {
    const notInstalled = /ENOENT|not recognized|未检测到/i.test(res.stderr);
    return {
      installed: !notInstalled,
      running: false,
      backendState: notInstalled ? 'NotInstalled' : 'Stopped',
      peers: [],
      error: notInstalled
        ? '本机尚未安装 Tailscale，可点击下方「一键下载安装 Tailscale」，或直接使用免客户端 sing-box 原生 Tailscale 端点'
        : res.stderr,
    };
  }

  try {
    const data = JSON.parse(res.stdout) as {
      Version?: string;
      BackendState?: string;
      Self?: Record<string, unknown>;
      Peer?: Record<string, Record<string, unknown>>;
      ExitNodeStatus?: { ID?: string };
    };

    const mapPeer = (raw: Record<string, unknown>): TailscalePeer => ({
      id: String(raw.ID || raw.PublicKey || ''),
      hostName: String(raw.HostName || 'Unknown'),
      dnsName: String(raw.DNSName || '').replace(/\.$/, ''),
      tailscaleIps: Array.isArray(raw.TailscaleIPs) ? raw.TailscaleIPs.map(String) : [],
      os: String(raw.OS || ''),
      online: Boolean(raw.Online),
      exitNode: Boolean(raw.ExitNode),
      exitNodeOption: Boolean(raw.ExitNodeOption),
      relay: raw.Relay ? String(raw.Relay) : undefined,
      rxBytes: typeof raw.RxBytes === 'number' ? raw.RxBytes : undefined,
      txBytes: typeof raw.TxBytes === 'number' ? raw.TxBytes : undefined,
    });

    const self = data.Self ? mapPeer(data.Self) : undefined;
    const peers = data.Peer ? Object.values(data.Peer).map(mapPeer) : [];
    const currentExitNodeId =
      data.ExitNodeStatus?.ID || peers.find((p) => p.exitNode)?.id || undefined;

    return {
      installed: true,
      running: data.BackendState === 'Running',
      backendState: data.BackendState || 'Unknown',
      version: data.Version,
      self,
      peers,
      currentExitNodeId,
    };
  } catch (err) {
    return {
      installed: true,
      running: false,
      backendState: 'ParseError',
      peers: [],
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

export async function tailscaleToggle(up: boolean, authKey?: string): Promise<TailscaleStatus> {
  const args = up
    ? authKey?.trim()
      ? ['up', '--auth-key', authKey.trim()]
      : ['up']
    : ['down'];
  const r = await runTailscale(args);
  const status = await getTailscaleStatus();
  if (!r.ok && r.stderr) status.error = r.stderr;
  return status;
}

export async function tailscaleSetExitNode(exitNodeIp: string): Promise<TailscaleStatus> {
  const r = await runTailscale(['set', `--exit-node=${exitNodeIp.trim()}`]);
  const status = await getTailscaleStatus();
  if (!r.ok && r.stderr) status.error = r.stderr;
  return status;
}

export async function tailscaleSetAcceptRoutes(accept: boolean): Promise<TailscaleStatus> {
  const r = await runTailscale(['set', `--accept-routes=${accept ? 'true' : 'false'}`]);
  const status = await getTailscaleStatus();
  status.acceptRoutes = accept;
  if (!r.ok && r.stderr) status.error = r.stderr;
  return status;
}

export interface TailscaleInstallProgress {
  percent: number;
  downloadedBytes: number;
  totalBytes: number;
  stage: string;
}

async function smartFetch(url: string, timeoutMs: number): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    try {
      return await net.fetch(url, { signal: controller.signal });
    } catch {
      return await fetch(url, { signal: controller.signal });
    }
  } finally {
    clearTimeout(timer);
  }
}

/** 从 Tailscale 官方稳定版清单一键下载并拉起安装向导（Windows MSI / macOS PKG / Linux 静态包） */
export async function installTailscale(options: {
  downloadDir: string;
  binDir: string;
  onProgress?: (p: TailscaleInstallProgress) => void;
}): Promise<{
  ok: boolean;
  message: string;
  version?: string;
  filePath?: string;
  downloadUrl?: string;
}> {
  const { downloadDir, binDir, onProgress } = options;
  try {
    onProgress?.({ percent: 0, downloadedBytes: 0, totalBytes: 0, stage: '正在获取 Tailscale 官方最新版本清单...' });
    const metaRes = await smartFetch('https://pkgs.tailscale.com/stable/?mode=json', 15000);
    if (!metaRes.ok) {
      throw new Error(`拉取官方版本清单失败 (HTTP ${metaRes.status})`);
    }
    const meta = (await metaRes.json()) as {
      Version?: string;
      MSIs?: Record<string, string>;
      Exes?: string[];
      MacZips?: Record<string, string>;
      Tarballs?: Record<string, string>;
      MacZipsVersion?: string;
    };

    let filename = '';
    let version = meta.Version || '';
    if (process.platform === 'win32') {
      const archKey = process.arch === 'arm64' ? 'arm64' : process.arch === 'ia32' ? 'x86' : 'amd64';
      filename = meta.MSIs?.[archKey] || meta.MSIs?.amd64 || meta.Exes?.[0] || '';
    } else if (process.platform === 'darwin') {
      filename = meta.MacZips?.['universal-package'] || meta.MacZips?.universal || '';
      version = meta.MacZipsVersion || version;
    } else {
      const archKey = process.arch === 'arm64' ? 'arm64' : process.arch === 'arm' ? 'arm' : 'amd64';
      filename = meta.Tarballs?.[archKey] || meta.Tarballs?.amd64 || '';
    }

    if (!filename) {
      throw new Error(`未找到适配当前系统 (${process.platform}/${process.arch}) 的官方安装包`);
    }

    const downloadUrl = `https://pkgs.tailscale.com/stable/${filename}`;
    fs.mkdirSync(downloadDir, { recursive: true });
    const destFile = path.join(downloadDir, filename);
    const partFile = `${destFile}.part`;

    onProgress?.({ percent: 0, downloadedBytes: 0, totalBytes: 0, stage: `正在下载 ${filename}...` });
    const dlRes = await smartFetch(downloadUrl, 120000);
    if (!dlRes.ok || !dlRes.body) {
      throw new Error(`下载 Tailscale 安装包失败 (HTTP ${dlRes.status})`);
    }

    const totalBytes = Number(dlRes.headers.get('content-length') || 0);
    const reader = dlRes.body.getReader();
    const out = fs.createWriteStream(partFile);
    let downloadedBytes = 0;
    let lastEmitAt = 0;

    try {
      while (true) {
        const readPromise = reader.read();
        const chunkTimer = new Promise<never>((_, reject) =>
          setTimeout(() => reject(new Error('下载数据流超时，请检查网络后重试')), 20000),
        );
        const { done, value } = await Promise.race([readPromise, chunkTimer]);
        if (done) break;
        if (value) {
          out.write(Buffer.from(value));
          downloadedBytes += value.byteLength;
          const now = Date.now();
          if (now - lastEmitAt >= 180) {
            lastEmitAt = now;
            const percent = totalBytes > 0 ? Math.min(99, Math.round((downloadedBytes / totalBytes) * 100)) : 0;
            onProgress?.({ percent, downloadedBytes, totalBytes, stage: `正在下载 ${filename}` });
          }
        }
      }
      await new Promise<void>((resolve, reject) => {
        out.end((err?: Error | null) => (err ? reject(err) : resolve()));
      });
      if (fs.existsSync(destFile)) fs.unlinkSync(destFile);
      fs.renameSync(partFile, destFile);
    } catch (e) {
      out.destroy();
      try { if (fs.existsSync(partFile)) fs.unlinkSync(partFile); } catch { /* ignore */ }
      throw e;
    }

    onProgress?.({ percent: 100, downloadedBytes, totalBytes: totalBytes || downloadedBytes, stage: '下载完成，正在准备安装...' });

    if (process.platform === 'linux' && filename.endsWith('.tgz')) {
      fs.mkdirSync(binDir, { recursive: true });
      const tmpExtract = path.join(downloadDir, `ts-extract-${Date.now()}`);
      fs.mkdirSync(tmpExtract, { recursive: true });
      try {
        await execFileAsync('tar', ['-xzf', destFile, '-C', tmpExtract], { timeout: 30000 });
        const subDirs = fs.readdirSync(tmpExtract);
        const extractedRoot = subDirs.length === 1 && fs.statSync(path.join(tmpExtract, subDirs[0])).isDirectory()
          ? path.join(tmpExtract, subDirs[0])
          : tmpExtract;
        for (const binName of ['tailscale', 'tailscaled']) {
          const src = path.join(extractedRoot, binName);
          if (fs.existsSync(src)) {
            const dst = path.join(binDir, binName);
            fs.copyFileSync(src, dst);
            fs.chmodSync(dst, 0o755);
          }
        }
        registerTailscaleBinDir(binDir);
      } finally {
        fs.rmSync(tmpExtract, { recursive: true, force: true });
      }
      return {
        ok: true,
        version,
        filePath: path.join(binDir, 'tailscale'),
        downloadUrl,
        message: `已自动下载并解压 Tailscale v${version} CLI 至 ${binDir}（若尚未启动后台服务，可运行 sudo ${path.join(binDir, 'tailscaled')} &）`,
      };
    }

    const openErr = await shell.openPath(destFile);
    if (openErr) {
      shell.showItemInFolder(destFile);
      return {
        ok: true,
        version,
        filePath: destFile,
        downloadUrl,
        message: `已下载 Tailscale v${version} 到 ${destFile}，请在已打开的文件夹中双击安装`,
      };
    }
    return {
      ok: true,
      version,
      filePath: destFile,
      downloadUrl,
      message: `已下载 Tailscale v${version} 并自动拉起安装向导，完成安装后点击「刷新状态」即可使用`,
    };
  } catch (err) {
    return {
      ok: false,
      message: `下载安装 Tailscale 失败：${err instanceof Error ? err.message : String(err)}`,
    };
  }
}
