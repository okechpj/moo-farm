import { inflateRawSync } from 'zlib';
import { describe, expect, it } from 'vitest';
import {
  ExportDocumentSpec,
  generateExcelBuffer,
  generatePdfBuffer,
} from '../src/modules/reports/exporters';

const SAMPLE_SPEC: ExportDocumentSpec = {
  title: 'Milk Production Report',
  subtitle: 'Herd output',
  farmName: 'Kiambu Green Dairy',
  periodLabel: '2026-12-01 to 2026-12-17',
  generatedAtLabel: 'Dec 17, 2026, 23:00',
  summaryItems: [
    { label: 'Total Milk Produced', value: '320 L' },
    { label: 'Available for Sale', value: '295 L' },
  ],
  sheets: [
    {
      name: 'By Cow',
      title: 'Milk Production by Cow',
      columns: [
        { header: 'Cow Name', width: 20 },
        { header: 'Tag', width: 14 },
        { header: 'Total (L)', width: 14 },
      ],
      rows: [
        ['Daisy', 'KE-001', 180],
        ['Bella', 'KE-002', 140],
      ],
    },
    {
      name: 'Daily Totals',
      title: 'Daily Milk Totals',
      columns: [
        { header: 'Date', width: 14 },
        { header: 'Total (L)', width: 14 },
      ],
      rows: Array.from({ length: 60 }, (_, idx) => [`2026-11-${String((idx % 28) + 1).padStart(2, '0')}`, 18.5]),
    },
  ],
};

function readZipEntries(zipBuf: Buffer): Record<string, string> {
  const entries: Record<string, string> = {};
  let offset = 0;
  while (offset + 30 <= zipBuf.length) {
    const sig = zipBuf.readUInt32LE(offset);
    if (sig !== 0x04034b50) break;
    const compSize = zipBuf.readUInt32LE(offset + 18);
    const nameLen = zipBuf.readUInt16LE(offset + 26);
    const extraLen = zipBuf.readUInt16LE(offset + 28);
    const name = zipBuf.subarray(offset + 30, offset + 30 + nameLen).toString('utf8');
    const dataStart = offset + 30 + nameLen + extraLen;
    const compData = zipBuf.subarray(dataStart, dataStart + compSize);
    entries[name] = inflateRawSync(compData).toString('utf8');
    offset = dataStart + compSize;
  }
  return entries;
}

describe('Report PDF & Excel (.xlsx) Exporters', () => {
  it('generates a valid multi-page PDF 1.4 buffer with xref table and report content', () => {
    const pdfBuf = generatePdfBuffer(SAMPLE_SPEC);
    const pdfStr = pdfBuf.toString('latin1');

    expect(pdfStr.startsWith('%PDF-1.4\n')).toBe(true);
    expect(pdfStr.trimEnd().endsWith('%%EOF')).toBe(true);
    expect(pdfStr).toContain('xref\n');
    expect(pdfStr).toContain('MOO FARM - Milk Production Report');
    expect(pdfStr).toContain('Kiambu Green Dairy');
    expect(pdfStr).toContain('Daisy');
    // 60 daily rows should automatically paginate across >= 2 pages
    expect(pdfStr).toContain('Page 2 of');
  });

  it('generates a valid multi-sheet OOXML .xlsx ZIP archive with workbook, styles, and worksheets', () => {
    const xlsxBuf = generateExcelBuffer(SAMPLE_SPEC);

    // ZIP local file header magic bytes PK\x03\x04
    expect(xlsxBuf.readUInt32LE(0)).toBe(0x04034b50);

    const files = readZipEntries(xlsxBuf);
    expect(files['[Content_Types].xml']).toContain('sheet1.xml');
    expect(files['[Content_Types].xml']).toContain('sheet2.xml');
    expect(files['[Content_Types].xml']).toContain('sheet3.xml');
    expect(files['xl/workbook.xml']).toContain('Summary');
    expect(files['xl/workbook.xml']).toContain('By Cow');
    expect(files['xl/workbook.xml']).toContain('Daily Totals');
    expect(files['xl/styles.xml']).toContain('FF1B6B3A');
    expect(files['xl/worksheets/sheet1.xml']).toContain('Kiambu Green Dairy');
    expect(files['xl/worksheets/sheet2.xml']).toContain('Daisy');
    expect(files['xl/worksheets/sheet2.xml']).toContain('<v>180</v>');
  });
});
