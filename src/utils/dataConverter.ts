import * as XLSX from 'xlsx';

export type DataRow = Record<string, unknown>;
export type SqlDialect = 'postgresql' | 'mysql' | 'sqlite';

export interface ParsedWorkbook {
  sheetNames: string[];
  sheets: Record<string, DataRow[]>;
}

export interface SqlExportOptions {
  tableName: string;
  dialect: SqlDialect;
  includeCreateTable: boolean;
  batchSize: number;
  conflictMode: 'none' | 'ignore';
}

export interface ColumnSchema {
  name: string;
  sqlType: string;
  tsType: string;
  nullable: boolean;
}

export function parseWorkbook(buffer: ArrayBuffer): ParsedWorkbook {
  const wb = XLSX.read(buffer, { type: 'array', cellDates: true });
  const sheets: Record<string, DataRow[]> = {};
  for (const name of wb.SheetNames) {
    const ws = wb.Sheets[name];
    const rows = XLSX.utils.sheet_to_json<DataRow>(ws, { defval: null });
    sheets[name] = rows.map((row) => normalizeRowValues(row));
  }
  return { sheetNames: wb.SheetNames, sheets };
}

function normalizeRowValues(row: DataRow): DataRow {
  const out: DataRow = {};
  for (const [k, v] of Object.entries(row)) {
    if (v instanceof Date) {
      out[k] = v.toISOString();
    } else {
      out[k] = v;
    }
  }
  return out;
}

export function parseDelimitedText(text: string): DataRow[] {
  const wb = XLSX.read(text, { type: 'string' });
  const first = wb.SheetNames[0];
  if (!first) return [];
  return XLSX.utils.sheet_to_json<DataRow>(wb.Sheets[first], { defval: null });
}

export function flattenObject(obj: unknown, prefix = ''): DataRow {
  const result: DataRow = {};
  if (obj === null || typeof obj !== 'object' || Array.isArray(obj)) {
    if (prefix) result[prefix] = obj as unknown;
    return result;
  }
  for (const [key, val] of Object.entries(obj as Record<string, unknown>)) {
    const fullKey = prefix ? `${prefix}.${key}` : key;
    if (val !== null && typeof val === 'object' && !Array.isArray(val) && !(val instanceof Date)) {
      Object.assign(result, flattenObject(val, fullKey));
    } else if (Array.isArray(val)) {
      result[fullKey] = JSON.stringify(val);
    } else {
      result[fullKey] = val;
    }
  }
  return result;
}

export function unflattenObject(flat: DataRow): DataRow {
  const result: Record<string, unknown> = {};
  for (const [key, rawVal] of Object.entries(flat)) {
    const parts = key.split('.');
    let cursor: Record<string, unknown> = result;
    for (let i = 0; i < parts.length - 1; i++) {
      const p = parts[i];
      if (!cursor[p] || typeof cursor[p] !== 'object' || Array.isArray(cursor[p])) {
        cursor[p] = {};
      }
      cursor = cursor[p] as Record<string, unknown>;
    }
    let val: unknown = rawVal;
    if (typeof rawVal === 'string' && rawVal.startsWith('[') && rawVal.endsWith(']')) {
      try {
        val = JSON.parse(rawVal);
      } catch {
        val = rawVal;
      }
    }
    cursor[parts[parts.length - 1]] = val;
  }
  return result;
}

export function collectColumns(rows: DataRow[]): string[] {
  const seen = new Set<string>();
  const cols: string[] = [];
  for (const row of rows) {
    for (const k of Object.keys(row)) {
      if (!seen.has(k)) {
        seen.add(k);
        cols.push(k);
      }
    }
  }
  return cols;
}

export function exportToXlsx(rows: DataRow[], sheetName = 'Sheet1'): Uint8Array {
  const flatRows = rows.map((r) => flattenObject(r));
  const ws = XLSX.utils.json_to_sheet(flatRows);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, sheetName.slice(0, 31) || 'Sheet1');
  const out = XLSX.write(wb, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer;
  return new Uint8Array(out);
}

export function exportToCsv(rows: DataRow[], withBom = true): string {
  const flatRows = rows.map((r) => flattenObject(r));
  const ws = XLSX.utils.json_to_sheet(flatRows);
  const csv = XLSX.utils.sheet_to_csv(ws);
  return withBom ? `\uFEFF${csv}` : csv;
}

function quoteIdent(name: string, dialect: SqlDialect): string {
  const cleaned = name.replace(/[`"]/g, '');
  if (dialect === 'mysql') return `\`${cleaned}\``;
  return `"${cleaned}"`;
}

function formatSqlValue(value: unknown, dialect: SqlDialect): string {
  if (value === null || value === undefined) return 'NULL';
  if (typeof value === 'boolean') {
    if (dialect === 'sqlite') return value ? '1' : '0';
    return value ? 'TRUE' : 'FALSE';
  }
  if (typeof value === 'number') {
    return Number.isFinite(value) ? String(value) : 'NULL';
  }
  const str = typeof value === 'object' ? JSON.stringify(value) : String(value);
  if (dialect === 'mysql') {
    return `'${str.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;
  }
  return `'${str.replace(/'/g, "''")}'`;
}

export function inferSqlSchema(rows: DataRow[], dialect: SqlDialect): ColumnSchema[] {
  const cols = collectColumns(rows);
  return cols.map((name) => {
    let hasNull = false;
    let hasBool = false;
    let hasInt = false;
    let hasFloat = false;
    let hasStr = false;
    let maxLen = 0;

    for (const row of rows) {
      const v = row[name];
      if (v === null || v === undefined || v === '') {
        hasNull = true;
        continue;
      }
      if (typeof v === 'boolean') {
        hasBool = true;
      } else if (typeof v === 'number' && Number.isFinite(v)) {
        if (Number.isInteger(v)) hasInt = true;
        else hasFloat = true;
      } else {
        hasStr = true;
        maxLen = Math.max(maxLen, String(v).length);
      }
    }

    let sqlType = 'TEXT';
    let tsType = 'string';

    if (!hasStr && !hasBool && (hasInt || hasFloat)) {
      if (hasFloat) {
        sqlType =
          dialect === 'postgresql' ? 'DOUBLE PRECISION' : dialect === 'mysql' ? 'DOUBLE' : 'REAL';
      } else {
        sqlType = dialect === 'postgresql' ? 'BIGINT' : dialect === 'mysql' ? 'BIGINT' : 'INTEGER';
      }
      tsType = 'number';
    } else if (!hasStr && !hasInt && !hasFloat && hasBool) {
      sqlType = dialect === 'sqlite' ? 'INTEGER' : 'BOOLEAN';
      tsType = 'boolean';
    } else {
      if (dialect === 'mysql') {
        sqlType =
          maxLen > 255
            ? 'TEXT'
            : `VARCHAR(${Math.max(64, Math.min(255, Math.ceil(maxLen * 1.5)))})`;
      } else {
        sqlType = 'TEXT';
      }
      tsType = 'string';
    }

    return {
      name,
      sqlType,
      tsType,
      nullable: hasNull || rows.length === 0,
    };
  });
}

export function generateSql(rows: DataRow[], options: SqlExportOptions): string {
  const flatRows = rows.map((r) => flattenObject(r));
  const table = quoteIdent(options.tableName.trim() || 'records', options.dialect);
  const schema = inferSqlSchema(flatRows, options.dialect);
  const cols = schema.map((c) => c.name);
  const lines: string[] = [];

  if (cols.length === 0) {
    return `-- 没有可导出的列数据\n`;
  }

  if (options.includeCreateTable) {
    lines.push(`-- 自动推断表结构 (${options.dialect.toUpperCase()})`);
    const colDefs = schema.map((c) => {
      const nullClause = c.nullable ? '' : ' NOT NULL';
      return `  ${quoteIdent(c.name, options.dialect)} ${c.sqlType}${nullClause}`;
    });
    lines.push(`CREATE TABLE IF NOT EXISTS ${table} (\n${colDefs.join(',\n')}\n);`);
    lines.push('');
  }

  const batchSize = Math.max(1, Math.min(options.batchSize || 100, 1000));
  const quotedCols = cols.map((c) => quoteIdent(c, options.dialect)).join(', ');
  const insertKeyword =
    options.conflictMode === 'ignore'
      ? options.dialect === 'mysql'
        ? 'INSERT IGNORE INTO'
        : options.dialect === 'sqlite'
          ? 'INSERT OR IGNORE INTO'
          : 'INSERT INTO'
      : 'INSERT INTO';

  for (let i = 0; i < flatRows.length; i += batchSize) {
    const batch = flatRows.slice(i, i + batchSize);
    const tuples = batch.map(
      (row) => `  (${cols.map((col) => formatSqlValue(row[col], options.dialect)).join(', ')})`,
    );
    const suffix =
      options.conflictMode === 'ignore' && options.dialect === 'postgresql'
        ? ' ON CONFLICT DO NOTHING;'
        : ';';
    lines.push(`${insertKeyword} ${table} (${quotedCols}) VALUES\n${tuples.join(',\n')}${suffix}`);
  }

  return lines.join('\n') + '\n';
}

export function generateTypeScriptInterface(rows: DataRow[], interfaceName = 'RecordItem'): string {
  const flatRows = rows.map((r) => flattenObject(r));
  const schema = inferSqlSchema(flatRows, 'postgresql');
  const safeName = interfaceName.replace(/[^A-Za-z0-9_]/g, '') || 'RecordItem';
  const body = schema.map((c) => {
    const validIdent = /^[A-Za-z_$][A-Za-z0-9_$]*$/.test(c.name);
    const prop = validIdent ? c.name : JSON.stringify(c.name);
    const typeUnion = c.nullable ? `${c.tsType} | null` : c.tsType;
    return `  ${prop}: ${typeUnion};`;
  });
  return `export interface ${safeName} {\n${body.join('\n')}\n}\n`;
}

// Parse SQL INSERT statements back into structured rows
function unquoteIdent(raw: string): string {
  const t = raw.trim();
  if ((t.startsWith('"') && t.endsWith('"')) || (t.startsWith('`') && t.endsWith('`'))) {
    return t.slice(1, -1);
  }
  return t;
}

function splitTopLevelCommas(input: string): string[] {
  const out: string[] = [];
  let start = 0;
  let inSingle = false;
  let inDouble = false;
  let depth = 0;

  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    if (ch === "'" && !inDouble) {
      if (inSingle && input[i + 1] === "'") {
        i++;
      } else if (inSingle && input[i - 1] === '\\') {
        // escaped quote inside mysql string
      } else {
        inSingle = !inSingle;
      }
    } else if (ch === '"' && !inSingle) {
      inDouble = !inDouble;
    } else if (!inSingle && !inDouble) {
      if (ch === '(') depth++;
      else if (ch === ')') depth = Math.max(0, depth - 1);
      else if (ch === ',' && depth === 0) {
        out.push(input.slice(start, i));
        start = i + 1;
      }
    }
  }
  out.push(input.slice(start));
  return out;
}

function parseSqlLiteral(token: string): unknown {
  const t = token.trim();
  if (!t || /^null$/i.test(t)) return null;
  if (/^true$/i.test(t)) return true;
  if (/^false$/i.test(t)) return false;
  if (t.startsWith("'") && t.endsWith("'") && t.length >= 2) {
    let inner = t.slice(1, -1);
    inner = inner.replace(/''/g, "'").replace(/\\'/g, "'").replace(/\\\\/g, '\\');
    return inner;
  }
  if (/^-?\d+(\.\d+)?([eE][+-]?\d+)?$/.test(t)) {
    return Number(t);
  }
  return t;
}

function extractValueTuples(valuesBody: string): string[] {
  const tuples: string[] = [];
  let i = 0;
  while (i < valuesBody.length) {
    if (valuesBody[i] === '(') {
      let depth = 1;
      let inSingle = false;
      let inDouble = false;
      const start = i + 1;
      i++;
      while (i < valuesBody.length && depth > 0) {
        const ch = valuesBody[i];
        if (ch === "'" && !inDouble) {
          if (inSingle && valuesBody[i + 1] === "'") {
            i++;
          } else if (inSingle && valuesBody[i - 1] === '\\') {
            // escaped
          } else {
            inSingle = !inSingle;
          }
        } else if (ch === '"' && !inSingle) {
          inDouble = !inDouble;
        } else if (!inSingle && !inDouble) {
          if (ch === '(') depth++;
          else if (ch === ')') depth--;
        }
        i++;
      }
      if (depth === 0) {
        tuples.push(valuesBody.slice(start, i - 1));
      }
    } else {
      i++;
    }
  }
  return tuples;
}

export function parseSqlInserts(sqlText: string): { tableName: string; rows: DataRow[] } {
  // Strip -- line comments outside quotes (simple pre-pass per line)
  const stripped = sqlText
    .split(/\r?\n/)
    .map((line) => (line.trimStart().startsWith('--') ? '' : line))
    .join('\n');

  const regex =
    /INSERT\s+(?:OR\s+IGNORE\s+|IGNORE\s+)?INTO\s+([`"]?[\w.\u4e00-\u9fa5-]+[`"]?)\s*(?:\(([^)]*)\))?\s*VALUES\s*([\s\S]*?)(?:\s+ON\s+CONFLICT[\s\S]*?)?(?:;|$)/gi;

  const rows: DataRow[] = [];
  let tableName = 'records';
  let match: RegExpExecArray | null;

  while ((match = regex.exec(stripped)) !== null) {
    tableName = unquoteIdent(match[1]);
    const colList = match[2] ? splitTopLevelCommas(match[2]).map((c) => unquoteIdent(c)) : null;
    const tuples = extractValueTuples(match[3]);

    for (const tuple of tuples) {
      const vals = splitTopLevelCommas(tuple).map(parseSqlLiteral);
      const row: DataRow = {};
      vals.forEach((v, idx) => {
        const key = colList?.[idx] ?? `col_${idx + 1}`;
        row[key] = v;
      });
      rows.push(row);
    }
  }

  return { tableName, rows };
}

export const SAMPLE_DATASET: DataRow[] = [
  {
    id: 1001,
    contract_no: 'HT-2026-001',
    partner_name: '星辰科技有限公司',
    category: '应用商店授权',
    amount_yuan: 12800.5,
    signed: true,
    sign_date: '2026-12-01',
    contact_email: 'legal@example-partner.cn',
  },
  {
    id: 1002,
    contract_no: 'HT-2026-002',
    partner_name: '青藤数据服务有限公司',
    category: '技术服务协议',
    amount_yuan: 45000,
    signed: true,
    sign_date: '2026-12-05',
    contact_email: 'finance@example-vendor.cn',
  },
  {
    id: 1003,
    contract_no: 'HT-2026-003',
    partner_name: '云杉创意工作室',
    category: '版权授权声明',
    amount_yuan: 8600,
    signed: false,
    sign_date: null,
    contact_email: 'hi@example-studio.cn',
  },
  {
    id: 1004,
    contract_no: 'HT-2026-004',
    partner_name: '远帆数字传媒',
    category: '广告合作框架',
    amount_yuan: 23450.75,
    signed: true,
    sign_date: '2026-12-12',
    contact_email: 'bd@example-media.cn',
  },
];
