/**
 * OmniVPN App Store「产品页面信息 → 标题 / 搜索结果」专用横幅素材生成器
 * 以 2x 离屏渲染输出原生 4K (3840 x 2560)，再由 Pillow 超采样生成 1920 x 1280 RGB PNG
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

const HTML_BANNER = `<!DOCTYPE html>
<html>
<head>
<meta charset="UTF-8" />
<style>
* { box-sizing: border-box; margin: 0; padding: 0; }
html, body {
  width: 1920px; height: 1280px; overflow: hidden;
  font-family: -apple-system, BlinkMacSystemFont, "SF Pro Display", "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
  color: #f8fafc;
  background:
    radial-gradient(circle at 16% 18%, rgba(34, 211, 238, 0.28), transparent 44%),
    radial-gradient(circle at 84% 82%, rgba(52, 211, 153, 0.24), transparent 46%),
    radial-gradient(circle at 60% 20%, rgba(56, 189, 248, 0.14), transparent 36%),
    linear-gradient(135deg, #020617 0%, #09132a 52%, #042f2e 100%);
}
.mono { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; }
.wrap {
  width: 100%; height: 100%;
  padding: 108px 116px;
  display: grid;
  grid-template-columns: 0.96fr 1.04fr;
  gap: 72px;
  align-items: center;
}
.left {
  display: flex; flex-direction: column; gap: 30px;
}
.brand-row {
  display: flex; align-items: center; gap: 28px;
}
.icon-box {
  width: 148px; height: 148px; border-radius: 34px; overflow: hidden;
  box-shadow: 0 24px 60px rgba(2, 6, 23, 0.78), 0 0 0 2px rgba(255, 255, 255, 0.14);
  flex-shrink: 0;
}
.icon-box img { width: 100%; height: 100%; display: block; }
.eyebrow {
  display: inline-flex; align-items: center; gap: 10px;
  padding: 8px 20px; border-radius: 999px;
  background: rgba(15, 23, 42, 0.8);
  border: 1.5px solid rgba(34, 211, 238, 0.45);
  color: #22d3ee; font-size: 20px; font-weight: 800; letter-spacing: 1.6px;
  margin-bottom: 12px;
}
.brand-name {
  font-size: 64px; font-weight: 900; letter-spacing: -1.5px; line-height: 1.05;
}
.headline {
  font-size: 74px; font-weight: 900; line-height: 1.1; letter-spacing: -1.8px;
}
.grad {
  background: linear-gradient(95deg, #22d3ee 0%, #34d399 60%, #a7f3d0 100%);
  -webkit-background-clip: text; background-clip: text; color: transparent;
}
.desc {
  font-size: 28px; color: #cbd5e1; line-height: 1.5; max-width: 720px;
}
.pills {
  display: flex; flex-wrap: wrap; gap: 14px; margin-top: 6px;
}
.pill {
  padding: 12px 22px; border-radius: 999px;
  background: rgba(15, 23, 42, 0.8);
  border: 1.5px solid rgba(51, 65, 85, 0.85);
  font-size: 22px; font-weight: 700; color: #e2e8f0;
}
.pill.accent {
  background: rgba(6, 78, 59, 0.35);
  border-color: rgba(52, 211, 153, 0.5);
  color: #6ee7b7;
}

/* 右侧双层玻璃仪表盘组合 */
.right {
  position: relative;
  display: flex; flex-direction: column; gap: 26px;
}
.card {
  background: rgba(15, 23, 42, 0.82);
  border: 2px solid rgba(51, 65, 85, 0.85);
  border-radius: 34px;
  padding: 36px;
  box-shadow: 0 36px 90px rgba(2, 6, 23, 0.7);
}
.card-main {
  background: linear-gradient(145deg, rgba(8, 51, 68, 0.62), rgba(15, 23, 42, 0.88));
  border-color: rgba(34, 211, 238, 0.5);
}
.status-row {
  display: flex; align-items: center; justify-content: space-between; margin-bottom: 24px;
}
.conn-pill {
  display: inline-flex; align-items: center; gap: 10px;
  padding: 8px 18px; border-radius: 999px;
  background: rgba(16, 185, 129, 0.18); border: 1.5px solid rgba(52, 211, 153, 0.5);
  color: #6ee7b7; font-size: 20px; font-weight: 800;
}
.dot { width: 12px; height: 12px; border-radius: 50%; background: #34d399; box-shadow: 0 0 12px #34d399; }
.metrics-3 {
  display: grid; grid-template-columns: repeat(3, 1fr); gap: 16px; margin-bottom: 24px;
}
.mbox {
  background: rgba(2, 6, 23, 0.65); border: 1.5px solid #1e293b; border-radius: 20px; padding: 20px 22px;
}
.mlabel { font-size: 16px; color: #94a3b8; font-weight: 700; letter-spacing: 0.8px; }
.mval { font-size: 34px; font-weight: 900; margin-top: 6px; }
.bottom-grid {
  display: grid; grid-template-columns: 1fr 1fr; gap: 22px;
}
.mini-item {
  display: flex; align-items: center; justify-content: space-between;
  padding: 16px 20px; border-radius: 18px;
  background: rgba(2, 6, 23, 0.6); border: 1.5px solid #1e293b;
  font-size: 20px; font-weight: 700;
}
</style>
</head>
<body>
  <div class="wrap">
    <div class="left">
      <div class="brand-row">
        <div class="icon-box">
          <img src="data:image/png;base64,${iconB64}" alt="OmniVPN" />
        </div>
        <div>
          <div class="eyebrow">OPEN-SOURCE · iOS &amp; iPadOS</div>
          <div class="brand-name">OmniVPN</div>
        </div>
      </div>

      <div class="headline">
        Multi-Protocol Proxy<br />
        <span class="grad">&amp; Smart Tunnel</span>
      </div>

      <div class="desc">
        Rule-based routing, native Libbox low-memory engine, live latency diagnostics, and zero-knowledge AES-256-GCM multi-device sync.
      </div>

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
            <div style="font-size:18px;color:#67e8f9;font-weight:700;">ACTIVE TUNNEL · RULE ROUTING</div>
            <div style="font-size:34px;font-weight:900;margin-top:4px;">US-West Self-Hosted</div>
          </div>
          <div class="conn-pill"><span class="dot"></span>Connected · 48 ms</div>
        </div>

        <div class="metrics-3">
          <div class="mbox">
            <div class="mlabel">DOWNLOAD</div>
            <div class="mval mono" style="color:#22d3ee;">42.6 MB/s</div>
          </div>
          <div class="mbox">
            <div class="mlabel">UPLOAD</div>
            <div class="mval mono" style="color:#34d399;">8.4 MB/s</div>
          </div>
          <div class="mbox">
            <div class="mlabel">TUNNEL MEM</div>
            <div class="mval mono" style="color:#a5f3fc;">18 MB</div>
          </div>
        </div>

        <svg width="100%" height="190" viewBox="0 0 800 190" xmlns="http://www.w3.org/2000/svg">
          <defs>
            <linearGradient id="bgWave" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stop-color="#22d3ee" stop-opacity="0.45" />
              <stop offset="100%" stop-color="#22d3ee" stop-opacity="0" />
            </linearGradient>
          </defs>
          <line x1="0" y1="50" x2="800" y2="50" stroke="#1e293b" stroke-width="2" stroke-dasharray="8 8" />
          <line x1="0" y1="115" x2="800" y2="115" stroke="#1e293b" stroke-width="2" stroke-dasharray="8 8" />
          <line x1="0" y1="175" x2="800" y2="175" stroke="#1e293b" stroke-width="2" />
          <path d="M0,160 C90,140 150,72 240,94 C330,116 400,36 500,52 C600,68 680,26 800,20 L800,185 L0,185 Z" fill="url(#bgWave)" />
          <path d="M0,160 C90,140 150,72 240,94 C330,116 400,36 500,52 C600,68 680,26 800,20" fill="none" stroke="#22d3ee" stroke-width="6" stroke-linecap="round" />
          <path d="M0,174 C120,162 210,140 330,146 C450,152 540,112 660,120 C730,125 765,108 800,102" fill="none" stroke="#34d399" stroke-width="5" stroke-linecap="round" />
        </svg>
      </div>

      <div class="bottom-grid">
        <div class="card" style="padding:28px;display:flex;flex-direction:column;gap:14px;">
          <div style="font-size:22px;font-weight:800;color:#22d3ee;">Multi-Protocol Endpoints</div>
          <div class="mini-item"><span>WireGuard · Lab</span><span class="mono" style="color:#34d399;">36 ms</span></div>
          <div class="mini-item"><span>VLESS · Edge</span><span class="mono" style="color:#34d399;">48 ms</span></div>
          <div class="mini-item"><span>Hysteria2 · Fast</span><span class="mono" style="color:#34d399;">54 ms</span></div>
        </div>
        <div class="card" style="padding:28px;display:flex;flex-direction:column;gap:14px;">
          <div style="font-size:22px;font-weight:800;color:#34d399;">Native iOS Capabilities</div>
          <div class="mini-item"><span>On-Demand Keep-Alive</span><span style="color:#6ee7b7;">ON</span></div>
          <div class="mini-item"><span>QR &amp; URI Auto Import</span><span style="color:#6ee7b7;">✓</span></div>
          <div class="mini-item"><span>AES-256-GCM Sync</span><span style="color:#6ee7b7;">E2EE</span></div>
        </div>
      </div>
    </div>
  </div>
</body>
</html>`;

app.whenReady().then(async () => {
  try {
    const win = new BrowserWindow({
      width: 1920,
      height: 1280,
      useContentSize: true,
      show: false,
      frame: false,
      enableLargerThanScreen: true,
      webPreferences: {
        offscreen: true,
        contextIsolation: true,
      },
    });
    win.setContentSize(1920, 1280);
    const tmpHtml = path.join(appstoreDir, '.tmp-banner.html');
    fs.writeFileSync(tmpHtml, HTML_BANNER, 'utf8');
    await win.loadFile(tmpHtml);
    await new Promise((r) => setTimeout(r, 350));
    const img = await win.webContents.capturePage({ x: 0, y: 0, width: 1920, height: 1280 });
    const sz = img.getSize();
    const out4k = path.join(appstoreDir, '08-search-result-banner-3840x2560.png');
    fs.writeFileSync(out4k, img.toPNG());
    console.log(`[RENDERED_BANNER] ${out4k} -> ${sz.width}x${sz.height}`);
    win.destroy();
    try { fs.unlinkSync(tmpHtml); } catch {}
    app.exit(0);
  } catch (err) {
    console.error(err);
    app.exit(1);
  }
});
