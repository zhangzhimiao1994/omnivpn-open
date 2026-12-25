/**
 * electron-builder afterPack 钩子：
 * - 配置 MAC_SIGN_IDENTITY（Developer ID Application）时：按苹果官方公证要求从内到外逐层签名
 *   （所有 Mach-O 二进制/dylib/sing-box/chrome_crashpad_handler/ShipIt -> .framework -> Helper .app -> 外层 .app），
 *   全部启用 Hardened Runtime (--options runtime) 与安全时间戳 (--timestamp)
 * - 未配置时：回退为深度 ad-hoc 签名
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

function isMachO(filePath) {
  try {
    const out = execFileSync('file', ['-b', filePath], { encoding: 'utf8' });
    return out.includes('Mach-O');
  } catch {
    return false;
  }
}

function collectTargets(rootDir) {
  const binaries = [];
  const frameworks = [];
  const nestedApps = [];

  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (entry.isSymbolicLink()) continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full);
        if (entry.name.endsWith('.framework')) {
          frameworks.push(full);
        } else if (entry.name.endsWith('.app')) {
          nestedApps.push(full);
        }
      } else if (entry.isFile()) {
        if (isMachO(full)) {
          binaries.push(full);
        }
      }
    }
  };

  walk(rootDir);
  const byDepthDesc = (a, b) => b.split(path.sep).length - a.split(path.sep).length;
  binaries.sort(byDepthDesc);
  frameworks.sort(byDepthDesc);
  nestedApps.sort(byDepthDesc);
  return { binaries, frameworks, nestedApps };
}

function signItem(targetPath, identity, entitlements) {
  execFileSync(
    'codesign',
    [
      '--force',
      '--timestamp',
      '--options',
      'runtime',
      '--entitlements',
      entitlements,
      '--sign',
      identity,
      targetPath,
    ],
    { stdio: 'inherit' },
  );
}

export default async function afterPack(context) {
  if (context.electronPlatformName !== 'darwin') return;
  const appName = `${context.packager.appInfo.productFilename}.app`;
  const appPath = path.join(context.appOutDir, appName);
  if (!fs.existsSync(appPath)) return;

  const identity = (process.env.MAC_SIGN_IDENTITY || '').trim();
  const entitlements = path.join(__dirname, 'entitlements.mac.plist');

  if (identity) {
    console.log(`[afterPack] 使用 Developer ID 从内到外逐层正式签名: ${identity}`);
    const contentsDir = path.join(appPath, 'Contents');
    const { binaries, frameworks, nestedApps } = collectTargets(contentsDir);
    console.log(`[afterPack] 扫描到 ${binaries.length} 个 Mach-O 二进制, ${frameworks.length} 个 Framework, ${nestedApps.length} 个嵌套 Helper App`);

    for (const bin of binaries) signItem(bin, identity, entitlements);
    for (const fw of frameworks) signItem(fw, identity, entitlements);
    for (const subApp of nestedApps) signItem(subApp, identity, entitlements);
    signItem(appPath, identity, entitlements);

    execFileSync('codesign', ['--verify', '--deep', '--strict', '--verbose=2', appPath], {
      stdio: 'inherit',
    });
    return;
  }

  console.log(`[afterPack] 未配置 MAC_SIGN_IDENTITY，对 macOS 应用包执行深度 ad-hoc 签名: ${appPath}`);
  execFileSync('codesign', ['--force', '--deep', '--sign', '-', appPath], {
    stdio: 'inherit',
  });
}
