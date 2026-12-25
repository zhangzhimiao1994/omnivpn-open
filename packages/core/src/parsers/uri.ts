/**
 * 全协议单节点 URI 解析器
 * 覆盖：ss://, ssr://, vmess://, vless://, trojan://, hy2://, hysteria2://, hysteria://,
 * tuic://, anytls://, shadowtls://, wg://, wireguard://, amneziawg://, ssh://,
 * naive+https://, naive+quic://, juicity://, mieru://, socks://, socks5://, http://, https://, tailscale://
 */
import type { TransportConfig, UnifiedNode } from '../types/index.js';
import { decodeBase64, encodeBase64, generateId, parsePort, safeDecodeURIComponent } from '../utils.js';
import { isLikelySubscriptionUrl } from './subscription.js';

function parseTransport(params: URLSearchParams, defaultType: TransportConfig['type'] = 'tcp'): TransportConfig {
  const rawType = (params.get('type') || params.get('net') || defaultType).toLowerCase();
  const allowed: TransportConfig['type'][] = [
    'tcp', 'ws', 'grpc', 'h2', 'httpupgrade', 'xhttp', 'splithttp', 'quic', 'kcp',
  ];
  const type = (allowed.includes(rawType as TransportConfig['type']) ? rawType : 'tcp') as TransportConfig['type'];
  const transport: TransportConfig = { type };
  const path = params.get('path');
  const host = params.get('host');
  const serviceName = params.get('serviceName') || params.get('service_name');
  const mode = params.get('mode');
  if (path) transport.path = path;
  if (host) transport.host = host;
  if (serviceName) transport.serviceName = serviceName;
  if (mode) transport.mode = mode;
  return transport;
}

/** 解析 ss:// (支持 SIP002、Legacy Base64、Outline 与 AEAD-2022) */
function parseShadowsocks(uri: string): UnifiedNode | null {
  const withoutScheme = uri.slice(5);
  const hashIdx = withoutScheme.indexOf('#');
  const remark = hashIdx >= 0 ? safeDecodeURIComponent(withoutScheme.slice(hashIdx + 1)) : '';
  const body = hashIdx >= 0 ? withoutScheme.slice(0, hashIdx) : withoutScheme;

  const qIdx = body.indexOf('?');
  const mainPart = qIdx >= 0 ? body.slice(0, qIdx) : body;
  const queryStr = qIdx >= 0 ? body.slice(qIdx + 1) : '';
  const params = new URLSearchParams(queryStr);

  let method = 'aes-256-gcm';
  let password = '';
  let server = '';
  let port = 8388;

  if (mainPart.includes('@')) {
    const atIdx = mainPart.lastIndexOf('@');
    const userInfoRaw = mainPart.slice(0, atIdx);
    const hostPort = mainPart.slice(atIdx + 1);
    const decodedUser = userInfoRaw.includes(':')
      ? safeDecodeURIComponent(userInfoRaw)
      : decodeBase64(userInfoRaw);
    const colonIdx = decodedUser.indexOf(':');
    if (colonIdx > 0) {
      method = decodedUser.slice(0, colonIdx);
      password = decodedUser.slice(colonIdx + 1);
    }
    const parsedHost = splitHostPort(hostPort);
    server = parsedHost.host;
    port = parsePort(parsedHost.port, 8388);
  } else {
    // Legacy: ss://base64(method:password@host:port)
    const decoded = decodeBase64(mainPart);
    const atIdx = decoded.lastIndexOf('@');
    if (atIdx < 0) return null;
    const cred = decoded.slice(0, atIdx);
    const hostPort = decoded.slice(atIdx + 1);
    const colonIdx = cred.indexOf(':');
    if (colonIdx > 0) {
      method = cred.slice(0, colonIdx);
      password = cred.slice(colonIdx + 1);
    }
    const parsedHost = splitHostPort(hostPort);
    server = parsedHost.host;
    port = parsePort(parsedHost.port, 8388);
  }

  if (!server) return null;

  let ssPlugin: string | undefined;
  let ssPluginOpts: string | undefined;
  const pluginParam = params.get('plugin');
  if (pluginParam) {
    const semi = pluginParam.indexOf(';');
    if (semi >= 0) {
      ssPlugin = pluginParam.slice(0, semi);
      ssPluginOpts = pluginParam.slice(semi + 1);
    } else {
      ssPlugin = pluginParam;
    }
  }

  return {
    id: generateId('ss'),
    name: remark || `SS-${server}:${port}`,
    protocol: 'shadowsocks',
    server,
    port,
    method,
    password,
    udp: true,
    ssPlugin,
    ssPluginOpts,
  };
}

/** 解析 ssr:// */
function parseShadowsocksR(uri: string): UnifiedNode | null {
  const decoded = decodeBase64(uri.slice(6));
  const [mainPart, queryPart = ''] = decoded.split('/?');
  const parts = mainPart.split(':');
  if (parts.length < 6) return null;

  const server = parts[0];
  const port = parsePort(parts[1], 8388);
  const ssrProtocol = parts[2];
  const method = parts[3];
  const obfs = parts[4];
  const password = decodeBase64(parts[5]);

  const params = new URLSearchParams(queryPart);
  const remark = params.get('remarks') ? decodeBase64(params.get('remarks')!) : `SSR-${server}:${port}`;
  const obfsParam = params.get('obfsparam') ? decodeBase64(params.get('obfsparam')!) : undefined;
  const protocolParam = params.get('protoparam') ? decodeBase64(params.get('protoparam')!) : undefined;

  return {
    id: generateId('ssr'),
    name: remark,
    protocol: 'shadowsocksr',
    server,
    port,
    method,
    password,
    udp: true,
    ssr: {
      protocol: ssrProtocol,
      protocolParam,
      obfs,
      obfsParam,
    },
  };
}

/** 解析 vmess:// (V2RayN JSON Base64 与标准 URI) */
function parseVmess(uri: string): UnifiedNode | null {
  const raw = uri.slice(8).trim();
  // 标准 V2RayN Base64 JSON 格式
  if (!raw.includes('@')) {
    try {
      const json = JSON.parse(decodeBase64(raw)) as Record<string, unknown>;
      const server = String(json.add || '');
      if (!server) return null;
      const port = parsePort(json.port, 443);
      const tlsEnabled = String(json.tls || '').toLowerCase() === 'tls';
      const net = String(json.net || 'tcp').toLowerCase() as TransportConfig['type'];

      return {
        id: generateId('vmess'),
        name: String(json.ps || `VMess-${server}:${port}`),
        protocol: 'vmess',
        server,
        port,
        uuid: String(json.id || ''),
        alterId: Number(json.aid ?? 0) || 0,
        method: String(json.scy || 'auto'),
        udp: true,
        transport: {
          type: net,
          path: json.path ? String(json.path) : undefined,
          host: json.host ? String(json.host) : undefined,
          serviceName: net === 'grpc' && json.path ? String(json.path) : undefined,
        },
        tls: {
          enabled: tlsEnabled,
          sni: json.sni ? String(json.sni) : (json.host ? String(json.host) : undefined),
          alpn: json.alpn ? String(json.alpn).split(',').map((s) => s.trim()).filter(Boolean) : undefined,
          fingerprint: json.fp ? String(json.fp) : undefined,
        },
      };
    } catch {
      return null;
    }
  }

  // 标准 URI 形式 vmess://uuid@host:port?...#name
  const url = safeParseUrl(uri);
  if (!url) return null;
  const params = url.searchParams;
  return {
    id: generateId('vmess'),
    name: safeDecodeURIComponent(url.hash.slice(1)) || `VMess-${url.hostname}`,
    protocol: 'vmess',
    server: cleanIpv6(url.hostname),
    port: parsePort(url.port, 443),
    uuid: safeDecodeURIComponent(url.username),
    alterId: Number(params.get('aid') || 0),
    method: params.get('encryption') || 'auto',
    udp: true,
    transport: parseTransport(params),
    tls: {
      enabled: params.get('security') === 'tls',
      sni: params.get('sni') || undefined,
      fingerprint: params.get('fp') || undefined,
    },
  };
}

/** 解析 vless:// (支持 XTLS-Vision 与 Reality) */
function parseVless(uri: string): UnifiedNode | null {
  const url = safeParseUrl(uri);
  if (!url) return null;
  const params = url.searchParams;
  const security = (params.get('security') || 'none').toLowerCase();
  const isReality = security === 'reality';
  const tlsEnabled = security === 'tls' || isReality;

  return {
    id: generateId('vless'),
    name: safeDecodeURIComponent(url.hash.slice(1)) || `VLESS-${url.hostname}`,
    protocol: 'vless',
    server: cleanIpv6(url.hostname),
    port: parsePort(url.port, 443),
    uuid: safeDecodeURIComponent(url.username),
    flow: params.get('flow') || undefined,
    encryption: params.get('encryption') || 'none',
    udp: true,
    transport: parseTransport(params),
    tls: {
      enabled: tlsEnabled,
      sni: params.get('sni') || undefined,
      alpn: params.get('alpn')?.split(',').map((s) => s.trim()).filter(Boolean),
      fingerprint: params.get('fp') || (isReality ? 'chrome' : undefined),
      insecure: params.get('allowInsecure') === '1' || params.get('insecure') === '1',
      reality: isReality
        ? {
            publicKey: params.get('pbk') || '',
            shortId: params.get('sid') || '',
            spiderX: params.get('spx') || '/',
          }
        : undefined,
    },
  };
}

/** 解析 trojan:// */
function parseTrojan(uri: string): UnifiedNode | null {
  const url = safeParseUrl(uri);
  if (!url) return null;
  const params = url.searchParams;
  const security = (params.get('security') || 'tls').toLowerCase();

  return {
    id: generateId('trojan'),
    name: safeDecodeURIComponent(url.hash.slice(1)) || `Trojan-${url.hostname}`,
    protocol: 'trojan',
    server: cleanIpv6(url.hostname),
    port: parsePort(url.port, 443),
    password: safeDecodeURIComponent(url.username),
    udp: true,
    transport: parseTransport(params),
    tls: {
      enabled: security !== 'none',
      sni: params.get('sni') || params.get('peer') || undefined,
      alpn: params.get('alpn')?.split(',').map((s) => s.trim()).filter(Boolean),
      fingerprint: params.get('fp') || undefined,
      insecure: params.get('allowInsecure') === '1' || params.get('insecure') === '1',
    },
  };
}

/** 解析 hy2://, hysteria2://, hysteria:// */
function parseHysteria(uri: string, isV2: boolean): UnifiedNode | null {
  const url = safeParseUrl(uri);
  if (!url) return null;
  const params = url.searchParams;

  return {
    id: generateId(isV2 ? 'hy2' : 'hy1'),
    name: safeDecodeURIComponent(url.hash.slice(1)) || `${isV2 ? 'Hysteria2' : 'Hysteria'}-${url.hostname}`,
    protocol: isV2 ? 'hysteria2' : 'hysteria',
    server: cleanIpv6(url.hostname),
    port: parsePort(url.port, 443),
    password: safeDecodeURIComponent(url.username || params.get('auth') || ''),
    udp: true,
    tls: {
      enabled: true,
      sni: params.get('sni') || params.get('peer') || undefined,
      insecure: params.get('insecure') === '1' || params.get('allowInsecure') === '1',
      alpn: params.get('alpn')?.split(',').map((s) => s.trim()).filter(Boolean),
    },
    hysteria: {
      obfs: params.get('obfs') || undefined,
      obfsPassword: params.get('obfs-password') || params.get('obfsParam') || undefined,
      upMbps: params.get('upmbps') ? Number(params.get('upmbps')) : undefined,
      downMbps: params.get('downmbps') ? Number(params.get('downmbps')) : undefined,
      ports: params.get('mport') || undefined,
    },
  };
}

/** 解析 tuic:// */
function parseTuic(uri: string): UnifiedNode | null {
  const url = safeParseUrl(uri);
  if (!url) return null;
  const params = url.searchParams;
  const cc = (params.get('congestion_control') || 'bbr') as 'bbr' | 'cubic' | 'new_reno';
  const relayMode = (params.get('udp_relay_mode') || 'native') as 'native' | 'quic';

  return {
    id: generateId('tuic'),
    name: safeDecodeURIComponent(url.hash.slice(1)) || `TUIC-${url.hostname}`,
    protocol: 'tuic',
    server: cleanIpv6(url.hostname),
    port: parsePort(url.port, 443),
    uuid: safeDecodeURIComponent(url.username),
    password: safeDecodeURIComponent(url.password),
    udp: true,
    tls: {
      enabled: true,
      sni: params.get('sni') || undefined,
      alpn: params.get('alpn')?.split(',').map((s) => s.trim()).filter(Boolean) || ['h3'],
      insecure: params.get('allow_insecure') === '1' || params.get('insecure') === '1',
    },
    tuic: {
      version: params.get('version') === '4' ? 4 : 5,
      congestionControl: cc,
      udpRelayMode: relayMode,
      zeroRttHandshake: params.get('zero_rtt_handshake') === '1',
    },
  };
}

/** 解析 anytls:// */
function parseAnyTls(uri: string): UnifiedNode | null {
  const url = safeParseUrl(uri);
  if (!url) return null;
  const params = url.searchParams;
  return {
    id: generateId('anytls'),
    name: safeDecodeURIComponent(url.hash.slice(1)) || `AnyTLS-${url.hostname}`,
    protocol: 'anytls',
    server: cleanIpv6(url.hostname),
    port: parsePort(url.port, 443),
    password: safeDecodeURIComponent(url.username || url.password),
    udp: true,
    tls: {
      enabled: true,
      sni: params.get('sni') || undefined,
      insecure: params.get('insecure') === '1',
      fingerprint: params.get('fp') || 'chrome',
    },
    anytls: {
      idleSessionCheckInterval: params.get('idle_session_check_interval') || '30s',
      idleSessionTimeout: params.get('idle_session_timeout') || '30s',
      minIdleSession: params.get('min_idle_session') ? Number(params.get('min_idle_session')) : 0,
    },
  };
}

/** 解析 shadowtls:// */
function parseShadowTls(uri: string): UnifiedNode | null {
  const url = safeParseUrl(uri);
  if (!url) return null;
  const params = url.searchParams;
  const versionRaw = Number(params.get('version') || 3);
  const version = (versionRaw === 1 || versionRaw === 2 ? versionRaw : 3) as 1 | 2 | 3;

  return {
    id: generateId('shadowtls'),
    name: safeDecodeURIComponent(url.hash.slice(1)) || `ShadowTLS-${url.hostname}`,
    protocol: 'shadowtls',
    server: cleanIpv6(url.hostname),
    port: parsePort(url.port, 443),
    password: safeDecodeURIComponent(url.username || params.get('password') || ''),
    tls: {
      enabled: true,
      sni: params.get('sni') || undefined,
    },
    shadowtls: { version },
  };
}

/** 解析 wg://, wireguard://, amneziawg:// */
function parseWireGuardUri(uri: string, isAmnezia: boolean): UnifiedNode | null {
  const url = safeParseUrl(uri);
  if (!url) return null;
  const params = url.searchParams;
  const reservedStr = params.get('reserved');
  const reserved = reservedStr
    ? reservedStr.split(',').map((n) => Number.parseInt(n.trim(), 10)).filter((n) => Number.isFinite(n))
    : undefined;

  const amnezia = isAmnezia || params.has('jc')
    ? {
        jc: Number(params.get('jc') || 4),
        jmin: Number(params.get('jmin') || 40),
        jmax: Number(params.get('jmax') || 70),
        s1: Number(params.get('s1') || 0),
        s2: Number(params.get('s2') || 0),
        h1: Number(params.get('h1') || 1),
        h2: Number(params.get('h2') || 2),
        h3: Number(params.get('h3') || 3),
        h4: Number(params.get('h4') || 4),
      }
    : undefined;

  return {
    id: generateId(amnezia ? 'awg' : 'wg'),
    name: safeDecodeURIComponent(url.hash.slice(1)) || `${amnezia ? 'AmneziaWG' : 'WireGuard'}-${url.hostname}`,
    protocol: amnezia ? 'amneziawg' : 'wireguard',
    server: cleanIpv6(url.hostname),
    port: parsePort(url.port, 51820),
    udp: true,
    wireguard: {
      privateKey: safeDecodeURIComponent(url.username || params.get('privatekey') || ''),
      peerPublicKey: params.get('publickey') || params.get('public_key') || '',
      presharedKey: params.get('presharedkey') || undefined,
      localAddresses: (params.get('address') || '10.0.0.2/32').split(',').map((s) => s.trim()),
      reserved,
      mtu: params.get('mtu') ? Number(params.get('mtu')) : 1280,
      amnezia,
    },
  };
}

/** 解析 ssh:// */
function parseSsh(uri: string): UnifiedNode | null {
  const url = safeParseUrl(uri);
  if (!url) return null;
  const params = url.searchParams;
  return {
    id: generateId('ssh'),
    name: safeDecodeURIComponent(url.hash.slice(1)) || `SSH-${url.hostname}`,
    protocol: 'ssh',
    server: cleanIpv6(url.hostname),
    port: parsePort(url.port, 22),
    username: safeDecodeURIComponent(url.username || 'root'),
    password: safeDecodeURIComponent(url.password || ''),
    ssh: {
      privateKey: params.get('private_key') || undefined,
      hostKey: params.get('host_key')?.split(',').filter(Boolean),
    },
  };
}

/** 解析 naive+https:// 与 naive+quic:// */
function parseNaive(uri: string): UnifiedNode | null {
  const isQuic = uri.toLowerCase().startsWith('naive+quic://');
  const normalized = uri.replace(/^naive\+(https|quic):\/\//i, 'https://');
  const url = safeParseUrl(normalized);
  if (!url) return null;
  return {
    id: generateId('naive'),
    name: safeDecodeURIComponent(url.hash.slice(1)) || `Naive-${url.hostname}`,
    protocol: 'naive',
    server: cleanIpv6(url.hostname),
    port: parsePort(url.port, 443),
    username: safeDecodeURIComponent(url.username),
    password: safeDecodeURIComponent(url.password),
    tls: { enabled: true, sni: url.searchParams.get('sni') || url.hostname },
    naive: { scheme: isQuic ? 'quic' : 'https' },
  };
}

/** 解析 juicity:// */
function parseJuicity(uri: string): UnifiedNode | null {
  const url = safeParseUrl(uri);
  if (!url) return null;
  const params = url.searchParams;
  return {
    id: generateId('juicity'),
    name: safeDecodeURIComponent(url.hash.slice(1)) || `Juicity-${url.hostname}`,
    protocol: 'juicity',
    server: cleanIpv6(url.hostname),
    port: parsePort(url.port, 443),
    uuid: safeDecodeURIComponent(url.username),
    password: safeDecodeURIComponent(url.password),
    udp: true,
    tls: {
      enabled: true,
      sni: params.get('sni') || undefined,
      insecure: params.get('allow_insecure') === '1',
    },
    juicity: {
      congestionControl: (params.get('congestion_control') as 'bbr' | 'cubic') || 'bbr',
      pinnedCertChainSha256: params.get('pinned_certchain_sha256') || undefined,
    },
  };
}

/** 解析 mieru:// */
function parseMieru(uri: string): UnifiedNode | null {
  const url = safeParseUrl(uri);
  if (!url) return null;
  const params = url.searchParams;
  return {
    id: generateId('mieru'),
    name: safeDecodeURIComponent(url.hash.slice(1)) || `Mieru-${url.hostname}`,
    protocol: 'mieru',
    server: cleanIpv6(url.hostname),
    port: parsePort(url.port, 443),
    username: safeDecodeURIComponent(url.username),
    password: safeDecodeURIComponent(url.password),
    mieru: {
      transport: (params.get('transport')?.toUpperCase() === 'UDP' ? 'UDP' : 'TCP'),
      portRange: params.get('port_range') || undefined,
      multiplexing: (params.get('multiplexing') as UnifiedNode['mieru'] extends infer M ? M extends { multiplexing?: infer X } ? X : never : never) || 'MULTIPLEXING_LOW',
    },
  };
}

/** 解析 socks://, socks5://, http://, https://, tailscale:// */
function parseGenericProxy(uri: string, protocol: 'socks5' | 'http' | 'tailscale'): UnifiedNode | null {
  const url = safeParseUrl(uri);
  if (!url) return null;
  return {
    id: generateId(protocol),
    name: safeDecodeURIComponent(url.hash.slice(1)) || `${protocol.toUpperCase()}-${url.hostname}`,
    protocol,
    server: cleanIpv6(url.hostname),
    port: parsePort(url.port, protocol === 'socks5' ? 1080 : protocol === 'http' ? 8080 : 41641),
    username: url.username ? safeDecodeURIComponent(url.username) : undefined,
    password: url.password ? safeDecodeURIComponent(url.password) : undefined,
    tls: uri.toLowerCase().startsWith('https://') ? { enabled: true, sni: url.hostname } : undefined,
    tailscale: protocol === 'tailscale'
      ? {
          exitNode: url.searchParams.get('exit_node') || url.hostname,
          authKey: url.searchParams.get('auth_key') || undefined,
        }
      : undefined,
  };
}

function safeParseUrl(raw: string): URL | null {
  try {
    return new URL(raw);
  } catch {
    return null;
  }
}

function cleanIpv6(host: string): string {
  return host.replace(/^\[/, '').replace(/\]$/, '');
}

function splitHostPort(hostPort: string): { host: string; port: string } {
  if (hostPort.startsWith('[')) {
    const closeIdx = hostPort.indexOf(']');
    if (closeIdx > 0) {
      return {
        host: hostPort.slice(1, closeIdx),
        port: hostPort.slice(closeIdx + 2),
      };
    }
  }
  const idx = hostPort.lastIndexOf(':');
  if (idx < 0) return { host: hostPort, port: '443' };
  return { host: hostPort.slice(0, idx), port: hostPort.slice(idx + 1) };
}

/** 解析 tsubasa://PASSWORD@host:port?obfs=tls&look=quic&sni=...&ip=10.9.0.2/24&paths=4&transport=udp&via=...&fec=1#name */
function parseTsubasa(uri: string): UnifiedNode | null {
  const url = safeParseUrl(uri);
  if (!url) return null;
  const q = url.searchParams;
  const look = (q.get('look') || '').toLowerCase();
  const obfsParam = (q.get('obfs') || '').toLowerCase();
  const obfs: 'tls' | 'none' | 'quic' =
    look === 'quic' || obfsParam === 'quic'
      ? 'quic'
      : obfsParam === 'none' || obfsParam === '0' || obfsParam === 'false'
        ? 'none'
        : 'tls';
  const rawPaths = Number.parseInt(q.get('paths') || '4', 10);
  const paths = Number.isFinite(rawPaths) && rawPaths > 0 ? Math.min(16, rawPaths) : 4;
  const rawTransport = (q.get('transport') || 'udp').toLowerCase();
  const transport: 'udp' | 'faketcp' | 'faketcp-auto' =
    rawTransport === 'faketcp' || rawTransport === 'faketcp-auto' ? rawTransport : 'udp';
  const fecRaw = (q.get('fec') || '').toLowerCase();
  const fec = fecRaw === '0' || fecRaw === 'false' ? false : true;
  const sni = q.get('sni') || q.get('look-name') || undefined;
  const host = cleanIpv6(url.hostname);
  const port = parsePort(url.port, 15300);

  return {
    id: generateId('tsb'),
    name: safeDecodeURIComponent(url.hash.slice(1)) || `Tsubasa-${host}:${port}`,
    protocol: 'tsubasa',
    server: host,
    port,
    password: url.username ? safeDecodeURIComponent(url.username) : (q.get('password') || undefined),
    tls: sni ? { enabled: obfs === 'quic', sni } : undefined,
    tsubasa: {
      obfs,
      sni,
      ip: q.get('ip') || '10.9.0.2/24',
      paths,
      via: q.get('via') || undefined,
      transport,
      fec,
    },
  };
}

/** 统一单行 URI 解析入口 */
export function parseNodeUri(rawLine: string): UnifiedNode | null {
  const line = rawLine.trim();
  if (!line || line.startsWith('#') || line.startsWith('//')) return null;

  const lower = line.toLowerCase();
  if (lower.startsWith('tsubasa://')) return parseTsubasa(line);
  if (lower.startsWith('ss://')) return parseShadowsocks(line);
  if (lower.startsWith('ssr://')) return parseShadowsocksR(line);
  if (lower.startsWith('vmess://')) return parseVmess(line);
  if (lower.startsWith('vless://')) return parseVless(line);
  if (lower.startsWith('trojan://')) return parseTrojan(line);
  if (lower.startsWith('hy2://') || lower.startsWith('hysteria2://')) return parseHysteria(line, true);
  if (lower.startsWith('hysteria://')) return parseHysteria(line, false);
  if (lower.startsWith('tuic://')) return parseTuic(line);
  if (lower.startsWith('anytls://')) return parseAnyTls(line);
  if (lower.startsWith('shadowtls://')) return parseShadowTls(line);
  if (lower.startsWith('amneziawg://')) return parseWireGuardUri(line, true);
  if (lower.startsWith('wg://') || lower.startsWith('wireguard://')) return parseWireGuardUri(line, false);
  if (lower.startsWith('ssh://')) return parseSsh(line);
  if (lower.startsWith('naive+https://') || lower.startsWith('naive+quic://')) return parseNaive(line);
  if (lower.startsWith('juicity://')) return parseJuicity(line);
  if (lower.startsWith('mieru://')) return parseMieru(line);
  if (lower.startsWith('socks://') || lower.startsWith('socks5://')) return parseGenericProxy(line, 'socks5');
  if (lower.startsWith('http://') || lower.startsWith('https://')) {
    // 订阅链接不作为 HTTP 代理节点解析，避免分享订阅只显示一个 HTTP 节点
    if (isLikelySubscriptionUrl(line)) return null;
    return parseGenericProxy(line, 'http');
  }
  if (lower.startsWith('tailscale://')) return parseGenericProxy(line, 'tailscale');

  return null;
}

/** 将统一节点反向编码为标准 URI（用于 Sub-Store 导出与分享） */
export function encodeNodeToUri(node: UnifiedNode): string {
  const remark = encodeURIComponent(node.name);
  switch (node.protocol) {
    case 'shadowsocks': {
      const cred = encodeBase64(`${node.method || 'aes-256-gcm'}:${node.password || ''}`);
      return `ss://${cred}@${node.server}:${node.port}#${remark}`;
    }
    case 'vless': {
      const q = new URLSearchParams();
      q.set('encryption', node.encryption || 'none');
      if (node.flow) q.set('flow', node.flow);
      if (node.transport?.type) q.set('type', node.transport.type);
      if (node.transport?.path) q.set('path', node.transport.path);
      if (node.transport?.host) q.set('host', node.transport.host);
      if (node.tls?.reality) {
        q.set('security', 'reality');
        q.set('pbk', node.tls.reality.publicKey);
        if (node.tls.reality.shortId) q.set('sid', node.tls.reality.shortId);
        if (node.tls.sni) q.set('sni', node.tls.sni);
        if (node.tls.fingerprint) q.set('fp', node.tls.fingerprint);
      } else if (node.tls?.enabled) {
        q.set('security', 'tls');
        if (node.tls.sni) q.set('sni', node.tls.sni);
      }
      return `vless://${encodeURIComponent(node.uuid || '')}@${node.server}:${node.port}?${q.toString()}#${remark}`;
    }
    case 'trojan': {
      const q = new URLSearchParams();
      if (node.tls?.sni) q.set('sni', node.tls.sni);
      return `trojan://${encodeURIComponent(node.password || '')}@${node.server}:${node.port}?${q.toString()}#${remark}`;
    }
    case 'hysteria2': {
      const q = new URLSearchParams();
      if (node.tls?.sni) q.set('sni', node.tls.sni);
      if (node.hysteria?.obfs) q.set('obfs', node.hysteria.obfs);
      if (node.hysteria?.obfsPassword) q.set('obfs-password', node.hysteria.obfsPassword);
      return `hy2://${encodeURIComponent(node.password || '')}@${node.server}:${node.port}?${q.toString()}#${remark}`;
    }
    case 'tuic': {
      const q = new URLSearchParams();
      if (node.tls?.sni) q.set('sni', node.tls.sni);
      if (node.tuic?.congestionControl) q.set('congestion_control', node.tuic.congestionControl);
      return `tuic://${encodeURIComponent(node.uuid || '')}:${encodeURIComponent(node.password || '')}@${node.server}:${node.port}?${q.toString()}#${remark}`;
    }
    case 'anytls': {
      const q = new URLSearchParams();
      if (node.tls?.sni) q.set('sni', node.tls.sni);
      return `anytls://${encodeURIComponent(node.password || '')}@${node.server}:${node.port}?${q.toString()}#${remark}`;
    }
    case 'tsubasa': {
      const q = new URLSearchParams();
      const t = node.tsubasa;
      if (t?.obfs === 'quic') {
        q.set('look', 'quic');
      } else {
        q.set('obfs', t?.obfs === 'none' ? 'none' : 'tls');
      }
      const sni = t?.sni || node.tls?.sni;
      if (sni) q.set('sni', sni);
      q.set('ip', t?.ip || '10.9.0.2/24');
      if (t?.paths && t.paths > 0) q.set('paths', String(t.paths));
      if (t?.transport && t.transport !== 'udp') q.set('transport', t.transport);
      if (t?.via) q.set('via', t.via);
      if (t?.fec === false) q.set('fec', '0');
      const pw = encodeURIComponent(node.password || '');
      const hostFmt = node.server.includes(':') ? `[${node.server}]` : node.server;
      return `tsubasa://${pw}@${hostFmt}:${node.port}?${q.toString()}#${remark}`;
    }
    default:
      return `${node.protocol}://${node.server}:${node.port}#${remark}`;
  }
}
