/**
 * 可视化链式代理编排器（融合 NekoRay / NekoBox 链式转发）
 * 支持自由组合「本机 -> 前置中转节点 -> 落地家宽 VPS -> 目标出口」并实时校验环路与预览编译配置
 */
import React, { useState } from 'react';
import { ArrowRight, CheckCircle2, Code, GitBranch, Plus, Trash2, AlertTriangle } from 'lucide-react';
import { generateId, validateChainProxy } from '@omnivpn/core';
import type { AppStateSnapshot, ChainProxyConfig, CompiledCoreBundle } from '@omnivpn/core';

interface Props {
  state: AppStateSnapshot;
  onSaveChains: (chains: ChainProxyConfig[]) => void;
  onSelectChain: (chainId: string | null) => void;
  onPreviewCompiled: () => Promise<CompiledCoreBundle>;
}

export const ChainBuilder: React.FC<Props> = ({
  state,
  onSaveChains,
  onSelectChain,
  onPreviewCompiled,
}) => {
  const [name, setName] = useState('机场中转 -> 家宽落地');
  const [hops, setHops] = useState<string[]>(['', '']);
  const [compiled, setCompiled] = useState<CompiledCoreBundle | null>(null);

  const draftChain: ChainProxyConfig = {
    id: 'draft',
    name,
    enabled: true,
    hopNodeIds: hops.filter(Boolean),
  };
  const validation = validateChainProxy(draftChain, state.nodes);

  const handleAddChain = () => {
    if (!validation.valid) return;
    const newChain: ChainProxyConfig = {
      id: generateId('chain'),
      name: name.trim() || '自定义链式代理',
      enabled: true,
      hopNodeIds: hops.filter(Boolean),
    };
    onSaveChains([newChain, ...state.chains]);
  };

  const handlePreview = async () => {
    const bundle = await onPreviewCompiled();
    setCompiled(bundle);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold">可视化链式代理编排</h1>
          <p className="text-xs text-slate-400">
            自动编译为 sing-box (detour) / Mihomo (dialer-proxy) / Xray (dialerProxy)，轻松实现「专线中转 + 海外家宽原生 IP 落地」
          </p>
        </div>
        <button
          onClick={handlePreview}
          className="flex items-center gap-1.5 bg-slate-800 hover:bg-slate-700 text-xs px-3.5 py-2 rounded-xl"
        >
          <Code className="w-4 h-4 text-cyan-400" />
          预览编译后内核配置
        </button>
      </div>

      {/* 编排画布 */}
      <div className="glass-card p-6 space-y-4">
        <div className="flex flex-wrap items-center gap-3">
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="链路方案名称"
            className="bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-xs w-64 max-w-full"
          />
          <button
            onClick={() => setHops([...hops, ''])}
            className="text-xs px-3 py-2 rounded-xl bg-slate-800 hover:bg-slate-700"
          >
            + 增加一跳
          </button>
          <button
            disabled={!validation.valid}
            onClick={handleAddChain}
            className="flex items-center gap-1 text-xs px-4 py-2 rounded-xl bg-cyan-500 disabled:opacity-40 text-slate-950 font-semibold"
          >
            <Plus className="w-4 h-4" />
            保存链式方案
          </button>
        </div>

        {/* 拓扑可视化连线 */}
        <div className="flex flex-wrap items-center gap-3 py-4 overflow-x-auto">
          <div className="px-4 py-3 rounded-xl bg-slate-800/80 border border-slate-700 text-xs font-semibold shrink-0">
            本机流量入口
          </div>
          {hops.map((hopId, idx) => (
            <React.Fragment key={idx}>
              <ArrowRight className="w-4 h-4 text-cyan-400 shrink-0" />
              <div className="p-3 rounded-xl bg-slate-950 border border-cyan-500/40 space-y-1.5 min-w-[200px]">
                <div className="flex items-center justify-between text-[11px] text-cyan-300">
                  <span>{idx === 0 ? '第 1 跳 · 前置中转' : idx === hops.length - 1 ? `第 ${idx + 1} 跳 · 落地出口` : `第 ${idx + 1} 跳 · 中继`}</span>
                  {hops.length > 2 && (
                    <button
                      onClick={() => setHops(hops.filter((_, i) => i !== idx))}
                      className="text-slate-500 hover:text-rose-400"
                    >
                      ×
                    </button>
                  )}
                </div>
                <select
                  value={hopId}
                  onChange={(e) => setHops(hops.map((v, i) => (i === idx ? e.target.value : v)))}
                  className="w-full bg-slate-900 border border-slate-800 rounded-lg px-2 py-1.5 text-xs"
                >
                  <option value="">选择节点...</option>
                  {state.nodes.map((n) => (
                    <option key={n.id} value={n.id}>
                      {n.emoji || ''} {n.name} ({n.protocol})
                    </option>
                  ))}
                </select>
              </div>
            </React.Fragment>
          ))}
          <ArrowRight className="w-4 h-4 text-emerald-400 shrink-0" />
          <div className="px-4 py-3 rounded-xl bg-emerald-500/15 border border-emerald-500/40 text-emerald-300 text-xs font-semibold shrink-0">
            目标网站 (原生 IP)
          </div>
        </div>

        {/* 校验状态 */}
        {!validation.valid && (
          <div className="flex items-center gap-2 text-xs text-amber-300 bg-amber-500/10 border border-amber-500/30 rounded-xl px-3 py-2">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>{validation.errors.join('；')}</span>
          </div>
        )}
      </div>

      {/* 已保存的链式方案 */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {state.chains.map((chain) => {
          const active = state.status.activeChainId === chain.id;
          return (
            <div
              key={chain.id}
              className={`glass-card p-4 space-y-3 ${active ? 'border-cyan-400 ring-1 ring-cyan-400/40' : ''}`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 font-semibold text-sm">
                  <GitBranch className="w-4 h-4 text-cyan-400" />
                  {chain.name}
                  {active && <CheckCircle2 className="w-4 h-4 text-emerald-400" />}
                </div>
                <div className="flex items-center gap-2">
                  <button
                    onClick={() => onSelectChain(active ? null : chain.id)}
                    className={`text-xs px-3 py-1 rounded-lg ${active ? 'bg-emerald-500 text-slate-950 font-semibold' : 'bg-slate-800 hover:bg-slate-700'}`}
                  >
                    {active ? '取消启用' : '启用该链路'}
                  </button>
                  <button
                    onClick={() => onSaveChains(state.chains.filter((c) => c.id !== chain.id))}
                    className="text-slate-500 hover:text-rose-400"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-1.5 text-xs text-slate-300">
                {chain.hopNodeIds.map((id, i) => {
                  const n = state.nodes.find((x) => x.id === id);
                  return (
                    <React.Fragment key={id}>
                      {i > 0 && <ArrowRight className="w-3.5 h-3.5 text-cyan-400" />}
                      <span className="px-2 py-1 rounded-lg bg-slate-950 border border-slate-800">
                        {n ? `${n.emoji || ''} ${n.name}` : id}
                      </span>
                    </React.Fragment>
                  );
                })}
              </div>
            </div>
          );
        })}
      </div>

      {/* 编译预览 */}
      {compiled && (
        <div className="glass-card p-5 space-y-2">
          <div className="flex items-center justify-between text-xs">
            <span className="font-semibold text-cyan-300">
              自动调度内核：{compiled.primaryCore}（格式：{compiled.configFormat.toUpperCase()}，侧车插件：{compiled.sidecarPlugins.length} 个）
            </span>
            <button onClick={() => setCompiled(null)} className="text-slate-400 hover:text-white">
              收起
            </button>
          </div>
          <pre className="bg-slate-950 border border-slate-800 rounded-xl p-3 text-[11px] font-mono text-slate-300 max-h-80 overflow-auto">
            {compiled.configContent}
          </pre>
        </div>
      )}
    </div>
  );
};
