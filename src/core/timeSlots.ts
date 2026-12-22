import type { Session, TimeMatrix } from './types';

export const SLOT_RANGES: Record<number, [number, number]> = {
  1: [0, 555], // K1 06:45 - 09:15
  2: [555, 720], // K2 09:15 - 12:00
  3: [720, 900], // K3 12:00 - 15:00
  4: [900, 1060], // K4 15:00 - 17:40
  5: [1060, 1440], // Evening >= 17:40
};

export const REGULAR_MIN_WEEKS = 6;
export const CONSECUTIVE_GAP_MAX_MIN = 15;

export function sessionPeriodsCount(s: {
  startPeriod: number | null;
  endPeriod: number | null;
  startMin: number;
  endMin: number;
}): number {
  if (
    s.startPeriod !== null &&
    s.endPeriod !== null &&
    s.startPeriod >= 1 &&
    s.startPeriod <= 16 &&
    s.endPeriod >= s.startPeriod &&
    s.endPeriod <= 16
  ) {
    return s.endPeriod - s.startPeriod + 1;
  }
  return Math.max(1, Math.round((s.endMin - s.startMin) / 50));
}

// Week masks repeat a lot, so cache parsed BigInt values and popcounts.
const maskCache = new Map<string, bigint>();
const popcountCache = new Map<string, number>();

export function parseWeekMask(hex: string): bigint {
  const key = hex || '0';
  let v = maskCache.get(key);
  if (v === undefined) {
    v = BigInt('0x' + key);
    maskCache.set(key, v);
  }
  return v;
}

export function countWeekBits(hex: string): number {
  const key = hex || '0';
  let c = popcountCache.get(key);
  if (c !== undefined) return c;
  let m = parseWeekMask(key);
  c = 0;
  while (m !== 0n) {
    m &= m - 1n;
    c++;
  }
  popcountCache.set(key, c);
  return c;
}

/**
 * A session is "regular" if its week mask is unknown/empty or spans at least REGULAR_MIN_WEEKS weeks.
 */
export function isRegularWeekMask(weeksMask: string): boolean {
  const m = parseWeekMask(weeksMask);
  if (m === 0n) return true;
  return countWeekBits(weeksMask) >= REGULAR_MIN_WEEKS;
}

export function isRegularSession(s: Pick<Session, 'weeksMask'>): boolean {
  return isRegularWeekMask(s.weeksMask);
}

/**
 * All slot ids (1..5) that a session overlaps with.
 */
export function sessionSlots(
  s: Pick<Session, 'startMin' | 'endMin'>,
  slotRanges: Record<number, [number, number]> = SLOT_RANGES
): number[] {
  const slots: number[] = [];
  for (let k = 1; k <= 5; k++) {
    const range = slotRanges[k] || SLOT_RANGES[k];
    if (s.startMin < range[1] && s.endMin > range[0]) slots.push(k);
  }
  return slots;
}

/**
 * Soft matrix value of a single session:
 * - If any overlapping cell is -1 (avoid), returns -1.
 * - Else if any overlapping cell is 1 (prefer), returns 1.
 * - Else returns 0.
 */
export function sessionMatrixValue(
  s: Pick<Session, 'day' | 'startMin' | 'endMin'>,
  matrix?: TimeMatrix,
  slotRanges: Record<number, [number, number]> = SLOT_RANGES
): -1 | 0 | 1 {
  if (!matrix) return 0;
  let hasPrefer = false;
  for (let k = 1; k <= 5; k++) {
    const range = slotRanges[k] || SLOT_RANGES[k];
    if (!(s.startMin < range[1] && s.endMin > range[0])) continue;
    const cell = matrix[`${s.day}-${k}`];
    if (cell === -1) return -1;
    if (cell === 1) hasPrefer = true;
  }
  return hasPrefer ? 1 : 0;
}

export function hasSoftMatrixCells(matrix?: TimeMatrix): boolean {
  if (!matrix) return false;
  for (const v of Object.values(matrix)) {
    if (v === -1 || v === 1) return true;
  }
  return false;
}

export function analyzeMatrixSoftModes(matrix?: TimeMatrix): { hasAvoid: boolean; hasPrefer: boolean } {
  let hasAvoid = false;
  let hasPrefer = false;
  if (!matrix) return { hasAvoid, hasPrefer };
  for (const v of Object.values(matrix)) {
    if (v === -1) hasAvoid = true;
    else if (v === 1) hasPrefer = true;
    if (hasAvoid && hasPrefer) break;
  }
  return { hasAvoid, hasPrefer };
}

export function hasBlockedMatrixCells(matrix?: TimeMatrix): boolean {
  if (!matrix) return false;
  for (const v of Object.values(matrix)) {
    if (v === 'block') return true;
  }
  return false;
}

export interface CompactSession {
  startMin: number;
  endMin: number;
  lo: number;
  hi: number;
  unknown: boolean;
  periods: number;
  regular: boolean;
}

const compactCache = new WeakMap<Session, CompactSession>();
export function compactSession(s: Session): CompactSession {
  let v = compactCache.get(s);
  if (!v) {
    const m = parseWeekMask(s.weeksMask);
    v = {
      startMin: s.startMin,
      endMin: s.endMin,
      lo: Number(m & 0xffffffffn),
      hi: Number((m >> 32n) & 0xffffffffn),
      unknown: m === 0n,
      periods: sessionPeriodsCount(s),
      regular: m === 0n || countWeekBits(s.weeksMask) >= REGULAR_MIN_WEEKS,
    };
    compactCache.set(s, v);
  }
  return v;
}

/**
 * Peak periods on a single day across any single week (1..62) using fast 32-bit halves.
 */
export function peakPeriodsOfCompact(list: CompactSession[]): number {
  if (list.length === 0) return 0;
  if (list.length === 1) return list[0].periods;

  let anyKnown = false;
  let unionLo = 0;
  let unionHi = 0;
  let always = 0;
  const known: CompactSession[] = [];
  for (let i = 0; i < list.length; i++) {
    const w = list[i];
    if (w.unknown) {
      always += w.periods;
    } else {
      anyKnown = true;
      unionLo |= w.lo;
      unionHi |= w.hi;
      known.push(w);
    }
  }

  if (!anyKnown) {
    const seen = new Set<string>();
    let sum = 0;
    for (let i = 0; i < list.length; i++) {
      const s = list[i];
      const k = `${s.startMin}-${s.endMin}`;
      if (seen.has(k)) continue;
      seen.add(k);
      sum += s.periods;
    }
    return sum;
  }

  let peak = always;
  for (let week = 1; week <= 62; week++) {
    const inUnion = week < 32 ? (unionLo >>> week) & 1 : (unionHi >>> (week - 32)) & 1;
    if (!inUnion) continue;
    let load = always;
    for (let i = 0; i < known.length; i++) {
      const w = known[i];
      if ((week < 32 ? (w.lo >>> week) & 1 : (w.hi >>> (week - 32)) & 1) !== 0) load += w.periods;
    }
    if (load > peak) peak = load;
  }
  return peak;
}

/**
 * Classifies active days into orphanDays (has regular sessions with peak regular periods <= orphanMaxPeriods)
 * and rareDays (only has non-regular sessions, e.g., short labs).
 */
export function classifyOrphanAndRareDaysFromCompact(
  byDay: CompactSession[][],
  orphanMaxPeriods: number
): { orphanDays: number[]; rareDays: number[] } {
  const orphanDays: number[] = [];
  const rareDays: number[] = [];
  for (let d = 0; d < byDay.length; d++) {
    const list = byDay[d];
    if (!list || list.length === 0) continue;
    const regular: CompactSession[] = [];
    for (let i = 0; i < list.length; i++) {
      if (list[i].regular) regular.push(list[i]);
    }
    if (regular.length === 0) {
      rareDays.push(d);
    } else if (peakPeriodsOfCompact(regular) <= orphanMaxPeriods) {
      orphanDays.push(d);
    }
  }
  return { orphanDays, rareDays };
}

export function classifyOrphanAndRareDays(
  sessionsByDay: Session[][],
  orphanMaxPeriods: number
): { orphanDays: number[]; rareDays: number[] } {
  const compactByDay: CompactSession[][] = [];
  for (let d = 0; d < sessionsByDay.length; d++) {
    const list = sessionsByDay[d];
    if (!list || list.length === 0) continue;
    compactByDay[d] = list.map(compactSession);
  }
  return classifyOrphanAndRareDaysFromCompact(compactByDay, orphanMaxPeriods);
}

function maxChainInSorted(sorted: CompactSession[]): number {
  if (sorted.length === 0) return 0;
  let maxChain = sorted[0].periods;
  let curChain = sorted[0].periods;
  let curEnd = sorted[0].endMin;
  for (let i = 1; i < sorted.length; i++) {
    const s = sorted[i];
    const gap = s.startMin - curEnd;
    if (gap >= 0 && gap <= CONSECUTIVE_GAP_MAX_MIN) {
      curChain += s.periods;
      curEnd = Math.max(curEnd, s.endMin);
    } else if (gap < 0) {
      // Overlapping sessions (should not happen in valid timetables); keep the longer end
      if (s.endMin > curEnd) curEnd = s.endMin;
      curChain = Math.max(curChain, s.periods);
    } else {
      curChain = s.periods;
      curEnd = s.endMin;
    }
    if (curChain > maxChain) maxChain = curChain;
  }
  return maxChain;
}

/**
 * Strictly monotonic max consecutive periods across all days and individual active weeks (1..62).
 * Two sessions in the same day and overlapping week with gap <= 15 minutes are merged into one chain.
 */
export function computeMaxConsecutivePeriodsFromCompact(byDay: CompactSession[][]): number {
  let maxAll = 0;
  for (let d = 0; d < byDay.length; d++) {
    const list = byDay[d];
    if (!list || list.length === 0) continue;
    if (list.length === 1) {
      if (list[0].periods > maxAll) maxAll = list[0].periods;
      continue;
    }

    let anyKnown = false;
    let unionLo = 0;
    let unionHi = 0;
    let totalPeriods = 0;
    let maxSingle = 0;
    let hasUnknown = false;
    for (let i = 0; i < list.length; i++) {
      const s = list[i];
      totalPeriods += s.periods;
      if (s.periods > maxSingle) maxSingle = s.periods;
      if (s.unknown) {
        hasUnknown = true;
      } else {
        anyKnown = true;
        unionLo |= s.lo;
        unionHi |= s.hi;
      }
    }

    if (maxSingle > maxAll) maxAll = maxSingle;
    // Fast skip: even if every session merged into one chain, it cannot beat maxAll.
    if (totalPeriods <= maxAll) continue;

    // Sort once per day instead of inside each week iteration.
    const sorted = list.slice().sort((a, b) => a.startMin - b.startMin);

    if (!anyKnown) {
      const seen = new Set<string>();
      const uniq: CompactSession[] = [];
      for (let i = 0; i < sorted.length; i++) {
        const s = sorted[i];
        const k = `${s.startMin}-${s.endMin}`;
        if (seen.has(k)) continue;
        seen.add(k);
        uniq.push(s);
      }
      const m = maxChainInSorted(uniq);
      if (m > maxAll) maxAll = m;
      continue;
    }

    // Check if any two distinct sessions could possibly chain at all (gap <= 15m).
    let canChain = false;
    for (let i = 0; i < sorted.length && !canChain; i++) {
      const a = sorted[i];
      for (let j = i + 1; j < sorted.length; j++) {
        const b = sorted[j];
        if (b.startMin - a.endMin > CONSECUTIVE_GAP_MAX_MIN) break;
        const weeksHit = a.unknown || b.unknown || (a.lo & b.lo) !== 0 || (a.hi & b.hi) !== 0;
        if (weeksHit) {
          canChain = true;
          break;
        }
      }
    }
    if (!canChain) continue;

    // Only scan active weeks in [lo..hi]
    const weekItems: CompactSession[] = [];
    for (let week = 1; week < 32 && unionLo !== 0; week++) {
      if (((unionLo >>> week) & 1) === 0) continue;
      weekItems.length = 0;
      let sumP = 0;
      for (let i = 0; i < sorted.length; i++) {
        const s = sorted[i];
        if (s.unknown || ((s.lo >>> week) & 1) !== 0) {
          weekItems.push(s);
          sumP += s.periods;
        }
      }
      if (sumP <= maxAll || weekItems.length < 2) continue;
      const m = maxChainInSorted(weekItems);
      if (m > maxAll) maxAll = m;
    }
    for (let week = 32; week <= 62 && unionHi !== 0; week++) {
      if (((unionHi >>> (week - 32)) & 1) === 0) continue;
      weekItems.length = 0;
      let sumP = 0;
      for (let i = 0; i < sorted.length; i++) {
        const s = sorted[i];
        if (s.unknown || ((s.hi >>> (week - 32)) & 1) !== 0) {
          weekItems.push(s);
          sumP += s.periods;
        }
      }
      if (sumP <= maxAll || weekItems.length < 2) continue;
      const m = maxChainInSorted(weekItems);
      if (m > maxAll) maxAll = m;
    }

    if (hasUnknown && maxAll < totalPeriods) {
      const always: CompactSession[] = [];
      for (let i = 0; i < sorted.length; i++) if (sorted[i].unknown) always.push(sorted[i]);
      const m = maxChainInSorted(always);
      if (m > maxAll) maxAll = m;
    }
  }
  return maxAll;
}

export function computeMaxConsecutivePeriods(sessionsByDay: Session[][]): number {
  const compactByDay: CompactSession[][] = [];
  for (let d = 0; d < sessionsByDay.length; d++) {
    const list = sessionsByDay[d];
    if (!list || list.length === 0) continue;
    compactByDay[d] = list.map(compactSession);
  }
  return computeMaxConsecutivePeriodsFromCompact(compactByDay);
}

/**
 * Converts legacy halfDayOff / detailBusy / useDetailBusy state into a TimeMatrix.
 */
export function halfDayOffToMatrix(
  halfDayOff: string[] = [],
  detailBusy: string[] = [],
  useDetailBusy = false
): TimeMatrix {
  const matrix: TimeMatrix = {};
  if (useDetailBusy) {
    for (const key of detailBusy) {
      const [dStr, kStr] = key.split('-');
      const d = Number(dStr);
      const k = Number(kStr);
      if (d >= 2 && d <= 7 && k >= 1 && k <= 5) {
        matrix[`${d}-${k}`] = 'block';
      }
    }
  } else {
    for (const key of halfDayOff) {
      const [dStr, half] = key.split('-');
      const d = Number(dStr);
      if (!(d >= 2 && d <= 7)) continue;
      if (half === 'am') {
        matrix[`${d}-1`] = 'block';
        matrix[`${d}-2`] = 'block';
      } else if (half === 'pm') {
        matrix[`${d}-3`] = 'block';
        matrix[`${d}-4`] = 'block';
        matrix[`${d}-5`] = 'block';
      }
    }
  }
  return matrix;
}
