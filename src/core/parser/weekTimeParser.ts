import type { Shift } from '../types';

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

/**
 * Parses HUST week strings into a BigInt bitmask (stored as hex string).
 * Handles standard ranges ("24-31,33-41"), single weeks ("36"),
 * AND Excel-corrupted float strings ("33.340000000000003" -> 33,34; "37.4" -> 37,40).
 */
export function parseWeeksToBitmask(raw: unknown): { maskHex: string; label: string } {
  const s = cleanCell(raw);
  if (!s) return { maskHex: '0', label: '' };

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

  const normalized = s.replace(/[–—]/g, '-').replace(/;/g, ',').replace(/\s+/g, '');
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
      for (let w = lo; w <= hi; w++) setWeek(w);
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

export function parseTimeRange(
  rawTime: unknown,
  startPeriodRaw?: unknown,
  endPeriodRaw?: unknown,
  rawShift?: unknown
): { startMin: number; endMin: number; startPeriod: number | null; endPeriod: number | null; shift: Shift } | null {
  const timeStr = cleanCell(rawTime).replace(/[–—]/g, '-').replace(/\s+/g, '');
  const shiftClean = cleanCell(rawShift);

  const spNum = Number(cleanCell(startPeriodRaw));
  const epNum = Number(cleanCell(endPeriodRaw));
  const startPeriod = Number.isFinite(spNum) && spNum >= 1 && spNum <= 16 ? Math.trunc(spNum) : null;
  const endPeriod = Number.isFinite(epNum) && epNum >= 1 && epNum <= 16 ? Math.trunc(epNum) : null;

  // "0645-0910"
  const compact = timeStr.match(/^(\d{2})(\d{2})-(\d{2})(\d{2})$/);
  if (compact) {
    const startMin = Number(compact[1]) * 60 + Number(compact[2]);
    const endMin = Number(compact[3]) * 60 + Number(compact[4]);
    if (endMin > startMin) {
      return { startMin, endMin, startPeriod, endPeriod, shift: inferShift(startMin, shiftClean) };
    }
  }

  // "06:45-09:10" or "7h00-9h30"
  const colon = timeStr.match(/^(\d{1,2})[:h](\d{2})-(\d{1,2})[:h](\d{2})$/i);
  if (colon) {
    const startMin = Number(colon[1]) * 60 + Number(colon[2]);
    const endMin = Number(colon[3]) * 60 + Number(colon[4]);
    if (endMin > startMin) {
      return { startMin, endMin, startPeriod, endPeriod, shift: inferShift(startMin, shiftClean) };
    }
  }

  // Fallback to period + shift
  if (startPeriod !== null && endPeriod !== null) {
    const sh = normalizeVi(shiftClean);
    if (sh.includes('chieu')) {
      const sMin = AFTERNOON_START[startPeriod] ?? (750 + (startPeriod - 1) * 50);
      const eMin = AFTERNOON_END[endPeriod] ?? (sMin + 50);
      if (eMin > sMin) return { startMin: sMin, endMin: eMin, startPeriod, endPeriod, shift: 'afternoon' };
    } else if (sh.includes('toi')) {
      const sMin = 1065 + (startPeriod - 1) * 50; // 17:45
      const eMin = 1065 + endPeriod * 50;
      if (eMin > sMin) return { startMin: sMin, endMin: eMin, startPeriod, endPeriod, shift: 'evening' };
    } else {
      const sMin = MORNING_START[startPeriod] ?? (405 + (startPeriod - 1) * 50);
      const eMin = MORNING_END[endPeriod] ?? (sMin + 50);
      if (eMin > sMin) return { startMin: sMin, endMin: eMin, startPeriod, endPeriod, shift: inferShift(sMin, shiftClean) };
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
  if (s === 'cn' || s.includes('chu nhat') || s === '8') return 8;
  const m = s.match(/(\d)/);
  if (!m) return null;
  const d = Number(m[1]);
  return d >= 2 && d <= 8 ? d : null;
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
