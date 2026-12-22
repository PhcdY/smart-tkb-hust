import type {
  ConflictReport,
  ConflictSuggestion,
  CourseInfo,
  HardConstraints,
  RankedSchedule,
  ScheduleUnit,
  SchoolScheduleMeta,
  Session,
  SolverInput,
  SolverOutput,
  SolverProgress,
  TimeMatrix,
} from '../types';
import { formatMinutes } from '../parser/weekTimeParser';
import { HUST_SCHEDULE_META } from '../schoolMeta';
import {
  compareRanked,
  computePeakDailyPeriods,
  computeWeightedScore,
  evaluateSchedule,
  sessionPeriods,
} from '../scoring/scoreEngine';
import {
  analyzeMatrixSoftModes,
  classifyOrphanAndRareDaysFromCompact,
  compactSession,
  computeMaxConsecutivePeriodsFromCompact,
  peakPeriodsOfCompact,
  sessionMatrixValue,
  sessionSlots,
  type CompactSession,
} from '../timeSlots';

interface CompiledSession {
  day: number;
  startMin: number;
  endMin: number;
  weeksMask: bigint;
  /** The raw hex mask, kept to mirror the scorer's week-overlap rule exactly. */
  maskStr: string;
  building: string | null;
  periods: number;
  compact: CompactSession;
}

interface CompiledUnit {
  unit: ScheduleUnit;
  sessions: CompiledSession[];
}

const OPEN_CONSTRAINTS: HardConstraints = {
  programs: [],
  wave: 'ALL',
  hideFreshman: false,
  onlyOpenSlots: false,
  allowAltWeeks: true,
  requireLunchBreak: false,
  minDays: 1,
  maxDays: 6,
  noOrphanDay: false,
  orphanMaxPeriods: 3,
  maxPeriodsPerDay: 12,
  minStartMin: 0,
  maxEndMin: 1440,
  timeMatrix: {},
  blockedTimeRanges: [],
  exceptClassIds: [],
  halfDayOff: [],
  detailBusy: [],
  useDetailBusy: false,
  excludeTerms: [],
  friendClassIds: [],
  friendMode: 'soft',
};

function overlapsBusy(
  session: Session,
  c: HardConstraints,
  slotRanges: Record<number, [number, number]> = HUST_SCHEDULE_META.slotRanges
): boolean {
  if (session.startMin < c.minStartMin || session.endMin > c.maxEndMin) return true;

  if (c.timeMatrix) {
    const slots = sessionSlots(session, slotRanges);
    for (let i = 0; i < slots.length; i++) {
      if (c.timeMatrix[`${session.day}-${slots[i]}`] === 'block') return true;
    }
  }

  if (c.blockedTimeRanges && c.blockedTimeRanges.length > 0) {
    for (let i = 0; i < c.blockedTimeRanges.length; i++) {
      const r = c.blockedTimeRanges[i];
      if (r.day === session.day && session.startMin < r.endMin && session.endMin > r.startMin) {
        return true;
      }
    }
  }

  return false;
}

function matchesExcludeTerms(unit: ScheduleUnit, excludeTerms: string[]): boolean {
  if (!excludeTerms.length) return false;
  const hay = [
    unit.lecturer,
    unit.note,
    ...unit.sessions.map((s) => `${s.room} ${s.building || ''}`),
  ]
    .join(' ')
    .toLowerCase();
  return excludeTerms.some((term) => {
    const t = term.trim().toLowerCase();
    return t.length > 0 && hay.includes(t);
  });
}

function filterUnits(
  units: ScheduleUnit[],
  constraints: HardConstraints,
  excludedSet: Set<string>,
  pinnedId: string | undefined,
  friendHardSet: Set<string>,
  meta: SchoolScheduleMeta = HUST_SCHEDULE_META
): ScheduleUnit[] {
  const result: ScheduleUnit[] = [];
  const exceptSet =
    constraints.exceptClassIds && constraints.exceptClassIds.length > 0
      ? new Set(constraints.exceptClassIds)
      : null;

  for (const u of units) {
    if (pinnedId) {
      if (u.primaryClassId === pinnedId || u.classIds.includes(pinnedId)) {
        result.push(u);
      }
      continue;
    }

    if (excludedSet.has(u.primaryClassId) || u.classIds.some((id) => excludedSet.has(id))) continue;
    if (constraints.programs.length > 0 && !constraints.programs.includes(u.program)) continue;
    if (constraints.wave !== 'ALL' && u.wave !== constraints.wave) continue;
    if (constraints.hideFreshman && u.isFreshman) continue;
    if (constraints.onlyOpenSlots && u.maxEnroll > 0 && u.enrolled >= u.maxEnroll) continue;
    if (matchesExcludeTerms(u, constraints.excludeTerms)) continue;

    const isExemptFromTime =
      exceptSet !== null &&
      (exceptSet.has(u.primaryClassId) || u.classIds.some((id) => exceptSet.has(id)));
    if (!isExemptFromTime && u.sessions.some((s) => overlapsBusy(s, constraints, meta.slotRanges))) continue;

    result.push(u);
  }

  if (friendHardSet.size > 0) {
    const rawFriendInCourse = units.some((u) => u.classIds.some((id) => friendHardSet.has(id)));
    if (rawFriendInCourse) {
      return result.filter((u) => u.classIds.some((id) => friendHardSet.has(id)));
    }
  }

  return result;
}

function compileUnit(unit: ScheduleUnit): CompiledUnit {
  const sessions: CompiledSession[] = unit.sessions.map((s) => ({
    day: s.day,
    startMin: s.startMin,
    endMin: s.endMin,
    weeksMask: BigInt('0x' + (s.weeksMask || '0')),
    maskStr: s.weeksMask,
    building: s.building,
    periods: sessionPeriods(s),
    compact: compactSession(s),
  }));
  return { unit, sessions };
}

function sessionsConflict(a: CompiledSession, b: CompiledSession, allowAltWeeks: boolean): boolean {
  if (a.day !== b.day) return false;
  if (!(a.startMin < b.endMin && b.startMin < a.endMin)) return false;
  if (!allowAltWeeks) return true;
  if (a.weeksMask === 0n || b.weeksMask === 0n) return true;
  return (a.weeksMask & b.weeksMask) !== 0n;
}

function violatesLunch(
  existing: CompiledSession[],
  candidate: CompiledSession,
  meta: SchoolScheduleMeta = HUST_SCHEDULE_META
): boolean {
  const [mFloor, mCeil, aFloor, aCeil] = meta.lunchCrossBounds;
  for (const s of existing) {
    if (s.day !== candidate.day) continue;
    const earlier = s.endMin <= candidate.startMin ? s : candidate.endMin <= s.startMin ? candidate : null;
    if (!earlier) continue;
    const later = earlier === s ? candidate : s;
    const isLunchCross = earlier.endMin >= mFloor && earlier.endMin <= mCeil && later.startMin >= aFloor && later.startMin <= aCeil;
    if (!isLunchCross) continue;
    const weeksHit = earlier.weeksMask === 0n || later.weeksMask === 0n || (earlier.weeksMask & later.weeksMask) !== 0n;
    if (weeksHit && later.startMin - earlier.endMin < meta.lunchMinGapMin) return true;
  }
  return false;
}

function unitsCompatible(
  a: CompiledUnit,
  b: CompiledUnit,
  allowAltWeeks: boolean,
  requireLunch: boolean,
  meta: SchoolScheduleMeta = HUST_SCHEDULE_META
): boolean {
  for (let i = 0; i < a.sessions.length; i++) {
    const sa = a.sessions[i];
    for (let j = 0; j < b.sessions.length; j++) {
      if (sessionsConflict(sa, b.sessions[j], allowAltWeeks)) return false;
    }
    if (requireLunch && violatesLunch(b.sessions, sa, meta)) return false;
  }
  return true;
}

function buildSlots(
  courseInfos: CourseInfo[],
  includeLabCourses: string[],
  pinnedClasses: Record<string, string>,
  excludedClasses: string[],
  constraints: HardConstraints,
  meta: SchoolScheduleMeta = HUST_SCHEDULE_META
): Array<{ key: string; label: string; courseCode: string; isLab: boolean; units: ScheduleUnit[] }> {
  const excludedSet = new Set(excludedClasses);
  const labSet = new Set(includeLabCourses);
  const friendHardSet =
    constraints.friendMode === 'hard'
      ? new Set(constraints.friendClassIds.map((id) => id.trim()).filter(Boolean))
      : new Set<string>();

  const slots: Array<{ key: string; label: string; courseCode: string; isLab: boolean; units: ScheduleUnit[] }> = [];

  for (const info of courseInfos) {
    const pinnedId = pinnedClasses[info.code];
    const mainFiltered = filterUnits(info.mainUnits, constraints, excludedSet, pinnedId, friendHardSet, meta);
    slots.push({
      key: info.code,
      label: `${info.code} (${info.name})`,
      courseCode: info.code,
      isLab: false,
      units: mainFiltered,
    });

    if (labSet.has(info.code) && info.hasLabTrack && info.labUnits.length > 0) {
      const labPinned = pinnedClasses[`${info.code}:TN`];
      const labFiltered = filterUnits(info.labUnits, constraints, excludedSet, labPinned, friendHardSet, meta);
      slots.push({
        key: `${info.code}:TN`,
        label: `${info.code} · TN`,
        courseCode: info.code,
        isLab: true,
        units: labFiltered,
      });
    }
  }

  return slots;
}

function computeCandidateCounts(
  slots: Array<{ key: string; courseCode: string; isLab: boolean; units: ScheduleUnit[] }>
): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const s of slots) {
    if (!s.isLab) {
      counts[s.courseCode] = s.units.length;
    } else {
      counts[`${s.courseCode}:TN`] = s.units.length;
      if (counts[s.courseCode] === undefined || s.units.length < counts[s.courseCode]) {
        counts[s.courseCode] = s.units.length;
      }
    }
  }
  return counts;
}

export type ProgressCallback = (p: SolverProgress) => void;

const PROGRESS_INTERVAL_MS = 250;
const PARTIAL_INTERVAL_MS = 900;

function tieBreak(a: RankedSchedule, b: RankedSchedule): number {
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

/** Per-unit numbers the bound needs, precomputed once. */
interface UnitStats {
  sessions: number;
  kip1: number;
  startSum: number;
  afternoon: number;
  maxEnd: number;
  friends: number;
  /** Open-seat percentage, or -1 when the class has no capacity data. */
  pct: number;
  matrixAvoid: number;
  matrixPrefer: number;
}

interface SearchUnit extends CompiledUnit {
  stats: UnitStats;
  /** How many classes share exactly this time and building pattern (this one included). */
  sameTimeCount: number;
  /** Bit d set when the class meets on day d. */
  dayMask: number;
}

function unitStats(
  unit: ScheduleUnit,
  friendSet: Set<string>,
  timeMatrix?: TimeMatrix,
  meta: SchoolScheduleMeta = HUST_SCHEDULE_META
): UnitStats {
  let kip1 = 0;
  let startSum = 0;
  let afternoon = 0;
  let maxEnd = 0;
  let matrixAvoid = 0;
  let matrixPrefer = 0;
  for (const s of unit.sessions) {
    if (s.startMin <= meta.earlyCutoffMin) kip1++;
    startSum += s.startMin;
    if (s.shift === 'afternoon' || s.shift === 'evening') afternoon++;
    if (s.endMin > maxEnd) maxEnd = s.endMin;
    if (timeMatrix) {
      const mv = sessionMatrixValue(s, timeMatrix, meta.slotRanges);
      if (mv === -1) matrixAvoid++;
      else if (mv === 1) matrixPrefer++;
    }
  }
  let friends = 0;
  for (const id of unit.classIds) if (friendSet.has(id)) friends++;
  const pct =
    unit.maxEnroll > 0 ? Math.max(0, Math.min(100, ((unit.maxEnroll - unit.enrolled) / unit.maxEnroll) * 100)) : -1;
  return { sessions: unit.sessions.length, kip1, startSum, afternoon, maxEnd, friends, pct, matrixAvoid, matrixPrefer };
}

function dayMaskOf(unit: ScheduleUnit): number {
  let m = 0;
  for (const s of unit.sessions) m |= 1 << s.day;
  return m;
}

/** Same rule as the scorer: an unknown week mask ("0") overlaps everything. */
function weeksOverlapCompiled(a: CompiledSession, b: CompiledSession): boolean {
  if (a.maskStr === '0' || b.maskStr === '0') return true;
  return (a.weeksMask & b.weeksMask) !== 0n;
}

/** Index of the first value >= x in a sorted array. */
function lowerBound(arr: number[], x: number): number {
  let lo = 0;
  let hi = arr.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (arr[mid] < x) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/**
 * Classes of one course that meet at exactly the same times, weeks and buildings give the same timetable,
 * so only the best one of each group (friend match first, then most open seats) is searched.
 */
function collapseSameTime(
  units: ScheduleUnit[],
  friendSet: Set<string>,
  timeMatrix?: TimeMatrix,
  meta: SchoolScheduleMeta = HUST_SCHEDULE_META
): SearchUnit[] {
  const groups = new Map<string, SearchUnit>();
  for (const unit of units) {
    const key = unit.sessions
      .map((s) => `${s.day},${s.startMin},${s.endMin},${s.weeksMask},${s.building || ''}`)
      .sort()
      .join(';');
    const stats = unitStats(unit, friendSet, timeMatrix, meta);
    const prev = groups.get(key);
    if (!prev) {
      groups.set(key, { ...compileUnit(unit), stats, sameTimeCount: 1, dayMask: dayMaskOf(unit) });
      continue;
    }
    prev.sameTimeCount++;
    const better =
      stats.friends !== prev.stats.friends
        ? stats.friends > prev.stats.friends
        : stats.pct !== prev.stats.pct
          ? stats.pct > prev.stats.pct
          : unit.primaryClassId < prev.unit.primaryClassId;
    if (better) {
      const count = prev.sameTimeCount;
      groups.set(key, { ...compileUnit(unit), stats, sameTimeCount: count, dayMask: dayMaskOf(unit) });
    }
  }
  return Array.from(groups.values());
}

/**
 * Exact top-K search over every valid combination (branch and bound).
 *
 * The search is complete: a branch is skipped only when an optimistic score for anything it could still
 * produce is already strictly worse than the K-th best schedule found, so the K best schedules returned are
 * the true K best and the result is the same on every run. `timeLimitMs` / `maxValid` are optional early
 * stops used only by the conflict explainer, which just needs to know whether any schedule exists.
 */
function runCoreSearch(
  slots: Array<{ key: string; units: ScheduleUnit[] }>,
  input: SolverInput,
  onProgress?: ProgressCallback
): { results: RankedSchedule[]; totalFound: number; capped: boolean; pruned: boolean } {
  const topK = Math.max(1, input.topK ?? 500);
  const maxValid = input.maxValid ?? Number.POSITIVE_INFINITY;
  const timeLimitMs = input.timeLimitMs ?? Number.POSITIVE_INFINITY;
  const startTime = Date.now();
  const { constraints, sortMode, weights, priority } = input;

  if (slots.length === 0 || slots.some((s) => s.units.length === 0)) {
    return { results: [], totalFound: 0, capped: false, pruned: false };
  }

  const meta = input.schoolMeta ?? HUST_SCHEDULE_META;
  const friendIds = constraints.friendClassIds.map((id) => id.trim()).filter(Boolean);
  const friendSet = new Set(friendIds);
  const { hasAvoid, hasPrefer } = analyzeMatrixSoftModes(constraints.timeMatrix);
  const hasSoftMatrix = hasAvoid || hasPrefer;
  const evalOpts = { lite: true, timeMatrix: constraints.timeMatrix, orphanMaxPeriods: constraints.orphanMaxPeriods, schoolMeta: meta };
  const evalOptsFull = { lite: false, timeMatrix: constraints.timeMatrix, orphanMaxPeriods: constraints.orphanMaxPeriods, schoolMeta: meta };
  const orphanMaxPeriods = constraints.orphanMaxPeriods ?? 3;
  const minDaysReq = Math.max(1, constraints.minDays ?? 1);
  const checkNoOrphan = Boolean(constraints.noOrphanDay);
  const rank = (a: RankedSchedule, b: RankedSchedule) => compareRanked(a, b, sortMode, weights, priority);

  // Within a course, try the classes that look best on their own first, so the K-th best score rises fast
  // and more branches can be skipped.
  const ordered = slots
    .map((slot) => {
      const units = collapseSameTime(slot.units, friendSet, hasSoftMatrix ? constraints.timeMatrix : undefined, meta);
      const solo = new Map<SearchUnit, RankedSchedule>();
      for (const u of units) {
        const { metrics, breakdown } = evaluateSchedule([u.unit], friendIds, evalOptsFull);
        solo.set(u, { id: u.unit.unitId, units: [u.unit], score: computeWeightedScore(breakdown, weights), breakdown, metrics });
      }
      units.sort((a, b) => rank(solo.get(a)!, solo.get(b)!) || tieBreak(solo.get(a)!, solo.get(b)!));
      return { key: slot.key, units };
    })
    .sort((a, b) => a.units.length - b.units.length || (a.key < b.key ? -1 : 1));

  const n = ordered.length;

  // Suffix bounds over the slots not yet placed (index d covers slots d..n-1).
  const sufMaxAvgStart = new Float64Array(n + 1).fill(-Infinity);
  const sufMinMatrixAvoid = new Float64Array(n + 1);
  const sufMaxMatrixPrefer = new Float64Array(n + 1);
  const sufMinAftFrac = new Float64Array(n + 1).fill(Infinity);
  const sufMaxAftFrac = new Float64Array(n + 1).fill(-Infinity);
  const sufFriends = new Float64Array(n + 1);
  const sufMaxPct = new Float64Array(n + 1).fill(-Infinity);
  const sufMinKip1 = new Float64Array(n + 1);
  const sufMinMaxEnd = new Float64Array(n + 1);
  const sufForcedDays = new Int32Array(n + 1);
  const sufPossibleDays = new Int32Array(n + 1);
  for (let d = n - 1; d >= 0; d--) {
    let maxAvg = -Infinity;
    let minAvoid = Infinity;
    let maxPrefer = 0;
    let minAft = Infinity;
    let maxAft = -Infinity;
    let maxFriends = 0;
    let maxPct = -Infinity;
    let minKip1 = Infinity;
    let minMaxEnd = Infinity;
    let commonDays = ~0;
    let unionDays = 0;
    for (const u of ordered[d].units) {
      const st = u.stats;
      minKip1 = Math.min(minKip1, st.kip1);
      minMaxEnd = Math.min(minMaxEnd, st.maxEnd);
      minAvoid = Math.min(minAvoid, st.matrixAvoid);
      maxPrefer = Math.max(maxPrefer, st.matrixPrefer);
      commonDays &= u.dayMask;
      unionDays |= u.dayMask;
      if (st.sessions > 0) {
        maxAvg = Math.max(maxAvg, st.startSum / st.sessions);
        minAft = Math.min(minAft, st.afternoon / st.sessions);
        maxAft = Math.max(maxAft, st.afternoon / st.sessions);
      }
      maxFriends = Math.max(maxFriends, st.friends);
      maxPct = Math.max(maxPct, st.pct);
    }
    sufMaxAvgStart[d] = Math.max(sufMaxAvgStart[d + 1], maxAvg);
    sufMinMatrixAvoid[d] = sufMinMatrixAvoid[d + 1] + (Number.isFinite(minAvoid) ? minAvoid : 0);
    sufMaxMatrixPrefer[d] = sufMaxMatrixPrefer[d + 1] + maxPrefer;
    sufMinAftFrac[d] = Math.min(sufMinAftFrac[d + 1], minAft);
    sufMaxAftFrac[d] = Math.max(sufMaxAftFrac[d + 1], maxAft);
    sufFriends[d] = sufFriends[d + 1] + maxFriends;
    sufMaxPct[d] = Math.max(sufMaxPct[d + 1], maxPct);
    sufMinKip1[d] = sufMinKip1[d + 1] + minKip1;
    sufMinMaxEnd[d] = Math.max(sufMinMaxEnd[d + 1], minMaxEnd);
    sufForcedDays[d] = sufForcedDays[d + 1] | commonDays;
    sufPossibleDays[d] = sufPossibleDays[d + 1] | unionDays;
  }

  // For each depth d and day: sorted start times of every session that a not-yet-placed course could add.
  // A pair of placed sessions with no possible start between them stays adjacent in the final timetable,
  // so its gap / lunch / building-change penalty is certain.
  const sufStarts: number[][][] = new Array(n + 1);
  sufStarts[n] = Array.from({ length: 10 }, () => []);
  for (let d = n - 1; d >= 0; d--) {
    const byDay = sufStarts[d + 1].map((arr) => arr.slice());
    for (const u of ordered[d].units) for (const se of u.sessions) byDay[se.day].push(se.startMin);
    for (const arr of byDay) arr.sort((x, y) => x - y);
    sufStarts[d] = byDay;
  }
  const hasStartIn = (depth: number, day: number, lo: number, hi: number) => {
    const arr = sufStarts[depth][day];
    const i = lowerBound(arr, lo);
    return i < arr.length && arr[i] <= hi;
  };
  const placedByDay: CompiledSession[][] = Array.from({ length: 10 }, () => []);
  const placedCompactByDay: CompactSession[][] = Array.from({ length: 10 }, () => []);
  const placedRegularByDay: CompactSession[][] = Array.from({ length: 10 }, () => []);

  // Binary heap whose root is the WORST kept schedule, so a candidate needs one comparison to know
  // whether it makes the top K.
  const heap: RankedSchedule[] = [];
  const worse = (a: RankedSchedule, b: RankedSchedule) => {
    const c = rank(a, b);
    return c !== 0 ? c > 0 : tieBreak(a, b) > 0;
  };
  const siftUp = (i: number) => {
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (!worse(heap[i], heap[p])) break;
      [heap[i], heap[p]] = [heap[p], heap[i]];
      i = p;
    }
  };
  const siftDown = (i: number) => {
    const len = heap.length;
    for (;;) {
      const l = 2 * i + 1;
      const r = l + 1;
      let m = i;
      if (l < len && worse(heap[l], heap[m])) m = l;
      if (r < len && worse(heap[r], heap[m])) m = r;
      if (m === i) break;
      [heap[i], heap[m]] = [heap[m], heap[i]];
      i = m;
    }
  };
  const sortedHeap = () => heap.slice().sort((a, b) => rank(a, b) || tieBreak(a, b));

  let totalFound = 0;
  let capped = false;
  let pruned = false;
  const chosenUnits: ScheduleUnit[] = new Array(n);
  const placedSessions: CompiledSession[] = [];
  const dayCount = new Int16Array(10);
  let activeDaysCount = 0;
  const checkPeriodsLimit = constraints.maxPeriodsPerDay < 12;

  // Running totals of the placed classes, for the optimistic bound.
  let sKip1 = 0;
  let sStartSum = 0;
  let sSessions = 0;
  let sAfternoon = 0;
  let sMaxEnd = 0;
  let sFriends = 0;
  let sPctSum = 0;
  let sPctCount = 0;
  let sMatrixAvoid = 0;
  let sMatrixPrefer = 0;

  const boundProbe: RankedSchedule = {
    id: '\uffff',
    units: [],
    score: 0,
    breakdown: {
      fewDays: 100,
      sleepIn: 100,
      finishEarly: 100,
      preferAfternoon: 100,
      minGaps: 100,
      lunchBreak: 100,
      balancedDays: 100,
      friendMatch: 100,
      minBuildingSwitch: 100,
      easyRegister: 100,
      timeMatrix: 100,
      noOrphanDays: 100,
      noMarathon: 100,
    },
    metrics: undefined as unknown as RankedSchedule['metrics'],
  };
  const clamp = (v: number) => Math.max(0, Math.min(100, Math.round(v)));

  const countGuaranteedOrphans = (nextDepth: number): number => {
    let count = 0;
    for (let day = 0; day < 10; day++) {
      const reg = placedRegularByDay[day];
      if (reg.length === 0) continue;
      if (sufStarts[nextDepth][day].length > 0) continue;
      if (peakPeriodsOfCompact(reg) <= orphanMaxPeriods) count++;
    }
    return count;
  };

  /** True when nothing below this node can beat the current K-th best schedule. */
  const cannotImprove = (nextDepth: number): boolean => {
    const b = boundProbe.breakdown;

    // Days: a course whose every class needs a day not used yet adds at least one more day.
    let activeMask = sufForcedDays[nextDepth];
    for (let d = 0; d < 10; d++) if (dayCount[d] > 0) activeMask |= 1 << d;
    let extraDay = 0;
    for (let d = nextDepth; d < n && extraDay === 0; d++) {
      const units = ordered[d].units;
      let allNew = true;
      for (let i = 0; i < units.length; i++) {
        if ((units[i].dayMask & ~activeMask) === 0) {
          allNew = false;
          break;
        }
      }
      if (allNew) extraDay = 1;
    }
    let days = extraDay;
    for (let m = activeMask; m; m &= m - 1) days++;
    b.fewDays = days <= 1 ? 100 : clamp(100 - (days - 2) * 18);

    // Gaps, tight lunch and building changes between placed sessions that must stay adjacent.
    let gapMin = 0;
    let tightLunch = 0;
    let switches = 0;
    let tightSwitches = 0;
    for (let day = 0; day < 10; day++) {
      const list = placedByDay[day];
      if (list.length < 2) continue;
      const sorted = list.slice().sort((x, y) => x.startMin - y.startMin);
      for (let i = 0; i < sorted.length - 1; i++) {
        const a = sorted[i];
        const c = sorted[i + 1];
        if (hasStartIn(nextDepth, day, a.startMin, c.startMin)) continue;
        if (!weeksOverlapCompiled(a, c)) continue;
        const gap = c.startMin - a.endMin;
        if (gap < 0) continue;
        const [mFloor, mCeil, aFloor, aCeil] = meta.lunchCrossBounds;
        const isLunchCross = a.endMin >= mFloor && a.endMin <= mCeil && c.startMin >= aFloor && c.startMin <= aCeil;
        if (isLunchCross) {
          if (gap < meta.lunchMinGapMin) tightLunch++;
          if (gap > 90) gapMin += gap - 60;
        } else if (gap > 20) {
          gapMin += gap;
        }
        if (a.building && c.building && a.building !== c.building) {
          switches++;
          if (gap < 25) tightSwitches++;
        }
      }
    }
    b.minGaps = clamp(100 - (gapMin / 60) * 18);
    b.lunchBreak = clamp(100 - tightLunch * 45);
    b.minBuildingSwitch = clamp(100 - switches * 10 - tightSwitches * 18);

    const avgBound =
      sSessions > 0 ? Math.max(sStartSum / sSessions, sufMaxAvgStart[nextDepth]) : Math.max(540, sufMaxAvgStart[nextDepth]);
    b.sleepIn = clamp(100 - (sKip1 + sufMinKip1[nextDepth]) * 24 + Math.max(0, (avgBound - 540) / 10));

    const curFrac = sSessions > 0 ? sAfternoon / sSessions : null;
    const minFrac = curFrac === null ? Math.min(0, sufMinAftFrac[nextDepth]) : Math.min(curFrac, sufMinAftFrac[nextDepth]);
    const maxFrac = curFrac === null ? Math.max(0, sufMaxAftFrac[nextDepth]) : Math.max(curFrac, sufMaxAftFrac[nextDepth]);
    const morningRef = meta.lunchWindow[0];
    const finishSpan = Math.max(180, meta.afternoonEndMin - morningRef);
    b.finishEarly = clamp(100 - (Math.max(0, Math.max(sMaxEnd, sufMinMaxEnd[nextDepth]) - morningRef) / finishSpan) * 45 - Math.max(0, minFrac) * 55);
    b.preferAfternoon = clamp(Math.min(1, maxFrac) * 100);

    b.friendMatch =
      friendIds.length > 0 ? clamp((Math.min(friendIds.length, sFriends + sufFriends[nextDepth]) / friendIds.length) * 100) : 50;

    const curPct = sPctCount > 0 ? sPctSum / sPctCount : 50;
    b.easyRegister = clamp(Math.max(sPctCount > 0 ? curPct : 50, sufMaxPct[nextDepth], curPct));

    if (hasAvoid && !hasPrefer) {
      b.timeMatrix = clamp(100 - (sMatrixAvoid + sufMinMatrixAvoid[nextDepth]) * 30);
    } else if (!hasAvoid && hasPrefer) {
      b.timeMatrix = clamp(30 + (sMatrixPrefer + sufMaxMatrixPrefer[nextDepth]) * 20);
    } else if (hasAvoid && hasPrefer) {
      b.timeMatrix = clamp(
        70 - (sMatrixAvoid + sufMinMatrixAvoid[nextDepth]) * 25 + (sMatrixPrefer + sufMaxMatrixPrefer[nextDepth]) * 15
      );
    } else {
      b.timeMatrix = 50;
    }

    b.noOrphanDays =
      weights.noOrphanDays > 0 || sortMode === 'priority' ? clamp(100 - 35 * countGuaranteedOrphans(nextDepth)) : 100;

    if (weights.noMarathon > 0 || sortMode === 'priority') {
      const curMaxConsec = computeMaxConsecutivePeriodsFromCompact(placedCompactByDay);
      b.noMarathon = clamp(100 - 15 * Math.max(0, curMaxConsec - 6));
    } else {
      b.noMarathon = 100;
    }

    boundProbe.score = computeWeightedScore(b, weights);
    return rank(boundProbe, heap[0]) > 0;
  };

  // Widening: pass 1 only combines each course's best-looking class, each next pass doubles how many
  // classes per course may be used and only visits combinations that use at least one newly allowed class.
  // The best-looking combinations are therefore always scored first, and the last pass covers everything.
  let widthLo = 0;
  let width = 1;
  const regionSize = (w: number) => {
    let size = 1;
    for (let d = 0; d < n; d++) size *= Math.min(w, ordered[d].units.length);
    return size;
  };
  const maxLen = Math.max(...ordered.map((o) => o.units.length));
  const fullRegion = regionSize(maxLen);

  // Progress: position in the search tree, as a share of the whole tree.
  const branchIdx = new Int32Array(n);
  let nodes = 0;
  let lastProgressAt = startTime;
  let lastPartialAt = startTime;
  const fractionDone = () => {
    let frac = 0;
    let scale = 1;
    for (let d = 0; d < n; d++) {
      const len = Math.min(width, ordered[d].units.length);
      frac += (branchIdx[d] / len) * scale;
      scale /= len;
      if (scale < 1e-9) break;
    }
    const before = regionSize(widthLo);
    const pass = regionSize(width) - (widthLo > 0 ? before : 0);
    return Math.min(1, ((widthLo > 0 ? before : 0) + Math.min(1, frac) * pass) / fullRegion);
  };
  const maybeReport = () => {
    if (!onProgress) return;
    const now = Date.now();
    if (now - lastProgressAt < PROGRESS_INTERVAL_MS) return;
    lastProgressAt = now;
    const withPartial = now - lastPartialAt >= PARTIAL_INTERVAL_MS && heap.length > 0;
    if (withPartial) lastPartialAt = now;
    onProgress({
      found: totalFound,
      fraction: fractionDone(),
      elapsedMs: now - startTime,
      partial: withPartial ? sortedHeap() : undefined,
    });
  };

  const addLeaf = () => {
    if (activeDaysCount < minDaysReq) return;
    if (checkNoOrphan && classifyOrphanAndRareDaysFromCompact(placedCompactByDay, orphanMaxPeriods).orphanDays.length > 0) {
      return;
    }
    totalFound++;
    if (totalFound >= maxValid) capped = true;
    const { metrics, breakdown } = evaluateSchedule(chosenUnits, friendIds, evalOpts);
    const score = computeWeightedScore(breakdown, weights);
    const candidate: RankedSchedule = { id: '', units: chosenUnits, score, breakdown, metrics };
    // Kept schedules get their full metrics (class id list) once they are in.
    const keep = () => {
      candidate.units = chosenUnits.slice();
      candidate.metrics = evaluateSchedule(candidate.units, friendIds, evalOptsFull).metrics;
    };
    if (heap.length >= topK) {
      const c = rank(candidate, heap[0]);
      if (c > 0) return;
      candidate.id = chosenUnits.map((u) => u.unitId).sort().join('|');
      if (c === 0 && tieBreak(candidate, heap[0]) >= 0) return;
      keep();
      heap[0] = candidate;
      siftDown(0);
    } else {
      candidate.id = chosenUnits.map((u) => u.unitId).sort().join('|');
      keep();
      heap.push(candidate);
      siftUp(heap.length - 1);
    }
  };

  // lastNewDepth: deepest course that still has classes newly allowed in this pass.
  let lastNewDepth = n - 1;
  const backtrack = (depth: number, usesNew: boolean) => {
    if (capped) return;
    if (!usesNew && depth > lastNewDepth) return;
    if ((++nodes & 1023) === 0) {
      if (Date.now() - startTime > timeLimitMs) {
        capped = true;
        return;
      }
      maybeReport();
    }

    if (depth === n) {
      if (usesNew) addLeaf();
      return;
    }

    const candidates = ordered[depth].units;
    const limit = Math.min(width, candidates.length);
    for (let i = 0; i < limit; i++) {
      branchIdx[depth] = i;
      const cu = candidates[i];
      const sessions = cu.sessions;

      let ok = true;
      for (let a = 0; a < sessions.length && ok; a++) {
        const sa = sessions[a];
        for (let b = 0; b < placedSessions.length; b++) {
          if (sessionsConflict(sa, placedSessions[b], constraints.allowAltWeeks)) {
            ok = false;
            break;
          }
        }
        if (ok && constraints.requireLunchBreak && violatesLunch(placedSessions, sa, meta)) {
          ok = false;
        }
      }
      if (!ok) continue;

      const prevDays = activeDaysCount;
      for (let a = 0; a < sessions.length; a++) {
        const sa = sessions[a];
        if (dayCount[sa.day] === 0) activeDaysCount++;
        dayCount[sa.day]++;
      }
      if (activeDaysCount > constraints.maxDays) ok = false;

      if (ok && checkPeriodsLimit) {
        const touchedDays = new Set<number>();
        for (const sa of sessions) touchedDays.add(sa.day);
        for (const day of touchedDays) {
          const daySessions: CompiledSession[] = [];
          for (let b = 0; b < placedSessions.length; b++) {
            if (placedSessions[b].day === day) daySessions.push(placedSessions[b]);
          }
          for (let a = 0; a < sessions.length; a++) {
            if (sessions[a].day === day) daySessions.push(sessions[a]);
          }
          if (computePeakDailyPeriods(daySessions) > constraints.maxPeriodsPerDay) {
            ok = false;
            break;
          }
        }
      }

      if (ok) {
        const st = cu.stats;
        const prevMaxEnd = sMaxEnd;
        sKip1 += st.kip1;
        sStartSum += st.startSum;
        sSessions += st.sessions;
        sAfternoon += st.afternoon;
        if (st.maxEnd > sMaxEnd) sMaxEnd = st.maxEnd;
        sFriends += st.friends;
        if (st.pct >= 0) {
          sPctSum += st.pct;
          sPctCount++;
        }
        sMatrixAvoid += st.matrixAvoid;
        sMatrixPrefer += st.matrixPrefer;

        chosenUnits[depth] = cu.unit;
        const prevLen = placedSessions.length;
        for (let a = 0; a < sessions.length; a++) {
          const se = sessions[a];
          placedSessions.push(se);
          placedByDay[se.day].push(se);
          placedCompactByDay[se.day].push(se.compact);
          if (se.compact.regular) placedRegularByDay[se.day].push(se.compact);
        }

        // Safe early hard-constraint pruning for minDays and noOrphanDay
        let hardPruned = false;
        if (depth + 1 < n) {
          if (minDaysReq > 1) {
            let possibleMask = sufPossibleDays[depth + 1];
            for (let d = 0; d < 10; d++) if (dayCount[d] > 0) possibleMask |= 1 << d;
            let possibleCount = 0;
            for (let m = possibleMask; m; m &= m - 1) possibleCount++;
            if (possibleCount < minDaysReq) hardPruned = true;
          }
          if (!hardPruned && checkNoOrphan && countGuaranteedOrphans(depth + 1) > 0) {
            hardPruned = true;
          }
        }

        if (!hardPruned) {
          if (heap.length >= topK && depth + 1 < n && cannotImprove(depth + 1)) {
            pruned = true;
          } else {
            backtrack(depth + 1, usesNew || i >= widthLo);
          }
        }
        placedSessions.length = prevLen;
        for (let a = sessions.length - 1; a >= 0; a--) {
          const se = sessions[a];
          placedByDay[se.day].pop();
          placedCompactByDay[se.day].pop();
          if (se.compact.regular) placedRegularByDay[se.day].pop();
        }

        sKip1 -= st.kip1;
        sStartSum -= st.startSum;
        sSessions -= st.sessions;
        sAfternoon -= st.afternoon;
        sMaxEnd = prevMaxEnd;
        sFriends -= st.friends;
        if (st.pct >= 0) {
          sPctSum -= st.pct;
          sPctCount--;
        }
        sMatrixAvoid -= st.matrixAvoid;
        sMatrixPrefer -= st.matrixPrefer;
      }

      for (let a = 0; a < sessions.length; a++) {
        dayCount[sessions[a].day]--;
      }
      activeDaysCount = prevDays;

      if (capped) return;
    }
    branchIdx[depth] = 0;
  };

  for (;;) {
    lastNewDepth = -1;
    for (let d = 0; d < n; d++) if (ordered[d].units.length > widthLo) lastNewDepth = d;
    branchIdx.fill(0);
    backtrack(0, false);
    if (capped || width >= maxLen) break;
    widthLo = width;
    width = Math.min(maxLen, width * 2);
  }

  return { results: sortedHeap(), totalFound, capped, pruned };
}

function addUnique(list: ConflictSuggestion[], item: ConflictSuggestion) {
  if (!list.some((x) => x.id === item.id)) list.push(item);
}

function hasAnyTimeOverlapFree(
  unitsA: ScheduleUnit[],
  unitsB: ScheduleUnit[],
  allowAltWeeks: boolean,
  requireLunch: boolean,
  meta: SchoolScheduleMeta = HUST_SCHEDULE_META
): boolean {
  const cA = unitsA.map(compileUnit);
  const cB = unitsB.map(compileUnit);
  for (let i = 0; i < cA.length; i++) {
    for (let j = 0; j < cB.length; j++) {
      if (unitsCompatible(cA[i], cB[j], allowAltWeeks, requireLunch, meta)) return true;
    }
  }
  return false;
}

function explainZeroResults(input: SolverInput): ConflictReport {
  const suggestions: ConflictSuggestion[] = [];
  const { courseInfos, includeLabCourses, pinnedClasses, excludedClasses, constraints } = input;
  const meta = input.schoolMeta ?? HUST_SCHEDULE_META;
  const baseSlots = buildSlots(courseInfos, includeLabCourses, pinnedClasses, excludedClasses, constraints, meta);

  // TIER A: Check courses filtered down to 0 candidates
  const emptySlots = baseSlots.filter((s) => s.units.length === 0);
  if (emptySlots.length > 0) {
    for (const empty of emptySlots.slice(0, 4)) {
      const info = courseInfos.find((c) => c.code === empty.courseCode);
      if (!info) continue;
      const rawUnits = empty.isLab ? info.labUnits : info.mainUnits;
      const pinKey = empty.isLab ? `${empty.courseCode}:TN` : empty.courseCode;
      const foundForCourse = { count: 0 };
      const pushCourseFix = (s: ConflictSuggestion) => {
        addUnique(suggestions, s);
        foundForCourse.count++;
      };

      if (pinnedClasses[pinKey]) {
        pushCourseFix({
          id: `pin-${pinKey}`,
          title: `Lớp đang ghim của ${empty.courseCode} không hợp lệ`,
          detail: `Mã lớp ${pinnedClasses[pinKey]} không khớp với dữ liệu hiện tại.`,
          actionLabel: `Bỏ ghim ${empty.courseCode}`,
          fix: { type: 'clearPin', courseCode: pinKey },
        });
        continue;
      }

      const excludedSet = new Set(excludedClasses);
      const friendHardSet =
        constraints.friendMode === 'hard'
          ? new Set(constraints.friendClassIds.map((id) => id.trim()).filter(Boolean))
          : new Set<string>();

      const hasWithRelaxed = (patch: Partial<HardConstraints>, clearEx = false) =>
        filterUnits(
          rawUnits,
          { ...constraints, ...patch },
          clearEx ? new Set() : excludedSet,
          undefined,
          patch.friendMode === 'soft' ? new Set() : friendHardSet,
          meta
        ).length > 0;

      if (constraints.programs.length > 0 && hasWithRelaxed({ programs: [] })) {
        pushCourseFix({
          id: `prog-${empty.key}`,
          title: `${empty.courseCode} không có lớp ở ${constraints.programs.join(', ')}`,
          detail: `Môn này có lớp ở chương trình đào tạo khác.`,
          actionLabel: 'Mở tất cả CTĐT',
          fix: { type: 'relaxPrograms' },
        });
      }
      if (constraints.wave !== 'ALL' && hasWithRelaxed({ wave: 'ALL' })) {
        pushCourseFix({
          id: `wave-${empty.key}`,
          title: `${empty.courseCode} không có lớp ở đợt ${constraints.wave}`,
          detail: 'Đổi bộ lọc đợt mở sang Tất cả.',
          actionLabel: 'Mở tất cả đợt',
          fix: { type: 'relaxWave' },
        });
      }
      if (constraints.hideFreshman && hasWithRelaxed({ hideFreshman: false })) {
        pushCourseFix({
          id: `fresh-${empty.key}`,
          title: `${empty.courseCode} chỉ còn lớp năm nhất`,
          detail: 'Đang bật "Ẩn lớp năm nhất".',
          actionLabel: 'Hiện lớp năm nhất',
          fix: { type: 'relaxFreshman' },
        });
      }
      if (constraints.onlyOpenSlots && hasWithRelaxed({ onlyOpenSlots: false })) {
        pushCourseFix({
          id: `open-${empty.key}`,
          title: `Các lớp ${empty.courseCode} đều đã đầy slot`,
          detail: 'Đang bật "Chỉ lấy lớp còn slot".',
          actionLabel: 'Hiện cả lớp đầy',
          fix: { type: 'relaxOnlyOpen' },
        });
      }
      if (constraints.excludeTerms.length > 0 && hasWithRelaxed({ excludeTerms: [] })) {
        pushCourseFix({
          id: `exterm-${empty.key}`,
          title: `Từ khóa loại trừ chặn hết lớp ${empty.courseCode}`,
          detail: `Đang loại: ${constraints.excludeTerms.join(', ')}`,
          actionLabel: 'Xóa loại trừ',
          fix: { type: 'clearExcludeTerms' },
        });
      }
      if ((constraints.minStartMin > 0 || constraints.maxEndMin < 1440) && hasWithRelaxed({ minStartMin: 0, maxEndMin: 1440 })) {
        pushCourseFix({
          id: `time-${empty.key}`,
          title: `${empty.courseCode} nằm ngoài giới hạn giờ học`,
          detail: 'Thử mở rộng biên giờ sớm nhất / muộn nhất.',
          actionLabel: 'Mở rộng giờ',
          fix: { type: 'relaxTimeBounds' },
        });
      }
      if (excludedClasses.length > 0 && hasWithRelaxed({}, true)) {
        pushCourseFix({
          id: `excls-${empty.key}`,
          title: `Tất cả lớp ${empty.courseCode} đang bị ẩn / báo Full`,
          detail: `Đang ẩn ${excludedClasses.length} lớp.`,
          actionLabel: 'Khôi phục lớp ẩn',
          fix: { type: 'clearExcluded' },
        });
      }
      const blockKeys = Object.entries(constraints.timeMatrix || {})
        .filter(([, v]) => v === 'block')
        .map(([k]) => k);
      const slotLabel = (k: string) => {
        const [d, s] = k.split('-');
        const label = meta.slotNames[Number(s)] || `Ca ${s}`;
        return `${label} T${d}`;
      };
      if (blockKeys.length > 0) {
        let singleBlockFound = false;
        for (const bk of blockKeys) {
          const nextMat = { ...constraints.timeMatrix };
          delete nextMat[bk];
          if (hasWithRelaxed({ timeMatrix: nextMat })) {
            const label = slotLabel(bk);
            pushCourseFix({
              id: `mb-${bk}-${empty.key}`,
              title: `${empty.courseCode} chỉ còn lớp vào ${label}`,
              detail: `Bạn đang đánh dấu bận ${label}.`,
              actionLabel: `Bỏ ô bận ${label}`,
              fix: { type: 'clearMatrixBlock', key: bk },
            });
            singleBlockFound = true;
            break;
          }
        }
        if (!singleBlockFound) {
          const noBlocks: TimeMatrix = {};
          for (const [k, v] of Object.entries(constraints.timeMatrix || {})) {
            if (v !== 'block') noBlocks[k] = v;
          }
          if (hasWithRelaxed({ timeMatrix: noBlocks })) {
            pushCourseFix({
              id: `allblocks-${empty.key}`,
              title: `Các ô bận đang chặn hết lớp ${empty.courseCode}`,
              detail: 'Cần bỏ bớt ít nhất 2 ô bận trên ma trận lịch rảnh.',
              actionLabel: 'Xóa các ô bận',
              fix: { type: 'clearAllBlocks' },
            });
          }
        }
      }
      if ((constraints.blockedTimeRanges?.length ?? 0) > 0 && hasWithRelaxed({ blockedTimeRanges: [] })) {
        pushCourseFix({
          id: `brange-${empty.key}`,
          title: `Khung giờ bận cụ thể đang chặn hết lớp ${empty.courseCode}`,
          detail: 'Có khoảng giờ bận bạn thêm qua trợ lý đang loại hết lớp của môn này.',
          actionLabel: 'Xóa giờ bận cụ thể',
          fix: { type: 'clearBlockedRanges' },
        });
      }
      if (constraints.friendMode === 'hard' && constraints.friendClassIds.length > 0 && hasWithRelaxed({ friendMode: 'soft' })) {
        pushCourseFix({
          id: `friend-${empty.key}`,
          title: `Mã lớp bạn bè loại hết lớp ${empty.courseCode}`,
          detail: 'Đang để chế độ Bắt buộc trùng.',
          actionLabel: 'Đổi sang Ưu tiên',
          fix: { type: 'relaxFriendMode' },
        });
      }

      // If no single filter explains it (combo of filters), name the active culprits & offer reset + remove
      if (foundForCourse.count === 0) {
        const reasons: string[] = [];
        if (constraints.programs.length > 0) reasons.push(`CTĐT (${constraints.programs.join(', ')})`);
        if (constraints.wave !== 'ALL') reasons.push(`Đợt ${constraints.wave}`);
        if (constraints.hideFreshman) reasons.push('Ẩn năm nhất');
        if (constraints.onlyOpenSlots) reasons.push('Chỉ còn slot');
        if (Object.values(constraints.timeMatrix || {}).some((v) => v === 'block')) reasons.push('Ô bận');
        if ((constraints.blockedTimeRanges?.length ?? 0) > 0) reasons.push('Giờ bận cụ thể');
        if (constraints.minStartMin > 0 || constraints.maxEndMin < 1440) reasons.push('Biên giờ');
        if (constraints.excludeTerms.length > 0) reasons.push('Loại trừ tòa/từ khóa');

        addUnique(suggestions, {
          id: `combo-${empty.key}`,
          title: `${empty.courseCode} không còn lớp do nhiều bộ lọc kết hợp`,
          detail: reasons.length > 0 ? `Đang bật: ${reasons.join(' · ')}` : 'Môn này không có lớp hợp lệ trong file.',
          actionLabel: `Bỏ ${empty.courseCode}`,
          fix: { type: 'removeCourse', courseCode: empty.courseCode },
        });
      }
    }

    if (suggestions.length > 1) {
      addUnique(suggestions, {
        id: 'relax-all-soft',
        title: 'Hoặc mở lại toàn bộ điều kiện lọc',
        detail: 'Giữ nguyên các môn đã chọn, bỏ tạm mọi bộ lọc giờ/CTĐT.',
        actionLabel: 'Đặt lại điều kiện',
        fix: { type: 'relaxAllSoft' },
      });
    }
    return { suggestions };
  }

  // TIER B: Every course has candidates, so check pairwise conflicts first
  for (let i = 0; i < baseSlots.length; i++) {
    for (let j = i + 1; j < baseSlots.length; j++) {
      const a = baseSlots[i];
      const b = baseSlots[j];
      if (!hasAnyTimeOverlapFree(a.units, b.units, constraints.allowAltWeeks, constraints.requireLunchBreak, meta)) {
        const rawA = a.isLab
          ? courseInfos.find((c) => c.code === a.courseCode)?.labUnits || []
          : courseInfos.find((c) => c.code === a.courseCode)?.mainUnits || [];
        const rawB = b.isLab
          ? courseInfos.find((c) => c.code === b.courseCode)?.labUnits || []
          : courseInfos.find((c) => c.code === b.courseCode)?.mainUnits || [];
        const compatibleIfOpen = hasAnyTimeOverlapFree(rawA, rawB, true, false, meta);

        if (!compatibleIfOpen) {
          addUnique(suggestions, {
            id: `pair-hard-${a.key}-${b.key}`,
            title: `${a.courseCode} trùng giờ hoàn toàn với ${b.courseCode}`,
            detail: 'Tất cả lớp của 2 môn này đều chồng giờ nhau.',
            actionLabel: `Bỏ ${b.courseCode}`,
            fix: { type: 'removeCourse', courseCode: b.courseCode },
          });
        } else {
          addUnique(suggestions, {
            id: `pair-soft-${a.key}-${b.key}`,
            title: `${a.courseCode} xung đột với ${b.courseCode} theo điều kiện hiện tại`,
            detail: '2 môn này xếp chung được nếu nới lỏng buổi nghỉ / CTĐT / nghỉ trưa.',
            actionLabel: 'Đặt lại điều kiện',
            fix: { type: 'relaxAllSoft' },
          });
        }
        if (suggestions.length >= 3) return { suggestions };
      }
    }
  }

  const hasAnyBlock = Object.values(constraints.timeMatrix || {}).some((v) => v === 'block');
  const softOnlyMatrix: TimeMatrix = {};
  for (const [k, v] of Object.entries(constraints.timeMatrix || {})) {
    if (v !== 'block') softOnlyMatrix[k] = v;
  }

  // TIER C: Test relaxing each active constraint globally
  const relaxCandidates: Array<{
    active: boolean;
    title: string;
    detail: string;
    label: string;
    patch: Partial<HardConstraints>;
    clearEx?: boolean;
    fix: ConflictSuggestion['fix'];
  }> = [
    {
      active: constraints.noOrphanDay,
      title: 'Tùy chọn "Không để ngày học lẻ" đang chặn hết lịch',
      detail: 'Tắt ràng buộc cứng này để xem các lịch vẫn có thể xếp được.',
      label: 'Cho phép ngày lẻ',
      patch: { noOrphanDay: false },
      fix: { type: 'relaxNoOrphanDay' },
    },
    {
      active: (constraints.minDays ?? 1) > 1,
      title: `Yêu cầu đi học tối thiểu ${constraints.minDays} ngày/tuần quá chặt`,
      detail: 'Giảm số ngày tối thiểu xuống 1 để tìm được lịch.',
      label: 'Bỏ giới hạn tối thiểu ngày',
      patch: { minDays: 1 },
      fix: { type: 'relaxMinDays' },
    },
    {
      active: constraints.maxDays < 6,
      title: `Giới hạn tối đa ${constraints.maxDays} ngày/tuần quá chặt`,
      detail: 'Tăng lên 6 ngày/tuần để xếp đủ tất cả môn.',
      label: 'Tăng lên 6 ngày',
      patch: { maxDays: 6 },
      fix: { type: 'relaxMaxDays' },
    },
    {
      active: constraints.maxPeriodsPerDay < 12,
      title: `Giới hạn ${constraints.maxPeriodsPerDay} tiết/ngày quá chặt`,
      detail: 'Tăng lên 12 tiết/ngày để tìm được lịch.',
      label: 'Tăng lên 12 tiết',
      patch: { maxPeriodsPerDay: 12 },
      fix: { type: 'relaxMaxPeriods' },
    },
    {
      active: constraints.requireLunchBreak,
      title: `Bắt buộc nghỉ trưa ${meta.lunchMinGapMin} phút đang chặn lịch`,
      detail: 'Tắt ràng buộc cứng nghỉ trưa để xếp chung được các môn.',
      label: 'Tắt bắt buộc trưa',
      patch: { requireLunchBreak: false },
      fix: { type: 'relaxLunch' },
    },
    {
      active: constraints.friendMode === 'hard' && constraints.friendClassIds.length > 0,
      title: 'Lớp bạn bè bắt buộc đang xung đột giờ',
      detail: 'Đổi sang chế độ Ưu tiên trùng.',
      label: 'Đổi sang Ưu tiên',
      patch: { friendMode: 'soft' },
      fix: { type: 'relaxFriendMode' },
    },
    {
      active: constraints.minStartMin > 0 || constraints.maxEndMin < 1440,
      title: 'Biên giờ học sớm/muộn đang quá hẹp',
      detail: `Mở rộng cho phép học từ ${formatMinutes(meta.earlyStartMin)} đến tối.`,
      label: 'Mở rộng giờ',
      patch: { minStartMin: 0, maxEndMin: 1440 },
      fix: { type: 'relaxTimeBounds' },
    },
    {
      active: constraints.programs.length > 0,
      title: `Bộ lọc CTĐT (${constraints.programs.join(', ')}) quá hẹp`,
      detail: 'Cho phép ghép thêm lớp từ CTĐT khác.',
      label: 'Mở tất cả CTĐT',
      patch: { programs: [] },
      fix: { type: 'relaxPrograms' },
    },
    {
      active: constraints.wave !== 'ALL',
      title: `Đợt mở ${constraints.wave} không xếp đủ lịch`,
      detail: 'Mở tất cả các đợt (AB, A, B).',
      label: 'Mở tất cả đợt',
      patch: { wave: 'ALL' },
      fix: { type: 'relaxWave' },
    },
    {
      active: constraints.hideFreshman,
      title: 'Tùy chọn ẩn lớp năm nhất đang chặn tổ hợp cuối',
      detail: 'Hiện lại cả lớp dành cho khóa mới.',
      label: 'Hiện lớp năm nhất',
      patch: { hideFreshman: false },
      fix: { type: 'relaxFreshman' },
    },
    {
      active: constraints.onlyOpenSlots,
      title: 'Lọc chỉ lớp còn slot đang loại hết phương án',
      detail: 'Hiện cả các lớp đã đủ sĩ số dự kiến.',
      label: 'Hiện cả lớp đầy',
      patch: { onlyOpenSlots: false },
      fix: { type: 'relaxOnlyOpen' },
    },
    {
      active: (constraints.blockedTimeRanges?.length ?? 0) > 0,
      title: 'Khung giờ bận cụ thể đang chặn hết tổ hợp',
      detail: 'Xóa các khung giờ bận cụ thể để tìm lại phương án.',
      label: 'Xóa giờ bận cụ thể',
      patch: { blockedTimeRanges: [] },
      fix: { type: 'clearBlockedRanges' },
    },
    {
      active: hasAnyBlock,
      title: 'Các ô bận trên lịch rảnh đang chặn hết tổ hợp',
      detail: 'Xóa các ô bận để tìm lại phương án.',
      label: 'Xóa các ô bận',
      patch: { timeMatrix: softOnlyMatrix },
      fix: { type: 'clearAllBlocks' },
    },
    {
      active: excludedClasses.length > 0,
      title: `Đang ẩn / báo Full ${excludedClasses.length} lớp`,
      detail: 'Khôi phục các lớp đã ẩn để mở lại phương án.',
      label: 'Khôi phục lớp ẩn',
      patch: {},
      clearEx: true,
      fix: { type: 'clearExcluded' },
    },
  ];

  for (const rc of relaxCandidates) {
    if (!rc.active) continue;
    const nextC = { ...constraints, ...rc.patch };
    const testSlots = buildSlots(
      courseInfos,
      includeLabCourses,
      pinnedClasses,
      rc.clearEx ? [] : excludedClasses,
      nextC,
      meta
    );
    const res = runCoreSearch(testSlots, {
      ...input,
      constraints: nextC,
      excludedClasses: rc.clearEx ? [] : excludedClasses,
      topK: 3,
      maxValid: 3,
      timeLimitMs: 250,
    });
    if (res.results.length > 0) {
      addUnique(suggestions, {
        id: rc.fix.type,
        title: rc.title,
        detail: rc.detail,
        actionLabel: rc.label,
        fix: rc.fix,
      });
      if (suggestions.length >= 3) return { suggestions };
    }
  }

  // TIER D: Test relaxing ALL soft/optional filters at once
  const openSlots = buildSlots(courseInfos, includeLabCourses, {}, [], OPEN_CONSTRAINTS, meta);
  const openRes = runCoreSearch(openSlots, {
    ...input,
    constraints: OPEN_CONSTRAINTS,
    pinnedClasses: {},
    excludedClasses: [],
    topK: 3,
    maxValid: 3,
    timeLimitMs: 400,
  });
  if (openRes.results.length > 0) {
    addUnique(suggestions, {
      id: 'relax-all-combo',
      title: 'Nhiều điều kiện kết hợp đang chặn nhau',
      detail: 'Từng điều kiện riêng lẻ vẫn OK, nhưng gộp lại thì hết lịch.',
      actionLabel: 'Đặt lại điều kiện',
      fix: { type: 'relaxAllSoft' },
    });
    return { suggestions };
  }

  // TIER E: Even with ALL constraints removed, these courses cannot fit together.
  // Greedy check to pinpoint exact offending course(s).
  const orderedSlots = [...baseSlots].sort((a, b) => a.units.length - b.units.length);
  const kept: typeof orderedSlots = [];
  const culprits: string[] = [];
  for (const slot of orderedSlots) {
    const trial = [...kept, slot];
    const r = runCoreSearch(trial, { ...input, topK: 1, maxValid: 1, timeLimitMs: 180 });
    if (r.results.length > 0) {
      kept.push(slot);
    } else {
      culprits.push(slot.courseCode);
    }
  }
  if (culprits.length > 0) {
    for (const code of culprits.slice(0, 3)) {
      addUnique(suggestions, {
        id: `drop-${code}`,
        title: `Không xếp chung được môn ${code}`,
        detail: 'Thử bỏ môn này để xếp lịch cho các môn còn lại.',
        actionLabel: `Bỏ ${code}`,
        fix: { type: 'removeCourse', courseCode: code },
      });
    }
  } else {
    // Final guaranteed actionable fallback
    addUnique(suggestions, {
      id: 'relax-all-final',
      title: 'Tổ hợp hiện tại vượt quá khả năng xếp không trùng',
      detail: 'Hãy đặt lại toàn bộ bộ lọc hoặc bớt 1 môn có ít lớp.',
      actionLabel: 'Đặt lại điều kiện',
      fix: { type: 'relaxAllSoft' },
    });
  }

  return { suggestions };
}

export function solveSchedules(input: SolverInput, onProgress?: ProgressCallback): SolverOutput {
  const t0 = Date.now();
  if (input.courseInfos.length === 0) {
    return { results: [], totalFound: 0, capped: false, pruned: false, elapsedMs: 0, conflict: null, courseCandidateCounts: {} };
  }

  const meta = input.schoolMeta ?? HUST_SCHEDULE_META;
  const slots = buildSlots(
    input.courseInfos,
    input.includeLabCourses,
    input.pinnedClasses,
    input.excludedClasses,
    input.constraints,
    meta
  );
  const courseCandidateCounts = computeCandidateCounts(slots);

  const { results, totalFound, capped, pruned } = runCoreSearch(slots, input, onProgress);
  const elapsedMs = Date.now() - t0;

  if (results.length === 0) {
    return {
      results: [],
      totalFound: 0,
      capped: false,
      pruned: false,
      elapsedMs,
      conflict: explainZeroResults(input),
      courseCandidateCounts,
    };
  }

  return { results, totalFound, capped, pruned, elapsedMs, conflict: null, courseCandidateCounts };
}

export interface ReplacementOption {
  unit: ScheduleUnit;
  /** True when it meets at exactly the same times as the full class: nothing else in the timetable moves. */
  sameTime: boolean;
  /** Fits with every kept class and the hard constraints. */
  fits: boolean;
  /** Why it does not fit: the kept classes it clashes with, or the broken constraint. */
  conflictsWith: string[];
  reason: string | null;
  /** Full schedule (kept classes + this one) when every other course is kept, so a score can be shown. */
  schedule: RankedSchedule | null;
}

export interface ReplacementInput {
  courseInfo: CourseInfo;
  isLab: boolean;
  /** The unit that cannot be registered. */
  fullUnit: ScheduleUnit;
  /** Classes the student keeps (already registered); the other courses are left to the solver. */
  keptUnits: ScheduleUnit[];
  /** Whether keptUnits covers every other course of the schedule, so the result is a complete timetable. */
  complete: boolean;
  excludedClasses: string[];
  constraints: HardConstraints;
  sortMode: SolverInput['sortMode'];
  weights: SolverInput['weights'];
  priority: SolverInput['priority'];
  schoolMeta?: SchoolScheduleMeta;
}

/**
 * Lists the other classes of one course that could replace a class the student cannot register,
 * checked against the classes they keep with the same clash and constraint rules as the solver.
 * Fitting options come first (same-time ones, then by score), clashing ones after with the reason.
 */
export function findReplacements(input: ReplacementInput): ReplacementOption[] {
  const { courseInfo, isLab, fullUnit, keptUnits, constraints } = input;
  const meta = input.schoolMeta ?? HUST_SCHEDULE_META;
  const excludedSet = new Set([...input.excludedClasses, fullUnit.primaryClassId]);
  const friendIds = constraints.friendClassIds.map((id) => id.trim()).filter(Boolean);
  const friendHardSet = constraints.friendMode === 'hard' ? new Set(friendIds) : new Set<string>();
  const pool = (isLab ? courseInfo.labUnits : courseInfo.mainUnits).filter((u) => u.unitId !== fullUnit.unitId);
  const allowed = new Set(filterUnits(pool, constraints, excludedSet, undefined, friendHardSet, meta).map((u) => u.unitId));

  const sig = (u: ScheduleUnit) =>
    u.sessions
      .map((s) => `${s.day},${s.startMin},${s.endMin},${s.weeksMask}`)
      .sort()
      .join(';');
  const fullSig = sig(fullUnit);
  const kept = keptUnits.map(compileUnit);
  const keptSessions = kept.flatMap((k) => k.sessions);

  const options: ReplacementOption[] = [];
  for (const unit of pool) {
    if (excludedSet.has(unit.primaryClassId) || unit.classIds.some((id) => excludedSet.has(id))) continue;
    const cu = compileUnit(unit);
    const conflictsWith: string[] = [];
    for (const k of kept) {
      const clash = cu.sessions.some((a) =>
        k.sessions.some(
          (b) =>
            sessionsConflict(a, b, constraints.allowAltWeeks) ||
            (constraints.requireLunchBreak && (violatesLunch([b], a, meta) || violatesLunch([a], b, meta)))
        )
      );
      if (clash) conflictsWith.push(k.unit.courseCode);
    }

    let reason: string | null = null;
    if (!allowed.has(unit.unitId)) reason = 'Không hợp mong muốn của bạn (ô bận, CTĐT, giờ học…)';
    const combined = [...keptUnits, unit];
    if (!reason && conflictsWith.length === 0) {
      const days = new Set(combined.flatMap((u) => u.sessions.map((s) => s.day)));
      if (days.size > constraints.maxDays) reason = `Vượt quá ${constraints.maxDays} ngày học/tuần`;
      else if (input.complete && days.size < (constraints.minDays ?? 1)) {
        reason = `Ít hơn ${constraints.minDays} ngày học/tuần`;
      } else if (constraints.maxPeriodsPerDay < 12) {
        for (const day of days) {
          const daySessions = [...keptSessions, ...cu.sessions].filter((s) => s.day === day);
          if (computePeakDailyPeriods(daySessions) > constraints.maxPeriodsPerDay) {
            reason = `Quá ${constraints.maxPeriodsPerDay} tiết trong một ngày`;
            break;
          }
        }
      }
      if (!reason && input.complete && constraints.noOrphanDay) {
        const byDay: CompactSession[][] = [];
        for (const s of [...keptSessions, ...cu.sessions]) (byDay[s.day] ??= []).push(s.compact);
        const { orphanDays } = classifyOrphanAndRareDaysFromCompact(byDay, constraints.orphanMaxPeriods ?? 3);
        if (orphanDays.length > 0) reason = `Tạo ngày học lẻ (${orphanDays.map((d) => `T${d}`).join(', ')})`;
      }
    }
    if (!reason && conflictsWith.length > 0) reason = `Trùng giờ với ${conflictsWith.join(', ')}`;

    const fits = reason === null;
    let schedule: RankedSchedule | null = null;
    if (fits && input.complete) {
      const { metrics, breakdown } = evaluateSchedule(combined, friendIds, {
        timeMatrix: constraints.timeMatrix,
        orphanMaxPeriods: constraints.orphanMaxPeriods,
        schoolMeta: meta,
      });
      schedule = {
        id: combined.map((u) => u.unitId).sort().join('|'),
        units: combined,
        score: computeWeightedScore(breakdown, input.weights),
        breakdown,
        metrics,
      };
    }
    options.push({ unit, sameTime: sig(unit) === fullSig, fits, conflictsWith, reason, schedule });
  }

  const seats = (u: ScheduleUnit) => (u.maxEnroll > 0 ? u.maxEnroll - u.enrolled : -1);
  options.sort((a, b) => {
    if (a.fits !== b.fits) return a.fits ? -1 : 1;
    if (a.sameTime !== b.sameTime) return a.sameTime ? -1 : 1;
    if (a.schedule && b.schedule) {
      const c = compareRanked(a.schedule, b.schedule, input.sortMode, input.weights, input.priority);
      if (c !== 0) return c;
    }
    return seats(b.unit) - seats(a.unit) || (a.unit.primaryClassId < b.unit.primaryClassId ? -1 : 1);
  });
  return options;
}
