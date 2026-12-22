import { PDFDocument, StandardFonts, degrees, rgb } from 'pdf-lib';
import { zipSync } from 'fflate';
import type { NormalizedBox } from './pdfjs';

export interface MergeInputItem {
  id: string;
  name: string;
  kind: 'pdf' | 'image';
  bytes: Uint8Array;
  rotation?: number; // 0 | 90 | 180 | 270
  pageSelection?: string; // optional range e.g. "1-2, 4"
}

export interface MergeOptions {
  stripMetadata?: boolean;
  fitPageSize?: 'original' | 'a4';
}

export interface PdfRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * Parse 1-based page range strings like "1-3, 5, 7-8" into unique sorted page numbers.
 */
export function parsePageRanges(input: string, maxPages: number): number[] {
  const cleaned = input.trim();
  if (!cleaned) return [];
  if (maxPages <= 0) return [];

  const result = new Set<number>();
  const tokens = cleaned.split(/[,，;\s]+/).filter(Boolean);

  for (const token of tokens) {
    if (token.includes('-')) {
      const [startStr, endStr, extra] = token.split('-');
      if (extra !== undefined) {
        throw new Error(`无效的页码区间: "${token}"`);
      }
      const start = Number(startStr);
      const end = Number(endStr);
      if (!Number.isInteger(start) || !Number.isInteger(end)) {
        throw new Error(`页码必须为整数: "${token}"`);
      }
      if (start < 1 || end < 1 || start > maxPages || end > maxPages) {
        throw new Error(`页码超出范围 (1-${maxPages}): "${token}"`);
      }
      const step = start <= end ? 1 : -1;
      for (let p = start; step > 0 ? p <= end : p >= end; p += step) {
        result.add(p);
      }
    } else {
      const num = Number(token);
      if (!Number.isInteger(num) || num < 1 || num > maxPages) {
        throw new Error(`页码超出范围 (1-${maxPages}): "${token}"`);
      }
      result.add(num);
    }
  }

  return Array.from(result).sort((a, b) => a - b);
}

/**
 * Convert normalized top-left UI box coordinates (0..1) into pdf-lib bottom-left coordinates.
 */
export function normalizedBoxToPdfRect(
  box: NormalizedBox,
  pageWidth: number,
  pageHeight: number,
): PdfRect {
  return {
    x: box.x * pageWidth,
    y: pageHeight - (box.y + box.height) * pageHeight,
    width: box.width * pageWidth,
    height: box.height * pageHeight,
  };
}

/**
 * Compute pdf-lib origin offset so an image rotated by `degClockwise` degrees stays centered
 * inside its intended axis-aligned rectangle.
 */
export function rotatedRectOrigin(
  rect: PdfRect,
  degClockwise: number,
): { x: number; y: number; pdfAngle: number } {
  const cx = rect.x + rect.width / 2;
  const cy = rect.y + rect.height / 2;
  const pdfAngle = -degClockwise; // pdf-lib rotates counter-clockwise
  const rad = (pdfAngle * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const dx = rect.width / 2;
  const dy = rect.height / 2;
  // Local bottom-left (-dx, -dy) rotated around center
  const rx = -dx * cos + dy * sin;
  const ry = -dx * sin - dy * cos;
  return { x: cx + rx, y: cy + ry, pdfAngle };
}

export function stripPdfMetadata(doc: PDFDocument): void {
  doc.setTitle('');
  doc.setAuthor('');
  doc.setSubject('');
  doc.setKeywords([]);
  doc.setProducer('LocalSeal Kit');
  doc.setCreator('');
}

function isPngBytes(bytes: Uint8Array): boolean {
  return (
    bytes.length > 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47
  );
}

export async function mergePdfs(
  items: MergeInputItem[],
  options: MergeOptions = {},
): Promise<Uint8Array> {
  if (items.length === 0) {
    throw new Error('请至少添加一个 PDF 或图片文件');
  }
  const merged = await PDFDocument.create();
  const A4_W = 595.28;
  const A4_H = 841.89;

  for (const item of items) {
    const rot = (((item.rotation ?? 0) % 360) + 360) % 360;
    if (item.kind === 'pdf') {
      const src = await PDFDocument.load(item.bytes, { ignoreEncryption: true });
      const total = src.getPageCount();
      const pagesToCopy = item.pageSelection?.trim()
        ? parsePageRanges(item.pageSelection, total)
        : Array.from({ length: total }, (_, i) => i + 1);

      const copied = await merged.copyPages(
        src,
        pagesToCopy.map((p) => p - 1),
      );
      for (const page of copied) {
        if (rot !== 0) {
          const current = page.getRotation().angle;
          page.setRotation(degrees((current + rot) % 360));
        }
        merged.addPage(page);
      }
    } else {
      const img = isPngBytes(item.bytes)
        ? await merged.embedPng(item.bytes)
        : await merged.embedJpg(item.bytes);
      const { width: iw, height: ih } = img;
      let pageW = iw;
      let pageH = ih;
      let drawW = iw;
      let drawH = ih;
      let drawX = 0;
      let drawY = 0;

      if (options.fitPageSize === 'a4') {
        const landscape = iw > ih;
        pageW = landscape ? A4_H : A4_W;
        pageH = landscape ? A4_W : A4_H;
        const margin = 24;
        const availW = pageW - margin * 2;
        const availH = pageH - margin * 2;
        const scale = Math.min(availW / iw, availH / ih);
        drawW = iw * scale;
        drawH = ih * scale;
        drawX = (pageW - drawW) / 2;
        drawY = (pageH - drawH) / 2;
      }

      const page = merged.addPage([pageW, pageH]);
      page.drawImage(img, { x: drawX, y: drawY, width: drawW, height: drawH });
      if (rot !== 0) {
        page.setRotation(degrees(rot));
      }
    }
  }

  if (options.stripMetadata) {
    stripPdfMetadata(merged);
  }
  return await merged.save();
}

export async function splitPdf(
  pdfBytes: Uint8Array,
  mode: 'extract' | 'everyN' | 'single',
  options: {
    rangeInput?: string;
    everyN?: number;
    baseName?: string;
    stripMetadata?: boolean;
  } = {},
): Promise<{ isZip: boolean; filename: string; bytes: Uint8Array; fileCount: number }> {
  const src = await PDFDocument.load(pdfBytes, { ignoreEncryption: true });
  const total = src.getPageCount();
  const baseName = (options.baseName || 'document').replace(/\.pdf$/i, '');

  if (mode === 'extract') {
    const pages = parsePageRanges(options.rangeInput || `1-${total}`, total);
    if (pages.length === 0) throw new Error('请输入要提取的页码');
    const out = await PDFDocument.create();
    const copied = await out.copyPages(
      src,
      pages.map((p) => p - 1),
    );
    for (const p of copied) out.addPage(p);
    if (options.stripMetadata) stripPdfMetadata(out);
    return {
      isZip: false,
      filename: `${baseName}_p${pages[0]}-${pages[pages.length - 1]}.pdf`,
      bytes: await out.save(),
      fileCount: 1,
    };
  }

  const chunkSize = mode === 'single' ? 1 : Math.max(1, Math.min(total, options.everyN ?? 1));
  const files: Record<string, Uint8Array> = {};
  let count = 0;

  for (let start = 0; start < total; start += chunkSize) {
    const end = Math.min(total, start + chunkSize);
    const indices = Array.from({ length: end - start }, (_, i) => start + i);
    const out = await PDFDocument.create();
    const copied = await out.copyPages(src, indices);
    for (const p of copied) out.addPage(p);
    if (options.stripMetadata) stripPdfMetadata(out);
    const partBytes = await out.save();
    count++;
    const partLabel =
      indices.length === 1
        ? `page_${String(start + 1).padStart(3, '0')}`
        : `pages_${String(start + 1).padStart(3, '0')}-${String(end).padStart(3, '0')}`;
    files[`${baseName}_${partLabel}.pdf`] = partBytes;
  }

  if (count === 1) {
    const [onlyName, onlyBytes] = Object.entries(files)[0];
    return { isZip: false, filename: onlyName, bytes: onlyBytes, fileCount: 1 };
  }

  return {
    isZip: true,
    filename: `${baseName}_split_${count}files.zip`,
    bytes: zipSync(files, { level: 6 }),
    fileCount: count,
  };
}

export async function generateSampleContractPdf(): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const boldFont = await doc.embedFont(StandardFonts.HelveticaBold);

  const page1 = doc.addPage([595.28, 841.89]);
  const page2 = doc.addPage([595.28, 841.89]);

  // Draw Chinese background layout via Canvas so CJK text renders crisply without shipping 10MB CJK fonts
  const renderPageLayer = (pageNum: 1 | 2): Uint8Array | null => {
    if (typeof document === 'undefined') return null;
    const scale = 2;
    const w = 595 * scale;
    const h = 842 * scale;
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;

    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, w, h);

    // Subtle decorative header rule
    ctx.fillStyle = '#C82829';
    ctx.fillRect(56 * scale, 52 * scale, (595 - 112) * scale, 3 * scale);

    ctx.fillStyle = '#1F1B16';
    ctx.font = `700 ${20 * scale}px "PingFang SC", "Noto Sans CJK SC", "Microsoft YaHei", sans-serif`;
    ctx.textAlign = 'center';
    if (pageNum === 1) {
      ctx.fillText('应用商店上架授权与合规声明书', w / 2, 102 * scale);
      ctx.fillStyle = '#6E665C';
      ctx.font = `400 ${10 * scale}px "PingFang SC", "Noto Sans CJK SC", sans-serif`;
      ctx.fillText(
        '（示例文档 · 纯本地生成 · 可直接用于盖章与敏感信息脱敏体验）',
        w / 2,
        126 * scale,
      );

      ctx.textAlign = 'left';
      ctx.fillStyle = '#2B251F';
      ctx.font = `600 ${12 * scale}px "PingFang SC", "Noto Sans CJK SC", sans-serif`;
      ctx.fillText('一、授权主体与基础信息', 56 * scale, 170 * scale);

      ctx.font = `400 ${11 * scale}px "PingFang SC", "Noto Sans CJK SC", sans-serif`;
      ctx.fillStyle = '#3A332C';
      ctx.fillText('授权方（甲方）：星辰数字科技有限公司', 56 * scale, 200 * scale);
      ctx.fillText('被授权方（乙方）：各大合规移动应用分发平台', 56 * scale, 224 * scale);
      ctx.fillText('应用名称：印匣离线工具箱（示例应用）', 56 * scale, 248 * scale);

      // Divider box for machine-readable ASCII PII layer (drawn by pdf-lib below)
      ctx.fillStyle = '#FAF8F5';
      ctx.strokeStyle = '#E5DDD0';
      ctx.lineWidth = 1.5 * scale;
      ctx.fillRect(56 * scale, 272 * scale, (595 - 112) * scale, 134 * scale);
      ctx.strokeRect(56 * scale, 272 * scale, (595 - 112) * scale, 134 * scale);

      ctx.fillStyle = '#7A7166';
      ctx.font = `600 ${9.5 * scale}px "PingFang SC", "Noto Sans CJK SC", sans-serif`;
      ctx.fillText(
        '以下字段为可选中文本层（用于自动 PII 检测与黑框抹除测试）：',
        72 * scale,
        294 * scale,
      );

      ctx.fillStyle = '#2B251F';
      ctx.font = `600 ${12 * scale}px "PingFang SC", "Noto Sans CJK SC", sans-serif`;
      ctx.fillText('二、授权声明正文', 56 * scale, 444 * scale);

      const paragraphs = [
        '1. 甲方依法享有上述移动应用软件的完整著作权及运营权限，现授权乙方在遵守国家法律法规及平台审核规范的前提下提供下载分发服务。',
        '2. 甲方承诺本应用严格遵循个人信息保护原则，所有文档解析、电子签章与脱敏操作均在用户终端本地完成，不上传任何云端服务器。',
        '3. 本声明自加盖甲方公章或合同专用章之日起生效，有效期一年。如涉及敏感证件复印件流转，请先使用脱敏工具执行像素级抹除。',
      ];
      ctx.font = `400 ${10.8 * scale}px "PingFang SC", "Noto Sans CJK SC", sans-serif`;
      ctx.fillStyle = '#3A332C';
      let y = 474 * scale;
      for (const p of paragraphs) {
        y = drawWrappedText(ctx, p, 56 * scale, y, (595 - 112) * scale, 20 * scale) + 14 * scale;
      }

      ctx.fillStyle = '#5E564C';
      ctx.font = `400 ${10 * scale}px "PingFang SC", "Noto Sans CJK SC", sans-serif`;
      ctx.fillText('甲方（盖章处）：', 274 * scale, 698 * scale);
      ctx.strokeStyle = '#C8BEB0';
      ctx.setLineDash([5 * scale, 4 * scale]);
      ctx.strokeRect(365 * scale, 628 * scale, 150 * scale, 136 * scale);
      ctx.setLineDash([]);
      ctx.fillStyle = '#A89E91';
      ctx.textAlign = 'center';
      ctx.fillText('拖入红章至此区域', 440 * scale, 700 * scale);
    } else {
      ctx.fillText('附件：联系人与银行回单信息页（示例第 2 页）', w / 2, 102 * scale);
      ctx.textAlign = 'left';
      ctx.fillStyle = '#2B251F';
      ctx.font = `600 ${12 * scale}px "PingFang SC", "Noto Sans CJK SC", sans-serif`;
      ctx.fillText('三、经办人与结算信息（请脱敏后对外发送）', 56 * scale, 160 * scale);

      ctx.fillStyle = '#FAF8F5';
      ctx.strokeStyle = '#E5DDD0';
      ctx.lineWidth = 1.5 * scale;
      ctx.fillRect(56 * scale, 184 * scale, (595 - 112) * scale, 118 * scale);
      ctx.strokeRect(56 * scale, 184 * scale, (595 - 112) * scale, 118 * scale);

      ctx.font = `400 ${10.8 * scale}px "PingFang SC", "Noto Sans CJK SC", sans-serif`;
      ctx.fillStyle = '#3A332C';
      drawWrappedText(
        ctx,
        '提示：在「盖章」模块启用「跨页骑缝章」时，系统会将透明印章等分为 2 片并分别盖在第 1 页与第 2 页右侧边缘。',
        56 * scale,
        350 * scale,
        (595 - 112) * scale,
        20 * scale,
      );

      ctx.fillStyle = '#5E564C';
      ctx.fillText('日期：2026 年 12 月 19 日', 360 * scale, 690 * scale);
      ctx.fillText('签署地点：中国 · 北京', 360 * scale, 714 * scale);
    }

    // Footer
    ctx.fillStyle = '#9E9588';
    ctx.font = `400 ${9 * scale}px "PingFang SC", sans-serif`;
    ctx.textAlign = 'center';
    ctx.fillText(`第 ${pageNum} 页 / 共 2 页 · LocalSeal Kit 本地示例合同`, w / 2, 804 * scale);

    const dataUrl = canvas.toDataURL('image/png');
    const base64 = dataUrl.split(',')[1];
    const bin = atob(base64);
    const arr = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
    return arr;
  };

  const layer1 = renderPageLayer(1);
  if (layer1) {
    const img1 = await doc.embedPng(layer1);
    page1.drawImage(img1, { x: 0, y: 0, width: 595.28, height: 841.89 });
  }
  const layer2 = renderPageLayer(2);
  if (layer2) {
    const img2 = await doc.embedPng(layer2);
    page2.drawImage(img2, { x: 0, y: 0, width: 595.28, height: 841.89 });
  }

  // Real searchable PDF text for PII auto-detection demo (positioned cleanly inside the tinted boxes)
  const ink = rgb(0.18, 0.16, 0.13);
  const labelInk = rgb(0.45, 0.41, 0.36);

  page1.drawText('Credit Code:', { x: 74, y: 526, size: 10.5, font: boldFont, color: labelInk });
  page1.drawText('91110108MA0199882X', { x: 162, y: 526, size: 10.5, font, color: ink });

  page1.drawText('Legal ID:', { x: 74, y: 504, size: 10.5, font: boldFont, color: labelInk });
  page1.drawText('11010519900307123X', { x: 162, y: 504, size: 10.5, font, color: ink });

  page1.drawText('Mobile:', { x: 74, y: 482, size: 10.5, font: boldFont, color: labelInk });
  page1.drawText('13800138000', { x: 162, y: 482, size: 10.5, font, color: ink });

  page1.drawText('Email:', { x: 74, y: 460, size: 10.5, font: boldFont, color: labelInk });
  page1.drawText('compliance@example-app.cn', { x: 162, y: 460, size: 10.5, font, color: ink });

  page2.drawText('Bank Account:', { x: 74, y: 622, size: 10.5, font: boldFont, color: labelInk });
  page2.drawText('6222021001123456789', { x: 170, y: 622, size: 10.5, font, color: ink });

  page2.drawText('Contact Tel:', { x: 74, y: 598, size: 10.5, font: boldFont, color: labelInk });
  page2.drawText('13912345678', { x: 170, y: 598, size: 10.5, font, color: ink });

  page2.drawText('Operator ID:', { x: 74, y: 574, size: 10.5, font: boldFont, color: labelInk });
  page2.drawText('310115199208152345', { x: 170, y: 574, size: 10.5, font, color: ink });

  doc.setTitle('Sample Authorization Contract');
  doc.setAuthor('LocalSeal Kit');
  return await doc.save();
}

function drawWrappedText(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  maxWidth: number,
  lineHeight: number,
): number {
  let line = '';
  let curY = y;
  for (const ch of text) {
    const test = line + ch;
    if (ctx.measureText(test).width > maxWidth && line) {
      ctx.fillText(line, x, curY);
      line = ch;
      curY += lineHeight;
    } else {
      line = test;
    }
  }
  if (line) {
    ctx.fillText(line, x, curY);
    curY += lineHeight;
  }
  return curY;
}
