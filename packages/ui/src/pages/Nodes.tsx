/**
 * 节点与 Sub-Store 订阅中心（完整集成截图能力）
 * - 顶部配置项分组标签 (Default / 高级 / 订阅分组)
 * - 多功能「+ 添加配置项」菜单：扫描二维码 / 从剪贴板导入 / 从本地文件导入 / 添加策略组 / 添加链式代理 / 逐协议手动新建
 * - IP 隐私脱敏开关、单节点可视化编辑、分享、测速评分、Sub-Store 清洗与多格式导出
 */
import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  CheckCircle2,
  ClipboardPaste,
  Copy,
  Download,
  Edit3,
  FileUp,
  Gauge,
  GitBranch,
  Layers,
  Plus,
  QrCode,
  RefreshCw,
  Search,
  Sparkles,
  Trash2,
  Upload,
  Zap,
} from 'lucide-react';
import { encodeNodeToUri, generateId } from '@omnivpn/core';
import type {
  AppSettings,
  AppStateSnapshot,
  ProtocolType,
  ProxyGroupConfig,
  SubStorePipelineConfig,
  UnifiedNode,
} from '@omnivpn/core';
import { formatBytes, maskHost } from '../bridge/client';
import { NodeEditorModal } from '../components/NodeEditorModal';
import { ProxyGroupModal } from '../components/ProxyGroupModal';
import { QrCodeModal } from '../components/QrCodeModal';

interface Props {
  state: AppStateSnapshot;
  autoProbingIds?: string[];
  onImportText: (text: string, name?: string) => Promise<void>;
  onImportUrl: (url: string, name?: string) => Promise<void>;
  onRefreshSub: (subId: string) => Promise<void>;
  onUpsertNode: (node: UnifiedNode) => Promise<void>;
  onSaveProxyGroups: (groups: ProxyGroupConfig[]) => Promise<void>;
  onSelectNode: (id: string) => void;
  onDeleteNode: (id: string) => void;
  onDeleteSub: (id: string) => void;
  onTestAll: () => Promise<void>;
  onTestOne: (id: string) => Promise<void>;
  onTestSpeed: (id: string) => Promise<void>;
  onCleanDeadNodes: () => Promise<void>;
  onSaveSettings: (settings: AppSettings) => Promise<void>;
  onUpdatePipeline: (cfg: SubStorePipelineConfig) => Promise<void>;
  onExport: (format: 'uri' | 'base64-uri' | 'clash-yaml' | 'surge-ini') => Promise<string>;
  onNavigateChain: () => void;
}

const QUICK_ADD_PROTOCOLS: Array<{ protocol: ProtocolType; label: string }> = [
  { protocol: 'vmess', label: '添加 [VMess]' },
  { protocol: 'vless', label: '添加 [VLESS / Reality]' },
  { protocol: 'shadowsocks', label: '添加 [Shadowsocks]' },
  { protocol: 'shadowsocksr', label: '添加 [ShadowsocksR]' },
  { protocol: 'socks5', label: '添加 [SOCKS]' },
  { protocol: 'http', label: '添加 [HTTP]' },
  { protocol: 'trojan', label: '添加 [Trojan]' },
  { protocol: 'wireguard', label: '添加 [WireGuard]' },
  { protocol: 'amneziawg', label: '添加 [AmneziaWG]' },
  { protocol: 'hysteria2', label: '添加 [Hysteria2]' },
  { protocol: 'tuic', label: '添加 [TUIC]' },
  { protocol: 'anytls', label: '添加 [AnyTLS]' },
  { protocol: 'openvpn', label: '添加 [OpenVPN]' },
  { protocol: 'naive', label: '添加 [NaiveProxy]' },
  { protocol: 'tsubasa', label: '添加 [Tsubasa (非商业桌面桥接)]' },
];

const SAMPLE_MULTI_PROTOCOL = `vless://22222222-2222-2222-2222-222222222222@vless.example.com:443?encryption=none&flow=xtls-rprx-vision&security=reality&sni=example.com&fp=chrome&pbk=DEMO_PUBKEY&sid=1a2b#Example-VLESS
hy2://demo-hy2-pass@hy2.example.com:443?sni=hy2.example.com&obfs=salamander&obfs-password=obfs123#Example-Hysteria2
tuic://33333333-3333-3333-3333-333333333333:demo-pass@tuic.example.com:443?sni=tuic.example.com&congestion_control=bbr#Example-TUIC
anytls://demo-anytls@anytls.example.com:443?sni=anytls.example.com#Example-AnyTLS
amneziawg://DEMO_PRIV@awg.example.com:51820?publickey=DEMO_PUB&jc=4&jmin=40&jmax=70#Example-AmneziaWG
tsubasa://demo-pass@tsubasa.example.com:443?obfs=tls&look=quic&sni=tsubasa.example.com&ip=10.9.0.2/24&paths=4&transport=udp#Example-Tsubasa-Desktop`;

export const Nodes: React.FC<Props> = ({
  state,
  autoProbingIds,
  onImportText,
  onImportUrl,
  onRefreshSub,
  onUpsertNode,
  onSaveProxyGroups,
  onSelectNode,
  onDeleteNode,
  onDeleteSub,
  onTestAll,
  onTestOne,
  onTestSpeed,
  onCleanDeadNodes,
  onSaveSettings,
  onUpdatePipeline,
  onExport,
  onNavigateChain,
}) => {
  const [search, setSearch] = useState('');
  const [sortBy, setSortBy] = useState<'default' | 'score' | 'latency' | 'region' | 'name'>('default');
  const [nodeFilter, setNodeFilter] = useState<'all' | 'alive'>('all');
  const [activeGroup, setActiveGroup] = useState('ALL');
  const [showAddMenu, setShowAddMenu] = useState(false);
  const [showImport, setShowImport] = useState(false);
  const [importTab, setImportTab] = useState<'text' | 'url' | 'qr'>('text');
  const [rawText, setRawText] = useState('');
  const [subUrl, setSubUrl] = useState('');
  const [subName, setSubName] = useState('');
  const [testing, setTesting] = useState(false);
  const [testProgress, setTestProgress] = useState<{ done: number; total: number } | null>(null);
  const [confirmCleanDead, setConfirmCleanDead] = useState(false);
  const [importing, setImporting] = useState(false);
  const [refreshingSubId, setRefreshingSubId] = useState<string | null>(null);
  const [speedNodeId, setSpeedNodeId] = useState<string | null>(null);
  const [testingNodeId, setTestingNodeId] = useState<string | null>(null);
  const [qrTarget, setQrTarget] = useState<{ title: string; subtitle?: string; value: string } | null>(null);
  const [exportPreview, setExportPreview] = useState<string | null>(null);
  const isMobileRuntime = typeof window !== 'undefined' && Boolean(window.omniAndroidBridge || window.webkit?.messageHandlers?.omniIosBridge);
  const [editorTarget, setEditorTarget] = useState<{ node?: UnifiedNode | null; protocol?: ProtocolType } | null>(null);
  const [showGroupModal, setShowGroupModal] = useState(false);
  const [addMenuPos, setAddMenuPos] = useState({ left: 12, top: 80, width: 272, maxHeight: 460 });
  const addBtnRef = useRef<HTMLButtonElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const qrInputRef = useRef<HTMLInputElement | null>(null);

  const computeAddMenuPos = () => {
    const rect = addBtnRef.current?.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const width = Math.min(272, vw - 24);
    if (!rect) return { left: 12, top: 80, width, maxHeight: Math.min(480, vh - 96) };
    const left = Math.max(12, Math.min(rect.left, vw - width - 12));
    const spaceBelow = vh - rect.bottom - 16;
    const top = spaceBelow >= 240 ? rect.bottom + 8 : Math.max(12, vh - Math.min(460, vh - 24) - 12);
    const maxHeight = Math.max(200, Math.min(520, vh - top - 16));
    return { left, top, width, maxHeight };
  };

  useEffect(() => {
    if (!showAddMenu) return;
    const updatePos = () => setAddMenuPos(computeAddMenuPos());
    updatePos();
    window.addEventListener('resize', updatePos);
    window.addEventListener('scroll', updatePos, true);
    return () => {
      window.removeEventListener('resize', updatePos);
      window.removeEventListener('scroll', updatePos, true);
    };
  }, [showAddMenu]);

  // 分组列表与各组计数
  const groups = useMemo(() => {
    const counts = new Map<string, number>();
    for (const n of state.nodes) {
      const g = n.groupName || 'Default';
      counts.set(g, (counts.get(g) || 0) + 1);
    }
    return Array.from(counts.entries());
  }, [state.nodes]);

  const filterStats = useMemo(() => {
    const base = state.nodes.filter((n) => activeGroup === 'ALL' || (n.groupName || 'Default') === activeGroup);
    return {
      all: base.length,
      alive: base.filter((n) => (n.metrics?.latencyMs ?? 0) > 0).length,
      dead: state.nodes.filter((n) => n.metrics?.latencyMs !== undefined && n.metrics.latencyMs < 0).length,
    };
  }, [state.nodes, activeGroup]);

  const filteredNodes = useMemo(() => {
    const list = state.nodes.filter((n) => {
      if (activeGroup !== 'ALL' && (n.groupName || 'Default') !== activeGroup) return false;
      if (nodeFilter === 'alive' && !((n.metrics?.latencyMs ?? 0) > 0)) return false;
      if (search.trim()) {
        const q = search.toLowerCase();
        return (
          n.name.toLowerCase().includes(q) ||
          n.server.toLowerCase().includes(q) ||
          n.protocol.toLowerCase().includes(q) ||
          (n.region || '').toLowerCase().includes(q)
        );
      }
      return true;
    });
    if (sortBy === 'score') {
      return [...list].sort((a, b) => (b.metrics?.score ?? -1) - (a.metrics?.score ?? -1));
    }
    if (sortBy === 'latency') {
      const val = (ms?: number) => (ms === undefined || ms < 0 ? 999999 : ms);
      return [...list].sort((a, b) => val(a.metrics?.latencyMs) - val(b.metrics?.latencyMs));
    }
    if (sortBy === 'region') {
      return [...list].sort((a, b) => (a.region || 'zzz').localeCompare(b.region || 'zzz', 'zh-CN'));
    }
    if (sortBy === 'name') {
      return [...list].sort((a, b) => a.name.localeCompare(b.name, 'zh-CN'));
    }
    return list;
  }, [state.nodes, activeGroup, nodeFilter, search, sortBy]);

  const handleClipboardImport = async () => {
    setShowAddMenu(false);
    try {
      let txt = '';
      if (window.omniAndroidBridge) {
        const res = JSON.parse(window.omniAndroidBridge.invoke('readClipboard', '{}')) as { text?: string };
        txt = res.text || '';
      } else {
        txt = await navigator.clipboard.readText();
      }
      if (txt.trim()) {
        setImporting(true);
        try {
          await onImportText(txt.trim());
        } finally {
          setImporting(false);
        }
      } else {
        setShowImport(true);
      }
    } catch {
      setShowImport(true);
    }
  };

  const handleFileImport = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const text = await file.text();
    await onImportText(text, file.name.replace(/\.[^.]+$/, ''));
    e.target.value = '';
  };

  const handleQrImageImport = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const Detector = (window as unknown as { BarcodeDetector?: new (opts: { formats: string[] }) => { detect(img: ImageBitmap): Promise<Array<{ rawValue: string }>> } }).BarcodeDetector;
      if (Detector) {
        const bmp = await createImageBitmap(file);
        const det = new Detector({ formats: ['qr_code'] });
        const results = await det.detect(bmp);
        if (results[0]?.rawValue) {
          await onImportText(results[0].rawValue, '二维码扫描导入');
          setShowImport(false);
          return;
        }
      }
      setImportTab('text');
      setShowImport(true);
    } finally {
      e.target.value = '';
    }
  };

  const handleImportSubmit = async () => {
    setImporting(true);
    try {
      if (importTab === 'url' && subUrl.trim()) {
        await onImportUrl(subUrl.trim(), subName.trim() || undefined);
        setSubUrl('');
      } else if (rawText.trim()) {
        await onImportText(rawText.trim(), subName.trim() || undefined);
        setRawText('');
      }
      setSubName('');
      setShowImport(false);
    } finally {
      setImporting(false);
    }
  };

  const pipeline = state.subStorePipeline;

  return (
    <div className="space-y-5">
      {/* 隐藏文件/二维码选择器 */}
      <input
        ref={fileInputRef}
        type="file"
        accept=".yaml,.yml,.json,.conf,.ovpn,.txt"
        className="hidden"
        onChange={handleFileImport}
      />
      <input
        ref={qrInputRef}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={handleQrImageImport}
      />

      {/* 顶部标题与截图同款「+ 添加配置项」下拉菜单 */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold">配置项与 Sub-Store 订阅中心</h1>
          <p className="text-xs text-slate-400">
            支持扫码 / 剪贴板 / 本地文件 / 订阅 URL 导入、自定义策略组、链式代理与全部 20+ 协议可视化编辑
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 relative">
          <div className="relative">
            <button
              ref={addBtnRef}
              onClick={() => {
                if (!showAddMenu) setAddMenuPos(computeAddMenuPos());
                setShowAddMenu((v) => !v);
              }}
              className="flex items-center gap-1.5 bg-cyan-500 hover:bg-cyan-400 text-slate-950 font-semibold text-xs px-4 py-2 rounded-xl transition"
            >
              <Plus className="w-4 h-4" />
              添加配置项
            </button>

            {showAddMenu && (
              <>
                <div
                  className="fixed inset-0 z-40"
                  onClick={() => setShowAddMenu(false)}
                />
                <div
                  style={{
                    left: addMenuPos.left,
                    top: addMenuPos.top,
                    width: addMenuPos.width,
                    maxHeight: addMenuPos.maxHeight,
                  }}
                  className="fixed z-50 overflow-y-auto glass-card bg-slate-900 border border-slate-700 py-1.5 shadow-2xl text-xs"
                >
                <button
                  onClick={() => {
                    setShowAddMenu(false);
                    if (window.omniAndroidBridge) {
                      window.omniAndroidBridge.invoke('scanQrCode', '{}');
                    } else if (window.webkit?.messageHandlers?.omniIosBridge) {
                      window.webkit.messageHandlers.omniIosBridge.postMessage({ method: 'scanQrCode', payload: {} });
                    } else {
                      qrInputRef.current?.click();
                    }
                  }}
                  className="w-full flex items-center gap-2.5 px-4 py-2 hover:bg-slate-800 text-left"
                >
                  <QrCode className="w-4 h-4 text-cyan-400" /> {window.omniAndroidBridge || window.webkit?.messageHandlers?.omniIosBridge ? '摄像头扫一扫' : '识别二维码图片'}
                </button>
                <button
                  onClick={handleClipboardImport}
                  className="w-full flex items-center gap-2.5 px-4 py-2 hover:bg-slate-800 text-left"
                >
                  <ClipboardPaste className="w-4 h-4 text-emerald-400" /> 从剪贴板导入
                </button>
                <button
                  onClick={() => { setShowAddMenu(false); fileInputRef.current?.click(); }}
                  className="w-full flex items-center gap-2.5 px-4 py-2 hover:bg-slate-800 text-left"
                >
                  <FileUp className="w-4 h-4 text-violet-400" /> 从本地导入（YAML/JSON/OVPN）
                </button>
                <button
                  onClick={() => { setShowAddMenu(false); setImportTab('url'); setShowImport(true); }}
                  className="w-full flex items-center gap-2.5 px-4 py-2 hover:bg-slate-800 text-left"
                >
                  <Download className="w-4 h-4 text-sky-400" /> 添加订阅链接 URL
                </button>
                <div className="my-1 border-t border-slate-800" />
                <button
                  onClick={() => { setShowAddMenu(false); setShowGroupModal(true); }}
                  className="w-full flex items-center gap-2.5 px-4 py-2 hover:bg-slate-800 text-left text-cyan-300 font-medium"
                >
                  <Layers className="w-4 h-4" /> 添加 [策略组]
                </button>
                <button
                  onClick={() => { setShowAddMenu(false); onNavigateChain(); }}
                  className="w-full flex items-center gap-2.5 px-4 py-2 hover:bg-slate-800 text-left text-emerald-300 font-medium"
                >
                  <GitBranch className="w-4 h-4" /> 添加 [链式代理]
                </button>
                <div className="my-1 border-t border-slate-800" />
                {QUICK_ADD_PROTOCOLS.map((item) => (
                  <button
                    key={item.protocol}
                    onClick={() => {
                      setShowAddMenu(false);
                      setEditorTarget({ node: null, protocol: item.protocol });
                    }}
                    className="w-full px-4 py-2 hover:bg-slate-800 text-left text-slate-200"
                  >
                    {item.label}
                  </button>
                ))}
                </div>
              </>
            )}
          </div>

          <button
            disabled={testing || state.nodes.length === 0}
            onClick={async () => {
              setTesting(true);
              const total = filteredNodes.length || state.nodes.length;
              setTestProgress({ done: 0, total });
              try {
                if (filteredNodes.length > 0 && filteredNodes.length <= 24) {
                  let done = 0;
                  for (const n of filteredNodes) {
                    try { await onTestOne(n.id); } catch { /* ignore */ }
                    done++;
                    setTestProgress({ done, total });
                  }
                } else {
                  await onTestAll();
                }
              } finally {
                setTesting(false);
                setTestProgress(null);
              }
            }}
            className="flex items-center gap-1.5 bg-slate-800 hover:bg-slate-700 disabled:opacity-50 text-xs px-3.5 py-2 rounded-xl transition"
          >
            <Gauge className={`w-4 h-4 text-emerald-400 ${testing ? 'animate-spin' : ''}`} />
            {testing
              ? testProgress
                ? `测速中 ${testProgress.done}/${testProgress.total}`
                : '批量测速中...'
              : '批量测速'}
          </button>
          <button
            onClick={async () => setExportPreview(await onExport('clash-yaml'))}
            className="flex items-center gap-1.5 bg-slate-800 hover:bg-slate-700 text-xs px-3 py-2 rounded-xl"
          >
            <Upload className="w-3.5 h-3.5 text-cyan-400" />
            导出 Clash
          </button>
        </div>
      </div>

      {/* 截图同款：顶部配置项分组标签栏 */}
      <div className="flex items-center gap-2 overflow-x-auto pb-1">
        <button
          onClick={() => setActiveGroup('ALL')}
          className={`flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-xs shrink-0 transition ${
            activeGroup === 'ALL'
              ? 'bg-cyan-500 text-slate-950 font-semibold'
              : 'bg-slate-900 border border-slate-800 text-slate-300 hover:border-slate-700'
          }`}
        >
          全部配置
          <span className="px-1.5 py-0.2 rounded-full text-[10px] bg-black/20">{state.nodes.length}</span>
        </button>
        {groups.map(([gName, count]) => (
          <button
            key={gName}
            onClick={() => setActiveGroup(gName)}
            className={`flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-xs shrink-0 transition ${
              activeGroup === gName
                ? 'bg-cyan-500 text-slate-950 font-semibold'
                : 'bg-slate-900 border border-slate-800 text-slate-300 hover:border-slate-700'
            }`}
          >
            {gName}
            <span className="px-1.5 py-0.2 rounded-full text-[10px] bg-black/20">{count}</span>
          </button>
        ))}
      </div>

      {/* Sub-Store 清洗流水线条 */}
      <div className="glass-card p-3.5 flex flex-wrap items-center justify-between gap-3 text-xs">
        <div className="flex items-center gap-2 font-medium text-cyan-300">
          <Sparkles className="w-4 h-4" />
          Sub-Store 清洗：
        </div>
        <div className="flex flex-wrap items-center gap-3.5">
          {(
            [
              { key: 'deduplicate', label: '指纹去重' },
              { key: 'filterInvalidInfoNodes', label: '过滤信息节点' },
              { key: 'autoDetectRegion', label: '自动国旗' },
              { key: 'autoExtractMultiplier', label: '倍率识别' },
              { key: 'autoTagFeatures', label: '特征标签' },
            ] as const
          ).map((item) => (
            <label key={item.key} className="flex items-center gap-1.5 cursor-pointer text-slate-300">
              <input
                type="checkbox"
                checked={pipeline[item.key]}
                onChange={(e) => onUpdatePipeline({ ...pipeline, [item.key]: e.target.checked })}
                className="accent-cyan-400"
              />
              {item.label}
            </label>
          ))}
        </div>
      </div>

      {/* 自定义策略组展示区 */}
      {state.proxyGroups.length > 0 && (
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          {state.proxyGroups.map((g) => (
            <div key={g.id} className="glass-card p-3.5 flex items-center justify-between text-xs">
              <div>
                <div className="font-semibold flex items-center gap-1.5 text-cyan-300">
                  <Layers className="w-3.5 h-3.5" />
                  {g.name}
                </div>
                <div className="text-slate-400 mt-0.5">
                  策略：{g.type} · 成员：{g.nodeIds.length} 个节点
                </div>
              </div>
              <button
                onClick={() => onSaveProxyGroups(state.proxyGroups.filter((x) => x.id !== g.id))}
                className="text-slate-500 hover:text-rose-400"
              >
                <Trash2 className="w-4 h-4" />
              </button>
            </div>
          ))}
        </div>
      )}

      {/* 订阅列表（含流量进度、到期时间与一键刷新） */}
      {state.subscriptions.length > 0 && (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2.5">
          {state.subscriptions.map((sub) => {
            const used = (sub.uploadBytes || 0) + (sub.downloadBytes || 0);
            const total = sub.totalBytes || 0;
            const expireText = sub.expireAt ? new Date(sub.expireAt).toLocaleDateString() : '';
            return (
              <div key={sub.id} className="glass-card p-3 flex items-center justify-between gap-2 text-xs">
                <div className="min-w-0 space-y-0.5">
                  <div className="font-semibold truncate">{sub.name}</div>
                  <div className="text-[11px] text-slate-400">
                    {sub.nodeCount} 节点{total > 0 ? ` · ${formatBytes(used)} / ${formatBytes(total)}` : ''}{expireText ? ` · 到期 ${expireText}` : ''}
                  </div>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  {sub.url && (
                    <button
                      disabled={refreshingSubId === sub.id}
                      onClick={async () => {
                        setRefreshingSubId(sub.id);
                        try { await onRefreshSub(sub.id); } finally { setRefreshingSubId(null); }
                      }}
                      className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-cyan-400"
                      title="刷新订阅"
                    >
                      <RefreshCw className={`w-3.5 h-3.5 ${refreshingSubId === sub.id ? 'animate-spin' : ''}`} />
                    </button>
                  )}
                  <button onClick={() => onDeleteSub(sub.id)} className="p-1.5 text-slate-500 hover:text-rose-400" title="删除订阅">
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* 搜索栏 + 排序与批量清理超时节点 */}
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative flex-1 min-w-[200px]">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="搜索节点名、服务器、地区或协议..."
            className="w-full bg-slate-900 border border-slate-800 rounded-xl pl-9 pr-3 py-2 text-xs focus:outline-none focus:border-cyan-500"
          />
        </div>
        <select
          value={sortBy}
          onChange={(e) => setSortBy(e.target.value as typeof sortBy)}
          className="bg-slate-900 border border-slate-800 rounded-xl px-3 py-2 text-xs"
        >
          <option value="default">默认排序</option>
          <option value="score">按综合评分</option>
          <option value="latency">按延迟升序</option>
          <option value="region">按地区分组</option>
          <option value="name">按名称排序</option>
        </select>
        {confirmCleanDead ? (
          <div className="flex items-center gap-1.5">
            <button
              onClick={async () => {
                setConfirmCleanDead(false);
                await onCleanDeadNodes();
              }}
              className="bg-rose-500 hover:bg-rose-400 text-slate-950 font-semibold text-xs px-3 py-2 rounded-xl"
            >
              确认清理 ({filterStats.dead})
            </button>
            <button
              onClick={() => setConfirmCleanDead(false)}
              className="bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs px-2.5 py-2 rounded-xl"
            >
              取消
            </button>
          </div>
        ) : (
          <button
            onClick={() => {
              if (filterStats.dead === 0) {
                void onCleanDeadNodes();
              } else {
                setConfirmCleanDead(true);
              }
            }}
            className="flex items-center gap-1 bg-slate-900 border border-slate-800 hover:border-rose-500/50 text-slate-300 hover:text-rose-300 text-xs px-3 py-2 rounded-xl"
          >
            <Trash2 className="w-3.5 h-3.5" /> 清理超时节点{filterStats.dead > 0 ? ` (${filterStats.dead})` : ''}
          </button>
        )}
      </div>

      {/* 可用性快捷筛选胶囊 */}
      <div className="flex flex-wrap items-center gap-1.5 text-xs">
        {(
          [
            { id: 'all', label: `全部 (${filterStats.all})` },
            { id: 'alive', label: `仅可用 (${filterStats.alive})` },
          ] as const
        ).map((pill) => (
          <button
            key={pill.id}
            onClick={() => setNodeFilter(pill.id)}
            className={`px-3 py-1 rounded-full border transition ${
              nodeFilter === pill.id
                ? 'bg-cyan-500/20 border-cyan-500/50 text-cyan-300 font-semibold'
                : 'bg-slate-900/70 border-slate-800 text-slate-400 hover:text-slate-200'
            }`}
          >
            {pill.label}
          </button>
        ))}
      </div>

      {/* 节点卡片网格 */}
      {filteredNodes.length === 0 ? (
        <div className="glass-card p-10 text-center space-y-3">
          <p className="text-sm text-slate-400">当前分组暂无节点，点击右上角「+ 添加配置项」或一键导入全协议示例</p>
          <div className="flex justify-center gap-3">
            <button
              onClick={() => setShowImport(true)}
              className="bg-cyan-500 hover:bg-cyan-400 text-slate-950 font-semibold text-xs px-4 py-2 rounded-xl"
            >
              万能导入
            </button>
            <button
              onClick={() => onImportText(SAMPLE_MULTI_PROTOCOL, 'Default')}
              className="bg-slate-800 hover:bg-slate-700 text-xs px-4 py-2 rounded-xl"
            >
              导入 6 协议示例节点
            </button>
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 xl:grid-cols-2 gap-3">
          {filteredNodes.map((node) => {
            const isActive = state.status.activeNodeId === node.id;
            const lat = node.metrics?.latencyMs;
            const score = node.metrics?.score;
            const isAutoProbing = autoProbingIds?.includes(node.id) ?? false;
            const isTesting = testingNodeId === node.id || isAutoProbing;
            const protoBadge =
              node.protocol === 'vless' && node.tls?.reality
                ? 'VLESS / reality'
                : node.protocol === 'tsubasa'
                  ? 'TSUBASA (非商业桌面桥接)'
                  : node.protocol.toUpperCase();
            return (
              <div
                key={node.id}
                onClick={() => onSelectNode(node.id)}
                className={`glass-card p-4 min-w-0 overflow-hidden cursor-pointer transition-all hover:border-cyan-500/50 ${
                  isActive ? 'border-cyan-400 ring-1 ring-cyan-400/40 bg-cyan-950/20' : ''
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 font-semibold text-sm truncate">
                      <span>{node.emoji || '🌐'}</span>
                      <span className="truncate">{node.name}</span>
                      {isActive && <CheckCircle2 className="w-4 h-4 text-cyan-400 shrink-0" />}
                    </div>
                    <div className="text-[11px] text-slate-400 mt-1 font-mono truncate">
                      {maskHost(node.server, state.settings.maskServerIp)} : {node.port}
                    </div>
                  </div>
                  <span className="px-2 py-0.5 rounded-md text-[10px] font-bold bg-amber-500/15 text-amber-300 border border-amber-500/30 shrink-0">
                    {protoBadge}
                  </span>
                </div>

                <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap gap-1">
                    {node.protocol === 'tsubasa' && isMobileRuntime && (
                      <span className="px-1.5 py-0.5 text-[10px] rounded bg-amber-500/20 text-amber-300 border border-amber-500/30">
                        仅桌面端可用
                      </span>
                    )}
                    {(node.tags || [])
                      .filter((t) => t !== 'AI可用' && t !== '流媒体')
                      .slice(0, 3)
                      .map((t) => (
                        <span key={t} className="px-1.5 py-0.5 text-[10px] rounded bg-slate-800 text-slate-300">
                          {t}
                        </span>
                      ))}
                    {node.metrics?.downloadMbps ? (
                      <span className="px-1.5 py-0.5 text-[10px] rounded bg-sky-500/15 text-sky-300">
                        {node.metrics.downloadMbps} Mbps
                      </span>
                    ) : null}
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    {score !== undefined && <span className="text-[11px] font-semibold text-cyan-300">{score}分</span>}
                    <button
                      disabled={isTesting}
                      onClick={async (e) => {
                        e.stopPropagation();
                        setTestingNodeId(node.id);
                        try { await onTestOne(node.id); } finally { setTestingNodeId(null); }
                      }}
                      className={`text-[11px] px-2 py-0.5 rounded-md disabled:opacity-50 ${
                        lat === undefined
                          ? 'bg-slate-800 text-slate-400'
                          : lat < 0
                            ? 'bg-rose-500/20 text-rose-300'
                            : lat < 150
                              ? 'bg-emerald-500/20 text-emerald-300'
                              : 'bg-amber-500/20 text-amber-300'
                      }`}
                    >
                      {isTesting ? '测速中...' : lat === undefined ? '测速' : lat < 0 ? '超时' : `${lat} ms`}
                    </button>
                    <button
                      disabled={speedNodeId === node.id}
                      onClick={async (e) => {
                        e.stopPropagation();
                        setSpeedNodeId(node.id);
                        try { await onTestSpeed(node.id); } finally { setSpeedNodeId(null); }
                      }}
                      className="text-slate-400 hover:text-sky-400 disabled:opacity-40"
                      title="下载吞吐测速"
                    >
                      <Zap className="w-3.5 h-3.5" />
                    </button>
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        setQrTarget({
                          title: node.name,
                          subtitle: `${node.protocol.toUpperCase()} · ${maskHost(node.server, state.settings.maskServerIp)}:${node.port}`,
                          value: encodeNodeToUri(node),
                        });
                      }}
                      className="text-slate-400 hover:text-cyan-400"
                      title="二维码分享"
                    >
                      <QrCode className="w-3.5 h-3.5" />
                    </button>
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        onUpsertNode({ ...node, id: generateId('node'), name: `${node.name} (副本)` });
                      }}
                      className="text-slate-400 hover:text-violet-400"
                      title="克隆节点"
                    >
                      <Copy className="w-3.5 h-3.5" />
                    </button>
                    <button
                      onClick={(e) => { e.stopPropagation(); setEditorTarget({ node }); }}
                      className="text-slate-400 hover:text-cyan-400"
                      title="编辑节点参数"
                    >
                      <Edit3 className="w-3.5 h-3.5" />
                    </button>
                    <button
                      onClick={(e) => { e.stopPropagation(); onDeleteNode(node.id); }}
                      className="text-slate-500 hover:text-rose-400"
                      title="删除节点"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* 二维码分享弹窗 */}
      {qrTarget && (
        <QrCodeModal
          title={qrTarget.title}
          subtitle={qrTarget.subtitle}
          value={qrTarget.value}
          onClose={() => setQrTarget(null)}
        />
      )}

      {/* 节点手动新建 / 编辑弹窗 */}
      {editorTarget && (
        <NodeEditorModal
          initialNode={editorTarget.node}
          initialProtocol={editorTarget.protocol}
          existingGroups={groups.map(([g]) => g)}
          onClose={() => setEditorTarget(null)}
          onSave={onUpsertNode}
        />
      )}

      {/* 自定义策略组弹窗 */}
      {showGroupModal && (
        <ProxyGroupModal
          nodes={state.nodes}
          onClose={() => setShowGroupModal(false)}
          onSave={(grp) => onSaveProxyGroups([grp, ...state.proxyGroups])}
        />
      )}

      {/* 万能导入弹窗 */}
      {showImport && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="glass-card w-full max-w-xl max-h-[90vh] overflow-y-auto p-6 space-y-4 bg-slate-900">
            <div className="flex items-center justify-between">
              <h3 className="font-bold text-base">万能零门槛导入</h3>
              <button onClick={() => setShowImport(false)} className="text-xs text-slate-400">关闭</button>
            </div>
            <div className="flex gap-2 text-xs">
              <button onClick={() => setImportTab('text')} className={`px-3 py-1.5 rounded-lg ${importTab === 'text' ? 'bg-cyan-500 text-slate-950 font-semibold' : 'bg-slate-800'}`}>粘贴配置/URI</button>
              <button onClick={() => setImportTab('url')} className={`px-3 py-1.5 rounded-lg ${importTab === 'url' ? 'bg-cyan-500 text-slate-950 font-semibold' : 'bg-slate-800'}`}>订阅链接 URL</button>
            </div>
            <input
              value={subName}
              onChange={(e) => setSubName(e.target.value)}
              placeholder="分组/订阅名称（默认 Default）"
              className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-xs"
            />
            {importTab === 'url' ? (
              <input
                value={subUrl}
                onChange={(e) => setSubUrl(e.target.value)}
                placeholder="https://example.com/subscribe?token=..."
                className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-xs"
              />
            ) : (
              <textarea
                rows={7}
                value={rawText}
                onChange={(e) => setRawText(e.target.value)}
                placeholder="粘贴任意协议链接、Clash YAML、sing-box JSON、Surge INI、WireGuard/AmneziaWG .conf 或 OpenVPN .ovpn..."
                className="w-full bg-slate-950 border border-slate-800 rounded-xl p-3 text-xs font-mono"
              />
            )}
            <div className="flex justify-end gap-2">
              <button onClick={() => setShowImport(false)} className="px-4 py-2 text-xs rounded-xl bg-slate-800">取消</button>
              <button disabled={importing} onClick={handleImportSubmit} className="px-4 py-2 text-xs rounded-xl bg-cyan-500 disabled:opacity-50 text-slate-950 font-semibold">
                {importing ? '正在拉取解析...' : '识别并导入'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 导出预览弹窗 */}
      {exportPreview !== null && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="glass-card w-full max-w-2xl max-h-[90vh] overflow-y-auto p-6 space-y-3 bg-slate-900">
            <div className="flex items-center justify-between">
              <h3 className="font-bold text-sm">Sub-Store 转换导出预览</h3>
              <button onClick={() => setExportPreview(null)} className="text-xs text-slate-400">关闭</button>
            </div>
            <textarea readOnly rows={12} value={exportPreview} className="w-full bg-slate-950 border border-slate-800 rounded-xl p-3 text-xs font-mono text-cyan-200" />
            <div className="flex justify-end">
              <button onClick={() => navigator.clipboard?.writeText(exportPreview)} className="px-4 py-2 text-xs rounded-xl bg-cyan-500 text-slate-950 font-semibold">复制到剪贴板</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
