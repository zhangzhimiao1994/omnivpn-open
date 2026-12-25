/**
 * AI 智能管家：支持 9 大模型 Key 配置、一键连通性测试、自然语言生成分流规则与可执行管理动作
 */
import React, { useState } from 'react';
import { Bot, Check, Eye, EyeOff, Play, RefreshCw, Send, Sparkles, Stethoscope } from 'lucide-react';
import { AI_PROVIDER_PRESETS } from '@omnivpn/core';
import type {
  AiAssistantReply,
  AiProviderMode,
  AiSuggestedAction,
  AppSettings,
  AppStateSnapshot,
  RoutingRule,
} from '@omnivpn/core';

interface Props {
  state: AppStateSnapshot;
  onAskAi: (prompt: string) => Promise<AiAssistantReply>;
  onRunDiagnostics: () => Promise<AiAssistantReply>;
  onApplyRules: (newRules: RoutingRule[]) => Promise<void>;
  onExecuteActions?: (actions: AiSuggestedAction[], rules?: RoutingRule[]) => Promise<void>;
  onTestAiConnection?: (cfg?: AppSettings['ai']) => Promise<{ ok: boolean; latencyMs: number; message: string }>;
  onSaveSettings: (settings: AppSettings) => void;
}

interface ChatItem {
  role: 'user' | 'assistant';
  text: string;
  reply?: AiAssistantReply;
  applied?: boolean;
}

const QUICK_PROMPTS = [
  '帮我检查当前节点池与本地核心安装状态',
  '清理所有超时失效节点并重新批量测速',
  '帮我全面体检诊断当前网络、DNS 和内核状态',
];

export const AiAssistant: React.FC<Props> = ({
  state,
  onAskAi,
  onRunDiagnostics,
  onApplyRules,
  onExecuteActions,
  onTestAiConnection,
  onSaveSettings,
}) => {
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [showKey, setShowKey] = useState(false);
  const [testingKey, setTestingKey] = useState(false);
  const [keyTestMsg, setKeyTestMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [messages, setMessages] = useState<ChatItem[]>([
    {
      role: 'assistant',
      text: '你好！我是 OmniVPN Open 本地诊断助手。你可以点击「一键本地网络体检」，或配置本地 Ollama / 自定义 API Key 辅助分析节点配置与内核状态；不填 Key 时内置离线诊断也可直接响应。',
    },
  ]);

  const handleModeChange = (mode: AiProviderMode) => {
    const preset = AI_PROVIDER_PRESETS.find((p) => p.id === mode);
    onSaveSettings({
      ...state.settings,
      ai: {
        ...state.settings.ai,
        mode,
        apiBaseUrl: preset ? preset.defaultBaseUrl : state.settings.ai.apiBaseUrl,
        model: preset ? preset.defaultModel : state.settings.ai.model,
      },
    });
    setKeyTestMsg(null);
  };

  const handleTestKey = async () => {
    if (!onTestAiConnection) return;
    setTestingKey(true);
    setKeyTestMsg(null);
    try {
      const r = await onTestAiConnection(state.settings.ai);
      setKeyTestMsg({ ok: r.ok, text: r.message });
    } catch (e) {
      setKeyTestMsg({ ok: false, text: e instanceof Error ? e.message : String(e) });
    } finally {
      setTestingKey(false);
    }
  };

  const sendPrompt = async (text: string) => {
    if (!text.trim() || loading) return;
    setMessages((prev) => [...prev, { role: 'user', text }]);
    setInput('');
    setLoading(true);
    try {
      const reply = await onAskAi(text);
      const hasPlan = Boolean((reply.actions && reply.actions.length > 0) || (reply.suggestedRules && reply.suggestedRules.length > 0));
      let autoApplied = false;
      if (hasPlan && state.settings.ai.autoExecuteSafeActions && onExecuteActions) {
        await onExecuteActions(reply.actions || [], reply.suggestedRules || []);
        autoApplied = true;
      }
      setMessages((prev) => [...prev, { role: 'assistant', text: reply.message, reply, applied: autoApplied }]);
    } finally {
      setLoading(false);
    }
  };

  const handleDiagnostics = async () => {
    setLoading(true);
    try {
      const reply = await onRunDiagnostics();
      setMessages((prev) => [...prev, { role: 'assistant', text: reply.message, reply }]);
    } finally {
      setLoading(false);
    }
  };

  const handleApplyPlan = async (idx: number, reply: AiAssistantReply) => {
    if (onExecuteActions) {
      await onExecuteActions(reply.actions || [], reply.suggestedRules || []);
    } else if (reply.suggestedRules?.length) {
      await onApplyRules(reply.suggestedRules);
    }
    setMessages((prev) => prev.map((m, i) => (i === idx ? { ...m, applied: true } : m)));
  };

  const currentPreset = AI_PROVIDER_PRESETS.find((p) => p.id === state.settings.ai.mode);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold flex items-center gap-2">
            <Sparkles className="w-5 h-5 text-cyan-400" />
            本地网络诊断助手
          </h1>
          <p className="text-xs text-slate-400">
            离线检查节点状态、核心二进制与日志；可选接入本地 Ollama 或自定义 OpenAI 兼容接口
          </p>
        </div>
        <button
          disabled={loading}
          onClick={handleDiagnostics}
          className="flex items-center gap-1.5 bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-500/40 text-emerald-300 text-xs px-4 py-2 rounded-xl transition"
        >
          <Stethoscope className="w-4 h-4" />
          一键智能网络体检
        </button>
      </div>

      {/* AI 模型与 API Key 快捷配置 */}
      <div className="glass-card p-4 space-y-3 text-xs">
        <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
          <label className="space-y-1">
            <span className="text-slate-400">AI 提供商（切换自动填地址）</span>
            <select
              value={state.settings.ai.mode}
              onChange={(e) => handleModeChange(e.target.value as AiProviderMode)}
              className="w-full bg-slate-950 border border-slate-800 rounded-lg px-2.5 py-2"
            >
              {AI_PROVIDER_PRESETS.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </label>
          <label className="space-y-1">
            <span className="text-slate-400">API 地址</span>
            <input
              value={state.settings.ai.apiBaseUrl}
              onChange={(e) =>
                onSaveSettings({
                  ...state.settings,
                  ai: { ...state.settings.ai, apiBaseUrl: e.target.value },
                })
              }
              placeholder={currentPreset?.defaultBaseUrl || 'https://api.deepseek.com/v1'}
              className="w-full bg-slate-950 border border-slate-800 rounded-lg px-2.5 py-2 font-mono"
            />
          </label>
          <label className="space-y-1">
            <span className="text-slate-400">模型名称</span>
            <input
              value={state.settings.ai.model}
              onChange={(e) =>
                onSaveSettings({
                  ...state.settings,
                  ai: { ...state.settings.ai, model: e.target.value },
                })
              }
              placeholder={currentPreset?.defaultModel || 'deepseek-chat'}
              className="w-full bg-slate-950 border border-slate-800 rounded-lg px-2.5 py-2 font-mono"
            />
          </label>
          <label className="space-y-1">
            <span className="text-slate-400">API Key</span>
            <div className="relative">
              <input
                type={showKey ? 'text' : 'password'}
                value={state.settings.ai.apiKey || ''}
                onChange={(e) =>
                  onSaveSettings({
                    ...state.settings,
                    ai: { ...state.settings.ai, apiKey: e.target.value },
                  })
                }
                placeholder={currentPreset?.placeholderKey || 'sk-...'}
                className="w-full bg-slate-950 border border-slate-800 rounded-lg pl-2.5 pr-8 py-2 font-mono"
              />
              <button
                type="button"
                onClick={() => setShowKey((v) => !v)}
                className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-200"
              >
                {showKey ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
              </button>
            </div>
          </label>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-slate-800/70">
          <label className="flex items-center gap-2 cursor-pointer text-slate-300">
            <input
              type="checkbox"
              checked={Boolean(state.settings.ai.autoExecuteSafeActions)}
              onChange={(e) =>
                onSaveSettings({
                  ...state.settings,
                  ai: { ...state.settings.ai, autoExecuteSafeActions: e.target.checked },
                })
              }
              className="accent-cyan-400"
            />
            <span>AI 回复后自动执行建议的管理操作与分流规则</span>
          </label>
          <div className="flex items-center gap-2">
            {keyTestMsg && (
              <span className={keyTestMsg.ok ? 'text-emerald-300' : 'text-rose-300'}>
                {keyTestMsg.text}
              </span>
            )}
            {onTestAiConnection && (
              <button
                disabled={testingKey}
                onClick={handleTestKey}
                className="flex items-center gap-1.5 bg-slate-800 hover:bg-slate-700 disabled:opacity-50 px-3 py-1.5 rounded-lg"
              >
                <RefreshCw className={`w-3.5 h-3.5 text-cyan-400 ${testingKey ? 'animate-spin' : ''}`} />
                {testingKey ? '验证中...' : '测试 API Key'}
              </button>
            )}
          </div>
        </div>
      </div>

      {/* 快捷提示词 */}
      <div className="flex flex-wrap gap-2">
        {QUICK_PROMPTS.map((q) => (
          <button
            key={q}
            onClick={() => sendPrompt(q)}
            className="text-xs bg-slate-900 hover:bg-slate-800 border border-slate-800 text-slate-300 px-3 py-1.5 rounded-full transition"
          >
            {q}
          </button>
        ))}
      </div>

      {/* 对话区 */}
      <div className="glass-card p-5 space-y-4">
        <div className="space-y-4 max-h-[380px] overflow-y-auto pr-1">
          {messages.map((m, idx) => {
            const hasActions = Boolean(m.reply?.actions && m.reply.actions.length > 0);
            const hasRules = Boolean(m.reply?.suggestedRules && m.reply.suggestedRules.length > 0);
            return (
              <div key={idx} className={`flex ${m.role === 'user' ? 'justify-end' : 'justify-start'}`}>
                <div
                  className={`max-w-[85%] rounded-2xl p-3.5 text-xs space-y-2.5 ${
                    m.role === 'user'
                      ? 'bg-cyan-500 text-slate-950 font-medium'
                      : 'bg-slate-950/90 border border-slate-800 text-slate-200'
                  }`}
                >
                  {m.role === 'assistant' && (
                    <div className="flex items-center justify-between gap-2 text-[11px] text-cyan-400 font-semibold">
                      <span className="flex items-center gap-1.5">
                        <Bot className="w-3.5 h-3.5" />
                        OmniVPN AI 管家
                      </span>
                      {m.reply?.providerUsed && (
                        <span className="text-[10px] font-normal text-slate-400">{m.reply.providerUsed}</span>
                      )}
                    </div>
                  )}
                  <div className="whitespace-pre-wrap leading-relaxed">{m.text}</div>

                  {/* AI 可执行管理动作 + 分流规则预览与一键执行 */}
                  {(hasActions || hasRules) && m.reply && (
                    <div className="bg-slate-900 border border-slate-800 rounded-xl p-3 space-y-2.5">
                      {hasActions && (
                        <div className="space-y-1">
                          <div className="text-[11px] font-semibold text-emerald-300">
                            待执行管理操作（{m.reply.actions!.length} 项）：
                          </div>
                          {m.reply.actions!.map((a, i) => (
                            <div key={i} className="flex items-center gap-1.5 text-[11px] text-slate-200">
                              <Play className="w-3 h-3 text-emerald-400 shrink-0" />
                              <span>{a.label}</span>
                            </div>
                          ))}
                        </div>
                      )}
                      {hasRules && (
                        <div className="space-y-1">
                          <div className="text-[11px] font-semibold text-cyan-300">
                            待应用分流规则（{m.reply.suggestedRules!.length} 条）：
                          </div>
                          <div className="space-y-1 max-h-32 overflow-y-auto">
                            {m.reply.suggestedRules!.map((r) => (
                              <div key={r.id} className="font-mono text-[11px] text-slate-300">
                                {r.type}, {r.value}, <span className="text-emerald-300">{r.target}</span>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}
                      <button
                        disabled={m.applied}
                        onClick={() => handleApplyPlan(idx, m.reply!)}
                        className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-semibold bg-cyan-500 hover:bg-cyan-400 disabled:bg-emerald-600 text-slate-950"
                      >
                        <Check className="w-3.5 h-3.5" />
                        {m.applied ? '已执行 AI 管理方案' : '一键执行 AI 管理方案'}
                      </button>
                    </div>
                  )}

                  {/* 诊断卡片 */}
                  {m.reply?.diagnostics && m.reply.diagnostics.length > 0 && (
                    <div className="space-y-1.5">
                      {m.reply.diagnostics.map((d, i) => (
                        <div
                          key={i}
                          className={`p-2.5 rounded-xl border text-[11px] ${
                            d.level === 'error'
                              ? 'bg-rose-500/10 border-rose-500/30 text-rose-200'
                              : d.level === 'warn'
                                ? 'bg-amber-500/10 border-amber-500/30 text-amber-200'
                                : 'bg-emerald-500/10 border-emerald-500/30 text-emerald-200'
                          }`}
                        >
                          <div className="font-semibold">{d.title}</div>
                          <div className="opacity-85 mt-0.5">{d.detail}</div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>

        <div className="flex gap-2 pt-2 border-t border-slate-800">
          <input
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && sendPrompt(input)}
            placeholder="输入诊断问题，例如：检查核心与节点状态、清理失效节点..."
            className="flex-1 bg-slate-950 border border-slate-800 rounded-xl px-4 py-2.5 text-xs focus:outline-none focus:border-cyan-500"
          />
          <button
            disabled={loading}
            onClick={() => sendPrompt(input)}
            className="flex items-center gap-1.5 bg-cyan-500 hover:bg-cyan-400 text-slate-950 font-semibold text-xs px-5 py-2.5 rounded-xl"
          >
            <Send className="w-4 h-4" />
            发送
          </button>
        </div>
      </div>
    </div>
  );
};
