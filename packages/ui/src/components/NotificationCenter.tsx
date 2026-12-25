/**
 * 全端通知中心抽屉
 * 持久化记录连接状态、故障自动切换、订阅更新、外网测速、跨端同步与版本更新通知
 */
import React, { useState } from 'react';
import { AlertTriangle, Bell, CheckCheck, CheckCircle2, Info, Trash2, X, XCircle } from 'lucide-react';

export interface AppNotification {
  id: string;
  time: number;
  level: 'info' | 'success' | 'warn' | 'error';
  category: string;
  title: string;
  detail?: string;
  read: boolean;
}

interface Props {
  notifications: AppNotification[];
  onClose: () => void;
  onMarkAllRead: () => void;
  onClearAll: () => void;
  onMarkOneRead: (id: string) => void;
}

export const NotificationCenter: React.FC<Props> = ({
  notifications,
  onClose,
  onMarkAllRead,
  onClearAll,
  onMarkOneRead,
}) => {
  const [filter, setFilter] = useState<'all' | 'unread' | 'alerts'>('all');

  const visible = notifications.filter((n) => {
    if (filter === 'unread') return !n.read;
    if (filter === 'alerts') return n.level === 'warn' || n.level === 'error';
    return true;
  });

  const unreadCount = notifications.filter((n) => !n.read).length;

  const renderIcon = (level: AppNotification['level']) => {
    if (level === 'success') return <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />;
    if (level === 'warn') return <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />;
    if (level === 'error') return <XCircle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />;
    return <Info className="w-4 h-4 text-cyan-400 shrink-0 mt-0.5" />;
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex justify-end"
      onClick={onClose}
    >
      <div
        className="w-full max-w-md h-full bg-slate-950 border-l border-slate-800 flex flex-col shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* 顶栏 */}
        <div className="p-4 border-b border-slate-800 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Bell className="w-4 h-4 text-cyan-400" />
            <h2 className="font-bold text-sm">通知中心</h2>
            {unreadCount > 0 && (
              <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-cyan-500/20 text-cyan-300">
                {unreadCount} 未读
              </span>
            )}
          </div>
          <div className="flex items-center gap-1.5 text-xs">
            <button
              onClick={onMarkAllRead}
              className="flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-900 hover:bg-slate-800 text-slate-300"
              title="全部标为已读"
            >
              <CheckCheck className="w-3.5 h-3.5 text-emerald-400" />
              已读
            </button>
            <button
              onClick={onClearAll}
              className="flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-900 hover:bg-slate-800 text-slate-400 hover:text-rose-300"
              title="清空全部通知"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
            <button onClick={onClose} className="p-1 text-slate-400 hover:text-slate-200">
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* 过滤标签 */}
        <div className="px-4 py-2.5 border-b border-slate-800/80 flex gap-2 text-xs">
          {(
            [
              { id: 'all', label: `全部 (${notifications.length})` },
              { id: 'unread', label: `未读 (${unreadCount})` },
              { id: 'alerts', label: '异常告警' },
            ] as const
          ).map((f) => (
            <button
              key={f.id}
              onClick={() => setFilter(f.id)}
              className={`px-3 py-1 rounded-lg transition ${
                filter === f.id ? 'bg-cyan-500 text-slate-950 font-semibold' : 'bg-slate-900 text-slate-400 hover:text-slate-200'
              }`}
            >
              {f.label}
            </button>
          ))}
        </div>

        {/* 通知列表 */}
        <div className="flex-1 overflow-y-auto p-3 space-y-2">
          {visible.length === 0 ? (
            <div className="py-16 text-center text-xs text-slate-500 space-y-1">
              <Bell className="w-8 h-8 mx-auto opacity-30 mb-2" />
              <div>暂无通知记录</div>
              <div className="text-[11px]">连接切换、测速结果、订阅刷新、故障自愈与跨端同步事件都会汇总在这里</div>
            </div>
          ) : (
            visible.map((item) => (
              <div
                key={item.id}
                onClick={() => !item.read && onMarkOneRead(item.id)}
                className={`rounded-xl border p-3 text-xs space-y-1 transition cursor-pointer ${
                  item.read
                    ? 'bg-slate-900/40 border-slate-800/60 text-slate-300'
                    : 'bg-slate-900/90 border-cyan-500/30 text-slate-100'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-start gap-2 min-w-0">
                    {renderIcon(item.level)}
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="px-1.5 py-0.5 rounded bg-slate-800 text-[10px] text-cyan-300">{item.category}</span>
                        <span className="font-medium break-all">{item.title}</span>
                      </div>
                      {item.detail && <div className="text-[11px] text-slate-400 mt-1 break-all">{item.detail}</div>}
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    {!item.read && <span className="w-2 h-2 rounded-full bg-cyan-400" />}
                    <span className="text-[10px] text-slate-500 font-mono">
                      {new Date(item.time).toLocaleTimeString()}
                    </span>
                  </div>
                </div>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
};
