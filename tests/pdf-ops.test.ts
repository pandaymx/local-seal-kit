import { describe, expect, test } from 'bun:test';
import { PDFDocument } from 'pdf-lib';
import {
  mergePdfs,
  normalizedBoxToPdfRect,
  parsePageRanges,
  rotatedRectOrigin,
  splitPdf,
} from '../src/utils/pdfOps';

async function makeDummyPdf(pageCount: number): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  for (let i = 0; i < pageCount; i++) {
    const page = doc.addPage([400, 600]);
    page.drawText(`Page ${i + 1}`, { x: 40, y: 500, size: 18 });
  }
  return await doc.save();
}

describe('pdfOps', () => {
  test('parsePageRanges parses lists, ranges, reversed ranges, and validates bounds', () => {
    expect(parsePageRanges('1-3, 5', 8)).toEqual([1, 2, 3, 5]);
    expect(parsePageRanges('4-2, 2', 5)).toEqual([2, 3, 4]);
    expect(() => parsePageRanges('1-10', 5)).toThrow();
    expect(() => parsePageRanges('0, 2', 5)).toThrow();
  });

  test('normalizedBoxToPdfRect flips Y axis accurately for pdf-lib', () => {
    const rect = normalizedBoxToPdfRect({ x: 0.1, y: 0.2, width: 0.3, height: 0.25 }, 500, 800);
    expect(rect.x).toBeCloseTo(50);
    expect(rect.width).toBeCloseTo(150);
    expect(rect.height).toBeCloseTo(200);
    // bottom = 800 - (0.2 + 0.25) * 800 = 800 - 360 = 440
    expect(rect.y).toBeCloseTo(440);
  });

  test('rotatedRectOrigin preserves center point for 0deg and 90deg', () => {
    const rect = { x: 100, y: 200, width: 80, height: 80 };
    const r0 = rotatedRectOrigin(rect, 0);
    expect(r0.x).toBeCloseTo(100);
    expect(r0.y).toBeCloseTo(200);
    expect(r0.pdfAngle).toBeCloseTo(0);

    const r90 = rotatedRectOrigin(rect, 90);
    // Rotating clockwise 90 deg around center (140, 240): bottom-left (-40,-40) -> (-40, 40)
    expect(r90.x).toBeCloseTo(100);
    expect(r90.y).toBeCloseTo(280);
    expect(r90.pdfAngle).toBeCloseTo(-90);
  });

  test('mergePdfs combines PDFs with page selections and rotation', async () => {
    const a = await makeDummyPdf(3);
    const b = await makeDummyPdf(2);
    const merged = await mergePdfs(
      [
        { id: '1', name: 'a.pdf', kind: 'pdf', bytes: a, pageSelection: '1,3' },
        { id: '2', name: 'b.pdf', kind: 'pdf', bytes: b, rotation: 90 },
      ],
      { stripMetadata: true },
    );
    const doc = await PDFDocument.load(merged);
    expect(doc.getPageCount()).toBe(4);
    expect(doc.getPage(2).getRotation().angle).toBe(90);
  });

  test('splitPdf supports extract, everyN zip, and single-page zip', async () => {
    const pdf = await makeDummyPdf(5);

    const extracted = await splitPdf(pdf, 'extract', { rangeInput: '2-4', baseName: 'demo' });
    expect(extracted.isZip).toBe(false);
    const exDoc = await PDFDocument.load(extracted.bytes);
    expect(exDoc.getPageCount()).toBe(3);

    const chunked = await splitPdf(pdf, 'everyN', { everyN: 2, baseName: 'demo' });
    expect(chunked.isZip).toBe(true);
    expect(chunked.fileCount).toBe(3);

    const singles = await splitPdf(pdf, 'single', { baseName: 'demo' });
    expect(singles.isZip).toBe(true);
    expect(singles.fileCount).toBe(5);
  });
});
