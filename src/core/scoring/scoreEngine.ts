import type {
  RankedSchedule,
  ScheduleMetrics,
  ScheduleUnit,
  ScoreBreakdown,
  Session,
  SortCriterionKey,
  SortMode,
  SortPreset,
  SortWeights,
} from '../types';
import { formatMinutes } from '../parser/weekTimeParser';

export const SORT_CRITERIA: Array<{ key: SortCriterionKey; label: string; desc: string }> = [
  { key: 'fewDays', label: 'Ít ngày lên trường', desc: 'Dồn lịch gọn vào 2–3 ngày' },
  { key: 'sleepIn', label: 'Ngủ nướng (Né kíp 1)', desc: 'Giảm buổi học lúc 06:45' },
  { key: 'finishEarly', label: 'Về sớm (Ưu tiên sáng)', desc: 'Hạn chế ca chiều muộn' },
  { key: 'preferAfternoon', label: 'Học chiều nhiều hơn', desc: 'Giữ buổi sáng trống' },
  { key: 'minGaps', label: 'Ít tiết trống giữa buổi', desc: 'Không chờ lâu giữa 2 ca' },
  { key: 'lunchBreak', label: 'Đủ giờ nghỉ trưa', desc: 'Tránh kẹp sát 11:45–12:30' },
  { key: 'balancedDays', label: 'Phân bổ đều các ngày', desc: 'Tránh ngày quá tải' },
  { key: 'friendMatch', label: 'Trùng lớp bạn bè', desc: 'Tối đa lớp học chung' },
  { key: 'minBuildingSwitch', label: 'Ít đổi tòa liền kề', desc: 'So prefix phòng học' },
  { key: 'easyRegister', label: 'Còn nhiều slot trống', desc: 'Ưu tiên lớp dễ đăng ký' },
];

export const SORT_PRESETS: SortPreset[] = [
  {
    id: 'balanced',
    label: 'Cân bằng',
    weights: {
      fewDays: 75,
      sleepIn: 70,
      finishEarly: 55,
      preferAfternoon: 15,
      minGaps: 80,
      lunchBreak: 90,
      balancedDays: 65,
      friendMatch: 75,
      minBuildingSwitch: 70,
      easyRegister: 45,
    },
  },
  {
    id: 'sleepin',
    label: 'Ngủ nướng',
    weights: {
      fewDays: 45,
      sleepIn: 100,
      finishEarly: 15,
      preferAfternoon: 65,
      minGaps: 70,
      lunchBreak: 80,
      balancedDays: 55,
      friendMatch: 60,
      minBuildingSwitch: 60,
      easyRegister: 35,
    },
  },
  {
    id: 'fewdays',
    label: 'Ít ngày',
    weights: {
      fewDays: 100,
      sleepIn: 30,
      finishEarly: 25,
      preferAfternoon: 20,
      minGaps: 90,
      lunchBreak: 55,
      balancedDays: 15,
      friendMatch: 55,
      minBuildingSwitch: 50,
      easyRegister: 35,
    },
  },
  {
    id: 'early',
    label: 'Về sớm',
    weights: {
      fewDays: 50,
      sleepIn: 20,
      finishEarly: 100,
      preferAfternoon: 0,
      minGaps: 80,
      lunchBreak: 85,
      balancedDays: 65,
      friendMatch: 55,
      minBuildingSwitch: 65,
      easyRegister: 40,
    },
  },
  {
    id: 'afternoon',
    label: 'Học chiều',
    weights: {
      fewDays: 45,
      sleepIn: 85,
      finishEarly: 0,
      preferAfternoon: 100,
      minGaps: 75,
      lunchBreak: 80,
      balancedDays: 55,
      friendMatch: 55,
      minBuildingSwitch: 60,
      easyRegister: 40,
    },
  },
  {
    id: 'gentle',
    label: 'Nhẹ nhàng đều ngày',
    weights: {
      fewDays: 20,
      sleepIn: 75,
      finishEarly: 70,
      preferAfternoon: 25,
      minGaps: 85,
      lunchBreak: 100,
      balancedDays: 100,
      friendMatch: 60,
      minBuildingSwitch: 85,
      easyRegister: 50,
    },
  },
  {
    id: 'friend',
    label: 'Trùng bạn bè',
    weights: {
      fewDays: 50,
      sleepIn: 50,
      finishEarly: 40,
      preferAfternoon: 15,
      minGaps: 65,
      lunchBreak: 70,
      balancedDays: 50,
      friendMatch: 100,
      minBuildingSwitch: 55,
      easyRegister: 35,
    },
  },
  {
    id: 'easyreg',
    label: 'Dễ đăng ký',
    weights: {
      fewDays: 45,
      sleepIn: 50,
      finishEarly: 45,
      preferAfternoon: 15,
      minGaps: 65,
      lunchBreak: 75,
      balancedDays: 60,
      friendMatch: 50,
      minBuildingSwitch: 55,
      easyRegister: 100,
    },
  },
];

function clampScore(v: number): number {
  return Math.max(0, Math.min(100, Math.round(v)));
}

export function sessionPeriods(s: Session): number {
  if (s.startPeriod !== null && s.endPeriod !== null && s.endPeriod >= s.startPeriod) {
    return s.endPeriod - s.startPeriod + 1;
  }
  return Math.max(1, Math.round((s.endMin - s.startMin) / 50));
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

interface SessionWeeks {
  periods: number;
  /** Week mask split into two 32-bit halves (weeks 0..31, 32..63). */
  lo: number;
  hi: number;
  unknown: boolean;
}

const sessionWeeksCache = new WeakMap<Session, SessionWeeks>();
function sessionWeeks(s: Session): SessionWeeks {
  let v = sessionWeeksCache.get(s);
  if (!v) {
    const m = parseMask(s.weeksMask);
    v = {
      periods: sessionPeriods(s),
      lo: Number(m & 0xffffffffn),
      hi: Number((m >> 32n) & 0xffffffffn),
      unknown: m === 0n,
    };
    sessionWeeksCache.set(s, v);
  }
  return v;
}

/**
 * Same result as computePeakDailyPeriods for one day's sessions, using plain numbers instead of BigInt
 * (this runs for every schedule the solver scores).
 */
function peakPeriodsOfSessions(sessions: Session[]): number {
  if (sessions.length === 0) return 0;
  if (sessions.length === 1) return sessionWeeks(sessions[0]).periods;

  let anyKnown = false;
  let unionLo = 0;
  let unionHi = 0;
  let always = 0;
  const known: SessionWeeks[] = [];
  for (const s of sessions) {
    const w = sessionWeeks(s);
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
    for (const s of sessions) {
      const k = `${s.startMin}-${s.endMin}`;
      if (seen.has(k)) continue;
      seen.add(k);
      sum += sessionWeeks(s).periods;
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

/**
 * Scores one schedule. With `lite`, metrics.allClassIds is left empty: the solver scores many schedules
 * that are thrown away and only fills it in for the ones it keeps.
 */
export function evaluateSchedule(
  units: ScheduleUnit[],
  friendClassIds: string[],
  lite = false
): { metrics: ScheduleMetrics; breakdown: ScoreBreakdown } {
  // Indexed by day number (2..8); a sparse array is much cheaper than a Map here.
  const byDay: Session[][] = [];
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
      if (s.startMin <= 420) kip1Count++; // <= 07:00
      startMinSum += s.startMin;
      if (s.shift === 'afternoon' || s.shift === 'evening') afternoonCount++;
      if (s.endMin > latestEndMin) latestEndMin = s.endMin;

      (byDay[s.day] ??= []).push(s);
    }
  }

  const activeDays: number[] = [];
  for (let d = 0; d < byDay.length; d++) if (byDay[d]) activeDays.push(d);
  const days = activeDays.length;

  for (const day of activeDays) {
    dailyPeriods[day] = peakPeriodsOfSessions(byDay[day]);
  }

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

      // Check lunch transition (morning session ending >= 11:30 into afternoon <= 12:50)
      const isLunchCross = a.endMin >= 680 && a.endMin <= 760 && b.startMin >= 720 && b.startMin <= 810;
      if (isLunchCross) {
        if (gap < 40) tightLunchCount++;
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
  const finishEarly = clampScore(100 - (Math.max(0, latestEndMin - 705) / 345) * 45 - (afternoonCount / Math.max(1, totalSessions)) * 55);
  const preferAfternoon = clampScore((afternoonCount / Math.max(1, totalSessions)) * 100);
  const minGaps = clampScore(100 - (totalGapMin / 60) * 18);
  const lunchBreak = clampScore(100 - tightLunchCount * 45);
  const balancedDays = clampScore(100 - loadSpread * 11 - Math.max(0, maxLoad - 7) * 8);
  const friendMatch = cleanFriends.length > 0 ? clampScore((friendMatches / cleanFriends.length) * 100) : 50;
  const minBuildingSwitch = clampScore(100 - buildingSwitches * 10 - tightSwitches * 18);
  const openSlotAvgPct = openPctCount ? Math.round(openPctSum / openPctCount) : 50;
  const easyRegister = clampScore(openSlotAvgPct);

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

export function analyzeSchedule(s: RankedSchedule): { pros: string[]; warnings: string[] } {
  const m = s.metrics;
  const pros: string[] = [];
  const warnings: string[] = [];
  const dayNames = m.activeDays.map((d) => (d === 8 ? 'CN' : `Thứ ${d}`)).join(', ');

  if (m.days <= 3) {
    pros.push(`Chỉ đi học ${m.days} ngày mỗi tuần (${dayNames}).`);
  }
  if (m.kip1Count === 0) {
    pros.push('Không có buổi học kíp 1 lúc 06:45.');
  } else if (m.kip1Count >= 2) {
    warnings.push(`Có ${m.kip1Count} buổi bắt đầu sớm (kíp 1 lúc 06:45).`);
  }

  if (m.latestEndMin <= 710) {
    pros.push('Tất cả buổi học đều kết thúc trước trưa.');
  } else if (m.latestEndMin > 1050) {
    warnings.push(`Có buổi học muộn đến ${formatMinutes(m.latestEndMin)}.`);
  }

  if (!m.hasLunchIssue) {
    pros.push('Đủ thời gian nghỉ trưa ở các ngày học.');
  } else {
    warnings.push('Có ngày học kẹp sát giờ nghỉ trưa (dưới 40 phút).');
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

  return { pros, warnings };
}
