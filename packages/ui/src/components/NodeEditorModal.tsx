/**
 * 全协议手动添加 / 编辑表单弹窗（覆盖全部 20 项代理与 VPN 协议）
 */
import React, { useState } from 'react';
import { Copy, Save, X } from 'lucide-react';
import { encodeNodeToUri, generateId } from '@omnivpn/core';
const generateUuidV4 = () =>
  typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID()
    : 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
        const r = (Math.random() * 16) | 0;
        return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16);
      });
import type { ProtocolType, UnifiedNode } from '@omnivpn/core';

interface Props {
  initialNode?: UnifiedNode | null;
  initialProtocol?: ProtocolType;
  existingGroups: string[];
  onClose: () => void;
  onSave: (node: UnifiedNode) => Promise<void>;
}

const ALL_PROTOCOLS: Array<{ value: ProtocolType; label: string }> = [
  { value: 'vless', label: 'VLESS (Reality / XTLS-Vision)' },
  { value: 'vmess', label: 'VMess' },
  { value: 'shadowsocks', label: 'Shadowsocks (AEAD / 2022)' },
  { value: 'shadowsocksr', label: 'ShadowsocksR (SSR)' },
  { value: 'trojan', label: 'Trojan' },
  { value: 'hysteria2', label: 'Hysteria2' },
  { value: 'tuic', label: 'TUIC v5' },
  { value: 'anytls', label: 'AnyTLS' },
  { value: 'shadowtls', label: 'ShadowTLS' },
  { value: 'wireguard', label: 'WireGuard' },
  { value: 'amneziawg', label: 'AmneziaWG (抗 DPI)' },
  { value: 'openvpn', label: 'OpenVPN (.ovpn)' },
  { value: 'socks5', label: 'SOCKS5' },
  { value: 'http', label: 'HTTP / HTTPS' },
  { value: 'ssh', label: 'SSH 隧道' },
  { value: 'naive', label: 'NaiveProxy' },
  { value: 'juicity', label: 'Juicity' },
  { value: 'mieru', label: 'Mieru' },
  { value: 'tsubasa', label: 'Tsubasa (非商业桌面桥接 · yamabiko)' },
  { value: 'tailscale', label: 'Tailscale Exit Node' },
];

export const NodeEditorModal: React.FC<Props> = ({
  initialNode,
  initialProtocol = 'vless',
  existingGroups,
  onClose,
  onSave,
}) => {
  const [node, setNode] = useState<UnifiedNode>(() =>
    initialNode
      ? structuredClone(initialNode)
      : {
          id: generateId(initialProtocol),
          name: `新建 ${initialProtocol.toUpperCase()} 节点`,
          groupName: existingGroups[0] || 'Default',
          protocol: initialProtocol,
          server: '',
          port: initialProtocol === 'wireguard' || initialProtocol === 'amneziawg' ? 51820 : initialProtocol === 'tsubasa' ? 15300 : initialProtocol === 'socks5' ? 1080 : 443,
          uuid: ['vless', 'vmess', 'tuic', 'juicity'].includes(initialProtocol) ? generateUuidV4() : '',
          password: '',
          method: initialProtocol === 'shadowsocks' ? '2022-blake3-aes-128-gcm' : 'auto',
          flow: initialProtocol === 'vless' ? 'xtls-rprx-vision' : undefined,
          udp: true,
          transport: { type: 'tcp' },
          tls: {
            enabled: ['vless', 'trojan', 'hysteria2', 'tuic', 'anytls', 'shadowtls', 'naive', 'juicity'].includes(initialProtocol),
            sni: '',
            fingerprint: 'chrome',
          },
        },
  );

  const [useReality, setUseReality] = useState(Boolean(node.tls?.reality));
  const [copiedUri, setCopiedUri] = useState(false);

  const handleSave = async () => {
    if (!node.server.trim()) return;
    const finalNode: UnifiedNode = {
      ...node,
      tls: node.tls
        ? {
            ...node.tls,
            reality: useReality
              ? node.tls.reality || { publicKey: '', shortId: '', spiderX: '/' }
              : undefined,
          }
        : undefined,
    };
    await onSave(finalNode);
    onClose();
  };

  const handleCopyUri = () => {
    const uri = encodeNodeToUri(node);
    if (window.omniAndroidBridge) {
      window.omniAndroidBridge.invoke('writeClipboard', JSON.stringify({ text: uri }));
    } else if (window.webkit?.messageHandlers?.omniIosBridge) {
      window.webkit.messageHandlers.omniIosBridge.postMessage({ method: 'writeClipboard', payload: { text: uri } });
    } else {
      navigator.clipboard?.writeText(uri);
    }
    setCopiedUri(true);
    setTimeout(() => setCopiedUri(false), 1800);
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="glass-card bg-slate-900 w-full max-w-2xl max-h-[90vh] flex flex-col overflow-hidden">
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-800">
          <h3 className="font-bold text-sm">
            {initialNode ? '编辑节点配置' : `手动添加 [${node.protocol.toUpperCase()}] 配置项`}
          </h3>
          <button onClick={onClose} className="text-slate-400 hover:text-white">
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 overflow-y-auto space-y-4 text-xs">
          {/* 通用核心字段 */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <label className="space-y-1">
              <span className="text-slate-400">协议类型</span>
              <select
                value={node.protocol}
                onChange={(e) => setNode({ ...node, protocol: e.target.value as ProtocolType })}
                className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2"
              >
                {ALL_PROTOCOLS.map((p) => (
                  <option key={p.value} value={p.value}>
                    {p.label}
                  </option>
                ))}
              </select>
            </label>
            <label className="space-y-1">
              <span className="text-slate-400">所属分组（如 Default / 高级）</span>
              <input
                list="omnivpn-groups"
                value={node.groupName || 'Default'}
                onChange={(e) => setNode({ ...node, groupName: e.target.value })}
                className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2"
              />
              <datalist id="omnivpn-groups">
                <option value="Default" />
                <option value="高级" />
                {existingGroups.map((g) => (
                  <option key={g} value={g} />
                ))}
              </datalist>
            </label>
            <label className="space-y-1">
              <span className="text-slate-400">节点备注名称</span>
              <input
                value={node.name}
                onChange={(e) => setNode({ ...node, name: e.target.value })}
                className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2"
              />
            </label>
            <div className="grid grid-cols-3 gap-2">
              <label className="col-span-2 space-y-1">
                <span className="text-slate-400">服务器地址</span>
                <input
                  value={node.server}
                  onChange={(e) => setNode({ ...node, server: e.target.value })}
                  placeholder="IP 或域名"
                  className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2"
                />
              </label>
              <label className="space-y-1">
                <span className="text-slate-400">端口</span>
                <input
                  type="number"
                  value={node.port}
                  onChange={(e) => setNode({ ...node, port: Number(e.target.value) || 443 })}
                  className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2"
                />
              </label>
            </div>
          </div>

          {/* 认证凭据区 */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-2 border-t border-slate-800">
            {['vless', 'vmess', 'tuic', 'juicity'].includes(node.protocol) && (
              <label className="space-y-1">
                <span className="text-slate-400">UUID</span>
                <input
                  value={node.uuid || ''}
                  onChange={(e) => setNode({ ...node, uuid: e.target.value })}
                  className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 font-mono"
                />
              </label>
            )}
            {['socks5', 'http', 'ssh', 'naive', 'mieru'].includes(node.protocol) && (
              <label className="space-y-1">
                <span className="text-slate-400">用户名</span>
                <input
                  value={node.username || ''}
                  onChange={(e) => setNode({ ...node, username: e.target.value })}
                  className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2"
                />
              </label>
            )}
            {!['vless', 'vmess', 'wireguard', 'amneziawg', 'openvpn', 'tailscale'].includes(node.protocol) && (
              <label className="space-y-1">
                <span className="text-slate-400">密码 / Auth Key</span>
                <input
                  value={node.password || ''}
                  onChange={(e) => setNode({ ...node, password: e.target.value })}
                  className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 font-mono"
                />
              </label>
            )}
            {['shadowsocks', 'shadowsocksr', 'vmess'].includes(node.protocol) && (
              <label className="space-y-1">
                <span className="text-slate-400">加密方式 (Cipher)</span>
                <input
                  value={node.method || 'aes-256-gcm'}
                  onChange={(e) => setNode({ ...node, method: e.target.value })}
                  className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 font-mono"
                />
              </label>
            )}
            {node.protocol === 'vless' && (
              <label className="space-y-1">
                <span className="text-slate-400">流控 (Flow)</span>
                <select
                  value={node.flow || ''}
                  onChange={(e) => setNode({ ...node, flow: e.target.value || undefined })}
                  className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2"
                >
                  <option value="">无</option>
                  <option value="xtls-rprx-vision">xtls-rprx-vision</option>
                  <option value="xtls-rprx-vision-udp443">xtls-rprx-vision-udp443</option>
                </select>
              </label>
            )}
          </div>

          {/* 传输层与 TLS / Reality */}
          {['vless', 'vmess', 'trojan', 'hysteria2', 'tuic', 'anytls', 'shadowtls'].includes(node.protocol) && (
            <div className="space-y-3 pt-2 border-t border-slate-800">
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                <label className="space-y-1">
                  <span className="text-slate-400">传输层协议</span>
                  <select
                    value={node.transport?.type || 'tcp'}
                    onChange={(e) =>
                      setNode({
                        ...node,
                        transport: { ...node.transport, type: e.target.value as NonNullable<UnifiedNode['transport']>['type'] },
                      })
                    }
                    className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2"
                  >
                    <option value="tcp">TCP</option>
                    <option value="ws">WebSocket (WS)</option>
                    <option value="grpc">gRPC</option>
                    <option value="httpupgrade">HTTPUpgrade</option>
                    <option value="xhttp">XHTTP / SplitHTTP</option>
                    <option value="h2">HTTP/2</option>
                  </select>
                </label>
                <label className="space-y-1">
                  <span className="text-slate-400">SNI 伪装域名</span>
                  <input
                    value={node.tls?.sni || ''}
                    onChange={(e) => setNode({ ...node, tls: { enabled: true, ...node.tls, sni: e.target.value } })}
                    placeholder="例如：www.microsoft.com"
                    className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-slate-400">uTLS 指纹</span>
                  <select
                    value={node.tls?.fingerprint || 'chrome'}
                    onChange={(e) => setNode({ ...node, tls: { enabled: true, ...node.tls, fingerprint: e.target.value } })}
                    className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2"
                  >
                    <option value="chrome">chrome</option>
                    <option value="firefox">firefox</option>
                    <option value="safari">safari</option>
                    <option value="ios">ios</option>
                    <option value="edge">edge</option>
                    <option value="random">random</option>
                  </select>
                </label>
              </div>

              {node.protocol === 'vless' && (
                <div className="space-y-2 bg-slate-950/70 border border-slate-800 rounded-xl p-3">
                  <label className="flex items-center gap-2 cursor-pointer font-semibold text-cyan-300">
                    <input
                      type="checkbox"
                      checked={useReality}
                      onChange={(e) => setUseReality(e.target.checked)}
                      className="accent-cyan-400"
                    />
                    启用 Reality 抗封锁（无需域名证书）
                  </label>
                  {useReality && (
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                      <input
                        value={node.tls?.reality?.publicKey || ''}
                        onChange={(e) =>
                          setNode({
                            ...node,
                            tls: {
                              enabled: true,
                              ...node.tls,
                              reality: { ...node.tls?.reality, publicKey: e.target.value },
                            },
                          })
                        }
                        placeholder="Reality Public Key (pbk)"
                        className="bg-slate-900 border border-slate-800 rounded-lg px-2.5 py-1.5 font-mono"
                      />
                      <input
                        value={node.tls?.reality?.shortId || ''}
                        onChange={(e) =>
                          setNode({
                            ...node,
                            tls: {
                              enabled: true,
                              ...node.tls,
                              reality: { publicKey: node.tls?.reality?.publicKey || '', shortId: e.target.value },
                            },
                          })
                        }
                        placeholder="Reality Short ID (sid)"
                        className="bg-slate-900 border border-slate-800 rounded-lg px-2.5 py-1.5 font-mono"
                      />
                    </div>
                  )}
                </div>
              )}

              {node.protocol === 'hysteria2' && (
                <div className="grid grid-cols-1 md:grid-cols-3 gap-2">
                  <input
                    value={node.hysteria?.obfsPassword || ''}
                    onChange={(e) =>
                      setNode({
                        ...node,
                        hysteria: { ...node.hysteria, obfs: e.target.value ? 'salamander' : undefined, obfsPassword: e.target.value },
                      })
                    }
                    placeholder="Salamander 混淆密码（可选）"
                    className="bg-slate-950 border border-slate-800 rounded-xl px-3 py-2"
                  />
                  <input
                    value={node.hysteria?.ports || ''}
                    onChange={(e) => setNode({ ...node, hysteria: { ...node.hysteria, ports: e.target.value } })}
                    placeholder="端口跳跃 mport (如 20000-30000)"
                    className="bg-slate-950 border border-slate-800 rounded-xl px-3 py-2"
                  />
                  <input
                    type="number"
                    value={node.hysteria?.downMbps || ''}
                    onChange={(e) => setNode({ ...node, hysteria: { ...node.hysteria, downMbps: Number(e.target.value) || undefined } })}
                    placeholder="下行带宽 Mbps"
                    className="bg-slate-950 border border-slate-800 rounded-xl px-3 py-2"
                  />
                </div>
              )}
            </div>
          )}

          {/* WireGuard & AmneziaWG 参数 */}
          {(node.protocol === 'wireguard' || node.protocol === 'amneziawg') && (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-2 border-t border-slate-800">
              <input
                value={node.wireguard?.privateKey || ''}
                onChange={(e) =>
                  setNode({
                    ...node,
                    wireguard: {
                      peerPublicKey: node.wireguard?.peerPublicKey || '',
                      localAddresses: node.wireguard?.localAddresses || ['10.0.0.2/32'],
                      ...node.wireguard,
                      privateKey: e.target.value,
                    },
                  })
                }
                placeholder="本地 PrivateKey"
                className="bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 font-mono"
              />
              <input
                value={node.wireguard?.peerPublicKey || ''}
                onChange={(e) =>
                  setNode({
                    ...node,
                    wireguard: {
                      privateKey: node.wireguard?.privateKey || '',
                      localAddresses: node.wireguard?.localAddresses || ['10.0.0.2/32'],
                      ...node.wireguard,
                      peerPublicKey: e.target.value,
                    },
                  })
                }
                placeholder="对端 Peer PublicKey"
                className="bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 font-mono"
              />
            </div>
          )}

          {/* Tsubasa (yamabiko 非商业本地桥接) 参数 */}
          {node.protocol === 'tsubasa' && (
            <div className="space-y-3 pt-2 border-t border-slate-800">
              <div className="rounded-xl bg-amber-500/10 border border-amber-500/30 px-3 py-2 text-[11px] text-amber-200 leading-relaxed">
                Tsubasa 仅在桌面端通过按需下载的第三方 <strong>yamabiko</strong> 本地桥接运行；上游协议采用 <strong>PolyForm Noncommercial License</strong>，仅限个人非商业技术学习使用。
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <label className="space-y-1">
                  <span className="text-slate-400">预共享密钥 (Password)</span>
                  <input
                    value={node.password || ''}
                    onChange={(e) => setNode({ ...node, password: e.target.value })}
                    placeholder="tsubasa:// 密码"
                    className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 font-mono"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-slate-400">隧道内网地址 (ip)</span>
                  <input
                    value={node.tsubasa?.ip || '10.9.0.2/24'}
                    onChange={(e) =>
                      setNode({ ...node, tsubasa: { ...node.tsubasa, ip: e.target.value } })
                    }
                    placeholder="10.9.0.2/24"
                    className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 font-mono"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-slate-400">外层模式 (obfs / look)</span>
                  <select
                    value={node.tsubasa?.obfs || 'tls'}
                    onChange={(e) =>
                      setNode({
                        ...node,
                        tsubasa: { ...node.tsubasa, obfs: e.target.value as 'tls' | 'none' | 'quic' },
                      })
                    }
                    className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2"
                  >
                    <option value="tls">obfs=tls</option>
                    <option value="quic">look=quic</option>
                    <option value="none">none（无外层封装）</option>
                  </select>
                </label>
                <label className="space-y-1">
                  <span className="text-slate-400">SNI / look-name（可选）</span>
                  <input
                    value={node.tsubasa?.sni || ''}
                    onChange={(e) =>
                      setNode({ ...node, tsubasa: { ...node.tsubasa, sni: e.target.value } })
                    }
                    placeholder="www.example.org"
                    className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 font-mono"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-slate-400">传输模式 (transport)</span>
                  <select
                    value={node.tsubasa?.transport || 'udp'}
                    onChange={(e) =>
                      setNode({
                        ...node,
                        tsubasa: {
                          ...node.tsubasa,
                          transport: e.target.value as 'udp' | 'faketcp' | 'faketcp-auto',
                        },
                      })
                    }
                    className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2"
                  >
                    <option value="udp">udp（默认）</option>
                    <option value="faketcp-auto">faketcp-auto</option>
                    <option value="faketcp">faketcp</option>
                  </select>
                </label>
                <label className="space-y-1">
                  <span className="text-slate-400">并发路径数 (paths)</span>
                  <input
                    type="number"
                    min={1}
                    max={16}
                    value={node.tsubasa?.paths ?? 4}
                    onChange={(e) =>
                      setNode({
                        ...node,
                        tsubasa: {
                          ...node.tsubasa,
                          paths: Math.max(1, Math.min(16, Number(e.target.value) || 4)),
                        },
                      })
                    }
                    className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2"
                  />
                </label>
              </div>
              <label className="flex items-center gap-2 text-slate-300">
                <input
                  type="checkbox"
                  checked={node.tsubasa?.fec !== false}
                  onChange={(e) =>
                    setNode({ ...node, tsubasa: { ...node.tsubasa, fec: e.target.checked } })
                  }
                />
                启用前向纠错 (FEC + HARQ，适用于高丢包实验网络)
              </label>
            </div>
          )}
        </div>

        <div className="px-5 py-3.5 border-t border-slate-800 flex items-center justify-between gap-2">
          <button
            onClick={handleCopyUri}
            className="flex items-center gap-1.5 text-xs bg-slate-800 hover:bg-slate-700 px-3 py-2 rounded-xl"
          >
            <Copy className="w-3.5 h-3.5 text-cyan-400" />
            {copiedUri ? '已复制分享 URI' : '复制节点分享链接'}
          </button>
          <div className="flex gap-2">
            <button onClick={onClose} className="px-4 py-2 text-xs rounded-xl bg-slate-800">
              取消
            </button>
            <button
              disabled={!node.server.trim()}
              onClick={handleSave}
              className="flex items-center gap-1.5 px-4 py-2 text-xs rounded-xl bg-cyan-500 disabled:opacity-40 text-slate-950 font-semibold"
            >
              <Save className="w-3.5 h-3.5" />
              保存节点
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
