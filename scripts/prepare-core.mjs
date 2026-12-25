/**
 * OmniVPN Open 开源模块入口生成脚本
 * 本仓库为 100% 非商业开源版本，不含任何私有/商业模块。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');
const coreSrcDir = path.join(repoRoot, 'packages', 'core', 'src');
const activeModulesFile = path.join(coreSrcDir, 'active-modules.ts');

const activeTs = `/** 自动生成的纯开源模块入口（不含任何商业/私有核心） */
import type { CoreEditionInfo } from './security/index.js';

export * from './community/compilers.js';
export * from './community/smart.js';

export function getCoreEditionInfo(): CoreEditionInfo {
  return {
    edition: 'open',
    sealed: false,
    appId: 'com.omnivpn.open',
    protectedModules: [],
  };
}
`;

fs.writeFileSync(activeModulesFile, activeTs, 'utf8');
console.log('[prepare-core] 已生成纯开源模块入口 (edition=open)');
