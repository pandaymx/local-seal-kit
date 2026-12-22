import { useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Download,
  FilePlus2,
  RotateCw,
  Scissors,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { DropZone } from './DropZone';
import { downloadBytes } from '../utils/cryptoEngine';
import { destroyPdfDocument, loadPdfDocument, renderPdfThumbnail } from '../utils/pdfjs';
import { generateSampleContractPdf, mergePdfs, splitPdf } from '../utils/pdfOps';
import { formatBytes } from '../utils/imageCodec';

interface QueueItem {
  id: string;
  name: string;
  kind: 'pdf' | 'image';
  bytes: Uint8Array;
  pageCount: number;
  thumbUrl: string;
  rotation: number;
  pageSelection: string;
}

interface PdfMergeSplitProps {
  notify: (msg: string, tone?: 'info' | 'success' | 'error') => void;
}

export function PdfMergeSplit({ notify }: PdfMergeSplitProps) {
  const [subMode, setSubMode] = useState<'merge' | 'split'>('merge');

  // Merge state
  const [queue, setQueue] = useState<QueueItem[]>([]);
  const [stripMeta, setStripMeta] = useState(true);
  const [fitA4, setFitA4] = useState(true);
  const [busy, setBusy] = useState(false);

  // Split state
  const [splitFile, setSplitFile] = useState<{
    name: string;
    bytes: Uint8Array;
    pageCount: number;
    thumbs: Array<{ page: number; url: string }>;
  } | null>(null);
  const [splitMode, setSplitMode] = useState<'extract' | 'everyN' | 'single'>('extract');
  const [rangeInput, setRangeInput] = useState('1');
  const [everyN, setEveryN] = useState(1);
  const [selectedPages, setSelectedPages] = useState<number[]>([1]);

  const addMergeFiles = async (files: File[]) => {
    setBusy(true);
    try {
      const added: QueueItem[] = [];
      for (const file of files) {
        const lower = file.name.toLowerCase();
        const bytes = new Uint8Array(await file.arrayBuffer());
        if (file.type === 'application/pdf' || lower.endsWith('.pdf')) {
          const doc = await loadPdfDocument(bytes);
          const thumb = await renderPdfThumbnail(doc, 1, 140);
          const count = doc.numPages;
          await destroyPdfDocument(doc);
          added.push({
            id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
            name: file.name,
            kind: 'pdf',
            bytes,
            pageCount: count,
            thumbUrl: thumb.dataUrl,
            rotation: 0,
            pageSelection: '',
          });
        } else if (
          file.type === 'image/png' ||
          file.type === 'image/jpeg' ||
          /\.(png|jpe?g)$/.test(lower)
        ) {
          const url = URL.createObjectURL(file);
          added.push({
            id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
            name: file.name,
            kind: 'image',
            bytes,
            pageCount: 1,
            thumbUrl: url,
            rotation: 0,
            pageSelection: '',
          });
        } else {
          notify(`已跳过不支持的文件格式：${file.name}`, 'error');
        }
      }
      if (added.length > 0) {
        setQueue((prev) => [...prev, ...added]);
        notify(`已加入 ${added.length} 个文件（仅保存在本地内存）`, 'success');
      }
    } catch (e) {
      notify(`读取文件失败：${(e as Error).message}`, 'error');
    } finally {
      setBusy(false);
    }
  };

  const loadSampleMerge = async () => {
    setBusy(true);
    try {
      const sampleBytes = await generateSampleContractPdf();
      const doc = await loadPdfDocument(sampleBytes);
      const thumb = await renderPdfThumbnail(doc, 1, 140);
      await destroyPdfDocument(doc);
      setQueue((prev) => [
        ...prev,
        {
          id: `sample-${Date.now()}`,
          name: '示例_应用商店授权与合规声明书.pdf',
          kind: 'pdf',
          bytes: sampleBytes,
          pageCount: 2,
          thumbUrl: thumb.dataUrl,
          rotation: 0,
          pageSelection: '',
        },
      ]);
      notify('已载入 2 页本地示例合同 PDF', 'success');
    } catch (e) {
      notify(`生成示例 PDF 失败：${(e as Error).message}`, 'error');
    } finally {
      setBusy(false);
    }
  };

  const moveItem = (idx: number, delta: number) => {
    setQueue((prev) => {
      const target = idx + delta;
      if (target < 0 || target >= prev.length) return prev;
      const next = [...prev];
      const [item] = next.splice(idx, 1);
      next.splice(target, 0, item);
      return next;
    });
  };

  const handleMergeExport = async () => {
    if (queue.length === 0) return;
    setBusy(true);
    try {
      const merged = await mergePdfs(
        queue.map((q) => ({
          id: q.id,
          name: q.name,
          kind: q.kind,
          bytes: q.bytes,
          rotation: q.rotation,
          pageSelection: q.pageSelection,
        })),
        { stripMetadata: stripMeta, fitPageSize: fitA4 ? 'a4' : 'original' },
      );
      downloadBytes(merged, `merged_${queue.length}files.pdf`, 'application/pdf');
      notify(`合并完成，已导出 (${formatBytes(merged.byteLength)})`, 'success');
    } catch (e) {
      notify(`合并失败：${(e as Error).message}`, 'error');
    } finally {
      setBusy(false);
    }
  };

  const loadSplitPdf = async (bytes: Uint8Array, name: string) => {
    setBusy(true);
    try {
      const doc = await loadPdfDocument(bytes);
      const total = doc.numPages;
      const previewLimit = Math.min(total, 24);
      const thumbs: Array<{ page: number; url: string }> = [];
      for (let p = 1; p <= previewLimit; p++) {
        const t = await renderPdfThumbnail(doc, p, 140);
        thumbs.push({ page: p, url: t.dataUrl });
      }
      await destroyPdfDocument(doc);
      setSplitFile({ name, bytes, pageCount: total, thumbs });
      setSelectedPages([1]);
      setRangeInput('1');
      notify(`已加载 ${name}（共 ${total} 页）`, 'success');
    } catch (e) {
      notify(`解析 PDF 失败：${(e as Error).message}`, 'error');
    } finally {
      setBusy(false);
    }
  };

  const toggleSplitPage = (p: number) => {
    setSelectedPages((prev) => {
      const next = prev.includes(p)
        ? prev.filter((x) => x !== p)
        : [...prev, p].sort((a, b) => a - b);
      setRangeInput(next.join(', '));
      return next;
    });
  };

  const handleSplitExport = async () => {
    if (!splitFile) return;
    setBusy(true);
    try {
      const res = await splitPdf(splitFile.bytes, splitMode, {
        rangeInput,
        everyN,
        baseName: splitFile.name,
        stripMetadata: stripMeta,
      });
      downloadBytes(res.bytes, res.filename, res.isZip ? 'application/zip' : 'application/pdf');
      notify(
        res.isZip
          ? `已拆分为 ${res.fileCount} 份 PDF 并打包为 ZIP`
          : `已提取目标页并导出 PDF (${formatBytes(res.bytes.byteLength)})`,
        'success',
      );
    } catch (e) {
      notify(`拆分失败：${(e as Error).message}`, 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="stack">
      <div className="row-between">
        <div className="seg-tabs">
          <button
            className={`seg-tab ${subMode === 'merge' ? 'active' : ''}`}
            onClick={() => setSubMode('merge')}
          >
            <FilePlus2 size={14} style={{ verticalAlign: '-2px', marginRight: 5 }} />
            合并 PDF / 图片
          </button>
          <button
            className={`seg-tab ${subMode === 'split' ? 'active' : ''}`}
            onClick={() => setSubMode('split')}
          >
            <Scissors size={14} style={{ verticalAlign: '-2px', marginRight: 5 }} />
            拆分 / 提取页面
          </button>
        </div>

        <label className="checkbox-row">
          <input
            type="checkbox"
            checked={stripMeta}
            onChange={(e) => setStripMeta(e.target.checked)}
          />
          导出时清除 PDF 元数据（作者/软件指纹）
        </label>
      </div>

      {subMode === 'merge' ? (
        <div className="studio-grid">
          <div className="card stack">
            <div className="card-title">添加待合并文件</div>
            <DropZone
              accept="application/pdf,.pdf,image/png,image/jpeg,.png,.jpg,.jpeg"
              multiple
              title="拖入 PDF 或 PNG/JPG 图片"
              hint="支持混排合并 · 可调整顺序与旋转角度"
              onFiles={addMergeFiles}
            />
            <button className="btn btn-soft" onClick={loadSampleMerge} disabled={busy}>
              <Sparkles size={15} />
              载入示例合同 PDF
            </button>

            <div className="divider" />

            <label className="checkbox-row">
              <input type="checkbox" checked={fitA4} onChange={(e) => setFitA4(e.target.checked)} />
              图片自动居中适配标准 A4 页面
            </label>

            <button
              className="btn btn-primary"
              disabled={busy || queue.length === 0}
              onClick={handleMergeExport}
            >
              <Download size={15} />
              {busy ? '正在本地合成…' : `合并并下载 (${queue.length} 个文件)`}
            </button>

            {queue.length > 0 && (
              <button className="btn btn-sm" onClick={() => setQueue([])}>
                清空队列
              </button>
            )}
          </div>

          <div className="card stack">
            <div className="card-title">
              <span>合并顺序队列</span>
              <span className="badge badge-neutral">
                共 {queue.reduce((s, q) => s + q.pageCount, 0)} 页
              </span>
            </div>

            {queue.length === 0 ? (
              <div className="hint-box" style={{ textAlign: 'center', padding: '44px 16px' }}>
                还没有添加文件。上传多份 PDF
                或扫描件图片（如营业执照、授权书、身份证明），即可在本地无损合并为一个 PDF。
              </div>
            ) : (
              <div className="stack">
                {queue.map((item, idx) => (
                  <div className="file-item" key={item.id}>
                    <img
                      src={item.thumbUrl}
                      alt={item.name}
                      className="file-thumb"
                      style={{ transform: `rotate(${item.rotation}deg)` }}
                    />
                    <div className="file-meta">
                      <div className="file-name">
                        {idx + 1}. {item.name}
                      </div>
                      <div className="file-sub">
                        {item.kind === 'pdf' ? `PDF · ${item.pageCount} 页` : '图片 · 1 页'} ·{' '}
                        {formatBytes(item.bytes.byteLength)}
                        {item.rotation !== 0 ? ` · 旋转 ${item.rotation}°` : ''}
                      </div>
                      {item.kind === 'pdf' && item.pageCount > 1 && (
                        <input
                          className="input mono"
                          style={{ marginTop: 6, padding: '4px 8px', fontSize: 11.5 }}
                          placeholder={`可选页码范围，留空为全部 (如 1-${item.pageCount})`}
                          value={item.pageSelection}
                          onChange={(e) => {
                            const val = e.target.value;
                            setQueue((prev) =>
                              prev.map((x) =>
                                x.id === item.id ? { ...x, pageSelection: val } : x,
                              ),
                            );
                          }}
                        />
                      )}
                    </div>
                    <div className="row" style={{ gap: 4, flexWrap: 'nowrap' }}>
                      <button
                        className="btn btn-icon btn-sm"
                        title="上移"
                        disabled={idx === 0}
                        onClick={() => moveItem(idx, -1)}
                      >
                        <ArrowUp size={14} />
                      </button>
                      <button
                        className="btn btn-icon btn-sm"
                        title="下移"
                        disabled={idx === queue.length - 1}
                        onClick={() => moveItem(idx, 1)}
                      >
                        <ArrowDown size={14} />
                      </button>
                      <button
                        className="btn btn-icon btn-sm"
                        title="顺时针旋转 90°"
                        onClick={() =>
                          setQueue((prev) =>
                            prev.map((x) =>
                              x.id === item.id ? { ...x, rotation: (x.rotation + 90) % 360 } : x,
                            ),
                          )
                        }
                      >
                        <RotateCw size={14} />
                      </button>
                      <button
                        className="btn btn-icon btn-sm"
                        title="移除"
                        onClick={() => setQueue((prev) => prev.filter((x) => x.id !== item.id))}
                      >
                        <Trash2 size={14} />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      ) : (
        <div className="studio-grid">
          <div className="card stack">
            <div className="card-title">选择待拆分 PDF</div>
            <DropZone
              accept="application/pdf,.pdf"
              title="拖入单个 PDF 文件"
              hint="支持按页提取、按 N 页切分、逐页导出 ZIP"
              onFiles={async (files) => {
                const f = files[0];
                if (!f) return;
                await loadSplitPdf(new Uint8Array(await f.arrayBuffer()), f.name);
              }}
            />
            <button
              className="btn btn-soft"
              disabled={busy}
              onClick={async () => {
                const sample = await generateSampleContractPdf();
                await loadSplitPdf(sample, '示例_应用商店授权与合规声明书.pdf');
              }}
            >
              <Sparkles size={15} />
              载入示例 2 页合同
            </button>

            {splitFile && (
              <>
                <div className="divider" />
                <div className="field">
                  <label className="field-label">拆分方式</label>
                  <select
                    className="select"
                    value={splitMode}
                    onChange={(e) =>
                      setSplitMode(e.target.value as 'extract' | 'everyN' | 'single')
                    }
                  >
                    <option value="extract">提取指定页码（合并导出单个 PDF）</option>
                    <option value="everyN">每 N 页拆分为一份（打包 ZIP）</option>
                    <option value="single">逐页拆分为独立单页（打包 ZIP）</option>
                  </select>
                </div>

                {splitMode === 'extract' && (
                  <div className="field">
                    <label className="field-label">
                      <span>页码范围（共 {splitFile.pageCount} 页）</span>
                    </label>
                    <input
                      className="input mono"
                      value={rangeInput}
                      onChange={(e) => setRangeInput(e.target.value)}
                      placeholder="例如: 1-2, 4"
                    />
                  </div>
                )}

                {splitMode === 'everyN' && (
                  <div className="field">
                    <label className="field-label">每份包含页数</label>
                    <input
                      className="input mono"
                      type="number"
                      min={1}
                      max={splitFile.pageCount}
                      value={everyN}
                      onChange={(e) => setEveryN(Math.max(1, Number(e.target.value) || 1))}
                    />
                  </div>
                )}

                <button className="btn btn-primary" disabled={busy} onClick={handleSplitExport}>
                  <Download size={15} />
                  {busy
                    ? '正在本地拆分…'
                    : splitMode === 'extract'
                      ? '提取并下载 PDF'
                      : '拆分并下载 ZIP'}
                </button>
              </>
            )}
          </div>

          <div className="card stack">
            <div className="card-title">
              <span>页面缩略图预览</span>
              {splitFile && (
                <span className="badge badge-neutral">
                  {splitFile.name} · 共 {splitFile.pageCount} 页
                </span>
              )}
            </div>
            {!splitFile ? (
              <div className="hint-box" style={{ textAlign: 'center', padding: '44px 16px' }}>
                请先载入需要拆分的 PDF 文件，点击缩略图即可快速勾选要提取的页码。
              </div>
            ) : (
              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: 'repeat(auto-fill, minmax(128px, 1fr))',
                  gap: 12,
                }}
              >
                {splitFile.thumbs.map((t) => {
                  const active = selectedPages.includes(t.page);
                  return (
                    <button
                      key={t.page}
                      type="button"
                      onClick={() => splitMode === 'extract' && toggleSplitPage(t.page)}
                      style={{
                        padding: 8,
                        borderRadius: 10,
                        border: `2px solid ${active && splitMode === 'extract' ? 'var(--seal-red)' : 'var(--border)'}`,
                        background:
                          active && splitMode === 'extract'
                            ? 'var(--seal-red-soft)'
                            : 'var(--bg-subtle)',
                        cursor: splitMode === 'extract' ? 'pointer' : 'default',
                        textAlign: 'center',
                        fontFamily: 'inherit',
                      }}
                    >
                      <img
                        src={t.url}
                        alt={`第 ${t.page} 页`}
                        style={{
                          width: '100%',
                          borderRadius: 4,
                          background: '#fff',
                          border: '1px solid var(--border)',
                          display: 'block',
                        }}
                      />
                      <div
                        style={{
                          fontSize: 12,
                          fontWeight: 600,
                          marginTop: 6,
                          color:
                            active && splitMode === 'extract'
                              ? 'var(--seal-red)'
                              : 'var(--ink-secondary)',
                        }}
                      >
                        第 {t.page} 页
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
