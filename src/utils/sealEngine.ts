import { PDFDocument } from 'pdf-lib';
import { destroyPdfDocument, loadPdfDocument, renderPdfPageToCanvas } from './pdfjs';
import { normalizedBoxToPdfRect, rotatedRectOrigin, stripPdfMetadata } from './pdfOps';

export type SealStyle = 'circle' | 'oval' | 'rect';

export interface SealGeneratorConfig {
  style: SealStyle;
  companyName: string;
  subtitle: string;
  securityCode: string;
  color: string;
  aging: number; // 0..1 ink texture grain
}

export interface SealExtractOptions {
  threshold: number; // 15..140 redness sensitivity
  feather: number; // 5..60 edge softness
  boost: number; // 1.0..1.8 red saturation boost
  cropPadding?: number;
}

export interface PlacedSeal {
  id: string;
  pageNumber: number; // 1-based
  dataUrl: string; // transparent PNG
  x: number; // 0..1 normalized left
  y: number; // 0..1 normalized top
  width: number; // 0..1 normalized width relative to page width
  height: number; // 0..1 normalized height relative to page height
  rotation: number; // degrees clockwise
  opacity: number; // 0.1..1
}

export interface PerforationOptions {
  enabled: boolean;
  dataUrl: string;
  pages: number[]; // ordered 1-based page numbers
  sizeRatio: number; // width relative to page width (e.g. 0.22)
  yCenter: number; // 0..1 vertical position
  opacity: number;
}

/**
 * Extract red/vermilion stamp ink from a scanned/photographed image and remove paper background.
 */
export function extractRedSealFromImage(
  source: ImageData,
  options: SealExtractOptions,
): { imageData: ImageData; bounds: { x: number; y: number; w: number; h: number } } {
  const { width, height, data } = source;
  const out = new Uint8ClampedArray(data.length);
  const thr = options.threshold;
  const feather = Math.max(1, options.feather);

  let minX = width;
  let minY = height;
  let maxX = 0;
  let maxY = 0;
  let hasInk = false;

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      const r = data[i];
      const g = data[i + 1];
      const b = data[i + 2];
      const origA = data[i + 3];

      const redness = r - Math.max(g, b);
      const luma = 0.299 * r + 0.587 * g + 0.114 * b;

      // Reject bright white paper or neutral dark black printed text
      let alpha = 0;
      if (origA > 16 && redness > thr - feather && luma < 245) {
        const t = (redness - (thr - feather)) / feather;
        alpha = Math.max(0, Math.min(1, t));
        // Slight boost so mid-tone red ink looks crisp on white contracts
        alpha = Math.min(1, alpha ** 0.78);
      }

      if (alpha > 0.08) {
        hasInk = true;
        if (x < minX) minX = x;
        if (y < minY) minY = y;
        if (x > maxX) maxX = x;
        if (y > maxY) maxY = y;
      }

      // Enhance ink color so it doesn't retain muddy gray background fringe
      const boostedR = Math.min(255, Math.round(r * Math.min(1.15, options.boost) + 12));
      const cleanG = Math.round(g * (0.65 / Math.max(0.85, options.boost * 0.75)));
      const cleanB = Math.round(b * (0.65 / Math.max(0.85, options.boost * 0.75)));

      out[i] = boostedR;
      out[i + 1] = Math.min(255, cleanG);
      out[i + 2] = Math.min(255, cleanB);
      out[i + 3] = Math.round(alpha * origA);
    }
  }

  const full = new ImageData(out, width, height);
  if (!hasInk) {
    return { imageData: full, bounds: { x: 0, y: 0, w: width, h: height } };
  }

  const pad = options.cropPadding ?? 10;
  const cx = Math.max(0, minX - pad);
  const cy = Math.max(0, minY - pad);
  const cw = Math.min(width - cx, maxX - minX + 1 + pad * 2);
  const ch = Math.min(height - cy, maxY - minY + 1 + pad * 2);

  return { imageData: full, bounds: { x: cx, y: cy, w: cw, h: ch } };
}

export async function processSealFileToTransparentPng(
  dataUrl: string,
  options: SealExtractOptions,
): Promise<string> {
  const img = await loadImage(dataUrl);
  const maxDim = 900;
  const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
  const w = Math.max(1, Math.round(img.width * scale));
  const h = Math.max(1, Math.round(img.height * scale));

  const srcCanvas = document.createElement('canvas');
  srcCanvas.width = w;
  srcCanvas.height = h;
  const sctx = srcCanvas.getContext('2d');
  if (!sctx) throw new Error('无法初始化印章抠图画布');
  sctx.drawImage(img, 0, 0, w, h);

  const srcData = sctx.getImageData(0, 0, w, h);
  const { imageData, bounds } = extractRedSealFromImage(srcData, options);
  sctx.putImageData(imageData, 0, 0);

  const outCanvas = document.createElement('canvas');
  outCanvas.width = Math.max(1, bounds.w);
  outCanvas.height = Math.max(1, bounds.h);
  const octx = outCanvas.getContext('2d');
  if (!octx) throw new Error('无法输出透明印章');
  octx.drawImage(srcCanvas, bounds.x, bounds.y, bounds.w, bounds.h, 0, 0, bounds.w, bounds.h);
  return outCanvas.toDataURL('image/png');
}

function drawStar(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  outerR: number,
  innerR: number,
): void {
  ctx.beginPath();
  for (let i = 0; i < 10; i++) {
    const angle = -Math.PI / 2 + (i * Math.PI) / 5;
    const r = i % 2 === 0 ? outerR : innerR;
    const x = cx + Math.cos(angle) * r;
    const y = cy + Math.sin(angle) * r;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.closePath();
  ctx.fill();
}

function applyAgingGrain(ctx: CanvasRenderingContext2D, size: number, amount: number): void {
  if (amount <= 0.01) return;
  const imgData = ctx.getImageData(0, 0, size, size);
  const d = imgData.data;
  // Deterministic PRNG for stable grain preview
  let seed = 133791;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const i = (y * size + x) * 4;
      if (d[i + 3] < 10) continue;
      const n = rand();
      if (n < amount * 0.28) {
        d[i + 3] = Math.round(d[i + 3] * (0.25 + rand() * 0.35));
      } else if (n < amount * 0.5) {
        d[i + 3] = Math.round(d[i + 3] * 0.72);
      }
    }
  }
  ctx.putImageData(imgData, 0, 0);
}

/**
 * Generate a crisp transparent PNG Chinese electronic seal on Canvas.
 */
export function generateVectorSealDataUrl(config: SealGeneratorConfig): string {
  const size = 480;
  const cx = size / 2;
  const cy = size / 2;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('无法初始化印章生成画布');

  ctx.clearRect(0, 0, size, size);
  ctx.fillStyle = config.color;
  ctx.strokeStyle = config.color;

  if (config.style === 'circle') {
    const outerR = 210;
    ctx.lineWidth = 14;
    ctx.beginPath();
    ctx.arc(cx, cy, outerR, 0, Math.PI * 2);
    ctx.stroke();

    // Inner 5-point star
    drawStar(ctx, cx, cy, 58, 22);

    // Arc company name across the top
    const name = (config.companyName || '示例科技有限公司').trim();
    const chars = Array.from(name);
    const totalArc = Math.min(Math.PI * 1.38, Math.max(Math.PI * 0.7, chars.length * 0.23));
    const startAngle = -Math.PI / 2 - totalArc / 2;
    const textR = 160;
    const fontSize = chars.length > 14 ? 32 : chars.length > 10 ? 38 : 42;
    ctx.font = `700 ${fontSize}px "Songti SC", "STSong", "Noto Serif CJK SC", "SimSun", serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    chars.forEach((ch, idx) => {
      const ratio = chars.length === 1 ? 0.5 : idx / (chars.length - 1);
      const angle = startAngle + ratio * totalArc;
      ctx.save();
      ctx.translate(cx + Math.cos(angle) * textR, cy + Math.sin(angle) * textR);
      ctx.rotate(angle + Math.PI / 2);
      ctx.fillText(ch, 0, 0);
      ctx.restore();
    });

    // Bottom subtitle (e.g. 合同专用章)
    if (config.subtitle.trim()) {
      const subSize = config.subtitle.length > 6 ? 26 : 32;
      ctx.font = `700 ${subSize}px "Songti SC", "Noto Serif CJK SC", "SimSun", serif`;
      ctx.fillText(config.subtitle.trim(), cx, cy + 108);
    }

    // Security code curved along bottom edge
    if (config.securityCode.trim()) {
      const code = Array.from(config.securityCode.trim());
      const codeArc = Math.min(Math.PI * 0.65, code.length * 0.085);
      const codeStart = Math.PI / 2 + codeArc / 2;
      ctx.font = `600 18px "ui-monospace", "SFMono-Regular", monospace`;
      code.forEach((ch, idx) => {
        const ratio = code.length === 1 ? 0.5 : idx / (code.length - 1);
        const angle = codeStart - ratio * codeArc;
        ctx.save();
        ctx.translate(cx + Math.cos(angle) * 182, cy + Math.sin(angle) * 182);
        ctx.rotate(angle - Math.PI / 2);
        ctx.fillText(ch, 0, 0);
        ctx.restore();
      });
    }
  } else if (config.style === 'oval') {
    ctx.lineWidth = 13;
    ctx.beginPath();
    ctx.ellipse(cx, cy, 206, 134, 0, 0, Math.PI * 2);
    ctx.stroke();

    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.ellipse(cx, cy, 190, 118, 0, 0, Math.PI * 2);
    ctx.stroke();

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const title = (config.companyName || '示例科技有限公司').trim();
    ctx.font = `700 ${title.length > 10 ? 28 : 34}px "Songti SC", "Noto Serif CJK SC", "SimSun", serif`;
    ctx.fillText(title, cx, cy - 34);

    if (config.subtitle.trim()) {
      ctx.font = `700 32px "Songti SC", "Noto Serif CJK SC", "SimSun", serif`;
      ctx.fillText(config.subtitle.trim(), cx, cy + 28);
    }
    if (config.securityCode.trim()) {
      ctx.font = `600 18px "ui-monospace", monospace`;
      ctx.fillText(config.securityCode.trim(), cx, cy + 78);
    }
  } else {
    // Rectangular personal / date / verified seal
    ctx.lineWidth = 14;
    ctx.strokeRect(54, 134, size - 108, 212);
    ctx.lineWidth = 4;
    ctx.strokeRect(72, 152, size - 144, 176);

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const title = (config.companyName || '核验专用').trim();
    ctx.font = `700 ${title.length > 6 ? 40 : 54}px "Songti SC", "Noto Serif CJK SC", "SimSun", serif`;
    ctx.fillText(title, cx, cy - 16);

    if (config.subtitle.trim()) {
      ctx.font = `600 28px "ui-monospace", monospace`;
      ctx.fillText(config.subtitle.trim(), cx, cy + 48);
    }
  }

  applyAgingGrain(ctx, size, config.aging);
  return canvas.toDataURL('image/png');
}

/**
 * Create a realistic off-white scanned seal image to test the red-ink extractor immediately.
 */
export function generateSampleSealScanDataUrl(): string {
  const size = 480;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return '';

  // Slightly warm off-white paper scan background + subtle shadow gradient
  const grad = ctx.createLinearGradient(0, 0, size, size);
  grad.addColorStop(0, '#F3EFE7');
  grad.addColorStop(1, '#E6E0D4');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);

  // Subtle background printed black text to verify black text gets cleanly discarded
  ctx.fillStyle = 'rgba(40, 38, 36, 0.55)';
  ctx.font = '400 20px "PingFang SC", sans-serif';
  ctx.fillText('签署日期：2026年12月19日', 46, 398);
  ctx.fillText('（本页扫描件用于测试背景剔除）', 46, 430);

  // Draw red stamp slightly tilted
  const rawSeal = generateVectorSealDataUrl({
    style: 'circle',
    companyName: '星辰数字科技有限公司',
    subtitle: '合同专用章',
    securityCode: '1101089988210',
    color: '#D4292B',
    aging: 0.25,
  });

  // Return synchronously by drawing directly onto an offscreen canvas with slight tilt
  void rawSeal;
  ctx.save();
  ctx.translate(size / 2 + 12, size / 2 - 22);
  ctx.rotate(-0.14);
  ctx.scale(0.84, 0.84);
  ctx.strokeStyle = '#CF2B2D';
  ctx.fillStyle = '#CF2B2D';
  ctx.lineWidth = 14;
  ctx.beginPath();
  ctx.arc(0, 0, 190, 0, Math.PI * 2);
  ctx.stroke();
  drawStar(ctx, 0, 0, 52, 20);
  const chars = Array.from('星辰数字科技有限公司');
  const totalArc = Math.PI * 1.25;
  ctx.font = '700 36px "Songti SC", "Noto Serif CJK SC", "SimSun", serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  chars.forEach((ch, idx) => {
    const angle = -Math.PI / 2 - totalArc / 2 + (idx / (chars.length - 1)) * totalArc;
    ctx.save();
    ctx.translate(Math.cos(angle) * 144, Math.sin(angle) * 144);
    ctx.rotate(angle + Math.PI / 2);
    ctx.fillText(ch, 0, 0);
    ctx.restore();
  });
  ctx.font = '700 30px "Songti SC", "Noto Serif CJK SC", "SimSun", serif';
  ctx.fillText('合同专用章', 0, 96);
  ctx.restore();

  return canvas.toDataURL('image/png');
}

function dataUrlToUint8Array(dataUrl: string): Uint8Array {
  const base64 = dataUrl.split(',')[1];
  const bin = atob(base64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('图片解码失败'));
    img.src = src;
  });
}

async function sliceSealForPerforation(dataUrl: string, count: number): Promise<Uint8Array[]> {
  const img = await loadImage(dataUrl);
  const slices: Uint8Array[] = [];
  const sliceW = img.width / count;

  for (let i = 0; i < count; i++) {
    const sx = Math.floor(i * sliceW);
    const sw = Math.max(1, Math.floor((i + 1) * sliceW) - sx);
    const c = document.createElement('canvas');
    c.width = sw;
    c.height = img.height;
    const ctx = c.getContext('2d');
    if (!ctx) throw new Error('无法切分骑缝章');
    ctx.drawImage(img, sx, 0, sw, img.height, 0, 0, sw, img.height);
    slices.push(dataUrlToUint8Array(c.toDataURL('image/png')));
  }
  return slices;
}

export async function applySealsToPdf(
  pdfBytes: Uint8Array,
  seals: PlacedSeal[],
  options: {
    perforation?: PerforationOptions;
    flatten?: boolean;
    stripMetadata?: boolean;
  } = {},
): Promise<Uint8Array> {
  const doc = await PDFDocument.load(pdfBytes, { ignoreEncryption: true });
  const pages = doc.getPages();

  // Cache embedded PNGs by dataUrl
  const embedCache = new Map<string, Awaited<ReturnType<PDFDocument['embedPng']>>>();
  const getEmbedded = async (url: string) => {
    const hit = embedCache.get(url);
    if (hit) return hit;
    const img = await doc.embedPng(dataUrlToUint8Array(url));
    embedCache.set(url, img);
    return img;
  };

  for (const seal of seals) {
    const page = pages[seal.pageNumber - 1];
    if (!page) continue;
    const { width: pw, height: ph } = page.getSize();
    const img = await getEmbedded(seal.dataUrl);
    const rect = normalizedBoxToPdfRect(
      { x: seal.x, y: seal.y, width: seal.width, height: seal.height },
      pw,
      ph,
    );
    const { x, y, pdfAngle } = rotatedRectOrigin(rect, seal.rotation);
    const { degrees } = await import('pdf-lib');
    page.drawImage(img, {
      x,
      y,
      width: rect.width,
      height: rect.height,
      rotate: degrees(pdfAngle),
      opacity: seal.opacity,
    });
  }

  // Optional 跨页骑缝章 (perforation stamp along right margin)
  const perf = options.perforation;
  if (perf?.enabled && perf.pages.length >= 2 && perf.dataUrl) {
    const validPages = perf.pages.filter((p) => p >= 1 && p <= pages.length);
    if (validPages.length >= 2) {
      const slices = await sliceSealForPerforation(perf.dataUrl, validPages.length);
      for (let i = 0; i < validPages.length; i++) {
        const page = pages[validPages[i] - 1];
        const { width: pw, height: ph } = page.getSize();
        const sliceImg = await doc.embedPng(slices[i]);
        const sealH = pw * perf.sizeRatio;
        const sliceW = (sealH * sliceImg.width) / Math.max(1, sliceImg.height);
        const yBottom = ph * (1 - perf.yCenter) - sealH / 2;
        page.drawImage(sliceImg, {
          x: pw - sliceW,
          y: yBottom,
          width: sliceW,
          height: sealH,
          opacity: perf.opacity,
        });
      }
    }
  }

  if (options.stripMetadata) {
    stripPdfMetadata(doc);
  }

  const stampedBytes = await doc.save();
  if (!options.flatten) return stampedBytes;

  // Anti-extraction flatten mode: rasterize every page so seals cannot be selected/copied as separate objects
  const pdfDoc = await loadPdfDocument(stampedBytes);
  const flatDoc = await PDFDocument.create();
  for (let p = 1; p <= pdfDoc.numPages; p++) {
    const c = document.createElement('canvas');
    const info = await renderPdfPageToCanvas(pdfDoc, p, c, 2.0);
    const pngBytes = dataUrlToUint8Array(c.toDataURL('image/png'));
    const embedded = await flatDoc.embedPng(pngBytes);
    const page = flatDoc.addPage([info.cssWidth, info.cssHeight]);
    page.drawImage(embedded, { x: 0, y: 0, width: info.cssWidth, height: info.cssHeight });
  }
  await destroyPdfDocument(pdfDoc);
  stripPdfMetadata(flatDoc);
  return await flatDoc.save();
}
