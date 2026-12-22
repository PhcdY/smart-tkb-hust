import type {
  HardConstraints,
  RankedSchedule,
  ScheduleMetrics,
  ScheduleUnit,
  SchoolScheduleMeta,
  ScoreBreakdown,
  Session,
  SortCriterionKey,
  SortMode,
  SortPreset,
  SortWeights,
  TimeMatrix,
} from '../types';
import { formatMinutes } from '../parser/weekTimeParser';
import { HUST_SCHEDULE_META } from '../schoolMeta';
import {
  analyzeMatrixSoftModes,
  classifyOrphanAndRareDaysFromCompact,
  compactSession,
  computeMaxConsecutivePeriodsFromCompact,
  hasSoftMatrixCells,
  peakPeriodsOfCompact,
  sessionMatrixValue,
  sessionPeriodsCount,
  SLOT_RANGES,
  type CompactSession,
} from '../timeSlots';

export { SLOT_RANGES };

export type WeightLevel = 0 | 30 | 65 | 100;
export const WEIGHT_LEVELS: ReadonlyArray<{ value: WeightLevel; label: string }> = [
  { value: 0, label: 'Kệ' },
  { value: 30, label: 'Hơi' },
  { value: 65, label: 'Quan trọng' },
  { value: 100, label: 'Rất quan trọng' },
];

export function levelOf(weight: number): WeightLevel {
  const w = Number(weight || 0);
  if (w < 15) return 0;
  if (w < 48) return 30;
  if (w < 83) return 65;
  return 100;
}

export type SortGroup = 'time' | 'health' | 'other';
export interface SortCriterionDef {
  key: SortCriterionKey;
  group: SortGroup;
  label: string;
  desc: string;
  measure: (m: ScheduleMetrics, c?: HardConstraints) => string;
}

const fmtDays = (days: number[]) => days.map((d) => (d === 8 ? 'CN' : `T${d}`)).join(', ');
const fmtHours = (mins: number) => {
  const h = mins / 60;
  const rounded = h % 1 === 0 ? String(h) : h.toFixed(1).replace('.', ',');
  return `${rounded} giờ`;
};
const fmtFreeDays = (activeDays: number[]) => {
  const free = [2, 3, 4, 5, 6, 7].filter((d) => !activeDays.includes(d));
  return free.length > 0 ? `nghỉ ${fmtDays(free)}` : 'đi đủ T2–T7';
};

export function getSortCriteria(schoolMeta: SchoolScheduleMeta = HUST_SCHEDULE_META): SortCriterionDef[] {
  const earlyLabel = schoolMeta.earlySlotLabel;
  const earlyTime = formatMinutes(schoolMeta.earlyStartMin);
  return [
  // Giờ giấc
  {
    key: 'sleepIn',
    group: 'time',
    label: `Né ${earlyLabel} (${earlyTime})`,
    desc: 'Ít buổi phải dậy sớm',
    measure: (m) => (m.kip1Count > 0 ? `${m.kip1Count} buổi ${earlyLabel}` : 'Không có'),
  },
  {
    key: 'finishEarly',
    group: 'time',
    label: 'Về sớm',
    desc: 'Học xong sớm trong ngày',
    measure: (m) => (m.latestEndMin > 0 ? `Muộn nhất ${formatMinutes(m.latestEndMin)}` : 'Chưa có lịch'),
  },
  {
    key: 'preferAfternoon',
    group: 'time',
    label: 'Học chiều',
    desc: 'Để trống buổi sáng',
    measure: (m) => (m.totalSessions > 0 ? `${m.afternoonCount}/${m.totalSessions} ca buổi chiều` : 'Chưa có lịch'),
  },
  {
    key: 'timeMatrix',
    group: 'time',
    label: 'Khớp lịch rảnh',
    desc: 'Theo ô Né/Thích bạn tô ở Bước 1',
    measure: (m, c) => {
      if (c && !hasSoftMatrixCells(c.timeMatrix)) return 'Chưa tô ô Né/Thích';
      if (m.matrixHits.avoid === 0 && m.matrixHits.prefer === 0) return 'Không chạm ô Né/Thích';
      const parts: string[] = [];
      if (m.matrixHits.avoid > 0) parts.push(`${m.matrixHits.avoid} ca ô né`);
      if (m.matrixHits.prefer > 0) parts.push(`${m.matrixHits.prefer} ca ô thích`);
      return parts.join(' · ');
    },
  },
  // Sức khỏe & đi lại
  {
    key: 'fewDays',
    group: 'health',
    label: 'Ít ngày lên trường',
    desc: 'Dồn lịch vào ít ngày',
    measure: (m) => `${m.days} ngày (${fmtFreeDays(m.activeDays)})`,
  },
  {
    key: 'noOrphanDays',
    group: 'health',
    label: 'Không có ngày học lẻ',
    desc: 'Không lên trường chỉ để học 1 buổi',
    measure: (m) => (m.orphanDays.length > 0 ? `${m.orphanDays.length} ngày lẻ (${fmtDays(m.orphanDays)})` : 'Không có'),
  },
  {
    key: 'minGaps',
    group: 'health',
    label: 'Ít giờ chờ giữa ca',
    desc: 'Không phải ngồi chờ lâu',
    measure: (m) => (m.totalGapMin > 0 ? `Chờ tổng ${fmtHours(m.totalGapMin)}/tuần` : 'Không chờ'),
  },
  {
    key: 'lunchBreak',
    group: 'health',
    label: 'Đủ nghỉ trưa',
    desc: `Có ít nhất ${schoolMeta.lunchMinGapMin} phút ăn trưa`,
    measure: (m) => (m.hasLunchIssue ? 'Có ngày sát giờ trưa' : 'Đủ'),
  },
  {
    key: 'balancedDays',
    group: 'health',
    label: 'Chia đều các ngày',
    desc: 'Không có ngày quá nặng',
    measure: (m) => {
      const maxP = Math.max(0, ...m.activeDays.map((d) => m.dailyPeriods[d] || 0));
      return `Ngày nặng nhất ${maxP} tiết`;
    },
  },
  {
    key: 'noMarathon',
    group: 'health',
    label: 'Không học dồn',
    desc: 'Không học liền quá 6 tiết',
    measure: (m) => `Liền nhất ${m.maxConsecutivePeriods} tiết`,
  },
  // Khác
  {
    key: 'friendMatch',
    group: 'other',
    label: 'Học cùng bạn',
    desc: 'Trùng lớp với mã bạn nhập',
    measure: (m) => (m.friendTotal > 0 ? `Trùng ${m.friendMatches}/${m.friendTotal} lớp` : 'Chưa nhập mã bạn'),
  },
  {
    key: 'minBuildingSwitch',
    group: 'other',
    label: 'Ít chạy đổi tòa',
    desc: 'Hai ca liền nhau cùng tòa',
    measure: (m) => (m.buildingSwitches > 0 ? `${m.buildingSwitches} lần đổi tòa` : 'Không đổi tòa'),
  },
  {
    key: 'easyRegister',
    group: 'other',
    label: 'Lớp dễ đăng ký',
    desc: 'Lớp còn nhiều chỗ trống',
    measure: (m) => `Trung bình còn ${m.openSlotAvgPct}% chỗ`,
  },
  ];
}

export const SORT_CRITERIA: SortCriterionDef[] = getSortCriteria(HUST_SCHEDULE_META);

export const SORT_PRESETS: SortPreset[] = [
  {
    id: 'balanced',
    label: 'Cân bằng',
    weights: {
      fewDays: 65,
      sleepIn: 65,
      finishEarly: 65,
      preferAfternoon: 0,
      minGaps: 65,
      lunchBreak: 100,
      balancedDays: 65,
      friendMatch: 65,
      minBuildingSwitch: 65,
      easyRegister: 30,
      timeMatrix: 100,
      noOrphanDays: 65,
      noMarathon: 30,
    },
  },
  {
    id: 'sleepin',
    label: 'Ngủ nướng',
    weights: {
      fewDays: 30,
      sleepIn: 100,
      finishEarly: 0,
      preferAfternoon: 65,
      minGaps: 65,
      lunchBreak: 65,
      balancedDays: 65,
      friendMatch: 65,
      minBuildingSwitch: 65,
      easyRegister: 30,
      timeMatrix: 100,
      noOrphanDays: 65,
      noMarathon: 30,
    },
  },
  {
    id: 'fewdays',
    label: 'Ít ngày',
    weights: {
      fewDays: 100,
      sleepIn: 30,
      finishEarly: 30,
      preferAfternoon: 0,
      minGaps: 100,
      lunchBreak: 65,
      balancedDays: 0,
      friendMatch: 65,
      minBuildingSwitch: 30,
      easyRegister: 30,
      timeMatrix: 100,
      noOrphanDays: 100,
      noMarathon: 30,
    },
  },
  {
    id: 'early',
    label: 'Về sớm',
    weights: {
      fewDays: 65,
      sleepIn: 0,
      finishEarly: 100,
      preferAfternoon: 0,
      minGaps: 65,
      lunchBreak: 100,
      balancedDays: 65,
      friendMatch: 65,
      minBuildingSwitch: 65,
      easyRegister: 30,
      timeMatrix: 100,
      noOrphanDays: 65,
      noMarathon: 30,
    },
  },
  {
    id: 'afternoon',
    label: 'Học chiều',
    weights: {
      fewDays: 30,
      sleepIn: 100,
      finishEarly: 0,
      preferAfternoon: 100,
      minGaps: 65,
      lunchBreak: 65,
      balancedDays: 65,
      friendMatch: 65,
      minBuildingSwitch: 65,
      easyRegister: 30,
      timeMatrix: 100,
      noOrphanDays: 65,
      noMarathon: 30,
    },
  },
  {
    id: 'gentle',
    label: 'Nhẹ nhàng',
    weights: {
      fewDays: 0,
      sleepIn: 65,
      finishEarly: 65,
      preferAfternoon: 30,
      minGaps: 100,
      lunchBreak: 100,
      balancedDays: 100,
      friendMatch: 65,
      minBuildingSwitch: 100,
      easyRegister: 30,
      timeMatrix: 100,
      noOrphanDays: 65,
      noMarathon: 100,
    },
  },
  {
    id: 'friend',
    label: 'Học cùng bạn',
    weights: {
      fewDays: 65,
      sleepIn: 65,
      finishEarly: 30,
      preferAfternoon: 0,
      minGaps: 65,
      lunchBreak: 65,
      balancedDays: 65,
      friendMatch: 100,
      minBuildingSwitch: 65,
      easyRegister: 30,
      timeMatrix: 100,
      noOrphanDays: 65,
      noMarathon: 30,
    },
  },
  {
    id: 'easyreg',
    label: 'Dễ đăng ký',
    weights: {
      fewDays: 30,
      sleepIn: 65,
      finishEarly: 30,
      preferAfternoon: 0,
      minGaps: 65,
      lunchBreak: 65,
      balancedDays: 65,
      friendMatch: 65,
      minBuildingSwitch: 65,
      easyRegister: 100,
      timeMatrix: 100,
      noOrphanDays: 65,
      noMarathon: 30,
    },
  },
];

export function fillMissingWeights(partial?: Partial<SortWeights>): SortWeights {
  return {
    fewDays: partial?.fewDays ?? 0,
    sleepIn: partial?.sleepIn ?? 0,
    finishEarly: partial?.finishEarly ?? 0,
    preferAfternoon: partial?.preferAfternoon ?? 0,
    minGaps: partial?.minGaps ?? 0,
    lunchBreak: partial?.lunchBreak ?? 0,
    balancedDays: partial?.balancedDays ?? 0,
    friendMatch: partial?.friendMatch ?? 0,
    minBuildingSwitch: partial?.minBuildingSwitch ?? 0,
    easyRegister: partial?.easyRegister ?? 0,
    timeMatrix: partial?.timeMatrix ?? 0,
    noOrphanDays: partial?.noOrphanDays ?? 0,
    noMarathon: partial?.noMarathon ?? 0,
  };
}

function clampScore(v: number): number {
  return Math.max(0, Math.min(100, Math.round(v)));
}

export function sessionPeriods(s: Session): number {
  return sessionPeriodsCount(s);
}

// Week masks repeat a lot, so parse each hex string once.
const maskCache = new Map<string, bigint>();
function parseMask(hex: string): bigint {
  let v = maskCache.get(hex);
  if (v === undefined) {
    v = BigInt('0x' + (hex || '0'));
    maskCache.set(hex, v);
  }
  return v;
}

function weeksOverlap(maskHexA: string, maskHexB: string): boolean {
  if (maskHexA === '0' || maskHexB === '0') return true;
  return (parseMask(maskHexA) & parseMask(maskHexB)) !== 0n;
}

export interface WeekPeriodSession {
  startMin: number;
  endMin: number;
  weeksMask: bigint;
  periods: number;
}

/**
 * Computes the maximum number of periods scheduled on a single day in ANY single week (1..62).
 * Prevents alternating-week LT/BT or multi-week TN lab sessions from summing unrealistically.
 */
export function computePeakDailyPeriods(sessions: WeekPeriodSession[]): number {
  if (sessions.length === 0) return 0;
  if (sessions.length === 1) return sessions[0].periods;

  let anyWeekKnown = false;
  let unionMask = 0n;
  for (let i = 0; i < sessions.length; i++) {
    const m = sessions[i].weeksMask;
    if (m !== 0n) {
      anyWeekKnown = true;
      unionMask |= m;
    }
  }

  if (!anyWeekKnown) {
    // Fallback: deduplicate identical time slots
    const seen = new Set<string>();
    let sum = 0;
    for (const s of sessions) {
      const k = `${s.startMin}-${s.endMin}`;
      if (seen.has(k)) continue;
      seen.add(k);
      sum += s.periods;
    }
    return sum;
  }

  // Always-included sessions (unknown week mask)
  let alwaysPeriods = 0;
  const known: WeekPeriodSession[] = [];
  for (const s of sessions) {
    if (s.weeksMask === 0n) alwaysPeriods += s.periods;
    else known.push(s);
  }

  let peak = alwaysPeriods;
  let w = 1;
  let bit = 2n; // 1n << 1n
  while (bit <= unionMask && w <= 62) {
    if ((unionMask & bit) !== 0n) {
      let load = alwaysPeriods;
      for (let i = 0; i < known.length; i++) {
        if ((known[i].weeksMask & bit) !== 0n) load += known[i].periods;
      }
      if (load > peak) peak = load;
    }
    w++;
    bit <<= 1n;
  }

  return peak;
}

export interface EvaluateOptions {
  lite?: boolean;
  timeMatrix?: TimeMatrix;
  orphanMaxPeriods?: number;
  schoolMeta?: SchoolScheduleMeta;
}

/**
 * Scores one schedule. With `lite`, metrics.allClassIds is left empty: the solver scores many schedules
 * that are thrown away and only fills it in for the ones it keeps.
 */
export function evaluateSchedule(
  units: ScheduleUnit[],
  friendClassIds: string[],
  opts: boolean | EvaluateOptions = false
): { metrics: ScheduleMetrics; breakdown: ScoreBreakdown } {
  const lite = typeof opts === 'boolean' ? opts : Boolean(opts.lite);
  const timeMatrix = typeof opts === 'boolean' ? undefined : opts.timeMatrix;
  const orphanMaxPeriods = typeof opts === 'boolean' ? 3 : (opts.orphanMaxPeriods ?? 3);
  const meta = (typeof opts === 'boolean' ? undefined : opts.schoolMeta) ?? HUST_SCHEDULE_META;
  const { hasAvoid, hasPrefer } = analyzeMatrixSoftModes(timeMatrix);
  const hasSoftMatrix = hasAvoid || hasPrefer;

  // Indexed by day number (2..8); a sparse array is much cheaper than a Map here.
  const byDay: Session[][] = [];
  const compactByDay: CompactSession[][] = [];
  const dailyPeriods: Record<number, number> = { 2: 0, 3: 0, 4: 0, 5: 0, 6: 0, 7: 0 };
  const allClassIdsSet = lite ? null : new Set<string>();
  const seenCourseCredits: string[] = [];

  let totalCredits = 0;
  let totalSessions = 0;
  let kip1Count = 0;
  let startMinSum = 0;
  let afternoonCount = 0;
  let latestEndMin = 0;
  let openPctSum = 0;
  let openPctCount = 0;
  let matrixAvoid = 0;
  let matrixPrefer = 0;

  for (const u of units) {
    if (allClassIdsSet) for (const cid of u.classIds) allClassIdsSet.add(cid);
    if (!seenCourseCredits.includes(u.courseCode)) {
      seenCourseCredits.push(u.courseCode);
      totalCredits += u.credits;
    }
    if (u.maxEnroll > 0) {
      const pct = Math.max(0, Math.min(100, ((u.maxEnroll - u.enrolled) / u.maxEnroll) * 100));
      openPctSum += pct;
      openPctCount++;
    }

    for (const s of u.sessions) {
      totalSessions++;
      if (s.startMin <= meta.earlyCutoffMin) kip1Count++;
      startMinSum += s.startMin;
      if (s.shift === 'afternoon' || s.shift === 'evening') afternoonCount++;
      if (s.endMin > latestEndMin) latestEndMin = s.endMin;

      if (hasSoftMatrix) {
        const mv = sessionMatrixValue(s, timeMatrix, meta.slotRanges);
        if (mv === -1) matrixAvoid++;
        else if (mv === 1) matrixPrefer++;
      }

      (byDay[s.day] ??= []).push(s);
      (compactByDay[s.day] ??= []).push(compactSession(s));
    }
  }

  const activeDays: number[] = [];
  for (let d = 0; d < byDay.length; d++) if (byDay[d]) activeDays.push(d);
  const days = activeDays.length;

  for (const day of activeDays) {
    dailyPeriods[day] = peakPeriodsOfCompact(compactByDay[day]);
  }

  const { orphanDays, rareDays } = classifyOrphanAndRareDaysFromCompact(compactByDay, orphanMaxPeriods);
  const maxConsecutivePeriods = computeMaxConsecutivePeriodsFromCompact(compactByDay);

  let totalGapMin = 0;
  let tightLunchCount = 0;
  let buildingSwitches = 0;
  let tightSwitches = 0;

  for (const day of activeDays) {
    const sessions = byDay[day].slice().sort((a, b) => a.startMin - b.startMin);
    for (let i = 0; i < sessions.length - 1; i++) {
      const a = sessions[i];
      const b = sessions[i + 1];
      if (!weeksOverlap(a.weeksMask, b.weeksMask)) continue;

      const gap = b.startMin - a.endMin;
      if (gap < 0) continue;

      // Check lunch transition using per-school morning/afternoon bounds
      const [mFloor, mCeil, aFloor, aCeil] = meta.lunchCrossBounds;
      const isLunchCross = a.endMin >= mFloor && a.endMin <= mCeil && b.startMin >= aFloor && b.startMin <= aCeil;
      if (isLunchCross) {
        if (gap < meta.lunchMinGapMin) tightLunchCount++;
        if (gap > 90) totalGapMin += gap - 60;
      } else if (gap > 20) {
        totalGapMin += gap;
      }

      // Building prefix switch (no campus graph needed)
      if (a.building && b.building && a.building !== b.building) {
        buildingSwitches++;
        if (gap < 25) tightSwitches++;
      }
    }
  }

  // Friend match
  const cleanFriends = friendClassIds.map((id) => id.trim()).filter(Boolean);
  let friendMatches = 0;
  if (cleanFriends.length > 0) {
    for (const fid of cleanFriends) {
      if (allClassIdsSet ? allClassIdsSet.has(fid) : units.some((u) => u.classIds.includes(fid))) friendMatches++;
    }
  }

  // Daily load variance (for balancedDays)
  const dayLoads = activeDays.map((d) => dailyPeriods[d] || 0);
  const maxLoad = dayLoads.length ? Math.max(...dayLoads) : 0;
  const minLoad = dayLoads.length ? Math.min(...dayLoads) : 0;
  const loadSpread = maxLoad - minLoad;

  // Scores [0..100]
  const fewDays = days <= 1 ? 100 : clampScore(100 - (days - 2) * 18);
  const avgStart = totalSessions ? startMinSum / totalSessions : 540;
  const sleepIn = clampScore(100 - kip1Count * 24 + Math.max(0, (avgStart - 540) / 10));
  const morningRef = meta.lunchWindow[0];
  const finishSpan = Math.max(180, meta.afternoonEndMin - morningRef);
  const finishEarly = clampScore(100 - (Math.max(0, latestEndMin - morningRef) / finishSpan) * 45 - (afternoonCount / Math.max(1, totalSessions)) * 55);
  const preferAfternoon = clampScore((afternoonCount / Math.max(1, totalSessions)) * 100);
  const minGaps = clampScore(100 - (totalGapMin / 60) * 18);
  const lunchBreak = clampScore(100 - tightLunchCount * 45);
  const balancedDays = clampScore(100 - loadSpread * 11 - Math.max(0, maxLoad - 7) * 8);
  const friendMatch = cleanFriends.length > 0 ? clampScore((friendMatches / cleanFriends.length) * 100) : 50;
  const minBuildingSwitch = clampScore(100 - buildingSwitches * 10 - tightSwitches * 18);
  const openSlotAvgPct = openPctCount ? Math.round(openPctSum / openPctCount) : 50;
  const easyRegister = clampScore(openSlotAvgPct);
  let timeMatrixScore = 50;
  if (hasAvoid && !hasPrefer) {
    timeMatrixScore = clampScore(100 - matrixAvoid * 30);
  } else if (!hasAvoid && hasPrefer) {
    timeMatrixScore = clampScore(30 + matrixPrefer * 20);
  } else if (hasAvoid && hasPrefer) {
    timeMatrixScore = clampScore(70 - matrixAvoid * 25 + matrixPrefer * 15);
  }
  const noOrphanDays = clampScore(100 - 35 * orphanDays.length);
  const noMarathon = clampScore(100 - 15 * Math.max(0, maxConsecutivePeriods - 6));

  const metrics: ScheduleMetrics = {
    days,
    activeDays,
    kip1Count,
    latestEndMin,
    totalGapMin,
    hasLunchIssue: tightLunchCount > 0,
    buildingSwitches,
    friendMatches,
    friendTotal: cleanFriends.length,
    openSlotAvgPct,
    dailyPeriods,
    totalCredits,
    allClassIds: allClassIdsSet ? Array.from(allClassIdsSet) : [],
    orphanDays,
    rareDays,
    maxConsecutivePeriods,
    matrixHits: { avoid: matrixAvoid, prefer: matrixPrefer },
    totalSessions,
    afternoonCount,
  };

  const breakdown: ScoreBreakdown = {
    fewDays,
    sleepIn,
    finishEarly,
    preferAfternoon,
    minGaps,
    lunchBreak,
    balancedDays,
    friendMatch,
    minBuildingSwitch,
    easyRegister,
    timeMatrix: timeMatrixScore,
    noOrphanDays,
    noMarathon,
  };

  return { metrics, breakdown };
}

export function computeWeightedScore(breakdown: ScoreBreakdown, weights: SortWeights): number {
  let sumW = 0;
  let total = 0;
  for (const c of SORT_CRITERIA) {
    const w = Math.max(0, Number(weights[c.key] || 0));
    sumW += w;
    total += w * (breakdown[c.key] || 0);
  }
  return sumW > 0 ? Math.round(total / sumW) : 50;
}

export function compareRanked(
  a: RankedSchedule,
  b: RankedSchedule,
  sortMode: SortMode,
  weights: SortWeights,
  priority: [SortCriterionKey, SortCriterionKey, SortCriterionKey]
): number {
  if (sortMode === 'priority') {
    for (const key of priority) {
      const diff = (b.breakdown[key] || 0) - (a.breakdown[key] || 0);
      if (diff !== 0) return diff;
    }
  }
  return computeWeightedScore(b.breakdown, weights) - computeWeightedScore(a.breakdown, weights);
}

export function rerankSchedules(
  schedules: RankedSchedule[],
  sortMode: SortMode,
  weights: SortWeights,
  priority: [SortCriterionKey, SortCriterionKey, SortCriterionKey]
): RankedSchedule[] {
  const updated = schedules.map((s) => ({
    ...s,
    score: computeWeightedScore(s.breakdown, weights),
  }));
  updated.sort((a, b) => compareRanked(a, b, sortMode, weights, priority));
  return updated;
}

export function analyzeSchedule(
  s: RankedSchedule,
  schoolMeta: SchoolScheduleMeta = HUST_SCHEDULE_META
): { pros: string[]; warnings: string[] } {
  const m = s.metrics;
  const pros: string[] = [];
  const warnings: string[] = [];
  const dayNames = m.activeDays.map((d) => (d === 8 ? 'CN' : `Thứ ${d}`)).join(', ');
  const earlyTime = formatMinutes(schoolMeta.earlyStartMin);

  if (m.days <= 3) {
    pros.push(`Chỉ đi học ${m.days} ngày mỗi tuần (${dayNames}).`);
  }
  if (m.kip1Count === 0) {
    pros.push(`Không có buổi học ${schoolMeta.earlySlotLabel} lúc ${earlyTime}.`);
  } else if (m.kip1Count >= 2) {
    warnings.push(`Có ${m.kip1Count} buổi bắt đầu sớm (${schoolMeta.earlySlotLabel} lúc ${earlyTime}).`);
  }

  if (m.latestEndMin <= schoolMeta.lunchWindow[0] + 5) {
    pros.push('Tất cả buổi học đều kết thúc trước trưa.');
  } else if (m.latestEndMin > schoolMeta.afternoonEndMin) {
    warnings.push(`Có buổi học muộn đến ${formatMinutes(m.latestEndMin)}.`);
  }

  if (!m.hasLunchIssue) {
    pros.push('Đủ thời gian nghỉ trưa ở các ngày học.');
  } else {
    warnings.push(`Có ngày học kẹp sát giờ nghỉ trưa (dưới ${schoolMeta.lunchMinGapMin} phút).`);
  }

  if (m.totalGapMin <= 60) {
    pros.push('Hầu như không có thời gian chờ trống giữa các ca.');
  } else if (m.totalGapMin >= 180) {
    warnings.push(`Tổng thời gian trống chờ giữa các ca khoảng ${(m.totalGapMin / 60).toFixed(1)} giờ.`);
  }

  if (m.friendTotal > 0) {
    if (m.friendMatches === m.friendTotal) {
      pros.push(`Trùng ${m.friendMatches}/${m.friendTotal} lớp với danh sách bạn bè.`);
    } else {
      warnings.push(`Mới trùng ${m.friendMatches}/${m.friendTotal} lớp với danh sách bạn bè.`);
    }
  }

  if (m.buildingSwitches === 0) {
    pros.push('Không phải đổi tòa nhà giữa các ca liên tiếp trong ngày.');
  } else if (m.buildingSwitches >= 3) {
    warnings.push(`Có ${m.buildingSwitches} lần đổi tòa nhà giữa các ca cùng ngày.`);
  }

  if (m.orphanDays.length > 0) {
    const names = m.orphanDays.map((d) => (d === 8 ? 'CN' : `Thứ ${d}`)).join(', ');
    warnings.push(`Có ${m.orphanDays.length} ngày học lẻ (${names}).`);
  }
  if (m.rareDays.length > 0) {
    const names = m.rareDays.map((d) => (d === 8 ? 'CN' : `Thứ ${d}`)).join(', ');
    pros.push(`Ngày ${names} chỉ có buổi ngắn hạn (dưới 6 tuần trong kỳ), không tính là ngày lẻ.`);
  }
  if (m.maxConsecutivePeriods > 6) {
    warnings.push(`Có buổi học liền ${m.maxConsecutivePeriods} tiết không nghỉ dài.`);
  }

  return { pros, warnings };
}
