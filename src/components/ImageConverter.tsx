import { useEffect, useState } from 'react';
import { Download, Image as ImageIcon, Play, Sparkles, Trash2 } from 'lucide-react';
import { zipSync } from 'fflate';
import { DropZone } from './DropZone';
import { downloadBlob, downloadBytes } from '../utils/cryptoEngine';
import {
  encodeImageLocally,
  formatBytes,
  generateSampleImageBlob,
  type OutputImageFormat,
} from '../utils/imageCodec';

interface ImageJob {
  id: string;
  name: string;
  inputBlob: Blob;
  inputUrl: string;
  inputSize: number;
  status: 'pending' | 'processing' | 'done' | 'error';
  outputBlob?: Blob;
  outputUrl?: string;
  outputName?: string;
  outputSize?: number;
  width?: number;
  height?: number;
  encoderUsed?: string;
  error?: string;
}

interface ImageConverterProps {
  notify: (msg: string, tone?: 'info' | 'success' | 'error') => void;
}

export function ImageConverter({ notify }: ImageConverterProps) {
  const [jobs, setJobs] = useState<ImageJob[]>([]);
  const [format, setFormat] = useState<OutputImageFormat>('webp');
  const [lossless, setLossless] = useState(true);
  const [quality, setQuality] = useState(82);
  const [effort, setEffort] = useState(3);
  const [maxDimension, setMaxDimension] = useState(0);
  const [busy, setBusy] = useState(false);

  const [compareJobId, setCompareJobId] = useState<string | null>(null);

  useEffect(() => {
    return () => {
      jobs.forEach((j) => {
        URL.revokeObjectURL(j.inputUrl);
        if (j.outputUrl) URL.revokeObjectURL(j.outputUrl);
      });
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const addFiles = (files: File[]) => {
    const imgs = files.filter(
      (f) => f.type.startsWith('image/') || /\.(png|jpe?g|webp|avif|bmp|gif)$/i.test(f.name),
    );
    if (imgs.length === 0) {
      notify('请选择图片文件（PNG/JPG/WebP/AVIF）', 'error');
      return;
    }
    const added: ImageJob[] = imgs.map((file) => ({
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      name: file.name,
      inputBlob: file,
      inputUrl: URL.createObjectURL(file),
      inputSize: file.size,
      status: 'pending',
    }));
    setJobs((prev) => [...prev, ...added]);
    setCompareJobId(added[0].id);
    notify(`已加入 ${added.length} 张待转换图片`, 'info');
  };

  const loadSample = async () => {
    const blob = await generateSampleImageBlob();
    const id = `sample-${Date.now()}`;
    const job: ImageJob = {
      id,
      name: '示例_印匣画质测试图.png',
      inputBlob: blob,
      inputUrl: URL.createObjectURL(blob),
      inputSize: blob.size,
      status: 'pending',
    };
    setJobs((prev) => [...prev, job]);
    setCompareJobId(id);
    notify('已载入示例测试图，可一键体验真无损 WebP/AVIF 编码', 'success');
  };

  const convertAll = async () => {
    if (jobs.length === 0) return;
    setBusy(true);
    try {
      for (const job of jobs) {
        setJobs((prev) =>
          prev.map((j) => (j.id === job.id ? { ...j, status: 'processing', error: undefined } : j)),
        );
        try {
          const res = await encodeImageLocally(job.inputBlob, {
            format,
            lossless,
            quality,
            effort,
            maxDimension,
          });
          const outName = `${job.name.replace(/\.[^.]+$/, '')}.${res.extension}`;
          const outUrl = URL.createObjectURL(res.blob);
          setJobs((prev) =>
            prev.map((j) => {
              if (j.id !== job.id) return j;
              if (j.outputUrl) URL.revokeObjectURL(j.outputUrl);
              return {
                ...j,
                status: 'done',
                outputBlob: res.blob,
                outputUrl: outUrl,
                outputName: outName,
                outputSize: res.blob.size,
                width: res.width,
                height: res.height,
                encoderUsed: res.encoderUsed,
              };
            }),
          );
        } catch (err) {
          setJobs((prev) =>
            prev.map((j) =>
              j.id === job.id ? { ...j, status: 'error', error: (err as Error).message } : j,
            ),
          );
        }
      }
      notify(`本地 WASM 批量转换完成（目标格式：${format.toUpperCase()}）`, 'success');
    } finally {
      setBusy(false);
    }
  };

  const downloadAllZip = async () => {
    const done = jobs.filter((j) => j.status === 'done' && j.outputBlob && j.outputName);
    if (done.length === 0) return;
    if (done.length === 1) {
      downloadBlob(done[0].outputBlob!, done[0].outputName!);
      return;
    }
    const entries: Record<string, Uint8Array> = {};
    for (const j of done) {
      entries[j.outputName!] = new Uint8Array(await j.outputBlob!.arrayBuffer());
    }
    downloadBytes(
      zipSync(entries, { level: 0 }),
      `converted_${format}_${done.length}imgs.zip`,
      'application/zip',
    );
    notify(`已打包导出 ${done.length} 张图片`, 'success');
  };

  const compareJob = jobs.find((j) => j.id === compareJobId) ?? jobs[0] ?? null;
  const doneCount = jobs.filter((j) => j.status === 'done').length;

  return (
    <div className="studio-grid">
      <div className="card stack">
        <div className="card-title">本地 WASM 图像编码参数</div>

        <div className="field">
          <label className="field-label">输出格式</label>
          <select
            className="select"
            value={format}
            onChange={(e) => setFormat(e.target.value as OutputImageFormat)}
          >
            <option value="webp">WebP（@jsquash/webp WASM）</option>
            <option value="avif">AVIF（@jsquash/avif WASM）</option>
            <option value="png">PNG（无损）</option>
            <option value="jpeg">JPEG（兼容性优先）</option>
          </select>
        </div>

        {(format === 'webp' || format === 'avif') && (
          <label className="checkbox-row">
            <input
              type="checkbox"
              checked={lossless}
              onChange={(e) => setLossless(e.target.checked)}
            />
            启用真无损压缩（Lossless · 像素完全一致）
          </label>
        )}

        {(format === 'jpeg' || ((format === 'webp' || format === 'avif') && !lossless)) && (
          <div className="field">
            <label className="field-label">
              <span>压缩画质</span>
              <span className="mono">{quality}</span>
            </label>
            <input
              className="range-input"
              type="range"
              min={10}
              max={100}
              value={quality}
              onChange={(e) => setQuality(Number(e.target.value))}
            />
          </div>
        )}

        {(format === 'webp' || format === 'avif') && (
          <div className="field">
            <label className="field-label">
              <span>编码力度（越大体积越小但更慢）</span>
              <span className="mono">{effort}</span>
            </label>
            <input
              className="range-input"
              type="range"
              min={0}
              max={6}
              value={effort}
              onChange={(e) => setEffort(Number(e.target.value))}
            />
          </div>
        )}

        <div className="field">
          <label className="field-label">最大边长限制（0 为保持原尺寸）</label>
          <select
            className="select"
            value={maxDimension}
            onChange={(e) => setMaxDimension(Number(e.target.value))}
          >
            <option value={0}>保持原始分辨率</option>
            <option value={2560}>不超过 2560px</option>
            <option value={1920}>不超过 1920px</option>
            <option value={1280}>不超过 1280px</option>
            <option value={1024}>不超过 1024px</option>
          </select>
        </div>

        <div className="hint-box">
          自动通过 Canvas 重绘抹除 EXIF / GPS / 拍摄设备元数据。所有 WebP/AVIF 编码均由内置本地 WASM
          完成，断网可用。
        </div>

        <button
          className="btn btn-primary"
          disabled={busy || jobs.length === 0}
          onClick={convertAll}
        >
          <Play size={15} />
          {busy ? 'WASM 编码中…' : `开始转换 (${jobs.length} 张)`}
        </button>

        {doneCount > 0 && (
          <button className="btn btn-safe" onClick={downloadAllZip}>
            <Download size={15} />
            {doneCount === 1 ? '下载转换结果' : `打包下载 ZIP (${doneCount} 张)`}
          </button>
        )}
      </div>

      <div className="card stack">
        <div className="row-between">
          <div className="row">
            <ImageIcon size={16} color="var(--seal-red)" />
            <strong>批量转换队列 & 对比预览</strong>
          </div>
          <div className="row">
            <button className="btn btn-sm btn-soft" onClick={loadSample}>
              <Sparkles size={14} />
              载入示例图
            </button>
            {jobs.length > 0 && (
              <button
                className="btn btn-sm"
                onClick={() => {
                  jobs.forEach((j) => {
                    URL.revokeObjectURL(j.inputUrl);
                    if (j.outputUrl) URL.revokeObjectURL(j.outputUrl);
                  });
                  setJobs([]);
                  setCompareJobId(null);
                }}
              >
                <Trash2 size={13} />
                清空
              </button>
            )}
          </div>
        </div>

        <DropZone
          compact
          accept="image/*"
          multiple
          title="拖入多张 PNG / JPG / WebP / AVIF 图片"
          hint="支持透明通道无损保留 · 浏览器本地并发零上传"
          onFiles={addFiles}
        />

        {jobs.length > 0 && (
          <div className="stack">
            {jobs.map((job) => {
              const ratio =
                job.outputSize && job.inputSize > 0
                  ? Math.round(((job.outputSize - job.inputSize) / job.inputSize) * 100)
                  : null;
              return (
                <div
                  className="file-item"
                  key={job.id}
                  style={{
                    cursor: 'pointer',
                    borderColor: compareJob?.id === job.id ? 'var(--seal-red)' : 'var(--border)',
                  }}
                  onClick={() => setCompareJobId(job.id)}
                >
                  <img
                    src={job.outputUrl ?? job.inputUrl}
                    alt={job.name}
                    className="file-thumb checkerboard"
                    style={{ height: 46, width: 56 }}
                  />
                  <div className="file-meta">
                    <div className="file-name">{job.outputName ?? job.name}</div>
                    <div className="file-sub">
                      原图 {formatBytes(job.inputSize)}
                      {job.outputSize !== undefined && (
                        <>
                          {' → '}
                          <strong>{formatBytes(job.outputSize)}</strong>{' '}
                          <span
                            className={`badge ${ratio !== null && ratio <= 0 ? 'badge-safe' : 'badge-amber'}`}
                            style={{ padding: '1px 6px', fontSize: 10.5 }}
                          >
                            {ratio !== null && ratio <= 0 ? `${ratio}%` : `+${ratio}%`}
                          </span>
                        </>
                      )}
                      {job.status === 'processing' && ' · 正在编码…'}
                      {job.status === 'error' && ` · 失败: ${job.error}`}
                    </div>
                    {job.encoderUsed && (
                      <div style={{ fontSize: 11, color: 'var(--ink-muted)', marginTop: 2 }}>
                        {job.encoderUsed} · {job.width}×{job.height}
                      </div>
                    )}
                  </div>
                  <div className="row" style={{ gap: 6, flexWrap: 'nowrap' }}>
                    {job.outputBlob && job.outputName && (
                      <button
                        className="btn btn-sm btn-safe"
                        onClick={(e) => {
                          e.stopPropagation();
                          downloadBlob(job.outputBlob!, job.outputName!);
                        }}
                      >
                        <Download size={13} />
                        保存
                      </button>
                    )}
                    <button
                      className="btn btn-sm btn-icon"
                      onClick={(e) => {
                        e.stopPropagation();
                        URL.revokeObjectURL(job.inputUrl);
                        if (job.outputUrl) URL.revokeObjectURL(job.outputUrl);
                        setJobs((prev) => prev.filter((x) => x.id !== job.id));
                      }}
                    >
                      <Trash2 size={13} />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {compareJob && compareJob.outputUrl && (
          <div className="studio-grid-even" style={{ marginTop: 4 }}>
            <div className="card" style={{ padding: 12 }}>
              <div className="field-label" style={{ marginBottom: 8 }}>
                <span>原图</span>
                <span className="mono">{formatBytes(compareJob.inputSize)}</span>
              </div>
              <div
                className="checkerboard"
                style={{ borderRadius: 8, padding: 8, textAlign: 'center' }}
              >
                <img
                  src={compareJob.inputUrl}
                  alt="原图"
                  style={{ maxWidth: '100%', maxHeight: 240, objectFit: 'contain' }}
                />
              </div>
            </div>
            <div className="card" style={{ padding: 12 }}>
              <div className="field-label" style={{ marginBottom: 8 }}>
                <span>转换后 ({format.toUpperCase()})</span>
                <span className="mono">{formatBytes(compareJob.outputSize ?? 0)}</span>
              </div>
              <div
                className="checkerboard"
                style={{ borderRadius: 8, padding: 8, textAlign: 'center' }}
              >
                <img
                  src={compareJob.outputUrl}
                  alt="转换后"
                  style={{ maxWidth: '100%', maxHeight: 240, objectFit: 'contain' }}
                />
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
