import type { PeriodScheduleConfig, Shift } from '../types';

export function cleanCell(v: unknown): string {
  if (v === null || v === undefined) return '';
  const s = String(v).replace(/\u00a0/g, ' ').trim();
  if (!s || s.toUpperCase() === 'NULL') return '';
  return s;
}

export function normalizeVi(input: string): string {
  return input
    .toLowerCase()
    .replace(/đ/g, 'd')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim();
}

export interface ParseWeeksOptions {
  startDate?: unknown;
  endDate?: unknown;
  semesterAnchorMonday?: Date | null;
  defaultYear?: number;
  weekStep?: number;
  totalWeeks?: number;
}

/**
 * Parses an Excel date serial number, dd/mm/yyyy, dd-mm-yyyy, or yyyy-mm-dd into a Date (local midnight).
 */
export function parseDateValue(raw: unknown): Date | null {
  if (raw instanceof Date && !Number.isNaN(raw.getTime())) {
    return new Date(raw.getFullYear(), raw.getMonth(), raw.getDate());
  }
  if (typeof raw === 'number' && Number.isFinite(raw) && raw > 30000 && raw < 80000) {
    // Excel serial date (epoch 1899-12-30)
    const utcMs = Math.round((raw - 25569) * 86400 * 1000);
    const d = new Date(utcMs);
    return new Date(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
  }
  const s = cleanCell(raw);
  if (!s) return null;

  // Numeric string Excel serial
  if (/^\d{5}(?:\.\d+)?$/.test(s)) {
    const num = Number(s);
    if (num > 30000 && num < 80000) {
      const utcMs = Math.round((num - 25569) * 86400 * 1000);
      const d = new Date(utcMs);
      return new Date(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
    }
  }

  // yyyy-mm-dd or yyyy/mm/dd
  const iso = s.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/);
  if (iso) {
    const y = Number(iso[1]);
    const m = Number(iso[2]);
    const day = Number(iso[3]);
    if (m >= 1 && m <= 12 && day >= 1 && day <= 31) {
      return new Date(y, m - 1, day);
    }
  }

  // dd/mm/yyyy or dd-mm-yy
  const dmy = s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})/);
  if (dmy) {
    const day = Number(dmy[1]);
    const m = Number(dmy[2]);
    let y = Number(dmy[3]);
    if (y < 100) y += 2000;
    if (m >= 1 && m <= 12 && day >= 1 && day <= 31) {
      return new Date(y, m - 1, day);
    }
  }

  return null;
}

export function getMondayOfWeek(d: Date): Date {
  const copy = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  const jsDay = copy.getDay(); // 0=Sun, 1=Mon..6=Sat
  const diff = jsDay === 0 ? -6 : 1 - jsDay;
  copy.setDate(copy.getDate() + diff);
  return copy;
}

function compressWeekNumbersToLabel(weeks: number[]): string {
  if (weeks.length === 0) return '';
  const sorted = Array.from(new Set(weeks)).sort((a, b) => a - b);
  const ranges: string[] = [];
  let start = sorted[0];
  let end = sorted[0];
  for (let i = 1; i < sorted.length; i++) {
    if (sorted[i] === end + 1) {
      end = sorted[i];
    } else {
      ranges.push(start === end ? String(start) : `${start}-${end}`);
      start = sorted[i];
      end = sorted[i];
    }
  }
  ranges.push(start === end ? String(start) : `${start}-${end}`);
  return ranges.join(',');
}

function parseDateRangeWeeks(
  startDate: Date,
  endDate: Date,
  anchorMonday: Date,
  step = 1
): { maskHex: string; label: string } {
  const msPerWeek = 7 * 86400 * 1000;
  const startMon = getMondayOfWeek(startDate);
  const endMon = getMondayOfWeek(endDate);
  const lo = Math.max(1, Math.floor((startMon.getTime() - anchorMonday.getTime()) / msPerWeek) + 1);
  const hi = Math.min(62, Math.floor((endMon.getTime() - anchorMonday.getTime()) / msPerWeek) + 1);
  const safeStep = step >= 1 && step <= 8 ? Math.trunc(step) : 1;

  let mask = 0n;
  const active: number[] = [];
  for (let w = lo; w <= hi; w += safeStep) {
    mask |= 1n << BigInt(w);
    active.push(w);
  }
  return {
    maskHex: mask.toString(16),
    label: safeStep > 1 ? `${compressWeekNumbersToLabel(active)} (cách ${safeStep}t)` : compressWeekNumbersToLabel(active),
  };
}

/**
 * Checks whether a cleaned string is an Edusoft/HCMUT positional week mask
 * like "123456789012345" or "--3456-89012---" or "123--678".
 */
function isPositionalWeekMask(s: string): boolean {
  if (!/^[-*\s\d]+$/.test(s)) return false;
  if (!/\d/.test(s)) return false;
  // Compact without spaces
  const compact = s.replace(/\s+/g, '');
  if (compact.length < 6) return false;
  // Must NOT look like a simple numeric range like "24-31" or "1-15"
  if (/^\d{1,2}-\d{1,2}$/.test(compact)) return false;
  // Positional if it has multiple dashes/stars or starts/ends with dash/star
  if (/^[-*]|[-*]$/.test(compact)) return true;
  const dashGroups = compact.match(/[-*]+/g);
  if (dashGroups && dashGroups.length >= 2) return true;
  if (dashGroups && dashGroups.some((g) => g.length >= 2)) return true;
  // Pure digits of length >= 8 (e.g. "123456789012345")
  if (/^\d{8,}$/.test(compact)) return true;
  return false;
}

/**
 * Parses week strings into a BigInt bitmask (stored as hex string).
 * Supports:
 * - HUST ranges ("24-31,33-41"), single weeks ("36")
 * - Excel-corrupted float strings ("33.340000000000003" -> 33,34; "37.4" -> 37,40)
 * - Edusoft / HCMUT positional masks ("123456789012345", "--3456-89012---")
 * - Date ranges ("02/09/2025 - 15/12/2025" or separate startDate/endDate columns)
 * - Parity keywords ("Tuần chẵn", "Tuần lẻ", "1-15 (chẵn)")
 */
export function parseWeeksToBitmask(raw: unknown, options: ParseWeeksOptions = {}): { maskHex: string; label: string } {
  const s = cleanCell(raw);

  // Explicit startDate / endDate columns (e.g. UIT, DAV, AJC)
  if (options.startDate !== undefined && options.endDate !== undefined && options.semesterAnchorMonday) {
    const sd = parseDateValue(options.startDate);
    const ed = parseDateValue(options.endDate);
    if (sd && ed && ed >= sd) {
      const stepNum = Number(cleanCell(options.weekStep));
      const step = Number.isFinite(stepNum) && stepNum >= 1 ? Math.trunc(stepNum) : 1;
      return parseDateRangeWeeks(sd, ed, options.semesterAnchorMonday, step);
    }
  }

  if (!s) return { maskHex: '0', label: '' };

  const defaultYear = options.defaultYear || new Date().getFullYear();

  // Inline date range WITH year ("02/09/2025 - 15/12/2025")
  const inlineDateRange = s.match(/(\d{1,2}[-/.]\d{1,2}[-/.]\d{2,4})\s*[-–—~đến]+\s*(\d{1,2}[-/.]\d{1,2}[-/.]\d{2,4})/i);
  if (inlineDateRange) {
    const sd = parseDateValue(inlineDateRange[1]);
    const ed = parseDateValue(inlineDateRange[2]);
    if (sd && ed && ed >= sd) {
      const anchor = options.semesterAnchorMonday || getMondayOfWeek(sd);
      const stepNum = Number(cleanCell(options.weekStep));
      const step = Number.isFinite(stepNum) && stepNum >= 1 ? Math.trunc(stepNum) : 1;
      return parseDateRangeWeeks(sd, ed, anchor, step);
    }
  }

  // Inline date range WITHOUT year ("11/01 - 26/02", "05/01-15/03", or FTU typo "05/01/08/03")
  const shortDateRange =
    s.match(/^(\d{1,2})\/(\d{1,2})\s*[-–—~]+\s*(\d{1,2})\/(\d{1,2})$/) ||
    s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{1,2})\/(\d{1,2})$/);
  if (shortDateRange) {
    const sdDay = Number(shortDateRange[1]);
    const sdMon = Number(shortDateRange[2]);
    const edDay = Number(shortDateRange[3]);
    const edMon = Number(shortDateRange[4]);
    if (sdMon >= 1 && sdMon <= 12 && edMon >= 1 && edMon <= 12 && sdDay >= 1 && sdDay <= 31 && edDay >= 1 && edDay <= 31) {
      const sd = new Date(defaultYear, sdMon - 1, sdDay);
      const edYear = edMon < sdMon ? defaultYear + 1 : defaultYear;
      const ed = new Date(edYear, edMon - 1, edDay);
      if (ed >= sd) {
        const anchor = options.semesterAnchorMonday || getMondayOfWeek(sd);
        const stepNum = Number(cleanCell(options.weekStep));
        const step = Number.isFinite(stepNum) && stepNum >= 1 ? Math.trunc(stepNum) : 1;
        return parseDateRangeWeeks(sd, ed, anchor, step);
      }
    }
  }

  let mask = 0n;
  const setWeek = (w: number) => {
    if (Number.isInteger(w) && w >= 1 && w <= 62) {
      mask |= 1n << BigInt(w);
    }
  };

  // Excel float quirk where "33,34" or "37,40" became 33.340000000000003 or 37.4
  if (/^\d+\.\d+$/.test(s)) {
    const fixed = Number(s).toFixed(2);
    const [aStr, bStr] = fixed.split('.');
    const a = Number(aStr);
    const b = Number(bStr);
    if (a >= 1 && a <= 62 && b >= 1 && b <= 62) {
      setWeek(a);
      setWeek(b);
      return {
        maskHex: mask.toString(16),
        label: a === b ? String(a) : `${a},${b}`,
      };
    }
  }

  // Edusoft / HCMUT positional week mask ("123456789012345", "--3456-89012---")
  if (isPositionalWeekMask(s)) {
    const compact = s.replace(/\s+/g, '');
    const active: number[] = [];
    const maxLen = Math.min(compact.length, 62);
    for (let i = 0; i < maxLen; i++) {
      const ch = compact[i];
      if (ch !== '-' && ch !== '*') {
        const w = i + 1;
        setWeek(w);
        active.push(w);
      }
    }
    return {
      maskHex: mask.toString(16),
      label: compressWeekNumbersToLabel(active) || s,
    };
  }

  // Check parity keywords ("chẵn" / "lẻ")
  const norm = normalizeVi(s);
  const onlyEven = norm.includes('chan');
  const onlyOdd = norm.includes('le');
  if ((onlyEven || onlyOdd) && !/\d/.test(norm)) {
    const total = options.totalWeeks || 16;
    const active: number[] = [];
    for (let w = 1; w <= total; w++) {
      if ((onlyEven && w % 2 === 0) || (onlyOdd && w % 2 === 1)) {
        setWeek(w);
        active.push(w);
      }
    }
    return { maskHex: mask.toString(16), label: onlyEven ? 'Tuần chẵn' : 'Tuần lẻ' };
  }

  const stripped = norm.replace(/\(?(?:tuan|chan|le|all|ca ky)\)?/g, '').trim();
  const normalized = (stripped || s).replace(/[–—]/g, '-').replace(/;/g, ',').replace(/\s+/g, '');
  const parts = normalized.split(',').filter(Boolean);
  for (const part of parts) {
    if (/^\d+\.\d+$/.test(part)) {
      const fixed = Number(part).toFixed(2);
      const [aStr, bStr] = fixed.split('.');
      setWeek(Number(aStr));
      setWeek(Number(bStr));
      continue;
    }
    const rangeMatch = part.match(/^(\d+)-(\d+)$/);
    if (rangeMatch) {
      const start = Number(rangeMatch[1]);
      const end = Number(rangeMatch[2]);
      const lo = Math.min(start, end);
      const hi = Math.max(start, end);
      for (let w = lo; w <= hi; w++) {
        if (onlyEven && w % 2 !== 0) continue;
        if (onlyOdd && w % 2 !== 1) continue;
        setWeek(w);
      }
      continue;
    }
    const singleMatch = part.match(/^(\d+)$/);
    if (singleMatch) {
      setWeek(Number(singleMatch[1]));
    }
  }

  return {
    maskHex: mask.toString(16),
    label: s,
  };
}

// HUST default period start/end minutes from 00:00
const MORNING_START: Record<number, number> = {
  1: 405, // 06:45
  2: 455, // 07:35
  3: 510, // 08:30
  4: 560, // 09:20
  5: 615, // 10:15
  6: 665, // 11:05
};
const MORNING_END: Record<number, number> = {
  1: 450, // 07:30
  2: 500, // 08:20
  3: 550, // 09:10
  4: 605, // 10:05
  5: 655, // 10:55
  6: 705, // 11:45
};
const AFTERNOON_START: Record<number, number> = {
  1: 750, // 12:30
  2: 795, // 13:15
  3: 850, // 14:10
  4: 905, // 15:05
  5: 955, // 15:55
  6: 1005, // 16:45
};
const AFTERNOON_END: Record<number, number> = {
  1: 795, // 13:15
  2: 840, // 14:00
  3: 895, // 14:55
  4: 950, // 15:50
  5: 1000, // 16:40
  6: 1050, // 17:30
};

export function inferShift(startMin: number, rawShift?: string): Shift {
  const s = normalizeVi(rawShift || '');
  if (s.includes('toi')) return 'evening';
  if (startMin >= 1050) return 'evening';
  if (s.includes('chieu')) return 'afternoon';
  if (startMin >= 720) return 'afternoon';
  return 'morning';
}

export interface ParseTimeRangeOptions {
  periodCountRaw?: unknown;
  schedule?: PeriodScheduleConfig;
}

function parsePeriodRangeFromText(text: string): { start: number; end: number } | null {
  if (!text) return null;

  // Visual mask like "---456-------" or "123----------"
  if (/^[-*\d]+$/.test(text) && text.includes('-') && text.length >= 6) {
    let first = -1;
    let last = -1;
    for (let i = 0; i < text.length && i < 16; i++) {
      if (/\d/.test(text[i])) {
        if (first === -1) first = i + 1;
        last = i + 1;
      }
    }
    if (first >= 1 && last >= first) return { start: first, end: last };
  }

  const cleaned = normalizeVi(text)
    .replace(/\([^)]*\)/g, '') // Strip trailing notes like "(Quốc phòng tập trung)"
    .replace(/^(?:tiet|t|ti)\s*[:.]?\s*/i, '')
    .replace(/->|=>|–|—|den|to/g, '-')
    .replace(/\s+/g, '');

  // Range "1-3", "7-9", "10-12"
  const rangeMatch = cleaned.match(/^(\d{1,2})-(\d{1,2})$/);
  if (rangeMatch) {
    const a = Number(rangeMatch[1]);
    const b = Number(rangeMatch[2]);
    if (a >= 1 && a <= 16 && b >= a && b <= 16) return { start: a, end: b };
  }

  // Comma-separated list "1,2,3"
  if (/^\d{1,2}(?:,\d{1,2})+$/.test(cleaned)) {
    const nums = cleaned.split(',').map(Number).filter((n) => n >= 1 && n <= 16);
    if (nums.length > 0) return { start: Math.min(...nums), end: Math.max(...nums) };
  }

  // Compact consecutive digits "123", "789"
  if (/^[1-9]{2,5}$/.test(cleaned)) {
    const digits = cleaned.split('').map(Number);
    const consecutive = digits.every((d, i) => i === 0 || d === digits[i - 1] + 1);
    if (consecutive) return { start: digits[0], end: digits[digits.length - 1] };
  }

  // Single period "4"
  if (/^\d{1,2}$/.test(cleaned)) {
    const p = Number(cleaned);
    if (p >= 1 && p <= 16) return { start: p, end: p };
  }

  return null;
}

function resolvePeriodBounds(
  startPeriod: number,
  endPeriod: number,
  shiftClean: string,
  schedule?: PeriodScheduleConfig
): { startMin: number; endMin: number; shift: Shift } | null {
  const sh = normalizeVi(shiftClean);

  if (schedule && schedule.system === 'slot' && schedule.slots) {
    const first = schedule.slots[startPeriod];
    const last = schedule.slots[endPeriod] || first;
    if (first && last && last[1] > first[0]) {
      return { startMin: first[0], endMin: last[1], shift: inferShift(first[0], shiftClean) };
    }
    return null;
  }

  if (schedule && schedule.system === 'continuous') {
    const dur = schedule.slotDurationMin || 50;
    const pStart = schedule.periods[startPeriod];
    const pEnd = schedule.periods[endPeriod];
    const sMin = pStart ? pStart[0] : (420 + (startPeriod - 1) * dur);
    const eMin = pEnd ? pEnd[1] : (sMin + (endPeriod - startPeriod + 1) * dur);
    if (eMin > sMin) {
      return { startMin: sMin, endMin: eMin, shift: inferShift(sMin, shiftClean) };
    }
    return null;
  }

  // Default / HUST shift-split mode
  const mStart = schedule?.periods ? Object.fromEntries(Object.entries(schedule.periods).map(([k, v]) => [k, v[0]])) : MORNING_START;
  const mEnd = schedule?.periods ? Object.fromEntries(Object.entries(schedule.periods).map(([k, v]) => [k, v[1]])) : MORNING_END;
  const aStart = schedule?.afternoonPeriods ? Object.fromEntries(Object.entries(schedule.afternoonPeriods).map(([k, v]) => [k, v[0]])) : AFTERNOON_START;
  const aEnd = schedule?.afternoonPeriods ? Object.fromEntries(Object.entries(schedule.afternoonPeriods).map(([k, v]) => [k, v[1]])) : AFTERNOON_END;
  const evStart = schedule?.eveningStartMin ?? 1065;
  const dur = schedule?.slotDurationMin || 50;

  if (sh.includes('chieu')) {
    const sMin = aStart[startPeriod] ?? (750 + (startPeriod - 1) * dur);
    const eMin = aEnd[endPeriod] ?? (sMin + (endPeriod - startPeriod + 1) * dur);
    if (eMin > sMin) return { startMin: sMin, endMin: eMin, shift: 'afternoon' };
  } else if (sh.includes('toi')) {
    const sMin = evStart + (startPeriod - 1) * dur;
    const eMin = evStart + endPeriod * dur;
    if (eMin > sMin) return { startMin: sMin, endMin: eMin, shift: 'evening' };
  } else {
    const sMin = mStart[startPeriod] ?? (405 + (startPeriod - 1) * dur);
    const eMin = mEnd[endPeriod] ?? (sMin + (endPeriod - startPeriod + 1) * dur);
    if (eMin > sMin) return { startMin: sMin, endMin: eMin, shift: inferShift(sMin, shiftClean) };
  }
  return null;
}

export function parseTimeRange(
  rawTime: unknown,
  startPeriodRaw?: unknown,
  endPeriodRaw?: unknown,
  rawShift?: unknown,
  options: ParseTimeRangeOptions = {}
): { startMin: number; endMin: number; startPeriod: number | null; endPeriod: number | null; shift: Shift } | null {
  const timeStr = cleanCell(rawTime).replace(/[–—]/g, '-').replace(/\s+/g, '');
  const rawTimeClean = cleanCell(rawTime);
  const shiftClean = cleanCell(rawShift);
  const schedule = options.schedule;

  const spNum = Number(cleanCell(startPeriodRaw));
  const epNum = Number(cleanCell(endPeriodRaw));
  const pcNum = Number(cleanCell(options.periodCountRaw));
  let startPeriod = Number.isFinite(spNum) && spNum >= 1 && spNum <= 16 ? Math.trunc(spNum) : null;
  let endPeriod = Number.isFinite(epNum) && epNum >= 1 && epNum <= 16 ? Math.trunc(epNum) : null;

  if (startPeriod !== null && endPeriod === null && Number.isFinite(pcNum) && pcNum >= 1 && pcNum <= 12) {
    endPeriod = Math.min(16, startPeriod + Math.trunc(pcNum) - 1);
  }

  // "0645-0910"
  const compact = timeStr.match(/^(\d{2})(\d{2})-(\d{2})(\d{2})$/);
  if (compact) {
    const startMin = Number(compact[1]) * 60 + Number(compact[2]);
    const endMin = Number(compact[3]) * 60 + Number(compact[4]);
    if (endMin > startMin) {
      return { startMin, endMin, startPeriod, endPeriod, shift: inferShift(startMin, shiftClean) };
    }
  }

  // "06:45-09:10", "7h00-9h30", "7h-9h30", "7:00-9:30"
  const colon = timeStr.match(/^(\d{1,2})(?:[:h](\d{2})?|h)-(\d{1,2})(?:[:h](\d{2})?|h)$/i);
  if (colon) {
    const sh = Number(colon[1]);
    const sm = Number(colon[2] || 0);
    const eh = Number(colon[3]);
    const em = Number(colon[4] || 0);
    const startMin = sh * 60 + sm;
    const endMin = eh * 60 + em;
    if (sh <= 23 && eh <= 23 && sm <= 59 && em <= 59 && endMin > startMin) {
      return { startMin, endMin, startPeriod, endPeriod, shift: inferShift(startMin, shiftClean) };
    }
  }

  // Slot / Ca syntax in rawTime or rawShift (e.g. "Ca 1", "Slot 2", "Kíp 3")
  const slotSource = rawTimeClean || shiftClean;
  const slotMatch = normalizeVi(slotSource).match(/^(?:ca|slot|kip)\s*([1-8])$/);
  if (slotMatch && schedule?.slots) {
    const slotId = Number(slotMatch[1]);
    const bounds = schedule.slots[slotId];
    if (bounds && bounds[1] > bounds[0]) {
      return {
        startMin: bounds[0],
        endMin: bounds[1],
        startPeriod,
        endPeriod,
        shift: inferShift(bounds[0], shiftClean),
      };
    }
  }

  // Pure numeric slot/ca when profile uses slot system or has explicit slots and rawTime is "1".."6"
  if (schedule?.system === 'slot' && schedule.slots && /^[1-6]$/.test(timeStr)) {
    const slotId = Number(timeStr);
    const bounds = schedule.slots[slotId];
    if (bounds && bounds[1] > bounds[0]) {
      return {
        startMin: bounds[0],
        endMin: bounds[1],
        startPeriod: slotId,
        endPeriod: slotId,
        shift: inferShift(bounds[0], shiftClean),
      };
    }
  }

  // Period range embedded inside rawTime (e.g. "1-3", "7->9", "---456-------", "1,2,3", "123")
  if ((startPeriod === null || endPeriod === null) && rawTimeClean) {
    const parsedRange = parsePeriodRangeFromText(rawTimeClean);
    if (parsedRange) {
      startPeriod = parsedRange.start;
      endPeriod = parsedRange.end;
    }
  }

  // Resolve period + optional shift
  if (startPeriod !== null && endPeriod !== null && endPeriod >= startPeriod) {
    const resolved = resolvePeriodBounds(startPeriod, endPeriod, shiftClean, schedule);
    if (resolved) {
      return { ...resolved, startPeriod, endPeriod };
    }
  }

  // Fallback: single startPeriod with no end/count -> 1 period
  if (startPeriod !== null && endPeriod === null) {
    const resolved = resolvePeriodBounds(startPeriod, startPeriod, shiftClean, schedule);
    if (resolved) {
      return { ...resolved, startPeriod, endPeriod: startPeriod };
    }
  }

  return null;
}

export function formatMinutes(totalMin: number): string {
  const clamped = Math.max(0, Math.round(totalMin));
  const h = Math.floor(clamped / 60);
  const m = clamped % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

export function parseDay(raw: unknown): number | null {
  const s = normalizeVi(cleanCell(raw));
  if (!s) return null;
  if (s === 'cn' || s === 'c.n' || s.includes('chu nhat') || s === 'sun' || s === 'sunday' || s === '8') return 8;

  // Vietnamese word forms (check BEFORE English "thu"!)
  if (/^(?:thu\s+)?hai$/.test(s)) return 2;
  if (/^(?:thu\s+)?ba$/.test(s)) return 3;
  if (/^(?:thu\s+)?(?:tu|bon)$/.test(s)) return 4;
  if (/^(?:thu\s+)?nam$/.test(s)) return 5;
  if (/^(?:thu\s+)?sau$/.test(s)) return 6;
  if (/^(?:thu\s+)?bay$/.test(s)) return 7;

  // English weekdays (standalone so Vietnamese "thu 2" never turns into Thursday!)
  if (/^(?:mon|monday)$/.test(s)) return 2;
  if (/^(?:tue|tues|tuesday)$/.test(s)) return 3;
  if (/^(?:wed|wednesday)$/.test(s)) return 4;
  if (/^(?:thu|thur|thurs|thursday)$/.test(s)) return 5;
  if (/^(?:fri|friday)$/.test(s)) return 6;
  if (/^(?:sat|saturday)$/.test(s)) return 7;

  // Vietnamese "Thu 2".."Thu 7", "T2".."T7", or "2".."8"
  const m = s.match(/^(?:thu\s*|t\s*)?([2-8])$/);
  if (m) return Number(m[1]);

  // Fallback: first digit 2..8
  const anyDigit = s.match(/(\d)/);
  if (!anyDigit) return null;
  const d = Number(anyDigit[1]);
  return d >= 2 && d <= 8 ? d : null;
}

/**
 * Parses single or multiple weekdays from a cell (e.g. "2, 5" or "T2/T4/T6" or "Mon/Wed").
 */
export function parseDays(raw: unknown): number[] {
  const s = cleanCell(raw);
  if (!s) return [];
  // Handle day ranges like "2-6", "2-7", "2->CN", "T2-T6"
  const rangeNorm = normalizeVi(s).replace(/->|=>|–|—|den|to/g, '-').replace(/\s+/g, '');
  const rangeMatch = rangeNorm.match(/^(?:thu|t)?([2-8]|cn)-(?:thu|t)?([2-8]|cn)$/);
  if (rangeMatch) {
    const a = rangeMatch[1] === 'cn' ? 8 : Number(rangeMatch[1]);
    const b = rangeMatch[2] === 'cn' ? 8 : Number(rangeMatch[2]);
    if (a >= 2 && a <= 8 && b >= a && b <= 8) {
      const days: number[] = [];
      for (let d = a; d <= b; d++) days.push(d);
      return days;
    }
  }
  const parts = s
    .split(/[,;/|]+/)
    .map((p) => p.trim())
    .filter(Boolean);
  if (parts.length <= 1) {
    const single = parseDay(s);
    return single ? [single] : [];
  }
  const out: number[] = [];
  for (const part of parts) {
    const d = parseDay(part);
    if (d && !out.includes(d)) out.push(d);
  }
  return out;
}

export function parseCredits(raw: unknown): number {
  const s = cleanCell(raw);
  if (!s) return 0;
  const m = s.match(/^(\d+(?:\.\d+)?)/);
  return m ? Number(m[1]) : 0;
}

export function extractBuildingPrefix(roomRaw: unknown): string | null {
  const room = cleanCell(roomRaw);
  if (!room) return null;
  const upper = room.toUpperCase().replace(/[‐‑–—]/g, '-');
  if (upper.includes('ONLINE') || upper.includes('ZOOM') || upper.includes('TEAM')) return null;

  // Special HUST compound building name D3-5-xxx
  const d35 = upper.match(/\b(D3-5)\b/);
  if (d35) return 'D3-5';

  const hyphenIdx = upper.indexOf('-');
  if (hyphenIdx > 0) {
    return upper.slice(0, hyphenIdx).replace(/\s+/g, '');
  }
  const token = upper.split(/\s+/)[0];
  return token ? token : null;
}

export function parseNumber(raw: unknown): number {
  const s = cleanCell(raw);
  if (!s) return 0;
  const n = Number(s);
  return Number.isFinite(n) ? n : 0;
}
