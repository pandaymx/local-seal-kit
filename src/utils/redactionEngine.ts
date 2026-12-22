import { PDFDocument } from 'pdf-lib';
import {
  destroyPdfDocument,
  extractPageTextRuns,
  loadPdfDocument,
  renderPdfPageToCanvas,
  type NormalizedBox,
} from './pdfjs';
import type { PDFDocumentProxy } from 'pdfjs-dist/types/src/display/api';
import { stripPdfMetadata } from './pdfOps';

export type RedactionStyle = 'black' | 'white' | 'mosaic' | 'blur';

export interface RedactionBox extends NormalizedBox {
  id: string;
  pageNumber: number;
  label?: string;
  autoDetected?: boolean;
}

export interface WatermarkConfig {
  enabled: boolean;
  text: string;
  opacity: number; // 0.05..0.5
  angle: number; // degrees e.g. -28
  fontSize: number; // px at scale 1
  color: string;
}

interface PiiRule {
  label: string;
  regex: RegExp;
}

const PII_RULES: PiiRule[] = [
  {
    label: '身份证号',
    regex: /\b[1-9]\d{5}(?:19|20)\d{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])\d{3}[\dXx]\b/g,
  },
  {
    label: '信用代码',
    regex: /\b[0-9A-HJ-NPQRTUWXY]{2}\d{6}[0-9A-HJ-NPQRTUWXY]{10}\b/g,
  },
  {
    label: '银行卡号',
    regex: /\b(?:\d[ -]?){16,19}\b/g,
  },
  {
    label: '手机号',
    regex: /\b1[3-9]\d{9}\b/g,
  },
  {
    label: '邮箱',
    regex: /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g,
  },
];

export async function detectPiiOnPage(
  doc: PDFDocumentProxy,
  pageNumber: number,
): Promise<RedactionBox[]> {
  const runs = await extractPageTextRuns(doc, pageNumber);
  const found: RedactionBox[] = [];
  let seq = 0;

  for (const run of runs) {
    const text = run.str;
    const len = Math.max(1, text.length);
    const matchedSpans: Array<{ start: number; end: number }> = [];

    for (const rule of PII_RULES) {
      rule.regex.lastIndex = 0;
      let match: RegExpExecArray | null;
      while ((match = rule.regex.exec(text)) !== null) {
        const matched = match[0];
        const mStart = match.index;
        const mEnd = mStart + matched.length;
        // Avoid matching short dates or random numbers as bank cards
        if (rule.label === '银行卡号' && matched.replace(/\D/g, '').length < 16) continue;
        // Skip duplicate/overlapping detections on the same text span (e.g. 18-digit ID also matching credit code)
        const overlaps = matchedSpans.some((s) => mStart < s.end && mEnd > s.start);
        if (overlaps) continue;
        matchedSpans.push({ start: mStart, end: mEnd });

        const startRatio = mStart / len;
        const widthRatio = matched.length / len;
        const padX = 0.004;
        const padY = 0.002;

        const box: RedactionBox = {
          id: `pii-${pageNumber}-${++seq}-${Date.now()}`,
          pageNumber,
          label: `${rule.label}: ${matched.slice(0, 4)}***`,
          autoDetected: true,
          x: Math.max(0, run.box.x + run.box.width * startRatio - padX),
          y: Math.max(0, run.box.y - padY),
          width: Math.min(1, run.box.width * widthRatio + padX * 2),
          height: Math.min(1, run.box.height + padY * 2),
        };
        found.push(box);
      }
    }
  }

  return found;
}

/**
 * Destructively paint redaction boxes and optional diagonal watermark directly onto a canvas bitmap.
 */
export function paintRedactionsAndWatermark(
  canvas: HTMLCanvasElement,
  boxes: NormalizedBox[],
  style: RedactionStyle,
  watermark: WatermarkConfig,
): void {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const cw = canvas.width;
  const ch = canvas.height;

  for (const box of boxes) {
    const x = Math.max(0, Math.floor(box.x * cw));
    const y = Math.max(0, Math.floor(box.y * ch));
    const w = Math.max(2, Math.min(cw - x, Math.ceil(box.width * cw)));
    const h = Math.max(2, Math.min(ch - y, Math.ceil(box.height * ch)));

    if (style === 'black') {
      ctx.fillStyle = '#000000';
      ctx.fillRect(x, y, w, h);
    } else if (style === 'white') {
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(x, y, w, h);
    } else if (style === 'mosaic') {
      const block = Math.max(8, Math.round(Math.min(cw, ch) * 0.014));
      const imgData = ctx.getImageData(x, y, w, h);
      const d = imgData.data;
      for (let by = 0; by < h; by += block) {
        for (let bx = 0; bx < w; bx += block) {
          let r = 0,
            g = 0,
            b = 0,
            count = 0;
          const maxY = Math.min(h, by + block);
          const maxX = Math.min(w, bx + block);
          for (let py = by; py < maxY; py++) {
            for (let px = bx; px < maxX; px++) {
              const i = (py * w + px) * 4;
              r += d[i];
              g += d[i + 1];
              b += d[i + 2];
              count++;
            }
          }
          if (count === 0) continue;
          ctx.fillStyle = `rgb(${Math.round(r / count)},${Math.round(g / count)},${Math.round(b / count)})`;
          ctx.fillRect(x + bx, y + by, maxX - bx, maxY - by);
        }
      }
    } else {
      // Heavy destructive pixelation + blur fallback
      const tmp = document.createElement('canvas');
      tmp.width = w;
      tmp.height = h;
      const tctx = tmp.getContext('2d');
      if (tctx) {
        tctx.filter = `blur(${Math.max(8, Math.round(Math.min(w, h) * 0.25))}px)`;
        tctx.drawImage(canvas, x, y, w, h, 0, 0, w, h);
        ctx.drawImage(tmp, x, y);
      }
    }
  }

  if (watermark.enabled && watermark.text.trim()) {
    const scaleFactor = Math.max(1, cw / 595);
    const fontPx = Math.round(watermark.fontSize * scaleFactor);
    ctx.save();
    ctx.globalAlpha = watermark.opacity;
    ctx.fillStyle = watermark.color;
    ctx.font = `600 ${fontPx}px "PingFang SC", "Noto Sans CJK SC", "Microsoft YaHei", sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    const rad = (watermark.angle * Math.PI) / 180;
    const stepX = Math.max(fontPx * 8, watermark.text.length * fontPx * 1.45);
    const stepY = fontPx * 5.2;

    ctx.translate(cw / 2, ch / 2);
    ctx.rotate(rad);
    const diag = Math.hypot(cw, ch);
    for (let wy = -diag; wy <= diag; wy += stepY) {
      for (let wx = -diag; wx <= diag; wx += stepX) {
        ctx.fillText(watermark.text, wx, wy);
      }
    }
    ctx.restore();
  }
}

function dataUrlToUint8Array(dataUrl: string): Uint8Array {
  const base64 = dataUrl.split(',')[1];
  const bin = atob(base64);
  const arr = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
  return arr;
}

/**
 * Export an irreversibly redacted PDF: every page is burned to raster pixels at HiDPI so
 * underlying PDF text objects beneath black boxes cannot be copied, searched, or extracted.
 */
export async function exportRedactedPdf(
  pdfBytes: Uint8Array,
  boxes: RedactionBox[],
  style: RedactionStyle,
  watermark: WatermarkConfig,
  scale = 2.2,
): Promise<Uint8Array> {
  const srcDoc = await loadPdfDocument(pdfBytes);
  const outDoc = await PDFDocument.create();

  for (let p = 1; p <= srcDoc.numPages; p++) {
    const canvas = document.createElement('canvas');
    const dims = await renderPdfPageToCanvas(srcDoc, p, canvas, scale);
    const pageBoxes = boxes.filter((b) => b.pageNumber === p);
    paintRedactionsAndWatermark(canvas, pageBoxes, style, watermark);

    const jpgBytes = dataUrlToUint8Array(canvas.toDataURL('image/jpeg', 0.92));
    const embedded = await outDoc.embedJpg(jpgBytes);
    const page = outDoc.addPage([dims.cssWidth, dims.cssHeight]);
    page.drawImage(embedded, { x: 0, y: 0, width: dims.cssWidth, height: dims.cssHeight });
  }

  await destroyPdfDocument(srcDoc);
  stripPdfMetadata(outDoc);
  return await outDoc.save();
}

export async function exportRedactedImage(
  dataUrl: string,
  boxes: NormalizedBox[],
  style: RedactionStyle,
  watermark: WatermarkConfig,
  format: 'image/png' | 'image/jpeg' = 'image/png',
): Promise<Blob> {
  const img = new Image();
  await new Promise<void>((resolve, reject) => {
    img.onload = () => resolve();
    img.onerror = () => reject(new Error('图片加载失败'));
    img.src = dataUrl;
  });
  const canvas = document.createElement('canvas');
  canvas.width = img.width;
  canvas.height = img.height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('无法初始化画布');
  ctx.drawImage(img, 0, 0);
  paintRedactionsAndWatermark(canvas, boxes, style, watermark);

  return await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('导出脱敏图片失败'))), format, 0.94);
  });
}
