/**
 * 自定义策略组弹窗（支持 select / url-test / fallback / load-balance）
 */
import React, { useState } from 'react';
import { Layers, Save, X } from 'lucide-react';
import { generateId } from '@omnivpn/core';
import type { ProxyGroupConfig, UnifiedNode } from '@omnivpn/core';

interface Props {
  nodes: UnifiedNode[];
  onClose: () => void;
  onSave: (group: ProxyGroupConfig) => void;
}

export const ProxyGroupModal: React.FC<Props> = ({ nodes, onClose, onSave }) => {
  const [name, setName] = useState('AI 优选策略组');
  const [type, setType] = useState<ProxyGroupConfig['type']>('url-test');
  const [selectedIds, setSelectedIds] = useState<string[]>(nodes.slice(0, 5).map((n) => n.id));
  const [url, setUrl] = useState('https://www.gstatic.com/generate_204');
  const [intervalSec, setIntervalSec] = useState(60);

  const toggle = (id: string) => {
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="glass-card bg-slate-900 w-full max-w-lg max-h-[90vh] overflow-y-auto p-5 space-y-4 text-xs">
        <div className="flex items-center justify-between">
          <h3 className="font-bold text-sm flex items-center gap-2">
            <Layers className="w-4 h-4 text-cyan-400" />
            添加 [策略组]
          </h3>
          <button onClick={onClose} className="text-slate-400 hover:text-white">
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <label className="space-y-1">
            <span className="text-slate-400">策略组名称</span>
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2"
            />
          </label>
          <label className="space-y-1">
            <span className="text-slate-400">策略类型</span>
            <select
              value={type}
              onChange={(e) => setType(e.target.value as ProxyGroupConfig['type'])}
              className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2"
            >
              <option value="select">手动选择 (select)</option>
              <option value="url-test">自动测速优选 (url-test)</option>
              <option value="fallback">自动故障转移 (fallback)</option>
              <option value="load-balance">负载均衡 (load-balance)</option>
            </select>
          </label>
        </div>

        {type !== 'select' && (
          <div className="grid grid-cols-3 gap-2">
            <label className="col-span-2 space-y-1">
              <span className="text-slate-400">测速 URL</span>
              <input
                value={url}
                onChange={(e) => setUrl(e.target.value)}
                className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 font-mono"
              />
            </label>
            <label className="space-y-1">
              <span className="text-slate-400">间隔 (秒)</span>
              <input
                type="number"
                value={intervalSec}
                onChange={(e) => setIntervalSec(Number(e.target.value) || 60)}
                className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2"
              />
            </label>
          </div>
        )}

        <div className="space-y-1.5">
          <div className="text-slate-400">勾选策略组成员节点（已选 {selectedIds.length} 个）：</div>
          <div className="max-h-48 overflow-y-auto space-y-1 bg-slate-950/70 border border-slate-800 rounded-xl p-2">
            {nodes.length === 0 ? (
              <div className="text-slate-500 p-2 text-center">暂无节点，请先导入或手动添加节点</div>
            ) : (
              nodes.map((n) => (
                <label key={n.id} className="flex items-center gap-2 px-2 py-1.5 rounded-lg hover:bg-slate-800/60 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={selectedIds.includes(n.id)}
                    onChange={() => toggle(n.id)}
                    className="accent-cyan-400"
                  />
                  <span className="truncate flex-1">{n.emoji || '🌐'} {n.name}</span>
                  <span className="text-[10px] uppercase text-cyan-400">{n.protocol}</span>
                </label>
              ))
            )}
          </div>
        </div>

        <div className="flex justify-end gap-2">
          <button onClick={onClose} className="px-4 py-2 rounded-xl bg-slate-800">取消</button>
          <button
            disabled={!name.trim() || selectedIds.length === 0}
            onClick={() => {
              onSave({ id: generateId('grp'), name: name.trim(), type, nodeIds: selectedIds, url, intervalSec });
              onClose();
            }}
            className="flex items-center gap-1.5 px-4 py-2 rounded-xl bg-cyan-500 disabled:opacity-40 text-slate-950 font-semibold"
          >
            <Save className="w-3.5 h-3.5" />
            保存策略组
          </button>
        </div>
      </div>
    </div>
  );
};
