import { useMemo, useState } from 'react';
import { Copy, Download, FileSpreadsheet, Sparkles } from 'lucide-react';
import { DropZone } from './DropZone';
import { downloadBlob, downloadBytes } from '../utils/cryptoEngine';
import {
  SAMPLE_DATASET,
  collectColumns,
  exportToCsv,
  exportToXlsx,
  flattenObject,
  generateSql,
  generateTypeScriptInterface,
  parseDelimitedText,
  parseSqlInserts,
  parseWorkbook,
  unflattenObject,
  type DataRow,
  type SqlDialect,
} from '../utils/dataConverter';

interface DataConverterProps {
  notify: (msg: string, tone?: 'info' | 'success' | 'error') => void;
}

type InputKind = 'json' | 'sql' | 'csv';
type OutputKind = 'sql' | 'json' | 'ts' | 'table';

export function DataConverter({ notify }: DataConverterProps) {
  const [inputKind, setInputKind] = useState<InputKind>('json');
  const [outputKind, setOutputKind] = useState<OutputKind>('sql');
  const [rawText, setRawText] = useState<string>(() => JSON.stringify(SAMPLE_DATASET, null, 2));
  const [rows, setRows] = useState<DataRow[]>(SAMPLE_DATASET);
  const [parseError, setParseError] = useState<string>('');

  // Multi-sheet workbook state
  const [sheetNames, setSheetNames] = useState<string[]>([]);
  const [sheets, setSheets] = useState<Record<string, DataRow[]>>({});
  const [activeSheet, setActiveSheet] = useState<string>('');

  // SQL options
  const [tableName, setTableName] = useState('contracts');
  const [dialect, setDialect] = useState<SqlDialect>('postgresql');
  const [includeCreate, setIncludeCreate] = useState(true);
  const [batchSize, setBatchSize] = useState(50);
  const [ignoreConflict, setIgnoreConflict] = useState(true);
  const [unflattenJson, setUnflattenJson] = useState(false);

  const parseInput = (text: string, kind: InputKind) => {
    setRawText(text);
    setParseError('');
    if (!text.trim()) {
      setRows([]);
      return;
    }
    try {
      if (kind === 'json') {
        const parsed = JSON.parse(text);
        const list = Array.isArray(parsed) ? parsed : [parsed];
        setRows(list.map((x) => (x && typeof x === 'object' ? (x as DataRow) : { value: x })));
      } else if (kind === 'sql') {
        const res = parseSqlInserts(text);
        if (res.rows.length === 0) {
          throw new Error('未识别到 INSERT INTO ... VALUES (...) 语句');
        }
        setTableName(res.tableName);
        setRows(res.rows);
      } else {
        setRows(parseDelimitedText(text));
      }
    } catch (e) {
      setParseError((e as Error).message);
    }
  };

  const handleFileUpload = async (file: File) => {
    const lower = file.name.toLowerCase();
    try {
      if (lower.endsWith('.xlsx') || lower.endsWith('.xls')) {
        const buf = await file.arrayBuffer();
        const wb = parseWorkbook(buf);
        const first = wb.sheetNames[0];
        setSheetNames(wb.sheetNames);
        setSheets(wb.sheets);
        setActiveSheet(first);
        setRows(wb.sheets[first] ?? []);
        setInputKind('json');
        setRawText(JSON.stringify(wb.sheets[first] ?? [], null, 2));
        setParseError('');
        notify(`已解析 Excel 工作簿（${wb.sheetNames.length} 个工作表）`, 'success');
      } else if (lower.endsWith('.csv') || lower.endsWith('.tsv')) {
        const text = await file.text();
        setInputKind('csv');
        parseInput(text, 'csv');
        notify(`已导入 ${file.name}`, 'success');
      } else if (lower.endsWith('.sql')) {
        const text = await file.text();
        setInputKind('sql');
        parseInput(text, 'sql');
        notify(`已导入 SQL 文件 ${file.name}`, 'success');
      } else {
        const text = await file.text();
        setInputKind('json');
        parseInput(text, 'json');
        notify(`已导入 JSON 文件 ${file.name}`, 'success');
      }
    } catch (e) {
      notify(`文件解析失败：${(e as Error).message}`, 'error');
    }
  };

  const outputText = useMemo(() => {
    if (rows.length === 0) return '';
    if (outputKind === 'sql') {
      return generateSql(rows, {
        tableName,
        dialect,
        includeCreateTable: includeCreate,
        batchSize,
        conflictMode: ignoreConflict ? 'ignore' : 'none',
      });
    }
    if (outputKind === 'json') {
      const processed = unflattenJson ? rows.map((r) => unflattenObject(flattenObject(r))) : rows;
      return JSON.stringify(processed, null, 2);
    }
    if (outputKind === 'ts') {
      const ifaceName =
        tableName
          .split(/[_\-\s]+/)
          .filter(Boolean)
          .map((w) => w[0].toUpperCase() + w.slice(1))
          .join('') || 'RecordItem';
      return generateTypeScriptInterface(rows, ifaceName);
    }
    return '';
  }, [
    rows,
    outputKind,
    tableName,
    dialect,
    includeCreate,
    batchSize,
    ignoreConflict,
    unflattenJson,
  ]);

  const columns = useMemo(() => collectColumns(rows.map((r) => flattenObject(r))), [rows]);

  const copyText = async (txt: string, label: string) => {
    await navigator.clipboard.writeText(txt);
    notify(`已复制 ${label} 到剪贴板`, 'success');
  };

  return (
    <div className="stack">
      <div className="card">
        <div className="row-between" style={{ gap: 12 }}>
          <div className="row">
            <FileSpreadsheet size={16} color="var(--seal-red)" />
            <strong>双向数据转换引擎</strong>
            <span className="badge badge-neutral">
              当前 {rows.length} 行 · {columns.length} 列
            </span>
          </div>
          <div className="row">
            <button
              className="btn btn-sm btn-soft"
              onClick={() => {
                setSheetNames([]);
                setSheets({});
                setInputKind('json');
                setTableName('contracts');
                setRows(SAMPLE_DATASET);
                setRawText(JSON.stringify(SAMPLE_DATASET, null, 2));
                setParseError('');
                notify('已重置为示例合同台账数据', 'info');
              }}
            >
              <Sparkles size={13} />
              载入示例数据
            </button>
            <button
              className="btn btn-sm"
              disabled={rows.length === 0}
              onClick={() => {
                const bytes = exportToXlsx(rows, tableName || 'Sheet1');
                downloadBytes(
                  bytes,
                  `${tableName || 'data'}.xlsx`,
                  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
                );
                notify('已导出 Excel (.xlsx)', 'success');
              }}
            >
              <Download size={13} />
              导出 XLSX
            </button>
            <button
              className="btn btn-sm"
              disabled={rows.length === 0}
              onClick={() => {
                const csv = exportToCsv(rows, true);
                downloadBlob(
                  new Blob([csv], { type: 'text/csv;charset=utf-8' }),
                  `${tableName || 'data'}.csv`,
                );
                notify('已导出带 UTF-8 BOM 的 CSV（Excel 打开不乱码）', 'success');
              }}
            >
              <Download size={13} />
              导出 CSV
            </button>
          </div>
        </div>
      </div>

      <div className="studio-grid-even">
        {/* Left Input Panel */}
        <div className="card stack">
          <div className="row-between">
            <div className="seg-tabs">
              {(['json', 'sql', 'csv'] as InputKind[]).map((k) => (
                <button
                  key={k}
                  className={`seg-tab ${inputKind === k ? 'active' : ''}`}
                  onClick={() => {
                    setInputKind(k);
                    if (k === 'json') parseInput(JSON.stringify(rows, null, 2), 'json');
                    else if (k === 'sql')
                      parseInput(
                        generateSql(rows, {
                          tableName,
                          dialect,
                          includeCreateTable: false,
                          batchSize: 50,
                          conflictMode: 'none',
                        }),
                        'sql',
                      );
                    else parseInput(exportToCsv(rows, false), 'csv');
                  }}
                >
                  输入 {k.toUpperCase()}
                </button>
              ))}
            </div>
          </div>

          <DropZone
            compact
            accept=".xlsx,.xls,.csv,.tsv,.json,.sql"
            title="拖入 Excel / CSV / JSON / SQL 文件"
            hint="支持多工作表 .xlsx，解析全程不联网"
            onFiles={(files) => files[0] && handleFileUpload(files[0])}
          />

          {sheetNames.length > 1 && (
            <div className="row">
              <span style={{ fontSize: 12, color: 'var(--ink-muted)' }}>切换工作表：</span>
              <select
                className="select"
                style={{ width: 'auto' }}
                value={activeSheet}
                onChange={(e) => {
                  const s = e.target.value;
                  setActiveSheet(s);
                  const sheetRows = sheets[s] ?? [];
                  setRows(sheetRows);
                  setRawText(JSON.stringify(sheetRows, null, 2));
                }}
              >
                {sheetNames.map((n) => (
                  <option key={n} value={n}>
                    {n} ({sheets[n]?.length ?? 0} 行)
                  </option>
                ))}
              </select>
            </div>
          )}

          <textarea
            className="textarea mono"
            style={{ minHeight: 330 }}
            value={rawText}
            onChange={(e) => parseInput(e.target.value, inputKind)}
            placeholder="在此粘贴 JSON 数组、SQL INSERT 语句或 CSV 文本…"
          />

          {parseError && (
            <div
              className="badge badge-red"
              style={{ whiteSpace: 'normal', borderRadius: 8, padding: '6px 10px' }}
            >
              解析错误：{parseError}
            </div>
          )}
        </div>

        {/* Right Output Panel */}
        <div className="card stack">
          <div className="row-between">
            <div className="seg-tabs">
              {(
                [
                  ['sql', 'SQL'],
                  ['json', 'JSON'],
                  ['ts', 'TS 类型'],
                  ['table', '表格预览'],
                ] as Array<[OutputKind, string]>
              ).map(([k, label]) => (
                <button
                  key={k}
                  className={`seg-tab ${outputKind === k ? 'active' : ''}`}
                  onClick={() => setOutputKind(k)}
                >
                  {label}
                </button>
              ))}
            </div>

            {outputKind !== 'table' && outputText && (
              <div className="row" style={{ gap: 6 }}>
                <button
                  className="btn btn-sm"
                  onClick={() => copyText(outputText, outputKind.toUpperCase())}
                >
                  <Copy size={13} />
                  复制
                </button>
                <button
                  className="btn btn-sm btn-primary"
                  onClick={() => {
                    const ext = outputKind === 'ts' ? 'd.ts' : outputKind;
                    downloadBlob(
                      new Blob([outputText], { type: 'text/plain;charset=utf-8' }),
                      `${tableName || 'output'}.${ext}`,
                    );
                  }}
                >
                  <Download size={13} />
                  下载
                </button>
              </div>
            )}
          </div>

          {outputKind === 'sql' && (
            <div className="row" style={{ gap: 10 }}>
              <input
                className="input mono"
                style={{ width: 150 }}
                value={tableName}
                onChange={(e) => setTableName(e.target.value)}
                placeholder="表名"
              />
              <select
                className="select"
                style={{ width: 140 }}
                value={dialect}
                onChange={(e) => setDialect(e.target.value as SqlDialect)}
              >
                <option value="postgresql">PostgreSQL</option>
                <option value="mysql">MySQL</option>
                <option value="sqlite">SQLite</option>
              </select>
              <input
                className="input mono"
                style={{ width: 90 }}
                type="number"
                min={1}
                max={1000}
                value={batchSize}
                onChange={(e) => setBatchSize(Math.max(1, Number(e.target.value) || 50))}
                title="每条 INSERT 批量行数"
              />
              <label className="checkbox-row">
                <input
                  type="checkbox"
                  checked={includeCreate}
                  onChange={(e) => setIncludeCreate(e.target.checked)}
                />
                含建表 DDL
              </label>
              <label className="checkbox-row">
                <input
                  type="checkbox"
                  checked={ignoreConflict}
                  onChange={(e) => setIgnoreConflict(e.target.checked)}
                />
                幂等忽略冲突
              </label>
            </div>
          )}

          {outputKind === 'json' && (
            <label className="checkbox-row">
              <input
                type="checkbox"
                checked={unflattenJson}
                onChange={(e) => setUnflattenJson(e.target.checked)}
              />
              将点号列名（如 user.name）自动还原为嵌套 JSON 对象
            </label>
          )}

          {outputKind === 'table' ? (
            <div className="data-table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>#</th>
                    {columns.map((c) => (
                      <th key={c}>{c}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {rows.slice(0, 120).map((r, idx) => {
                    const flat = flattenObject(r);
                    return (
                      <tr key={idx}>
                        <td className="mono" style={{ color: 'var(--ink-muted)' }}>
                          {idx + 1}
                        </td>
                        {columns.map((c) => (
                          <td key={c} className="mono">
                            {flat[c] === null || flat[c] === undefined ? (
                              <span style={{ color: 'var(--ink-muted)' }}>NULL</span>
                            ) : (
                              String(flat[c])
                            )}
                          </td>
                        ))}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          ) : (
            <textarea
              className="textarea mono"
              style={{ minHeight: 376 }}
              readOnly
              value={outputText}
            />
          )}
        </div>
      </div>
    </div>
  );
}
