/**
 * OmniVPN 苹果国外区 App Store 合规视觉素材批量生成器
 * 使用项目内置 Electron 离屏渲染精确输出 1:1 像素 PNG：
 * - 3 张 iPhone 6.7"/6.9" 截屏 (1290 x 2796)
 * - 2 张 iPad 13" 截屏 (2048 x 2732)
 * - 1 张高清 App 图标 (1024 x 1024)
 */
import { app, BrowserWindow } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const outDir = path.resolve(__dirname, '..', 'docs', 'assets', 'appstore');
fs.mkdirSync(outDir, { recursive: true });

// 强制 1:1 物理像素，避免 Windows 系统 DPI 缩放影响输出尺寸
app.commandLine.appendSwitch('force-device-scale-factor', '1');
app.commandLine.appendSwitch('disable-gpu-sandbox');

const BASE_CSS = `
* { box-sizing: border-box; margin: 0; padding: 0; }
html, body {
  width: 100%; height: 100%; overflow: hidden;
  font-family: -apple-system, BlinkMacSystemFont, "SF Pro Display", "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
  color: #f8fafc;
  background:
    radial-gradient(circle at 18% 8%, rgba(34, 211, 238, 0.28), transparent 40%),
    radial-gradient(circle at 86% 88%, rgba(52, 211, 153, 0.22), transparent 42%),
    linear-gradient(160deg, #020617 0%, #0b132b 52%, #042f2e 100%);
}
.mono { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; }
.stage {
  width: 100%; height: 100%;
  display: flex; flex-direction: column; align-items: center; justify-content: space-between;
  padding: 96px 72px 72px;
}
.hero { text-align: center; width: 100%; }
.badge {
  display: inline-flex; align-items: center; gap: 12px;
  padding: 12px 28px; border-radius: 999px;
  background: rgba(15, 23, 42, 0.82);
  border: 2px solid rgba(34, 211, 238, 0.45);
  color: #22d3ee; font-size: 26px; font-weight: 800; letter-spacing: 2px;
  margin-bottom: 30px;
}
.h1 {
  font-size: 86px; font-weight: 900; line-height: 1.1; letter-spacing: -2px;
  margin-bottom: 24px;
}
.grad {
  background: linear-gradient(95deg, #22d3ee 0%, #34d399 60%, #a7f3d0 100%);
  -webkit-background-clip: text; background-clip: text; color: transparent;
}
.sub {
  font-size: 34px; color: #94a3b8; font-weight: 500; letter-spacing: 0.2px;
}

/* iPhone 钛金属机框 */
.phone-frame {
  width: 1030px; height: 1960px;
  border-radius: 124px;
  padding: 22px;
  background: linear-gradient(145deg, #475569 0%, #1e293b 45%, #334155 100%);
  box-shadow: 0 50px 120px rgba(2, 6, 23, 0.85), inset 0 0 0 3px rgba(255,255,255,0.14);
  position: relative;
}
.phone-screen {
  width: 100%; height: 100%;
  border-radius: 104px;
  background: linear-gradient(180deg, #030712 0%, #0b132b 58%, #020617 100%);
  overflow: hidden;
  display: flex; flex-direction: column;
  border: 2px solid rgba(30, 41, 59, 0.9);
}
.status-bar {
  display: flex; align-items: center; justify-content: space-between;
  padding: 34px 56px 20px;
  font-size: 30px; font-weight: 700; position: relative;
}
.island {
  width: 240px; height: 64px; border-radius: 999px; background: #000;
  position: absolute; left: 50%; top: 24px; transform: translateX(-50%);
}
.status-right { display: flex; align-items: center; gap: 14px; font-size: 24px; }
.vpn-pill {
  padding: 4px 12px; border-radius: 8px; border: 2px solid #34d399; color: #34d399;
  font-size: 20px; font-weight: 800; letter-spacing: 1px;
}

.app-header {
  display: flex; align-items: center; justify-content: space-between;
  padding: 18px 46px 24px;
  border-bottom: 2px solid rgba(30, 41, 59, 0.85);
}
.app-brand { display: flex; align-items: center; gap: 18px; }
.app-logo {
  width: 64px; height: 64px; border-radius: 18px;
  background: linear-gradient(135deg, #22d3ee, #34d399);
  display: flex; align-items: center; justify-content: center;
}
.app-name { font-size: 38px; font-weight: 800; }
.app-ver { font-size: 22px; color: #64748b; font-weight: 600; margin-left: 10px; }
.conn-chip {
  display: flex; align-items: center; gap: 10px;
  padding: 10px 22px; border-radius: 999px;
  background: rgba(16, 185, 129, 0.16); border: 2px solid rgba(52, 211, 153, 0.5);
  color: #6ee7b7; font-size: 24px; font-weight: 700;
}
.dot-g { width: 14px; height: 14px; border-radius: 50%; background: #34d399; box-shadow: 0 0 14px #34d399; }
.dot-c { width: 14px; height: 14px; border-radius: 50%; background: #22d3ee; }

.app-body {
  flex: 1; padding: 34px 40px; display: flex; flex-direction: column; gap: 26px;
}
.gcard {
  background: rgba(15, 23, 42, 0.78);
  border: 2px solid rgba(51, 65, 85, 0.78);
  border-radius: 34px; padding: 32px;
}
.gcard-accent {
  background: linear-gradient(145deg, rgba(8, 51, 68, 0.55), rgba(6, 78, 59, 0.35));
  border-color: rgba(34, 211, 238, 0.55);
}

.tabbar {
  display: grid; grid-template-columns: repeat(5, 1fr);
  padding: 22px 26px 40px;
  background: rgba(2, 6, 23, 0.94);
  border-top: 2px solid rgba(30, 41, 59, 0.9);
  text-align: center; font-size: 22px; font-weight: 600; color: #64748b;
}
.tab-item { display: flex; flex-direction: column; align-items: center; gap: 8px; }
.tab-item.active { color: #22d3ee; font-weight: 800; }

.footer-pills {
  display: flex; align-items: center; justify-content: center; gap: 28px;
  font-size: 28px; color: #cbd5e1; font-weight: 600;
}
.fpill {
  padding: 12px 26px; border-radius: 999px;
  background: rgba(15, 23, 42, 0.75); border: 2px solid rgba(51, 65, 85, 0.7);
}
`;

const SHIELD_SVG = (size = 42) => `
<svg width="${size}" height="${size}" viewBox="0 0 128 128" xmlns="http://www.w3.org/2000/svg">
  <path d="M64 16 L104 32 V68 C104 94 86 110 64 118 C42 110 24 94 24 68 V32 Z" fill="#020617" />
  <path d="M46 66 L59 79 L84 49" fill="none" stroke="#34d399" stroke-width="11" stroke-linecap="round" stroke-linejoin="round" />
</svg>`;

const TABBAR_HTML = (activeIdx) => {
  const tabs = ['Overview', 'Nodes', 'Routing', 'Sync', 'Settings'];
  const icons = ['◉', '◎', '⑂', '⇄', '⚙'];
  return `<div class="tabbar">${tabs
    .map(
      (t, i) =>
        `<div class="tab-item ${i === activeIdx ? 'active' : ''}"><span style="font-size:32px;line-height:1">${icons[i]}</span><span>${t}</span></div>`,
    )
    .join('')}</div>`;
};

function iphoneWrapper({ badge, h1Top, h1Accent, sub, activeTab, bodyHtml, footerItems }) {
  return `<!DOCTYPE html><html><head><meta charset="UTF-8"><style>${BASE_CSS}</style></head><body>
  <div class="stage">
    <div class="hero">
      <div class="badge">${badge}</div>
      <div class="h1">${h1Top}<br><span class="grad">${h1Accent}</span></div>
      <div class="sub">${sub}</div>
    </div>
    <div class="phone-frame">
      <div class="phone-screen">
        <div class="status-bar">
          <span>9:41</span>
          <div class="island"></div>
          <div class="status-right"><span class="vpn-pill">VPN</span><span>5G</span><span>100%</span></div>
        </div>
        <div class="app-header">
          <div class="app-brand">
            <div class="app-logo">${SHIELD_SVG(44)}</div>
            <div><span class="app-name">OmniVPN</span><span class="app-ver mono">v1.0.15</span></div>
          </div>
          <div class="conn-chip"><span class="dot-g"></span>Connected</div>
        </div>
        <div class="app-body">${bodyHtml}</div>
        ${TABBAR_HTML(activeTab)}
      </div>
    </div>
    <div class="footer-pills">${footerItems.map((x) => `<span class="fpill">${x}</span>`).join('')}</div>
  </div>
  </body></html>`;
}

// 1. iPhone Overview
const HTML_IPHONE_01 = iphoneWrapper({
  badge: 'OPEN-SOURCE · NETWORK UTILITY',
  h1Top: 'Multi-Protocol Proxy',
  h1Accent: '& Smart Tunnel',
  sub: 'WireGuard · VLESS · Trojan · Hysteria2 · Native Libbox',
  activeTab: 0,
  footerItems: ['Zero Telemetry', 'On-Demand Keep-Alive', 'AES-256-GCM Sync'],
  bodyHtml: `
    <div class="gcard gcard-accent" style="display:flex;flex-direction:column;gap:28px;">
      <div style="display:flex;align-items:center;justify-content:space-between;">
        <div>
          <div style="font-size:24px;color:#67e8f9;font-weight:700;margin-bottom:8px;">ACTIVE ENDPOINT</div>
          <div style="font-size:40px;font-weight:800;">US-West Self-Hosted</div>
          <div class="mono" style="font-size:24px;color:#94a3b8;margin-top:8px;">VLESS / REALITY · 48 ms · 02:14:38</div>
        </div>
        <div style="width:144px;height:144px;border-radius:999px;background:linear-gradient(135deg,#22d3ee,#34d399);display:flex;align-items:center;justify-content:center;box-shadow:0 0 46px rgba(52,211,153,0.45);">
          <div style="width:118px;height:118px;border-radius:999px;background:#020617;display:flex;align-items:center;justify-content:center;font-size:56px;color:#34d399;font-weight:900;">⏻</div>
        </div>
      </div>
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:18px;">
        <div style="background:rgba(2,6,23,0.62);border:2px solid rgba(30,41,59,0.9);border-radius:22px;padding:22px;">
          <div style="font-size:22px;color:#94a3b8;">DOWNLOAD SPEED</div>
          <div class="mono" style="font-size:40px;font-weight:800;color:#22d3ee;margin-top:6px;">42.6 MB/s</div>
        </div>
        <div style="background:rgba(2,6,23,0.62);border:2px solid rgba(30,41,59,0.9);border-radius:22px;padding:22px;">
          <div style="font-size:22px;color:#94a3b8;">UPLOAD SPEED</div>
          <div class="mono" style="font-size:40px;font-weight:800;color:#34d399;margin-top:6px;">8.4 MB/s</div>
        </div>
      </div>
      <div style="display:grid;grid-template-columns:repeat(3,1fr);gap:12px;background:rgba(2,6,23,0.72);padding:10px;border-radius:22px;border:2px solid rgba(30,41,59,0.9);text-align:center;font-size:26px;font-weight:700;">
        <div style="background:#22d3ee;color:#020617;padding:16px 0;border-radius:16px;">Rule Routing</div>
        <div style="color:#94a3b8;padding:16px 0;">Global Tunnel</div>
        <div style="color:#94a3b8;padding:16px 0;">Direct</div>
      </div>
      <div style="display:flex;align-items:center;justify-content:space-between;padding:18px 24px;border-radius:20px;background:rgba(2,6,23,0.55);border:2px solid rgba(52,211,153,0.35);">
        <div>
          <div style="font-size:26px;font-weight:700;">On-Demand Auto-Reconnect</div>
          <div style="font-size:21px;color:#94a3b8;margin-top:4px;">Seamless Wi-Fi & 5G switching</div>
        </div>
        <div style="width:92px;height:50px;border-radius:999px;background:#34d399;padding:5px;display:flex;justify-content:flex-end;">
          <div style="width:40px;height:40px;border-radius:999px;background:#020617;"></div>
        </div>
      </div>
    </div>

    <div class="gcard">
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:20px;">
        <div style="font-size:28px;font-weight:800;">Live Throughput Monitor</div>
        <div class="mono" style="font-size:22px;color:#6ee7b7;">Libbox 1.14.9 · Low-Mem</div>
      </div>
      <svg width="100%" height="230" viewBox="0 0 820 230" xmlns="http://www.w3.org/2000/svg">
        <defs>
          <linearGradient id="areaC" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stop-color="#22d3ee" stop-opacity="0.42" />
            <stop offset="100%" stop-color="#22d3ee" stop-opacity="0" />
          </linearGradient>
        </defs>
        <line x1="0" y1="55" x2="820" y2="55" stroke="#1e293b" stroke-width="2" stroke-dasharray="8 8" />
        <line x1="0" y1="125" x2="820" y2="125" stroke="#1e293b" stroke-width="2" stroke-dasharray="8 8" />
        <line x1="0" y1="195" x2="820" y2="195" stroke="#1e293b" stroke-width="2" />
        <path d="M0,185 C80,165 130,90 210,110 C290,130 350,42 440,58 C530,74 590,34 680,48 C740,58 780,38 820,28 L820,220 L0,220 Z" fill="url(#areaC)" />
        <path d="M0,185 C80,165 130,90 210,110 C290,130 350,42 440,58 C530,74 590,34 680,48 C740,58 780,38 820,28" fill="none" stroke="#22d3ee" stroke-width="6" stroke-linecap="round" />
        <path d="M0,206 C100,194 180,170 280,176 C380,182 460,138 560,148 C660,158 740,126 820,120" fill="none" stroke="#34d399" stroke-width="5" stroke-linecap="round" />
      </svg>
    </div>

    <div class="gcard" style="display:grid;grid-template-columns:repeat(3,1fr);gap:18px;text-align:center;">
      <div>
        <div style="font-size:22px;color:#94a3b8;">PROTOCOLS</div>
        <div style="font-size:40px;font-weight:900;color:#22d3ee;margin-top:6px;">20+</div>
      </div>
      <div style="border-left:2px solid #1e293b;border-right:2px solid #1e293b;">
        <div style="font-size:22px;color:#94a3b8;">TUNNEL MEM</div>
        <div class="mono" style="font-size:40px;font-weight:900;color:#34d399;margin-top:6px;">18 MB</div>
      </div>
      <div>
        <div style="font-size:22px;color:#94a3b8;">SYNC STATUS</div>
        <div style="font-size:34px;font-weight:800;color:#a5f3fc;margin-top:10px;">E2EE ✓</div>
      </div>
    </div>
  `,
});

// 2. iPhone Nodes & Diagnostics
const HTML_IPHONE_02 = iphoneWrapper({
  badge: 'UNIVERSAL IMPORT · LIVE DIAGNOSTICS',
  h1Top: '20+ Protocols &',
  h1Accent: 'Latency Diagnostics',
  sub: 'Native QR Scanner · Privacy-Masked Reports · Instant Benchmark',
  activeTab: 1,
  footerItems: ['QR / URI / YAML Import', 'Privacy-Masked Export', 'Bring Your Own Server'],
  bodyHtml: `
    <div style="display:flex;gap:16px;">
      <div style="flex:1;background:linear-gradient(135deg,#22d3ee,#34d399);color:#020617;padding:24px;border-radius:24px;font-size:28px;font-weight:800;text-align:center;">＋ Scan QR / Import</div>
      <div style="flex:1;background:rgba(15,23,42,0.85);border:2px solid rgba(51,65,85,0.85);padding:24px;border-radius:24px;font-size:28px;font-weight:700;color:#e2e8f0;text-align:center;">⚡ Test All Latency</div>
    </div>

    <div style="display:flex;gap:14px;font-size:24px;font-weight:700;">
      <span style="padding:12px 24px;border-radius:999px;background:rgba(34,211,238,0.2);border:2px solid #22d3ee;color:#22d3ee;">All (12)</span>
      <span style="padding:12px 24px;border-radius:999px;background:rgba(15,23,42,0.8);border:2px solid #334155;color:#cbd5e1;">Reachable (11)</span>
      <span style="padding:12px 24px;border-radius:999px;background:rgba(15,23,42,0.8);border:2px solid #334155;color:#cbd5e1;">Low Latency</span>
    </div>

    ${[
      { name: 'WireGuard · Home Lab', host: '198.51.100.*** : 51820', proto: 'WIREGUARD', lat: '36 ms', speed: '510 Mbps', score: '99', active: false },
      { name: 'US-West · Edge Server', host: '203.0.113.*** : 443', proto: 'VLESS / REALITY', lat: '48 ms', speed: '340 Mbps', score: '97', active: true },
      { name: 'Tokyo · Low-Jitter Relay', host: '192.0.2.*** : 8443', proto: 'HYSTERIA2', lat: '54 ms', speed: '420 Mbps', score: '95', active: false },
      { name: 'Frankfurt · Enterprise TLS', host: 'eu-gw.*** : 443', proto: 'TROJAN / TLS', lat: '68 ms', speed: '285 Mbps', score: '92', active: false },
      { name: 'Singapore · QUIC Tunnel', host: 'sg-edge.*** : 443', proto: 'TUIC v5', lat: '61 ms', speed: '310 Mbps', score: '94', active: false },
    ]
      .map(
        (n) => `
      <div class="gcard ${n.active ? 'gcard-accent' : ''}" style="padding:26px 30px;display:flex;align-items:center;justify-content:space-between;gap:16px;">
        <div>
          <div style="display:flex;align-items:center;gap:14px;">
            <span class="${n.active ? 'dot-g' : 'dot-c'}"></span>
            <span style="font-size:32px;font-weight:800;">${n.name}</span>
          </div>
          <div class="mono" style="font-size:22px;color:#94a3b8;margin-top:8px;">${n.host} · ${n.speed}</div>
          <div style="margin-top:12px;display:flex;gap:12px;">
            <span class="mono" style="padding:6px 14px;border-radius:10px;background:rgba(245,158,11,0.16);border:1.5px solid rgba(245,158,11,0.45);color:#fcd34d;font-size:20px;font-weight:700;">${n.proto}</span>
            <span style="padding:6px 14px;border-radius:10px;background:rgba(16,185,129,0.15);border:1.5px solid rgba(52,211,153,0.4);color:#6ee7b7;font-size:20px;font-weight:700;">Score ${n.score}</span>
          </div>
        </div>
        <div class="mono" style="padding:14px 24px;border-radius:18px;background:rgba(16,185,129,0.18);border:2px solid rgba(52,211,153,0.45);color:#6ee7b7;font-size:30px;font-weight:800;">${n.lat}</div>
      </div>`,
      )
      .join('')}
  `,
});

// 3. iPhone Routing & E2EE Sync
const HTML_IPHONE_03 = iphoneWrapper({
  badge: 'SPLIT DNS · ZERO-KNOWLEDGE SYNC',
  h1Top: 'Rule-Based Routing',
  h1Accent: '& Encrypted Sync',
  sub: 'Custom Domain / IP-CIDR Rules · GitHub Gist & WebDAV QR Sync',
  activeTab: 2,
  footerItems: ['Offline .srs Rules', 'Split DNS', '6-Platform E2EE Sync'],
  bodyHtml: `
    <div class="gcard">
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:22px;">
        <div style="font-size:32px;font-weight:800;">Custom Routing Policies</div>
        <span style="font-size:22px;color:#22d3ee;font-weight:700;">Hot-Reload ✓</span>
      </div>
      <div style="display:flex;flex-direction:column;gap:16px;">
        ${[
          { type: 'IP-CIDR', match: '10.0.0.0/8, 192.168.0.0/16', action: 'DIRECT', color: '#34d399' },
          { type: 'DOMAIN-SUFFIX', match: 'corp.internal.lan', action: 'DIRECT', color: '#34d399' },
          { type: 'RULE-SET', match: 'Offline GeoSite / GeoIP (.srs)', action: 'SMART', color: '#22d3ee' },
          { type: 'DOMAIN-SUFFIX', match: 'dev-staging.example.org', action: 'PROXY', color: '#38bdf8' },
        ]
          .map(
            (r) => `
          <div style="display:flex;align-items:center;justify-content:space-between;padding:20px 24px;border-radius:20px;background:rgba(2,6,23,0.65);border:2px solid #1e293b;">
            <div>
              <div class="mono" style="font-size:20px;color:#94a3b8;font-weight:700;">${r.type}</div>
              <div class="mono" style="font-size:26px;font-weight:700;margin-top:4px;">${r.match}</div>
            </div>
            <span class="mono" style="padding:8px 18px;border-radius:12px;border:2px solid ${r.color};color:${r.color};font-size:22px;font-weight:800;">${r.action}</span>
          </div>`,
          )
          .join('')}
      </div>
    </div>

    <div class="gcard gcard-accent" style="display:flex;flex-direction:column;gap:22px;">
      <div style="display:flex;justify-content:space-between;align-items:center;">
        <div>
          <div style="font-size:22px;color:#6ee7b7;font-weight:700;">ZERO-KNOWLEDGE CLOUD SYNC</div>
          <div style="font-size:34px;font-weight:800;margin-top:6px;">AES-256-GCM Encrypted Vault</div>
        </div>
        <span class="mono" style="padding:10px 18px;border-radius:14px;background:rgba(16,185,129,0.2);color:#6ee7b7;font-size:22px;font-weight:800;">PBKDF2</span>
      </div>
      <div style="font-size:24px;color:#cbd5e1;line-height:1.5;">
        Encrypted locally before leaving your device. Sync seamlessly via your own private GitHub Gist, WebDAV (Nextcloud / Synology), or self-hosted sync server.
      </div>
      <div style="display:grid;grid-template-columns:repeat(3,1fr);gap:14px;text-align:center;font-size:23px;font-weight:700;">
        <div style="padding:18px;border-radius:18px;background:rgba(2,6,23,0.62);border:2px solid #1e293b;">macOS ✓</div>
        <div style="padding:18px;border-radius:18px;background:rgba(2,6,23,0.62);border:2px solid #1e293b;">Windows ✓</div>
        <div style="padding:18px;border-radius:18px;background:rgba(2,6,23,0.62);border:2px solid #1e293b;">iOS / iPad ✓</div>
      </div>
      <div style="background:linear-gradient(135deg,#22d3ee,#34d399);color:#020617;padding:22px;border-radius:22px;text-align:center;font-size:28px;font-weight:800;">
        Scan Pairing QR to Sync Devices
      </div>
    </div>
  `,
});

function ipadWrapper({ badge, h1Top, h1Accent, sub, activeNav, mainHtml }) {
  const navs = ['Overview', 'Nodes & Protocols', 'Smart Routing', 'Proxy Chains', 'Diagnostics', 'E2EE Sync', 'Settings'];
  return `<!DOCTYPE html><html><head><meta charset="UTF-8"><style>
  ${BASE_CSS}
  .stage { padding: 86px 86px 70px; }
  .h1 { font-size: 96px; }
  .sub { font-size: 38px; }
  .ipad-frame {
    width: 1860px; height: 2040px;
    border-radius: 76px; padding: 26px;
    background: linear-gradient(145deg, #475569 0%, #1e293b 50%, #334155 100%);
    box-shadow: 0 60px 140px rgba(2, 6, 23, 0.88), inset 0 0 0 3px rgba(255,255,255,0.14);
  }
  .ipad-screen {
    width: 100%; height: 100%; border-radius: 54px; overflow: hidden;
    background: linear-gradient(180deg, #030712 0%, #0b132b 58%, #020617 100%);
    display: flex; flex-direction: column; border: 2px solid #1e293b;
  }
  .ipad-split { flex: 1; display: grid; grid-template-columns: 420px 1fr; }
  .ipad-side {
    background: rgba(2, 6, 23, 0.72); border-right: 2px solid #1e293b;
    padding: 36px 28px; display: flex; flex-direction: column; gap: 16px;
  }
  .side-item {
    padding: 22px 24px; border-radius: 20px; font-size: 28px; font-weight: 700; color: #94a3b8;
  }
  .side-item.active {
    background: rgba(34, 211, 238, 0.16); border: 2px solid rgba(34, 211, 238, 0.5); color: #22d3ee;
  }
  .ipad-main { padding: 40px; display: flex; flex-direction: column; gap: 28px; }
  </style></head><body>
  <div class="stage">
    <div class="hero">
      <div class="badge">${badge}</div>
      <div class="h1">${h1Top} <span class="grad">${h1Accent}</span></div>
      <div class="sub">${sub}</div>
    </div>
    <div class="ipad-frame">
      <div class="ipad-screen">
        <div class="status-bar" style="padding:24px 44px;">
          <span>9:41 AM · Fri Dec 18</span>
          <div class="status-right"><span class="vpn-pill">VPN</span><span>Wi-Fi 6E</span><span>100%</span></div>
        </div>
        <div class="ipad-split">
          <div class="ipad-side">
            <div style="display:flex;align-items:center;gap:16px;margin-bottom:24px;padding:0 8px;">
              <div class="app-logo" style="width:72px;height:72px;">${SHIELD_SVG(48)}</div>
              <div>
                <div style="font-size:36px;font-weight:900;">OmniVPN</div>
                <div class="mono" style="font-size:20px;color:#64748b;">iPadOS · v1.0.15</div>
              </div>
            </div>
            ${navs.map((n, i) => `<div class="side-item ${i === activeNav ? 'active' : ''}">${n}</div>`).join('')}
            <div style="margin-top:auto;padding:24px;border-radius:22px;background:rgba(6,78,59,0.28);border:2px solid rgba(52,211,153,0.4);">
              <div style="font-size:22px;color:#6ee7b7;font-weight:800;">● TUNNEL ACTIVE</div>
              <div class="mono" style="font-size:22px;color:#cbd5e1;margin-top:6px;">Libbox 1.14.9 · 48 ms</div>
            </div>
          </div>
          <div class="ipad-main">${mainHtml}</div>
        </div>
      </div>
    </div>
    <div class="footer-pills">
      <span class="fpill">20+ Protocols</span>
      <span class="fpill">Native Libbox Core</span>
      <span class="fpill">AES-256-GCM Sync</span>
      <span class="fpill">Zero Telemetry</span>
    </div>
  </div>
  </body></html>`;
}

// 4. iPad Dashboard
const HTML_IPAD_04 = ipadWrapper({
  badge: 'IPADOS · DESKTOP-CLASS NETWORK WORKSPACE',
  h1Top: 'Unified Control',
  h1Accent: 'on iPad',
  sub: 'Full Multi-Protocol Dashboard · Live Throughput · One-Tap Endpoint Switching',
  activeNav: 0,
  mainHtml: `
    <div class="gcard gcard-accent" style="display:flex;align-items:center;justify-content:space-between;padding:42px;">
      <div>
        <div style="font-size:26px;color:#67e8f9;font-weight:700;">CONNECTED · RULE ROUTING</div>
        <div style="font-size:52px;font-weight:900;margin-top:10px;">US-West Self-Hosted Endpoint</div>
        <div class="mono" style="font-size:28px;color:#cbd5e1;margin-top:12px;">VLESS / REALITY · 48 ms · ↓ 42.6 MB/s · ↑ 8.4 MB/s</div>
      </div>
      <div style="width:168px;height:168px;border-radius:999px;background:linear-gradient(135deg,#22d3ee,#34d399);display:flex;align-items:center;justify-content:center;box-shadow:0 0 56px rgba(52,211,153,0.45);">
        <div style="width:138px;height:138px;border-radius:999px;background:#020617;display:flex;align-items:center;justify-content:center;font-size:66px;color:#34d399;font-weight:900;">⏻</div>
      </div>
    </div>

    <div style="display:grid;grid-template-columns:repeat(4,1fr);gap:20px;">
      ${[
        { k: 'LATENCY', v: '48 ms', c: '#34d399' },
        { k: 'BANDWIDTH', v: '340 Mbps', c: '#22d3ee' },
        { k: 'MEMORY', v: '18.4 MB', c: '#a5f3fc' },
        { k: 'ON-DEMAND', v: 'ENABLED', c: '#6ee7b7' },
      ]
        .map(
          (m) => `
        <div class="gcard" style="padding:26px;">
          <div style="font-size:22px;color:#94a3b8;font-weight:700;">${m.k}</div>
          <div class="mono" style="font-size:40px;font-weight:900;color:${m.c};margin-top:8px;">${m.v}</div>
        </div>`,
        )
        .join('')}
    </div>

    <div class="gcard">
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:20px;">
        <div style="font-size:32px;font-weight:800;">Real-Time Traffic Telemetry</div>
        <div class="mono" style="font-size:24px;color:#6ee7b7;">Low-Memory Packet Tunnel</div>
      </div>
      <svg width="100%" height="320" viewBox="0 0 1200 320" xmlns="http://www.w3.org/2000/svg">
        <defs>
          <linearGradient id="ipArea" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stop-color="#22d3ee" stop-opacity="0.4" />
            <stop offset="100%" stop-color="#22d3ee" stop-opacity="0" />
          </linearGradient>
        </defs>
        <line x1="0" y1="80" x2="1200" y2="80" stroke="#1e293b" stroke-width="2" stroke-dasharray="10 10" />
        <line x1="0" y1="180" x2="1200" y2="180" stroke="#1e293b" stroke-width="2" stroke-dasharray="10 10" />
        <line x1="0" y1="280" x2="1200" y2="280" stroke="#1e293b" stroke-width="2" />
        <path d="M0,250 C140,220 220,120 350,150 C480,180 560,60 720,85 C880,110 980,45 1200,35 L1200,310 L0,310 Z" fill="url(#ipArea)" />
        <path d="M0,250 C140,220 220,120 350,150 C480,180 560,60 720,85 C880,110 980,45 1200,35" fill="none" stroke="#22d3ee" stroke-width="7" stroke-linecap="round" />
        <path d="M0,285 C180,265 320,235 480,245 C640,255 780,185 960,195 C1080,202 1140,175 1200,168" fill="none" stroke="#34d399" stroke-width="6" stroke-linecap="round" />
      </svg>
    </div>

    <div style="display:grid;grid-template-columns:1fr 1fr;gap:22px;">
      ${[
        { n: 'WireGuard · Home Lab', p: 'WIREGUARD', l: '36 ms' },
        { n: 'US-West · Edge Server', p: 'VLESS / REALITY', l: '48 ms' },
        { n: 'Tokyo · Low-Jitter Relay', p: 'HYSTERIA2', l: '54 ms' },
        { n: 'Frankfurt · Enterprise TLS', p: 'TROJAN / TLS', l: '68 ms' },
      ]
        .map(
          (x) => `
        <div class="gcard" style="padding:28px;display:flex;justify-content:space-between;align-items:center;">
          <div>
            <div style="font-size:30px;font-weight:800;">${x.n}</div>
            <div class="mono" style="font-size:22px;color:#fcd34d;margin-top:8px;">${x.p}</div>
          </div>
          <div class="mono" style="padding:12px 22px;border-radius:16px;background:rgba(16,185,129,0.18);color:#6ee7b7;font-size:28px;font-weight:800;">${x.l}</div>
        </div>`,
        )
        .join('')}
    </div>
  `,
});

// 5. iPad Routing & E2EE Sync
const HTML_IPAD_05 = ipadWrapper({
  badge: 'SMART ROUTING · ENCRYPTED MULTI-DEVICE SYNC',
  h1Top: 'Precision Rules &',
  h1Accent: 'Zero-Knowledge Sync',
  sub: 'Split DNS · Offline .srs Rule Sets · End-to-End Encrypted Vault Across 6 Platforms',
  activeNav: 2,
  mainHtml: `
    <div class="gcard" style="padding:36px;">
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:26px;">
        <div style="font-size:36px;font-weight:900;">Rule-Based Routing & Split DNS</div>
        <span style="padding:10px 22px;border-radius:999px;background:rgba(34,211,238,0.18);color:#22d3ee;font-size:24px;font-weight:800;">Offline .srs Engine</span>
      </div>
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:20px;">
        ${[
          { k: 'IP-CIDR', m: '10.0.0.0/8 · 192.168.0.0/16', a: 'DIRECT', c: '#34d399' },
          { k: 'DOMAIN-SUFFIX', m: 'corp.internal.lan', a: 'DIRECT', c: '#34d399' },
          { k: 'RULE-SET', m: 'Local LAN & Private Networks', a: 'DIRECT', c: '#34d399' },
          { k: 'DOMAIN-SUFFIX', m: 'staging-api.example.org', a: 'PROXY', c: '#22d3ee' },
          { k: 'DNS STRATEGY', m: 'Local / Remote Split Resolver', a: 'ACTIVE', c: '#a5f3fc' },
          { k: 'FAILOVER', m: 'Auto Health-Check & Switch', a: 'ENABLED', c: '#6ee7b7' },
        ]
          .map(
            (r) => `
          <div style="padding:26px;border-radius:22px;background:rgba(2,6,23,0.65);border:2px solid #1e293b;display:flex;justify-content:space-between;align-items:center;gap:14px;">
            <div>
              <div class="mono" style="font-size:20px;color:#94a3b8;font-weight:700;">${r.k}</div>
              <div class="mono" style="font-size:26px;font-weight:700;margin-top:6px;">${r.m}</div>
            </div>
            <span class="mono" style="padding:8px 18px;border-radius:12px;border:2px solid ${r.c};color:${r.c};font-size:22px;font-weight:800;">${r.a}</span>
          </div>`,
          )
          .join('')}
      </div>
    </div>

    <div class="gcard gcard-accent" style="padding:40px;display:flex;flex-direction:column;gap:26px;">
      <div style="display:flex;justify-content:space-between;align-items:center;">
        <div>
          <div style="font-size:24px;color:#6ee7b7;font-weight:800;">CLIENT-SIDE ENCRYPTED SYNC</div>
          <div style="font-size:44px;font-weight:900;margin-top:8px;">PBKDF2 + AES-256-GCM Vault</div>
        </div>
        <span class="mono" style="padding:14px 26px;border-radius:16px;background:rgba(16,185,129,0.2);border:2px solid rgba(52,211,153,0.5);color:#6ee7b7;font-size:26px;font-weight:800;">0 Bytes Logged</span>
      </div>
      <div style="font-size:28px;color:#cbd5e1;line-height:1.55;">
        Encrypt your node profiles, custom rules, and preferences locally on-device, then sync via your own private GitHub Gist, WebDAV (Nextcloud / Synology), or self-hosted Sync Server.
      </div>
      <div style="display:grid;grid-template-columns:repeat(3,1fr);gap:20px;text-align:center;font-size:28px;font-weight:800;">
        <div style="padding:26px;border-radius:22px;background:rgba(2,6,23,0.65);border:2px solid #1e293b;">Windows & macOS</div>
        <div style="padding:26px;border-radius:22px;background:rgba(2,6,23,0.65);border:2px solid #1e293b;">iOS & iPadOS</div>
        <div style="padding:26px;border-radius:22px;background:rgba(2,6,23,0.65);border:2px solid #1e293b;">Android & Linux</div>
      </div>
    </div>
  `,
});

// 6. 1024x1024 App Icon (直角满铺无透明通道，iOS 自动裁圆角)
const HTML_ICON = `<!DOCTYPE html><html><head><meta charset="UTF-8"><style>
* { margin: 0; padding: 0; box-sizing: border-box; }
html, body {
  width: 1024px; height: 1024px; overflow: hidden;
  background: linear-gradient(135deg, #22d3ee 0%, #34d399 100%);
  display: flex; align-items: center; justify-content: center;
}
</style></head><body>
<svg width="820" height="820" viewBox="0 0 128 128" xmlns="http://www.w3.org/2000/svg">
  <path d="M64 14 L106 31 V68 C106 95 87 112 64 120 C41 112 22 95 22 68 V31 Z" fill="#020617" />
  <path d="M46 66 L59 80 L85 48" fill="none" stroke="#34d399" stroke-width="11" stroke-linecap="round" stroke-linejoin="round" />
</svg>
</body></html>`;

const TARGETS = [
  { name: '01-iphone-overview-1290x2796.png', width: 1290, height: 2796, html: HTML_IPHONE_01 },
  { name: '02-iphone-nodes-1290x2796.png', width: 1290, height: 2796, html: HTML_IPHONE_02 },
  { name: '03-iphone-routing-sync-1290x2796.png', width: 1290, height: 2796, html: HTML_IPHONE_03 },
  { name: '04-ipad-13in-dashboard-2048x2732.png', width: 2048, height: 2732, html: HTML_IPAD_04 },
  { name: '05-ipad-13in-routing-sync-2048x2732.png', width: 2048, height: 2732, html: HTML_IPAD_05 },
  { name: '06-appicon-1024x1024.png', width: 1024, height: 1024, html: HTML_ICON },
];

async function renderOne({ name, width, height, html }) {
  const win = new BrowserWindow({
    width,
    height,
    useContentSize: true,
    show: false,
    frame: false,
    enableLargerThanScreen: true,
    webPreferences: {
      offscreen: true,
      contextIsolation: true,
    },
  });
  win.setContentSize(width, height);
  const tmpHtmlPath = path.join(outDir, '.tmp-render.html');
  fs.writeFileSync(tmpHtmlPath, html, 'utf8');
  await win.loadFile(tmpHtmlPath);
  await new Promise((r) => setTimeout(r, 320));
  const img = await win.webContents.capturePage({ x: 0, y: 0, width, height });
  const size = img.getSize();
  const outPath = path.join(outDir, name);
  fs.writeFileSync(outPath, img.toPNG());
  console.log(`[RENDERED] ${name} -> ${size.width}x${size.height}`);
  win.destroy();
  try { fs.unlinkSync(tmpHtmlPath); } catch {}
}

// 防止销毁单个离屏窗口后触发 Electron 自动退出中断后续渲染
app.on('window-all-closed', (e) => e.preventDefault());

app.whenReady().then(async () => {
  try {
    for (const t of TARGETS) {
      await renderOne(t);
    }
    console.log('ALL_APPSTORE_ASSETS_RENDERED');
    app.exit(0);
  } catch (err) {
    console.error(err);
    app.exit(1);
  }
});
