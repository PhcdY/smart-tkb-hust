import * as XLSX from 'xlsx';
import { cleanCell, normalizeVi } from './weekTimeParser';

export interface SheetInfo {
  name: string;
  rowCount: number;
  headerRowIndex: number;
  dataStartRow: number;
  score: number;
  rows: unknown[][];
  headers: string[];
  merges: XLSX.Range[];
}

export interface WorkbookSheetsInfo {
  sheets: SheetInfo[];
  bestSheetIndex: number;
}

const SUB_HEADER_KEYWORDS = [
  'thu',
  'tiet',
  'bd',
  'kt',
  'bat dau',
  'ket thuc',
  'phong',
  'tuan',
  'giang duong',
  'ca',
  'gio',
  'so tiet',
  'ngay bd',
  'ngay kt',
  'day',
  'room',
  'week',
  'period',
  'start',
  'end',
  'time',
  'nhom',
  'to',
  'to th',
];

function isLikelyCourseCode(val: string): boolean {
  return /^[A-Z]{2,5}\s*\d{3,5}[A-Z0-9.-]*$/i.test(val.trim());
}

/**
 * Converts a worksheet into a 2D array while expanding vertical/data-region merged cells
 * so every row belonging to a merged course/class inherits its values.
 */
export function expandSheetRows(sheet: XLSX.WorkSheet): { rows: unknown[][]; merges: XLSX.Range[] } {
  const rawRows = XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, raw: true, defval: '' });
  // Trim ghost trailing empty columns (e.g. AJC K44 sheets with 16,000+ blank columns)
  let maxUsedCol = 0;
  for (let r = 0; r < rawRows.length; r++) {
    const row = rawRows[r];
    if (!Array.isArray(row)) continue;
    for (let c = row.length - 1; c > maxUsedCol; c--) {
      if (cleanCell(row[c]) !== '') {
        maxUsedCol = c;
        break;
      }
    }
  }
  const colLimit = maxUsedCol + 1;
  const rows: unknown[][] = rawRows.map((r) => (Array.isArray(r) ? r.slice(0, colLimit) : []));
  const merges: XLSX.Range[] = Array.isArray(sheet['!merges']) ? sheet['!merges'] : [];

  // Recover Excel-corrupted period ranges formatted as day-month dates (e.g. ULIS D-M on H286:H291)
  // where "1-3", "4-6", "7-9", "10-12" were auto-converted by Excel into date serial numbers.
  const ref = sheet['!ref'];
  if (ref) {
    const range = XLSX.utils.decode_range(ref);
    const maxR = Math.min(range.e.r, rows.length - 1);
    const maxC = Math.min(range.e.c, colLimit - 1);
    for (let r = range.s.r; r <= maxR; r++) {
      for (let c = range.s.c; c <= maxC; c++) {
        const addr = XLSX.utils.encode_cell({ r, c });
        const cell = sheet[addr] as XLSX.CellObject | undefined;
        if (!cell || cell.t !== 'n' || !cell.z || typeof cell.z !== 'string') continue;
        const z = cell.z.trim();
        // Only touch short day-month / month-day formats with NO year component
        if (/y/i.test(z)) continue;
        // Also check cell.w first (if formatted as "1-3"), then fall back to cell.z ("D-M")
        const isDayMonthFmt = /^(?:d+[-/.]m+|m+[-/.]d+|d+[-/]mmm|mmm[-/]d+)$/i.test(z.replace(/["\\_\s]/g, ''));
        if (!isDayMonthFmt) continue;

        if (typeof cell.w === 'string' && /^\d{1,2}-\d{1,2}$/.test(cell.w.trim())) {
          const [a, b] = cell.w.trim().split('-').map(Number);
          if (a >= 1 && a <= 16 && b >= 1 && b <= 16) {
            rows[r][c] = `${Math.min(a, b)}-${Math.max(a, b)}`;
            continue;
          }
        }
        const dc = XLSX.SSF.parse_date_code(cell.v as number);
        if (dc && dc.d >= 1 && dc.d <= 16 && dc.m >= 1 && dc.m <= 16) {
          const lo = Math.min(dc.d, dc.m);
          const hi = Math.max(dc.d, dc.m);
          rows[r][c] = `${lo}-${hi}`;
        }
      }
    }
  }

  for (const merge of merges) {
    const { s, e } = merge;
    if (s.r >= rows.length) continue;
    const anchor = rows[s.r]?.[s.c];
    const anchorStr = cleanCell(anchor);
    if (!anchorStr) continue;

    // For vertical merges (same column spanning multiple rows), always propagate down.
    // For multi-column merges spanning multiple rows (rare in data), also propagate.
    // Horizontal-only single-row merges (e.g. group headers or title banners) are kept
    // in `merges` metadata and handled carefully by extractHeadersWithMultiRow.
    if (e.r > s.r) {
      const maxR = Math.min(e.r, rows.length - 1);
      const maxC = e.c === s.c ? s.c : e.c;
      for (let r = s.r; r <= maxR; r++) {
        if (!rows[r]) rows[r] = [];
        for (let c = s.c; c <= maxC; c++) {
          if (r === s.r && c === s.c) continue;
          // Only fill if empty so we never overwrite real sub-header labels
          if (cleanCell(rows[r][c]) === '') {
            rows[r][c] = anchor;
          }
        }
      }
    }
  }

  return { rows, merges };
}

/**
 * Scores a row on how likely it is to be a timetable header row.
 */
export function scoreHeaderRow(row: unknown[]): number {
  if (!Array.isArray(row)) return -1;
  const normCells = row.map((c) => normalizeVi(cleanCell(c)));
  const nonEmpty = normCells.filter(Boolean);
  if (nonEmpty.length < 3) return -1;

  let score = 0;
  // Course code / subject code
  if (
    normCells.some(
      (c) =>
        c === 'ma_hp' ||
        c === 'mahp' ||
        c === 'ma hp' ||
        c === 'ma mh' ||
        c === 'mamh' ||
        c.includes('ma hoc phan') ||
        c.includes('ma mon') ||
        c.includes('course code') ||
        c.includes('subject code')
    )
  ) {
    score += 4;
  }
  // Class id / group
  if (
    normCells.some(
      (c) =>
        c === 'ma_lop' ||
        c === 'malop' ||
        c === 'ma lop' ||
        c === 'ma lhp' ||
        c === 'lop tin chi' ||
        c.includes('ma lop') ||
        c.includes('lop hoc phan') ||
        c.includes('lop tin chi') ||
        c === 'nmh' ||
        c === 'nhom' ||
        c === 'nhom-to' ||
        c === 'nhom to' ||
        c.includes('class name') ||
        c.includes('class id')
    )
  ) {
    score += 4;
  }
  // Course name
  if (normCells.some((c) => c.includes('ten hp') || c.includes('ten_hp') || c.includes('ten hoc phan') || c.includes('ten mon') || c === 'mon hoc' || c.includes('course name'))) {
    score += 2;
  }
  // Day
  if (normCells.some((c) => c === 'thu' || c === 'day' || c === 'thu hoc' || c.includes('thu'))) {
    if (normCells.some((c) => c === 'thu' || c === 'day' || c === 'thu hoc' || c.includes('ngay/thu'))) {
      score += 3;
    } else if (normCells.some((c) => !c.includes('thu tu') && !c.includes('thuc') && c.includes('thu'))) {
      score += 2;
    }
  }
  // Time / Period / Slot / Combined schedule
  if (normCells.some((c) => c.includes('thoi_gian') || c.includes('thoi gian') || c.includes('tiet') || c === 'ca' || c.includes('ca hoc') || c.includes('slot') || c.includes('lich hoc') || c.includes('gio hoc'))) {
    score += 3;
  }
  // Room / Building
  if (normCells.some((c) => c.includes('phong') || c.includes('giang duong') || c === 'room' || c === 'gd' || c.includes('dia diem'))) {
    score += 1;
  }
  // ULIS target audience / class code
  if (normCells.some((c) => c.includes('doi tuong hoc'))) {
    score += 2;
  }
  if (normCells.some((c) => c.includes('ma lop hoc phan'))) {
    score += 1;
  }
  // Weeks / Dates
  if (normCells.some((c) => c.includes('tuan') || c.includes('week') || c.includes('ngay bd') || c.includes('ngay bat dau') || c.includes('tu ngay'))) {
    score += 1;
  }
  // Penalize rows that look like data (contain course codes)
  const codeLikeCount = row.filter((c) => isLikelyCourseCode(cleanCell(c))).length;
  if (codeLikeCount >= 2) score -= 5;

  return score;
}

export function detectHeaderRowIndexFromRows(rows: unknown[][]): { headerRowIndex: number; score: number } {
  const limit = Math.min(rows.length, 20);
  let bestIdx = 0;
  let bestScore = -1;

  for (let i = 0; i < limit; i++) {
    const score = scoreHeaderRow(rows[i] || []);
    if (score > bestScore) {
      bestScore = score;
      bestIdx = i;
    }
  }
  return { headerRowIndex: bestIdx, score: Math.max(0, bestScore) };
}

/**
 * Extracts headers, detecting 2-row merged headers (e.g. "Thời gian" spanning "Thứ | Tiết | Phòng")
 * and combining them so columns stay unambiguous while keeping short sub-header names accessible.
 */
export function extractHeadersWithMultiRow(
  rows: unknown[][],
  headerRowIndex: number,
  merges: XLSX.Range[] = []
): { headers: string[]; dataStartRow: number } {
  const row1 = (rows[headerRowIndex] || []) as unknown[];
  const headerRows: unknown[][] = [row1];
  let endRowIdx = headerRowIndex;

  // Consume up to 2 consecutive sub-header rows (supports 2-row and 3-row merged headers like AJC HK1)
  // plus skip exact duplicate header rows (like FTU exports)
  for (let step = 1; step <= 3 && headerRowIndex + step < rows.length; step++) {
    const nextRow = (rows[headerRowIndex + step] || []) as unknown[];
    const nextNonEmpty = nextRow.map((c) => cleanCell(c)).filter(Boolean);
    if (nextNonEmpty.length === 0) break;

    const topNorm = row1.map((c) => normalizeVi(cleanCell(c)));
    const nextNorm = nextRow.map((c) => normalizeVi(cleanCell(c)));

    // Exact duplicate header row (e.g. FTU repeated header)
    const matchCount = nextNorm.filter((v, i) => v && v === topNorm[i]).length;
    if (matchCount >= Math.max(3, Math.floor(nextNonEmpty.length * 0.7))) {
      endRowIdx = headerRowIndex + step;
      continue;
    }

    const hasCourseCodeInNext = nextNonEmpty.some((v) => isLikelyCourseCode(v));
    const hasPureNumberInNext = nextNonEmpty.filter((v) => /^\d{4,}$/.test(v)).length >= 1;
    const hasSingleDigitSchedule = nextNonEmpty.some((v) => /^[2-8]$/.test(v) || /^\d{1,2}\s*-\s*\d{1,2}$/.test(v));
    if (hasCourseCodeInNext || hasPureNumberInNext || hasSingleDigitSchedule) break;

    const prevRow = headerRows[headerRows.length - 1];
    const hasHorizMerge = merges.some(
      (m) => m.s.r === endRowIdx && m.e.c > m.s.c && m.e.r === endRowIdx
    );
    const subHeaderHits = nextNonEmpty.filter((v) => {
      const nv = normalizeVi(v);
      return nv.length <= 28 && (SUB_HEADER_KEYWORDS.some((kw) => nv === kw || nv.includes(kw)) || nv.includes('truc tiep') || nv.includes('truc tuyen') || nv.includes('tu hoc') || nv.includes('thuc hanh') || nv.includes('ly thuyet') || nv.includes('thuc dia'));
    }).length;
    const fillBelowBlank = nextRow.some((c, col) => cleanCell(c) !== '' && cleanCell(prevRow[col]) === '');

    if ((hasHorizMerge && subHeaderHits >= 1) || (subHeaderHits >= 2 && (fillBelowBlank || step === 1))) {
      headerRows.push(nextRow);
      endRowIdx = headerRowIndex + step;
    } else {
      break;
    }
  }

  const isMultiRow = headerRows.length > 1;
  const maxCols = Math.max(...headerRows.map((r) => r.length), 0);

  // Build parent merge label map per row
  const mergeLabelAt = (rIdx: number, colIdx: number): string => {
    for (const m of merges) {
      if (m.s.r <= rIdx && m.e.r >= rIdx && m.s.c <= colIdx && m.e.c >= colIdx) {
        return cleanCell(rows[m.s.r]?.[m.s.c]);
      }
    }
    return cleanCell(rows[rIdx]?.[colIdx]);
  };

  const headers: string[] = [];
  for (let c = 0; c < maxCols; c++) {
    if (!isMultiRow) {
      headers.push(cleanCell(row1[c]));
      continue;
    }
    const parts: string[] = [];
    for (let i = 0; i < headerRows.length; i++) {
      const label = mergeLabelAt(headerRowIndex + i, c);
      if (label && !parts.some((p) => normalizeVi(p) === normalizeVi(label))) {
        parts.push(label);
      }
    }
    headers.push(parts.length > 1 ? `${parts[0]} - ${parts[parts.length - 1]}` : (parts[0] || ''));
  }

  return {
    headers,
    dataStartRow: endRowIdx + 1,
  };
}

export function extractWorkbookSheets(buffer: ArrayBuffer): WorkbookSheetsInfo {
  const wb = XLSX.read(buffer, { type: 'array', cellNF: true });
  const sheets: SheetInfo[] = [];
  let bestSheetIndex = 0;
  let bestTotalScore = -1;

  for (let i = 0; i < wb.SheetNames.length; i++) {
    const name = wb.SheetNames[i];
    const sheet = wb.Sheets[name];
    if (!sheet) continue;
    const { rows, merges } = expandSheetRows(sheet);
    const { headerRowIndex, score } = detectHeaderRowIndexFromRows(rows);
    const { headers, dataStartRow } = extractHeadersWithMultiRow(rows, headerRowIndex, merges);

    // Slight bonus for sheets with more rows and non-"huong dan" names
    const nameNorm = normalizeVi(name);
    const isMetaSheet =
      nameNorm.includes('huong dan') ||
      nameNorm.includes('thong bao') ||
      nameNorm.includes('ghi chu') ||
      nameNorm.includes('guide') ||
      nameNorm.includes('note') ||
      nameNorm.includes('phanlich');
    const headersNorm = headers.map((h) => normalizeVi(h));
    const hasRealRoomCol = headersNorm.some(
      (h) => (h.includes('phong') || h.includes('giang duong') || h === 'room') && !h.includes('loai phong') && !h.includes('ghi chu')
    );
    const officialBonus = nameNorm.includes('chinh thuc') ? 3 : 0;
    const roomBonus = hasRealRoomCol ? 3 : 0;
    const rowBonus = Math.min(3, Math.floor(Math.max(0, rows.length - dataStartRow) / 20));
    const totalScore = score + rowBonus + roomBonus + officialBonus - (isMetaSheet ? 6 : 0);

    sheets.push({
      name,
      rowCount: rows.length,
      headerRowIndex,
      dataStartRow,
      score,
      rows,
      headers,
      merges,
    });

    if (totalScore > bestTotalScore) {
      bestTotalScore = totalScore;
      bestSheetIndex = i;
    }
  }

  return { sheets, bestSheetIndex };
}
