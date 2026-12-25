/**
 * Tailscale 异地组网控制面板
 * 支持：查询本机 Tailscale 设备拓扑、一键开关组网、Auth Key 加入、切换 Exit Node、
 * 开启/关闭访问家庭 NAS 子网路由，以及一键添加 sing-box 1.14 原生 Tailscale 节点
 */
import React, { useEffect, useState } from 'react';
import { Download, Globe2, Laptop, Network, Power, RefreshCw, Route, Server } from 'lucide-react';
import type { TailscaleStatus, UnifiedNode } from '@omnivpn/core';
import { generateId } from '@omnivpn/core';
import { formatBytes } from '../bridge/client';

interface Props {
  platform?: string;
  installProgress?: { percent: number; downloadedBytes: number; totalBytes: number; stage: string } | null;
  onGetStatus: () => Promise<TailscaleStatus>;
  onToggle: (up: boolean, authKey?: string) => Promise<TailscaleStatus>;
  onSetExitNode: (ip: string) => Promise<TailscaleStatus>;
  onSetAcceptRoutes: (accept: boolean) => Promise<TailscaleStatus>;
  onInstallTailscale?: () => Promise<{ ok: boolean; message: string; version?: string; filePath?: string; downloadUrl?: string }>;
  onAddSingBoxTailscaleNode: (node: UnifiedNode) => Promise<void>;
}

export const Tailscale: React.FC<Props> = ({
  platform,
  installProgress,
  onGetStatus,
  onToggle,
  onSetExitNode,
  onSetAcceptRoutes,
  onInstallTailscale,
  onAddSingBoxTailscaleNode,
}) => {
  const [status, setStatus] = useState<TailscaleStatus | null>(null);
  const [loading, setLoading] = useState(false);
  const [installing, setInstalling] = useState(false);
  const [installMsg, setInstallMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [authKey, setAuthKey] = useState('');
  const [acceptRoutes, setAcceptRoutes] = useState(true);
  const [sbAuthKey, setSbAuthKey] = useState('');
  const [sbExitNode, setSbExitNode] = useState('');

  const refresh = async () => {
    setLoading(true);
    try {
      const res = await onGetStatus();
      setStatus(res);
      if (res.acceptRoutes !== undefined) setAcceptRoutes(res.acceptRoutes);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    refresh().catch(() => {});
  }, []);

  const handleToggle = async () => {
    setLoading(true);
    try {
      const res = await onToggle(!status?.running, authKey || undefined);
      setStatus(res);
    } finally {
      setLoading(false);
    }
  };

  const handleExitNode = async (ip: string) => {
    setLoading(true);
    try {
      setStatus(await onSetExitNode(ip));
    } finally {
      setLoading(false);
    }
  };

  const handleAcceptRoutes = async (next: boolean) => {
    setAcceptRoutes(next);
    setLoading(true);
    try {
      setStatus(await onSetAcceptRoutes(next));
    } finally {
      setLoading(false);
    }
  };

  const handleInstallTailscale = async () => {
    if (!onInstallTailscale) return;
    setInstalling(true);
    setInstallMsg(null);
    try {
      const res = await onInstallTailscale();
      setInstallMsg({ ok: res.ok, text: res.message });
      if (res.ok && platform === 'linux') {
        await refresh();
      }
    } catch (e) {
      setInstallMsg({ ok: false, text: e instanceof Error ? e.message : String(e) });
    } finally {
      setInstalling(false);
    }
  };

  const handleCreateSingBoxEndpoint = async () => {
    const node: UnifiedNode = {
      id: generateId('ts'),
      name: sbExitNode ? `Tailscale 出口 (${sbExitNode})` : 'Tailscale 异地组网',
      protocol: 'tailscale',
      server: sbExitNode || '100.64.0.1',
      port: 41641,
      groupName: 'Tailscale',
      tailscale: {
        authKey: sbAuthKey.trim() || undefined,
        exitNode: sbExitNode.trim() || undefined,
      },
    };
    await onAddSingBoxTailscaleNode(node);
    setSbAuthKey('');
    setSbExitNode('');
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold">Tailscale 异地组网</h1>
          <p className="text-xs text-slate-400">
            管理本机 Tailscale 组网、切换 Exit Node、访问家里 NAS/内网子网路由，或直接接入 sing-box 1.14 原生 Tailscale 端点
          </p>
        </div>
        <button
          disabled={loading}
          onClick={refresh}
          className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-xs"
        >
          <RefreshCw className={`w-3.5 h-3.5 text-cyan-400 ${loading ? 'animate-spin' : ''}`} />
          刷新状态
        </button>
      </div>

      {/* 本机状态与主控制卡 */}
      <div className="glass-card p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className={`w-10 h-10 rounded-xl flex items-center justify-center ${status?.running ? 'bg-emerald-500/20 text-emerald-400' : 'bg-slate-800 text-slate-400'}`}>
              <Network className="w-5 h-5" />
            </div>
            <div>
              <div className="font-semibold text-sm flex items-center gap-2">
                <span>{status?.self?.hostName || '本机 Tailscale 节点'}</span>
                <span className={`px-2 py-0.5 rounded text-[10px] ${status?.running ? 'bg-emerald-500/20 text-emerald-300' : 'bg-slate-800 text-slate-400'}`}>
                  {status?.backendState || '检测中'}
                </span>
              </div>
              <div className="text-xs text-slate-400 font-mono mt-0.5">
                {status?.self?.tailscaleIps?.join(' / ') || (status?.installed === false ? '未检测到本机 tailscale CLI' : '未分配组网 IP')}
                {status?.self?.dnsName ? ` · ${status.self.dnsName}` : ''}
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <label className="flex items-center gap-1.5 text-xs bg-slate-950 border border-slate-800 px-3 py-2 rounded-xl cursor-pointer">
              <input
                type="checkbox"
                checked={acceptRoutes}
                onChange={(e) => handleAcceptRoutes(e.target.checked)}
                className="accent-cyan-400"
              />
              <Route className="w-3.5 h-3.5 text-cyan-400" />
              接收子网路由 (NAS/内网)
            </label>
            <button
              disabled={loading || status?.installed === false}
              onClick={handleToggle}
              className={`flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-semibold disabled:opacity-50 ${
                status?.running ? 'bg-rose-500/20 text-rose-300 hover:bg-rose-500/30' : 'bg-cyan-500 text-slate-950 hover:bg-cyan-400'
              }`}
            >
              <Power className="w-3.5 h-3.5" />
              {status?.running ? '断开组网' : '连接组网'}
            </button>
          </div>
        </div>

        {status?.installed === false && (
          <div className="bg-amber-500/10 border border-amber-500/35 rounded-xl p-3.5 space-y-2.5 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="space-y-0.5 min-w-0">
                <div className="font-semibold text-amber-300">
                  {status.error || '本机尚未安装 Tailscale CLI'}
                </div>
                <div className="text-[11px] text-amber-100/80">
                  {platform === 'ios'
                    ? 'iPhone 可点击右侧前往 App Store 安装，或直接使用下方「sing-box 原生 Tailscale 端点」（免切换系统 VPN）'
                    : platform === 'android'
                      ? '支持应用内直接下载官方 Tailscale Android 安装包，或使用下方「sing-box 原生端点」免装客户端'
                      : '点击右侧按钮直接从官方源下载对应系统安装包并自动拉起安装向导，装完点「刷新状态」即可接管'}
                </div>
              </div>
              {onInstallTailscale && (
                <button
                  disabled={installing}
                  onClick={handleInstallTailscale}
                  className="flex items-center gap-1.5 px-4 py-2 rounded-xl bg-amber-400 hover:bg-amber-300 disabled:opacity-50 text-slate-950 font-semibold shrink-0 transition"
                >
                  <Download className={`w-3.5 h-3.5 ${installing ? 'animate-bounce' : ''}`} />
                  {installing
                    ? installProgress && installProgress.percent > 0
                      ? `下载中 ${installProgress.percent}%`
                      : '正在下载安装...'
                    : platform === 'ios'
                      ? '前往 App Store 安装'
                      : '一键下载安装 Tailscale'}
                </button>
              )}
            </div>

            {installing && installProgress && (
              <div className="space-y-1 bg-slate-950/70 border border-amber-500/25 rounded-lg p-2.5 text-[11px]">
                <div className="flex items-center justify-between gap-2 text-cyan-300">
                  <span className="truncate">{installProgress.stage}</span>
                  <span className="shrink-0 font-mono">
                    {installProgress.percent > 0 ? `${installProgress.percent}% · ` : ''}
                    {formatBytes(installProgress.downloadedBytes)}
                    {installProgress.totalBytes > 0 ? ` / ${formatBytes(installProgress.totalBytes)}` : ''}
                  </span>
                </div>
                <div className="w-full h-1.5 bg-slate-800 rounded-full overflow-hidden">
                  <div
                    className={`h-full bg-gradient-to-r from-amber-400 to-cyan-400 transition-all ${
                      installProgress.percent === 0 ? 'w-1/3 animate-pulse' : ''
                    }`}
                    style={installProgress.percent === 0 ? undefined : { width: `${installProgress.percent}%` }}
                  />
                </div>
              </div>
            )}

            {installMsg && (
              <div
                className={`flex flex-wrap items-center justify-between gap-2 rounded-lg px-3 py-2 border text-[11px] ${
                  installMsg.ok
                    ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300'
                    : 'bg-rose-500/10 border-rose-500/30 text-rose-300'
                }`}
              >
                <span>{installMsg.text}</span>
                {installMsg.ok && (
                  <button
                    onClick={refresh}
                    className="px-2.5 py-1 rounded-md bg-emerald-500 text-slate-950 font-semibold shrink-0"
                  >
                    安装好了，刷新状态
                  </button>
                )}
              </div>
            )}
          </div>
        )}

        {status?.installed !== false && status?.error && (
          <div className="text-xs text-amber-300 bg-amber-500/10 border border-amber-500/30 rounded-xl px-3.5 py-2.5">
            {status.error}
          </div>
        )}

        <div className="flex flex-wrap gap-2 text-xs">
          <input
            value={authKey}
            onChange={(e) => setAuthKey(e.target.value)}
            placeholder="可选：填写 tskey-auth-... 用于免浏览器静默登录"
            className="flex-1 min-w-[220px] bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 font-mono"
          />
          {status?.currentExitNodeId && (
            <button
              disabled={loading}
              onClick={() => handleExitNode('')}
              className="px-3.5 py-2 rounded-xl bg-amber-500/20 text-amber-300 hover:bg-amber-500/30"
            >
              取消当前 Exit Node
            </button>
          )}
        </div>
      </div>

      {/* Peer 设备列表 */}
      <div className="glass-card p-5 space-y-3">
        <h2 className="text-sm font-semibold flex items-center gap-2">
          <Laptop className="w-4 h-4 text-cyan-400" />
          组网设备列表（{status?.peers.length || 0} 台）
        </h2>
        {!status || status.peers.length === 0 ? (
          <p className="text-xs text-slate-400 py-4 text-center">
            暂无在线对端设备。安装并登录 Tailscale 后，家里的 NAS、公司电脑、海外 VPS 都会出现在这里。
          </p>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
            {status.peers.map((peer) => {
              const primaryIp = peer.tailscaleIps[0] || '';
              return (
                <div key={peer.id} className="bg-slate-950/70 border border-slate-800 rounded-xl p-3.5 space-y-2 text-xs">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="font-semibold truncate flex items-center gap-1.5">
                        <span className={`w-2 h-2 rounded-full shrink-0 ${peer.online ? 'bg-emerald-400' : 'bg-slate-600'}`} />
                        <span className="truncate">{peer.hostName}</span>
                      </div>
                      <div className="text-[11px] text-slate-400 font-mono truncate mt-0.5">{primaryIp}</div>
                    </div>
                    <span className="px-2 py-0.5 rounded bg-slate-800 text-[10px] text-slate-300 shrink-0">
                      {peer.os || 'peer'}
                    </span>
                  </div>

                  <div className="flex items-center justify-between pt-1 border-t border-slate-800/80">
                    <span className="text-[11px] text-slate-400">{peer.relay ? `DERP: ${peer.relay}` : '直连 P2P'}</span>
                    {peer.exitNodeOption && primaryIp ? (
                      <button
                        disabled={loading}
                        onClick={() => handleExitNode(peer.exitNode ? '' : primaryIp)}
                        className={`px-2.5 py-1 rounded-lg text-[11px] font-medium ${
                          peer.exitNode
                            ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40'
                            : 'bg-cyan-500/15 text-cyan-300 hover:bg-cyan-500/25'
                        }`}
                      >
                        {peer.exitNode ? '当前出口 (点击取消)' : '设为 Exit Node'}
                      </button>
                    ) : (
                      <span className="text-[11px] text-slate-500">普通节点</span>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* sing-box 1.14 原生 Tailscale 端点快捷添加（免装官方客户端） */}
      <div className="glass-card p-5 space-y-3">
        <h2 className="text-sm font-semibold flex items-center gap-2">
          <Server className="w-4 h-4 text-emerald-400" />
          免客户端：添加 sing-box 1.14 原生 Tailscale 端点
        </h2>
        <p className="text-xs text-slate-400">
          内置 sing-box 1.14.9 已开启 <code className="text-cyan-300">with_tailscale</code>，无需安装官方 Tailscale 客户端即可直接把 Tailscale 出口加入 OmniVPN 节点池。
        </p>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5 text-xs">
          <input
            value={sbAuthKey}
            onChange={(e) => setSbAuthKey(e.target.value)}
            placeholder="Tailscale Auth Key (tskey-auth-...)"
            className="bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 font-mono"
          />
          <input
            value={sbExitNode}
            onChange={(e) => setSbExitNode(e.target.value)}
            placeholder="可选：Exit Node IP 或主机名 (如 100.64.0.2)"
            className="bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 font-mono"
          />
          <button
            onClick={handleCreateSingBoxEndpoint}
            className="flex items-center justify-center gap-1.5 bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-semibold rounded-xl px-4 py-2"
          >
            <Globe2 className="w-4 h-4" />
            保存到节点池
          </button>
        </div>
      </div>
    </div>
  );
};
