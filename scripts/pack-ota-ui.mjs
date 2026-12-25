/**
 * 零依赖跨平台 OTA Web UI 增量更新包打包器
 * 将 packages/ui/dist 打包为 release-ota/omnivpn-web-ui.zip（约 250KB）
 * 并同步生成 release-ota/omnivpn-ota.json（含版本号、minNativeVersion、SHA-256）
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import zlib from 'node:zlib';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const distDir = path.join(rootDir, 'packages', 'ui', 'dist');
const outDir = path.join(rootDir, 'release-ota');

if (!fs.existsSync(path.join(distDir, 'index.html'))) {
  console.error('错误：未找到 packages/ui/dist/index.html，请先运行 npm run build:ui');
  process.exit(1);
}

// 计算标准 IEEE 802.3 CRC32 表
const crcTable = new Uint32Array(256);
for (let i = 0; i < 256; i++) {
  let c = i;
  for (let k = 0; k < 8; k++) {
    c = (c & 1) !== 0 ? (0xedb88320 ^ (c >>> 1)) >>> 0 : c >>> 1;
  }
  crcTable[i] = c >>> 0;
}

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = (crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8)) >>> 0;
  }
  return (c ^ 0xffffffff) >>> 0;
}

function collectFiles(dir, baseDir) {
  const out = [];
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, ent.name);
    if (ent.isDirectory()) {
      out.push(...collectFiles(full, baseDir));
    } else if (ent.isFile()) {
      const rel = path.relative(baseDir, full).replace(/\\/g, '/');
      out.push({ rel, full });
    }
  }
  return out.sort((a, b) => a.rel.localeCompare(b.rel));
}

function buildZipBuffer(files) {
  const localParts = [];
  const centralParts = [];
  let offset = 0;

  for (const f of files) {
    const raw = fs.readFileSync(f.full);
    const compressed = zlib.deflateRawSync(raw, { level: 9 });
    const useDeflate = compressed.length < raw.length;
    const payload = useDeflate ? compressed : raw;
    const method = useDeflate ? 8 : 0;
    const crc = crc32(raw);
    const nameBuf = Buffer.from(f.rel, 'utf8');

    // Local file header (30 bytes + filename)
    const lfh = Buffer.alloc(30);
    lfh.writeUInt32LE(0x04034b50, 0);
    lfh.writeUInt16LE(20, 4); // version needed
    lfh.writeUInt16LE(0x0800, 6); // UTF-8 flag
    lfh.writeUInt16LE(method, 8);
    lfh.writeUInt16LE(0, 10);
    lfh.writeUInt16LE(0, 12);
    lfh.writeUInt32LE(crc, 14);
    lfh.writeUInt32LE(payload.length, 18);
    lfh.writeUInt32LE(raw.length, 22);
    lfh.writeUInt16LE(nameBuf.length, 26);
    lfh.writeUInt16LE(0, 28);

    localParts.push(lfh, nameBuf, payload);

    // Central directory header (46 bytes + filename)
    const cdh = Buffer.alloc(46);
    cdh.writeUInt32LE(0x02014b50, 0);
    cdh.writeUInt16LE(20, 4);
    cdh.writeUInt16LE(20, 6);
    cdh.writeUInt16LE(0x0800, 8);
    cdh.writeUInt16LE(method, 10);
    cdh.writeUInt16LE(0, 12);
    cdh.writeUInt16LE(0, 14);
    cdh.writeUInt32LE(crc, 16);
    cdh.writeUInt32LE(payload.length, 20);
    cdh.writeUInt32LE(raw.length, 24);
    cdh.writeUInt16LE(nameBuf.length, 28);
    cdh.writeUInt16LE(0, 30);
    cdh.writeUInt16LE(0, 32);
    cdh.writeUInt16LE(0, 34);
    cdh.writeUInt16LE(0, 36);
    cdh.writeUInt32LE(0, 38);
    cdh.writeUInt32LE(offset, 42);

    centralParts.push(cdh, nameBuf);
    offset += lfh.length + nameBuf.length + payload.length;
  }

  const centralBuf = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(files.length, 8);
  eocd.writeUInt16LE(files.length, 10);
  eocd.writeUInt32LE(centralBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, centralBuf, eocd]);
}

const pkg = JSON.parse(fs.readFileSync(path.join(rootDir, 'package.json'), 'utf8'));
const version = (process.env.OTA_VERSION || pkg.version || '1.0.25').replace(/^v/i, '');
const minNativeVersion = (process.env.OTA_MIN_NATIVE_VERSION || '1.0.25').replace(/^v/i, '');

fs.mkdirSync(outDir, { recursive: true });
const files = collectFiles(distDir, distDir);
const zipBuf = buildZipBuffer(files);
const sha256 = crypto.createHash('sha256').update(zipBuf).digest('hex');

const zipPath = path.join(outDir, 'omnivpn-web-ui.zip');
const metaPath = path.join(outDir, 'omnivpn-ota.json');
fs.writeFileSync(zipPath, zipBuf);
fs.writeFileSync(
  metaPath,
  JSON.stringify(
    {
      version,
      minNativeVersion,
      fileName: 'omnivpn-web-ui.zip',
      size: zipBuf.length,
      sha256,
      fileCount: files.length,
      builtAt: new Date().toISOString(),
    },
    null,
    2,
  ),
  'utf8',
);

console.log(
  `[pack-ota-ui] 完成：${path.relative(rootDir, zipPath)} (${(zipBuf.length / 1024).toFixed(1)} KB, ${files.length} 个文件, sha256=${sha256.slice(0, 16)}...)`,
);
