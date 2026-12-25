/**
 * 六端共享 UI 一键同步分发脚本
 * 将 packages/ui/dist 同步复制到：
 * 1. Windows / macOS / Linux 桌面端 (apps/desktop/dist-ui)
 * 2. Linux / NAS / Docker / OpenWrt 守护进程 (apps/linux-daemon/public)
 * 3. Android 原生工程 (apps/android/app/src/main/assets/web)
 * 4. iOS 原生工程 (apps/ios/OmniVPN/Resources/web)
 * 5. HarmonyOS NEXT 鸿蒙原生工程 (apps/harmonyos/entry/src/main/resources/rawfile/web)
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const sourceDist = path.join(rootDir, 'packages', 'ui', 'dist');

if (!fs.existsSync(path.join(sourceDist, 'index.html'))) {
  console.error('错误：未找到 packages/ui/dist/index.html，请先运行 npm run build:ui');
  process.exit(1);
}

const targets = [
  { platform: 'desktop (Windows / macOS / Linux)', dir: path.join(rootDir, 'apps', 'desktop', 'dist-ui') },
  { platform: 'linux-daemon (Linux / NAS / Docker / OpenWrt)', dir: path.join(rootDir, 'apps', 'linux-daemon', 'public') },
  { platform: 'android (Kotlin + VpnService)', dir: path.join(rootDir, 'apps', 'android', 'app', 'src', 'main', 'assets', 'web') },
  { platform: 'ios (SwiftUI + NEPacketTunnelProvider)', dir: path.join(rootDir, 'apps', 'ios', 'OmniVPN', 'Resources', 'web') },
  { platform: 'harmonyos (ArkTS + VpnExtensionAbility)', dir: path.join(rootDir, 'apps', 'harmonyos', 'entry', 'src', 'main', 'resources', 'rawfile', 'web') },
];

const indexHash = crypto
  .createHash('sha256')
  .update(fs.readFileSync(path.join(sourceDist, 'index.html')))
  .digest('hex')
  .slice(0, 12);

for (const t of targets) {
  fs.rmSync(t.dir, { recursive: true, force: true });
  fs.mkdirSync(path.dirname(t.dir), { recursive: true });
  fs.cpSync(sourceDist, t.dir, { recursive: true });
  console.log(`[同步完成] ${t.platform} -> ${path.relative(rootDir, t.dir)}`);
}

const manifest = {
  syncedAt: new Date().toISOString(),
  uiBuildHash: indexHash,
  platforms: targets.map((t) => ({
    platform: t.platform,
    targetDir: path.relative(rootDir, t.dir),
    status: 'synced',
  })),
};

fs.writeFileSync(
  path.join(rootDir, 'platform-sync-manifest.json'),
  JSON.stringify(manifest, null, 2),
  'utf8',
);

console.log(`全部 6 大平台宿主同步完成！构建哈希：${indexHash}`);
