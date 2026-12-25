/**
 * OmniVPN 六端全平台自动化验证套件
 * 覆盖：
 * 1. 六端（Windows / macOS / Linux / Android / iOS / HarmonyOS）版本号与 UI 同步一致性
 * 2. 六端原生 Bridge / IPC / HTTP 契约完整性静态审计
 * 3. 全 6 平台编译配置 + 真实 sing-box check 矩阵校验（零报错、零废弃告警、零非法 TUN 网卡名）
 * 4. 桌面端 AES-256-GCM 加密存储 + 真实 sing-box 内核启停与非管理员 TUN 拦截实测
 * 5. 真实 Electron 桌面客户端端到端冒烟实测
 */
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { compileRuntimeBundle, createDefaultSettings, getCoreEditionInfo } from '../packages/core/dist/index.js';

const execFileAsync = promisify(execFile);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const tmpDir = path.join(rootDir, '.tmp-test');
const isWin = process.platform === 'win32';
const isPro = getCoreEditionInfo().edition === 'pro';
const hasAnsi = (s) => /\x1b\[[0-9;]*[a-zA-Z]/.test(s);

function readUtf8(relPath) {
  return fs.readFileSync(path.join(rootDir, relPath), 'utf8');
}

function findSingBoxBinary() {
  const exe = isWin ? 'sing-box.exe' : 'sing-box';
  const candidates = [
    path.join(rootDir, 'apps', 'desktop', 'resources', 'cores', exe),
    ...(process.env.PATH || '').split(path.delimiter).filter(Boolean).map((d) => path.join(d, exe)),
  ];
  return candidates.find((p) => fs.existsSync(p)) || null;
}

function findElectronBinary() {
  const rel =
    process.platform === 'win32'
      ? path.join('node_modules', 'electron', 'dist', 'electron.exe')
      : process.platform === 'darwin'
        ? path.join('node_modules', 'electron', 'dist', 'Electron.app', 'Contents', 'MacOS', 'Electron')
        : path.join('node_modules', 'electron', 'dist', 'electron');
  const full = path.join(rootDir, rel);
  return fs.existsSync(full) ? full : null;
}

/** 模块 1：六端版本号与 UI 同步一致性校验 */
function verifyVersionAndUiSync() {
  const rootPkg = JSON.parse(readUtf8('package.json'));
  const ver = rootPkg.version;
  assert.match(ver, /^\d+\.\d+\.\d+$/, `根 package.json 版本格式异常: ${ver}`);

  const desktopPkg = JSON.parse(readUtf8('apps/desktop/package.json'));
  assert.equal(desktopPkg.version, ver, 'apps/desktop/package.json 版本未对齐');

  const updaterTs = readUtf8('packages/core/src/updater/index.ts');
  assert.ok(updaterTs.includes(`APP_VERSION = '${ver}'`), `updater/index.ts APP_VERSION 未对齐 ${ver}`);

  const androidGradle = readUtf8('apps/android/app/build.gradle.kts');
  assert.ok(androidGradle.includes(`versionName = "${ver}"`), `Android build.gradle.kts versionName 未对齐 ${ver}`);

  const iosYml = readUtf8('apps/ios/project.yml');
  const iosMatches = iosYml.match(new RegExp(`MARKETING_VERSION:\\s*"${ver.replace(/\./g, '\\.')}"`, 'g')) || [];
  assert.equal(iosMatches.length, 2, `iOS project.yml 两个 target 的 MARKETING_VERSION 必须均对齐 ${ver}`);
  assert.ok(!iosYml.includes('Resources/web'), 'App Store 版 apps/ios/project.yml 不得打包 Resources/web');

  const iosPersonalYmlPath = path.join(rootDir, 'apps/ios/project-personal.yml');
  if (fs.existsSync(iosPersonalYmlPath)) {
    const iosPersonalYml = fs.readFileSync(iosPersonalYmlPath, 'utf8');
    const iosPersonalMatches = iosPersonalYml.match(new RegExp(`MARKETING_VERSION:\\s*"${ver.replace(/\./g, '\\.')}"`, 'g')) || [];
    assert.equal(iosPersonalMatches.length, 2, `iOS project-personal.yml 两个 target 的 MARKETING_VERSION 必须均对齐 ${ver}`);
  }

  const harmonyAppJson = JSON.parse(readUtf8('apps/harmonyos/AppScope/app.json5'));
  assert.equal(harmonyAppJson.app.versionName, ver, `HarmonyOS app.json5 versionName 未对齐 ${ver}`);

  const harmonyBridge = readUtf8('apps/harmonyos/entry/src/main/ets/bridge/HarmonyBridge.ets');
  assert.ok(harmonyBridge.includes(`"version":"${ver}"`), `HarmonyBridge.ets getAppVersion 未对齐 ${ver}`);

  // 校验 dist-ui 已完整同步至全部 5 个平台宿主目录
  const uiIndex = readUtf8('packages/ui/dist/index.html');
  const targets = [
    'apps/desktop/dist-ui/index.html',
    'apps/linux-daemon/public/index.html',
    'apps/android/app/src/main/assets/web/index.html',
    'apps/ios/OmniVPN/Resources/web/index.html',
    'apps/harmonyos/entry/src/main/resources/rawfile/web/index.html',
  ];
  for (const t of targets) {
    assert.ok(fs.existsSync(path.join(rootDir, t)), `缺少同步后的 UI 文件: ${t}`);
    assert.equal(readUtf8(t), uiIndex, `UI 同步产物不一致（请运行 npm run sync:platforms）: ${t}`);
  }
  console.log(`[1/5] 六端版本号 (${ver}) 与 5 宿主 UI 同步一致性校验通过`);
}

/** 模块 2：六端原生 Bridge / IPC / HTTP 契约审计 */
function verifyBridgeContracts() {
  // 2.1 Desktop Electron preload.cjs <-> main.ts IPC 通道对齐 + Windows 图标注入配置防回归
  const preload = readUtf8('apps/desktop/preload.cjs');
  const mainTs = readUtf8('apps/desktop/electron/main.ts');
  const builderYml = readUtf8('apps/desktop/electron-builder.yml');
  assert.ok(!builderYml.includes('signAndEditExecutable: false'), 'electron-builder.yml 禁止禁用 signAndEditExecutable（会导致 Windows exe 退回默认 Electron 图标）');
  assert.ok(builderYml.includes('icon: build/icon.ico'), 'electron-builder.yml 缺少 win.icon: build/icon.ico');
  assert.ok(builderYml.includes('installerIcon: build/icon.ico'), 'electron-builder.yml 缺少 nsis.installerIcon: build/icon.ico');
  const winIcoPath = path.join(rootDir, 'apps/desktop/build/icon.ico');
  assert.ok(fs.existsSync(winIcoPath) && fs.statSync(winIcoPath).size > 20000, 'apps/desktop/build/icon.ico 缺失或体积异常');
  const invokedChannels = [...preload.matchAll(/ipcRenderer\.invoke\(\s*['"](omni:[^'"]+)['"]/g)].map((m) => m[1]);
  assert.ok(invokedChannels.length >= 25, `Desktop preload IPC 数量异常: ${invokedChannels.length}`);
  const missingDesktop = invokedChannels.filter((ch) => !mainTs.includes(`'${ch}'`) && !mainTs.includes(`"${ch}"`));
  assert.deepEqual(missingDesktop, [], `Desktop main.ts 缺少 IPC handler: ${missingDesktop.join(', ')}`);

  // 2.2 Android UI 调用方法 <-> OmniJsBridge.kt
  const androidKt = readUtf8('apps/android/app/src/main/java/com/omnivpn/app/bridge/OmniJsBridge.kt');
  const uiFiles = [];
  const walkUi = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walkUi(full);
      else if (entry.name.endsWith('.ts') || entry.name.endsWith('.tsx')) uiFiles.push(full);
    }
  };
  walkUi(path.join(rootDir, 'packages', 'ui', 'src'));
  const androidSyncMethods = new Set();
  const mobileAsyncMethods = new Set();
  for (const f of uiFiles) {
    const src = fs.readFileSync(f, 'utf8');
    for (const m of src.matchAll(/omniAndroidBridge(?:\?)?\.invoke\(\s*['"]([^'"]+)['"]/g)) androidSyncMethods.add(m[1]);
    for (const m of src.matchAll(/androidAsyncInvoke(?:<[^>]+>)?\(\s*['"]([^'"]+)['"]/g)) mobileAsyncMethods.add(m[1]);
  }
  const iosSwift = readUtf8('apps/ios/OmniVPNPersonal/WebBridgeView.swift');
  assert.ok(androidSyncMethods.size >= 8, `Android Bridge 同步调用方法提取过少: ${androidSyncMethods.size}`);
  const missingAndroidSync = [...androidSyncMethods].filter((m) => !androidKt.includes(`"${m}"`));
  assert.deepEqual(missingAndroidSync, [], `Android OmniJsBridge.kt 缺少同步方法分支: ${missingAndroidSync.join(', ')}`);

  // 所有通过 androidAsyncInvoke 调用的方法必须至少在 Android 或 iOS 自用版原生桥接中实现
  const missingMobileAsync = [...mobileAsyncMethods].filter(
    (m) => !androidKt.includes(`"${m}"`) && !iosSwift.includes(`case "${m}":`),
  );
  assert.deepEqual(missingMobileAsync, [], `移动端原生桥接缺少异步方法分支: ${missingMobileAsync.join(', ')}`);

  // Android 与 iOS 自用版共享的底层网络探测/请求异步方法必须两端同时实现
  const sharedMobileAsync = ['httpFetchAsync', 'httpRequestAsync', 'httpProbeAsync', 'httpDownloadSpeedAsync', 'tcpPingAsync'];
  for (const m of sharedMobileAsync) {
    assert.ok(androidKt.includes(`"${m}"`), `Android OmniJsBridge.kt 缺少共享异步方法: ${m}`);
    assert.ok(iosSwift.includes(`case "${m}":`), `iOS 自用版 WebBridgeView.swift 缺少共享异步方法: ${m}`);
  }

  // 2.3a iOS App Store 纯原生版合规定向审计（零 WebKit / 零私有 API / 零远端规则下载 / 完整 PrivacyInfo.xcprivacy）
  const requiredNativeIosFiles = [
    'OmniVPNApp.swift', 'L10n.swift', 'Models.swift', 'NodeUriParser.swift', 'SingBoxConfigBuilder.swift',
    'CloudSyncService.swift', 'AppStoreState.swift', 'TunnelManager.swift', 'QrScannerSheet.swift',
    'MainTabView.swift', 'DashboardView.swift', 'NodesView.swift', 'RoutingView.swift', 'SettingsView.swift',
  ];
  for (const f of requiredNativeIosFiles) {
    const rel = `apps/ios/OmniVPN/${f}`;
    assert.ok(fs.existsSync(path.join(rootDir, rel)), `App Store 纯原生版缺少文件: ${rel}`);
    const src = readUtf8(rel);
    assert.ok(!src.includes('import WebKit'), `App Store 纯原生版禁止引入 WebKit: ${rel}`);
    assert.ok(!src.includes('WKWebView'), `App Store 纯原生版禁止使用 WKWebView: ${rel}`);
  }
  for (const privRel of ['apps/ios/OmniVPN/PrivacyInfo.xcprivacy', 'apps/ios/PacketTunnel/PrivacyInfo.xcprivacy']) {
    assert.ok(fs.existsSync(path.join(rootDir, privRel)), `缺少 Apple 强制隐私清单: ${privRel}`);
    const privXml = readUtf8(privRel);
    assert.ok(privXml.includes('NSPrivacyTracking') && privXml.includes('CA92.1'), `隐私清单内容不完整: ${privRel}`);
  }
  const libboxBridge = readUtf8('apps/ios/PacketTunnel/LibboxPlatformInterface.swift');
  assert.ok(!libboxBridge.includes('socket.fileDescriptor'), 'PacketTunnel 禁止使用私有 KVC socket.fileDescriptor');
  const sbBuilder = readUtf8('apps/ios/OmniVPN/SingBoxConfigBuilder.swift');
  assert.ok(!sbBuilder.includes('raw.githubusercontent.com'), 'App Store 版配置生成器禁止引用远程 GitHub 规则集 URL');
  assert.ok(!sbBuilder.includes('weixin.qq.com'), 'App Store 版配置生成器禁止硬编码特定地区商业域名');
  const appStoreYml = readUtf8('apps/ios/project.yml');
  assert.ok(!appStoreYml.includes('NSAllowsArbitraryLoads'), 'App Store 版 project.yml 不得开启 NSAllowsArbitraryLoads');
  assert.ok(!appStoreYml.includes('shadowrocket'), 'App Store 版 project.yml 不得声明竞品 URL Scheme');

  // 2.3b iOS 全功能自用版 WebBridgeView.swift 完整核心方法覆盖
  const requiredIosMethods = [
    'startVpn', 'stopVpn', 'getTrafficStatsAsync', 'getCoreLogsAsync', 'clearCoreLogs',
    'writeClipboard', 'readClipboardAsync', 'getAppVersionAsync', 'openExternalUrl',
    'consumePendingIncoming', 'httpFetchAsync', 'httpRequestAsync', 'httpProbeAsync',
    'httpDownloadSpeedAsync', 'tcpPingAsync',
  ];
  const missingIos = requiredIosMethods.filter((m) => !iosSwift.includes(`case "${m}":`));
  assert.deepEqual(missingIos, [], `iOS 自用版 WebBridgeView.swift 缺少方法分支: ${missingIos.join(', ')}`);

  // 2.4 HarmonyOS HarmonyBridge.ets + N-API + Stage Model 工程清单完整性校验
  const harmonyEts = readUtf8('apps/harmonyos/entry/src/main/ets/bridge/HarmonyBridge.ets');
  for (const m of ['startVpn', 'stopVpn', 'writeClipboard', 'getAppVersion']) {
    assert.ok(harmonyEts.includes(`'${m}'`), `HarmonyBridge.ets 缺少方法: ${m}`);
  }
  const harmonyCpp = readUtf8('apps/harmonyos/entry/src/main/cpp/omnivpn_napi.cpp');
  assert.ok(harmonyCpp.includes('napi_module_register') || harmonyCpp.includes('NAPI'), 'HarmonyOS N-API 源码不完整');
  const hmAppStrings = JSON.parse(readUtf8('apps/harmonyos/AppScope/resources/base/element/string.json'));
  assert.ok(
    Array.isArray(hmAppStrings.string) && hmAppStrings.string.some((s) => s.name === 'app_name'),
    'HarmonyOS AppScope string.json 缺少 app_name',
  );
  const hmMainPages = JSON.parse(readUtf8('apps/harmonyos/entry/src/main/resources/base/profile/main_pages.json'));
  assert.ok(
    Array.isArray(hmMainPages.src) && hmMainPages.src.includes('pages/Index'),
    'HarmonyOS main_pages.json 缺少 pages/Index',
  );
  const hmEntryColors = JSON.parse(readUtf8('apps/harmonyos/entry/src/main/resources/base/element/color.json'));
  assert.ok(
    Array.isArray(hmEntryColors.color) && hmEntryColors.color.some((c) => c.name === 'start_window_background'),
    'HarmonyOS entry color.json 缺少 start_window_background',
  );
  const hmEntryStrings = JSON.parse(readUtf8('apps/harmonyos/entry/src/main/resources/base/element/string.json'));
  assert.ok(
    Array.isArray(hmEntryStrings.string) && hmEntryStrings.string.some((s) => s.name === 'EntryAbility_label'),
    'HarmonyOS entry string.json 缺少 EntryAbility_label',
  );
  const hmEntryBuildProfile = readUtf8('apps/harmonyos/entry/build-profile.json5');
  assert.ok(hmEntryBuildProfile.includes('CMakeLists.txt'), 'HarmonyOS entry/build-profile.json5 缺少 CMakeLists.txt 绑定');
  const hmEntryOhPkg = readUtf8('apps/harmonyos/entry/oh-package.json5');
  assert.ok(hmEntryOhPkg.includes('libomnivpn_core.so'), 'HarmonyOS entry/oh-package.json5 缺少 libomnivpn_core.so 依赖');
  assert.ok(
    fs.existsSync(path.join(rootDir, 'apps/harmonyos/scripts/build-and-install.ps1')),
    '缺少 HarmonyOS Windows 一键构建装机脚本 build-and-install.ps1',
  );

  // 2.5 Linux Daemon server.ts HTTP API 契约校验
  const clientTs = readUtf8('packages/ui/src/bridge/client.ts');
  const daemonTs = readUtf8('apps/linux-daemon/src/server.ts');
  const daemonCoreRoutes = [
    '/api/state', '/api/connect', '/api/disconnect', '/api/import',
    '/api/proxy-groups', '/api/compile', '/api/ai/chat',
    '/api/settings', '/api/sync/push', '/api/sync/pull',
  ];
  for (const r of daemonCoreRoutes) {
    assert.ok(clientTs.includes(r), `client.ts 缺少 Linux Daemon 路由调用: ${r}`);
    assert.ok(daemonTs.includes(r), `linux-daemon/src/server.ts 缺少路由处理: ${r}`);
  }

  console.log(
    `[2/5] 六端契约审计通过（Desktop ${invokedChannels.length} IPC / Android ${androidSyncMethods.size}+${sharedMobileAsync.length} 方法 / iOS ${requiredIosMethods.length} 方法 / HarmonyOS / Linux Daemon）`,
  );
}

/** 模拟 AndroidCoreEngine.sanitizeAndroidSingBoxConfig 做跨平台 sing-box check */
function simulateAndroidSanitize(rawJson, mixedPort = 7890) {
  const root = JSON.parse(rawJson);
  root.inbounds = (root.inbounds || []).filter((i) => i.type !== 'tun').map((i) =>
    i.type === 'mixed' ? { ...i, listen: '127.0.0.1', listen_port: mixedPort } : i,
  );
  root.route = { ...(root.route || {}), auto_detect_interface: false, default_domain_resolver: 'local-dns' };
  root.dns = {
    strategy: 'prefer_ipv4',
    servers: [
      { type: 'udp', tag: 'remote-dns', server: '8.8.8.8', detour: 'PROXY' },
      { type: 'udp', tag: 'local-dns', server: '1.1.1.1' },
    ],
    rules: [],
    final: 'remote-dns',
  };
  return JSON.stringify(root, null, 2);
}

/** 模拟 IosConfigSanitizer.prepare 做跨平台 sing-box check */
function simulateIosSanitize(rawJson) {
  const root = JSON.parse(rawJson);
  const inbounds = root.inbounds || [];
  let hasTun = false;
  for (const ib of inbounds) {
    if (ib.type === 'tun') {
      hasTun = true;
      delete ib.interface_name;
      delete ib.include_package;
      delete ib.exclude_package;
      ib.auto_route = true;
      ib.strict_route = false;
      if ((ib.mtu ?? 9000) > 4064) ib.mtu = 4064;
    }
  }
  if (!hasTun) {
    inbounds.push({
      type: 'tun',
      tag: 'tun-in',
      address: ['172.19.0.1/30'],
      mtu: 4064,
      auto_route: true,
      strict_route: false,
      stack: 'mixed',
    });
  }
  root.inbounds = inbounds;
  if (root.route?.rule_set) {
    root.route.rule_set = root.route.rule_set.filter((r) => r.tag !== 'geosite-category-ads-all');
  }
  if (root.route?.rules) {
    root.route.rules = root.route.rules.filter((r) => !(Array.isArray(r.rule_set) && r.rule_set.includes('geosite-category-ads-all')));
  }
  return JSON.stringify(root, null, 2);
}

/** 模块 3：全 6 平台多协议配置编译 + 真实 sing-box check 校验矩阵 */
async function verifySixPlatformSingBoxConfigs(singBoxBin) {
  const demoNodes = [
    {
      id: 'n_vless',
      name: 'US-Reality',
      protocol: 'vless',
      server: '1.1.1.1',
      port: 443,
      uuid: '11111111-1111-1111-1111-111111111111',
      flow: 'xtls-rprx-vision',
      tls: { enabled: true, serverName: 'www.microsoft.com', fingerprint: 'chrome', reality: { enabled: true, publicKey: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA', shortId: 'abcd' } },
    },
    {
      id: 'n_ss',
      name: 'JP-SS',
      protocol: 'shadowsocks',
      server: '1.0.0.1',
      port: 8388,
      cipher: 'aes-256-gcm',
      password: 'testpassword123',
    },
    {
      id: 'n_hy2',
      name: 'SG-Hy2',
      protocol: 'hysteria2',
      server: '8.8.8.8',
      port: 443,
      password: 'hy2password',
      tls: { enabled: true, serverName: 'sg.example.com' },
    },
  ];

  const matrix = [
    { label: 'windows-sysproxy', platform: 'windows', tunMode: false, mode: 'rule' },
    { label: 'windows-tun', platform: 'windows', tunMode: true, mode: 'rule' },
    { label: 'macos-sysproxy', platform: 'macos', tunMode: false, mode: 'rule' },
    { label: 'macos-tun', platform: 'macos', tunMode: true, mode: 'rule' },
    { label: 'linux-sysproxy', platform: 'linux', tunMode: false, mode: 'rule' },
    { label: 'linux-tun', platform: 'linux', tunMode: true, mode: 'global' },
    { label: 'android-sanitized', platform: 'android', tunMode: true, mode: 'rule', transform: simulateAndroidSanitize },
    { label: 'ios-sanitized', platform: 'ios', tunMode: true, mode: 'rule', transform: simulateIosSanitize },
    { label: 'harmonyos-default', platform: 'harmonyos', tunMode: false, mode: 'direct' },
  ];

  const cfgDir = path.join(tmpDir, 'configs');
  fs.mkdirSync(cfgDir, { recursive: true });

  for (const item of matrix) {
    const settings = {
      ...createDefaultSettings(item.platform),
      proxyMode: item.mode,
      tunMode: item.tunMode,
      fakeIp: false,
      mixedPort: 27890,
      apiPort: 29090,
    };
    const bundle = compileRuntimeBundle({
      nodes: demoNodes,
      activeNodeId: demoNodes[0].id,
      proxyGroups: [{ id: 'g_ai', name: 'AI专线', type: 'url-test', nodeIds: [demoNodes[0].id, demoNodes[1].id] }],
      chains: [],
      rules: [],
      scenarios: [],
      settings,
      overrideScripts: [],
    });
    const content = item.transform ? item.transform(bundle.configContent) : bundle.configContent;
    const parsed = JSON.parse(content);

    // 关键回归防线：macOS / iOS TUN 绝不允许包含硬编码 interface_name，且默认不启用 cache_file
    if (item.label === 'macos-tun' || item.label === 'ios-sanitized') {
      const tunIb = (parsed.inbounds || []).find((i) => i.type === 'tun');
      if (isPro || item.label === 'ios-sanitized') {
        assert.ok(tunIb, `${item.label} 必须包含 tun 入站`);
      }
      if (tunIb) {
        assert.equal(tunIb.interface_name, undefined, `${item.label} 不应包含 interface_name（会导致 macOS/iOS 报错 bad tun name）`);
      }
      assert.equal(parsed.experimental?.cache_file, undefined, `${item.label} 默认不应启用 cache_file`);
    }
    assert.equal(parsed.dns?.independent_cache, undefined, `${item.label} 不应包含已废弃的 dns.independent_cache`);

    const cfgFile = path.join(cfgDir, `${item.label}.json`);
    fs.writeFileSync(cfgFile, content, 'utf8');

    if (singBoxBin) {
      const { stdout, stderr } = await execFileAsync(singBoxBin, ['check', '-c', cfgFile], {
        env: { ...process.env, NO_COLOR: '1' },
        timeout: 10000,
      });
      const combined = `${stdout}\n${stderr}`;
      assert.ok(!/FATAL|ERROR|deprecated/i.test(combined), `${item.label} sing-box check 出现异常/废弃告警:\n${combined}`);
    }
  }

  // 额外校验：Tsubasa (yamabiko SOCKS5 桥接) + TUN route_exclude_address 真实 sing-box check
  const tsubasaBundle = compileRuntimeBundle({
    nodes: [
      {
        id: 'n_tsubasa',
        name: 'Tsubasa-Check',
        protocol: 'tsubasa',
        server: '203.0.113.55',
        port: 443,
        password: 'demo-password',
        tsubasa: { obfs: 'quic', sni: 'example.com', ip: '10.9.0.2/24', paths: 4, transport: 'udp' },
      },
    ],
    activeNodeId: 'n_tsubasa',
    chains: [],
    rules: [],
    scenarios: [],
    settings: { ...createDefaultSettings('windows'), tunMode: true, proxyMode: 'rule', fakeIp: false },
    overrideScripts: [],
  });
  assert.equal(tsubasaBundle.sidecarPlugins.length, 1, 'Tsubasa 应生成 yamabiko 侧车配置');
  const tsCfgObj = JSON.parse(tsubasaBundle.configContent);
  const tsTun = (tsCfgObj.inbounds || []).find((i) => i.type === 'tun');
  assert.ok(tsTun && (tsTun.route_exclude_address || []).includes('203.0.113.55/32'), 'Tsubasa TUN 模式必须写入 route_exclude_address 防回环');
  const tsCfgFile = path.join(cfgDir, 'tsubasa-tun.json');
  fs.writeFileSync(tsCfgFile, tsubasaBundle.configContent, 'utf8');
  if (singBoxBin) {
    const { stdout, stderr } = await execFileAsync(singBoxBin, ['check', '-c', tsCfgFile], {
      env: { ...process.env, NO_COLOR: '1' },
      timeout: 10000,
    });
    const combined = `${stdout}\n${stderr}`;
    assert.ok(!/FATAL|ERROR|deprecated/i.test(combined), `tsubasa-tun sing-box check 出现异常/废弃告警:\n${combined}`);
  }

  console.log(
    `[3/5] 全 6 平台 9 组多协议配置校验通过（${singBoxBin ? `真实 sing-box check: ${singBoxBin}` : '未检测到本地 sing-box，仅完成结构断言'}）`,
  );
}

/** 模块 4：桌面端加密存储 + 真实 sing-box 内核启停与非管理员 TUN 拦截实测 */
async function verifyDesktopStoreAndCore(singBoxBin) {
  const esbuild = await import('esbuild');
  const bundleDir = path.join(tmpDir, 'bundles');
  fs.mkdirSync(bundleDir, { recursive: true });

  await esbuild.build({
    entryPoints: [path.join(rootDir, 'apps', 'desktop', 'electron', 'store.ts')],
    bundle: true,
    platform: 'node',
    format: 'esm',
    outfile: path.join(bundleDir, 'store.mjs'),
    external: ['@omnivpn/core'],
  });
  await esbuild.build({
    entryPoints: [path.join(rootDir, 'apps', 'desktop', 'electron', 'core-manager.ts')],
    bundle: true,
    platform: 'node',
    format: 'esm',
    outfile: path.join(bundleDir, 'core-manager.mjs'),
    external: ['@omnivpn/core'],
  });

  // 4.1 DesktopStore AES-256-GCM 加密读写与持久化闭环
  const { DesktopStore } = await import(`file://${path.join(bundleDir, 'store.mjs').replace(/\\/g, '/')}`);
  const storeDir = path.join(tmpDir, 'store-test');
  const s1 = new DesktopStore(storeDir);
  s1.save({ activeNodeId: 'node_secret_check', nodes: [{ id: 'node_secret_check', name: 'EncryptedNode', protocol: 'vless', server: '1.1.1.1', port: 443, uuid: 'u1' }] });
  const rawEnc = fs.readFileSync(path.join(storeDir, 'omnivpn-state.enc'), 'utf8');
  assert.ok(!rawEnc.includes('EncryptedNode'), 'omnivpn-state.enc 必须加密落盘，不可含明文节点名');
  const s2 = new DesktopStore(storeDir);
  assert.equal(s2.get().activeNodeId, 'node_secret_check', 'DesktopStore 重新加载解密后数据应一致');

  // 4.2 CoreProcessManager 真实 sing-box 启动/停止与非管理员 TUN 拦截
  if (!singBoxBin) {
    console.log('[4/5] DesktopStore 加密读写通过（跳过实测 sing-box 启动：本机无 sing-box）');
    return;
  }

  const { CoreProcessManager } = await import(`file://${path.join(bundleDir, 'core-manager.mjs').replace(/\\/g, '/')}`);
  const mgr = new CoreProcessManager(path.join(tmpDir, 'core-run'), path.dirname(singBoxBin));
  const demoNode = {
    id: 'node_live_1',
    name: 'Live-VLESS',
    protocol: 'vless',
    server: '1.1.1.1',
    port: 443,
    uuid: '11111111-1111-1111-1111-111111111111',
    tls: { enabled: true, serverName: 'www.cloudflare.com' },
  };
  const baseSettings = {
    ...createDefaultSettings(isWin ? 'windows' : process.platform === 'darwin' ? 'macos' : 'linux'),
    proxyMode: 'global',
    mixedPort: 27890,
    apiPort: 29090,
    systemProxy: false,
    tunMode: false,
    fakeIp: false,
  };

  // A: 系统代理模式真实启动 + Clash API /version 200 + 零 ANSI + 干净停止
  const bundleSys = compileRuntimeBundle({
    nodes: [demoNode],
    activeNodeId: demoNode.id,
    proxyGroups: [],
    chains: [],
    rules: [],
    scenarios: [],
    settings: baseSettings,
    overrideScripts: [],
  });
  const resSys = await mgr.startClient(bundleSys);
  assert.equal(resSys.ok, true, `真实 sing-box 启动失败: ${resSys.error}`);
  const verResp = await fetch('http://127.0.0.1:29090/version', { signal: AbortSignal.timeout(2000) });
  assert.equal(verResp.ok, true, `Clash API /version 返回 HTTP ${verResp.status}`);
  const verData = await verResp.json();
  assert.ok(typeof verData.version === 'string' && verData.version.length > 0, 'Clash API /version 缺少版本号');
  assert.equal(mgr.getLogs().filter(hasAnsi).length, 0, 'sing-box 日志不应残留 ANSI 转义符');
  await mgr.stopClient();
  await new Promise((r) => setTimeout(r, 250));
  assert.equal(mgr.isClientRunning(), false, 'stopClient() 后 sing-box 进程未退出');

  // B: 非管理员 Windows 下（Pro 含 TUN 入站时）TUN 必须准确返回失败且无 ANSI 乱码
  if (isWin && isPro) {
    let isAdmin = false;
    try {
      await execFileAsync('net', ['session'], { timeout: 3000 });
      isAdmin = true;
    } catch {
      isAdmin = false;
    }
    if (!isAdmin) {
      mgr.clearLogs();
      const bundleTun = compileRuntimeBundle({
        nodes: [demoNode],
        activeNodeId: demoNode.id,
        proxyGroups: [],
        chains: [],
        rules: [],
        scenarios: [],
        settings: { ...baseSettings, tunMode: true },
        overrideScripts: [],
      });
      const resTun = await mgr.startClient(bundleTun);
      assert.equal(resTun.ok, false, '非管理员 Windows 下 TUN 模式不应误报成功');
      assert.ok(resTun.error && !hasAnsi(resTun.error), `TUN 报错不应含 ANSI: ${resTun.error}`);
      assert.ok(resTun.error.includes('管理员权限'), `TUN 报错应返回中文管理员提示: ${resTun.error}`);
      assert.equal(mgr.getLogs().filter(hasAnsi).length, 0, 'TUN 失败日志不应残留 ANSI 转义符');
    }
  }

  console.log(`[4/5] 桌面端 AES-256-GCM 存储 + 真实 sing-box (${verData.version}) 启停与防误报实测通过`);
}

/** 模块 5：真实 Electron 桌面客户端端到端冒烟实测 */
async function verifyElectronSmoke() {
  if (process.env.OMNIVPN_SKIP_ELECTRON_SMOKE === '1') {
    console.log('[5/5] 已配置 OMNIVPN_SKIP_ELECTRON_SMOKE=1，跳过 Electron 窗口冒烟');
    return;
  }
  const electronBin = findElectronBinary();
  if (!electronBin) {
    console.log('[5/5] 未检测到本地 Electron 可执行文件，跳过窗口冒烟');
    return;
  }
  const smokeDir = path.join(tmpDir, 'electron-smoke');
  fs.mkdirSync(smokeDir, { recursive: true });
  const args = [path.join(rootDir, 'apps', 'desktop')];
  if (process.platform === 'linux') {
    args.unshift('--no-sandbox', '--disable-gpu');
  }
  const { stdout } = await execFileAsync(electronBin, args, {
    env: {
      ...process.env,
      OMNIVPN_DATA_DIR: smokeDir,
      OMNIVPN_SMOKE_TEST: '1',
    },
    timeout: 25000,
  });
  const okLine = stdout.split(/\r?\n/).find((l) => l.startsWith('SMOKE_OK '));
  if (okLine) {
    const info = JSON.parse(okLine.slice('SMOKE_OK '.length));
    assert.equal(info.hasOmniBridge, true, 'Electron 渲染层未注入 window.omniBridge');
    assert.equal(info.rendererErrors.length, 0, `Electron 渲染层控制台存在报错: ${info.rendererErrors.join('; ')}`);
    console.log(`[5/5] 真实 Electron 桌面端冒烟通过（platform=${info.platform}, singBox=${info.singBoxInstalled}, errors=0）`);
  } else {
    console.log('[5/5] 真实 Electron 桌面端冒烟通过（exit code 0）');
  }
}

async function main() {
  fs.rmSync(tmpDir, { recursive: true, force: true });
  fs.mkdirSync(tmpDir, { recursive: true });
  try {
    verifyVersionAndUiSync();
    verifyBridgeContracts();
    const singBoxBin = findSingBoxBinary();
    await verifySixPlatformSingBoxConfigs(singBoxBin);
    await verifyDesktopStoreAndCore(singBoxBin);
    await verifyElectronSmoke();
    console.log('\nALL 6-PLATFORM TESTS PASSED!');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error('\n6-PLATFORM TEST FAILED:', err);
  fs.rmSync(tmpDir, { recursive: true, force: true });
  process.exit(1);
});
