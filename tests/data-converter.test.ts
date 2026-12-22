import { describe, expect, test } from 'bun:test';
import {
  SAMPLE_DATASET,
  exportToCsv,
  exportToXlsx,
  flattenObject,
  generateSql,
  generateTypeScriptInterface,
  parseSqlInserts,
  parseWorkbook,
  unflattenObject,
} from '../src/utils/dataConverter';

describe('dataConverter', () => {
  test('flatten & unflatten nested JSON objects', () => {
    const nested = { id: 1, company: { name: '星辰', city: '北京' }, tags: ['a', 'b'] };
    const flat = flattenObject(nested);
    expect(flat['company.name']).toBe('星辰');
    expect(flat.tags).toBe('["a","b"]');
    const restored = unflattenObject(flat);
    expect(restored).toEqual(nested);
  });

  test('SQL DDL + INSERT generation and round-trip parsing', () => {
    const sql = generateSql(SAMPLE_DATASET, {
      tableName: 'contracts',
      dialect: 'postgresql',
      includeCreateTable: true,
      batchSize: 2,
      conflictMode: 'ignore',
    });
    expect(sql).toContain('CREATE TABLE IF NOT EXISTS "contracts"');
    expect(sql).toContain('ON CONFLICT DO NOTHING;');

    const parsed = parseSqlInserts(sql);
    expect(parsed.tableName).toBe('contracts');
    expect(parsed.rows.length).toBe(SAMPLE_DATASET.length);
    expect(parsed.rows[0].contract_no).toBe('HT-2026-001');
    expect(parsed.rows[0].amount_yuan).toBe(12800.5);
    expect(parsed.rows[2].signed).toBe(false);
    expect(parsed.rows[2].sign_date).toBeNull();
  });

  test('SQL parser handles escaped quotes and MySQL dialect', () => {
    const rows = [{ id: 1, note: 'O\'Brien\'s contract, "draft"' }];
    const sql = generateSql(rows, {
      tableName: 'notes',
      dialect: 'mysql',
      includeCreateTable: false,
      batchSize: 10,
      conflictMode: 'ignore',
    });
    expect(sql).toContain('INSERT IGNORE INTO `notes`');
    const parsed = parseSqlInserts(sql);
    expect(parsed.rows[0].note).toBe('O\'Brien\'s contract, "draft"');
  });

  test('XLSX export and parseWorkbook round-trip cleanly', () => {
    const xlsxBytes = exportToXlsx(SAMPLE_DATASET, '合同台账');
    expect(xlsxBytes.byteLength).toBeGreaterThan(1000);
    const wb = parseWorkbook(xlsxBytes.buffer as ArrayBuffer);
    expect(wb.sheetNames).toEqual(['合同台账']);
    expect(wb.sheets['合同台账'].length).toBe(SAMPLE_DATASET.length);
    expect(wb.sheets['合同台账'][1].partner_name).toBe('青藤数据服务有限公司');
  });

  test('CSV BOM export and TypeScript interface inference', () => {
    const csv = exportToCsv(SAMPLE_DATASET, true);
    expect(csv.startsWith('\uFEFF')).toBe(true);
    expect(csv).toContain('HT-2026-001');

    const ts = generateTypeScriptInterface(SAMPLE_DATASET, 'ContractRow');
    expect(ts).toContain('export interface ContractRow');
    expect(ts).toContain('amount_yuan: number;');
    expect(ts).toContain('sign_date: string | null;');
  });
});
