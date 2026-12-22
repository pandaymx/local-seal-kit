import { useEffect, useRef, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Download,
  Eraser,
  ScanSearch,
  ShieldAlert,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { DropZone } from './DropZone';
import { downloadBlob, downloadBytes } from '../utils/cryptoEngine';
import { destroyPdfDocument, loadPdfDocument, renderPdfPageToCanvas } from '../utils/pdfjs';
import { generateSampleContractPdf } from '../utils/pdfOps';
import {
  detectPiiOnPage,
  exportRedactedImage,
  exportRedactedPdf,
  type RedactionBox,
  type RedactionStyle,
  type WatermarkConfig,
} from '../utils/redactionEngine';
import { formatBytes } from '../utils/imageCodec';
import type { PDFDocumentProxy } from 'pdfjs-dist/types/src/display/api';

interface PdfRedactionProps {
  notify: (msg: string, tone?: 'info' | 'success' | 'error') => void;
}

export function PdfRedaction({ notify }: PdfRedactionProps) {
  const [sourceKind, setSourceKind] = useState<'none' | 'pdf' | 'image'>('none');
  const [fileName, setFileName] = useState('');
  const [pdfBytes, setPdfBytes] = useState<Uint8Array | null>(null);
  const [pdfDoc, setPdfDoc] = useState<PDFDocumentProxy | null>(null);
  const [imageUrl, setImageUrl] = useState('');
  const [numPages, setNumPages] = useState(1);
  const [currentPage, setCurrentPage] = useState(1);

  const [boxes, setBoxes] = useState<RedactionBox[]>([]);
  const [style, setStyle] = useState<RedactionStyle>('black');
  const [watermark, setWatermark] = useState<WatermarkConfig>({
    enabled: false,
    text: '仅供办理业务使用 · 复印无效',
    opacity: 0.2,
    angle: -28,
    fontSize: 18,
    color: '#8B7D6B',
  });
  const [busy, setBusy] = useState(false);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const frameRef = useRef<HTMLDivElement | null>(null);
  const [draftBox, setDraftBox] = useState<{ x: number; y: number; w: number; h: number } | null>(
    null,
  );

  useEffect(() => {
    if (sourceKind !== 'pdf' || !pdfDoc || !canvasRef.current) return;
    let cancelled = false;
    renderPdfPageToCanvas(pdfDoc, currentPage, canvasRef.current, 1.4).catch((e) => {
      if (!cancelled) notify(`渲染失败：${(e as Error).message}`, 'error');
    });
    return () => {
      cancelled = true;
    };
  }, [sourceKind, pdfDoc, currentPage, notify]);

  useEffect(() => {
    return () => {
      void destroyPdfDocument(pdfDoc);
    };
  }, [pdfDoc]);

  const openFile = async (file: File) => {
    const lower = file.name.toLowerCase();
    if (file.type === 'application/pdf' || lower.endsWith('.pdf')) {
      const bytes = new Uint8Array(await file.arrayBuffer());
      await openPdfBytes(bytes, file.name);
    } else if (file.type.startsWith('image/')) {
      const reader = new FileReader();
      reader.onload = () => {
        setPdfDoc((prev) => {
          void destroyPdfDocument(prev);
          return null;
        });
        setPdfBytes(null);
        setImageUrl(String(reader.result || ''));
        setSourceKind('image');
        setFileName(file.name);
        setNumPages(1);
        setCurrentPage(1);
        setBoxes([]);
        notify(`已加载图片：${file.name}`, 'success');
      };
      reader.readAsDataURL(file);
    } else {
      notify('仅支持 PDF 或常见图片文件', 'error');
    }
  };

  const openPdfBytes = async (bytes: Uint8Array, name: string) => {
    try {
      const doc = await loadPdfDocument(bytes);
      setPdfDoc((prev) => {
        void destroyPdfDocument(prev);
        return doc;
      });
      setImageUrl('');
      setPdfBytes(bytes);
      setSourceKind('pdf');
      setFileName(name);
      setNumPages(doc.numPages);
      setCurrentPage(1);
      setBoxes([]);
      notify(`已加载 PDF：${name}（共 ${doc.numPages} 页）`, 'success');
    } catch (e) {
      notify(`解析 PDF 失败：${(e as Error).message}`, 'error');
    }
  };

  const handleAutoDetect = async () => {
    if (sourceKind !== 'pdf' || !pdfDoc) return;
    setBusy(true);
    try {
      const detected = await detectPiiOnPage(pdfDoc, currentPage);
      if (detected.length === 0) {
        notify(
          '当前页未检测到可机读的身份证/手机/银行卡/邮箱文本（若是纯扫描件请直接框选）',
          'info',
        );
      } else {
        setBoxes((prev) => [...prev, ...detected]);
        notify(`第 ${currentPage} 页自动识别并标记了 ${detected.length} 处敏感信息`, 'success');
      }
    } catch (e) {
      notify(`敏感信息扫描失败：${(e as Error).message}`, 'error');
    } finally {
      setBusy(false);
    }
  };

  // Draw rectangle directly on PDF/image stage
  const startDraw = (e: React.PointerEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest('.redact-box')) return;
    const frame = frameRef.current;
    if (!frame) return;
    const rect = frame.getBoundingClientRect();
    const ox = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    const oy = Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height));
    setDraftBox({ x: ox, y: oy, w: 0, h: 0 });

    const onMove = (ev: PointerEvent) => {
      const cx = Math.max(0, Math.min(1, (ev.clientX - rect.left) / rect.width));
      const cy = Math.max(0, Math.min(1, (ev.clientY - rect.top) / rect.height));
      setDraftBox({
        x: Math.min(ox, cx),
        y: Math.min(oy, cy),
        w: Math.abs(cx - ox),
        h: Math.abs(cy - oy),
      });
    };

    const onUp = (ev: PointerEvent) => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      const cx = Math.max(0, Math.min(1, (ev.clientX - rect.left) / rect.width));
      const cy = Math.max(0, Math.min(1, (ev.clientY - rect.top) / rect.height));
      const w = Math.abs(cx - ox);
      const h = Math.abs(cy - oy);
      setDraftBox(null);
      if (w > 0.01 && h > 0.008) {
        setBoxes((prev) => [
          ...prev,
          {
            id: `box-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
            pageNumber: currentPage,
            x: Math.min(ox, cx),
            y: Math.min(oy, cy),
            width: w,
            height: h,
            label: '手动抹除',
          },
        ]);
      }
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  const handleExport = async () => {
    if (sourceKind === 'none') return;
    setBusy(true);
    try {
      const base = fileName.replace(/\.(pdf|png|jpe?g|webp)$/i, '') || 'document';
      if (sourceKind === 'pdf' && pdfBytes) {
        const out = await exportRedactedPdf(pdfBytes, boxes, style, watermark, 2.2);
        downloadBytes(out, `${base}_redacted.pdf`, 'application/pdf');
        notify(
          `已导出不可逆光栅化脱敏 PDF (${formatBytes(out.byteLength)})，底层文本与元数据已清除`,
          'success',
        );
      } else if (sourceKind === 'image' && imageUrl) {
        const blob = await exportRedactedImage(imageUrl, boxes, style, watermark, 'image/png');
        downloadBlob(blob, `${base}_redacted.png`);
        notify(`已导出脱敏图片 (${formatBytes(blob.size)})`, 'success');
      }
    } catch (e) {
      notify(`导出失败：${(e as Error).message}`, 'error');
    } finally {
      setBusy(false);
    }
  };

  const pageBoxes = boxes.filter((b) => b.pageNumber === currentPage);

  return (
    <div className="studio-grid">
      <div className="card stack">
        <div className="card-title">脱敏与防盗水印配置</div>

        <div className="hint-box warn">
          <div className="row" style={{ gap: 6, marginBottom: 4 }}>
            <ShieldAlert size={15} color="var(--warn-amber)" />
            <strong>真正的不可逆抹除</strong>
          </div>
          导出时会将每页重新光栅化为像素位图，并清除全部元数据。黑框底下的原始文字对象会被彻底销毁，无法被复制、搜索或还原。
        </div>

        <div className="field">
          <label className="field-label">抹除样式</label>
          <select
            className="select"
            value={style}
            onChange={(e) => setStyle(e.target.value as RedactionStyle)}
          >
            <option value="black">纯黑实体框（推荐 · 证件/合同）</option>
            <option value="white">纯白擦除框</option>
            <option value="mosaic">像素块重度马赛克</option>
            <option value="blur">重度模糊遮挡</option>
          </select>
        </div>

        <button
          className="btn btn-soft"
          disabled={busy || sourceKind !== 'pdf'}
          onClick={handleAutoDetect}
        >
          <ScanSearch size={15} />
          自动识别当前页敏感信息（PII）
        </button>

        <div className="divider" />

        <label className="checkbox-row">
          <input
            type="checkbox"
            checked={watermark.enabled}
            onChange={(e) => setWatermark((w) => ({ ...w, enabled: e.target.checked }))}
          />
          叠加全屏斜向防盗用水印
        </label>
        {watermark.enabled && (
          <div className="stack" style={{ gap: 8 }}>
            <div className="field">
              <label className="field-label">水印文案</label>
              <input
                className="input"
                value={watermark.text}
                onChange={(e) => setWatermark((w) => ({ ...w, text: e.target.value }))}
              />
            </div>
            <div className="field">
              <label className="field-label">
                <span>透明度</span>
                <span className="mono">{Math.round(watermark.opacity * 100)}%</span>
              </label>
              <input
                className="range-input"
                type="range"
                min={0.08}
                max={0.45}
                step={0.02}
                value={watermark.opacity}
                onChange={(e) => setWatermark((w) => ({ ...w, opacity: Number(e.target.value) }))}
              />
            </div>
          </div>
        )}

        <div className="divider" />

        <div className="row-between">
          <span style={{ fontSize: 12.5, color: 'var(--ink-secondary)' }}>
            当前页 <strong>{pageBoxes.length}</strong> 处 / 全部 <strong>{boxes.length}</strong> 处
          </span>
          {pageBoxes.length > 0 && (
            <button
              className="btn btn-sm"
              onClick={() => setBoxes((prev) => prev.filter((b) => b.pageNumber !== currentPage))}
            >
              <Trash2 size={13} />
              清空本页
            </button>
          )}
        </div>

        <button
          className="btn btn-primary"
          disabled={busy || sourceKind === 'none'}
          onClick={handleExport}
        >
          <Download size={15} />
          {busy
            ? '正在烧录并导出…'
            : sourceKind === 'image'
              ? '导出不可逆脱敏 PNG'
              : '导出不可逆脱敏 PDF'}
        </button>
      </div>

      <div className="card stack">
        <div className="row-between">
          <div className="row">
            <Eraser size={16} color="var(--seal-red)" />
            <strong>{fileName || '请载入证件图片或合同 PDF'}</strong>
          </div>
          <div className="row">
            {sourceKind === 'pdf' && numPages > 1 && (
              <>
                <button
                  className="btn btn-sm btn-icon"
                  disabled={currentPage <= 1}
                  onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                >
                  <ChevronLeft size={15} />
                </button>
                <span className="mono" style={{ minWidth: 54, textAlign: 'center' }}>
                  {currentPage} / {numPages}
                </span>
                <button
                  className="btn btn-sm btn-icon"
                  disabled={currentPage >= numPages}
                  onClick={() => setCurrentPage((p) => Math.min(numPages, p + 1))}
                >
                  <ChevronRight size={15} />
                </button>
              </>
            )}
            <button
              className="btn btn-sm btn-soft"
              onClick={async () => {
                const sample = await generateSampleContractPdf();
                await openPdfBytes(sample, '示例_含敏感信息授权声明书.pdf');
              }}
            >
              <Sparkles size={14} />
              载入示例（含可识别敏感字段）
            </button>
          </div>
        </div>

        {sourceKind === 'none' ? (
          <DropZone
            accept="application/pdf,.pdf,image/*"
            title="点击或拖入身份证扫描件、营业执照或 PDF 合同"
            hint="在页面上按住左键拖拽即可拉出脱敏抹除框"
            onFiles={(files) => files[0] && openFile(files[0])}
          />
        ) : (
          <div className="pdf-stage-wrap">
            <div
              className="pdf-page-frame"
              ref={frameRef}
              style={{ cursor: 'crosshair', overflow: 'hidden' }}
              onPointerDown={startDraw}
            >
              {sourceKind === 'pdf' ? (
                <canvas ref={canvasRef} />
              ) : (
                <img
                  src={imageUrl}
                  alt={fileName}
                  style={{
                    display: 'block',
                    maxWidth: '100%',
                    height: 'auto',
                    pointerEvents: 'none',
                  }}
                />
              )}

              {/* Live watermark preview */}
              {watermark.enabled && watermark.text.trim() && (
                <div
                  style={{
                    position: 'absolute',
                    inset: 0,
                    pointerEvents: 'none',
                    overflow: 'hidden',
                    display: 'grid',
                    gridTemplateColumns: 'repeat(3, 1fr)',
                    alignContent: 'space-around',
                    opacity: watermark.opacity,
                  }}
                >
                  {Array.from({ length: 12 }).map((_, i) => (
                    <div
                      key={i}
                      style={{
                        transform: `rotate(${watermark.angle}deg)`,
                        textAlign: 'center',
                        fontWeight: 700,
                        fontSize: 13,
                        color: watermark.color,
                        whiteSpace: 'nowrap',
                      }}
                    >
                      {watermark.text}
                    </div>
                  ))}
                </div>
              )}

              {/* Existing redaction boxes */}
              {pageBoxes.map((b) => (
                <div
                  key={b.id}
                  className={`redact-box style-${style}`}
                  style={{
                    left: `${b.x * 100}%`,
                    top: `${b.y * 100}%`,
                    width: `${b.width * 100}%`,
                    height: `${b.height * 100}%`,
                  }}
                >
                  {b.label && <span className="redact-tag">{b.label}</span>}
                  <button
                    type="button"
                    className="redact-del"
                    onPointerDown={(e) => e.stopPropagation()}
                    onClick={() => setBoxes((prev) => prev.filter((x) => x.id !== b.id))}
                    title="移除抹除框"
                  >
                    <X size={10} />
                  </button>
                </div>
              ))}

              {/* Active drawing draft */}
              {draftBox && (
                <div
                  style={{
                    position: 'absolute',
                    left: `${draftBox.x * 100}%`,
                    top: `${draftBox.y * 100}%`,
                    width: `${draftBox.w * 100}%`,
                    height: `${draftBox.h * 100}%`,
                    border: '1.5px dashed var(--seal-red)',
                    background: 'rgba(200, 40, 41, 0.2)',
                    pointerEvents: 'none',
                  }}
                />
              )}
            </div>

            <div className="row" style={{ fontSize: 12, color: 'var(--ink-muted)' }}>
              <span>
                操作：在空白处按住鼠标拖拽框选抹除区域，或点击左侧「自动识别当前页敏感信息」。
              </span>
              <button
                className="btn btn-sm"
                onClick={() => {
                  setSourceKind('none');
                  setPdfBytes(null);
                  setImageUrl('');
                  setBoxes([]);
                }}
              >
                更换文件
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
