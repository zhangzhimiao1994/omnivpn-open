/**
 * OmniVPN Open 开源中性配置编译器
 * - 完整支持 sing-box 1.14.x 标准客户端协议编译（含 Tsubasa -> yamabiko 本地 SOCKS5 侧车桥接）
 * - 默认仅包含局域网保留地址直连（ip_is_private: true）与用户自定义规则，不内置任何区域定向规则集
 * - 针对 Tsubasa 节点自动生成 yamabiko TOML（domestic = "none"），并自动向主核注入防环路 direct 与 TUN route_exclude_address
 */
import type {
  AppSettings,
  ChainProxyConfig,
  CompiledCoreBundle,
  CoreType,
  OverrideScript,
  ProxyGroupConfig,
  RoutingRule,
  ScenarioProfile,
  UnifiedNode,
} from '../types/index.js';
import { encodeNodeToUri } from '../parsers/uri.js';

const IPV4_RE = /^(?:\d{1,3}\.){3}\d{1,3}$/;

function isIpv4(host: string): boolean {
  if (!IPV4_RE.test(host)) return false;
  return host.split('.').every((part) => Number(part) >= 0 && Number(part) <= 255);
}

function escapeTomlString(raw: string): string {
  return raw.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\r|\n/g, ' ');
}

export function isPluginProtocol(protocol: UnifiedNode['protocol']): boolean {
  return protocol === 'naive' || protocol === 'juicity' || protocol === 'mieru' || protocol === 'tsubasa';
}

export function compileSidecarPlugin(
  node: UnifiedNode,
  localPort: number,
): CompiledCoreBundle['sidecarPlugins'][number] | null {
  if (node.protocol === 'tsubasa') {
    const uri = encodeNodeToUri(node);
    const t = node.tsubasa;
    const ip = t?.ip || '10.9.0.2/24';
    const paths = t?.paths && t.paths > 0 ? Math.min(16, t.paths) : 4;
    const fecEnabled = t?.fec !== false;
    const transport = t?.transport || 'udp';
    const lines = [
      `# OmniVPN Open - yamabiko (Tsubasa) 非商业本地 SOCKS5 桥接配置`,
      `# 上游协议受 PolyForm Noncommercial License 约束，仅限个人非商业技术学习使用`,
      `nodes = ["${escapeTomlString(uri)}"]`,
      `active = "${escapeTomlString(node.name)}"`,
      `socks-listen = "127.0.0.1:${localPort}"`,
      `tun-addr = "${escapeTomlString(ip)}"`,
      `transport = "${escapeTomlString(transport)}"`,
      `paths = ${paths}`,
      `reorder = true`,
      ``,
      `[fec]`,
      `enabled = ${fecEnabled ? 'true' : 'false'}`,
      `harq = true`,
      ``,
      `[route]`,
      `domestic = "none"`,
      ``,
    ];
    return {
      plugin: 'yamabiko',
      localPort,
      configExt: 'toml',
      serverHost: node.server,
      configContent: lines.join('\n'),
      args: ['-config', `yamabiko-${localPort}.toml`],
    };
  }
  if (!isPluginProtocol(node.protocol)) return null;
  return {
    plugin: node.protocol as 'naive' | 'juicity' | 'mieru',
    localPort,
    configExt: 'json',
    serverHost: node.server,
    configContent: JSON.stringify({ listen: `127.0.0.1:${localPort}`, server: `${node.server}:${node.port}` }, null, 2),
    args: ['-c', `${node.protocol}-${localPort}.json`],
  };
}

function buildTls(node: UnifiedNode, forceTls = false): Record<string, unknown> | undefined {
  if (!forceTls && !node.tls?.enabled && !node.tls?.reality) return undefined;
  const tls: Record<string, unknown> = { enabled: true };
  if (node.tls?.sni) tls.server_name = node.tls.sni;
  else if (node.server) tls.server_name = node.server;
  if (node.tls?.insecure) tls.insecure = true;
  if (node.tls?.alpn?.length) tls.alpn = node.tls.alpn;
  if (node.tls?.reality?.publicKey) {
    tls.reality = {
      enabled: true,
      public_key: node.tls.reality.publicKey,
      ...(node.tls.reality.shortId ? { short_id: node.tls.reality.shortId } : {}),
    };
    tls.utls = { enabled: true, fingerprint: node.tls.fingerprint || 'chrome' };
  } else if (node.tls?.fingerprint) {
    tls.utls = { enabled: true, fingerprint: node.tls.fingerprint };
  }
  return tls;
}

function buildTransport(node: UnifiedNode): Record<string, unknown> | undefined {
  const t = node.transport?.type;
  if (!t || t === 'tcp') return undefined;
  if (t === 'ws') {
    return {
      type: 'ws',
      path: node.transport?.path || '/',
      ...(node.transport?.host ? { headers: { Host: node.transport.host } } : {}),
    };
  }
  if (t === 'grpc') {
    return {
      type: 'grpc',
      service_name: node.transport?.serviceName || '',
    };
  }
  if (t === 'h2') {
    return {
      type: 'http',
      path: node.transport?.path || '/',
      ...(node.transport?.host ? { host: [node.transport.host] } : {}),
    };
  }
  if (t === 'httpupgrade') {
    return {
      type: 'httpupgrade',
      path: node.transport?.path || '/',
      ...(node.transport?.host ? { host: node.transport.host } : {}),
    };
  }
  return undefined;
}

function buildNodeOutbound(node: UnifiedNode): Record<string, unknown> | null {
  switch (node.protocol) {
    case 'vless': {
      const ob: Record<string, unknown> = {
        type: 'vless',
        tag: node.id,
        server: node.server,
        server_port: node.port,
        uuid: node.uuid || '',
      };
      if (node.flow) ob.flow = node.flow;
      const tls = buildTls(node);
      if (tls) ob.tls = tls;
      const tr = buildTransport(node);
      if (tr) ob.transport = tr;
      return ob;
    }
    case 'vmess': {
      const ob: Record<string, unknown> = {
        type: 'vmess',
        tag: node.id,
        server: node.server,
        server_port: node.port,
        uuid: node.uuid || '',
        security: node.method || 'auto',
        alter_id: node.alterId || 0,
      };
      const tls = buildTls(node);
      if (tls) ob.tls = tls;
      const tr = buildTransport(node);
      if (tr) ob.transport = tr;
      return ob;
    }
    case 'trojan': {
      const ob: Record<string, unknown> = {
        type: 'trojan',
        tag: node.id,
        server: node.server,
        server_port: node.port,
        password: node.password || '',
      };
      const tls = buildTls(node, true);
      if (tls) ob.tls = tls;
      const tr = buildTransport(node);
      if (tr) ob.transport = tr;
      return ob;
    }
    case 'shadowsocks':
      return {
        type: 'shadowsocks',
        tag: node.id,
        server: node.server,
        server_port: node.port,
        method: node.method || 'aes-256-gcm',
        password: node.password || '',
      };
    case 'hysteria2': {
      const ob: Record<string, unknown> = {
        type: 'hysteria2',
        tag: node.id,
        server: node.server,
        server_port: node.port,
        password: node.password || '',
      };
      if (node.hysteria?.obfs && node.hysteria?.obfsPassword) {
        ob.obfs = { type: node.hysteria.obfs, password: node.hysteria.obfsPassword };
      }
      const tls = buildTls(node, true);
      if (tls) ob.tls = tls;
      return ob;
    }
    case 'tuic': {
      const ob: Record<string, unknown> = {
        type: 'tuic',
        tag: node.id,
        server: node.server,
        server_port: node.port,
        uuid: node.uuid || '',
        password: node.password || '',
        congestion_control: node.tuic?.congestionControl || 'bbr',
      };
      const tls = buildTls(node, true);
      if (tls) ob.tls = tls;
      return ob;
    }
    case 'anytls': {
      const ob: Record<string, unknown> = {
        type: 'anytls',
        tag: node.id,
        server: node.server,
        server_port: node.port,
        password: node.password || '',
      };
      const tls = buildTls(node, true);
      if (tls) ob.tls = tls;
      return ob;
    }
    case 'wireguard':
      if (!node.wireguard) return null;
      return {
        type: 'wireguard',
        tag: node.id,
        server: node.server,
        server_port: node.port,
        private_key: node.wireguard.privateKey,
        peer_public_key: node.wireguard.peerPublicKey,
        local_address: node.wireguard.localAddresses?.length ? node.wireguard.localAddresses : ['10.0.0.2/32'],
        mtu: node.wireguard.mtu || 1280,
      };
    case 'socks5':
      return {
        type: 'socks',
        tag: node.id,
        version: '5',
        server: node.server,
        server_port: node.port,
        ...(node.username ? { username: node.username } : {}),
        ...(node.password ? { password: node.password } : {}),
      };
    case 'http': {
      const ob: Record<string, unknown> = {
        type: 'http',
        tag: node.id,
        server: node.server,
        server_port: node.port,
        ...(node.username ? { username: node.username } : {}),
        ...(node.password ? { password: node.password } : {}),
      };
      const tls = buildTls(node);
      if (tls) ob.tls = tls;
      return ob;
    }
    case 'ssh':
      return {
        type: 'ssh',
        tag: node.id,
        server: node.server,
        server_port: node.port,
        user: node.username || 'root',
        ...(node.password ? { password: node.password } : {}),
        ...(node.ssh?.privateKey ? { private_key: node.ssh.privateKey } : {}),
      };
    default:
      return null;
  }
}

function compileUserRulesToSingBox(rules: RoutingRule[]): Record<string, unknown>[] {
  const out: Record<string, unknown>[] = [];
  for (const r of rules) {
    if (!r.enabled || !r.value?.trim()) continue;
    const val = r.value.trim();
    const target = r.target === 'DIRECT' ? 'direct' : r.target === 'REJECT' ? null : 'PROXY';
    const actionObj: Record<string, unknown> = target ? { outbound: target } : { action: 'reject' };
    switch (r.type) {
      case 'DOMAIN':
        out.push({ domain: [val], ...actionObj });
        break;
      case 'DOMAIN-SUFFIX':
        out.push({ domain_suffix: [val], ...actionObj });
        break;
      case 'DOMAIN-KEYWORD':
        out.push({ domain_keyword: [val], ...actionObj });
        break;
      case 'IP-CIDR':
        out.push({ ip_cidr: [val.includes('/') ? val : `${val}/32`], ...actionObj });
        break;
      case 'DST-PORT': {
        const port = Number.parseInt(val, 10);
        if (Number.isFinite(port)) out.push({ port: [port], ...actionObj });
        break;
      }
      case 'PROCESS-NAME':
        out.push({ process_name: [val], ...actionObj });
        break;
      default:
        break;
    }
  }
  return out;
}

export function compileSingBoxConfig(params: {
  nodes: UnifiedNode[];
  activeNodeId?: string;
  proxyGroups?: ProxyGroupConfig[];
  chains?: ChainProxyConfig[];
  activeChainId?: string;
  rules: RoutingRule[];
  scenarios: ScenarioProfile[];
  settings: AppSettings;
  directExcludeHosts?: string[];
}): string {
  const { nodes, activeNodeId, rules, settings, directExcludeHosts = [] } = params;
  const outbounds: Record<string, unknown>[] = [];
  const tags: string[] = [];

  for (const n of nodes) {
    const ob = buildNodeOutbound(n);
    if (ob) {
      tags.push(n.id);
      outbounds.push(ob);
    }
  }

  const defaultTag = activeNodeId && tags.includes(activeNodeId) ? activeNodeId : tags[0] || 'direct';
  outbounds.unshift({
    type: 'selector',
    tag: 'PROXY',
    outbounds: tags.length > 0 ? [...tags, 'direct'] : ['direct'],
    default: defaultTag,
  });
  outbounds.push({ type: 'direct', tag: 'direct' });

  const inbounds: Record<string, unknown>[] = [
    {
      type: 'mixed',
      tag: 'mixed-in',
      listen: settings.allowLan ? '0.0.0.0' : '127.0.0.1',
      listen_port: settings.mixedPort || 7890,
    },
  ];

  // 计算侧车/Tsubasa 防环路直连 IPv4 与域名
  const excludeCidrs: string[] = [];
  const directRules: Record<string, unknown>[] = [];
  const seenHosts = new Set<string>();
  for (const h of directExcludeHosts) {
    const host = h.trim();
    if (!host || seenHosts.has(host)) continue;
    seenHosts.add(host);
    if (isIpv4(host)) {
      const cidr = `${host}/32`;
      excludeCidrs.push(cidr);
      directRules.push({ ip_cidr: [cidr], outbound: 'direct' });
    } else {
      directRules.push({ domain: [host], outbound: 'direct' });
    }
  }

  if (settings.tunMode) {
    const tunInbound: Record<string, unknown> = {
      type: 'tun',
      tag: 'tun-in',
      address: ['172.19.0.1/30'],
      mtu: Math.min(9000, Math.max(1280, settings.tunMtu || 4064)),
      auto_route: true,
      strict_route: Boolean(settings.strictRoute),
      stack: settings.tunStack || 'mixed',
    };
    if (excludeCidrs.length > 0) {
      tunInbound.route_exclude_address = excludeCidrs;
    }
    inbounds.unshift(tunInbound);
  }

  const dnsServer = (settings.domesticDns || '1.1.1.1').replace(/^https?:\/\//, '').split('/')[0] || '1.1.1.1';
  const remoteDnsRaw = (settings.remoteDns || '8.8.8.8').replace(/^https?:\/\//, '').split('/')[0] || '8.8.8.8';

  const routeRules: Record<string, unknown>[] = [
    { action: 'sniff', timeout: '300ms' },
    { protocol: 'dns', action: 'hijack-dns' },
    ...(settings.bypassLan !== false ? [{ ip_is_private: true, outbound: 'direct' }] : []),
    ...directRules,
    ...compileUserRulesToSingBox(rules),
  ];

  return JSON.stringify(
    {
      log: { level: 'info', timestamp: true },
      dns: {
        strategy: settings.dnsStrategy || 'prefer_ipv4',
        servers: [
          { type: 'udp', tag: 'local-dns', server: dnsServer },
          { type: 'udp', tag: 'remote-dns', server: remoteDnsRaw, detour: 'PROXY' },
        ],
        final: settings.proxyMode === 'direct' ? 'local-dns' : 'remote-dns',
      },
      inbounds,
      outbounds,
      route: {
        auto_detect_interface: true,
        rules: routeRules,
        final: settings.proxyMode === 'direct' ? 'direct' : 'PROXY',
        default_domain_resolver: 'local-dns',
      },
      experimental: {
        clash_api: { external_controller: `127.0.0.1:${settings.apiPort || 9090}` },
      },
    },
    null,
    2,
  );
}

export function compileMihomoConfig(): string {
  return '# Mihomo external core mode uses user-provided configuration.\nproxies: []\n';
}

export function compileXrayConfig(): string {
  return JSON.stringify({ notice: 'Use sing-box (default) or load an external Xray config file.' }, null, 2);
}

export function compileWireGuardConfig(node?: UnifiedNode): string {
  if (!node?.wireguard) return '# Missing WireGuard parameters\n';
  return [
    '[Interface]',
    `PrivateKey = ${node.wireguard.privateKey}`,
    `Address = ${(node.wireguard.localAddresses || ['10.0.0.2/32']).join(', ')}`,
    `MTU = ${node.wireguard.mtu || 1280}`,
    '',
    '[Peer]',
    `PublicKey = ${node.wireguard.peerPublicKey}`,
    `Endpoint = ${node.server}:${node.port}`,
    `AllowedIPs = ${(node.wireguard.allowedIPs || ['0.0.0.0/0']).join(', ')}`,
    '',
  ].join('\n');
}

export function compileOpenVpnConfig(node?: UnifiedNode): string {
  return node?.openvpn?.rawConfig || '# Missing OpenVPN .ovpn content\n';
}

export function selectOptimalCore(params?: {
  nodes?: UnifiedNode[];
  activeNodeId?: string;
  preferredCore?: 'auto' | CoreType;
}): CoreType {
  const active = params?.nodes?.find((n) => n.id === params.activeNodeId) || params?.nodes?.[0];
  if (active?.protocol === 'openvpn') return 'openvpn';
  if (active?.protocol === 'amneziawg') return 'amneziawg';
  if (params?.preferredCore && params.preferredCore !== 'auto' && params.preferredCore !== 'plugin' && params.preferredCore !== 'yamabiko') {
    return params.preferredCore;
  }
  return 'sing-box';
}

export function compileRuntimeBundle(params: {
  nodes: UnifiedNode[];
  activeNodeId?: string;
  proxyGroups?: ProxyGroupConfig[];
  chains: ChainProxyConfig[];
  activeChainId?: string;
  rules: RoutingRule[];
  scenarios: ScenarioProfile[];
  settings: AppSettings;
  overrideScripts?: OverrideScript[];
}): CompiledCoreBundle {
  const warnings: string[] = [];
  const sidecarPlugins: CompiledCoreBundle['sidecarPlugins'] = [];
  const directExcludeHosts: string[] = [];
  const activeNode = params.nodes.find((n) => n.id === params.activeNodeId) || params.nodes[0];

  let nextPort = 20810;
  const rewrittenNodes: UnifiedNode[] = params.nodes.map((node) => {
    if (node.protocol === 'tsubasa') {
      // 仅针对当前激活节点（或未指定激活节点时所有 tsubasa 节点）拉起 yamabiko 侧车，节省资源
      const shouldSpawn = !activeNode || activeNode.id === node.id;
      if (!shouldSpawn) {
        return {
          ...node,
          protocol: 'socks5',
          server: '127.0.0.1',
          port: 20810,
          tls: undefined,
          transport: undefined,
        };
      }
      const localPort = nextPort++;
      const sc = compileSidecarPlugin(node, localPort);
      if (sc) {
        sidecarPlugins.push(sc);
        directExcludeHosts.push(node.server);
        warnings.push(
          `Tsubasa 节点「${node.name}」通过本地 yamabiko (127.0.0.1:${localPort}) 桥接；受 PolyForm Noncommercial License 约束，仅限非商业学习使用。`,
        );
      }
      return {
        ...node,
        protocol: 'socks5',
        server: '127.0.0.1',
        port: localPort,
        username: undefined,
        password: undefined,
        tls: undefined,
        transport: undefined,
      };
    }
    return node;
  });

  const primaryCore = selectOptimalCore({
    nodes: params.nodes,
    activeNodeId: params.activeNodeId,
    preferredCore: params.settings.preferredCore,
  });

  if (primaryCore === 'openvpn' && activeNode) {
    return {
      primaryCore: 'openvpn',
      configFormat: 'ovpn',
      configContent: compileOpenVpnConfig(activeNode),
      sidecarPlugins: [],
      warnings,
    };
  }

  if ((primaryCore === 'wireguard' || primaryCore === 'amneziawg') && activeNode) {
    return {
      primaryCore,
      configFormat: 'conf',
      configContent: compileWireGuardConfig(activeNode),
      sidecarPlugins: [],
      warnings,
    };
  }

  return {
    primaryCore: 'sing-box',
    configFormat: 'json',
    configContent: compileSingBoxConfig({
      ...params,
      nodes: rewrittenNodes,
      directExcludeHosts,
    }),
    sidecarPlugins,
    warnings,
  };
}
