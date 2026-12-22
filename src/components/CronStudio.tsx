import { useMemo, useState } from 'react';
import { Clock, Copy, Sparkles } from 'lucide-react';
import {
  CRON_PRESETS,
  CRON_TIMEZONES,
  describeCronZh,
  get24hTimelineSlots,
  getNextRuns,
  parseCron,
  type CronMode,
} from '../utils/cronEngine';

interface CronStudioProps {
  notify: (msg: string, tone?: 'info' | 'success' | 'error') => void;
}

export function CronStudio({ notify }: CronStudioProps) {
  const [mode, setMode] = useState<CronMode>('5');
  const [expr, setExpr] = useState('30 9 * * 1-5');
  const [timeZone, setTimeZone] = useState('Asia/Shanghai');
  const [count, setCount] = useState(10);

  const analysis = useMemo(() => {
    try {
      const parsed = parseCron(expr, mode);
      const description = describeCronZh(parsed);
      const now = new Date();
      const runs = getNextRuns(expr, { mode, count, startDate: now, timeZone });
      const slots = get24hTimelineSlots(expr, mode, now, timeZone);
      return { ok: true as const, parsed, description, runs, slots, error: '' };
    } catch (e) {
      return { ok: false as const, error: (e as Error).message };
    }
  }, [expr, mode, count, timeZone]);

  const fieldLabels =
    mode === '5'
      ? ['分 (0-59)', '时 (0-23)', '日 (1-31)', '月 (1-12)', '周 (0-6)']
      : ['秒 (0-59)', '分 (0-59)', '时 (0-23)', '日 (1-31/L/W)', '月 (1-12)', '周 (0-6/?/L/#)'];

  const tokens = expr.trim().split(/\s+/);
  const maxSlotCount = analysis.ok ? Math.max(1, ...analysis.slots.map((s) => s.count)) : 1;

  return (
    <div className="stack">
      <div className="card stack">
        <div className="row-between">
          <div className="row">
            <Clock size={16} color="var(--seal-red)" />
            <strong>Cron 表达式推演与时区模拟</strong>
          </div>
          <div className="seg-tabs">
            <button
              className={`seg-tab ${mode === '5' ? 'active' : ''}`}
              onClick={() => {
                setMode('5');
                if (tokens.length === 6) setExpr(tokens.slice(1).join(' '));
              }}
            >
              5 位（Linux / K8s）
            </button>
            <button
              className={`seg-tab ${mode === '6' ? 'active' : ''}`}
              onClick={() => {
                setMode('6');
                if (tokens.length === 5) setExpr(`0 ${expr.trim()}`);
              }}
            >
              6 位（Spring / Quartz）
            </button>
          </div>
        </div>

        <div className="row" style={{ gap: 10 }}>
          <input
            className="input mono"
            style={{
              flex: 1,
              fontSize: 18,
              fontWeight: 700,
              padding: '10px 14px',
              letterSpacing: '0.06em',
            }}
            value={expr}
            onChange={(e) => setExpr(e.target.value)}
            placeholder={mode === '5' ? '*/5 * * * *' : '0 0 9 * * ?'}
          />
          <select
            className="select"
            style={{ width: 230 }}
            value={timeZone}
            onChange={(e) => setTimeZone(e.target.value)}
          >
            {CRON_TIMEZONES.map((tz) => (
              <option key={tz.value} value={tz.value}>
                {tz.label}
              </option>
            ))}
          </select>
          <select
            className="select"
            style={{ width: 120 }}
            value={count}
            onChange={(e) => setCount(Number(e.target.value))}
          >
            {[5, 10, 20, 30].map((n) => (
              <option key={n} value={n}>
                未来 {n} 次
              </option>
            ))}
          </select>
          <button
            className="btn"
            onClick={async () => {
              await navigator.clipboard.writeText(expr.trim());
              notify('已复制 Cron 表达式', 'success');
            }}
          >
            <Copy size={14} />
            复制
          </button>
        </div>

        {/* Field alignment guide */}
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: `repeat(${fieldLabels.length}, minmax(0, 1fr))`,
            gap: 8,
          }}
        >
          {fieldLabels.map((label, idx) => (
            <div
              key={label}
              style={{
                background: 'var(--bg-subtle)',
                border: '1px solid var(--border)',
                borderRadius: 8,
                padding: '7px 8px',
                textAlign: 'center',
              }}
            >
              <div
                className="mono"
                style={{ fontWeight: 700, fontSize: 15, color: 'var(--seal-red)' }}
              >
                {tokens[idx] ?? '—'}
              </div>
              <div style={{ fontSize: 11, color: 'var(--ink-muted)', marginTop: 2 }}>{label}</div>
            </div>
          ))}
        </div>

        {/* Semantic summary */}
        {analysis.ok ? (
          <div
            style={{
              background: 'var(--safe-green-soft)',
              border: '1px solid var(--safe-green-border)',
              borderRadius: 10,
              padding: '11px 14px',
              display: 'flex',
              alignItems: 'center',
              gap: 8,
              color: 'var(--safe-green)',
              fontWeight: 600,
            }}
          >
            <Sparkles size={16} />
            <span>{analysis.description}</span>
          </div>
        ) : (
          <div
            style={{
              background: 'var(--seal-red-soft)',
              border: '1px solid var(--seal-red-border)',
              borderRadius: 10,
              padding: '11px 14px',
              color: 'var(--seal-red)',
              fontWeight: 600,
            }}
          >
            表达式错误：{analysis.error}
          </div>
        )}

        {/* Presets */}
        <div className="row" style={{ gap: 6 }}>
          <span style={{ fontSize: 12, color: 'var(--ink-muted)' }}>常用模板：</span>
          {CRON_PRESETS.map((p) => (
            <button
              key={p.label}
              className="preset-chip"
              onClick={() => {
                setMode(p.mode);
                setExpr(p.expr);
              }}
            >
              {p.label} · <span className="mono">{p.tag}</span>
            </button>
          ))}
        </div>
      </div>

      {analysis.ok && (
        <div className="studio-grid-even">
          {/* 24h timeline */}
          <div className="card stack">
            <div className="card-title">
              <span>未来 24 小时触发分布</span>
              <span className="badge badge-neutral">
                共 {analysis.slots.reduce((s, x) => s + x.count, 0)} 次
              </span>
            </div>
            <div className="timeline-bars">
              {analysis.slots.map((slot) => {
                const heightPct =
                  slot.count > 0 ? Math.max(14, (slot.count / maxSlotCount) * 100) : 4;
                return (
                  <div
                    className="timeline-col"
                    key={slot.index}
                    title={`${slot.label} 触发 ${slot.count} 次${slot.samples.length ? '\n示例: ' + slot.samples.join(', ') : ''}`}
                  >
                    <div
                      className={`timeline-bar ${slot.count > 0 ? 'active' : ''}`}
                      style={{ height: `${heightPct}%` }}
                    />
                    <span className="timeline-label">{String(slot.index).padStart(2, '0')}</span>
                  </div>
                );
              })}
            </div>
            <div className="hint-box">
              支持特殊语法：<code>*</code> 任意、<code>,</code> 列表、<code>-</code> 范围、
              <code>/</code> 步进，6 位模式还支持 Quartz <code>?</code>、<code>L</code>（月末）、
              <code>L-N</code>、<code>LW</code>（月末工作日）、<code>nW</code>（最近工作日）、
              <code>d#n</code>（第 n 个星期 d）。
            </div>
          </div>

          {/* Upcoming runs table */}
          <div className="card stack">
            <div className="card-title">
              <span>未来 {count} 次触发时间表</span>
              <span className="badge badge-neutral">{timeZone}</span>
            </div>
            <div className="data-table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>#</th>
                    <th>执行时间</th>
                    <th>星期</th>
                    <th>倒计时</th>
                  </tr>
                </thead>
                <tbody>
                  {analysis.runs.map((r, i) => (
                    <tr key={r.iso}>
                      <td className="mono" style={{ color: 'var(--ink-muted)' }}>
                        {i + 1}
                      </td>
                      <td className="mono" style={{ fontWeight: 600 }}>
                        {r.localText}
                      </td>
                      <td>{r.weekdayZh}</td>
                      <td style={{ color: 'var(--ink-secondary)' }}>{r.relativeText}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
