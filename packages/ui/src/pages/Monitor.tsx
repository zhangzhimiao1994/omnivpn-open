/**
 * 实时连接监控与内核日志排查台
 * 支持：实时活跃连接、2 秒自动刷新完整内核日志、错误过滤、一键复制/清空日志、
 * 查看当前实际编译下发的内核配置 JSON
 */
import React, { useEffect, useState } from 'react';
import { Activity, Code2, Copy, RefreshCw, Terminal, Trash2, XCircle } from 'lucide-react';
import type { ActiveConnection, AppStateSnapshot, CompiledCoreBundle } from '@omnivpn/core';
import { formatBytes } from '../bridge/client';

interface Props {
  state: AppStateSnapshot;
  logs: string[];
  onFetchConnections: () => Promise<ActiveConnection[]>;
  onCloseConnection: (id: string) => Promise<void>;
  onRefreshLogs: () => Promise<void>;
  onClearLogs: () => Promise<void>;
  onPreviewConfig: () => Promise<CompiledCoreBundle>;
}

export const Monitor: React.FC<Props> = ({
  state,
  logs,
  onFetchConnections,
  onCloseConnection,
  onRefreshLogs,
  onClearLogs,
  onPreviewConfig,
}) => {
  const [connections, setConnections] = useState<ActiveConnection[]>([]);
  const [filter, setFilter] = useState('');
  const [logFilter, setLogFilter] = useState<'all' | 'errors'>('all');
  const [compiledConfig, setCompiledConfig] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const refresh = async () => {
    const [list] = await Promise.all([
      onFetchConnections().catch(() => [] as ActiveConnection[]),
      onRefreshLogs().catch(() => {}),
    ]);
    setConnections(list);
  };

  useEffect(() => {
    refresh();
    const timer = setInterval(refresh, 2000);
    return () => clearInterval(timer);
  }, []);

  const visible = connections.filter((c) =>
    !filter.trim()
      ? true
      : c.host.toLowerCase().includes(filter.toLowerCase()) ||
        (c.processName || '').toLowerCase().includes(filter.toLowerCase()) ||
        c.rule.toLowerCase().includes(filter.toLowerCase()),
  );

  const visibleLogs =
    logFilter === 'errors'
      ? logs.filter((l) => /error|fail|fatal|panic|warn|超时|失败|提示/i.test(l))
      : logs;

  const handleCopyLogs = () => {
    const text = visibleLogs.join('\n');
    if (window.omniAndroidBridge) {
      window.omniAndroidBridge.invoke('writeClipboard', JSON.stringify({ text }));
    } else if (window.webkit?.messageHandlers?.omniIosBridge) {
      window.webkit.messageHandlers.omniIosBridge.postMessage({ method: 'writeClipboard', payload: { text } });
    } else {
      navigator.clipboard?.writeText(text);
    }
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold">实时连接与日志排查台</h1>
          <p className="text-xs text-slate-400">
            实时追踪内核输出日志、活跃连接与命中规则（Fake-IP：{state.settings.fakeIp ? '开启' : '关闭'}）
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            onClick={async () => {
              if (compiledConfig !== null) {
                setCompiledConfig(null);
              } else {
                const b = await onPreviewConfig();
                setCompiledConfig(b.configContent);
              }
            }}
            className="flex items-center gap-1.5 bg-slate-800 hover:bg-slate-700 text-xs px-3 py-2 rounded-xl"
          >
            <Code2 className="w-3.5 h-3.5 text-emerald-400" />
            {compiledConfig !== null ? '收起内核配置' : '查看内核配置 JSON'}
          </button>
          <button onClick={refresh} className="flex items-center gap-1.5 bg-slate-800 hover:bg-slate-700 text-xs px-3 py-2 rounded-xl">
            <RefreshCw className="w-3.5 h-3.5 text-cyan-400" />
            刷新
          </button>
        </div>
      </div>

      {/* 当前编译配置预览（排查节点/DNS/路由问题） */}
      {compiledConfig !== null && (
        <div className="glass-card p-4 space-y-2 text-xs">
          <div className="flex items-center justify-between">
            <span className="font-semibold text-emerald-300">当前下发给内核的完整配置</span>
            <button
              onClick={() => navigator.clipboard?.writeText(compiledConfig)}
              className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700"
            >
              复制配置
            </button>
          </div>
          <pre className="bg-slate-950 border border-slate-800 rounded-xl p-3 max-h-64 overflow-auto font-mono text-[11px] text-cyan-200">
            {compiledConfig}
          </pre>
        </div>
      )}

      {/* 内核实时日志（置顶方便排障） */}
      <div className="glass-card p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-semibold flex items-center gap-2">
            <Terminal className="w-4 h-4 text-cyan-400" />
            多内核实时日志流（{visibleLogs.length} / {logs.length} 条）
          </h2>
          <div className="flex flex-wrap items-center gap-1.5 text-xs">
            <button
              onClick={() => setLogFilter('all')}
              className={`px-2.5 py-1 rounded-lg ${logFilter === 'all' ? 'bg-cyan-500 text-slate-950 font-semibold' : 'bg-slate-800 text-slate-300'}`}
            >
              全部
            </button>
            <button
              onClick={() => setLogFilter('errors')}
              className={`px-2.5 py-1 rounded-lg ${logFilter === 'errors' ? 'bg-rose-500 text-white font-semibold' : 'bg-slate-800 text-slate-300'}`}
            >
              仅警告/错误
            </button>
            <button
              onClick={handleCopyLogs}
              className="flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-cyan-300"
            >
              <Copy className="w-3.5 h-3.5" />
              {copied ? '已复制' : '复制日志'}
            </button>
            <button
              onClick={onClearLogs}
              className="flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-rose-300"
            >
              <Trash2 className="w-3.5 h-3.5" />
              清空
            </button>
          </div>
        </div>
        <div className="bg-slate-950 border border-slate-800 rounded-xl p-3 h-72 overflow-y-auto font-mono text-[11px] space-y-1 text-slate-300 select-text break-all">
          {visibleLogs.length === 0 ? (
            <div className="text-slate-500">等待内核输出日志...（连接节点或执行延迟测试后将实时显示）</div>
          ) : (
            visibleLogs.map((rawLine, i) => {
              const line = rawLine.replace(/\x1b\[[0-9;]*[a-zA-Z]/g, '');
              return (
                <div
                  key={i}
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
              );
            })
          )}
        </div>
      </div>

      {/* 活跃连接表 */}
      <div className="glass-card p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-sm font-semibold flex items-center gap-2">
            <Activity className="w-4 h-4 text-emerald-400" />
            活跃连接（{visible.length}）
          </h2>
          <input
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            placeholder="过滤域名 / 进程 / 规则..."
            className="bg-slate-950 border border-slate-800 rounded-xl px-3 py-1.5 text-xs w-full sm:w-56"
          />
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-xs text-left">
            <thead className="text-slate-400 border-b border-slate-800">
              <tr>
                <th className="py-2 pr-3">目标主机</th>
                <th className="py-2 pr-3">协议</th>
                <th className="py-2 pr-3">命中规则</th>
                <th className="py-2 pr-3">出站链路</th>
                <th className="py-2 pr-3">上传 / 下载</th>
                <th className="py-2 text-right">操作</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/60">
              {visible.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-8 text-center text-slate-500">
                    当前暂无活跃代理连接（连接内核后将通过 External Controller 实时拉取）
                  </td>
                </tr>
              ) : (
                visible.map((c) => (
                  <tr key={c.id} className="hover:bg-slate-800/30">
                    <td className="py-2 pr-3 font-mono">{c.host}:{c.port}</td>
                    <td className="py-2 pr-3 uppercase text-cyan-300">{c.network}</td>
                    <td className="py-2 pr-3 text-slate-300">{c.rule}</td>
                    <td className="py-2 pr-3 text-emerald-300">{c.chain.join(' → ')}</td>
                    <td className="py-2 pr-3 text-slate-400">
                      ↑{formatBytes(c.uploadBytes)} / ↓{formatBytes(c.downloadBytes)}
                    </td>
                    <td className="py-2 text-right">
                      <button
                        onClick={() => onCloseConnection(c.id)}
                        className="text-slate-400 hover:text-rose-400"
                        title="断开此连接"
                      >
                        <XCircle className="w-4 h-4 inline" />
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
