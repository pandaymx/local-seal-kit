export type OutputImageFormat = 'webp' | 'avif' | 'png' | 'jpeg';

export interface ImageEncodeOptions {
  format: OutputImageFormat;
  lossless: boolean;
  quality: number; // 1..100
  effort: number; // 0..6 (speed/compression tradeoff)
  maxDimension: number; // 0 means keep original
}

export interface ImageEncodeResult {
  blob: Blob;
  mimeType: string;
  extension: string;
  width: number;
  height: number;
  encoderUsed: string;
  actualLossless: boolean;
}

let webpModulePromise: Promise<typeof import('@jsquash/webp/encode.js')> | null = null;
let avifModulePromise: Promise<typeof import('@jsquash/avif/encode.js')> | null = null;

async function getWebpEncoder() {
  if (!webpModulePromise) {
    webpModulePromise = import('@jsquash/webp/encode.js');
  }
  return await webpModulePromise;
}

async function getAvifEncoder() {
  if (!avifModulePromise) {
    avifModulePromise = import('@jsquash/avif/encode.js');
  }
  return await avifModulePromise;
}

function loadBlobAsImage(blob: Blob): Promise<{ img: HTMLImageElement; url: string }> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () => resolve({ img, url });
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('无法解码图片文件'));
    };
    img.src = url;
  });
}

function canvasToBlob(canvas: HTMLCanvasElement, mime: string, quality?: number): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (b) => (b ? resolve(b) : reject(new Error(`浏览器 Canvas 不支持导出 ${mime}`))),
      mime,
      quality,
    );
  });
}

export async function encodeImageLocally(
  input: Blob,
  options: ImageEncodeOptions,
): Promise<ImageEncodeResult> {
  const { img, url } = await loadBlobAsImage(input);
  try {
    let w = img.naturalWidth || img.width;
    let h = img.naturalHeight || img.height;

    if (options.maxDimension > 0 && Math.max(w, h) > options.maxDimension) {
      const ratio = options.maxDimension / Math.max(w, h);
      w = Math.max(1, Math.round(w * ratio));
      h = Math.max(1, Math.round(h * ratio));
    }

    // Drawing through Canvas automatically strips EXIF / GPS metadata
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('无法创建图像处理画布');
    ctx.drawImage(img, 0, 0, w, h);

    if (options.format === 'png') {
      const blob = await canvasToBlob(canvas, 'image/png');
      return {
        blob,
        mimeType: 'image/png',
        extension: 'png',
        width: w,
        height: h,
        encoderUsed: 'Canvas PNG (无损 · 已抹除 EXIF)',
        actualLossless: true,
      };
    }

    if (options.format === 'jpeg') {
      const blob = await canvasToBlob(
        canvas,
        'image/jpeg',
        Math.max(0.05, Math.min(1, options.quality / 100)),
      );
      return {
        blob,
        mimeType: 'image/jpeg',
        extension: 'jpg',
        width: w,
        height: h,
        encoderUsed: 'Canvas JPEG (有损 · 已抹除 EXIF)',
        actualLossless: false,
      };
    }

    const imageData = ctx.getImageData(0, 0, w, h);

    if (options.format === 'webp') {
      const webp = await getWebpEncoder();
      const buffer = await webp.default(imageData, {
        lossless: options.lossless ? 1 : 0,
        quality: options.lossless ? 100 : options.quality,
        method: Math.max(0, Math.min(6, options.effort)),
        exact: options.lossless ? 1 : 0,
      });
      const blob = new Blob([buffer], { type: 'image/webp' });
      return {
        blob,
        mimeType: 'image/webp',
        extension: 'webp',
        width: w,
        height: h,
        encoderUsed: options.lossless ? '@jsquash/webp WASM (真无损)' : '@jsquash/webp WASM (有损)',
        actualLossless: options.lossless,
      };
    }

    // AVIF via @jsquash/avif WASM
    const avif = await getAvifEncoder();
    // Map effort 0..6 -> libavif speed 10..4 (lower = slower/smaller)
    const speed = Math.max(2, Math.min(10, 10 - options.effort));
    const buffer = await avif.default(imageData, {
      lossless: options.lossless,
      quality: options.lossless ? 100 : options.quality,
      qualityAlpha: options.lossless ? -1 : options.quality,
      speed,
    });
    const blob = new Blob([buffer], { type: 'image/avif' });
    return {
      blob,
      mimeType: 'image/avif',
      extension: 'avif',
      width: w,
      height: h,
      encoderUsed: options.lossless
        ? '@jsquash/avif WASM (真无损 YUV444)'
        : '@jsquash/avif WASM (有损)',
      actualLossless: options.lossless,
    };
  } finally {
    URL.revokeObjectURL(url);
  }
}

export async function generateSampleImageBlob(): Promise<Blob> {
  const w = 720;
  const h = 480;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('无法生成示例图');

  const bg = ctx.createLinearGradient(0, 0, w, h);
  bg.addColorStop(0, '#FAF7F0');
  bg.addColorStop(0.55, '#EFE7D8');
  bg.addColorStop(1, '#DFD2BC');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, w, h);

  // Subtle architectural grid
  ctx.strokeStyle = 'rgba(130, 110, 88, 0.14)';
  ctx.lineWidth = 1;
  for (let x = 0; x < w; x += 36) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, h);
    ctx.stroke();
  }
  for (let y = 0; y < h; y += 36) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(w, y);
    ctx.stroke();
  }

  // Vermilion stamp mark
  ctx.strokeStyle = '#C82829';
  ctx.lineWidth = 10;
  ctx.beginPath();
  ctx.arc(520, 240, 118, 0, Math.PI * 2);
  ctx.stroke();

  ctx.fillStyle = 'rgba(200, 40, 41, 0.12)';
  ctx.fill();

  ctx.fillStyle = '#C82829';
  ctx.font = '700 44px "PingFang SC", "Noto Sans CJK SC", sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('无损', 520, 224);
  ctx.font = '600 24px ui-monospace, monospace';
  ctx.fillText('WASM', 520, 272);

  // High-contrast crisp typography to compare lossless vs lossy artifacts
  ctx.textAlign = 'left';
  ctx.fillStyle = '#1F1B16';
  ctx.font = '700 42px "PingFang SC", "Noto Sans CJK SC", sans-serif';
  ctx.fillText('印匣图像转换测试图', 56, 178);
  ctx.fillStyle = '#5E554A';
  ctx.font = '400 20px "PingFang SC", sans-serif';
  ctx.fillText('锐利文字 + 平滑渐变 + 透明红章，适合对比', 56, 232);
  ctx.fillText('WebP / AVIF 无损与有损体积差异。', 56, 266);

  // Color swatch strip
  const swatches = ['#C82829', '#D97706', '#0F766E', '#1D4ED8', '#1F1B16'];
  swatches.forEach((c, idx) => {
    ctx.fillStyle = c;
    ctx.fillRect(56 + idx * 54, 318, 46, 46);
  });

  return await canvasToBlob(canvas, 'image/png');
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}
