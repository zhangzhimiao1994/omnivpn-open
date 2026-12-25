/**
 * @omnivpn/core 全功能单元测试（OmniVPN Open 纯开源非商业版）
 * 覆盖：通用多协议解析（含 Tsubasa 桌面桥接）、多格式导入、Sub-Store 本地清洗、
 * 多内核编排与 yamabiko TOML 侧车生成、链式代理防环、端到端加密同步、安全信封与 OTA 判定
 */
import { describe, expect, it } from 'vitest';
import {
  BUILTIN_SCENARIOS,
  DEFAULT_SUBSTORE_PIPELINE,
  SlidingWindowRateLimiter,
  autoImportContent,
  compileRuntimeBundle,
  compareSemver,
  createDefaultSettings,
  decodeSyncPairingUri,
  decryptSyncPayload,
  encodeBase64,
  encodeNodeToUri,
  encodeSyncPairingUri,
  encryptSyncPayload,
  exportNodesToFormat,
  extractSubscriptionUrl,
  getCoreEditionInfo,
  getSyncConfigStatus,
  mergeSyncPayloads,
  parseGitHubReleaseToUpdateInfo,
  parseNodeUri,
  parseSubscriptionUserInfo,
  pullEncryptedVault,
  rankNodes,
  runSubStorePipeline,
  sealPayload,
  signSubscriptionToken,
  unsealPayload,
  validateChainProxy,
  verifySubscriptionToken,
} from '../src/index.js';
import type { SyncPayload, UnifiedNode } from '../src/index.js';

describe('全协议 URI 解析器（含 Tsubasa）', () => {
  it('能准确解析主流代理/VPN 协议 URI', () => {
    const ssCred = encodeBase64('2022-blake3-aes-128-gcm:secretKey123');
    const ssrRaw = encodeBase64(
      `198.51.100.4:8388:auth_aes128_md5:aes-256-cfb:tls1.2_ticket_auth:${encodeBase64('ssrpass')}/?remarks=${encodeBase64('ExampleSSR')}`,
    );
    const vmessJson = encodeBase64(
      JSON.stringify({ v: '2', ps: 'ExampleVMess', add: 'vmess.example.com', port: '443', id: '11111111-1111-1111-1111-111111111111', aid: '0', net: 'ws', path: '/ws', tls: 'tls' }),
    );

    const uris = [
      `ss://${ssCred}@ss.example.com:8388#ExampleSS`,
      `ssr://${ssrRaw}`,
      `vmess://${vmessJson}`,
      'vless://22222222-2222-2222-2222-222222222222@vless.example.com:443?encryption=none&flow=xtls-rprx-vision&security=reality&sni=example.com&fp=chrome&pbk=PUBKEY123&sid=abcd#ExampleReality',
      'trojan://pass123@trojan.example.com:443?sni=trojan.example.com#ExampleTrojan',
      'hy2://hy2pass@hy2.example.com:443?sni=hy2.example.com&obfs=salamander&obfs-password=obfspw&mport=20000-30000#ExampleHy2',
      'tuic://33333333-3333-3333-3333-333333333333:tuicpass@tuic.example.com:443?sni=tuic.example.com&congestion_control=bbr#ExampleTUIC',
      'anytls://anypass@anytls.example.com:443?sni=anytls.example.com#ExampleAnyTLS',
      'shadowtls://stpass@st.example.com:443?version=3&sni=example.com#ExampleShadowTLS',
      'wireguard://PRIVKEY@wg.example.com:51820?publickey=PUBKEY&address=10.0.0.2/32&mtu=1280#ExampleWG',
      'amneziawg://PRIVKEY@awg.example.com:51820?publickey=PUBKEY&jc=5&jmin=40&jmax=80&h1=11&h2=22#ExampleAWG',
      'ssh://root:sshpass@ssh.example.com:22#ExampleSSH',
      'naive+https://user:pass@naive.example.com:443#ExampleNaive',
      'juicity://44444444-4444-4444-4444-444444444444:jpass@j.example.com:443?sni=j.example.com#ExampleJuicity',
      'mieru://muser:mpass@m.example.com:8443?transport=TCP#ExampleMieru',
      'socks5://suser:spass@127.0.0.1:1080#LocalSOCKS5',
      'https://huser:hpass@proxy.example.com:8443#HTTPSProxy',
      'tailscale://100.64.0.1:41641?exit_node=node-a#TailscaleNode',
      'tsubasa://demo-pw@203.0.113.10:443?obfs=tls&look=quic&sni=example.com&ip=10.9.0.2/24&paths=4&transport=udp#ExampleTsubasa',
    ];

    const parsed = uris.map((u) => parseNodeUri(u));
    expect(parsed.every((n) => n !== null)).toBe(true);

    expect(parsed.map((n) => n!.protocol)).toEqual([
      'shadowsocks',
      'shadowsocksr',
      'vmess',
      'vless',
      'trojan',
      'hysteria2',
      'tuic',
      'anytls',
      'shadowtls',
      'wireguard',
      'amneziawg',
      'ssh',
      'naive',
      'juicity',
      'mieru',
      'socks5',
      'http',
      'tailscale',
      'tsubasa',
    ]);

    const tsubasa = parsed[parsed.length - 1]!;
    expect(tsubasa.password).toBe('demo-pw');
    expect(tsubasa.tsubasa?.obfs).toBe('quic');
    expect(tsubasa.tsubasa?.sni).toBe('example.com');
    expect(tsubasa.tsubasa?.ip).toBe('10.9.0.2/24');
    expect(tsubasa.tsubasa?.paths).toBe(4);
    expect(tsubasa.tsubasa?.transport).toBe('udp');

    // encodeNodeToUri 往返一致
    const encoded = encodeNodeToUri(tsubasa);
    expect(encoded.startsWith('tsubasa://')).toBe(true);
    const reparsed = parseNodeUri(encoded);
    expect(reparsed?.protocol).toBe('tsubasa');
    expect(reparsed?.server).toBe('203.0.113.10');
    expect(reparsed?.port).toBe(443);
    expect(reparsed?.password).toBe('demo-pw');
    expect(reparsed?.tsubasa?.paths).toBe(4);
  });
});

describe('多格式自动嗅探导入', () => {
  it('自动识别 Clash YAML、AmneziaWG .conf、OpenVPN .ovpn、Surge INI', () => {
    const clashYaml = `
proxies:
  - name: "Node-A"
    type: vless
    server: node-a.example.com
    port: 443
    uuid: 11111111-1111-1111-1111-111111111111
    tls: true
rules:
  - DOMAIN-SUFFIX,example.com,PROXY
  - MATCH,PROXY
`;
    const r1 = autoImportContent(clashYaml);
    expect(r1.detectedFormat).toBe('clash-yaml');
    expect(r1.nodes).toHaveLength(1);
    expect(r1.rules).toHaveLength(2);

    const awgConf = `
[Interface]
PrivateKey = AAAA
Address = 10.66.66.2/32
Jc = 4
Jmin = 40
Jmax = 70
H1 = 101
[Peer]
PublicKey = BBBB
Endpoint = 198.51.100.1:51820
`;
    const r2 = autoImportContent(awgConf);
    expect(r2.detectedFormat).toBe('amneziawg-conf');
    expect(r2.nodes[0].protocol).toBe('amneziawg');

    const ovpn = `
client
dev tun
proto udp
remote vpn.example.com 1194
cipher AES-256-GCM
<ca>
MOCK-CA
</ca>
`;
    const r3 = autoImportContent(ovpn);
    expect(r3.detectedFormat).toBe('openvpn-ovpn');
    expect(r3.nodes[0].protocol).toBe('openvpn');
    expect(r3.nodes[0].openvpn?.ca).toBe('MOCK-CA');

    const surgeIni = `
[Proxy]
TrojanNode = trojan, trojan.example.com, 443, password=abc, sni=trojan.example.com
[Rule]
DOMAIN-SUFFIX,example.org,PROXY
[URL Rewrite]
^https://ads.example.com - reject
`;
    const r4 = autoImportContent(surgeIni);
    expect(r4.detectedFormat).toBe('surge-ini');
    expect(r4.nodes).toHaveLength(1);
    expect(r4.rewrites).toHaveLength(1);
  });
});

describe('Sub-Store 本地清洗、去重与导出', () => {
  it('能过滤信息节点、去重并导出 Clash YAML', () => {
    const raw: UnifiedNode[] = [
      { id: '1', name: '剩余流量：120GB', protocol: 'shadowsocks', server: 'info.example.com', port: 80 },
      { id: '2', name: 'US Node 0.5x', protocol: 'vless', server: 'us1.example.com', port: 443, uuid: 'u1', tls: { enabled: true, reality: { publicKey: 'k' } } },
      { id: '3', name: 'Duplicate Node', protocol: 'vless', server: 'us1.example.com', port: 443, uuid: 'u1' },
      { id: '4', name: 'JP Node 2倍', protocol: 'hysteria2', server: 'jp1.example.com', port: 443, password: 'p1' },
    ];
    const res = runSubStorePipeline(raw, DEFAULT_SUBSTORE_PIPELINE);
    expect(res.removedCount).toBe(1);
    expect(res.deduplicatedCount).toBe(1);
    expect(res.nodes).toHaveLength(2);
    expect(res.nodes[0].multiplier).toBe(0.5);
    expect(res.nodes[0].tags).toContain('Reality');
    expect(res.nodes[1].multiplier).toBe(2);

    const exported = exportNodesToFormat(res.nodes, 'clash-yaml');
    expect(exported).toContain('proxies:');
    expect(exported).toContain('us1.example.com');
  });
});

describe('中性 sing-box 编译与 Tsubasa yamabiko 本地桥接', () => {
  it('将 tsubasa 节点编排为本地 yamabiko TOML 侧车 + socks 出站 + 防回环直连与 route_exclude_address', () => {
    const settings = { ...createDefaultSettings('windows'), tunMode: true };
    const tsubasaNode: UnifiedNode = {
      id: 'ts1',
      name: 'Tsubasa-Demo',
      protocol: 'tsubasa',
      server: '203.0.113.20',
      port: 443,
      password: 'demo-password',
      tsubasa: {
        obfs: 'quic',
        sni: 'example.com',
        ip: '10.9.0.2/24',
        paths: 4,
        transport: 'udp',
      },
    };
    const bundle = compileRuntimeBundle({
      nodes: [tsubasaNode],
      activeNodeId: 'ts1',
      chains: [],
      rules: [],
      scenarios: BUILTIN_SCENARIOS,
      settings,
    });
    expect(bundle.primaryCore).toBe('sing-box');
    expect(bundle.sidecarPlugins).toHaveLength(1);
    const sc = bundle.sidecarPlugins[0];
    expect(sc.plugin).toBe('yamabiko');
    expect(sc.configExt).toBe('toml');
    expect(sc.localPort).toBe(20810);
    expect(sc.configContent).toContain('domestic = "none"');
    expect(sc.configContent).toContain('socks-listen = "127.0.0.1:20810"');

    const cfg = JSON.parse(bundle.configContent);
    const tsOutbound = cfg.outbounds.find((o: { tag: string }) => o.tag === 'ts1');
    expect(tsOutbound.type).toBe('socks');
    expect(tsOutbound.server).toBe('127.0.0.1');
    expect(tsOutbound.server_port).toBe(20810);

    // 防回环直连规则与 TUN route_exclude_address
    const directRule = cfg.route.rules.find(
      (r: { ip_cidr?: string[]; outbound?: string }) =>
        r.outbound === 'direct' && r.ip_cidr?.includes('203.0.113.20/32'),
    );
    expect(directRule).toBeTruthy();

    const tunInbound = cfg.inbounds.find((i: { type: string }) => i.type === 'tun');
    expect(tunInbound).toBeTruthy();
    expect(tunInbound.route_exclude_address).toContain('203.0.113.20/32');
  });

  it('链式代理防环校验与节点延迟排序正常', () => {
    const n1: UnifiedNode = { id: 'relay', name: 'Relay', protocol: 'shadowsocks', server: 'r.example.com', port: 8388, method: 'aes-256-gcm', password: 'p', metrics: { latencyMs: 550 } };
    const n2: UnifiedNode = { id: 'land', name: 'Land', protocol: 'vless', server: 'l.example.com', port: 443, uuid: 'u', metrics: { latencyMs: 42 } };
    expect(validateChainProxy({ id: 'c1', name: 'Chain', enabled: true, hopNodeIds: ['relay', 'land'] }, [n1, n2]).valid).toBe(true);
    expect(validateChainProxy({ id: 'c2', name: 'Loop', enabled: true, hopNodeIds: ['relay', 'land', 'relay'] }, [n1, n2]).valid).toBe(false);
    expect(rankNodes([n1, n2])[0].id).toBe('land');
  });

  it('QUIC 协议不注入 uTLS、非 TUN 模式不误用 Fake-IP', () => {
    const winSettings = createDefaultSettings('windows');
    expect(winSettings.systemProxy).toBe(true);
    expect(winSettings.fakeIp).toBe(false);
    expect(winSettings.sync.provider).toBe('webdav');
    expect(winSettings.updater.githubRepo).toBe('zhangzhimiao1994/omnivpn-open');

    const hy2: UnifiedNode = { id: 'hy2-1', name: 'HY2', protocol: 'hysteria2', server: 'hy2.example.com', port: 443, password: 'p', tls: { enabled: true, sni: 'hy2.example.com' } };
    const bundle = compileRuntimeBundle({
      nodes: [hy2],
      chains: [],
      rules: [],
      scenarios: BUILTIN_SCENARIOS,
      settings: winSettings,
    });
    const cfg = JSON.parse(bundle.configContent);
    const hy2Ob = cfg.outbounds.find((o: { tag: string }) => o.tag === 'hy2-1');
    expect(hy2Ob.tls.utls).toBeUndefined();
    expect(cfg.dns.servers.some((s: { type: string }) => s.type === 'fakeip')).toBe(false);
  });
});

describe('订阅深链识别、加密同步与安全模块', () => {
  it('准确识别订阅 URL 与配对 URI 往返', () => {
    const subUrl = 'https://sub.example.com/api/v1/client/subscribe?token=abc123';
    expect(parseNodeUri(subUrl)).toBeNull();
    expect(extractSubscriptionUrl(subUrl)?.url).toBe(subUrl);
    const clashLink = `clash://install-config?url=${encodeURIComponent(subUrl)}&name=MySub`;
    expect(extractSubscriptionUrl(clashLink)).toEqual({ url: subUrl, name: 'MySub' });
    const userInfo = parseSubscriptionUserInfo('upload=1024; download=2048; total=10737418240; expire=1800000000');
    expect(userInfo.totalBytes).toBe(10737418240);

    const uri = encodeSyncPairingUri({
      enabled: true,
      provider: 'webdav',
      endpoint: 'https://dav.example.com/dav/OmniVPN',
      username: 'user@example.com',
      token: 'app-pass-123',
      vaultId: 'default',
      encryptionPassphrase: 'my-secret-pass',
      autoSyncOnChange: false,
      deviceId: 'dev1',
      devicePlatform: 'windows',
    });
    expect(uri.startsWith('omnivpn-sync://')).toBe(true);
    const decoded = decodeSyncPairingUri(uri);
    expect(decoded?.username).toBe('user@example.com');
  });

  it('AES-256-GCM 端到端加密解密、冲突合并与状态校验', async () => {
    const local: SyncPayload = {
      schemaVersion: 1,
      updatedAt: 1000,
      deviceId: 'win-1',
      devicePlatform: 'windows',
      subscriptions: [],
      nodes: [{ id: 'n1', name: 'Node1', protocol: 'vless', server: 'n1.example.com', port: 443, uuid: 'u1' }],
      proxyGroups: [],
      chains: [],
      rules: [],
      rewrites: [],
      scenarios: BUILTIN_SCENARIOS,
      subStorePipeline: DEFAULT_SUBSTORE_PIPELINE,
    };
    const remote: SyncPayload = {
      ...local,
      updatedAt: 2000,
      deviceId: 'linux-1',
      devicePlatform: 'linux',
      nodes: [{ id: 'n2', name: 'Node2', protocol: 'hysteria2', server: 'n2.example.com', port: 443, password: 'p2' }],
    };

    const envelope = await encryptSyncPayload(remote, 'OmniSecretPass123');
    expect(envelope.ciphertext).not.toContain('n2.example.com');
    const decrypted = await decryptSyncPayload(envelope, 'OmniSecretPass123');
    expect(decrypted.devicePlatform).toBe('linux');
    expect(mergeSyncPayloads(local, decrypted).nodes).toHaveLength(2);

    const defAndroid = createDefaultSettings('android');
    const stUnconf = getSyncConfigStatus(defAndroid.sync, 'android');
    expect(stUnconf.configured).toBe(false);

    await expect(
      pullEncryptedVault(
        { ...defAndroid.sync, provider: 'omnisync', endpoint: 'http://192.168.1.2:8787', encryptionPassphrase: '' },
        async () => ({ ok: false, status: 0, text: '' }),
      ),
    ).rejects.toThrow(/加密口令/);
  });

  it('安全模块：open 版本契约、AAD 防篡改、HMAC 校验与限流', async () => {
    const edition = getCoreEditionInfo();
    expect(edition.edition).toBe('open');
    expect(edition.sealed).toBe(false);

    const env = await sealPayload('secret-data', 'my-strong-secret-key', 'com.omnivpn.app');
    expect(await unsealPayload(env, 'my-strong-secret-key', 'com.omnivpn.app')).toBe('secret-data');
    await expect(unsealPayload(env, 'my-strong-secret-key', 'com.fake.repack')).rejects.toThrow(/AAD/);

    const futureExp = Math.floor(Date.now() / 1000) + 3600;
    const sig = await signSubscriptionToken('srv1', 'usr1', 'sub-secret-key', futureExp);
    expect((await verifySubscriptionToken('srv1', 'usr1', 'sub-secret-key', futureExp, sig)).valid).toBe(true);
    expect((await verifySubscriptionToken('srv1', 'usr2', 'sub-secret-key', futureExp, sig)).valid).toBe(false);

    const limiter = new SlidingWindowRateLimiter(2, 60_000);
    expect(limiter.allow('198.51.100.1', 1000).allowed).toBe(true);
    expect(limiter.allow('198.51.100.1', 2000).allowed).toBe(true);
    expect(limiter.allow('198.51.100.1', 3000).allowed).toBe(false);
  });

  it('GitHub 更新引擎版本比较与 OTA 热更新判定', () => {
    expect(compareSemver('1.0.2', '1.0.1')).toBe(1);
    const fakeSha = 'a'.repeat(64);
    const info = parseGitHubReleaseToUpdateInfo({
      currentVersion: '1.0.25',
      nativeVersion: '1.0.25',
      platform: 'windows',
      releaseJson: {
        tag_name: 'v1.0.26',
        body: `<!-- ota:minNative=1.0.25;sha256=${fakeSha} -->`,
        assets: [
          { name: 'OmniVPN-Setup-1.0.26-win-x64.exe', browser_download_url: 'https://github.com/u/r/win.exe', size: 60_000_000 },
          { name: 'omnivpn-web-ui.zip', browser_download_url: 'https://github.com/u/r/omnivpn-web-ui.zip', size: 256_000 },
        ],
      },
    });
    expect(info.hasUpdate).toBe(true);
    expect(info.updateMode).toBe('ota-ui');
    expect(info.otaSha256).toBe(fakeSha);
  });
});
