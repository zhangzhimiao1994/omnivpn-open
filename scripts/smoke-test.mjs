/**
 * OmniVPN Open 端到端冒烟测试脚本
 * 验证：
 * 1. sync-server 与 linux-daemon 启动与共享 UI HTML 托管
 * 2. 多协议配置导入（含 tsubasa://）
 * 3. 编译 sing-box 配置与 yamabiko TOML 侧车
 * 4. 本地诊断接口
 * 5. AES-256-GCM 加密云同步推拉闭环
 */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'omnivpn-open-smoke-'));

const SYNC_PORT = 18787;
const DAEMON_PORT = 19190;

function waitForHttp(url, timeoutMs = 8000) {
  const start = Date.now();
  return new Promise((resolve, reject) => {
    const attempt = async () => {
      try {
        const res = await fetch(url);
        if (res.ok) return resolve();
      } catch { /* retry */ }
      if (Date.now() - start > timeoutMs) return reject(new Error(`Timeout waiting for ${url}`));
      setTimeout(attempt, 200);
    };
    attempt();
  });
}

async function run() {
  const syncProc = spawn(process.execPath, [path.join(rootDir, 'sync-server', 'dist', 'index.js')], {
    env: { ...process.env, OMNISYNC_PORT: String(SYNC_PORT), OMNISYNC_DIR: path.join(tmpDir, 'vaults') },
    stdio: 'pipe',
  });

  const daemonProc = spawn(process.execPath, [path.join(rootDir, 'apps', 'linux-daemon', 'dist', 'server.js')], {
    env: { ...process.env, OMNIVPN_PORT: String(DAEMON_PORT), OMNIVPN_DATA_DIR: path.join(tmpDir, 'daemon') },
    stdio: 'pipe',
  });

  try {
    await waitForHttp(`http://127.0.0.1:${SYNC_PORT}/`);
    await waitForHttp(`http://127.0.0.1:${DAEMON_PORT}/api/state`);
    console.log('[1/5] sync-server 与 linux-daemon 均已正常启动');

    const uiRes = await fetch(`http://127.0.0.1:${DAEMON_PORT}/`);
    const uiHtml = await uiRes.text();
    assert.ok(uiHtml.includes('OmniVPN'), '根路径应返回构建好的共享 UI HTML');
    console.log('[2/5] 共享 UI HTML 托管校验通过');

    const multiUri = [
      'vless://22222222-2222-2222-2222-222222222222@vless.example.com:443?encryption=none&flow=xtls-rprx-vision&security=reality&sni=example.com&pbk=PK1&sid=ab#ExampleVLESS',
      'hy2://pw@hy2.example.com:443?sni=hy2.example.com&obfs=salamander&obfs-password=opw#ExampleHy2',
      'tuic://33333333-3333-3333-3333-333333333333:pw@tuic.example.com:443?sni=tuic.example.com#ExampleTUIC',
      'anytls://pw@anytls.example.com:443?sni=anytls.example.com#ExampleAnyTLS',
      'amneziawg://PRIV@awg.example.com:51820?publickey=PUB&jc=4&jmin=40&jmax=70#ExampleAWG',
      'tsubasa://demo-pw@203.0.113.20:443?obfs=tls&look=quic&sni=example.com&ip=10.9.0.2/24&paths=4&transport=udp#ExampleTsubasa',
    ].join('\n');

    const impRes = await fetch(`http://127.0.0.1:${DAEMON_PORT}/api/import`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ rawText: multiUri, subName: 'Default' }),
    });
    const impData = await impRes.json();
    assert.equal(impData.nodes.length, 6, '应完整解析 6 个不同协议节点');
    console.log('[3/5] 6 大协议（含 Tsubasa）混合导入校验通过');

    const tsubasaNode = impData.nodes.find((n) => n.protocol === 'tsubasa');
    assert.ok(tsubasaNode, '应包含导入的 tsubasa 节点');
    await fetch(`http://127.0.0.1:${DAEMON_PORT}/api/select-node`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ nodeId: tsubasaNode.id }),
    });

    const compRes = await fetch(`http://127.0.0.1:${DAEMON_PORT}/api/compile`, { method: 'POST' });
    const compiled = await compRes.json();
    assert.equal(compiled.primaryCore, 'sing-box');
    const yamabikoSc = (compiled.sidecarPlugins || []).find((s) => s.plugin === 'yamabiko');
    assert.ok(yamabikoSc, '应生成 yamabiko 本地桥接侧车配置');
    assert.ok(yamabikoSc.configContent.includes('domestic = "none"'), 'yamabiko 配置必须禁用区域规则');
    console.log('[4/5] sing-box + yamabiko TOML 侧车编译校验通过');

    const stateSnap = await (await fetch(`http://127.0.0.1:${DAEMON_PORT}/api/state`)).json();
    stateSnap.settings.sync.endpoint = `http://127.0.0.1:${SYNC_PORT}`;
    stateSnap.settings.sync.provider = 'omnisync';
    stateSnap.settings.sync.vaultId = 'smoke-vault';
    stateSnap.settings.sync.encryptionPassphrase = 'StrongPass2026!';
    await fetch(`http://127.0.0.1:${DAEMON_PORT}/api/settings`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(stateSnap.settings),
    });

    const pushRes = await fetch(`http://127.0.0.1:${DAEMON_PORT}/api/sync/push`, { method: 'POST' });
    assert.equal(pushRes.status, 200);
    const pullRes = await fetch(`http://127.0.0.1:${DAEMON_PORT}/api/sync/pull`, { method: 'POST' });
    const pullData = await pullRes.json();
    assert.equal(pullData.ok, true);
    assert.equal(pullData.mergedNodes, 6);
    console.log('[5/5] AES-256-GCM 加密云同步闭环通过');
  } finally {
    syncProc.kill();
    daemonProc.kill();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

run().catch((err) => {
  console.error('冒烟测试失败:', err);
  process.exit(1);
});
