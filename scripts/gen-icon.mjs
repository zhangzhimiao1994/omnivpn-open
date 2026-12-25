/**
 * 全平台高清应用图标生成器（纯 Node + node:zlib，零原生图像库依赖，跨 Windows/macOS/Linux CI 通用）
 * 优先读取官方母版 docs/assets/app-icon-master-1024.png（方案 F · 深紫罗兰水晶折纸），
 * 通过标准 PNG 解码 + 区域平均抗锯齿缩放，自动输出：
 * - Desktop: apps/desktop/build/icon.png (512x512) + apps/desktop/build/icon.ico (16/32/48/256px)
 * - Android: res/mipmap-{mdpi,hdpi,xhdpi,xxhdpi,xxxhdpi}/ic_launcher.png & ic_launcher_round.png
 * - Web UI:  packages/ui/public/favicon.png (128x128) & website/favicon.png (128x128)
 * - iOS:     apps/ios/OmniVPN/Resources/AppIcon.png (512x512) & AppIcon-1024.png (原样无 Alpha RGB)
 * - Harmony: apps/harmonyos/AppScope/resources/base/media/app_icon.png (256x256)
 */
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const masterPath = path.join(rootDir, 'docs', 'assets', 'app-icon-master-1024.png');

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
  }
  return (c ^ 0xffffffff) >>> 0;
}

function makePngChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

function paethPredictor(a, b, c) {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  if (pb <= pc) return b;
  return c;
}

/** 纯 Node 解码标准 8-bit RGB (colorType=2) 或 RGBA (colorType=6) PNG 为 RGBA Uint8Array */
function decodePng(buf) {
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  if (!buf.subarray(0, 8).equals(sig)) {
    throw new Error('无效 PNG 文件头');
  }
  let width = 0;
  let height = 0;
  let bitDepth = 0;
  let colorType = 0;
  const idatChunks = [];
  let pos = 8;
  while (pos + 8 <= buf.length) {
    const length = buf.readUInt32BE(pos);
    const type = buf.toString('ascii', pos + 4, pos + 8);
    const data = buf.subarray(pos + 8, pos + 8 + length);
    if (type === 'IHDR') {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      bitDepth = data[8];
      colorType = data[9];
    } else if (type === 'IDAT') {
      idatChunks.push(data);
    } else if (type === 'IEND') {
      break;
    }
    pos += 12 + length;
  }
  if (bitDepth !== 8 || (colorType !== 2 && colorType !== 6)) {
    throw new Error(`暂不支持的 PNG 格式: bitDepth=${bitDepth}, colorType=${colorType}`);
  }
  const bpp = colorType === 6 ? 4 : 3;
  const stride = width * bpp;
  const inflated = zlib.inflateSync(Buffer.concat(idatChunks));
  const raw = new Uint8Array(height * stride);

  for (let y = 0; y < height; y++) {
    const filter = inflated[y * (stride + 1)];
    const rowOff = y * (stride + 1) + 1;
    const outOff = y * stride;
    for (let x = 0; x < stride; x++) {
      const val = inflated[rowOff + x];
      const left = x >= bpp ? raw[outOff + x - bpp] : 0;
      const up = y > 0 ? raw[outOff - stride + x] : 0;
      const upLeft = y > 0 && x >= bpp ? raw[outOff - stride + x - bpp] : 0;
      let recon = val;
      if (filter === 1) recon = (val + left) & 0xff;
      else if (filter === 2) recon = (val + up) & 0xff;
      else if (filter === 3) recon = (val + ((left + up) >>> 1)) & 0xff;
      else if (filter === 4) recon = (val + paethPredictor(left, up, upLeft)) & 0xff;
      raw[outOff + x] = recon;
    }
  }

  const rgba = new Uint8Array(width * height * 4);
  for (let i = 0, j = 0; i < width * height; i++, j += bpp) {
    rgba[i * 4] = raw[j];
    rgba[i * 4 + 1] = raw[j + 1];
    rgba[i * 4 + 2] = raw[j + 2];
    rgba[i * 4 + 3] = bpp === 4 ? raw[j + 3] : 255;
  }
  return { width, height, rgba };
}

/** 高质量区域平均缩放 + 自适应图标安全区前景渲染（108dp 画布，中间 72dp 安全区缩放母版，四周无缝填充深紫罗兰底色） */
function renderAdaptiveForeground(master, size) {
  const raw = Buffer.alloc((size * 4 + 1) * size);
  // 取母版左上角边缘像素作为无缝延伸底色
  const bgR = master.rgba[0];
  const bgG = master.rgba[1];
  const bgB = master.rgba[2];
  // 留出 14% 四周边距，确保圆形/超椭圆/圆角矩形遮罩下水晶纸飞机完整居中不被裁切
  const pad = Math.round(size * 0.14);
  const innerSize = Math.max(1, size - pad * 2);
  const scaleX = master.width / innerSize;
  const scaleY = master.height / innerSize;

  for (let y = 0; y < size; y++) {
    const rowStart = y * (size * 4 + 1);
    raw[rowStart] = 0;
    const iy = y - pad;
    for (let x = 0; x < size; x++) {
      const idx = rowStart + 1 + x * 4;
      const ix = x - pad;
      if (ix < 0 || ix >= innerSize || iy < 0 || iy >= innerSize) {
        raw[idx] = bgR;
        raw[idx + 1] = bgG;
        raw[idx + 2] = bgB;
        raw[idx + 3] = 255;
        continue;
      }
      const x0 = Math.floor(ix * scaleX);
      const x1 = Math.min(master.width, Math.max(x0 + 1, Math.ceil((ix + 1) * scaleX)));
      const y0 = Math.floor(iy * scaleY);
      const y1 = Math.min(master.height, Math.max(y0 + 1, Math.ceil((iy + 1) * scaleY)));
      let sr = 0;
      let sg = 0;
      let sb = 0;
      let count = 0;
      for (let sy = y0; sy < y1; sy++) {
        const sRow = sy * master.width * 4;
        for (let sx = x0; sx < x1; sx++) {
          const si = sRow + sx * 4;
          sr += master.rgba[si];
          sg += master.rgba[si + 1];
          sb += master.rgba[si + 2];
          count++;
        }
      }
      raw[idx] = Math.round(sr / count);
      raw[idx + 1] = Math.round(sg / count);
      raw[idx + 2] = Math.round(sb / count);
      raw[idx + 3] = 255;
    }
  }

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    makePngChunk('IHDR', ihdr),
    makePngChunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
    makePngChunk('IEND', Buffer.alloc(0)),
  ]);
}

/** 高质量区域平均缩放 + 平滑抗锯齿圆角/圆形遮罩 */
function renderFromMaster(master, size, roundShape = false, opaqueSquare = false) {
  const raw = Buffer.alloc((size * 4 + 1) * size);
  const scaleX = master.width / size;
  const scaleY = master.height / size;
  const aaWidth = 2.0 / size; // 1 像素平滑抗锯齿过渡带

  for (let y = 0; y < size; y++) {
    const rowStart = y * (size * 4 + 1);
    raw[rowStart] = 0;
    const y0 = Math.floor(y * scaleY);
    const y1 = Math.min(master.height, Math.max(y0 + 1, Math.ceil((y + 1) * scaleY)));

    for (let x = 0; x < size; x++) {
      const idx = rowStart + 1 + x * 4;
      const nx = ((x + 0.5) / size) * 2 - 1;
      const ny = ((y + 0.5) / size) * 2 - 1;

      let maskAlpha = 1.0;
      if (!opaqueSquare) {
        let sdf = 0;
        if (roundShape) {
          sdf = Math.hypot(nx, ny) - 0.96;
        } else {
          const ax = Math.abs(nx);
          const ay = Math.abs(ny);
          sdf = Math.hypot(Math.max(0, ax - 0.64), Math.max(0, ay - 0.64)) - 0.34;
        }
        if (sdf >= aaWidth) {
          raw[idx] = 0; raw[idx + 1] = 0; raw[idx + 2] = 0; raw[idx + 3] = 0;
          continue;
        }
        if (sdf > -aaWidth) {
          maskAlpha = 0.5 - sdf / (2 * aaWidth);
        }
      }

      const x0 = Math.floor(x * scaleX);
      const x1 = Math.min(master.width, Math.max(x0 + 1, Math.ceil((x + 1) * scaleX)));
      let sr = 0;
      let sg = 0;
      let sb = 0;
      let sa = 0;
      let count = 0;
      for (let sy = y0; sy < y1; sy++) {
        const sRow = sy * master.width * 4;
        for (let sx = x0; sx < x1; sx++) {
          const si = sRow + sx * 4;
          sr += master.rgba[si];
          sg += master.rgba[si + 1];
          sb += master.rgba[si + 2];
          sa += master.rgba[si + 3];
          count++;
        }
      }
      raw[idx] = Math.round(sr / count);
      raw[idx + 1] = Math.round(sg / count);
      raw[idx + 2] = Math.round(sb / count);
      raw[idx + 3] = opaqueSquare ? 255 : Math.round((sa / count) * maskAlpha);
    }
  }

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    makePngChunk('IHDR', ihdr),
    makePngChunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
    makePngChunk('IEND', Buffer.alloc(0)),
  ]);
}

/** 将多尺寸 PNG 封装为标准 Windows .ico 文件（Vista+ 支持内嵌 PNG） */
function buildIcoFromPngs(pngList) {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(pngList.length, 4);

  const entries = [];
  let offset = 6 + pngList.length * 16;
  for (const item of pngList) {
    const entry = Buffer.alloc(16);
    entry[0] = item.size >= 256 ? 0 : item.size;
    entry[1] = item.size >= 256 ? 0 : item.size;
    entry[2] = 0;
    entry[3] = 0;
    entry.writeUInt16LE(1, 4);
    entry.writeUInt16LE(32, 6);
    entry.writeUInt32LE(item.buf.length, 8);
    entry.writeUInt32LE(offset, 12);
    entries.push(entry);
    offset += item.buf.length;
  }
  return Buffer.concat([header, ...entries, ...pngList.map((i) => i.buf)]);
}

function writeOut(relPath, buf) {
  const full = path.join(rootDir, relPath);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, buf);
}

if (!fs.existsSync(masterPath)) {
  throw new Error(`缺少官方主图标母版: ${masterPath}`);
}

const masterBuf = fs.readFileSync(masterPath);
const masterImg = decodePng(masterBuf);

// 1. Desktop (PNG + 多尺寸 ICO)
const png512 = renderFromMaster(masterImg, 512, false, false);
writeOut('apps/desktop/build/icon.png', png512);
const ico = buildIcoFromPngs([
  { size: 16, buf: renderFromMaster(masterImg, 16, false, false) },
  { size: 32, buf: renderFromMaster(masterImg, 32, false, false) },
  { size: 48, buf: renderFromMaster(masterImg, 48, false, false) },
  { size: 64, buf: renderFromMaster(masterImg, 64, false, false) },
  { size: 128, buf: renderFromMaster(masterImg, 128, false, false) },
  { size: 256, buf: renderFromMaster(masterImg, 256, false, false) },
]);
writeOut('apps/desktop/build/icon.ico', ico);

// 2. Android 全套 mipmap 图标（传统方形/圆形 + Android 8+ Adaptive Icon + 状态栏/快捷磁贴纯白纸飞机矢量图）
const androidSizes = [
  ['mipmap-mdpi', 48, 108],
  ['mipmap-hdpi', 72, 162],
  ['mipmap-xhdpi', 96, 216],
  ['mipmap-xxhdpi', 144, 324],
  ['mipmap-xxxhdpi', 192, 432],
];
for (const [folder, sz, fgSz] of androidSizes) {
  writeOut(`apps/android/app/src/main/res/${folder}/ic_launcher.png`, renderFromMaster(masterImg, sz, false, false));
  writeOut(`apps/android/app/src/main/res/${folder}/ic_launcher_round.png`, renderFromMaster(masterImg, sz, true, false));
  writeOut(`apps/android/app/src/main/res/${folder}/ic_launcher_foreground.png`, renderAdaptiveForeground(masterImg, fgSz));
}

const bgHex = `#${masterImg.rgba[0].toString(16).padStart(2, '0')}${masterImg.rgba[1].toString(16).padStart(2, '0')}${masterImg.rgba[2].toString(16).padStart(2, '0')}`.toUpperCase();
writeOut(
  'apps/android/app/src/main/res/drawable/ic_launcher_background.xml',
  Buffer.from(
    `<?xml version="1.0" encoding="utf-8"?>\n<shape xmlns:android="http://schemas.android.com/apk/res/android" android:shape="rectangle">\n    <solid android:color="${bgHex}" />\n</shape>\n`,
    'utf8',
  ),
);
const adaptiveXml = `<?xml version="1.0" encoding="utf-8"?>\n<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android">\n    <background android:drawable="@drawable/ic_launcher_background" />\n    <foreground android:drawable="@mipmap/ic_launcher_foreground" />\n</adaptive-icon>\n`;
writeOut('apps/android/app/src/main/res/mipmap-anydpi-v26/ic_launcher.xml', Buffer.from(adaptiveXml, 'utf8'));
writeOut('apps/android/app/src/main/res/mipmap-anydpi-v26/ic_launcher_round.xml', Buffer.from(adaptiveXml, 'utf8'));

// 纯白透明折纸飞机单色矢量图（专供 Android 状态栏通知小图标 & 控制中心快捷开关磁贴）
const statVectorXml = `<?xml version="1.0" encoding="utf-8"?>
<vector xmlns:android="http://schemas.android.com/apk/res/android"
    android:width="24dp"
    android:height="24dp"
    android:viewportWidth="24"
    android:viewportHeight="24">
    <path
        android:fillColor="#FFFFFFFF"
        android:pathData="M21.4,3.1c-0.4,-0.3 -1.0,-0.3 -1.5,-0.1L2.7,10.6c-0.6,0.3 -0.9,0.9 -0.8,1.5c0.1,0.6 0.6,1.1 1.2,1.2l5.2,1.1l1.8,5.5c0.2,0.6 0.7,1.0 1.3,1.0c0.1,0 0.2,0 0.3,0c0.5,-0.1 0.9,-0.4 1.1,-0.9l2.0,-3.9l3.7,2.4c0.3,0.2 0.7,0.3 1.1,0.2c0.6,-0.1 1.0,-0.6 1.1,-1.2l1.4,-13.0C22.1,3.9 21.8,3.4 21.4,3.1zM10.1,13.5l8.3,-7.2l-6.4,8.6l-0.7,3.3l-1.2,-3.9V13.5z" />
</vector>
`;
writeOut('apps/android/app/src/main/res/drawable/ic_stat_omnivpn.xml', Buffer.from(statVectorXml, 'utf8'));

// 3. Web UI & 官网 Favicon / iOS Asset Catalog (直接原样输出无 Alpha 1024 RGB 母版) / HarmonyOS
const favicon128 = renderFromMaster(masterImg, 128, false, false);
writeOut('packages/ui/public/favicon.png', favicon128);
writeOut('website/favicon.png', favicon128);
writeOut('apps/ios/OmniVPN/Resources/AppIcon.png', png512);
writeOut('apps/ios/OmniVPN/Assets.xcassets/Contents.json', Buffer.from(JSON.stringify({
  info: { author: 'xcode', version: 1 },
}, null, 2) + '\n', 'utf8'));
// iOS AppIcon-1024 直接保留无透明通道 24-bit RGB 原图
writeOut('apps/ios/OmniVPN/Assets.xcassets/AppIcon.appiconset/AppIcon-1024.png', masterBuf);
writeOut('apps/ios/OmniVPN/Assets.xcassets/AppIcon.appiconset/Contents.json', Buffer.from(JSON.stringify({
  images: [
    {
      filename: 'AppIcon-1024.png',
      idiom: 'universal',
      platform: 'ios',
      size: '1024x1024',
    },
  ],
  info: { author: 'xcode', version: 1 },
}, null, 2) + '\n', 'utf8'));
writeOut('apps/harmonyos/AppScope/resources/base/media/app_icon.png', renderFromMaster(masterImg, 256, false, false));

console.log(`全平台高清图标已由母版 (${masterImg.width}x${masterImg.height}) 生成完成 (Desktop PNG/ICO, Android mipmap x5, Web/Site Favicon, iOS AppIcon 1024px RGB, HarmonyOS)`);
