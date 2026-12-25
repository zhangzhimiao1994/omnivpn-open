/**
 * 智联仪表盘（融合 Hiddify 一键大按钮 + Clash Nyanpasu 实时图表 + 六端同步状态）
 */
import React, { useEffect, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  BatteryCharging,
  Bell,
  Bot,
  ClipboardPaste,
  Cloud,
  Cpu,
  Globe,
  Layers,
  Power,
  QrCode,
  RefreshCw,
  Shield,
  ShieldCheck,
  Terminal,
  Zap,
} from 'lucide-react';
import { getSyncConfigStatus } from '@omnivpn/core';
import type { AppStateSnapshot } from '@omnivpn/core';
import { androidAsyncInvoke, formatBytes } from '../bridge/client';
import { TrafficChart, type TrafficPoint } from '../components/TrafficChart';

interface Props {
  state: AppStateSnapshot;
  logs: string[];
  trafficHistory: TrafficPoint[];
  busy: boolean;
  onToggleConnect: () => void;
  onModeChange: (mode: AppStateSnapshot['settings']['proxyMode']) => void;
  onToggleSystemProxy: (v: boolean) => void;
  onToggleTun: (v: boolean) => void;
  onSelectNode?: (id: string) => Promise<void> | void;
  onPickFastestNode?: () => Promise<void>;
  onQuickClipboardImport?: () => Promise<void>;
  onQuickQrScan?: () => void;
  onSyncPull: () => void;
  onNavigate: (tab: string) => void;
}

export const Dashboard: React.FC<Props> = ({
  state,
  logs,
  trafficHistory,
  busy,
  onToggleConnect,
  onModeChange,
  onToggleSystemProxy,
  onToggleTun,
  onSelectNode,
  onPickFastestNode,
  onQuickClipboardImport,
  onQuickQrScan,
  onSyncPull,
  onNavigate,
}) => {
  const { status, nodes, settings, chains } = state;
  const activeNode = nodes.find((n) => n.id === status.activeNodeId) || nodes[0];
  const activeChain = chains.find((c) => c.id === status.activeChainId);
  const [pickingFastest, setPickingFastest] = useState(false);
  const [floatingOn, setFloatingOn] = useState(false);
  const [batteryWhitelisted, setBatteryWhitelisted] = useState(false);
  const [notifEnabled, setNotifEnabled] = useState(true);
  const [iosOnDemand, setIosOnDemand] = useState(false);
  const [androidTip, setAndroidTip] = useState<string | null>(null);

  const isDesktop = status.platform === 'windows' || status.platform === 'macos' || status.platform === 'linux';
  const isAndroid = status.platform === 'android';
  const isIos = status.platform === 'ios' || (typeof window !== 'undefined' && Boolean(window.webkit?.messageHandlers?.omniIosBridge));
  const showProxyOffWarning = isDesktop && status.connected && !status.systemProxy && !status.tunMode;

  useEffect(() => {
    if (!isIos || typeof window === 'undefined' || !window.webkit?.messageHandlers?.omniIosBridge) return;
    androidAsyncInvoke<{ ok?: boolean; enabled?: boolean }>('getOnDemandAsync', {}, 4000)
      .then((r) => {
        if (typeof r?.enabled === 'boolean') setIosOnDemand(r.enabled);
      })
      .catch(() => {});
  }, [isIos]);

  const handleToggleIosOnDemand = () => {
    const next = !iosOnDemand;
    setIosOnDemand(next);
    window.webkit?.messageHandlers?.omniIosBridge?.postMessage({
      method: 'setOnDemand',
      payload: { enabled: next },
    });
    setAndroidTip(next ? '已开启 iOS 锁屏/切网按需自动保活（手动断开时会自动关闭）' : '已关闭 iOS 按需自动保活');
  };

  useEffect(() => {
    if (!isAndroid || !window.omniAndroidBridge) return;
    const refreshAndroidStates = () => {
      if (!window.omniAndroidBridge) return;
      try {
        const f = JSON.parse(window.omniAndroidBridge.invoke('getFloatingWindowState', '{}')) as { enabled?: boolean };
        setFloatingOn(Boolean(f.enabled));
        const b = JSON.parse(window.omniAndroidBridge.invoke('getBatteryOptimizationState', '{}')) as { ignoring?: boolean };
        setBatteryWhitelisted(Boolean(b.ignoring));
        const n = JSON.parse(window.omniAndroidBridge.invoke('getNotificationPermissionState', '{}')) as { enabled?: boolean };
        if (typeof n.enabled === 'boolean') setNotifEnabled(n.enabled);
      } catch { /* ignore */ }
    };
    refreshAndroidStates();
    const onFloatingChanged = (evt: Event) => {
      const detail = (evt as CustomEvent<{ enabled?: boolean }>).detail;
      if (typeof detail?.enabled === 'boolean') setFloatingOn(detail.enabled);
    };
    const onVis = () => { if (!document.hidden) refreshAndroidStates(); };
    window.addEventListener('omni-floating-changed', onFloatingChanged);
    window.addEventListener('omni-permissions-refresh', refreshAndroidStates);
    document.addEventListener('visibilitychange', onVis);
    const syncStatus = getSyncConfigStatus(settings.sync, status.platform);

  return () => {
      window.removeEventListener('omni-floating-changed', onFloatingChanged);
      window.removeEventListener('omni-permissions-refresh', refreshAndroidStates);
      document.removeEventListener('visibilitychange', onVis);
    };
  }, [isAndroid]);

  const handleNotificationPermission = () => {
    if (!window.omniAndroidBridge) return;
    try {
      const r = JSON.parse(window.omniAndroidBridge.invoke('requestNotificationPermission', '{}')) as { enabled?: boolean; message?: string };
      if (typeof r.enabled === 'boolean') setNotifEnabled(r.enabled);
      if (r.message) setAndroidTip(r.message);
    } catch { /* ignore */ }
  };

  const handleToggleFloating = () => {
    if (!window.omniAndroidBridge) return;
    try {
      const r = JSON.parse(
        window.omniAndroidBridge.invoke('toggleFloatingWindow', JSON.stringify({ enabled: !floatingOn })),
      ) as { ok?: boolean; enabled?: boolean; message?: string };
      setFloatingOn(Boolean(r.enabled));
      if (r.message) setAndroidTip(r.message);
    } catch { /* ignore */ }
  };

  const handleBatteryKeepAlive = () => {
    if (!window.omniAndroidBridge) return;
    try {
      const r = JSON.parse(window.omniAndroidBridge.invoke('requestBatteryOptimization', '{}')) as { ignoring?: boolean; message?: string };
      if (r.ignoring) setBatteryWhitelisted(true);
      if (r.message) setAndroidTip(r.message);
    } catch { /* ignore */ }
  };

  const syncStatus = getSyncConfigStatus(settings.sync, status.platform);

  return (
    <div className="space-y-6">
      {/* 顶部一键智连主卡片 */}
      <div className="glass-card p-6 md:p-8 relative overflow-hidden">
        <div className="absolute -right-24 -top-24 w-72 h-72 rounded-full bg-cyan-500/10 blur-3xl pointer-events-none" />
        <div className="flex flex-col md:flex-row items-center justify-between gap-6">
          <div className="space-y-2 text-center md:text-left min-w-0">
            <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full text-xs font-medium bg-cyan-500/15 text-cyan-300 border border-cyan-500/30">
              <Zap className="w-3.5 h-3.5" />
              全协议多内核智能调度 · 当前平台：{status.platform.toUpperCase()}
            </div>
            <h1 className="text-2xl md:text-3xl font-bold tracking-tight">
              {status.connected ? '代理隧道已运行' : '准备就绪，一键连接'}
            </h1>
            <p className="text-sm text-slate-400 break-words">
              {activeChain
                ? `当前链式代理：${activeChain.name}（${activeChain.hopNodeIds.length} 跳中转）`
                : activeNode
                  ? `当前节点：${activeNode.emoji || '🌐'} ${activeNode.name} · ${activeNode.protocol.toUpperCase()}${activeNode.metrics?.latencyMs !== undefined ? (activeNode.metrics.latencyMs > 0 ? ` · ${activeNode.metrics.latencyMs} ms` : ' · 超时') : ''}`
                  : '尚未导入节点，点击下方快捷导入或前往「配置与节点」粘贴任意格式链接'}
            </p>
            {nodes.length > 0 && !activeChain && (onSelectNode || onPickFastestNode) && (
              <div className="flex flex-wrap items-center justify-center md:justify-start gap-2 pt-1">
                {onSelectNode && (
                  <select
                    value={activeNode?.id || ''}
                    onChange={(e) => {
                      if (e.target.value) void onSelectNode(e.target.value);
                    }}
                    aria-label="快捷切换节点"
                    className="max-w-full sm:max-w-[300px] bg-slate-950/80 border border-slate-700/80 rounded-xl px-3 py-1.5 text-xs text-slate-200"
                  >
                    {nodes.map((n) => {
                      const latText =
                        n.metrics?.latencyMs === undefined
                          ? ''
                          : n.metrics.latencyMs > 0
                            ? ` (${n.metrics.latencyMs}ms)`
                            : ' (超时)';
                      const syncStatus = getSyncConfigStatus(settings.sync, status.platform);

  return (
                        <option key={n.id} value={n.id}>
                          {`${n.emoji || '🌐'} ${n.name}${latText}`}
                        </option>
                      );
                    })}
                  </select>
                )}
                {onPickFastestNode && (
                  <button
                    disabled={pickingFastest || busy}
                    onClick={async () => {
                      setPickingFastest(true);
                      try {
                        await onPickFastestNode();
                      } finally {
                        setPickingFastest(false);
                      }
                    }}
                    className="inline-flex items-center gap-1 text-xs px-3 py-1.5 rounded-xl bg-cyan-500/15 hover:bg-cyan-500/25 border border-cyan-500/35 text-cyan-300 font-medium disabled:opacity-50 transition"
                  >
                    <Zap className={`w-3.5 h-3.5 ${pickingFastest ? 'animate-pulse' : ''}`} />
                    {pickingFastest ? '挑选中...' : '选最快节点'}
                  </button>
                )}
              </div>
            )}
            {nodes.length === 0 && (onQuickClipboardImport || onQuickQrScan) && (
              <div className="flex flex-wrap items-center justify-center md:justify-start gap-2 pt-1">
                {onQuickClipboardImport && (
                  <button
                    onClick={() => void onQuickClipboardImport()}
                    className="inline-flex items-center gap-1.5 text-xs px-3.5 py-1.5 rounded-xl bg-cyan-500 hover:bg-cyan-400 text-slate-950 font-semibold transition"
                  >
                    <ClipboardPaste className="w-3.5 h-3.5" />
                    从剪贴板一键导入
                  </button>
                )}
                {onQuickQrScan && (
                  <button
                    onClick={onQuickQrScan}
                    className="inline-flex items-center gap-1.5 text-xs px-3.5 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 transition"
                  >
                    <QrCode className="w-3.5 h-3.5 text-cyan-400" />
                    {isAndroid || isIos ? '摄像头扫一扫' : '前往节点导入'}
                  </button>
                )}
              </div>
            )}
            {status.lastError && (
              <div className="text-xs text-amber-300 bg-amber-500/10 border border-amber-500/30 rounded-lg px-3 py-2 mt-2 break-words">
                {status.lastError.replace(/\x1b\[[0-9;]*[a-zA-Z]/g, '')}
              </div>
            )}
          </div>

          {/* Hiddify 风格大按钮 */}
          <button
            disabled={busy}
            onClick={onToggleConnect}
            className={`group relative shrink-0 w-32 h-32 rounded-full flex flex-col items-center justify-center font-semibold transition-all duration-300 shadow-2xl ${
              status.connected
                ? 'bg-gradient-to-br from-emerald-400 to-cyan-500 text-slate-950 shadow-cyan-500/30 hover:scale-105'
                : 'bg-gradient-to-br from-slate-800 to-slate-900 text-cyan-300 border-2 border-cyan-500/50 hover:border-cyan-400 hover:shadow-cyan-500/20 hover:scale-105'
            }`}
          >
            <Power className={`w-10 h-10 mb-1 ${busy ? 'animate-pulse' : ''}`} />
            <span className="text-sm">{busy ? '切换中' : status.connected ? '已连接' : '一键连接'}</span>
          </button>
        </div>

        {/* 代理模式切换条 */}
        <div className="mt-6 pt-5 border-t border-slate-800/80 flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-2 bg-slate-950/70 p-1 rounded-xl border border-slate-800">
            {(
              [
                { id: 'rule', label: '智能分流' },
                { id: 'global', label: '全局代理' },
                { id: 'direct', label: '全直连' },
              ] as const
            ).map((m) => (
              <button
                key={m.id}
                onClick={() => onModeChange(m.id)}
                className={`px-4 py-1.5 rounded-lg text-xs font-medium transition-all ${
                  status.proxyMode === m.id
                    ? 'bg-cyan-500 text-slate-950 shadow'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {m.label}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            {isDesktop && (
              <>
                <label className="flex items-center gap-2 text-xs cursor-pointer bg-slate-950/60 px-3 py-2 rounded-xl border border-slate-800">
                  <input
                    type="checkbox"
                    checked={status.connected ? status.systemProxy : settings.systemProxy}
                    onChange={(e) => onToggleSystemProxy(e.target.checked)}
                    className="accent-cyan-400"
                  />
                  <span>系统代理</span>
                </label>
                <label className="flex items-center gap-2 text-xs cursor-pointer bg-slate-950/60 px-3 py-2 rounded-xl border border-slate-800">
                  <input
                    type="checkbox"
                    checked={status.tunMode}
                    onChange={(e) => onToggleTun(e.target.checked)}
                    className="accent-emerald-400"
                  />
                  <span>TUN 虚拟网卡</span>
                </label>
              </>
            )}
            {isAndroid && (
              <>
                <button
                  onClick={handleToggleFloating}
                  className={`flex items-center gap-1.5 text-xs px-3 py-2 rounded-xl border transition ${
                    floatingOn
                      ? 'bg-cyan-500/20 border-cyan-500/40 text-cyan-300'
                      : 'bg-slate-950/60 border-slate-800 text-slate-300'
                  }`}
                >
                  <Layers className="w-3.5 h-3.5" />
                  {floatingOn ? '网速悬浮窗：已开' : '开启网速悬浮窗'}
                </button>
                <button
                  onClick={handleBatteryKeepAlive}
                  className={`flex items-center gap-1.5 text-xs px-3 py-2 rounded-xl border transition ${
                    batteryWhitelisted
                      ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
                      : 'bg-slate-950/60 border-slate-800 text-amber-300'
                  }`}
                >
                  <BatteryCharging className="w-3.5 h-3.5" />
                  {batteryWhitelisted ? '后台保活：已开启' : '防杀后台保活'}
                </button>
                <button
                  onClick={handleNotificationPermission}
                  className={`flex items-center gap-1.5 text-xs px-3 py-2 rounded-xl border transition ${
                    notifEnabled
                      ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
                      : 'bg-amber-500/15 border-amber-500/40 text-amber-300'
                  }`}
                >
                  <Bell className="w-3.5 h-3.5" />
                  {notifEnabled ? '通知栏常驻：已开' : '开启通知栏常驻卡片'}
                </button>
              </>
            )}
            {isIos && (
              <button
                onClick={handleToggleIosOnDemand}
                className={`flex items-center gap-1.5 text-xs px-3 py-2 rounded-xl border transition ${
                  iosOnDemand
                    ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
                    : 'bg-slate-950/60 border-slate-800 text-slate-300'
                }`}
              >
                <Shield className="w-3.5 h-3.5" />
                {iosOnDemand ? '锁屏/切网保活：已开' : '锁屏/切网自动保活'}
              </button>
            )}
            <button
              onClick={() => onNavigate('ai')}
              className={`flex items-center gap-1.5 text-xs px-3 py-2 rounded-xl border transition ${
                settings.ai?.apiKey?.trim()
                  ? 'bg-cyan-500/15 border-cyan-500/40 text-cyan-300'
                  : 'bg-slate-800 hover:bg-slate-700 border-slate-700 text-slate-200'
              }`}
            >
              <Bot className="w-3.5 h-3.5 text-cyan-400" />
              {settings.ai?.apiKey?.trim() ? `AI 管家 · ${settings.ai.mode}` : 'AI 管家 · 配 Key'}
            </button>
            <button
              onClick={onSyncPull}
              title={
                syncStatus.configured
                  ? `${syncStatus.providerLabel}${settings.sync.lastSyncedAt ? ` · 上次同步 ${new Date(settings.sync.lastSyncedAt).toLocaleString()}` : ''}`
                  : syncStatus.reason || '点击前往配置六端云同步'
              }
              className={`flex items-center gap-1.5 text-xs px-3 py-2 rounded-xl border transition ${
                syncStatus.configured
                  ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300 hover:bg-emerald-500/20'
                  : 'bg-slate-800 hover:bg-slate-700 border-slate-700 text-slate-200'
              }`}
            >
              <Cloud className="w-3.5 h-3.5 text-cyan-400" />
              {syncStatus.configured ? '六端云同步' : '六端云同步 · 去配置'}
            </button>
          </div>
        </div>

        {androidTip && (
          <div className="mt-3 text-xs text-cyan-200 bg-cyan-500/10 border border-cyan-500/30 rounded-xl px-3.5 py-2">
            {androidTip}
          </div>
        )}

        {/* 桌面端系统代理与 TUN 均关闭时的显式提醒 */}
        {showProxyOffWarning && (
          <div className="mt-4 flex flex-wrap items-center justify-between gap-2 bg-amber-500/15 border border-amber-500/40 rounded-xl px-4 py-2.5 text-xs text-amber-200">
            <span className="flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0 text-amber-400" />
              内核已运行，但「系统代理」与「TUN」均未开启，浏览器流量目前不会经过代理。
            </span>
            <button
              onClick={() => onToggleSystemProxy(true)}
              className="bg-amber-400 text-slate-950 font-semibold px-3 py-1 rounded-lg"
            >
              立即开启系统代理
            </button>
          </div>
        )}
      </div>

      {/* 关键指标卡片 */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="glass-card p-4">
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span>活跃代理内核</span>
            <Cpu className="w-4 h-4 text-cyan-400" />
          </div>
          <div className="mt-2 text-lg font-bold">{status.activeCore || settings.preferredCore}</div>
          <div className="text-xs text-slate-500 mt-0.5">混合端口 {settings.mixedPort}</div>
        </div>

        <div className="glass-card p-4 cursor-pointer hover:border-cyan-500/40 transition" onClick={() => onNavigate('nodes')}>
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span>可用节点池</span>
            <Globe className="w-4 h-4 text-emerald-400" />
          </div>
          <div className="mt-2 text-lg font-bold">{nodes.length} 个</div>
          <div className="text-xs text-slate-500 mt-0.5">{state.subscriptions.length} 个聚合订阅</div>
        </div>

        <div className="glass-card p-4">
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span>累计流量</span>
            <Activity className="w-4 h-4 text-violet-400" />
          </div>
          <div className="mt-2 text-lg font-bold">
            ↓ {formatBytes(status.traffic.totalDownBytes)}
          </div>
          <div className="text-xs text-slate-500 mt-0.5">
            ↑ {formatBytes(status.traffic.totalUpBytes)} · {status.traffic.activeConnections} 连接
          </div>
        </div>

        <div className="glass-card p-4 cursor-pointer hover:border-cyan-500/40 transition" onClick={() => onNavigate('routing')}>
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span>智能防护与故障切换</span>
            {settings.failover.enabled ? (
              <ShieldCheck className="w-4 h-4 text-emerald-400" />
            ) : (
              <Shield className="w-4 h-4 text-slate-500" />
            )}
          </div>
          <div className="mt-2 text-lg font-bold">
            {settings.adblockEnabled ? '去广告已开启' : '去广告已关闭'}
          </div>
          <div className="text-xs text-slate-500 mt-0.5">
            故障自愈：{settings.failover.enabled ? '自动秒切' : '手动'}
          </div>
        </div>
      </div>

      {/* 实时速率波形图 */}
      <div className="glass-card p-5">
        <div className="flex items-center justify-between mb-3">
          <h2 className="text-sm font-semibold flex items-center gap-2">
            <RefreshCw className="w-4 h-4 text-cyan-400" />
            实时吞吐量监控
          </h2>
          <span className="text-xs text-slate-500">支持 20+ 协议全链路统计</span>
        </div>
        <TrafficChart points={trafficHistory} />
      </div>

      {/* 最近内核诊断日志预览 */}
      <div className="glass-card p-5 space-y-2.5">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-semibold flex items-center gap-2">
            <Terminal className="w-4 h-4 text-cyan-400" />
            最近内核诊断日志（共 {logs.length} 条）
          </h2>
          <button
            onClick={() => onNavigate('monitor')}
            className="text-xs text-cyan-400 hover:underline"
          >
            查看完整日志与连接 →
          </button>
        </div>
        <div className="bg-slate-950 border border-slate-800 rounded-xl p-3 max-h-40 overflow-y-auto font-mono text-[11px] space-y-1">
          {logs.length === 0 ? (
            <div className="text-slate-500">暂无日志，点击「一键连接」查看内核运行输出</div>
          ) : (
            logs.slice(-8).map((line, idx) => (
              <div
                key={idx}
                className={
                  /error|fail|fatal|panic|超时|失败/i.test(line)
                    ? 'text-rose-400'
                    : /warn|提示/i.test(line)
                      ? 'text-amber-300'
                      : 'text-slate-300'
                }
              >
                {line}
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
};
