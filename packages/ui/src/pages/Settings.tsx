/**
 * 全功能高级设置中心（6 大分组：端口接入 / TUN 路由 / DNS 与 Hosts / 协议增强抗封锁 / Geo 规则库与测速 / 隐私外观与备份）
 */
import React, { useRef, useState } from 'react';
import { Bot, Copy, Download, Eye, EyeOff, Plus, RefreshCw, Settings as SettingsIcon, Trash2, Upload } from 'lucide-react';
import { AI_PROVIDER_PRESETS, APP_VERSION } from '@omnivpn/core';
import type { AiProviderMode, AppSettings, AppUpdateInfo, UpdateDownloadProgress } from '@omnivpn/core';
import { formatBytes } from '../bridge/client';

interface Props {
  settings: AppSettings;
  platform?: string;
  updateInfo: AppUpdateInfo | null;
  updateProgress: UpdateDownloadProgress | null;
  updateError?: string | null;
  checkingUpdate: boolean;
  installingUpdate: boolean;
  onSave: (settings: AppSettings) => void;
  onExportBackup: () => Promise<string>;
  onImportBackup: (json: string) => Promise<void>;
  onCheckUpdate: () => Promise<void>;
  onInstallUpdate: (info: AppUpdateInfo) => Promise<void>;
  onCancelUpdate?: () => Promise<void>;
  onTestAiConnection?: (cfg?: AppSettings['ai']) => Promise<{ ok: boolean; latencyMs: number; message: string }>;
  onNavigate?: (tab: string) => void;
  onOpenCompliance?: () => void;
}

export const Settings: React.FC<Props> = ({
  settings,
  platform,
  updateInfo,
  updateProgress,
  updateError,
  checkingUpdate,
  installingUpdate,
  onSave,
  onExportBackup,
  onImportBackup,
  onCheckUpdate,
  onInstallUpdate,
  onCancelUpdate,
  onTestAiConnection,
  onNavigate,
  onOpenCompliance,
}) => {
  const [hostDomain, setHostDomain] = useState('');
  const [hostIp, setHostIp] = useState('');
  const [copiedCmd, setCopiedCmd] = useState<string | null>(null);
  const [showAiKey, setShowAiKey] = useState(false);
  const [testingAi, setTestingAi] = useState(false);
  const [aiTestResult, setAiTestResult] = useState<{ ok: boolean; message: string } | null>(null);
  const backupRef = useRef<HTMLInputElement | null>(null);
  const isIos = platform === 'ios' || (typeof window !== 'undefined' && Boolean(window.webkit?.messageHandlers?.omniIosBridge));
  const isAndroid = platform === 'android' || (typeof window !== 'undefined' && Boolean(window.omniAndroidBridge));

  const handleAiModeChange = (mode: AiProviderMode) => {
    const preset = AI_PROVIDER_PRESETS.find((p) => p.id === mode);
    onSave({
      ...settings,
      ai: {
        ...settings.ai,
        mode,
        apiBaseUrl: preset ? preset.defaultBaseUrl : settings.ai.apiBaseUrl,
        model: preset ? preset.defaultModel : settings.ai.model,
      },
    });
    setAiTestResult(null);
  };

  const handleTestAi = async () => {
    if (!onTestAiConnection) return;
    setTestingAi(true);
    setAiTestResult(null);
    try {
      const r = await onTestAiConnection(settings.ai);
      setAiTestResult({ ok: r.ok, message: r.message });
    } catch (e) {
      setAiTestResult({ ok: false, message: e instanceof Error ? e.message : String(e) });
    } finally {
      setTestingAi(false);
    }
  };

  const copyTerminalCmd = (shell: 'bash' | 'powershell') => {
    const port = settings.mixedPort;
    const cmd =
      shell === 'powershell'
        ? `$env:HTTP_PROXY="http://127.0.0.1:${port}"; $env:HTTPS_PROXY="http://127.0.0.1:${port}"; $env:ALL_PROXY="socks5://127.0.0.1:${port}"`
        : `export http_proxy=http://127.0.0.1:${port} https_proxy=http://127.0.0.1:${port} all_proxy=socks5://127.0.0.1:${port}`;
    navigator.clipboard?.writeText(cmd);
    setCopiedCmd(shell);
    setTimeout(() => setCopiedCmd(null), 1800);
  };

  const addCustomHost = () => {
    if (!hostDomain.trim() || !hostIp.trim()) return;
    onSave({
      ...settings,
      customHosts: { ...(settings.customHosts || {}), [hostDomain.trim()]: hostIp.trim() },
    });
    setHostDomain('');
    setHostIp('');
  };

  const handleExportBackup = async () => {
    const json = await onExportBackup();
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `omnivpn-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-5 text-xs">
      <input
        ref={backupRef}
        type="file"
        accept=".json"
        className="hidden"
        onChange={async (e) => {
          const file = e.target.files?.[0];
          if (!file) return;
          await onImportBackup(await file.text());
          e.target.value = '';
        }}
      />

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold flex items-center gap-2">
            <SettingsIcon className="w-5 h-5 text-cyan-400" />
            全功能高级设置中心
          </h1>
          <p className="text-slate-400">
            涵盖 Clash Verge / v2rayN / Exclave / NekoBox / Surge 全部核心参数，修改后即时同步编译到底层多内核
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {onOpenCompliance && (
            <button onClick={onOpenCompliance} className="flex items-center gap-1.5 bg-cyan-500/15 hover:bg-cyan-500/25 border border-cyan-500/30 text-cyan-300 px-3 py-2 rounded-xl">
              合规与合法用途声明
            </button>
          )}
          <button onClick={handleExportBackup} className="flex items-center gap-1.5 bg-slate-800 hover:bg-slate-700 px-3 py-2 rounded-xl">
            <Download className="w-3.5 h-3.5 text-cyan-400" /> 导出全量备份
          </button>
          <button onClick={() => backupRef.current?.click()} className="flex items-center gap-1.5 bg-slate-800 hover:bg-slate-700 px-3 py-2 rounded-xl">
            <Upload className="w-3.5 h-3.5 text-emerald-400" /> 恢复备份
          </button>
        </div>
      </div>

      {/* 1. 端口、局域网与终端代理命令 */}
      <div className="glass-card p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-semibold text-cyan-300">1. 本地端口、局域网共享与终端快捷代理</h2>
          <div className="flex flex-wrap gap-2">
            <button onClick={() => copyTerminalCmd('powershell')} className="flex items-center gap-1 bg-slate-800 hover:bg-slate-700 px-2.5 py-1 rounded-lg">
              <Copy className="w-3 h-3 text-cyan-400" />
              {copiedCmd === 'powershell' ? '已复制 PowerShell' : '复制 PowerShell 代理命令'}
            </button>
            <button onClick={() => copyTerminalCmd('bash')} className="flex items-center gap-1 bg-slate-800 hover:bg-slate-700 px-2.5 py-1 rounded-lg">
              <Copy className="w-3 h-3 text-emerald-400" />
              {copiedCmd === 'bash' ? '已复制 Bash/Zsh' : '复制 Bash/Zsh 代理命令'}
            </button>
          </div>
        </div>

        <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
          <label className="space-y-1">
            <span className="text-slate-400">Mixed 混合端口</span>
            <input type="number" value={settings.mixedPort} onChange={(e) => onSave({ ...settings, mixedPort: Number(e.target.value) || 7890 })} className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2" />
          </label>
          <label className="space-y-1">
            <span className="text-slate-400">独立 SOCKS5 端口</span>
            <input type="number" value={settings.socksPort || 7891} onChange={(e) => onSave({ ...settings, socksPort: Number(e.target.value) || 7891 })} className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2" />
          </label>
          <label className="space-y-1">
            <span className="text-slate-400">独立 HTTP 端口</span>
            <input type="number" value={settings.httpPort || 7892} onChange={(e) => onSave({ ...settings, httpPort: Number(e.target.value) || 7892 })} className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2" />
          </label>
          <label className="space-y-1">
            <span className="text-slate-400">External API 端口</span>
            <input type="number" value={settings.apiPort} onChange={(e) => onSave({ ...settings, apiPort: Number(e.target.value) || 9090 })} className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2" />
          </label>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          <label className="flex items-center justify-between bg-slate-950/60 border border-slate-800 rounded-xl px-3.5 py-2.5 cursor-pointer">
            <span>允许局域网设备连接（旁路由共享）</span>
            <input type="checkbox" checked={settings.allowLan} onChange={(e) => onSave({ ...settings, allowLan: e.target.checked })} className="accent-cyan-400" />
          </label>
          <label className="flex items-center justify-between bg-slate-950/60 border border-slate-800 rounded-xl px-3.5 py-2.5 cursor-pointer">
            <span>启用局域网访问认证</span>
            <input
              type="checkbox"
              checked={settings.lanAuth?.enabled || false}
              onChange={(e) => onSave({ ...settings, lanAuth: { ...settings.lanAuth, enabled: e.target.checked } })}
              className="accent-cyan-400"
            />
          </label>
          {settings.lanAuth?.enabled && (
            <div className="flex gap-2">
              <input placeholder="用户名" value={settings.lanAuth.username} onChange={(e) => onSave({ ...settings, lanAuth: { ...settings.lanAuth, username: e.target.value } })} className="w-1/2 bg-slate-950 border border-slate-800 rounded-xl px-2.5 py-1.5" />
              <input placeholder="密码" type="password" value={settings.lanAuth.password} onChange={(e) => onSave({ ...settings, lanAuth: { ...settings.lanAuth, password: e.target.value } })} className="w-1/2 bg-slate-950 border border-slate-800 rounded-xl px-2.5 py-1.5" />
            </div>
          )}
        </div>
      </div>

      {/* 2. TUN 虚拟网卡与路由高级 */}
      <div className="glass-card p-5 space-y-3">
        <h2 className="text-sm font-semibold text-cyan-300">2. TUN 虚拟网卡与路由高级</h2>
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3 items-end">
          <label className="space-y-1">
            <span className="text-slate-400">TUN 协议栈</span>
            <select value={settings.tunStack} onChange={(e) => onSave({ ...settings, tunStack: e.target.value as AppSettings['tunStack'] })} className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2">
              <option value="mixed">Mixed（推荐）</option>
              <option value="system">System（最高吞吐）</option>
              <option value="gvisor">gVisor（用户态隔离）</option>
            </select>
          </label>
          <label className="space-y-1">
            <span className="text-slate-400">TUN MTU</span>
            <input type="number" value={settings.tunMtu} onChange={(e) => onSave({ ...settings, tunMtu: Number(e.target.value) || 9000 })} className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2" />
          </label>
          <label className="space-y-1">
            <span className="text-slate-400">IPv6 策略</span>
            <select value={settings.ipv6Mode || 'prefer_ipv4'} onChange={(e) => onSave({ ...settings, ipv6Mode: e.target.value as AppSettings['ipv6Mode'], ipv6: e.target.value !== 'disable' })} className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2">
              <option value="disable">禁用 IPv6</option>
              <option value="prefer_ipv4">IPv4 优先</option>
              <option value="prefer_ipv6">IPv6 优先</option>
              <option value="only_ipv6">仅 IPv6</option>
            </select>
          </label>
          <label className="flex items-center justify-between bg-slate-950/60 border border-slate-800 rounded-xl px-3 h-[34px] cursor-pointer">
            <span>严格路由 (Strict Route)</span>
            <input type="checkbox" checked={settings.strictRoute ?? true} onChange={(e) => onSave({ ...settings, strictRoute: e.target.checked })} className="accent-cyan-400" />
          </label>
        </div>
      </div>

      {/* 3. DNS 防污染、Fake-IP 与自定义 Hosts */}
      <div className="glass-card p-5 space-y-4">
        <h2 className="text-sm font-semibold text-cyan-300">3. DNS 防污染、Fake-IP 与静态 Hosts</h2>
        <div className="grid grid-cols-1 md:grid-cols-4 gap-3 items-end">
          <label className="space-y-1">
            <span className="text-slate-400">主 DNS 服务器</span>
            <input value={settings.domesticDns} onChange={(e) => onSave({ ...settings, domesticDns: e.target.value })} className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 font-mono" />
          </label>
          <label className="space-y-1">
            <span className="text-slate-400">备用 DNS 服务器</span>
            <input value={settings.remoteDns} onChange={(e) => onSave({ ...settings, remoteDns: e.target.value })} className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 font-mono" />
          </label>
          <label className="space-y-1">
            <span className="text-slate-400">Fake-IP 网段</span>
            <input value={settings.fakeIpRange || '198.18.0.0/15'} onChange={(e) => onSave({ ...settings, fakeIpRange: e.target.value })} className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 font-mono" />
          </label>
          <label className="flex items-center justify-between bg-slate-950/60 border border-slate-800 rounded-xl px-3 h-[34px] cursor-pointer">
            <span>启用 Fake-IP 映射</span>
            <input type="checkbox" checked={settings.fakeIp} onChange={(e) => onSave({ ...settings, fakeIp: e.target.checked })} className="accent-cyan-400" />
          </label>
        </div>

        {/* 自定义 Hosts */}
        <div className="space-y-2 pt-2 border-t border-slate-800">
          <div className="text-slate-400">自定义 Hosts 映射（如家里 NAS / 内网服务）：</div>
          <div className="flex flex-wrap gap-2">
            <input value={hostDomain} onChange={(e) => setHostDomain(e.target.value)} placeholder="域名，如 nas.local" className="flex-1 min-w-[140px] bg-slate-950 border border-slate-800 rounded-xl px-3 py-1.5 font-mono" />
            <input value={hostIp} onChange={(e) => setHostIp(e.target.value)} placeholder="IP 地址，如 192.168.1.100" className="flex-1 min-w-[140px] bg-slate-950 border border-slate-800 rounded-xl px-3 py-1.5 font-mono" />
            <button onClick={addCustomHost} className="flex items-center gap-1 bg-slate-800 hover:bg-slate-700 px-3 py-1.5 rounded-xl">
              <Plus className="w-3.5 h-3.5" /> 添加
            </button>
          </div>
          <div className="flex flex-wrap gap-2">
            {Object.entries(settings.customHosts || {}).map(([dom, ip]) => (
              <span key={dom} className="inline-flex items-center gap-2 bg-slate-950 border border-slate-800 rounded-lg px-2.5 py-1 font-mono">
                {dom} → {ip}
                <button
                  onClick={() => {
                    const next = { ...(settings.customHosts || {}) };
                    delete next[dom];
                    onSave({ ...settings, customHosts: next });
                  }}
                  className="text-slate-500 hover:text-rose-400"
                >
                  <Trash2 className="w-3 h-3" />
                </button>
              </span>
            ))}
          </div>
        </div>
      </div>

      {/* 4. 协议增强（嗅探 / Mux / TLS Fragment / uTLS 指纹） */}
      <div className="glass-card p-5 space-y-3">
        <h2 className="text-sm font-semibold text-cyan-300">4. 协议传输参数增强（Mux / TLS Fragment / Sniffing）</h2>
        <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
          <label className="flex items-center justify-between bg-slate-950/60 border border-slate-800 rounded-xl px-3 py-2.5 cursor-pointer">
            <span>启用流量域名嗅探 (Sniffing)</span>
            <input type="checkbox" checked={settings.sniffing ?? true} onChange={(e) => onSave({ ...settings, sniffing: e.target.checked })} className="accent-cyan-400" />
          </label>
          <label className="flex items-center justify-between bg-slate-950/60 border border-slate-800 rounded-xl px-3 py-2.5 cursor-pointer">
            <span>启用 Mux 多路复用</span>
            <input type="checkbox" checked={settings.mux?.enabled || false} onChange={(e) => onSave({ ...settings, mux: { ...settings.mux, enabled: e.target.checked } })} className="accent-cyan-400" />
          </label>
          <label className="flex items-center justify-between bg-slate-950/60 border border-slate-800 rounded-xl px-3 py-2.5 cursor-pointer">
            <span>启用 TLS 分片 (Fragment)</span>
            <input type="checkbox" checked={settings.tlsFragment?.enabled || false} onChange={(e) => onSave({ ...settings, tlsFragment: { ...settings.tlsFragment, enabled: e.target.checked } })} className="accent-cyan-400" />
          </label>
          <label className="space-y-1">
            <span className="text-slate-400">默认 uTLS 指纹</span>
            <select value={settings.defaultFingerprint || 'chrome'} onChange={(e) => onSave({ ...settings, defaultFingerprint: e.target.value as AppSettings['defaultFingerprint'] })} className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2">
              <option value="chrome">chrome</option>
              <option value="firefox">firefox</option>
              <option value="safari">safari</option>
              <option value="ios">ios</option>
              <option value="edge">edge</option>
              <option value="random">random</option>
            </select>
          </label>
        </div>
      </div>

      {/* 5. 测速、GeoIP/GeoSite 与 6. 隐私外观系统行为 */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="glass-card p-5 space-y-3">
          <h2 className="text-sm font-semibold text-cyan-300">5. 测速与 GeoIP / GeoSite 规则库</h2>
          <label className="block space-y-1">
            <span className="text-slate-400">连通性真测速 URL</span>
            <input value={settings.connectivityTestUrl || 'https://www.gstatic.com/generate_204'} onChange={(e) => onSave({ ...settings, connectivityTestUrl: e.target.value })} className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 font-mono" />
          </label>
          <div className="grid grid-cols-2 gap-3">
            <label className="space-y-1">
              <span className="text-slate-400">测速超时 (ms)</span>
              <input type="number" value={settings.probeTimeoutMs || 4000} onChange={(e) => onSave({ ...settings, probeTimeoutMs: Number(e.target.value) || 4000 })} className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2" />
            </label>
            <label className="space-y-1">
              <span className="text-slate-400">测速并发数</span>
              <input type="number" value={settings.probeConcurrency || 8} onChange={(e) => onSave({ ...settings, probeConcurrency: Number(e.target.value) || 8 })} className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2" />
            </label>
          </div>
          <label className="flex items-center justify-between bg-slate-950/60 border border-slate-800 rounded-xl px-3 py-2 cursor-pointer">
            <span>自动更新 GeoIP / GeoSite 规则数据库</span>
            <input type="checkbox" checked={settings.geoRules?.autoUpdate ?? true} onChange={(e) => onSave({ ...settings, geoRules: { ...settings.geoRules, autoUpdate: e.target.checked } })} className="accent-cyan-400" />
          </label>
        </div>

        <div className="glass-card p-5 space-y-2.5">
          <h2 className="text-sm font-semibold text-cyan-300">6. 隐私脱敏、外观主题与系统集成</h2>
          <label className="flex items-center justify-between bg-slate-950/60 border border-slate-800 rounded-xl px-3 py-2 cursor-pointer">
            <span>节点列表隐藏/脱敏服务器 IP（防截屏泄露）</span>
            <input type="checkbox" checked={settings.maskServerIp || false} onChange={(e) => onSave({ ...settings, maskServerIp: e.target.checked })} className="accent-cyan-400" />
          </label>
          <label className="flex items-center justify-between bg-slate-950/60 border border-slate-800 rounded-xl px-3 py-2 cursor-pointer">
            <span>外观主题（深色科技 / 浅色极简）</span>
            <select value={settings.theme} onChange={(e) => onSave({ ...settings, theme: e.target.value as 'dark' | 'light' })} className="bg-slate-900 border border-slate-700 rounded-lg px-2 py-1">
              <option value="dark">深色模式</option>
              <option value="light">浅色模式</option>
            </select>
          </label>
          <label className="flex items-center justify-between bg-slate-950/60 border border-slate-800 rounded-xl px-3 py-2 cursor-pointer">
            <div>
              <div>开机自动启动</div>
              {isAndroid && <div className="text-[10px] text-slate-500">重启手机后自动静默恢复上次 VPN 连接</div>}
            </div>
            <input type="checkbox" checked={settings.autoStart} onChange={(e) => onSave({ ...settings, autoStart: e.target.checked })} className="accent-cyan-400" />
          </label>
          <label className="flex items-center justify-between bg-slate-950/60 border border-slate-800 rounded-xl px-3 py-2 cursor-pointer">
            <span>关闭窗口时最小化到系统托盘</span>
            <input type="checkbox" checked={settings.minimizeToTrayOnClose ?? true} onChange={(e) => onSave({ ...settings, minimizeToTrayOnClose: e.target.checked })} className="accent-cyan-400" />
          </label>
        </div>
      </div>

      {/* 7. AI 模型 API Key 与智能托管管理 */}
      <div className="glass-card p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold text-cyan-300 flex items-center gap-1.5">
              <Bot className="w-4 h-4" />
              7. AI 模型 API Key 与智能管家
            </h2>
            <p className="text-[11px] text-slate-400">
              可选填写本地 Ollama 或自定义 OpenAI 兼容接口 Key，辅助排查本地网络配置与节点连通性
            </p>
          </div>
          <div className="flex items-center gap-2">
            {onTestAiConnection && (
              <button
                disabled={testingAi}
                onClick={handleTestAi}
                className="flex items-center gap-1.5 bg-slate-800 hover:bg-slate-700 disabled:opacity-50 px-3 py-2 rounded-xl"
              >
                <RefreshCw className={`w-3.5 h-3.5 text-cyan-400 ${testingAi ? 'animate-spin' : ''}`} />
                {testingAi ? '测试中...' : '测试 API Key'}
              </button>
            )}
            {onNavigate && (
              <button
                onClick={() => onNavigate('ai')}
                className="flex items-center gap-1.5 bg-cyan-500 hover:bg-cyan-400 text-slate-950 font-semibold px-3.5 py-2 rounded-xl"
              >
                <Bot className="w-3.5 h-3.5" />
                进入 AI 管家
              </button>
            )}
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3">
          <label className="space-y-1">
            <span className="text-slate-400">AI 提供商（切换自动填地址与模型）</span>
            <select
              value={settings.ai.mode}
              onChange={(e) => handleAiModeChange(e.target.value as AiProviderMode)}
              className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2"
            >
              {AI_PROVIDER_PRESETS.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </label>
          <label className="space-y-1">
            <span className="text-slate-400">API Base URL</span>
            <input
              value={settings.ai.apiBaseUrl}
              onChange={(e) => onSave({ ...settings, ai: { ...settings.ai, apiBaseUrl: e.target.value } })}
              placeholder="https://api.deepseek.com/v1"
              className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 font-mono"
            />
          </label>
          <label className="space-y-1">
            <span className="text-slate-400">模型名称</span>
            <input
              value={settings.ai.model}
              onChange={(e) => onSave({ ...settings, ai: { ...settings.ai, model: e.target.value } })}
              placeholder="deepseek-chat"
              className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 font-mono"
            />
          </label>
          <label className="space-y-1">
            <span className="text-slate-400">API Key</span>
            <div className="relative">
              <input
                type={showAiKey ? 'text' : 'password'}
                value={settings.ai.apiKey || ''}
                onChange={(e) => onSave({ ...settings, ai: { ...settings.ai, apiKey: e.target.value } })}
                placeholder={AI_PROVIDER_PRESETS.find((p) => p.id === settings.ai.mode)?.placeholderKey || 'sk-...'}
                className="w-full bg-slate-950 border border-slate-800 rounded-xl pl-3 pr-9 py-2 font-mono"
              />
              <button
                type="button"
                onClick={() => setShowAiKey((v) => !v)}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-200"
              >
                {showAiKey ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
              </button>
            </div>
          </label>
        </div>

        <label className="flex items-center justify-between bg-slate-950/60 border border-slate-800 rounded-xl px-3.5 py-2.5 cursor-pointer">
          <span>允许本地诊断助手自动执行建议的配置操作</span>
          <input
            type="checkbox"
            checked={Boolean(settings.ai.autoExecuteSafeActions)}
            onChange={(e) =>
              onSave({ ...settings, ai: { ...settings.ai, autoExecuteSafeActions: e.target.checked } })
            }
            className="accent-cyan-400"
          />
        </label>

        {aiTestResult && (
          <div
            className={`rounded-xl px-3 py-2 border ${
              aiTestResult.ok
                ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300'
                : 'bg-rose-500/10 border-rose-500/30 text-rose-300'
            }`}
          >
            {aiTestResult.message}
          </div>
        )}
      </div>

      {/* 8. 应用内 GitHub 自动更新（不跳转浏览器） */}
      <div className="glass-card p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold text-cyan-300">8. 应用内自动更新（GitHub Releases，不跳转浏览器）</h2>
            <p className="text-[11px] text-slate-400 mt-0.5">
              当前版本：v{updateInfo?.currentVersion || APP_VERSION}
              {updateInfo?.latestVersion ? ` · 远端最新：v${updateInfo.latestVersion}` : ''}
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              disabled={checkingUpdate}
              onClick={onCheckUpdate}
              className="flex items-center gap-1.5 bg-slate-800 hover:bg-slate-700 disabled:opacity-50 px-3.5 py-2 rounded-xl"
            >
              <RefreshCw className={`w-3.5 h-3.5 text-cyan-400 ${checkingUpdate ? 'animate-spin' : ''}`} />
              {checkingUpdate ? '检查中...' : '立即检查更新'}
            </button>
            {updateInfo?.hasUpdate && isIos && (
              <button
                onClick={() => {
                  window.webkit?.messageHandlers?.omniIosBridge?.postMessage({
                    method: 'openExternalUrl',
                    payload: { url: 'itms-beta://' },
                  });
                }}
                className="flex items-center gap-1.5 bg-cyan-500 hover:bg-cyan-400 text-slate-950 font-semibold px-4 py-2 rounded-xl"
              >
                <Download className="w-3.5 h-3.5" />
                打开 TestFlight 更新 v{updateInfo.latestVersion}
              </button>
            )}
            {updateInfo?.hasUpdate && !isIos && (updateInfo.otaBundleUrl || updateInfo.downloadUrl) && (
              <>
                <button
                  disabled={installingUpdate}
                  onClick={() => onInstallUpdate(updateInfo)}
                  className="flex items-center gap-1.5 bg-cyan-500 hover:bg-cyan-400 disabled:opacity-50 text-slate-950 font-semibold px-4 py-2 rounded-xl"
                >
                  <Download className="w-3.5 h-3.5" />
                  {installingUpdate
                    ? '应用内更新中...'
                    : updateInfo.updateMode === 'ota-ui' && updateInfo.otaBundleUrl
                      ? `⚡ 极速热更新 v${updateInfo.latestVersion}（${updateInfo.otaBundleSize ? formatBytes(updateInfo.otaBundleSize) : '~250KB'} · 免重装）`
                      : `应用内更新 v${updateInfo.latestVersion}${platform === 'windows' ? '（静默免向导）' : ''}`}
                </button>
                {updateInfo.updateMode === 'ota-ui' && updateInfo.downloadUrl && !installingUpdate && (
                  <button
                    onClick={() => onInstallUpdate({ ...updateInfo, updateMode: 'full-installer' })}
                    className="px-3 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 text-[11px]"
                    title="如需同时升级底层内核或原生壳，可手动改用完整安装包"
                  >
                    改用完整包
                  </button>
                )}
              </>
            )}
            {installingUpdate && onCancelUpdate && (
              <button
                onClick={() => onCancelUpdate()}
                className="px-3 py-2 rounded-xl bg-rose-500/15 hover:bg-rose-500/25 border border-rose-500/40 text-rose-300 font-medium"
              >
                取消下载
              </button>
            )}
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          <label className="space-y-1">
            <span className="text-slate-400">GitHub 仓库（owner/repo）</span>
            <input
              value={settings.updater?.githubRepo || 'zhangzhimiao1994/omnivpn-open'}
              onChange={(e) =>
                onSave({ ...settings, updater: { ...settings.updater, githubRepo: e.target.value } })
              }
              className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 font-mono"
            />
          </label>
          <label className="space-y-1">
            <span className="text-slate-400">下载加速镜像前缀（可选）</span>
            <input
              value={settings.updater?.mirrorPrefix || ''}
              onChange={(e) =>
                onSave({ ...settings, updater: { ...settings.updater, mirrorPrefix: e.target.value } })
              }
              placeholder="例如：https://ghfast.top/"
              className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 font-mono"
            />
          </label>
          <label className="space-y-1">
            <span className="text-slate-400">GitHub Token（公开仓库留空，私有库必填）</span>
            <input
              type="password"
              value={settings.updater?.githubToken || ''}
              onChange={(e) =>
                onSave({ ...settings, updater: { ...settings.updater, githubToken: e.target.value } })
              }
              placeholder="ghp_..."
              className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 font-mono"
            />
          </label>
        </div>

        <label className="flex items-center justify-between bg-slate-950/60 border border-slate-800 rounded-xl px-3.5 py-2.5 cursor-pointer">
          <span>启动应用时在后台静默检查更新</span>
          <input
            type="checkbox"
            checked={settings.updater?.enabled ?? true}
            onChange={(e) =>
              onSave({ ...settings, updater: { ...settings.updater, enabled: e.target.checked } })
            }
            className="accent-cyan-400"
          />
        </label>

        {updateProgress && (
          <div className="space-y-1.5 bg-slate-950/80 border border-cyan-500/30 rounded-xl p-3">
            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-cyan-300">
              <span>
                {updateProgress.stage || '应用内下载进度'}
                {updateProgress.percent > 0 ? `：${updateProgress.percent}%` : '（连接中...）'}
                {updateProgress.speedBytesPerSec && updateProgress.speedBytesPerSec > 0
                  ? ` · ${formatBytes(updateProgress.speedBytesPerSec)}/s`
                  : ''}
              </span>
              <span>
                {formatBytes(updateProgress.downloadedBytes)}
                {updateProgress.totalBytes > 0 ? ` / ${formatBytes(updateProgress.totalBytes)}` : ''}
              </span>
            </div>
            <div className="w-full h-2 bg-slate-800 rounded-full overflow-hidden">
              <div
                className={`h-full bg-gradient-to-r from-cyan-400 to-emerald-400 transition-all ${
                  installingUpdate && updateProgress.percent === 0 ? 'w-1/3 animate-pulse' : ''
                }`}
                style={
                  installingUpdate && updateProgress.percent === 0
                    ? undefined
                    : { width: `${updateProgress.percent}%` }
                }
              />
            </div>
          </div>
        )}

        {updateError && (
          <div className="text-rose-300 bg-rose-500/10 border border-rose-500/30 rounded-xl px-3 py-2">
            {updateError}
          </div>
        )}

        {updateInfo?.error && (
          <div className="text-amber-300 bg-amber-500/10 border border-amber-500/30 rounded-xl px-3 py-2">
            {updateInfo.error}
          </div>
        )}

        {updateInfo && !updateInfo.error && (
          <div className="bg-slate-950/70 border border-slate-800 rounded-xl p-3 space-y-1.5">
            <div className="font-semibold text-slate-200">
              {updateInfo.hasUpdate
                ? updateInfo.updateMode === 'ota-ui' && updateInfo.otaBundleUrl
                  ? `发现新版本 v${updateInfo.latestVersion}（⚡ 支持 ${updateInfo.otaBundleSize ? formatBytes(updateInfo.otaBundleSize) : '~250KB'} 极速热更新，免重装且不断开 VPN）`
                  : `发现新版本 v${updateInfo.latestVersion}（安装包：${updateInfo.assetName || '未匹配'}${platform === 'windows' ? ' · 静默覆盖自动重启' : ''}）`
                : `当前已是最新版本 (v${updateInfo.currentVersion})`}
            </div>
            {updateInfo.releaseNotes && (
              <pre className="text-[11px] text-slate-400 whitespace-pre-wrap max-h-40 overflow-y-auto font-sans">
                {updateInfo.releaseNotes}
              </pre>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
