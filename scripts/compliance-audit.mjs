/**
 * OmniVPN Open 自动化合规审计脚本
 * 检查仓库中是否存在禁止目录/文件或高风险商业/推广/解锁/绕过敏感词。
 * 注意：该脚本仅用于技术与文案卫生检查，不构成正式法律意见。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const ROOT = path.resolve(path.dirname(__filename), '..');

const FORBIDDEN_PATHS = [
  'packages/core/src/pro',
  'packages/core/src/cloud',
  'packages/core/src/hosting.ts',
  'packages/core/src/unlock.ts',
  'packages/ui/src/pages/VpsDeploy.tsx',
  'packages/ui/src/components/CloudProvisionPanel.tsx',
  'packages/ui/src/components/UnlockPosterModal.tsx',
  'apps/desktop/electron/ssh-deployer.ts',
  'docs/SELF_HOSTING.md',
  'docs/IOS_APP_STORE_REVIEW_GUIDE.md',
  'LICENSE-COMMERCIAL.md',
  'website/vps.html',
  'website/assets-pack.html',
  'growth',
  'pack',
  'appstore',
];

const FORBIDDEN_STRINGS = [
  'RackNerd',
  'CloudCone',
  '搬瓦工',
  'Bandwagon',
  '一键开鸡',
  '一键换 IP',
  'VPS_AFFILIATE',
  't.me/',
  '翻墙',
  '科学上网',
  'GFW',
  '送中',
  '8 平台解锁',
  '微信 0ms',
  'geosite-cn',
  'geoip-cn',
  'CHINA_BYPASS',
  'probeStreamingAndAiUnlock',
  '商业授权',
  'omnivpn-pro-core',
  'UnlockPoster',
  'VpsDeploy',
  'vps.xbuding.com',
];

const EXCLUDED_DIRS = new Set([
  '.git',
  'node_modules',
  'dist',
  'dist-ui',
  'dist-electron',
  'release',
  'build',
  '.tmp-test',
  'cores',
  'Frameworks',
  'public',
]);

const EXCLUDED_FILES = new Set([
  'scripts/compliance-audit.mjs',
  'COMPLIANCE.md',
  'CHANGELOG.md',
  'package-lock.json',
  '.env.local',
]);

const TEXT_EXTENSIONS = new Set([
  '.ts', '.tsx', '.js', '.mjs', '.cjs', '.json', '.md', '.html', '.css',
  '.yml', '.yaml', '.kt', '.swift', '.ets', '.xml', '.sh', '.toml', '.svg',
]);

const errors = [];

// 1. 检查禁止路径
for (const rel of FORBIDDEN_PATHS) {
  const abs = path.join(ROOT, rel);
  if (fs.existsSync(abs)) {
    errors.push(`[禁止路径存在] ${rel}`);
  }
}

// 2. 递归扫描文本文件中的禁用词
function walk(dir) {
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    const abs = path.join(dir, entry.name);
    const rel = path.relative(ROOT, abs).replace(/\\/g, '/');
    if (entry.isDirectory()) {
      if (EXCLUDED_DIRS.has(entry.name)) continue;
      if (rel.startsWith('apps/android/app/src/main/assets/web')) continue;
      if (rel.startsWith('apps/ios/OmniVPN/Resources/web')) continue;
      if (rel.startsWith('apps/harmonyos/entry/src/main/resources/rawfile/web')) continue;
      walk(abs);
      continue;
    }
    if (EXCLUDED_FILES.has(rel)) continue;
    const ext = path.extname(entry.name).toLowerCase();
    if (!TEXT_EXTENSIONS.has(ext) && entry.name !== '.gitignore') continue;

    let content;
    try {
      content = fs.readFileSync(abs, 'utf8');
    } catch {
      continue;
    }
    const lower = content.toLowerCase();
    for (const term of FORBIDDEN_STRINGS) {
      if (lower.includes(term.toLowerCase())) {
        const lines = content.split(/\r?\n/);
        const lineIdx = lines.findIndex((l) => l.toLowerCase().includes(term.toLowerCase()));
        errors.push(`[禁用词 "${term}"] ${rel}:${lineIdx + 1}`);
      }
    }
  }
}

walk(ROOT);

if (errors.length > 0) {
  console.error('合规审计未通过，发现以下问题：');
  for (const e of errors) console.error('  -', e);
  process.exit(1);
} else {
  console.log('✓ 合规审计通过：未发现禁止路径或高风险敏感词。');
}
