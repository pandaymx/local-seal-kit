import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const OUT_DIR = path.resolve('public/icons');
fs.mkdirSync(OUT_DIR, { recursive: true });

// 1. Write crisp SVG icon (vermilion Chinese seal mark on warm paper squircle)
const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">
  <rect width="512" height="512" rx="112" fill="#FAF8F5"/>
  <rect x="28" y="28" width="456" height="456" rx="92" fill="none" stroke="#E8E1D6" stroke-width="10"/>
  <rect x="86" y="86" width="340" height="340" rx="52" fill="#C82829"/>
  <rect x="110" y="110" width="292" height="292" rx="34" fill="none" stroke="#FAF8F5" stroke-opacity="0.92" stroke-width="12"/>
  <circle cx="256" cy="256" r="110" fill="none" stroke="#FAF8F5" stroke-width="14"/>
  <polygon points="256,176 276,232 336,232 288,268 306,324 256,290 206,324 224,268 176,232 236,232" fill="#FAF8F5"/>
</svg>
`;
fs.writeFileSync(path.join(OUT_DIR, 'icon.svg'), svg, 'utf8');

// 2. Pure Node PNG encoder (RGBA -> zlib IDAT + CRC32) for crisp anti-aliased icons
const CRC_TABLE = new Uint32Array(256);
for (let i = 0; i < 256; i++) {
  let c = i;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  CRC_TABLE[i] = c >>> 0;
}

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const t = Buffer.from(type, 'ascii');
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([t, data])), 0);
  return Buffer.concat([len, t, data, crcBuf]);
}

function roundedRectSDF(px, py, cx, cy, hw, hh, r) {
  const dx = Math.abs(px - cx) - (hw - r);
  const dy = Math.abs(py - cy) - (hh - r);
  const ox = Math.max(dx, 0);
  const oy = Math.max(dy, 0);
  return Math.hypot(ox, oy) + Math.min(Math.max(dx, dy), 0) - r;
}

function starInside(px, py, cx, cy, outerR, innerR) {
  const x = px - cx;
  const y = py - cy;
  const pts = [];
  for (let i = 0; i < 10; i++) {
    const a = -Math.PI / 2 + (i * Math.PI) / 5;
    const r = i % 2 === 0 ? outerR : innerR;
    pts.push([Math.cos(a) * r, Math.sin(a) * r]);
  }
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const xi = pts[i][0],
      yi = pts[i][1];
    const xj = pts[j][0],
      yj = pts[j][1];
    const intersect = yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi + 1e-9) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

function blendPixel(buf, idx, r, g, b, a) {
  const sa = Math.max(0, Math.min(1, a));
  const dr = buf[idx],
    dg = buf[idx + 1],
    db = buf[idx + 2],
    da = buf[idx + 3] / 255;
  const oa = sa + da * (1 - sa);
  if (oa <= 0) return;
  buf[idx] = Math.round((r * sa + dr * da * (1 - sa)) / oa);
  buf[idx + 1] = Math.round((g * sa + dg * da * (1 - sa)) / oa);
  buf[idx + 2] = Math.round((b * sa + db * da * (1 - sa)) / oa);
  buf[idx + 3] = Math.round(oa * 255);
}

function renderIconPng(size) {
  const rgba = Buffer.alloc(size * size * 4);
  const s = size / 512;
  const cx = 256,
    cy = 256;

  // 2x2 supersampling for crisp edges
  const samples = [
    [-0.25, -0.25],
    [0.25, -0.25],
    [-0.25, 0.25],
    [0.25, 0.25],
  ];

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let rAcc = 0,
        gAcc = 0,
        bAcc = 0,
        aAcc = 0;
      for (const [ox, oy] of samples) {
        const px = (x + 0.5 + ox) / s;
        const py = (y + 0.5 + oy) / s;
        const tmp = [0, 0, 0, 0];

        // Outer warm paper background
        const bgSdf = roundedRectSDF(px, py, cx, cy, 256, 256, 112);
        if (bgSdf <= 0) {
          tmp[0] = 250;
          tmp[1] = 248;
          tmp[2] = 245;
          tmp[3] = 255;
        }
        // Subtle inner paper border
        const borderSdf = Math.abs(roundedRectSDF(px, py, cx, cy, 228, 228, 92)) - 5;
        if (borderSdf <= 0) {
          blendPixel(tmp, 0, 232, 225, 214, 1);
        }
        // Vermilion seal square
        const sealSdf = roundedRectSDF(px, py, cx, cy, 170, 170, 52);
        if (sealSdf <= 0) {
          blendPixel(tmp, 0, 200, 40, 41, 1);
        }
        // Inner white rounded frame
        const innerFrameSdf = Math.abs(roundedRectSDF(px, py, cx, cy, 146, 146, 34)) - 6;
        if (innerFrameSdf <= 0) {
          blendPixel(tmp, 0, 250, 248, 245, 0.92);
        }
        // White seal ring
        const ringDist = Math.abs(Math.hypot(px - cx, py - cy) - 110) - 7;
        if (ringDist <= 0) {
          blendPixel(tmp, 0, 250, 248, 245, 1);
        }
        // 5-point star
        if (starInside(px, py, cx, cy, 80, 32)) {
          blendPixel(tmp, 0, 250, 248, 245, 1);
        }

        rAcc += tmp[0];
        gAcc += tmp[1];
        bAcc += tmp[2];
        aAcc += tmp[3];
      }
      const idx = (y * size + x) * 4;
      rgba[idx] = Math.round(rAcc / 4);
      rgba[idx + 1] = Math.round(gAcc / 4);
      rgba[idx + 2] = Math.round(bAcc / 4);
      rgba[idx + 3] = Math.round(aAcc / 4);
    }
  }

  const stride = size * 4;
  const raw = Buffer.alloc((stride + 1) * size);
  for (let y = 0; y < size; y++) {
    raw[y * (stride + 1)] = 0; // filter type None
    rgba.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  }

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const idat = zlib.deflateSync(raw, { level: 9 });
  return Buffer.concat([
    sig,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', idat),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

fs.writeFileSync(path.join(OUT_DIR, 'icon-192.png'), renderIconPng(192));
fs.writeFileSync(path.join(OUT_DIR, 'icon-512.png'), renderIconPng(512));
console.log('Generated public/icons/icon.svg, icon-192.png, icon-512.png');
