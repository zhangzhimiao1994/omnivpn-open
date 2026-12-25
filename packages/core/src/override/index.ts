/**
 * JavaScript 配置覆写脚本引擎（兼容 Clash Verge Rev / Mihomo Party 思路）
 * 允许用户编写 JS 函数动态修改编译后的 sing-box JSON 或 Mihomo YAML 配置
 */
import yaml from 'js-yaml';
import type { OverrideScript, UnifiedNode } from '../types/index.js';

export const DEFAULT_OVERRIDE_TEMPLATE = `// config 为当前内核配置对象（sing-box JSON 或 Mihomo YAML 对象），nodes 为当前节点列表
// 修改后返回 config 即可生效
if (config && config.log) {
  config.log.level = 'info';
}
return config;
`;

export function applyOverrideScriptsToConfig(
  configContent: string,
  format: 'json' | 'yaml' | 'conf' | 'ovpn',
  nodes: UnifiedNode[],
  scripts: OverrideScript[] = [],
): { configContent: string; warnings: string[] } {
  const activeScripts = scripts.filter((s) => s.enabled && s.code.trim());
  if (activeScripts.length === 0 || (format !== 'json' && format !== 'yaml')) {
    return { configContent, warnings: [] };
  }

  const warnings: string[] = [];
  let parsed: unknown;
  try {
    parsed = format === 'json' ? JSON.parse(configContent) : yaml.load(configContent);
  } catch (err) {
    warnings.push(`覆写前解析配置失败：${err instanceof Error ? err.message : String(err)}`);
    return { configContent, warnings };
  }

  let current = parsed;
  for (const script of activeScripts) {
    try {
      const fn = new Function('config', 'nodes', script.code) as (cfg: unknown, nodeList: UnifiedNode[]) => unknown;
      const result = fn(current, nodes);
      if (result && typeof result === 'object') {
        current = result;
      }
    } catch (err) {
      warnings.push(`覆写脚本「${script.name}」执行失败：${err instanceof Error ? err.message : String(err)}`);
    }
  }

  try {
    const out =
      format === 'json'
        ? JSON.stringify(current, null, 2)
        : yaml.dump(current, { lineWidth: 120, noRefs: true });
    return { configContent: out, warnings };
  } catch (err) {
    warnings.push(`覆写后序列化配置失败：${err instanceof Error ? err.message : String(err)}`);
    return { configContent, warnings };
  }
}
