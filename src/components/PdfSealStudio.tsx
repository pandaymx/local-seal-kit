import { useEffect, useRef, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Download,
  Plus,
  Sparkles,
  Stamp,
  Trash2,
  X,
} from 'lucide-react';
import { DropZone } from './DropZone';
import { downloadBytes } from '../utils/cryptoEngine';
import { destroyPdfDocument, loadPdfDocument, renderPdfPageToCanvas } from '../utils/pdfjs';
import { generateSampleContractPdf } from '../utils/pdfOps';
import {
  applySealsToPdf,
  generateSampleSealScanDataUrl,
  generateVectorSealDataUrl,
  processSealFileToTransparentPng,
  type PlacedSeal,
  type SealStyle,
} from '../utils/sealEngine';
import { formatBytes } from '../utils/imageCodec';
import type { PDFDocumentProxy } from 'pdfjs-dist/types/src/display/api';

interface PdfSealStudioProps {
  notify: (msg: string, tone?: 'info' | 'success' | 'error') => void;
}

export function PdfSealStudio({ notify }: PdfSealStudioProps) {
  // PDF state
  const [pdfBytes, setPdfBytes] = useState<Uint8Array | null>(null);
  const [pdfName, setPdfName] = useState('');
  const [pdfDoc, setPdfDoc] = useState<PDFDocumentProxy | null>(null);
  const [numPages, setNumPages] = useState(0);
  const [currentPage, setCurrentPage] = useState(1);
  const [pageAspect, setPageAspect] = useState(595 / 842);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const frameRef = useRef<HTMLDivElement | null>(null);

  // Seal maker / extractor state
  const [sealTab, setSealTab] = useState<'generate' | 'extract'>('generate');
  const [sealStyle, setSealStyle] = useState<SealStyle>('circle');
  const [companyName, setCompanyName] = useState('星辰数字科技有限公司');
  const [subtitle, setSubtitle] = useState('合同专用章');
  const [securityCode, setSecurityCode] = useState('1101089988210');
  const [sealColor, setSealColor] = useState('#C82829');
  const [aging, setAging] = useState(0.2);

  // Extractor state
  const [rawScanUrl, setRawScanUrl] = useState<string>('');
  const [threshold, setThreshold] = useState(65);
  const [feather, setFeather] = useState(28);
  const [boost, setBoost] = useState(1.25);

  const [activeSealUrl, setActiveSealUrl] = useState<string>('');
  const [placedSeals, setPlacedSeals] = useState<PlacedSeal[]>([]);
  const [selectedSealId, setSelectedSealId] = useState<string | null>(null);

  // Perforation (骑缝章) & export options
  const [enablePerf, setEnablePerf] = useState(false);
  const [perfSizeRatio, setPerfSizeRatio] = useState(0.2);
  const [perfYCenter, setPerfYCenter] = useState(0.5);
  const [flattenExport, setFlattenExport] = useState(false);
  const [busy, setBusy] = useState(false);

  // Generate live vector seal
  useEffect(() => {
    if (sealTab !== 'generate') return;
    const url = generateVectorSealDataUrl({
      style: sealStyle,
      companyName,
      subtitle,
      securityCode,
      color: sealColor,
      aging,
    });
    setActiveSealUrl(url);
  }, [sealTab, sealStyle, companyName, subtitle, securityCode, sealColor, aging]);

  // Process uploaded scan seal
  useEffect(() => {
    if (sealTab !== 'extract' || !rawScanUrl) return;
    let cancelled = false;
    processSealFileToTransparentPng(rawScanUrl, { threshold, feather, boost })
      .then((png) => {
        if (!cancelled) setActiveSealUrl(png);
      })
      .catch((e) => notify(`抠取红章失败：${(e as Error).message}`, 'error'));
    return () => {
      cancelled = true;
    };
  }, [sealTab, rawScanUrl, threshold, feather, boost, notify]);

  // Render current PDF page
  useEffect(() => {
    if (!pdfDoc || !canvasRef.current) return;
    let cancelled = false;
    renderPdfPageToCanvas(pdfDoc, currentPage, canvasRef.current, 1.4)
      .then((info) => {
        if (!cancelled) setPageAspect(info.cssWidth / Math.max(1, info.cssHeight));
      })
      .catch((e) => notify(`渲染 PDF 页面失败：${(e as Error).message}`, 'error'));
    return () => {
      cancelled = true;
    };
  }, [pdfDoc, currentPage, notify]);

  useEffect(() => {
    return () => {
      void destroyPdfDocument(pdfDoc);
    };
  }, [pdfDoc]);

  const openPdf = async (bytes: Uint8Array, name: string) => {
    try {
      const doc = await loadPdfDocument(bytes);
      setPdfDoc((prev) => {
        void destroyPdfDocument(prev);
        return doc;
      });
      setPdfBytes(bytes);
      setPdfName(name);
      setNumPages(doc.numPages);
      setCurrentPage(1);
      setPlacedSeals([]);
      setSelectedSealId(null);
      notify(`已加载合同：${name}（${doc.numPages} 页）`, 'success');
    } catch (e) {
      notify(`加载 PDF 失败：${(e as Error).message}`, 'error');
    }
  };

  const stampActiveSeal = () => {
    if (!pdfBytes || !activeSealUrl) return;
    const widthNorm = 0.22;
    const heightNorm = widthNorm * pageAspect; // keep square aspect ratio on portrait/landscape pages
    const id = `seal-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const nextSeal: PlacedSeal = {
      id,
      pageNumber: currentPage,
      dataUrl: activeSealUrl,
      x: 0.62,
      y: 0.72,
      width: widthNorm,
      height: heightNorm,
      rotation: -4,
      opacity: 0.92,
    };
    setPlacedSeals((prev) => [...prev, nextSeal]);
    setSelectedSealId(id);
    notify('已添加到当前页，拖拽可定位，右下角圆点缩放', 'info');
  };

  // Drag / Resize handlers
  const beginDragSeal = (e: React.PointerEvent, seal: PlacedSeal, mode: 'move' | 'resize') => {
    e.stopPropagation();
    const frame = frameRef.current;
    if (!frame) return;
    const rect = frame.getBoundingClientRect();
    const startX = e.clientX;
    const startY = e.clientY;
    const origX = seal.x;
    const origY = seal.y;
    const origW = seal.width;
    const origH = seal.height;

    setSelectedSealId(seal.id);

    const onMove = (ev: PointerEvent) => {
      const dx = (ev.clientX - startX) / Math.max(1, rect.width);
      const dy = (ev.clientY - startY) / Math.max(1, rect.height);
      setPlacedSeals((prev) =>
        prev.map((s) => {
          if (s.id !== seal.id) return s;
          if (mode === 'move') {
            return {
              ...s,
              x: Math.max(-0.1, Math.min(0.95, origX + dx)),
              y: Math.max(-0.1, Math.min(0.95, origY + dy)),
            };
          }
          const newW = Math.max(0.06, Math.min(0.65, origW + dx));
          const ratio = origH / Math.max(0.001, origW);
          return {
            ...s,
            width: newW,
            height: newW * ratio,
          };
        }),
      );
    };

    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  const handleExport = async () => {
    if (!pdfBytes) return;
    if (placedSeals.length === 0 && !enablePerf) {
      notify('请先点击「盖到当前页」或启用「跨页骑缝章」', 'error');
      return;
    }
    setBusy(true);
    try {
      const allPages = Array.from({ length: numPages }, (_, i) => i + 1);
      const out = await applySealsToPdf(pdfBytes, placedSeals, {
        perforation:
          enablePerf && numPages >= 2
            ? {
                enabled: true,
                dataUrl: activeSealUrl,
                pages: allPages,
                sizeRatio: perfSizeRatio,
                yCenter: perfYCenter,
                opacity: 0.9,
              }
            : undefined,
        flatten: flattenExport,
        stripMetadata: true,
      });
      const base = pdfName.replace(/\.pdf$/i, '') || 'contract';
      downloadBytes(out, `${base}_signed.pdf`, 'application/pdf');
      notify(
        `盖章完成，已导出${flattenExport ? '防抠图扁平化' : '高清矢量叠加'} PDF (${formatBytes(out.byteLength)})`,
        'success',
      );
    } catch (e) {
      notify(`导出失败：${(e as Error).message}`, 'error');
    } finally {
      setBusy(false);
    }
  };

  const selectedSeal = placedSeals.find((s) => s.id === selectedSealId) ?? null;
  const currentPageSeals = placedSeals.filter((s) => s.pageNumber === currentPage);

  return (
    <div className="studio-grid">
      {/* Left Tool Panel */}
      <div className="card stack">
        <div className="card-title">1. 准备透明电子红章</div>
        <div className="seg-tabs" style={{ width: '100%' }}>
          <button
            className={`seg-tab ${sealTab === 'generate' ? 'active' : ''}`}
            style={{ flex: 1 }}
            onClick={() => setSealTab('generate')}
          >
            本地生成印章
          </button>
          <button
            className={`seg-tab ${sealTab === 'extract' ? 'active' : ''}`}
            style={{ flex: 1 }}
            onClick={() => setSealTab('extract')}
          >
            红章扫描件抠图
          </button>
        </div>

        {/* Live transparent preview */}
        <div
          className="checkerboard"
          style={{
            height: 148,
            borderRadius: 10,
            border: '1px solid var(--border)',
            display: 'grid',
            placeItems: 'center',
            padding: 10,
          }}
        >
          {activeSealUrl ? (
            <img
              src={activeSealUrl}
              alt="透明红章预览"
              style={{ maxHeight: 124, maxWidth: '100%', objectFit: 'contain' }}
            />
          ) : (
            <span style={{ fontSize: 12, color: 'var(--ink-muted)' }}>等待上传扫描件…</span>
          )}
        </div>

        {sealTab === 'generate' ? (
          <div className="stack" style={{ gap: 9 }}>
            <div className="row">
              <select
                className="select"
                style={{ flex: 1 }}
                value={sealStyle}
                onChange={(e) => setSealStyle(e.target.value as SealStyle)}
              >
                <option value="circle">标准圆章（公章/合同章）</option>
                <option value="oval">椭圆章（财务/发票章）</option>
                <option value="rect">矩形条章（日期/核验章）</option>
              </select>
              <input
                type="color"
                value={sealColor}
                onChange={(e) => setSealColor(e.target.value)}
                title="印泥颜色"
                style={{
                  width: 38,
                  height: 36,
                  border: '1px solid var(--border-strong)',
                  borderRadius: 8,
                  padding: 2,
                  background: 'var(--bg-input)',
                  cursor: 'pointer',
                }}
              />
            </div>

            <div className="field">
              <label className="field-label">单位名称 / 主标题</label>
              <input
                className="input"
                value={companyName}
                onChange={(e) => setCompanyName(e.target.value)}
                placeholder="例如：星辰数字科技有限公司"
              />
            </div>
            <div className="field">
              <label className="field-label">副标题 / 印章用途</label>
              <input
                className="input"
                value={subtitle}
                onChange={(e) => setSubtitle(e.target.value)}
                placeholder="合同专用章"
              />
            </div>
            {sealStyle !== 'rect' && (
              <div className="field">
                <label className="field-label">防伪编码（可选）</label>
                <input
                  className="input mono"
                  value={securityCode}
                  onChange={(e) => setSecurityCode(e.target.value)}
                />
              </div>
            )}
            <div className="field">
              <label className="field-label">
                <span>真实印泥做旧颗粒</span>
                <span className="mono">{Math.round(aging * 100)}%</span>
              </label>
              <input
                className="range-input"
                type="range"
                min={0}
                max={0.85}
                step={0.05}
                value={aging}
                onChange={(e) => setAging(Number(e.target.value))}
              />
            </div>
          </div>
        ) : (
          <div className="stack" style={{ gap: 9 }}>
            <DropZone
              compact
              accept="image/*"
              title="上传带红章的拍照/扫描件"
              hint="纯像素算法去除白底灰底与黑色文字"
              onFiles={async (files) => {
                const f = files[0];
                if (!f) return;
                const reader = new FileReader();
                reader.onload = () => setRawScanUrl(String(reader.result || ''));
                reader.readAsDataURL(f);
              }}
            />
            <button
              className="btn btn-sm btn-soft"
              onClick={() => setRawScanUrl(generateSampleSealScanDataUrl())}
            >
              <Sparkles size={14} />
              载入示例扫描红章测试去底
            </button>
            <div className="field">
              <label className="field-label">
                <span>红色提取阈值</span>
                <span className="mono">{threshold}</span>
              </label>
              <input
                className="range-input"
                type="range"
                min={20}
                max={130}
                value={threshold}
                onChange={(e) => setThreshold(Number(e.target.value))}
              />
            </div>
            <div className="field">
              <label className="field-label">
                <span>边缘羽化平滑</span>
                <span className="mono">{feather}</span>
              </label>
              <input
                className="range-input"
                type="range"
                min={8}
                max={60}
                value={feather}
                onChange={(e) => setFeather(Number(e.target.value))}
              />
            </div>
            <div className="field">
              <label className="field-label">
                <span>印泥饱和度增强</span>
                <span className="mono">{boost.toFixed(2)}×</span>
              </label>
              <input
                className="range-input"
                type="range"
                min={1}
                max={1.7}
                step={0.05}
                value={boost}
                onChange={(e) => setBoost(Number(e.target.value))}
              />
            </div>
          </div>
        )}

        <div className="divider" />

        <div className="card-title" style={{ marginBottom: 4 }}>
          2. 盖章与骑缝章选项
        </div>
        <button
          className="btn btn-soft"
          disabled={!pdfBytes || !activeSealUrl}
          onClick={stampActiveSeal}
        >
          <Plus size={15} />
          盖到当前页（第 {currentPage} 页）
        </button>

        {selectedSeal && (
          <div className="hint-box stack" style={{ gap: 8 }}>
            <div className="row-between">
              <strong style={{ fontSize: 12 }}>选中印章微调</strong>
              <button
                className="btn btn-sm btn-icon"
                onClick={() => {
                  setPlacedSeals((prev) => prev.filter((s) => s.id !== selectedSeal.id));
                  setSelectedSealId(null);
                }}
                title="删除此章"
              >
                <Trash2 size={13} />
              </button>
            </div>
            <div className="field">
              <label className="field-label">
                <span>旋转角度</span>
                <span className="mono">{selectedSeal.rotation}°</span>
              </label>
              <input
                className="range-input"
                type="range"
                min={-45}
                max={45}
                value={selectedSeal.rotation}
                onChange={(e) => {
                  const rot = Number(e.target.value);
                  setPlacedSeals((prev) =>
                    prev.map((s) => (s.id === selectedSeal.id ? { ...s, rotation: rot } : s)),
                  );
                }}
              />
            </div>
            <div className="field">
              <label className="field-label">
                <span>透明度</span>
                <span className="mono">{Math.round(selectedSeal.opacity * 100)}%</span>
              </label>
              <input
                className="range-input"
                type="range"
                min={0.35}
                max={1}
                step={0.05}
                value={selectedSeal.opacity}
                onChange={(e) => {
                  const op = Number(e.target.value);
                  setPlacedSeals((prev) =>
                    prev.map((s) => (s.id === selectedSeal.id ? { ...s, opacity: op } : s)),
                  );
                }}
              />
            </div>
          </div>
        )}

        <label className="checkbox-row">
          <input
            type="checkbox"
            checked={enablePerf}
            onChange={(e) => setEnablePerf(e.target.checked)}
            disabled={numPages < 2}
          />
          启用跨页骑缝章（自动等分贴合右边缘）
        </label>
        {enablePerf && numPages >= 2 && (
          <div className="stack" style={{ gap: 6, paddingLeft: 22 }}>
            <div className="field">
              <label className="field-label">
                <span>骑缝章垂直位置</span>
                <span className="mono">{Math.round(perfYCenter * 100)}%</span>
              </label>
              <input
                className="range-input"
                type="range"
                min={0.18}
                max={0.82}
                step={0.02}
                value={perfYCenter}
                onChange={(e) => setPerfYCenter(Number(e.target.value))}
              />
            </div>
            <div className="field">
              <label className="field-label">
                <span>骑缝章大小比例</span>
                <span className="mono">{Math.round(perfSizeRatio * 100)}%</span>
              </label>
              <input
                className="range-input"
                type="range"
                min={0.12}
                max={0.3}
                step={0.01}
                value={perfSizeRatio}
                onChange={(e) => setPerfSizeRatio(Number(e.target.value))}
              />
            </div>
          </div>
        )}

        <label className="checkbox-row">
          <input
            type="checkbox"
            checked={flattenExport}
            onChange={(e) => setFlattenExport(e.target.checked)}
          />
          防抠图扁平化导出（光栅化合并图层）
        </label>

        <button className="btn btn-primary" disabled={busy || !pdfBytes} onClick={handleExport}>
          <Download size={15} />
          {busy ? '正在生成签章 PDF…' : '导出已盖章 PDF'}
        </button>

        <div className="hint-box">
          合规提示：本地图像印章仅用于内部办公、测试及授权扫描件排版，不构成《电子签名法》意义上的
          CA 数字签名。
        </div>
      </div>

      {/* Right Interactive PDF Canvas */}
      <div className="card stack">
        <div className="row-between">
          <div className="row">
            <Stamp size={16} color="var(--seal-red)" />
            <strong>{pdfName || '尚未载入 PDF 合同'}</strong>
            {placedSeals.length > 0 && (
              <span className="badge badge-red">已放置 {placedSeals.length} 枚</span>
            )}
          </div>
          <div className="row">
            {pdfBytes && (
              <>
                <button
                  className="btn btn-sm btn-icon"
                  disabled={currentPage <= 1}
                  onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                >
                  <ChevronLeft size={15} />
                </button>
                <span className="mono" style={{ minWidth: 58, textAlign: 'center' }}>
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
                await openPdf(sample, '示例_应用商店上架授权与合规声明书.pdf');
              }}
            >
              <Sparkles size={14} />
              载入示例合同
            </button>
          </div>
        </div>

        {!pdfBytes ? (
          <DropZone
            accept="application/pdf,.pdf"
            title="点击或拖入待盖章的 PDF 合同 / 授权书"
            hint="所有页面均在浏览器本地渲染，零网络传输"
            onFiles={async (files) => {
              const f = files[0];
              if (!f) return;
              await openPdf(new Uint8Array(await f.arrayBuffer()), f.name);
            }}
          />
        ) : (
          <div className="pdf-stage-wrap" onClick={() => setSelectedSealId(null)}>
            <div className="pdf-page-frame" ref={frameRef}>
              <canvas ref={canvasRef} />
              {currentPageSeals.map((seal) => {
                const isSelected = seal.id === selectedSealId;
                return (
                  <div
                    key={seal.id}
                    className={`seal-overlay ${isSelected ? 'selected' : ''}`}
                    style={{
                      left: `${seal.x * 100}%`,
                      top: `${seal.y * 100}%`,
                      width: `${seal.width * 100}%`,
                      height: `${seal.height * 100}%`,
                      opacity: seal.opacity,
                    }}
                    onPointerDown={(e) => beginDragSeal(e, seal, 'move')}
                    onClick={(e) => e.stopPropagation()}
                  >
                    <img
                      src={seal.dataUrl}
                      alt="seal"
                      style={{ transform: `rotate(${seal.rotation}deg)` }}
                    />
                    {isSelected && (
                      <>
                        <button
                          type="button"
                          className="seal-delete-btn"
                          onPointerDown={(e) => e.stopPropagation()}
                          onClick={() => {
                            setPlacedSeals((prev) => prev.filter((s) => s.id !== seal.id));
                            setSelectedSealId(null);
                          }}
                          title="删除"
                        >
                          <X size={11} />
                        </button>
                        <div
                          className="seal-resize-handle"
                          onPointerDown={(e) => beginDragSeal(e, seal, 'resize')}
                          title="拖拽缩放"
                        />
                      </>
                    )}
                  </div>
                );
              })}

              {/* Visual preview of right-margin 骑缝章 */}
              {enablePerf && numPages >= 2 && activeSealUrl && (
                <div
                  style={{
                    position: 'absolute',
                    right: 0,
                    top: `${(perfYCenter - (perfSizeRatio * pageAspect) / 2) * 100}%`,
                    width: `${(perfSizeRatio / numPages) * 100}%`,
                    height: `${perfSizeRatio * pageAspect * 100}%`,
                    overflow: 'hidden',
                    pointerEvents: 'none',
                    opacity: 0.85,
                    borderLeft: '1px dashed var(--seal-red)',
                  }}
                >
                  <img
                    src={activeSealUrl}
                    alt="骑缝章预览"
                    style={{
                      position: 'absolute',
                      top: 0,
                      left: `${-(currentPage - 1) * 100}%`,
                      width: `${numPages * 100}%`,
                      height: '100%',
                      maxWidth: 'none',
                    }}
                  />
                </div>
              )}
            </div>

            <div className="row" style={{ fontSize: 12, color: 'var(--ink-muted)' }}>
              <span>
                提示：点击左侧「盖到当前页」后，可在合同上自由拖拽定位、拉动右下圆点缩放。
              </span>
              <button
                className="btn btn-sm"
                onClick={() => {
                  setPdfBytes(null);
                  setPdfDoc((prev) => {
                    void destroyPdfDocument(prev);
                    return null;
                  });
                  setPlacedSeals([]);
                }}
              >
                更换 PDF
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
