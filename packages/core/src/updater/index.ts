/**
 * 应用内 GitHub Releases 自动更新引擎（不跳转浏览器）
 * 支持版本比较、按平台自动匹配安装包资产、镜像前缀加速与可选私有仓库 Token
 */
import type { PlatformOS } from '../types/index.js';

export const APP_VERSION = '1.0.26';
/** 支持应用内 ~250KB UI 增量热更新（OTA）的最低原生壳版本基线 */
export const OTA_MIN_NATIVE_VERSION = '1.0.25';

export const DEFAULT_GITHUB_REPO = 'zhangzhimiao1994/omnivpn-open';
export const DEFAULT_GITHUB_MIRRORS: readonly string[] = [];

export interface UpdaterConfig {
  enabled: boolean;
  githubRepo: string;    // 如 zhangzhimiao1994/omnivpn-open
  mirrorPrefix?: string; // 可选用户自定义镜像前缀
  githubToken?: string;  // 私有仓库访问 Token，公开仓库留空即可
}

export interface GitHubReleaseAsset {
  name: string;
  browser_download_url: string;
  size: number;
}

export interface AppUpdateInfo {
  currentVersion: string;
  latestVersion: string;
  hasUpdate: boolean;
  releaseNotes: string;
  assetName?: string;
  downloadUrl?: string;
  assetSize?: number;
  publishedAt?: string;
  /** 本次推荐更新模式：ota-ui（~250KB 秒级免重装热更）或 full-installer（完整安装包） */
  updateMode?: 'ota-ui' | 'full-installer';
  otaAvailable?: boolean;
  otaBundleUrl?: string;
  otaBundleSize?: number;
  otaSha256?: string;
  minNativeVersion?: string;
  nativeVersion?: string;
  error?: string;
}

export interface UpdateDownloadProgress {
  percent: number;
  downloadedBytes: number;
  totalBytes: number;
  speedBytesPerSec?: number;
  stage?: string;
  route?: string;
}

/** Semver 版本号比较：a > b 返回 1，a < b 返回 -1，相等返回 0 */
export function compareSemver(a: string, b: string): number {
  const pa = a.trim().replace(/^v/i, '').split(/[.-]/).map((n) => Number.parseInt(n, 10) || 0);
  const pb = b.trim().replace(/^v/i, '').split(/[.-]/).map((n) => Number.parseInt(n, 10) || 0);
  const len = Math.max(pa.length, pb.length, 3);
  for (let i = 0; i < len; i++) {
    const va = pa[i] || 0;
    const vb = pb[i] || 0;
    if (va > vb) return 1;
    if (va < vb) return -1;
  }
  return 0;
}

/** 按当前平台与 CPU 架构从 Release 资产列表中挑出最匹配的安装包 */
export function selectReleaseAssetForPlatform(
  assets: GitHubReleaseAsset[],
  platform: PlatformOS,
  arch: 'arm64' | 'x64' = 'x64',
): GitHubReleaseAsset | undefined {
  const lower = (s: string) => s.toLowerCase();
  if (platform === 'android') {
    if (arch === 'arm64') {
      return (
        assets.find((a) => lower(a.name).includes('arm64') && lower(a.name).endsWith('.apk')) ||
        assets.find((a) => lower(a.name).endsWith('.apk'))
      );
    }
    return (
      assets.find(
        (a) =>
          lower(a.name).endsWith('.apk') &&
          !lower(a.name).includes('arm64') &&
          !lower(a.name).includes('armeabi') &&
          !lower(a.name).includes('x86'),
      ) || assets.find((a) => lower(a.name).endsWith('.apk'))
    );
  }
  if (platform === 'windows') {
    return (
      assets.find((a) => lower(a.name).includes('setup') && lower(a.name).endsWith('.exe')) ||
      assets.find((a) => lower(a.name).endsWith('.exe'))
    );
  }
  if (platform === 'macos') {
    return (
      assets.find((a) => lower(a.name).includes(arch) && lower(a.name).endsWith('.dmg')) ||
      assets.find((a) => lower(a.name).endsWith('.dmg'))
    );
  }
  if (platform === 'linux') {
    return (
      assets.find((a) => lower(a.name).endsWith('.appimage')) ||
      assets.find((a) => lower(a.name).endsWith('.deb'))
    );
  }
  if (platform === 'ios') {
    return (
      assets.find((a) => lower(a.name).endsWith('.ipa') && !lower(a.name).includes('unsigned')) ||
      assets.find((a) => lower(a.name).endsWith('.ipa'))
    );
  }
  return undefined;
}

/** 拼接可选镜像加速前缀 */
export function buildUpdateDownloadUrl(rawUrl: string, mirrorPrefix?: string): string {
  const prefix = (mirrorPrefix || '').trim();
  if (!prefix) return rawUrl;
  return `${prefix.replace(/\/$/, '')}/${rawUrl}`;
}

/** 生成按优先级排序的多线路更新候选地址（自定义镜像 / GitHub 直连 / 内置加速镜像） */
export function buildUpdateCandidateUrls(
  rawUrl: string,
  mirrorPrefix?: string,
): Array<{ url: string; label: string; isMirror: boolean }> {
  const trimmed = rawUrl.trim();
  const candidates: Array<{ url: string; label: string; isMirror: boolean }> = [];
  const seen = new Set<string>();
  const add = (url: string, label: string, isMirror: boolean) => {
    if (!url || seen.has(url)) return;
    seen.add(url);
    candidates.push({ url, label, isMirror });
  };

  const ghIdx = trimmed.indexOf('https://github.com/');
  const pureGithubUrl = ghIdx >= 0 ? trimmed.slice(ghIdx) : '';
  const prefix = (mirrorPrefix || '').trim();

  if (prefix) {
    const withPrefix = trimmed.startsWith(prefix.replace(/\/$/, ''))
      ? trimmed
      : buildUpdateDownloadUrl(pureGithubUrl || trimmed, prefix);
    add(withPrefix, '自定义镜像', true);
  }

  add(pureGithubUrl || trimmed, 'GitHub 直连', false);

  if (pureGithubUrl) {
    for (const mirror of DEFAULT_GITHUB_MIRRORS) {
      let host: string = mirror;
      try {
        host = new URL(mirror).hostname;
      } catch { /* ignore */ }
      add(`${mirror.replace(/\/$/, '')}/${pureGithubUrl}`, `加速镜像 ${host}`, true);
    }
  }

  return candidates;
}

/** 从 Release 说明中解析可选 OTA 元信息注释：<!-- ota:minNative=1.0.25;sha256=... --> */
export function parseOtaMetadataFromNotes(notes: string): { minNativeVersion?: string; sha256?: string } {
  const m = String(notes || '').match(/<!--\s*ota:([^>]+?)-->/i);
  if (!m) return {};
  const body = m[1];
  const minMatch = body.match(/minNative\s*=\s*([0-9]+(?:\.[0-9]+){1,3})/i);
  const shaMatch = body.match(/sha256\s*=\s*([a-fA-F0-9]{64})/i);
  return {
    minNativeVersion: minMatch?.[1],
    sha256: shaMatch?.[1]?.toLowerCase(),
  };
}

/** 解析 GitHub Releases API JSON 为标准 AppUpdateInfo（自动判断是否可走 ~250KB OTA 极速热更新） */
export function parseGitHubReleaseToUpdateInfo(params: {
  releaseJson: {
    tag_name?: string;
    body?: string;
    published_at?: string;
    assets?: GitHubReleaseAsset[];
  };
  currentVersion?: string;
  nativeVersion?: string;
  platform: PlatformOS;
  arch?: 'arm64' | 'x64';
  mirrorPrefix?: string;
}): AppUpdateInfo {
  const currentVersion = (params.currentVersion || APP_VERSION).replace(/^v/i, '');
  const nativeVersion = (params.nativeVersion || currentVersion).replace(/^v/i, '');
  const latestVersion = (params.releaseJson.tag_name || currentVersion).replace(/^v/i, '');
  const assets = params.releaseJson.assets || [];
  const asset = selectReleaseAssetForPlatform(assets, params.platform, params.arch);
  const hasUpdate = compareSemver(latestVersion, currentVersion) > 0;

  const otaAsset = assets.find((a) => a.name.toLowerCase() === 'omnivpn-web-ui.zip');
  const otaMeta = parseOtaMetadataFromNotes(params.releaseJson.body || '');
  const minNativeVersion = otaMeta.minNativeVersion || OTA_MIN_NATIVE_VERSION;
  const otaAvailable =
    hasUpdate &&
    params.platform !== 'ios' &&
    Boolean(otaAsset) &&
    compareSemver(nativeVersion, minNativeVersion) >= 0;

  return {
    currentVersion,
    nativeVersion,
    latestVersion,
    hasUpdate,
    releaseNotes: params.releaseJson.body || '',
    assetName: asset?.name,
    downloadUrl: asset ? buildUpdateDownloadUrl(asset.browser_download_url, params.mirrorPrefix) : undefined,
    assetSize: asset?.size,
    publishedAt: params.releaseJson.published_at,
    updateMode: otaAvailable ? 'ota-ui' : 'full-installer',
    otaAvailable,
    otaBundleUrl: otaAsset ? buildUpdateDownloadUrl(otaAsset.browser_download_url, params.mirrorPrefix) : undefined,
    otaBundleSize: otaAsset?.size,
    otaSha256: otaMeta.sha256,
    minNativeVersion,
  };
}
