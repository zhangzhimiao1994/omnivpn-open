/**
 * 智能分流、去广告重写、分应用代理与无感故障切换中心
 */
import React, { useEffect, useState } from 'react';
import { Code2, Download, KeyRound, Plus, Power, ShieldBan, Split, Trash2, Zap } from 'lucide-react';
import type {
  AdblockRewriteRule,
  AppSettings,
  AppStateSnapshot,
  MitmStatus,
  OverrideScript,
  RoutingRule,
  RuleMatchType,
  ScenarioProfile,
} from '@omnivpn/core';
import {
  DEFAULT_OVERRIDE_TEMPLATE,
  generateId,
  resolveScenarioNodes,
} from '@omnivpn/core';
import { androidAsyncInvoke } from '../bridge/client';

interface Props {
  state: AppStateSnapshot;
  onSaveScenarios: (scenarios: ScenarioProfile[]) => void;
  onSaveRules: (rules: RoutingRule[]) => void;
  onSaveRewrites: (rewrites: AdblockRewriteRule[]) => void;
  onSaveOverrideScripts: (scripts: OverrideScript[]) => void;
  onSaveSettings: (settings: AppSettings) => void;
  onGetMitmStatus: () => Promise<MitmStatus>;
  onToggleMitm: (enabled: boolean) => Promise<MitmStatus>;
  onGenerateMitmCa: () => Promise<MitmStatus>;
  onExportMitmCaPem: () => Promise<string>;
  onReconnectNow?: () => Promise<void>;
}

export const SmartRouting: React.FC<Props> = ({
  state,
  onSaveScenarios,
  onSaveRules,
  onSaveRewrites,
  onSaveOverrideScripts,
  onSaveSettings,
  onGetMitmStatus,
  onToggleMitm,
  onGenerateMitmCa,
  onExportMitmCaPem,
  onReconnectNow,
}) => {
  const [ruleType, setRuleType] = useState<RuleMatchType>('DOMAIN-SUFFIX');
  const [ruleValue, setRuleValue] = useState('');
  const [ruleTarget, setRuleTarget] = useState('PROXY');
  const [rwPattern, setRwPattern] = useState('');
  const [rwAction, setRwAction] = useState<AdblockRewriteRule['action']>('reject');
  const [rwReplacement, setRwReplacement] = useState('');
  const [appInput, setAppInput] = useState('');
  const [mitmStatus, setMitmStatus] = useState<MitmStatus | null>(null);
  const [scriptName, setScriptName] = useState('自定义配置覆写');
  const [scriptCode, setScriptCode] = useState(DEFAULT_OVERRIDE_TEMPLATE);
  const [installedApps, setInstalledApps] = useState<Array<{ packageName: string; label: string; isSystem: boolean; hasLauncher?: boolean }>>([]);
  const [appSearch, setAppSearch] = useState('');
  const [appFilterTab, setAppFilterTab] = useState<'user' | 'selected' | 'all'>('user');
  const [appPermissionRestricted, setAppPermissionRestricted] = useState(false);
  const [appsLoadedOnce, setAppsLoadedOnce] = useState(false);
  const [perAppNotice, setPerAppNotice] = useState<string | null>(null);
  const [loadingApps, setLoadingApps] = useState(false);

  const loadAndroidApps = async () => {
    if (typeof window === 'undefined' || !window.omniAndroidBridge) return;
    setLoadingApps(true);
    try {
      type AppsResp = {
        ok?: boolean;
        apps?: Array<{ packageName: string; label: string; isSystem: boolean; hasLauncher?: boolean }>;
        permissionRestricted?: boolean;
      };
      let r = await androidAsyncInvoke<AppsResp>('listInstalledAppsAsync', {}, 15000);
      if (!r?.ok || !Array.isArray(r.apps)) {
        r = JSON.parse(window.omniAndroidBridge.invoke('listInstalledApps', '{}')) as AppsResp;
      }
      if (r?.ok && Array.isArray(r.apps)) {
        setInstalledApps(r.apps);
        const userCount = r.apps.filter((a) => !a.isSystem).length;
        setAppPermissionRestricted(Boolean(r.permissionRestricted) || userCount <= 1);
      } else {
        setAppPermissionRestricted(true);
      }
    } catch {
      setAppPermissionRestricted(true);
    } finally {
      setAppsLoadedOnce(true);
      setLoadingApps(false);
    }
  };

  useEffect(() => {
    onGetMitmStatus().then(setMitmStatus).catch(() => {});
    if (typeof window !== 'undefined' && window.omniAndroidBridge) {
      void loadAndroidApps();
      const onRefresh = () => {
        void loadAndroidApps();
      };
      window.addEventListener('omni-applist-permission', onRefresh);
      window.addEventListener('omni-permissions-refresh', onRefresh);
      return () => {
        window.removeEventListener('omni-applist-permission', onRefresh);
        window.removeEventListener('omni-permissions-refresh', onRefresh);
      };
    }
  }, []);

  const togglePerAppPkg = (pkg: string) => {
    const exists = state.settings.perAppList.includes(pkg);
    const nextList = exists
      ? state.settings.perAppList.filter((x) => x !== pkg)
      : [...state.settings.perAppList, pkg];
    const autoSwitched = !exists && state.settings.perAppMode === 'off';
    const nextMode = autoSwitched ? 'blacklist' : state.settings.perAppMode;
    onSaveSettings({ ...state.settings, perAppMode: nextMode, perAppList: nextList });
    setPerAppNotice(
      autoSwitched
        ? '已自动切换为「绕过列表内应用」，勾选变更请断开并重新连接 VPN 生效'
        : '已更新分应用列表，如当前已连接请断开并重新连接 VPN 使其生效',
    );
  };

  const addRule = () => {
    let val = ruleValue.trim();
    if (!val) return;
    // IP-CIDR 防呆清洗：自动去除 IPv4 后的 :端口 并补齐 /32（如 39.105.200.88:8443 -> 39.105.200.88/32）
    if (ruleType === 'IP-CIDR') {
      const ipv4WithPort = val.match(/^(\d{1,3}(?:\.\d{1,3}){3})(?::\d+)?$/);
      if (ipv4WithPort) {
        val = `${ipv4WithPort[1]}/32`;
      }
    }
    onSaveRules([
      {
        id: generateId('rule'),
        type: ruleType,
        value: val,
        target: ruleTarget,
        enabled: true,
        source: 'user',
      },
      ...state.rules,
    ]);
    setRuleValue('');
  };

  const addRewrite = () => {
    if (!rwPattern.trim()) return;
    onSaveRewrites([
      {
        id: generateId('rw'),
        name: `规则 ${rwPattern.slice(0, 18)}`,
        pattern: rwPattern.trim(),
        action: rwAction,
        replacement: rwReplacement.trim() || undefined,
        enabled: true,
      },
      ...state.rewrites,
    ]);
    setRwPattern('');
    setRwReplacement('');
  };

  const handleDownloadCa = async () => {
    const pem = await onExportMitmCaPem();
    if (!pem) return;
    const blob = new Blob([pem], { type: 'application/x-x509-ca-cert' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'omnivpn-root-ca.crt';
    a.click();
    URL.revokeObjectURL(url);
  };

  const addOverrideScript = () => {
    if (!scriptCode.trim()) return;
    const next: OverrideScript = {
      id: generateId('ov'),
      name: scriptName.trim() || '自定义覆写脚本',
      enabled: true,
      code: scriptCode,
      updatedAt: Date.now(),
    };
    onSaveOverrideScripts([next, ...(state.overrideScripts || [])]);
  };

  const addPerApp = () => {
    if (!appInput.trim()) return;
    const list = Array.from(new Set([...state.settings.perAppList, appInput.trim()]));
    onSaveSettings({ ...state.settings, perAppList: list });
    setAppInput('');
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-bold">自定义分流与规则中心</h1>
        <p className="text-xs text-slate-400">
          不内置任何区域定向规则集，默认仅保留 RFC 1918 局域网保留地址直连；所有域名、IP、应用绕过及 JS 覆写规则均由用户自行配置
        </p>
      </div>

      {/* 基础网络策略开关 */}
      <div className="glass-card p-4 flex flex-wrap gap-2.5 text-xs">
        <label className="flex items-center gap-2 bg-slate-950/70 border border-slate-800 rounded-xl px-3 py-2 cursor-pointer">
          <input
            type="checkbox"
            checked={state.settings.bypassLocalNetworks ?? true}
            onChange={(e) => onSaveSettings({ ...state.settings, bypassLocalNetworks: e.target.checked, bypassLan: e.target.checked })}
            className="accent-emerald-400"
          />
          <span>局域网与本地保留地址直连（RFC 1918 / localhost）</span>
        </label>
        <label className="flex items-center gap-2 bg-slate-950/70 border border-slate-800 rounded-xl px-3 py-2 cursor-pointer">
          <input
            type="checkbox"
            checked={state.settings.sniffing ?? true}
            onChange={(e) => onSaveSettings({ ...state.settings, sniffing: e.target.checked })}
            className="accent-cyan-400"
          />
          <span>协议域名嗅探 (Sniffing)</span>
        </label>
      </div>

      {/* 场景分流卡片 */}
      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
        {state.scenarios.map((sc) => {
          const autoPicked = sc.strategy === 'auto-best' && !sc.targetNodeId ? resolveScenarioNodes(sc, state.nodes)[0] : undefined;
          return (
          <div key={sc.id} className="glass-card p-4 space-y-3">
            <div className="flex items-start justify-between gap-2">
              <div>
                <div className="font-semibold text-sm flex items-center gap-1.5">
                  <Split className="w-4 h-4 text-cyan-400" />
                  {sc.name}
                </div>
                <p className="text-[11px] text-slate-400 mt-1">{sc.description}</p>
              </div>
              <input
                type="checkbox"
                checked={sc.enabled}
                onChange={(e) =>
                  onSaveScenarios(
                    state.scenarios.map((item) =>
                      item.id === sc.id ? { ...item, enabled: e.target.checked } : item,
                    ),
                  )
                }
                className="accent-cyan-400 mt-1"
              />
            </div>

            {sc.strategy === 'auto-best' && !sc.targetNodeId && (
              <div className="text-[11px] px-2.5 py-1.5 rounded-lg bg-slate-950/70 border border-slate-800/80 text-slate-300">
                {autoPicked ? (
                  <span>
                    自动优选：
                    <strong className="text-cyan-300">{autoPicked.emoji || ''} {autoPicked.name}</strong>
                    {autoPicked.metrics?.latencyMs && autoPicked.metrics.latencyMs > 0 ? ` · ${autoPicked.metrics.latencyMs}ms` : ''}
                  </span>
                ) : (
                  <span className="text-amber-300/90">暂无匹配节点，将回退主出站</span>
                )}
              </div>
            )}

            <div className="flex items-center justify-between text-xs pt-2 border-t border-slate-800/80">
              <span className="text-slate-400">内置 {sc.rules.length} 条规则</span>
              {sc.strategy !== 'direct' && sc.strategy !== 'reject' ? (
                <select
                  value={sc.targetNodeId || ''}
                  onChange={(e) =>
                    onSaveScenarios(
                      state.scenarios.map((item) =>
                        item.id === sc.id
                          ? { ...item, targetNodeId: e.target.value || undefined, strategy: e.target.value ? 'manual' : 'auto-best' }
                          : item,
                      ),
                    )
                  }
                  className="bg-slate-950 border border-slate-800 rounded-lg px-2 py-1 text-xs max-w-[160px]"
                >
                  <option value="">智能自动优选</option>
                  {state.nodes.map((n) => (
                    <option key={n.id} value={n.id}>
                      {n.emoji || ''} {n.name}
                    </option>
                  ))}
                </select>
              ) : (
                <span className={`px-2 py-0.5 rounded text-[11px] ${sc.strategy === 'reject' ? 'bg-rose-500/20 text-rose-300' : 'bg-emerald-500/20 text-emerald-300'}`}>
                  {sc.strategy === 'reject' ? '自动拦截' : '高速直连'}
                </span>
              )}
            </div>
          </div>
          );
        })}
      </div>

      {/* 无感故障切换配置 */}
      <div className="glass-card p-5 space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-semibold flex items-center gap-2">
            <Zap className="w-4 h-4 text-amber-400" />
            无感故障切换策略（断流秒切）
          </h2>
          <label className="flex items-center gap-2 text-xs cursor-pointer">
            <input
              type="checkbox"
              checked={state.settings.failover.enabled}
              onChange={(e) =>
                onSaveSettings({
                  ...state.settings,
                  failover: { ...state.settings.failover, enabled: e.target.checked },
                })
              }
              className="accent-cyan-400"
            />
            启用自动故障切换
          </label>
        </div>
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3 text-xs">
          <label className="space-y-1">
            <span className="text-slate-400">探活周期（秒）</span>
            <input
              type="number"
              value={state.settings.failover.checkIntervalSec}
              onChange={(e) =>
                onSaveSettings({
                  ...state.settings,
                  failover: { ...state.settings.failover, checkIntervalSec: Number(e.target.value) || 30 },
                })
              }
              className="w-full bg-slate-950 border border-slate-800 rounded-lg px-2.5 py-1.5"
            />
          </label>
          <label className="space-y-1">
            <span className="text-slate-400">高延迟切换阈值 (ms)</span>
            <input
              type="number"
              value={state.settings.failover.maxLatencyMs}
              onChange={(e) =>
                onSaveSettings({
                  ...state.settings,
                  failover: { ...state.settings.failover, maxLatencyMs: Number(e.target.value) || 800 },
                })
              }
              className="w-full bg-slate-950 border border-slate-800 rounded-lg px-2.5 py-1.5"
            />
          </label>
          <label className="space-y-1">
            <span className="text-slate-400">连续失败触发次数</span>
            <input
              type="number"
              value={state.settings.failover.failureThreshold}
              onChange={(e) =>
                onSaveSettings({
                  ...state.settings,
                  failover: { ...state.settings.failover, failureThreshold: Number(e.target.value) || 2 },
                })
              }
              className="w-full bg-slate-950 border border-slate-800 rounded-lg px-2.5 py-1.5"
            />
          </label>
          <label className="space-y-1">
            <span className="text-slate-400">故障节点冷却 (秒)</span>
            <input
              type="number"
              value={state.settings.failover.cooldownSec}
              onChange={(e) =>
                onSaveSettings({
                  ...state.settings,
                  failover: { ...state.settings.failover, cooldownSec: Number(e.target.value) || 120 },
                })
              }
              className="w-full bg-slate-950 border border-slate-800 rounded-lg px-2.5 py-1.5"
            />
          </label>
        </div>
      </div>

      {/* 自定义分流规则 */}
      <div className="glass-card p-5 space-y-4">
        <h2 className="text-sm font-semibold">自定义 / AI 生成分流规则（{state.rules.length} 条）</h2>
        <div className="flex flex-wrap gap-2">
          <select
            value={ruleType}
            onChange={(e) => setRuleType(e.target.value as RuleMatchType)}
            className="bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-xs"
          >
            <option value="DOMAIN-SUFFIX">DOMAIN-SUFFIX</option>
            <option value="DOMAIN">DOMAIN</option>
            <option value="DOMAIN-KEYWORD">DOMAIN-KEYWORD</option>
            <option value="IP-CIDR">IP-CIDR</option>
            <option value="PROCESS-NAME">PROCESS-NAME</option>
            <option value="APP-PACKAGE">APP-PACKAGE</option>
          </select>
          <input
            value={ruleValue}
            onChange={(e) => setRuleValue(e.target.value)}
            placeholder="例如：openai.com 或 10.0.0.0/8"
            className="flex-1 min-w-[180px] bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-xs"
          />
          <select
            value={ruleTarget}
            onChange={(e) => setRuleTarget(e.target.value)}
            className="bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-xs"
          >
            <option value="PROXY">PROXY (代理)</option>
            <option value="DIRECT">DIRECT (直连)</option>
            <option value="REJECT">REJECT (拦截)</option>
            {state.nodes.map((n) => (
              <option key={n.id} value={n.id}>
                {n.name}
              </option>
            ))}
          </select>
          <button
            onClick={addRule}
            className="flex items-center gap-1 bg-cyan-500 text-slate-950 font-semibold text-xs px-4 py-2 rounded-xl"
          >
            <Plus className="w-3.5 h-3.5" />
            添加
          </button>
        </div>

        <div className="space-y-1.5 max-h-64 overflow-y-auto">
          {state.rules.map((r) => (
            <div
              key={r.id}
              className="flex items-center justify-between text-xs bg-slate-950/60 border border-slate-800/70 rounded-xl px-3 py-2"
            >
              <div className="flex items-center gap-2 min-w-0">
                <span className="px-2 py-0.5 rounded bg-slate-800 text-cyan-300 font-mono text-[10px]">{r.type}</span>
                <span className="font-mono truncate">{r.value}</span>
                {r.source === 'ai' && (
                  <span className="px-1.5 py-0.5 rounded bg-violet-500/20 text-violet-300 text-[10px]">AI</span>
                )}
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <span className="text-slate-300 font-semibold">{r.target}</span>
                <button
                  onClick={() => onSaveRules(state.rules.filter((x) => x.id !== r.id))}
                  className="text-slate-500 hover:text-rose-400"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* 去广告重写 MITM 代理与分应用代理 */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="glass-card p-5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-semibold flex items-center gap-2">
              <ShieldBan className="w-4 h-4 text-rose-400" />
              HTTPS MITM 解密去广告与重写代理
            </h2>
            <div className="flex items-center gap-1.5 text-xs">
              <button
                onClick={async () => setMitmStatus(await onGenerateMitmCa())}
                className="flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200"
                title="生成或重置本机 Root CA"
              >
                <KeyRound className="w-3.5 h-3.5 text-amber-400" />
                {mitmStatus?.caGenerated ? '重置 CA' : '生成 CA'}
              </button>
              <button
                onClick={handleDownloadCa}
                className="flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-cyan-300"
                title="导出 Root CA 证书安装到系统信任库"
              >
                <Download className="w-3.5 h-3.5" /> 导出 .crt
              </button>
              <button
                onClick={async () => setMitmStatus(await onToggleMitm(!mitmStatus?.running))}
                className={`flex items-center gap-1 px-2.5 py-1 rounded-lg font-semibold ${
                  mitmStatus?.running
                    ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40'
                    : 'bg-cyan-500 text-slate-950'
                }`}
              >
                <Power className="w-3.5 h-3.5" />
                {mitmStatus?.running ? `运行中 :${mitmStatus.port}` : '启动 MITM'}
              </button>
            </div>
          </div>

          {mitmStatus && (
            <div className="text-[11px] text-slate-400 bg-slate-950/60 border border-slate-800/80 rounded-xl px-3 py-2 flex flex-wrap justify-between gap-2">
              <span>已拦截/重写：{mitmStatus.totalRewritten} / 总经手：{mitmStatus.totalIntercepted}</span>
              {mitmStatus.caFingerprint && <span className="font-mono">CA: {mitmStatus.caFingerprint.slice(0, 16)}...</span>}
            </div>
          )}

          <div className="flex flex-wrap gap-2">
            <select
              value={rwAction}
              onChange={(e) => setRwAction(e.target.value as AdblockRewriteRule['action'])}
              className="bg-slate-950 border border-slate-800 rounded-xl px-2.5 py-2 text-xs"
            >
              <option value="reject">reject (403拦截)</option>
              <option value="reject-200">reject-200 (空响应)</option>
              <option value="reject-img">reject-img (透明图)</option>
              <option value="redirect">redirect (302跳转)</option>
              <option value="header-replace">header-replace (改Header)</option>
            </select>
            <input
              value={rwPattern}
              onChange={(e) => setRwPattern(e.target.value)}
              placeholder="^https?://ads\\.example\\.com/.*"
              className="flex-1 min-w-[160px] bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-xs font-mono"
            />
            {(rwAction === 'redirect' || rwAction === 'header-replace') && (
              <input
                value={rwReplacement}
                onChange={(e) => setRwReplacement(e.target.value)}
                placeholder={rwAction === 'redirect' ? '目标 URL' : 'Header-Name: Value'}
                className="flex-1 min-w-[140px] bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-xs font-mono"
              />
            )}
            <button onClick={addRewrite} className="px-3 py-2 bg-slate-800 hover:bg-slate-700 rounded-xl text-xs">
              添加
            </button>
          </div>
          <div className="space-y-1.5 max-h-40 overflow-y-auto">
            {state.rewrites.map((rw) => (
              <div key={rw.id} className="flex items-center justify-between gap-2 text-xs bg-slate-950/60 px-3 py-2 rounded-lg">
                <div className="flex items-center gap-2 min-w-0">
                  <span className="px-1.5 py-0.5 rounded bg-rose-500/20 text-rose-300 text-[10px] shrink-0">{rw.action}</span>
                  <span className="font-mono truncate">{rw.pattern}</span>
                </div>
                <button
                  onClick={() => onSaveRewrites(state.rewrites.filter((x) => x.id !== rw.id))}
                  className="text-slate-500 hover:text-rose-400 shrink-0"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}
          </div>
        </div>

        <div className="glass-card p-5 space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold">分应用代理（桌面进程 / 安卓与鸿蒙包名）</h2>
            <select
              value={state.settings.perAppMode}
              onChange={(e) =>
                onSaveSettings({ ...state.settings, perAppMode: e.target.value as AppSettings['perAppMode'] })
              }
              className="bg-slate-950 border border-slate-800 rounded-lg px-2 py-1 text-xs"
            >
              <option value="off">关闭</option>
              <option value="whitelist">仅代理列表内应用</option>
              <option value="blacklist">绕过列表内应用</option>
            </select>
          </div>
          <div className="flex gap-2">
            <input
              value={appInput}
              onChange={(e) => setAppInput(e.target.value)}
              placeholder="例如：chrome.exe 或 com.tencent.mm"
              className="flex-1 bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-xs"
            />
            <button onClick={addPerApp} className="px-3 py-2 bg-slate-800 hover:bg-slate-700 rounded-xl text-xs">
              添加
            </button>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {state.settings.perAppList.map((app) => {
              const matched = installedApps.find((x) => x.packageName === app);
              return (
                <span key={app} className="inline-flex items-center gap-1.5 px-2.5 py-1 bg-slate-800 rounded-lg text-xs">
                  <span>{matched ? `${matched.label} (${app})` : app}</span>
                  <button
                    onClick={() =>
                      onSaveSettings({
                        ...state.settings,
                        perAppList: state.settings.perAppList.filter((x) => x !== app),
                      })
                    }
                    className="text-slate-400 hover:text-rose-400"
                  >
                    ×
                  </button>
                </span>
              );
            })}
          </div>

          {perAppNotice && (
            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-cyan-300 bg-cyan-500/10 border border-cyan-500/30 rounded-xl px-3 py-2">
              <span>{perAppNotice}</span>
              {state.status.connected && onReconnectNow && (
                <button
                  onClick={async () => {
                    await onReconnectNow();
                    setPerAppNotice('隧道已重载，最新分应用绕过规则已立即生效');
                  }}
                  className="px-2.5 py-1 rounded-lg bg-cyan-500 text-slate-950 font-semibold shrink-0"
                >
                  立即重载生效
                </button>
              )}
            </div>
          )}

          {typeof window !== 'undefined' && window.omniAndroidBridge && (() => {
            const userAppsCount = installedApps.filter((a) => !a.isSystem).length;
            const selectedCount = state.settings.perAppList.length;
            const q = appSearch.trim().toLowerCase();
            const filteredApps = installedApps
              .filter((a) => {
                if (q) {
                  return a.label.toLowerCase().includes(q) || a.packageName.toLowerCase().includes(q);
                }
                if (appFilterTab === 'selected') return state.settings.perAppList.includes(a.packageName);
                if (appFilterTab === 'user') return !a.isSystem;
                return true;
              })
              .sort((a, b) => {
                const aSel = state.settings.perAppList.includes(a.packageName) ? 1 : 0;
                const bSel = state.settings.perAppList.includes(b.packageName) ? 1 : 0;
                if (aSel !== bSel) return bSel - aSel;
                return 0;
              });

            return (
              <div className="pt-2 border-t border-slate-800/80 space-y-2.5 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap gap-2">
                    <button
                      disabled={loadingApps}
                      onClick={() => void loadAndroidApps()}
                      className="px-3 py-1.5 rounded-lg bg-cyan-500/20 text-cyan-300 border border-cyan-500/30"
                    >
                      {loadingApps
                        ? '正在读取手机已安装应用...'
                        : installedApps.length > 0
                          ? `刷新应用列表 (用户 ${userAppsCount} / 共 ${installedApps.length})`
                          : '读取手机已安装应用'}
                    </button>
                  </div>
                </div>

                {appsLoadedOnce && appPermissionRestricted && (
                  <div className="bg-amber-500/10 border border-amber-500/35 rounded-xl p-3 space-y-2 text-[11px] text-amber-200">
                    <div className="font-semibold text-amber-300">
                      未读取到完整手机应用列表（系统隐私权限拦截）
                    </div>
                    <p className="text-amber-100/80 leading-relaxed">
                      vivo / iQOO（OriginOS）、小米、OPPO 等机型默认禁止读取已安装应用列表。请先点击下方按钮授予「读取应用列表」权限，返回本页后会自动刷新罗列所有应用。
                    </p>
                    <div className="flex flex-wrap gap-2">
                      <button
                        onClick={() => {
                          window.omniAndroidBridge?.invoke('requestAppListPermission', '{"openSettings":false}');
                        }}
                        className="px-3 py-1.5 rounded-lg bg-amber-400 text-slate-950 font-semibold"
                      >
                        申请读取应用列表权限
                      </button>
                      <button
                        onClick={() => {
                          window.omniAndroidBridge?.invoke('openAppSettings', '{}');
                        }}
                        className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700"
                      >
                        前往系统权限设置
                      </button>
                    </div>
                  </div>
                )}

                {installedApps.length > 0 && (
                  <>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="inline-flex bg-slate-950 p-0.5 rounded-lg border border-slate-800 gap-0.5">
                        <button
                          onClick={() => setAppFilterTab('user')}
                          className={`px-2.5 py-1 rounded-md text-[11px] ${
                            appFilterTab === 'user' ? 'bg-cyan-500 text-slate-950 font-semibold' : 'text-slate-400'
                          }`}
                        >
                          用户应用 ({userAppsCount})
                        </button>
                        <button
                          onClick={() => setAppFilterTab('selected')}
                          className={`px-2.5 py-1 rounded-md text-[11px] ${
                            appFilterTab === 'selected' ? 'bg-cyan-500 text-slate-950 font-semibold' : 'text-slate-400'
                          }`}
                        >
                          已勾选 ({selectedCount})
                        </button>
                        <button
                          onClick={() => setAppFilterTab('all')}
                          className={`px-2.5 py-1 rounded-md text-[11px] ${
                            appFilterTab === 'all' ? 'bg-cyan-500 text-slate-950 font-semibold' : 'text-slate-400'
                          }`}
                        >
                          全部含系统 ({installedApps.length})
                        </button>
                      </div>
                      <span className="text-[11px] text-slate-400">
                        {state.settings.perAppMode === 'whitelist'
                          ? '当前模式：仅代理勾选应用'
                          : state.settings.perAppMode === 'blacklist'
                            ? '当前模式：勾选应用将绕过 VPN 直连'
                            : '勾选任意应用将自动开启「绕过直连」'}
                      </span>
                    </div>

                    <input
                      value={appSearch}
                      onChange={(e) => setAppSearch(e.target.value)}
                      placeholder="搜索应用名称或包名，跨全部应用检索..."
                      className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-xs"
                    />

                    <div className="max-h-72 overflow-y-auto space-y-1 pr-1">
                      {filteredApps.length === 0 ? (
                        <div className="text-center text-slate-500 py-6">
                          {appFilterTab === 'selected' ? '尚未勾选任何应用' : '未匹配到相关应用，可切换「全部含系统」或检查系统权限'}
                        </div>
                      ) : (
                        filteredApps.map((a) => {
                          const checked = state.settings.perAppList.includes(a.packageName);
                          return (
                            <label
                              key={a.packageName}
                              className={`flex items-center justify-between gap-2 px-3 py-2 rounded-lg cursor-pointer transition ${
                                checked ? 'bg-cyan-500/15 border border-cyan-500/35' : 'bg-slate-950/60 hover:bg-slate-900/80'
                              }`}
                            >
                              <div className="min-w-0 flex-1">
                                <div className="flex items-center gap-1.5">
                                  <span className="font-medium truncate">{a.label}</span>
                                  {a.isSystem && (
                                    <span className="px-1.5 py-0.5 rounded bg-slate-800 text-slate-400 text-[10px] shrink-0">系统</span>
                                  )}
                                  {checked && (
                                    <span className="px-1.5 py-0.5 rounded bg-cyan-500/20 text-cyan-300 text-[10px] shrink-0">
                                      {state.settings.perAppMode === 'whitelist' ? '仅代理' : '已绕过'}
                                    </span>
                                  )}
                                </div>
                                <div className="text-[10px] font-mono text-slate-400 truncate">{a.packageName}</div>
                              </div>
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={() => togglePerAppPkg(a.packageName)}
                                className="accent-cyan-400 w-4 h-4 shrink-0"
                              />
                            </label>
                          );
                        })
                      )}
                    </div>
                  </>
                )}
              </div>
            );
          })()}
        </div>
      </div>
      {/* JS 订阅与内核配置覆写脚本 */}
      <div className="glass-card p-5 space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-semibold flex items-center gap-2">
            <Code2 className="w-4 h-4 text-cyan-400" />
            JavaScript 配置覆写脚本（每次连接自动叠加，防订阅刷新冲掉规则）
          </h2>
          <button
            onClick={() => setScriptCode(DEFAULT_OVERRIDE_TEMPLATE)}
            className="text-xs text-cyan-400 hover:underline"
          >
            恢复示例模板
          </button>
        </div>
        <div className="flex gap-2 text-xs">
          <input
            value={scriptName}
            onChange={(e) => setScriptName(e.target.value)}
            placeholder="脚本名称"
            className="w-56 bg-slate-950 border border-slate-800 rounded-xl px-3 py-2"
          />
          <button
            onClick={addOverrideScript}
            className="flex items-center gap-1 px-4 py-2 rounded-xl bg-cyan-500 text-slate-950 font-semibold"
          >
            <Plus className="w-3.5 h-3.5" /> 保存为覆写脚本
          </button>
        </div>
        <textarea
          rows={5}
          value={scriptCode}
          onChange={(e) => setScriptCode(e.target.value)}
          className="w-full bg-slate-950 border border-slate-800 rounded-xl p-3 text-xs font-mono text-emerald-200"
        />
        {(state.overrideScripts || []).length > 0 && (
          <div className="space-y-1.5">
            {(state.overrideScripts || []).map((sc) => (
              <div key={sc.id} className="flex items-center justify-between text-xs bg-slate-950/60 border border-slate-800/80 rounded-xl px-3 py-2">
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={sc.enabled}
                    onChange={(e) =>
                      onSaveOverrideScripts(
                        (state.overrideScripts || []).map((x) =>
                          x.id === sc.id ? { ...x, enabled: e.target.checked } : x,
                        ),
                      )
                    }
                    className="accent-cyan-400"
                  />
                  <span className="font-medium">{sc.name}</span>
                </label>
                <button
                  onClick={() =>
                    onSaveOverrideScripts((state.overrideScripts || []).filter((x) => x.id !== sc.id))
                  }
                  className="text-slate-500 hover:text-rose-400"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
