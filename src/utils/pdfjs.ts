import * as pdfjsLib from 'pdfjs-dist';
import type { PDFDocumentProxy } from 'pdfjs-dist/types/src/display/api';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

export interface NormalizedBox {
  x: number; // 0..1 left
  y: number; // 0..1 top
  width: number; // 0..1
  height: number; // 0..1
}

export interface TextRun {
  str: string;
  box: NormalizedBox; // normalized top-left coordinates
}

const loadingTasks = new WeakMap<PDFDocumentProxy, ReturnType<typeof pdfjsLib.getDocument>>();

export async function loadPdfDocument(bytes: Uint8Array): Promise<PDFDocumentProxy> {
  // Always clone buffer because pdf.js transfers/detaches the underlying ArrayBuffer to worker
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const task = pdfjsLib.getDocument({ data: copy });
  const doc = await task.promise;
  loadingTasks.set(doc, task);
  return doc;
}

export async function destroyPdfDocument(doc: PDFDocumentProxy | null | undefined): Promise<void> {
  if (!doc) return;
  const task = loadingTasks.get(doc);
  loadingTasks.delete(doc);
  if (task) {
    await task.destroy().catch(() => {});
  } else {
    await doc.cleanup().catch(() => {});
  }
}

export async function renderPdfPageToCanvas(
  doc: PDFDocumentProxy,
  pageNumber: number,
  targetCanvas: HTMLCanvasElement,
  scale = 1.5,
): Promise<{ width: number; height: number; cssWidth: number; cssHeight: number }> {
  const page = await doc.getPage(pageNumber);
  const viewport = page.getViewport({ scale });
  targetCanvas.width = Math.max(1, Math.floor(viewport.width));
  targetCanvas.height = Math.max(1, Math.floor(viewport.height));
  const ctx = targetCanvas.getContext('2d');
  if (!ctx) {
    throw new Error('无法获取 Canvas 2D 渲染上下文');
  }
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, targetCanvas.width, targetCanvas.height);

  await page.render({
    canvasContext: ctx,
    canvas: targetCanvas,
    viewport,
  }).promise;

  const baseViewport = page.getViewport({ scale: 1 });
  return {
    width: targetCanvas.width,
    height: targetCanvas.height,
    cssWidth: baseViewport.width,
    cssHeight: baseViewport.height,
  };
}

export async function renderPdfThumbnail(
  doc: PDFDocumentProxy,
  pageNumber: number,
  maxWidth = 180,
): Promise<{ dataUrl: string; aspect: number }> {
  const page = await doc.getPage(pageNumber);
  const baseVp = page.getViewport({ scale: 1 });
  const scale = Math.min(1.0, maxWidth / Math.max(1, baseVp.width));
  const vp = page.getViewport({ scale });
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.floor(vp.width));
  canvas.height = Math.max(1, Math.floor(vp.height));
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('无法创建缩略图画布');
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  await page.render({ canvasContext: ctx, canvas, viewport: vp }).promise;
  return {
    dataUrl: canvas.toDataURL('image/png'),
    aspect: baseVp.width / Math.max(1, baseVp.height),
  };
}

export async function extractPageTextRuns(
  doc: PDFDocumentProxy,
  pageNumber: number,
): Promise<TextRun[]> {
  const page = await doc.getPage(pageNumber);
  const viewport = page.getViewport({ scale: 1 });
  const content = await page.getTextContent();
  const runs: TextRun[] = [];
  const pageW = Math.max(1, viewport.width);
  const pageH = Math.max(1, viewport.height);

  for (const item of content.items) {
    if (!('str' in item) || !item.str.trim()) continue;
    const tx = pdfjsLib.Util.transform(viewport.transform, item.transform);
    const fontHeight = Math.hypot(tx[2], tx[3]) || Math.abs(item.height) || 12;
    const itemWidth = Math.max(
      item.width * (Math.hypot(viewport.transform[0], viewport.transform[1]) || 1),
      6,
    );
    const xPx = tx[4];
    const yBottomPx = tx[5];
    const yTopPx = yBottomPx - fontHeight;

    runs.push({
      str: item.str,
      box: {
        x: clamp01(xPx / pageW),
        y: clamp01(yTopPx / pageH),
        width: clamp01(itemWidth / pageW),
        height: clamp01((fontHeight * 1.25) / pageH),
      },
    });
  }

  return runs;
}

function clamp01(v: number): number {
  if (v < 0) return 0;
  if (v > 1) return 1;
  return v;
}
