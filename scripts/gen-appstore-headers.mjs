/**
 * OmniVPN App Store「产品页面信息 → 标题 & 双槽位通用」精确尺寸横幅生成器
 * - 09-header-banner-3840x1646.png : 严格 3840 x 1646 (21:9，专供「标题」槽位)
 * - 10-universal-banner-5244x2950.png : 严格 5244 x 2950 (16:9，「标题」与「搜索结果」双槽位通用)
 */
import { app, BrowserWindow } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const appstoreDir = path.resolve(__dirname, '..', 'docs', 'assets', 'appstore');
const iconPath = path.resolve(__dirname, '..', 'docs', 'assets', 'app-icon-master-1024.png');
fs.mkdirSync(appstoreDir, { recursive: true });

app.commandLine.appendSwitch('force-device-scale-factor', '2');
app.commandLine.appendSwitch('disable-gpu-sandbox');
app.on('window-all-closed', (e) => e.preventDefault());

const iconB64 = fs.readFileSync(iconPath).toString('base64');

function buildBannerHtml(cssW, cssH, isUltraWide) {
  return `<!DOCTYPE html>
<html>
<head>
<meta charset="UTF-8" />
<style>
* { box-sizing: border-box; margin: 0; padding: 0; }
html, body {
  width: ${cssW}px; height: ${cssH}px; overflow: hidden;
  font-family: -apple-system, BlinkMacSystemFont, "SF Pro Display", "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
  color: #f8fafc;
  background:
    radial-gradient(circle at 14% 20%, rgba(34, 211, 238, 0.28), transparent 44%),
    radial-gradient(circle at 86% 80%, rgba(52, 211, 153, 0.24), transparent 46%),
    linear-gradient(135deg, #020617 0%, #09132a 52%, #042f2e 100%);
}
.mono { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; }
.wrap {
  width: 100%; height: 100%;
  padding: ${isUltraWide ? '64px 110px' : '118px 150px'};
  display: grid;
  grid-template-columns: ${isUltraWide ? '1.02fr 0.98fr' : '0.96fr 1.04fr'};
  gap: ${isUltraWide ? '64px' : '90px'};
  align-items: center;
}
.left { display: flex; flex-direction: column; gap: ${isUltraWide ? '22px' : '34px'}; }
.brand-row { display: flex; align-items: center; gap: ${isUltraWide ? '22px' : '32px'}; }
.icon-box {
  width: ${isUltraWide ? '112px' : '168px'};
  height: ${isUltraWide ? '112px' : '168px'};
  border-radius: ${isUltraWide ? '26px' : '38px'};
  overflow: hidden;
  box-shadow: 0 22px 54px rgba(2, 6, 23, 0.8), 0 0 0 2px rgba(255,255,255,0.14);
  flex-shrink: 0;
}
.icon-box img { width: 100%; height: 100%; display: block; }
.eyebrow {
  display: inline-flex; align-items: center;
  padding: ${isUltraWide ? '6px 16px' : '10px 24px'}; border-radius: 999px;
  background: rgba(15, 23, 42, 0.82); border: 1.5px solid rgba(34, 211, 238, 0.45);
  color: #22d3ee; font-size: ${isUltraWide ? '16px' : '24px'}; font-weight: 800; letter-spacing: 1.5px;
  margin-bottom: 10px;
}
.brand-name { font-size: ${isUltraWide ? '50px' : '78px'}; font-weight: 900; letter-spacing: -1.4px; line-height: 1.05; }
.headline { font-size: ${isUltraWide ? '58px' : '92px'}; font-weight: 900; line-height: 1.08; letter-spacing: -1.6px; }
.grad {
  background: linear-gradient(95deg, #22d3ee 0%, #34d399 60%, #a7f3d0 100%);
  -webkit-background-clip: text; background-clip: text; color: transparent;
}
.desc { font-size: ${isUltraWide ? '22px' : '34px'}; color: #cbd5e1; line-height: 1.48; }
.pills { display: flex; flex-wrap: wrap; gap: ${isUltraWide ? '10px' : '16px'}; }
.pill {
  padding: ${isUltraWide ? '9px 18px' : '14px 26px'}; border-radius: 999px;
  background: rgba(15, 23, 42, 0.82); border: 1.5px solid rgba(51, 65, 85, 0.85);
  font-size: ${isUltraWide ? '18px' : '26px'}; font-weight: 700; color: #e2e8f0;
}
.pill.accent {
  background: rgba(6, 78, 59, 0.35); border-color: rgba(52, 211, 153, 0.5); color: #6ee7b7;
}
.right { display: flex; flex-direction: column; gap: ${isUltraWide ? '18px' : '30px'}; }
.card {
  background: rgba(15, 23, 42, 0.82); border: 2px solid rgba(51, 65, 85, 0.85);
  border-radius: ${isUltraWide ? '26px' : '40px'}; padding: ${isUltraWide ? '26px 30px' : '42px'};
  box-shadow: 0 32px 84px rgba(2, 6, 23, 0.72);
}
.card-main {
  background: linear-gradient(145deg, rgba(8, 51, 68, 0.62), rgba(15, 23, 42, 0.88));
  border-color: rgba(34, 211, 238, 0.5);
}
.status-row { display: flex; align-items: center; justify-content: space-between; margin-bottom: ${isUltraWide ? '18px' : '28px'}; }
.conn-pill {
  display: inline-flex; align-items: center; gap: 10px;
  padding: ${isUltraWide ? '7px 16px' : '10px 22px'}; border-radius: 999px;
  background: rgba(16, 185, 129, 0.18); border: 1.5px solid rgba(52, 211, 153, 0.5);
  color: #6ee7b7; font-size: ${isUltraWide ? '17px' : '24px'}; font-weight: 800;
}
.dot { width: 11px; height: 11px; border-radius: 50%; background: #34d399; box-shadow: 0 0 12px #34d399; }
.metrics-3 { display: grid; grid-template-columns: repeat(3, 1fr); gap: ${isUltraWide ? '14px' : '20px'}; margin-bottom: ${isUltraWide ? '18px' : '28px'}; }
.mbox { background: rgba(2, 6, 23, 0.65); border: 1.5px solid #1e293b; border-radius: 18px; padding: ${isUltraWide ? '14px 18px' : '24px 28px'}; }
.mlabel { font-size: ${isUltraWide ? '13px' : '19px'}; color: #94a3b8; font-weight: 700; }
.mval { font-size: ${isUltraWide ? '26px' : '42px'}; font-weight: 900; margin-top: 4px; }
.bottom-grid { display: grid; grid-template-columns: 1fr 1fr; gap: ${isUltraWide ? '16px' : '26px'}; }
.mini-item {
  display: flex; align-items: center; justify-content: space-between;
  padding: ${isUltraWide ? '11px 16px' : '18px 24px'}; border-radius: 14px;
  background: rgba(2, 6, 23, 0.6); border: 1.5px solid #1e293b;
  font-size: ${isUltraWide ? '16px' : '24px'}; font-weight: 700;
}
</style>
</head>
<body>
  <div class="wrap">
    <div class="left">
      <div class="brand-row">
        <div class="icon-box"><img src="data:image/png;base64,${iconB64}" alt="OmniVPN" /></div>
        <div>
          <div class="eyebrow">OPEN-SOURCE · iOS &amp; iPadOS</div>
          <div class="brand-name">OmniVPN</div>
        </div>
      </div>
      <div class="headline">Multi-Protocol Proxy<br /><span class="grad">&amp; Smart Tunnel</span></div>
      <div class="desc">Rule-based routing, native Libbox low-memory engine, live latency diagnostics, and zero-knowledge AES-256-GCM sync.</div>
      <div class="pills">
        <span class="pill">WireGuard</span>
        <span class="pill">VLESS / Reality</span>
        <span class="pill">Hysteria2</span>
        <span class="pill">Trojan / TUIC</span>
        <span class="pill accent">Zero Telemetry</span>
      </div>
    </div>
    <div class="right">
      <div class="card card-main">
        <div class="status-row">
          <div>
            <div style="font-size:${isUltraWide ? '14px' : '22px'};color:#67e8f9;font-weight:700;">ACTIVE TUNNEL · RULE ROUTING</div>
            <div style="font-size:${isUltraWide ? '28px' : '42px'};font-weight:900;margin-top:4px;">US-West Self-Hosted</div>
          </div>
          <div class="conn-pill"><span class="dot"></span>Connected · 48 ms</div>
        </div>
        <div class="metrics-3">
          <div class="mbox"><div class="mlabel">DOWNLOAD</div><div class="mval mono" style="color:#22d3ee;">42.6 MB/s</div></div>
          <div class="mbox"><div class="mlabel">UPLOAD</div><div class="mval mono" style="color:#34d399;">8.4 MB/s</div></div>
          <div class="mbox"><div class="mlabel">TUNNEL MEM</div><div class="mval mono" style="color:#a5f3fc;">18 MB</div></div>
        </div>
        <svg width="100%" height="${isUltraWide ? '130' : '230'}" viewBox="0 0 800 190" xmlns="http://www.w3.org/2000/svg">
          <defs>
            <linearGradient id="gw" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stop-color="#22d3ee" stop-opacity="0.45" />
              <stop offset="100%" stop-color="#22d3ee" stop-opacity="0" />
            </linearGradient>
          </defs>
          <line x1="0" y1="50" x2="800" y2="50" stroke="#1e293b" stroke-width="2" stroke-dasharray="8 8" />
          <line x1="0" y1="115" x2="800" y2="115" stroke="#1e293b" stroke-width="2" stroke-dasharray="8 8" />
          <line x1="0" y1="175" x2="800" y2="175" stroke="#1e293b" stroke-width="2" />
          <path d="M0,160 C90,140 150,72 240,94 C330,116 400,36 500,52 C600,68 680,26 800,20 L800,185 L0,185 Z" fill="url(#gw)" />
          <path d="M0,160 C90,140 150,72 240,94 C330,116 400,36 500,52 C600,68 680,26 800,20" fill="none" stroke="#22d3ee" stroke-width="6" stroke-linecap="round" />
          <path d="M0,174 C120,162 210,140 330,146 C450,152 540,112 660,120 C730,125 765,108 800,102" fill="none" stroke="#34d399" stroke-width="5" stroke-linecap="round" />
        </svg>
      </div>
      <div class="bottom-grid">
        <div class="card" style="padding:${isUltraWide ? '20px' : '32px'};display:flex;flex-direction:column;gap:${isUltraWide ? '10px' : '16px'};">
          <div style="font-size:${isUltraWide ? '18px' : '26px'};font-weight:800;color:#22d3ee;">Multi-Protocol Endpoints</div>
          <div class="mini-item"><span>WireGuard · Lab</span><span class="mono" style="color:#34d399;">36 ms</span></div>
          <div class="mini-item"><span>VLESS · Edge</span><span class="mono" style="color:#34d399;">48 ms</span></div>
        </div>
        <div class="card" style="padding:${isUltraWide ? '20px' : '32px'};display:flex;flex-direction:column;gap:${isUltraWide ? '10px' : '16px'};">
          <div style="font-size:${isUltraWide ? '18px' : '26px'};font-weight:800;color:#34d399;">Native iOS Capabilities</div>
          <div class="mini-item"><span>On-Demand Keep-Alive</span><span style="color:#6ee7b7;">ON</span></div>
          <div class="mini-item"><span>AES-256-GCM Sync</span><span style="color:#6ee7b7;">E2EE</span></div>
        </div>
      </div>
    </div>
  </div>
</body>
</html>`;
}

async function renderTarget(outName, cssW, cssH, isUltraWide) {
  const win = new BrowserWindow({
    width: cssW,
    height: cssH,
    useContentSize: true,
    show: false,
    frame: false,
    enableLargerThanScreen: true,
    webPreferences: { offscreen: true, contextIsolation: true },
  });
  win.setContentSize(cssW, cssH);
  const tmpHtml = path.join(appstoreDir, '.tmp-hdr.html');
  fs.writeFileSync(tmpHtml, buildBannerHtml(cssW, cssH, isUltraWide), 'utf8');
  await win.loadFile(tmpHtml);
  await new Promise((r) => setTimeout(r, 320));
  const img = await win.webContents.capturePage({ x: 0, y: 0, width: cssW, height: cssH });
  const sz = img.getSize();
  const outPath = path.join(appstoreDir, outName);
  fs.writeFileSync(outPath, img.toPNG());
  console.log(`[RENDERED] ${outName} -> ${sz.width}x${sz.height}`);
  win.destroy();
  try { fs.unlinkSync(tmpHtml); } catch {}
}

app.whenReady().then(async () => {
  try {
    // 1920 x 823 @ 2x = 3840 x 1646
    await renderTarget('09-header-banner-3840x1646.png', 1920, 823, true);
    // 2622 x 1475 @ 2x = 5244 x 2950
    await renderTarget('10-universal-banner-5244x2950.png', 2622, 1475, false);
    console.log('ALL_HEADERS_RENDERED');
    app.exit(0);
  } catch (err) {
    console.error(err);
    app.exit(1);
  }
});
