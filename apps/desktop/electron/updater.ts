/**
 * 桌面端应用内 GitHub 自动更新器（零浏览器跳转）
 * 优先走 Electron net.fetch（自动跟随系统代理），并内置多线路镜像自动回退、实时速率与取消下载
 */
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { app, net, shell } from 'electron';
import {
  APP_VERSION,
  buildUpdateCandidateUrls,
  compareSemver,
  parseGitHubReleaseToUpdateInfo,
} from '@omnivpn/core';
import type {
  AppUpdateInfo,
  PlatformOS,
  UpdateDownloadProgress,
  UpdaterConfig,
} from '@omnivpn/core';

let activeAbortController: AbortController | null = null;

export function cancelDesktopUpdateDownload(): void {
  if (activeAbortController) {
    activeAbortController.abort();
    activeAbortController = null;
  }
}

async function fetchWithSystemProxy(
  url: string,
  init: RequestInit,
): Promise<Response> {
  try {
    return await net.fetch(url, init);
  } catch (err) {
    if (init.signal?.aborted) throw err;
    return await fetch(url, init);
  }
}

export interface DesktopOtaMeta {
  uiVersion: string;
  nativeVersion: string;
  sha256?: string;
  installedAt: number;
}

/** 读取当前已安装的有效 OTA UI 热更新状态；若原生整包已更新至更高/同等版本则自动清理旧 OTA */
export function getDesktopOtaState(
  userDataDir: string,
  nativeVersion: string,
): { uiVersion: string; indexPath: string } | null {
  try {
    const otaRoot = path.join(userDataDir, 'ota-ui');
    const metaPath = path.join(otaRoot, 'meta.json');
    const indexPath = path.join(otaRoot, 'current', 'index.html');
    if (!fs.existsSync(metaPath) || !fs.existsSync(indexPath)) return null;
    const meta = JSON.parse(fs.readFileSync(metaPath, 'utf8')) as DesktopOtaMeta;
    if (!meta?.uiVersion) return null;
    if (compareSemver(meta.uiVersion, nativeVersion) <= 0) {
      // 用户已升级到更高/相同版本的整包，自动清理旧热更新目录
      fs.rmSync(otaRoot, { recursive: true, force: true });
      return null;
    }
    return { uiVersion: meta.uiVersion, indexPath };
  } catch {
    return null;
  }
}

/** 清理桌面端 OTA 热更新目录（用于异常回滚兜底） */
export function clearDesktopOta(userDataDir: string): void {
  try {
    fs.rmSync(path.join(userDataDir, 'ota-ui'), { recursive: true, force: true });
  } catch { /* ignore */ }
}

/** 纯 Node 零依赖安全 ZIP 解压器（支持 Stored 0 / Deflate 8，内置防 Zip-Slip 路径穿越检查） */
function extractZipSafe(zipBuf: Buffer, destDir: string): number {
  const eocdSig = 0x06054b50;
  let eocdOffset = -1;
  const minPos = Math.max(0, zipBuf.length - 65557);
  for (let i = zipBuf.length - 22; i >= minPos; i--) {
    if (zipBuf.readUInt32LE(i) === eocdSig) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset < 0) throw new Error('无效的 ZIP 压缩包（未找到 EOCD）');

  const totalEntries = zipBuf.readUInt16LE(eocdOffset + 10);
  const cdOffset = zipBuf.readUInt32LE(eocdOffset + 16);
  const destRoot = path.resolve(destDir);
  fs.mkdirSync(destRoot, { recursive: true });

  let ptr = cdOffset;
  let extracted = 0;
  for (let i = 0; i < totalEntries; i++) {
    if (ptr + 46 > zipBuf.length || zipBuf.readUInt32LE(ptr) !== 0x02014b50) {
      throw new Error('ZIP 中央目录损坏');
    }
    const method = zipBuf.readUInt16LE(ptr + 10);
    const compSize = zipBuf.readUInt32LE(ptr + 20);
    const nameLen = zipBuf.readUInt16LE(ptr + 28);
    const extraLen = zipBuf.readUInt16LE(ptr + 30);
    const commentLen = zipBuf.readUInt16LE(ptr + 32);
    const localHeaderOffset = zipBuf.readUInt32LE(ptr + 42);
    const entryName = zipBuf.subarray(ptr + 46, ptr + 46 + nameLen).toString('utf8');
    ptr += 46 + nameLen + extraLen + commentLen;

    if (!entryName || entryName.endsWith('/')) continue;
    const normalizedRel = entryName.replace(/\\/g, '/').replace(/^\/+/, '');
    const targetPath = path.resolve(destRoot, normalizedRel);
    if (!targetPath.startsWith(destRoot + path.sep)) {
      throw new Error(`安全拦截：ZIP 包含非法路径 ${entryName}`);
    }

    if (localHeaderOffset + 30 > zipBuf.length || zipBuf.readUInt32LE(localHeaderOffset) !== 0x04034b50) {
      throw new Error(`ZIP 条目头损坏：${entryName}`);
    }
    const lNameLen = zipBuf.readUInt16LE(localHeaderOffset + 26);
    const lExtraLen = zipBuf.readUInt16LE(localHeaderOffset + 28);
    const dataStart = localHeaderOffset + 30 + lNameLen + lExtraLen;
    const compData = zipBuf.subarray(dataStart, dataStart + compSize);

    let fileData: Buffer;
    if (method === 0) {
      fileData = compData;
    } else if (method === 8) {
      fileData = zlib.inflateRawSync(compData);
    } else {
      throw new Error(`不支持的 ZIP 压缩方式：${method}`);
    }

    fs.mkdirSync(path.dirname(targetPath), { recursive: true });
    fs.writeFileSync(targetPath, fileData);
    extracted++;
  }
  return extracted;
}

export async function checkDesktopUpdate(
  config: UpdaterConfig,
  platform: PlatformOS,
): Promise<AppUpdateInfo> {
  const nativeVersion = app.isPackaged ? app.getVersion() : APP_VERSION;
  const otaState = getDesktopOtaState(app.getPath('userData'), nativeVersion);
  const currentVersion = otaState?.uiVersion || nativeVersion;
  const repo = (config.githubRepo || 'zhangzhimiao1994/omnivpn').trim();
  const apiUrl = `https://api.github.com/repos/${repo}/releases/latest`;
  const headers: Record<string, string> = {
    'User-Agent': 'OmniVPN-Updater/1.0.9',
    Accept: 'application/vnd.github+json',
  };
  if (config.githubToken?.trim()) {
    headers.Authorization = `Bearer ${config.githubToken.trim()}`;
  }

  try {
    const res = await fetchWithSystemProxy(apiUrl, {
      headers,
      signal: AbortSignal.timeout(12000),
    });
    if (!res.ok) {
      const hint = res.status === 404 ? '（若仓库为私有，请填写 GitHub Token；公开仓库无需填写）' : '';
      return {
        currentVersion,
        latestVersion: currentVersion,
        hasUpdate: false,
        releaseNotes: '',
        error: `检查更新失败: HTTP ${res.status}${hint}`,
      };
    }
    const releaseJson = (await res.json()) as {
      tag_name?: string;
      body?: string;
      published_at?: string;
      assets?: Array<{ name: string; browser_download_url: string; size: number }>;
    };
    const arch = process.arch === 'arm64' ? 'arm64' : 'x64';
    return parseGitHubReleaseToUpdateInfo({
      releaseJson,
      currentVersion,
      nativeVersion,
      platform,
      arch,
      mirrorPrefix: config.mirrorPrefix,
    });
  } catch (err) {
    return {
      currentVersion,
      latestVersion: currentVersion,
      hasUpdate: false,
      releaseNotes: '',
      error: `检查更新异常: ${err instanceof Error ? err.message : String(err)}`,
    };
  }
}

export async function downloadAndInstallDesktopUpdate(params: {
  info: AppUpdateInfo;
  config: UpdaterConfig;
  onProgress?: (p: UpdateDownloadProgress) => void;
  onInstallerLaunched?: () => void;
  onOtaApplied?: (indexPath: string, version: string) => void;
}): Promise<{ ok: boolean; message: string }> {
  const { info, config, onProgress, onInstallerLaunched, onOtaApplied } = params;
  const useOta = info.updateMode === 'ota-ui' && Boolean(info.otaBundleUrl);
  const effectiveUrl = useOta ? info.otaBundleUrl : info.downloadUrl;
  const effectiveName = useOta ? 'omnivpn-web-ui.zip' : info.assetName;
  const effectiveSize = useOta ? info.otaBundleSize || 0 : info.assetSize || 0;

  if (!effectiveUrl || !effectiveName) {
    return { ok: false, message: '当前 Release 中未找到适配本系统的更新包' };
  }

  cancelDesktopUpdateDownload();
  const controller = new AbortController();
  activeAbortController = controller;

  const updateDir = path.join(os.tmpdir(), 'omnivpn-updates');
  fs.mkdirSync(updateDir, { recursive: true });
  const safeName = effectiveName.replace(/[^a-zA-Z0-9._-]/g, '_');
  const targetFile = path.join(updateDir, safeName);
  const tmpFile = `${targetFile}.tmp`;

  const candidates = buildUpdateCandidateUrls(effectiveUrl, config.mirrorPrefix);
  let lastErr = '网络连接失败';

  try {
    for (let i = 0; i < candidates.length; i++) {
      const cand = candidates[i];
      if (!cand || controller.signal.aborted) break;
      try {
        onProgress?.({
          percent: 0,
          downloadedBytes: 0,
          totalBytes: info.assetSize || 0,
          speedBytesPerSec: 0,
          stage: `正在通过 ${cand.label} 连接...`,
          route: cand.label,
        });

        const headers: Record<string, string> = { 'User-Agent': 'OmniVPN-Updater/1.0.9' };
        if (config.githubToken?.trim() && !cand.isMirror) {
          headers.Authorization = `Bearer ${config.githubToken.trim()}`;
        }

        const connectTimeout = setTimeout(() => controller.abort(), 15000);
        let res: Response;
        try {
          res = await fetchWithSystemProxy(cand.url, {
            headers,
            signal: controller.signal,
          });
        } finally {
          clearTimeout(connectTimeout);
        }
        if (!res.ok || !res.body) {
          throw new Error(`HTTP ${res.status}`);
        }
        const contentType = (res.headers.get('content-type') || '').toLowerCase();
        if (contentType.includes('text/html')) {
          throw new Error('返回了网页而非安装包');
        }

        const contentLen = Number(res.headers.get('content-length') || 0);
        const totalBytes = contentLen > 0 ? contentLen : effectiveSize;
        if (fs.existsSync(tmpFile)) fs.unlinkSync(tmpFile);

        const fileStream = fs.createWriteStream(tmpFile);
        const reader = res.body.getReader();
        let downloadedBytes = 0;
        let lastPct = -1;
        let lastEmitMs = 0;
        let lastSpeedBytes = 0;
        let lastSpeedMs = Date.now();
        let speedBytesPerSec = 0;

        const readWithTimeout = (timeoutMs: number) =>
          new Promise<ReadableStreamReadResult<Uint8Array>>((resolve, reject) => {
            const t = setTimeout(() => reject(new Error('下载卡顿超时，正在切换更快线路')), timeoutMs);
            reader.read().then(
              (r) => {
                clearTimeout(t);
                resolve(r);
              },
              (e) => {
                clearTimeout(t);
                reject(e);
              },
            );
          });

        try {
          while (true) {
            if (controller.signal.aborted) {
              await reader.cancel().catch(() => {});
              throw new Error('用户已取消下载');
            }
            const { done, value } = await readWithTimeout(12000);
            if (done) break;
            if (value) {
              fileStream.write(Buffer.from(value));
              downloadedBytes += value.byteLength;
              const now = Date.now();
              const percent = totalBytes > 0 ? Math.min(99, Math.round((downloadedBytes * 100) / totalBytes)) : 0;
              if (percent !== lastPct || now - lastEmitMs >= 250) {
                const dt = Math.max(1, now - lastSpeedMs);
                if (dt >= 250) {
                  speedBytesPerSec = Math.round(((downloadedBytes - lastSpeedBytes) * 1000) / dt);
                  lastSpeedBytes = downloadedBytes;
                  lastSpeedMs = now;
                }
                lastPct = percent;
                lastEmitMs = now;
                onProgress?.({
                  percent,
                  downloadedBytes,
                  totalBytes,
                  speedBytesPerSec,
                  stage: `正在通过 ${cand.label} 下载`,
                  route: cand.label,
                });
              }
            }
          }
          await new Promise<void>((resolve, reject) => {
            fileStream.on('error', reject);
            fileStream.end(() => resolve());
          });
        } catch (streamErr) {
          fileStream.destroy();
          throw streamErr;
        }

        const minBytes = useOta ? 10_000 : 100_000;
        if (downloadedBytes < minBytes) {
          throw new Error(`更新包体积异常（仅 ${downloadedBytes} 字节）`);
        }
        if (contentLen > 0 && downloadedBytes < contentLen * 0.95) {
          throw new Error(`下载不完整（${downloadedBytes} / ${contentLen}）`);
        }

        if (fs.existsSync(targetFile)) fs.unlinkSync(targetFile);
        fs.renameSync(tmpFile, targetFile);

        // 分支 A：~250KB UI 极速热更新（校验 SHA-256 -> 安全解压 -> 原子切换 -> 0.5 秒无感热刷新）
        if (useOta) {
          const zipBuf = fs.readFileSync(targetFile);
          const actualSha = crypto.createHash('sha256').update(zipBuf).digest('hex');
          if (info.otaSha256 && actualSha.toLowerCase() !== info.otaSha256.toLowerCase()) {
            throw new Error(`热更新包校验失败（SHA-256 不匹配）`);
          }
          onProgress?.({
            percent: 99,
            downloadedBytes,
            totalBytes: totalBytes || downloadedBytes,
            speedBytesPerSec: 0,
            stage: '校验通过，正在无感应用热更新...',
            route: cand.label,
          });
          const otaRoot = path.join(app.getPath('userData'), 'ota-ui');
          const stagingDir = path.join(otaRoot, 'staging');
          const currentDir = path.join(otaRoot, 'current');
          const backupDir = path.join(otaRoot, 'backup');
          fs.rmSync(stagingDir, { recursive: true, force: true });
          extractZipSafe(zipBuf, stagingDir);
          if (!fs.existsSync(path.join(stagingDir, 'index.html'))) {
            fs.rmSync(stagingDir, { recursive: true, force: true });
            throw new Error('热更新包缺少 index.html，已中止应用');
          }
          fs.rmSync(backupDir, { recursive: true, force: true });
          if (fs.existsSync(currentDir)) fs.renameSync(currentDir, backupDir);
          fs.renameSync(stagingDir, currentDir);
          fs.rmSync(backupDir, { recursive: true, force: true });
          const nativeVer = app.isPackaged ? app.getVersion() : APP_VERSION;
          const meta: DesktopOtaMeta = {
            uiVersion: info.latestVersion,
            nativeVersion: nativeVer,
            sha256: actualSha,
            installedAt: Date.now(),
          };
          fs.writeFileSync(path.join(otaRoot, 'meta.json'), JSON.stringify(meta, null, 2), 'utf8');
          onProgress?.({
            percent: 100,
            downloadedBytes,
            totalBytes: totalBytes || downloadedBytes,
            speedBytesPerSec: 0,
            stage: `热更新 v${info.latestVersion} 已就绪，正在刷新界面...`,
            route: cand.label,
          });
          onOtaApplied?.(path.join(currentDir, 'index.html'), info.latestVersion);
          return { ok: true, message: `已完成极速热更新 v${info.latestVersion}（免重装，VPN 不断线）` };
        }

        // 分支 B：完整安装包更新（Windows NSIS 安装包走 /S 静默免向导覆盖升级 + 自动重启）
        const isWinNsisSetup = process.platform === 'win32' && /setup.*\.exe$/i.test(safeName);
        onProgress?.({
          percent: 100,
          downloadedBytes,
          totalBytes: totalBytes || downloadedBytes,
          speedBytesPerSec: 0,
          stage: isWinNsisSetup ? '下载完成，正在静默覆盖升级并自动重启...' : '下载完成，正在拉起安装程序...',
          route: cand.label,
        });

        if (isWinNsisSetup) {
          const currentExe = process.execPath;
          const cmd = `timeout /t 2 /nobreak >nul && "${targetFile}" /S && start "" "${currentExe}"`;
          const child = spawn('cmd.exe', ['/d', '/s', '/c', cmd], {
            detached: true,
            stdio: 'ignore',
            windowsHide: true,
          });
          child.unref();
          onInstallerLaunched?.();
          return { ok: true, message: `已启动静默覆盖升级 v${info.latestVersion}（无需点击向导，完成后将自动重启）` };
        }

        if (process.platform === 'linux') {
          try { fs.chmodSync(targetFile, 0o755); } catch { /* ignore */ }
        }

        // 其他平台或便携版：直接在本地拉起安装程序/安装包，绝不打开浏览器跳转 GitHub
        const openErr = await shell.openPath(targetFile);
        if (openErr) {
          return { ok: false, message: `安装包已下载至 ${targetFile}，但自动拉起失败：${openErr}` };
        }
        onInstallerLaunched?.();
        return { ok: true, message: `已下载并启动新版安装程序：${safeName}` };
      } catch (err) {
        try { if (fs.existsSync(tmpFile)) fs.unlinkSync(tmpFile); } catch { /* ignore */ }
        if (controller.signal.aborted) {
          return { ok: false, message: '已取消下载' };
        }
        lastErr = `${cand.label}: ${err instanceof Error ? err.message : String(err)}`;
        if (i + 1 < candidates.length) {
          onProgress?.({
            percent: 0,
            downloadedBytes: 0,
            totalBytes: info.assetSize || 0,
            speedBytesPerSec: 0,
            stage: `${cand.label}失败，正在自动切换下一线路...`,
            route: cand.label,
          });
        }
      }
    }

    if (controller.signal.aborted) {
      return { ok: false, message: '已取消下载' };
    }
    return {
      ok: false,
      message: `所有线路均下载失败（${lastErr}）。建议先连接 VPN 或在下方填写镜像前缀后重试`,
    };
  } finally {
    if (activeAbortController === controller) {
      activeAbortController = null;
    }
  }
}
