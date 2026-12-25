/**
 * OmniVPN（全维智联）六端共享主界面
 * 支持深浅主题实时切换、桌面侧边栏 / 移动底部导航栏自适应、底部实时真连接检查条
 */
import React, { useEffect, useState } from 'react';
import {
  Activity,
  Bell,
  Bot,
  Cpu,
  GitBranch,
  Globe,
  LayoutDashboard,
  MoreHorizontal,
  Network,
  Settings as SettingsIcon,
  ShieldCheck,
  Split,
  Wifi,
  X,
} from 'lucide-react';
import { decodeSyncPairingUri, getSyncConfigStatus } from '@omnivpn/core';
import type { AiSuggestedAction, AppStateSnapshot, AppUpdateInfo, RoutingRule, UpdateDownloadProgress } from '@omnivpn/core';
import { androidAsyncInvoke, getBridge, getInitialStateSync } from './bridge/client';
import { NotificationCenter, type AppNotification } from './components/NotificationCenter';
import type { TrafficPoint } from './components/TrafficChart';
import { AiAssistant } from './pages/AiAssistant';
import { ChainBuilder } from './pages/ChainBuilder';
import { CoresAndSync } from './pages/CoresAndSync';
import { Dashboard } from './pages/Dashboard';
import { Monitor } from './pages/Monitor';
import { Nodes } from './pages/Nodes';
import { Settings } from './pages/Settings';
import { SmartRouting } from './pages/SmartRouting';
import { Tailscale } from './pages/Tailscale';

const NAV_ITEMS = [
  { id: 'dashboard', label: '运行总览', icon: LayoutDashboard },
  { id: 'nodes', label: '配置与节点', icon: Globe },
  { id: 'routing', label: '分流规则', icon: Split },
  { id: 'chain', label: '链式代理', icon: GitBranch },
  { id: 'tailscale', label: '异地组网', icon: Network },
  { id: 'monitor', label: '实时监控', icon: Activity },
  { id: 'ai', label: '本地诊断', icon: Bot },
  { id: 'cores', label: '内核与同步', icon: Cpu },
  { id: 'settings', label: '系统设置', icon: SettingsIcon },
];

const MOBILE_PRIMARY_TABS = [
  { id: 'dashboard', label: '总览', icon: LayoutDashboard },
  { id: 'nodes', label: '节点', icon: Globe },
  { id: 'routing', label: '分流', icon: Split },
  { id: 'monitor', label: '监控', icon: Activity },
];

const MOBILE_MORE_TABS = [
  { id: 'chain', label: '链式代理', icon: GitBranch },
  { id: 'tailscale', label: '异地组网', icon: Network },
  { id: 'ai', label: '本地诊断', icon: Bot },
  { id: 'cores', label: '内核与同步', icon: Cpu },
  { id: 'settings', label: '系统设置', icon: SettingsIcon },
];

export const App: React.FC = () => {
  const bridge = getBridge();
  const [tab, setTab] = useState('dashboard');
  const [showMobileMore, setShowMobileMore] = useState(false);
  const [showNotifications, setShowNotifications] = useState(false);
  const [notifications, setNotifications] = useState<AppNotification[]>(() => {
    try {
      const raw = localStorage.getItem('omnivpn_notifications_v1');
      return raw ? (JSON.parse(raw) as AppNotification[]) : [];
    } catch {
      return [];
    }
  });
  const [state, setState] = useState<AppStateSnapshot | null>(() => getInitialStateSync());
  const [logs, setLogs] = useState<string[]>([]);
  const [trafficHistory, setTrafficHistory] = useState<TrafficPoint[]>(
    Array.from({ length: 24 }, () => ({ up: 0, down: 0 })),
  );
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [connCheckMsg, setConnCheckMsg] = useState<string>('点击检查真实连接与出口 IP');
  const [updateInfo, setUpdateInfo] = useState<AppUpdateInfo | null>(null);
  const [updateProgress, setUpdateProgress] = useState<UpdateDownloadProgress | null>(null);
  const [updateError, setUpdateError] = useState<string | null>(null);
  const [checkingUpdate, setCheckingUpdate] = useState(false);
  const [installingUpdate, setInstallingUpdate] = useState(false);
  const [tsInstallProgress, setTsInstallProgress] = useState<{
    percent: number;
    downloadedBytes: number;
    totalBytes: number;
    stage: string;
  } | null>(null);
  const [autoProbingIds, setAutoProbingIds] = useState<string[]>([]);
  const [complianceAccepted, setComplianceAccepted] = useState<boolean>(() => {
    try {
      return localStorage.getItem('omnivpn_compliance_accepted_v1') === '1';
    } catch {
      return false;
    }
  });

  const pushNotification = (
    title: string,
    opts?: { level?: AppNotification['level']; category?: string; detail?: string },
  ) => {
    const level: AppNotification['level'] =
      opts?.level ||
      (/失败|超时|错误|异常|断开/i.test(title)
        ? 'error'
        : /提醒|提示|警告/i.test(title)
          ? 'warn'
          : /成功|已启动|已连接|已保存|已更新|已导入|完成|同步/i.test(title)
            ? 'success'
            : 'info');
    const category =
      opts?.category ||
      (/同步|配对/i.test(title)
        ? '多端同步'
        : /测速|解锁|连通|延迟|带宽/i.test(title)
          ? '测速'
          : /订阅|导入|节点/i.test(title)
            ? '节点订阅'
            : /更新|版本/i.test(title)
              ? '应用更新'
              : /切换|故障/i.test(title)
                ? '故障切换'
                : '系统');
    const entry: AppNotification = {
      id: `n_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      time: Date.now(),
      level,
      category,
      title,
      detail: opts?.detail,
      read: false,
    };
    setNotifications((prev) => {
      const next = [entry, ...prev].slice(0, 100);
      try { localStorage.setItem('omnivpn_notifications_v1', JSON.stringify(next)); } catch { /* ignore */ }
      return next;
    });
  };

  const showToast = (msg: string) => {
    setToast(msg);
    pushNotification(msg);
    setTimeout(() => setToast((cur) => (cur === msg ? null : cur)), 3200);
  };

  const autoProbeAddedNodes = (newNodeIds: string[]) => {
    const ids = Array.from(new Set(newNodeIds.filter(Boolean))).slice(0, 12);
    if (ids.length === 0) return;
    const withTimeout = <T,>(promise: Promise<T>, ms: number, fallback: T): Promise<T> =>
      Promise.race([
        promise,
        new Promise<T>((resolve) => setTimeout(() => resolve(fallback), ms)),
      ]);
    void (async () => {
      const reachableIds: string[] = [];
      let idx = 0;
      const concurrency = Math.min(3, ids.length);
      await Promise.all(
        Array.from({ length: concurrency }, async () => {
          while (idx < ids.length) {
            const id = ids[idx++];
            if (!id) break;
            setAutoProbingIds((prev) => (prev.includes(id) ? prev : [...prev, id]));
            try {
              const ms = await withTimeout(bridge.testNodeLatency(id), 12000, -1);
              if (ms > 0) reachableIds.push(id);
            } catch {
              /* ignore */
            } finally {
              setAutoProbingIds((prev) => prev.filter((x) => x !== id));
            }
          }
        }),
      );
      await refreshState().catch(() => {});
      setAutoProbingIds((prev) => prev.filter((x) => !ids.includes(x)));
      showToast(`延迟测试完成：${reachableIds.length}/${ids.length} 个节点可达`);
    })();
  };

  const handleIncomingText = async (text: string) => {
    const trimmed = text.trim();
    if (!trimmed) return;
    // 识别跨端同步配对二维码 (omnivpn-sync://...)
    const syncCfg = decodeSyncPairingUri(trimmed);
    if (syncCfg) {
      try {
        const cur = await bridge.getState();
        await bridge.saveSettings({
          ...cur.settings,
          sync: { ...cur.settings.sync, ...syncCfg },
        });
        setTab('cores');
        showToast('已扫码导入跨端同步参数，正在拉取云端配置...');
        const pulled = await bridge.syncPull();
        await refreshState();
        showToast(`${pulled.message}（共 ${pulled.mergedNodes ?? 0} 个节点）`);
      } catch (e) {
        showToast(`跨端配对同步失败：${e instanceof Error ? e.message : String(e)}`);
      }
      return;
    }
    try {
      const res = await bridge.importContent(trimmed);
      const snap = await bridge.getState();
      setState(snap);
      setTab('nodes');
      showToast(`已从外部导入 ${res.nodes.length} 个节点，正在自动测试延迟...`);
      autoProbeAddedNodes(res.nodes.map((n) => n.id));
    } catch (e) {
      showToast(`外部导入失败：${e instanceof Error ? e.message : String(e)}`);
    }
  };

  const refreshState = async () => {
    const snap = await bridge.getState();
    setState(snap);
    // 同步深色/浅色主题
    const root = document.documentElement;
    if (snap.settings.theme === 'light') {
      root.classList.remove('dark');
      root.classList.add('light');
    } else {
      root.classList.remove('light');
      root.classList.add('dark');
    }
    setTrafficHistory((prev) => [
      ...prev.slice(-29),
      { up: snap.status.traffic.upBytesPerSec, down: snap.status.traffic.downBytesPerSec },
    ]);
  };

  useEffect(() => {
    refreshState();
    bridge.getRecentLogs().then(setLogs).catch(() => {});

    const unsubLog = bridge.onLog?.((line) => setLogs((prev) => [...prev.slice(-200), line]));
    const unsubStatus = bridge.onStatus?.((status) => {
      setState((prev) => (prev ? { ...prev, status } : prev));
      setTrafficHistory((prev) => [
        ...prev.slice(-29),
        { up: status.traffic.upBytesPerSec, down: status.traffic.downBytesPerSec },
      ]);
    });

    const onIncomingImport = async (evt: Event) => {
      const text = (evt as CustomEvent<string>).detail;
      if (text && text.trim()) await handleIncomingText(text);
    };
    window.addEventListener('omni-incoming-import', onIncomingImport);

    // 主动消费 Android / iOS 冷启动时通过分享/深链传入的待导入内容（避免早于 React 挂载丢失）
    if (window.omniAndroidBridge) {
      try {
        const pending = JSON.parse(window.omniAndroidBridge.invoke('consumePendingImport', '{}')) as { text?: string };
        if (pending.text && pending.text.trim()) {
          handleIncomingText(pending.text).catch(() => {});
        }
      } catch { /* ignore */ }
    } else if (window.webkit?.messageHandlers?.omniIosBridge) {
      try {
        window.webkit.messageHandlers.omniIosBridge.postMessage({ method: 'consumePendingIncoming', payload: {} });
      } catch { /* ignore */ }
    }

    const unsubProgress = bridge.onUpdateProgress?.((p) => {
      setUpdateProgress(p);
      if (p.percent >= 100) setInstallingUpdate(false);
    });
    const unsubTsProgress = bridge.onTailscaleInstallProgress?.((p) => {
      setTsInstallProgress(p);
      if (p.percent >= 100) {
        setTimeout(() => setTsInstallProgress(null), 1500);
      }
    });
    const onUpdateErr = (evt: Event) => {
      const detail = (evt as CustomEvent<{ message?: string; cancelled?: boolean }>).detail;
      setInstallingUpdate(false);
      if (detail?.cancelled) {
        setUpdateProgress(null);
        setUpdateError(null);
        showToast('已取消应用内更新下载');
      } else {
        const msg = detail?.message || '请稍后重试';
        setUpdateError(msg);
        showToast(`更新下载失败：${msg}`);
      }
    };
    window.addEventListener('omni-update-error', onUpdateErr);

    // 延迟 8 秒再在后台静默检查更新，绝不阻塞冷启动首屏渲染
    const updateTimer = setTimeout(() => {
      bridge.getState().then((snap) => {
        if (snap.settings.updater?.enabled) {
          bridge.checkAppUpdate().then((info) => {
            if (info.hasUpdate) setUpdateInfo(info);
          }).catch(() => {});
        }
      }).catch(() => {});
    }, 8000);

    // 移动端专属：订阅到期自动刷新 + 节点故障自动秒切（桌面端由 Electron main.ts 后台执行）
    const isMobileRuntime = Boolean(window.omniAndroidBridge || window.webkit?.messageHandlers?.omniIosBridge);
    let mobileSubBootTimer: ReturnType<typeof setTimeout> | null = null;
    let mobileSubInterval: ReturnType<typeof setInterval> | null = null;
    let mobileFailoverTimer: ReturnType<typeof setInterval> | null = null;
    let consecutiveFailCount = 0;

    if (isMobileRuntime) {
      const checkMobileDueSubs = async () => {
        try {
          const snap = await bridge.getState();
          const now = Date.now();
          for (const sub of snap.subscriptions || []) {
            if (!sub.enabled || !sub.url || !sub.autoUpdateHours || sub.autoUpdateHours <= 0) continue;
            const dueAt = (sub.lastUpdatedAt || 0) + sub.autoUpdateHours * 3600_000;
            if (now >= dueAt) {
              const res = await bridge.refreshSubscription(sub.id);
              pushNotification(`订阅「${sub.name}」已后台自动更新（${res.nodes.length} 节点）`, {
                level: 'success',
                category: '节点订阅',
              });
              await refreshState().catch(() => {});
            }
          }
        } catch { /* ignore */ }
      };
      mobileSubBootTimer = setTimeout(() => { void checkMobileDueSubs(); }, 20000);
      mobileSubInterval = setInterval(() => { void checkMobileDueSubs(); }, 15 * 60_000);

      mobileFailoverTimer = setInterval(async () => {
        try {
          const snap = await bridge.getState();
          const fo = snap.settings.failover;
          if (!fo?.enabled || !snap.status.connected || !snap.status.activeNodeId || snap.status.activeChainId) {
            consecutiveFailCount = 0;
            return;
          }
          const probe = await bridge.checkConnectivity();
          if (probe.ok) {
            consecutiveFailCount = 0;
            return;
          }
          consecutiveFailCount++;
          const threshold = Math.max(2, fo.failureThreshold || 2);
          if (consecutiveFailCount < threshold) return;
          consecutiveFailCount = 0;

          const candidates = snap.nodes
            .filter((n) => n.id !== snap.status.activeNodeId && (n.metrics?.latencyMs ?? 0) > 0)
            .sort((a, b) => (a.metrics?.latencyMs ?? 99999) - (b.metrics?.latencyMs ?? 99999));
          const fallback = candidates[0] || snap.nodes.find((n) => n.id !== snap.status.activeNodeId);
          if (fallback) {
            await bridge.selectNode(fallback.id);
            await refreshState().catch(() => {});
            showToast(`故障自愈：当前节点超时，已自动切换至 ${fallback.name}`);
          }
        } catch { /* ignore */ }
      }, 45000);
    }

    const timer = setInterval(() => {
      refreshState().catch(() => {});
      bridge.getRecentLogs().then(setLogs).catch(() => {});
    }, 2500);
    return () => {
      clearTimeout(updateTimer);
      if (mobileSubBootTimer) clearTimeout(mobileSubBootTimer);
      if (mobileSubInterval) clearInterval(mobileSubInterval);
      if (mobileFailoverTimer) clearInterval(mobileFailoverTimer);
      clearInterval(timer);
      window.removeEventListener('omni-incoming-import', onIncomingImport);
      window.removeEventListener('omni-update-error', onUpdateErr);
      unsubProgress?.();
      unsubTsProgress?.();
      unsubLog?.();
      unsubStatus?.();
    };
  }, []);

  useEffect(() => {
    const isLight = state?.settings.theme === 'light';
    document.documentElement.classList.toggle('light', isLight);
  }, [state?.settings.theme]);

  if (!state) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-950 text-cyan-400 text-sm">
        正在初始化 OmniVPN...
      </div>
    );
  }

  const handleCheckConnectivity = async () => {
    setConnCheckMsg('正在探测真实出口连通性...');
    try {
      const res = await bridge.checkConnectivity();
      const text = res.ok
        ? `连接正常 · 延迟 ${res.latencyMs} ms${res.exitIp ? ` · 出口 IP ${res.exitIp}` : ''}`
        : res.message;
      setConnCheckMsg(text);
      showToast(text);
    } catch (e) {
      setConnCheckMsg(`探测失败：${e instanceof Error ? e.message : String(e)}`);
    }
  };

  return (
    <div className={`min-h-screen md:h-screen md:overflow-hidden flex flex-col md:flex-row ${state.settings.theme === 'light' ? 'light bg-slate-100 text-slate-900' : 'bg-slate-950 text-slate-100'}`}>
      {/* 桌面端左侧导航栏 */}
      <aside className={`hidden md:flex md:flex-col w-64 shrink-0 overflow-y-auto border-r p-4 justify-between ${state.settings.theme === 'light' ? 'bg-white border-slate-200' : 'bg-slate-950/90 border-slate-800/80'}`}>
        <div className="space-y-6">
          <div className="flex items-center justify-between gap-2 px-1.5">
            <div className="flex items-center gap-2.5 min-w-0">
              <img
                src="./favicon.png"
                alt="OmniVPN"
                className="w-9 h-9 shrink-0 rounded-xl shadow-lg shadow-violet-500/25 object-cover"
              />
              <div className="min-w-0">
                <div className="font-bold text-sm tracking-wide">OmniVPN</div>
                <div className="text-[10px] text-slate-400 whitespace-nowrap">多内核 · 自托管 · 多端同步</div>
              </div>
            </div>
            <button
              onClick={() => setShowNotifications(true)}
              className="relative shrink-0 p-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-slate-300"
              title="通知中心"
            >
              <Bell className="w-4 h-4" />
              {notifications.some((n) => !n.read) && (
                <span className="absolute -top-0.5 -right-0.5 min-w-[16px] h-4 px-1 rounded-full bg-rose-500 text-white text-[10px] font-bold flex items-center justify-center">
                  {notifications.filter((n) => !n.read).length}
                </span>
              )}
            </button>
          </div>

          <nav className="space-y-1">
            {NAV_ITEMS.map((item) => {
              const Icon = item.icon;
              const active = tab === item.id;
              return (
                <button
                  key={item.id}
                  onClick={() => setTab(item.id)}
                  className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-xs font-medium transition ${
                    active
                      ? 'bg-cyan-500/15 text-cyan-400 border border-cyan-500/30'
                      : 'text-slate-400 hover:text-cyan-400 hover:bg-slate-900/50'
                  }`}
                >
                  <Icon className="w-4 h-4" />
                  <span>{item.label}</span>
                </button>
              );
            })}
          </nav>
        </div>

        {/* 截图同款：底部真实连接检查条 */}
        <button
          onClick={handleCheckConnectivity}
          className="text-left text-[11px] p-3 rounded-xl bg-slate-900/70 border border-slate-800 hover:border-cyan-500/40 transition space-y-1"
        >
          <div className="flex items-center justify-between">
            <span className={state.status.connected ? 'text-emerald-400 font-semibold' : 'text-slate-400'}>
              {state.status.connected ? '● 已连接' : '○ 未连接'}
            </span>
            <Wifi className="w-3.5 h-3.5 text-cyan-400" />
          </div>
          <div className="text-slate-400 truncate">{connCheckMsg}</div>
        </button>
      </aside>

      {/* 移动端顶部紧凑标题栏（含通知中心入口） */}
      <header className="md:hidden sticky top-0 z-30 flex items-center justify-between px-4 py-2.5 bg-slate-950/90 backdrop-blur-md border-b border-slate-800/80">
        <div className="flex items-center gap-2">
          <img
            src="./favicon.png"
            alt="OmniVPN"
            className="w-7 h-7 shrink-0 rounded-lg shadow-md shadow-violet-500/25 object-cover"
          />
          <span className="font-bold text-sm">OmniVPN</span>
          <span className={`text-[10px] px-1.5 py-0.5 rounded-full ${state.status.connected ? 'bg-emerald-500/20 text-emerald-300' : 'bg-slate-800 text-slate-400'}`}>
            {state.status.connected ? '已连接' : '未连接'}
          </span>
        </div>
        <button
          onClick={() => setShowNotifications(true)}
          className="relative p-1.5 rounded-xl bg-slate-900 border border-slate-800 text-slate-300"
          title="通知中心"
        >
          <Bell className="w-4 h-4" />
          {notifications.some((n) => !n.read) && (
            <span className="absolute -top-1 -right-1 min-w-[16px] h-4 px-1 rounded-full bg-rose-500 text-white text-[10px] font-bold flex items-center justify-center">
              {notifications.filter((n) => !n.read).length}
            </span>
          )}
        </button>
      </header>

      {/* 主内容区 */}
      <main className="flex-1 min-w-0 p-4 md:p-7 pb-24 md:pb-8 overflow-y-auto overflow-x-hidden">
        <div className="max-w-7xl mx-auto w-full">
        {updateInfo?.hasUpdate && tab !== 'settings' && (
          <div className="mb-4 flex flex-wrap items-center justify-between gap-2 bg-cyan-500/15 border border-cyan-500/40 rounded-xl px-4 py-2.5 text-xs">
            <span className="text-cyan-200">
              发现新版本 <strong>v{updateInfo.latestVersion}</strong>，支持直接在应用内下载安装（无需跳转浏览器）
            </span>
            <button
              onClick={() => setTab('settings')}
              className="bg-cyan-500 text-slate-950 font-semibold px-3 py-1 rounded-lg"
            >
              立即应用内更新
            </button>
          </div>
        )}
        {tab === 'dashboard' && (
          <Dashboard
            state={state}
            logs={logs}
            trafficHistory={trafficHistory}
            busy={busy}
            onToggleConnect={async () => {
              if (!complianceAccepted) return;
              setBusy(true);
              try {
                if (state.status.connected) {
                  await bridge.disconnect();
                  showToast('已断开代理连接');
                } else {
                  const st = await bridge.connect();
                  showToast(st.lastError ? `连接失败：${st.lastError}` : '已启动代理内核');
                }
                await refreshState();
                bridge.getRecentLogs().then(setLogs).catch(() => {});
              } catch (e) {
                showToast(`操作失败：${e instanceof Error ? e.message : String(e)}`);
              } finally {
                setBusy(false);
              }
            }}
            onModeChange={async (mode) => { await bridge.setProxyMode(mode); await refreshState(); showToast(`已切换为${mode === 'rule' ? '规则分流' : mode === 'global' ? '全局模式' : '直连模式'}`); }}
            onToggleSystemProxy={async (v) => { await bridge.toggleSystemProxy(v); await refreshState(); showToast(v ? '已开启系统代理' : '已关闭系统代理'); }}
            onToggleTun={async (v) => { await bridge.toggleTunMode(v); await refreshState(); showToast(v ? '已启用 TUN 虚拟网卡模式' : '已关闭 TUN 模式'); }}
            onSelectNode={async (id) => {
              await bridge.selectNode(id);
              await refreshState();
              const target = state.nodes.find((n) => n.id === id);
              showToast(target ? `已切换节点：${target.name}` : '已切换活跃节点');
            }}
            onPickFastestNode={async () => {
              let snap = await bridge.getState();
              let alive = snap.nodes
                .filter((n) => (n.metrics?.latencyMs ?? 0) > 0)
                .sort((a, b) => (a.metrics?.latencyMs ?? 99999) - (b.metrics?.latencyMs ?? 99999));
              if (alive.length === 0 && snap.nodes.length > 0) {
                showToast('尚未测速，正在自动批量测速以挑选最快节点...');
                await bridge.testAllNodes();
                snap = await bridge.getState();
                alive = snap.nodes
                  .filter((n) => (n.metrics?.latencyMs ?? 0) > 0)
                  .sort((a, b) => (a.metrics?.latencyMs ?? 99999) - (b.metrics?.latencyMs ?? 99999));
              }
              const fastest = alive[0];
              if (!fastest) {
                showToast('未找到可用节点，请检查网络或刷新订阅');
                return;
              }
              await bridge.selectNode(fastest.id);
              await refreshState();
              showToast(`已切换至最快节点：${fastest.name} (${fastest.metrics?.latencyMs} ms)`);
            }}
            onQuickClipboardImport={async () => {
              try {
                let txt = '';
                if (window.omniAndroidBridge) {
                  const res = JSON.parse(window.omniAndroidBridge.invoke('readClipboard', '{}')) as { text?: string };
                  txt = res.text || '';
                } else if (window.webkit?.messageHandlers?.omniIosBridge) {
                  const res = await androidAsyncInvoke<{ text?: string }>('readClipboardAsync', {}, 4000);
                  txt = res.text || '';
                } else {
                  txt = await navigator.clipboard.readText();
                }
                if (txt.trim()) {
                  await handleIncomingText(txt.trim());
                } else {
                  setTab('nodes');
                  showToast('剪贴板为空，请前往「配置与节点」导入');
                }
              } catch {
                setTab('nodes');
              }
            }}
            onQuickQrScan={() => {
              if (window.omniAndroidBridge) {
                window.omniAndroidBridge.invoke('scanQrCode', '{}');
              } else if (window.webkit?.messageHandlers?.omniIosBridge) {
                window.webkit.messageHandlers.omniIosBridge.postMessage({ method: 'scanQrCode', payload: {} });
              } else {
                setTab('nodes');
              }
            }}
            onSyncPull={async () => {
              const syncStatus = getSyncConfigStatus(state.settings.sync, state.status.platform);
              if (!syncStatus.configured || !syncStatus.canPull) {
                setTab('cores');
                showToast(
                  !syncStatus.configured
                    ? `尚未配置云同步（${syncStatus.reason || '请先完成配置'}），已为你打开配置页`
                    : `${syncStatus.reason || '请先完成首次加密推送'}，已为你打开配置页`,
                );
                return;
              }
              try {
                const res = await bridge.syncPull();
                await refreshState();
                showToast(`${res.message}（共 ${res.mergedNodes ?? 0} 个节点）`);
              } catch (e) {
                showToast(`同步失败：${e instanceof Error ? e.message : String(e)}`);
              }
            }}
            onNavigate={setTab}
          />
        )}

        {tab === 'nodes' && (
          <Nodes
            state={state}
            autoProbingIds={autoProbingIds}
            onImportText={async (text, name) => {
              try {
                const res = await bridge.importContent(text, name);
                await refreshState();
                showToast(
                  res.nodes.length > 0
                    ? `识别格式 ${res.detectedFormat}，已导入 ${res.nodes.length} 个节点，正在自动测试延迟...`
                    : `未导入到有效节点：${res.warnings[0] || '请检查内容格式'}`,
                );
                if (res.nodes.length > 0) {
                  autoProbeAddedNodes(res.nodes.map((n) => n.id));
                }
              } catch (e) {
                showToast(`导入失败：${e instanceof Error ? e.message : String(e)}`);
              }
            }}
            onImportUrl={async (url, name) => {
              try {
                const res = await bridge.importSubscriptionUrl(url, name);
                await refreshState();
                showToast(`订阅导入成功：共 ${res.nodes.length} 个节点，正在自动测试延迟...`);
                if (res.nodes.length > 0) {
                  autoProbeAddedNodes(res.nodes.map((n) => n.id));
                }
              } catch (e) {
                showToast(`订阅拉取失败：${e instanceof Error ? e.message : String(e)}`);
              }
            }}
            onRefreshSub={async (subId) => {
              try {
                const res = await bridge.refreshSubscription(subId);
                await refreshState();
                showToast(`订阅已刷新：共 ${res.nodes.length} 个节点，正在自动测试延迟...`);
                if (res.nodes.length > 0) {
                  autoProbeAddedNodes(res.nodes.map((n) => n.id));
                }
              } catch (e) {
                showToast(`刷新失败：${e instanceof Error ? e.message : String(e)}`);
              }
            }}
            onUpsertNode={async (node) => {
              const saved = await bridge.upsertNode(node);
              await refreshState();
              showToast(`已保存节点 ${saved.name}，正在自动测试延迟...`);
              autoProbeAddedNodes([saved.id]);
            }}
            onSaveProxyGroups={async (groups) => { await bridge.saveProxyGroups(groups); await refreshState(); showToast('策略组已更新'); }}
            onSelectNode={async (id) => { await bridge.selectNode(id); await refreshState(); showToast('已切换活跃节点'); }}
            onDeleteNode={async (id) => { await bridge.deleteNode(id); await refreshState(); }}
            onDeleteSub={async (id) => { await bridge.deleteSubscription(id); await refreshState(); }}
            onTestAll={async () => { await bridge.testAllNodes(); await refreshState(); showToast('已完成批量测速与综合智能评分'); }}
            onTestOne={async (id) => {
              const ms = await bridge.testNodeLatency(id);
              await refreshState();
              if (ms < 0) {
                showToast('节点超时，不可达');
                return;
              }
              showToast(`真实延迟：${ms} ms`);
            }}
            onTestSpeed={async (id) => { const mbps = await bridge.testNodeSpeed(id); await refreshState(); showToast(mbps > 0 ? `实测吞吐：${mbps} Mbps` : '吞吐测速失败'); }}
            onCleanDeadNodes={async () => { const n = await bridge.cleanDeadNodes(); await refreshState(); showToast(n > 0 ? `已清理 ${n} 个超时失效节点` : '当前没有超时节点'); }}
            onSaveSettings={async (s) => { await bridge.saveSettings(s); await refreshState(); showToast('测速目标已更新'); }}
            onUpdatePipeline={async (cfg) => { await bridge.updateSubStorePipeline(cfg); await refreshState(); showToast('Sub-Store 管道已应用'); }}
            onExport={(fmt) => bridge.exportNodes(fmt)}
            onNavigateChain={() => setTab('chain')}
          />
        )}

        {tab === 'routing' && (
          <SmartRouting
            state={state}
            onSaveScenarios={async (sc) => { await bridge.saveScenarios(sc); await refreshState(); }}
            onSaveRules={async (rules) => { await bridge.saveRules(rules); await refreshState(); }}
            onSaveRewrites={async (rw) => { await bridge.saveRewrites(rw); await refreshState(); }}
            onSaveOverrideScripts={async (scripts) => { await bridge.saveOverrideScripts(scripts); await refreshState(); showToast('JS 覆写脚本已保存'); }}
            onSaveSettings={async (s) => { await bridge.saveSettings(s); await refreshState(); }}
            onGetMitmStatus={() => bridge.getMitmStatus()}
            onToggleMitm={async (en) => { const st = await bridge.toggleMitm(en); showToast(st.running ? `MITM 解密代理已启动 (127.0.0.1:${st.port})` : 'MITM 解密代理已停止'); return st; }}
            onGenerateMitmCa={async () => { const st = await bridge.generateMitmCa(); showToast('已生成本地 MITM Root CA 证书'); return st; }}
            onExportMitmCaPem={() => bridge.exportMitmCaPem()}
            onReconnectNow={async () => {
              if (state.status.connected) {
                await bridge.connect();
                await refreshState();
                showToast('已重载隧道，最新分流与绕过设置已生效');
              }
            }}
          />
        )}

        {tab === 'tailscale' && (
          <Tailscale
            platform={state.status.platform}
            installProgress={tsInstallProgress}
            onGetStatus={() => bridge.getTailscaleStatus()}
            onToggle={(up, key) => bridge.tailscaleToggle(up, key)}
            onSetExitNode={(ip) => bridge.tailscaleSetExitNode(ip)}
            onSetAcceptRoutes={(acc) => bridge.tailscaleSetAcceptRoutes(acc)}
            onInstallTailscale={
              bridge.installTailscale
                ? async () => {
                    const res = await bridge.installTailscale!();
                    showToast(res.message);
                    return res;
                  }
                : undefined
            }
            onAddSingBoxTailscaleNode={async (node) => {
              await bridge.upsertNode(node);
              await refreshState();
              showToast(`已添加 Tailscale 端点：${node.name}`);
            }}
          />
        )}

        {tab === 'chain' && (
          <ChainBuilder
            state={state}
            onSaveChains={async (chains) => { await bridge.saveChains(chains); await refreshState(); showToast('链式代理方案已保存'); }}
            onSelectChain={async (id) => { await bridge.selectChain(id); await refreshState(); showToast(id ? '已启用链式代理' : '已取消链式代理'); }}
            onPreviewCompiled={() => bridge.previewCompiledConfig()}
          />
        )}

        {tab === 'monitor' && (
          <Monitor
            state={state}
            logs={logs}
            onFetchConnections={() => bridge.getConnections()}
            onCloseConnection={(id) => bridge.closeConnection(id)}
            onRefreshLogs={async () => { setLogs(await bridge.getRecentLogs()); }}
            onClearLogs={async () => { await bridge.clearLogs(); setLogs([]); showToast('日志已清空'); }}
            onPreviewConfig={() => bridge.previewCompiledConfig()}
          />
        )}

        {tab === 'ai' && (
          <AiAssistant
            state={state}
            onAskAi={(p) => bridge.askAi(p)}
            onRunDiagnostics={() => bridge.runDiagnostics()}
            onApplyRules={async (newRules) => { await bridge.saveRules([...newRules, ...state.rules]); await refreshState(); showToast(`已应用 ${newRules.length} 条 AI 规则`); }}
            onExecuteActions={async (actions: AiSuggestedAction[], newRules?: RoutingRule[]) => {
              const doneLabels: string[] = [];
              if (newRules && newRules.length > 0) {
                await bridge.saveRules([...newRules, ...state.rules]);
                doneLabels.push(`新增 ${newRules.length} 条分流规则`);
              }
              let needReconnect = false;
              for (const act of actions) {
                if (act.type === 'set_proxy_mode' && act.proxyMode) {
                  await bridge.setProxyMode(act.proxyMode);
                  doneLabels.push(act.label);
                } else if (act.type === 'switch_node' && act.nodeId) {
                  await bridge.selectNode(act.nodeId);
                  doneLabels.push(act.label);
                } else if (act.type === 'clean_dead_nodes') {
                  const n = await bridge.cleanDeadNodes();
                  doneLabels.push(`已清理 ${n} 个失效节点`);
                } else if (act.type === 'run_speedtest') {
                  await bridge.testAllNodes();
                  doneLabels.push('已完成全节点延迟测速');
                } else if (act.type === 'reconnect') {
                  needReconnect = true;
                }
              }
              if (needReconnect) {
                const cur = await bridge.getState();
                if (cur.status.connected) {
                  await bridge.connect();
                  doneLabels.push('已重载代理隧道');
                }
              }
              await refreshState();
              showToast(`AI 管家已执行：${doneLabels.join('；') || '方案已生效'}`);
            }}
            onTestAiConnection={async (cfg) => {
              if (bridge.testAiConnection) return bridge.testAiConnection(cfg);
              return { ok: false, latencyMs: -1, message: '当前端暂不支持测试连接' };
            }}
            onSaveSettings={async (s) => { await bridge.saveSettings(s); await refreshState(); }}
          />
        )}

        {tab === 'cores' && (
          <CoresAndSync
            state={state}
            onDownloadCore={async (core) => { const r = await bridge.downloadCore(core); await refreshState(); showToast(r.message); }}
            onSaveSettings={async (s) => { await bridge.saveSettings(s); await refreshState(); }}
            onSyncPush={async () => {
              try {
                const r = await bridge.syncPush();
                await refreshState();
                showToast(r.message);
                return { ok: true, message: r.message };
              } catch (e) {
                const msg = e instanceof Error ? e.message : String(e);
                showToast(`推送失败：${msg}`);
                return { ok: false, message: `推送失败：${msg}` };
              }
            }}
            onSyncPull={async () => {
              try {
                const r = await bridge.syncPull();
                const snap = await bridge.getState();
                setState(snap);
                const msg = `${r.message}（共 ${r.mergedNodes ?? 0} 节点）`;
                showToast(msg);
                return { ok: true, message: msg };
              } catch (e) {
                const msg = e instanceof Error ? e.message : String(e);
                showToast(`拉取失败：${msg}`);
                return { ok: false, message: `拉取失败：${msg}` };
              }
            }}
          />
        )}

        {tab === 'settings' && (
          <Settings
            settings={state.settings}
            platform={state.status.platform}
            updateInfo={updateInfo}
            updateProgress={updateProgress}
            updateError={updateError}
            checkingUpdate={checkingUpdate}
            installingUpdate={installingUpdate}
            onSave={async (s) => {
              await bridge.saveSettings(s);
              if (window.omniAndroidBridge) {
                try {
                  window.omniAndroidBridge.invoke('setAutoStartPref', JSON.stringify({ enabled: Boolean(s.autoStart) }));
                } catch { /* ignore */ }
              }
              await refreshState();
            }}
            onExportBackup={() => bridge.exportFullBackup()}
            onImportBackup={async (json) => { await bridge.importFullBackup(json); await refreshState(); showToast('全量配置备份已恢复'); }}
            onCheckUpdate={async () => {
              setUpdateError(null);
              setCheckingUpdate(true);
              try {
                const info = await bridge.checkAppUpdate();
                setUpdateInfo(info);
                if (info.error) showToast(info.error);
                else if (info.hasUpdate) showToast(`发现新版本 v${info.latestVersion}`);
                else showToast(`当前已是最新版本 v${info.currentVersion}`);
              } finally {
                setCheckingUpdate(false);
              }
            }}
            onInstallUpdate={async (info) => {
              setUpdateError(null);
              setInstallingUpdate(true);
              setUpdateProgress({
                percent: 0,
                downloadedBytes: 0,
                totalBytes: info.assetSize || 0,
                stage: '正在连接下载线路...',
              });
              try {
                const res = await bridge.downloadAndInstallUpdate(info);
                showToast(res.message);
                if (!res.ok) {
                  setInstallingUpdate(false);
                  setUpdateError(res.message);
                }
              } catch (e) {
                const msg = e instanceof Error ? e.message : String(e);
                setInstallingUpdate(false);
                setUpdateError(msg);
                showToast(`更新失败：${msg}`);
              }
            }}
            onCancelUpdate={async () => {
              await bridge.cancelUpdateDownload?.();
              setInstallingUpdate(false);
              setUpdateProgress(null);
              showToast('已取消下载');
            }}
            onTestAiConnection={async (cfg) => {
              if (bridge.testAiConnection) return bridge.testAiConnection(cfg);
              return { ok: false, latencyMs: -1, message: '当前端暂不支持测试连接' };
            }}
            onNavigate={setTab}
            onOpenCompliance={() => setComplianceAccepted(false)}
          />
        )}
        </div>
      </main>

      {/* 移动端底部“更多”功能抽屉 */}
      {showMobileMore && (
        <div
          className="md:hidden fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-end"
          onClick={() => setShowMobileMore(false)}
        >
          <div
            className="w-full bg-slate-900 border-t border-slate-800 rounded-t-2xl p-4 pb-6 space-y-3"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between text-xs font-semibold text-slate-300 px-1">
              <span>更多功能</span>
              <button onClick={() => setShowMobileMore(false)} className="text-slate-400 p-1">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="grid grid-cols-3 gap-2.5">
              {MOBILE_MORE_TABS.map((item) => {
                const Icon = item.icon;
                const active = tab === item.id;
                return (
                  <button
                    key={item.id}
                    onClick={() => {
                      setTab(item.id);
                      setShowMobileMore(false);
                    }}
                    className={`flex flex-col items-center gap-1.5 py-3 px-2 rounded-xl text-xs transition ${
                      active
                        ? 'bg-cyan-500/20 text-cyan-300 border border-cyan-500/40 font-semibold'
                        : 'bg-slate-950/70 text-slate-300 border border-slate-800'
                    }`}
                  >
                    <Icon className="w-5 h-5" />
                    <span>{item.label}</span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* 移动端底部导航栏（5 项均分，清晰无截断） */}
      <nav className="md:hidden fixed bottom-0 inset-x-0 z-40 bg-slate-950/95 backdrop-blur-md border-t border-slate-800 grid grid-cols-5 px-1 py-1.5">
        {MOBILE_PRIMARY_TABS.map((item) => {
          const Icon = item.icon;
          const active = tab === item.id;
          return (
            <button
              key={item.id}
              onClick={() => { setTab(item.id); setShowMobileMore(false); }}
              className={`flex flex-col items-center gap-0.5 py-1 text-[11px] ${
                active ? 'text-cyan-400 font-semibold' : 'text-slate-400'
              }`}
            >
              <Icon className="w-4 h-4" />
              <span>{item.label}</span>
            </button>
          );
        })}
        <button
          onClick={() => setShowMobileMore((v) => !v)}
          className={`flex flex-col items-center gap-0.5 py-1 text-[11px] ${
            showMobileMore || MOBILE_MORE_TABS.some((m) => m.id === tab)
              ? 'text-cyan-400 font-semibold'
              : 'text-slate-400'
          }`}
        >
          <MoreHorizontal className="w-4 h-4" />
          <span>更多</span>
        </button>
      </nav>

      {showNotifications && (
        <NotificationCenter
          notifications={notifications}
          onClose={() => setShowNotifications(false)}
          onMarkAllRead={() => {
            setNotifications((prev) => {
              const next = prev.map((n) => ({ ...n, read: true }));
              try { localStorage.setItem('omnivpn_notifications_v1', JSON.stringify(next)); } catch { /* ignore */ }
              return next;
            });
          }}
          onClearAll={() => {
            setNotifications([]);
            try { localStorage.removeItem('omnivpn_notifications_v1'); } catch { /* ignore */ }
          }}
          onMarkOneRead={(id) => {
            setNotifications((prev) => {
              const next = prev.map((n) => (n.id === id ? { ...n, read: true } : n));
              try { localStorage.setItem('omnivpn_notifications_v1', JSON.stringify(next)); } catch { /* ignore */ }
              return next;
            });
          }}
        />
      )}

      {!complianceAccepted && (
        <div className="fixed inset-0 z-[90] bg-black/80 backdrop-blur-md flex items-center justify-center p-4">
          <div className="glass-card bg-slate-900 border border-cyan-500/40 w-full max-w-lg rounded-2xl p-6 space-y-4 text-xs shadow-2xl">
            <div className="flex items-center gap-2 text-cyan-400">
              <ShieldCheck className="w-5 h-5" />
              <h2 className="text-base font-bold text-slate-100">法律法规合规与合法用途声明</h2>
            </div>
            <div className="space-y-2.5 text-slate-300 leading-relaxed">
              <p>
                <strong>OmniVPN Open</strong> 是纯非商业开源本地网络协议与弱网传输调试工具，<strong>不内置任何服务器、节点或线路</strong>，不提供任何联网接入、推荐或商业代理服务。
              </p>
              <p>
                使用本软件必须严格遵守<strong>《中华人民共和国刑法》《中华人民共和国网络安全法》《计算机信息网络国际联网管理暂行规定》</strong>及所在地全部法律法规。严禁将本软件用于未经电信主管部门批准的跨境国际联网信道建设、非法经营、绕过网络监管或任何违法犯罪活动。
              </p>
              <p>
                可选按需下载的第三方组件 <code>yamabiko</code>（Tsubasa 协议）受 <strong>PolyForm Noncommercial License</strong> 约束，仅限个人非商业技术学习研究，不得用于任何商业用途。
              </p>
            </div>
            <button
              onClick={() => {
                setComplianceAccepted(true);
                try { localStorage.setItem('omnivpn_compliance_accepted_v1', '1'); } catch { /* ignore */ }
              }}
              className="w-full py-2.5 rounded-xl bg-cyan-500 hover:bg-cyan-400 text-slate-950 font-bold text-xs transition"
            >
              我已阅读并承诺仅在合法合规范围内使用
            </button>
          </div>
        </div>
      )}

      {toast && (
        <div className="fixed bottom-16 md:bottom-6 right-4 md:right-6 z-50 bg-slate-900 border border-cyan-500/40 text-cyan-200 text-xs px-4 py-2.5 rounded-xl shadow-2xl">
          {toast}
        </div>
      )}
    </div>
  );
};
