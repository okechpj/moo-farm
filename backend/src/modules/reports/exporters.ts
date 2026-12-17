import { deflateRawSync } from 'zlib';

export interface ReportSheetColumn {
  header: string;
  align?: 'left' | 'right';
  width?: number;
}

export interface ReportSheet {
  name: string;
  title?: string;
  columns: ReportSheetColumn[];
  rows: (string | number | null | undefined)[][];
}

export interface ExportDocumentSpec {
  title: string;
  subtitle: string;
  farmName: string;
  periodLabel: string;
  generatedAtLabel: string;
  summaryItems: { label: string; value: string }[];
  sheets: ReportSheet[];
}

/* ============================================================================
 * 1. Standards-Compliant Multi-Sheet Excel (.xlsx / OOXML) Generator
 * ========================================================================== */

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function createZipBuffer(files: { name: string; content: Buffer }[]): Buffer {
  const localParts: Buffer[] = [];
  const centralParts: Buffer[] = [];
  let offset = 0;

  for (const file of files) {
    const nameBuf = Buffer.from(file.name, 'utf8');
    const uncompressed = file.content;
    const compressed = deflateRawSync(uncompressed);
    const crc = crc32(uncompressed);

    // Local file header (30 bytes + filename)
    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0);
    localHeader.writeUInt16LE(20, 4); // version needed
    localHeader.writeUInt16LE(0, 6); // flags
    localHeader.writeUInt16LE(8, 8); // deflate
    localHeader.writeUInt16LE(0, 10); // mod time
    localHeader.writeUInt16LE(0, 12); // mod date
    localHeader.writeUInt32LE(crc, 14);
    localHeader.writeUInt32LE(compressed.length, 18);
    localHeader.writeUInt32LE(uncompressed.length, 22);
    localHeader.writeUInt16LE(nameBuf.length, 26);
    localHeader.writeUInt16LE(0, 28); // extra length

    localParts.push(localHeader, nameBuf, compressed);

    // Central directory header (46 bytes + filename)
    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(0x02014b50, 0);
    centralHeader.writeUInt16LE(20, 4); // version made by
    centralHeader.writeUInt16LE(20, 6); // version needed
    centralHeader.writeUInt16LE(0, 8); // flags
    centralHeader.writeUInt16LE(8, 10); // deflate
    centralHeader.writeUInt16LE(0, 12);
    centralHeader.writeUInt16LE(0, 14);
    centralHeader.writeUInt32LE(crc, 16);
    centralHeader.writeUInt32LE(compressed.length, 20);
    centralHeader.writeUInt32LE(uncompressed.length, 24);
    centralHeader.writeUInt16LE(nameBuf.length, 28);
    centralHeader.writeUInt16LE(0, 30); // extra
    centralHeader.writeUInt16LE(0, 32); // comment
    centralHeader.writeUInt16LE(0, 34); // disk
    centralHeader.writeUInt16LE(0, 36); // internal attrs
    centralHeader.writeUInt32LE(0, 38); // external attrs
    centralHeader.writeUInt32LE(offset, 42);

    centralParts.push(centralHeader, nameBuf);
    offset += localHeader.length + nameBuf.length + compressed.length;
  }

  const centralDir = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(files.length, 8);
  eocd.writeUInt16LE(files.length, 10);
  eocd.writeUInt32LE(centralDir.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, centralDir, eocd]);
}

function escapeXml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function sanitizeSheetName(raw: string, index: number): string {
  const cleaned = raw.replace(/[\\/*?:[\]]/g, ' ').trim().slice(0, 31);
  return cleaned || `Sheet${index + 1}`;
}

function excelColumnLetter(colIdx: number): string {
  let col = '';
  let n = colIdx + 1;
  while (n > 0) {
    const rem = (n - 1) % 26;
    col = String.fromCharCode(65 + rem) + col;
    n = Math.floor((n - 1) / 26);
  }
  return col;
}

function buildWorksheetXml(sheet: ReportSheet): string {
  const colsXml = sheet.columns
    .map(
      (c, idx) =>
        `<col min="${idx + 1}" max="${idx + 1}" width="${c.width ?? 18}" customWidth="1"/>`,
    )
    .join('');

  const rowsXml: string[] = [];
  let rowNum = 1;

  // Header row (style 1: bold white text on Moo Farm green fill)
  const headerCells = sheet.columns
    .map((c, idx) => {
      const ref = `${excelColumnLetter(idx)}${rowNum}`;
      return `<c r="${ref}" t="inlineStr" s="1"><is><t>${escapeXml(c.header)}</t></is></c>`;
    })
    .join('');
  rowsXml.push(`<row r="${rowNum}">${headerCells}</row>`);
  rowNum++;

  for (const row of sheet.rows) {
    const cells = sheet.columns
      .map((_c, idx) => {
        const val = row[idx];
        const ref = `${excelColumnLetter(idx)}${rowNum}`;
        if (val === null || val === undefined || val === '') {
          return `<c r="${ref}" t="inlineStr"><is><t></t></is></c>`;
        }
        if (typeof val === 'number' && Number.isFinite(val)) {
          return `<c r="${ref}" t="n"><v>${val}</v></c>`;
        }
        return `<c r="${ref}" t="inlineStr"><is><t>${escapeXml(String(val))}</t></is></c>`;
      })
      .join('');
    rowsXml.push(`<row r="${rowNum}">${cells}</row>`);
    rowNum++;
  }

  return [
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
    '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">',
    `<cols>${colsXml}</cols>`,
    `<sheetData>${rowsXml.join('')}</sheetData>`,
    '</worksheet>',
  ].join('');
}

export function generateExcelBuffer(spec: ExportDocumentSpec): Buffer {
  const summarySheet: ReportSheet = {
    name: 'Summary',
    columns: [
      { header: 'Metric', width: 32 },
      { header: 'Value', width: 32 },
    ],
    rows: [
      ['Report', spec.title],
      ['Farm', spec.farmName],
      ['Period', spec.periodLabel],
      ['Generated At (EAT)', spec.generatedAtLabel],
      ['', ''],
      ...spec.summaryItems.map((s) => [s.label, s.value]),
    ],
  };

  const allSheets: ReportSheet[] = [summarySheet, ...spec.sheets];
  const uniqueNames = new Set<string>();
  const normalizedSheets = allSheets.map((s, idx) => {
    let base = sanitizeSheetName(s.name, idx);
    let candidate = base;
    let suffix = 2;
    while (uniqueNames.has(candidate.toLowerCase())) {
      candidate = `${base.slice(0, 28)} ${suffix++}`;
    }
    uniqueNames.add(candidate.toLowerCase());
    return { ...s, name: candidate };
  });

  const contentTypeOverrides = normalizedSheets
    .map(
      (_s, idx) =>
        `<Override PartName="/xl/worksheets/sheet${idx + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`,
    )
    .join('');

  const contentTypesXml = [
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
    '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">',
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>',
    '<Default Extension="xml" ContentType="application/xml"/>',
    '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>',
    '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>',
    contentTypeOverrides,
    '</Types>',
  ].join('');

  const rootRelsXml = [
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">',
    '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>',
    '</Relationships>',
  ].join('');

  const sheetNodes = normalizedSheets
    .map(
      (s, idx) =>
        `<sheet name="${escapeXml(s.name)}" sheetId="${idx + 1}" r:id="rId${idx + 1}"/>`,
    )
    .join('');

  const workbookXml = [
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
    '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">',
    `<sheets>${sheetNodes}</sheets>`,
    '</workbook>',
  ].join('');

  const wbRels = [
    ...normalizedSheets.map(
      (_s, idx) =>
        `<Relationship Id="rId${idx + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${idx + 1}.xml"/>`,
    ),
    `<Relationship Id="rId${normalizedSheets.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>`,
  ].join('');

  const workbookRelsXml = [
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">',
    wbRels,
    '</Relationships>',
  ].join('');

  const stylesXml = [
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
    '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">',
    '<fonts count="2">',
    '<font><sz val="11"/><name val="Calibri"/></font>',
    '<font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font>',
    '</fonts>',
    '<fills count="3">',
    '<fill><patternFill patternType="none"/></fill>',
    '<fill><patternFill patternType="gray125"/></fill>',
    '<fill><patternFill patternType="solid"><fgColor rgb="FF1B6B3A"/><bgColor indexed="64"/></patternFill></fill>',
    '</fills>',
    '<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>',
    '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>',
    '<cellXfs count="2">',
    '<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>',
    '<xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"/>',
    '</cellXfs>',
    '</styleSheet>',
  ].join('');

  const zipFiles: { name: string; content: Buffer }[] = [
    { name: '[Content_Types].xml', content: Buffer.from(contentTypesXml, 'utf8') },
    { name: '_rels/.rels', content: Buffer.from(rootRelsXml, 'utf8') },
    { name: 'xl/workbook.xml', content: Buffer.from(workbookXml, 'utf8') },
    { name: 'xl/_rels/workbook.xml.rels', content: Buffer.from(workbookRelsXml, 'utf8') },
    { name: 'xl/styles.xml', content: Buffer.from(stylesXml, 'utf8') },
    ...normalizedSheets.map((sheet, idx) => ({
      name: `xl/worksheets/sheet${idx + 1}.xml`,
      content: Buffer.from(buildWorksheetXml(sheet), 'utf8'),
    })),
  ];

  return createZipBuffer(zipFiles);
}

/* ============================================================================
 * 2. Standards-Compliant Multi-Page PDF 1.4 Generator
 * ========================================================================== */

function sanitizePdfText(raw: string): string {
  // PDF standard Type1 Helvetica uses WinAnsi/Latin-1; normalize special punctuation cleanly
  return raw
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/[\u2013\u2014]/g, '-')
    .replace(/\u2022/g, '*')
    .replace(/\u00A0/g, ' ')
    .replace(/[^\x20-\x7E]/g, ' ')
    .replace(/\\/g, '\\\\')
    .replace(/\(/g, '\\(')
    .replace(/\)/g, '\\)');
}

function truncateText(str: string, maxChars: number): string {
  if (str.length <= maxChars) return str;
  if (maxChars <= 3) return str.slice(0, maxChars);
  return `${str.slice(0, maxChars - 2)}..`;
}

export function generatePdfBuffer(spec: ExportDocumentSpec): Buffer {
  const PAGE_W = 595.28; // A4 width in pt
  const PAGE_H = 841.89; // A4 height in pt
  const MARGIN_X = 40;
  const CONTENT_W = PAGE_W - MARGIN_X * 2;
  const BOTTOM_Y = 52;

  const pages: string[][] = [];
  let cmds: string[] = [];
  let cursorY = PAGE_H - 42;

  const startNewPage = () => {
    if (cmds.length > 0) {
      pages.push(cmds);
    }
    cmds = [];
    cursorY = PAGE_H - 46;
  };

  const drawText = (
    text: string,
    x: number,
    y: number,
    size: number,
    bold = false,
    rgb: [number, number, number] = [0.09, 0.12, 0.16],
  ) => {
    const font = bold ? 'F2' : 'F1';
    cmds.push(
      `BT /${font} ${size} Tf ${rgb[0]} ${rgb[1]} ${rgb[2]} rg ${x.toFixed(2)} ${y.toFixed(2)} Td (${sanitizePdfText(text)}) Tj ET`,
    );
  };

  const drawRect = (
    x: number,
    y: number,
    w: number,
    h: number,
    rgb: [number, number, number],
  ) => {
    cmds.push(
      `${rgb[0]} ${rgb[1]} ${rgb[2]} rg ${x.toFixed(2)} ${y.toFixed(2)} ${w.toFixed(2)} ${h.toFixed(2)} re f`,
    );
  };

  const drawLine = (x1: number, y1: number, x2: number, y2: number) => {
    cmds.push(
      `0.85 0.88 0.90 RG 0.5 w ${x1.toFixed(2)} ${y1.toFixed(2)} m ${x2.toFixed(2)} ${y2.toFixed(2)} l S`,
    );
  };

  // Page 1 Header Banner (Moo Farm Green)
  drawRect(MARGIN_X, PAGE_H - 96, CONTENT_W, 56, [0.106, 0.42, 0.227]);
  drawText(`MOO FARM - ${spec.title}`, MARGIN_X + 14, PAGE_H - 64, 15, true, [1, 1, 1]);
  drawText(
    `${spec.farmName}  |  Period: ${spec.periodLabel}  |  Generated: ${spec.generatedAtLabel}`,
    MARGIN_X + 14,
    PAGE_H - 83,
    8.5,
    false,
    [0.88, 0.96, 0.90],
  );
  cursorY = PAGE_H - 116;

  // Summary KPI Grid (2 columns)
  if (spec.summaryItems.length > 0) {
    drawText('Summary Metrics', MARGIN_X, cursorY, 11, true, [0.106, 0.42, 0.227]);
    cursorY -= 16;

    const colW = (CONTENT_W - 12) / 2;
    for (let i = 0; i < spec.summaryItems.length; i += 2) {
      if (cursorY < BOTTOM_Y + 28) startNewPage();

      const pair = spec.summaryItems.slice(i, i + 2);
      pair.forEach((item, colIdx) => {
        const boxX = MARGIN_X + colIdx * (colW + 12);
        drawRect(boxX, cursorY - 22, colW, 28, [0.96, 0.98, 0.95]);
        drawText(truncateText(item.label, 38), boxX + 8, cursorY - 5, 8, false, [0.35, 0.41, 0.48]);
        drawText(truncateText(item.value, 36), boxX + 8, cursorY - 17, 10, true, [0.09, 0.12, 0.16]);
      });
      cursorY -= 34;
    }
    cursorY -= 8;
  }

  // Render Each Report Table
  for (const sheet of spec.sheets) {
    if (cursorY < BOTTOM_Y + 60) {
      startNewPage();
    }

    drawText(sheet.title ?? sheet.name, MARGIN_X, cursorY, 11.5, true, [0.106, 0.42, 0.227]);
    cursorY -= 16;

    const totalWeight = sheet.columns.reduce((acc, c) => acc + (c.width ?? 16), 0);
    const colWidths = sheet.columns.map((c) => ((c.width ?? 16) / totalWeight) * CONTENT_W);

    const drawTableHeader = () => {
      drawRect(MARGIN_X, cursorY - 14, CONTENT_W, 18, [0.106, 0.42, 0.227]);
      let x = MARGIN_X + 5;
      sheet.columns.forEach((col, idx) => {
        const maxChars = Math.max(6, Math.floor(colWidths[idx] / 4.8));
        drawText(truncateText(col.header, maxChars), x, cursorY - 9, 8, true, [1, 1, 1]);
        x += colWidths[idx];
      });
      cursorY -= 20;
    };

    drawTableHeader();

    if (sheet.rows.length === 0) {
      drawText('No records in this date range.', MARGIN_X + 5, cursorY - 6, 8.5, false, [
        0.42, 0.47, 0.53,
      ]);
      cursorY -= 22;
      continue;
    }

    sheet.rows.forEach((row, rIdx) => {
      if (cursorY < BOTTOM_Y + 18) {
        startNewPage();
        drawText(`${sheet.title ?? sheet.name} (cont.)`, MARGIN_X, cursorY, 10, true, [
          0.106, 0.42, 0.227,
        ]);
        cursorY -= 16;
        drawTableHeader();
      }

      if (rIdx % 2 === 1) {
        drawRect(MARGIN_X, cursorY - 12, CONTENT_W, 16, [0.97, 0.98, 0.97]);
      }

      let x = MARGIN_X + 5;
      sheet.columns.forEach((_col, idx) => {
        const rawVal = row[idx];
        const text = rawVal === null || rawVal === undefined ? '' : String(rawVal);
        const maxChars = Math.max(6, Math.floor(colWidths[idx] / 4.6));
        drawText(truncateText(text, maxChars), x, cursorY - 8, 8, false, [0.12, 0.16, 0.22]);
        x += colWidths[idx];
      });
      drawLine(MARGIN_X, cursorY - 12, MARGIN_X + CONTENT_W, cursorY - 12);
      cursorY -= 16;
    });

    cursorY -= 14;
  }

  if (cmds.length > 0) {
    pages.push(cmds);
  }

  // Add page numbers to footer of every page
  const totalPages = pages.length;
  pages.forEach((pageCmds, idx) => {
    pageCmds.push(
      `BT /F1 8 Tf 0.45 0.50 0.56 rg ${MARGIN_X} 26 Td (${sanitizePdfText(`Moo Farm Report - ${spec.farmName}  |  Page ${idx + 1} of ${totalPages}`)}) Tj ET`,
    );
  });

  // Assemble PDF objects:
  // 1: Catalog, 2: Pages, 3: Helvetica Regular, 4: Helvetica Bold,
  // 5..(5+N-1): Content streams, (5+N)..(5+2N-1): Page objects
  const objects: string[] = [];
  const firstStreamId = 5;
  const firstPageId = 5 + totalPages;
  const pageIds = Array.from({ length: totalPages }, (_, i) => `${firstPageId + i} 0 R`).join(' ');

  objects.push(`1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n`);
  objects.push(`2 0 obj\n<< /Type /Pages /Kids [${pageIds}] /Count ${totalPages} >>\nendobj\n`);
  objects.push(`3 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n`);
  objects.push(`4 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>\nendobj\n`);

  pages.forEach((pageCmds, i) => {
    const stream = pageCmds.join('\n');
    const byteLen = Buffer.byteLength(stream, 'utf8');
    objects.push(
      `${firstStreamId + i} 0 obj\n<< /Length ${byteLen} >>\nstream\n${stream}\nendstream\nendobj\n`,
    );
  });

  pages.forEach((_pageCmds, i) => {
    objects.push(
      `${firstPageId + i} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PAGE_W.toFixed(2)} ${PAGE_H.toFixed(2)}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${firstStreamId + i} 0 R >>\nendobj\n`,
    );
  });

  const chunks: Buffer[] = [Buffer.from('%PDF-1.4\n', 'utf8')];
  const offsets: number[] = [0];
  let bytePos = chunks[0].length;

  for (const obj of objects) {
    offsets.push(bytePos);
    const buf = Buffer.from(obj, 'utf8');
    chunks.push(buf);
    bytePos += buf.length;
  }

  const xrefOffset = bytePos;
  const xrefLines = [`xref\n0 ${objects.length + 1}\n`, '0000000000 65535 f \n'];
  for (let i = 1; i <= objects.length; i++) {
    xrefLines.push(`${String(offsets[i]).padStart(10, '0')} 00000 n \n`);
  }

  const trailer = `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
  chunks.push(Buffer.from(xrefLines.join('') + trailer, 'utf8'));

  return Buffer.concat(chunks);
}
