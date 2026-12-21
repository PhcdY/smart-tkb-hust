import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { solveSchedules } from '../solver/solverEngine';
import { computePeakDailyPeriods, computeWeightedScore, evaluateSchedule, sessionPeriods, SORT_PRESETS } from '../scoring/scoreEngine';
import {
  classifyOrphanAndRareDays,
  computeMaxConsecutivePeriods,
  halfDayOffToMatrix,
  isRegularSession,
  sessionPeriodsCount,
  sessionSlots,
} from '../timeSlots';
import { migratePersistedState } from '../../store/useSchedulerStore';
import type { CourseInfo, HardConstraints, MatrixCell, ParsedDataset, ScheduleUnit, Session, TimeMatrix } from '../types';

const ds = JSON.parse(fs.readFileSync(path.resolve('public/data/hust-20242.json'), 'utf8')) as ParsedDataset;

const makeMask = (weeks: number[]) => {
  let m = 0n;
  for (const w of weeks) m |= 1n << BigInt(w);
  return m.toString(16);
};

const mkSession = (
  day: number,
  startMin: number,
  endMin: number,
  startPeriod: number,
  endPeriod: number,
  weeks: number[]
): Session => ({
  day,
  startMin,
  endMin,
  startPeriod,
  endPeriod,
  shift: startMin < 720 ? 'morning' : endMin <= 1060 ? 'afternoon' : 'evening',
  weeksMask: makeMask(weeks),
  weeksLabel: weeks.join(','),
  room: 'D3-101',
  building: 'D3',
  sessionType: 'LT+BT',
});

const mkUnit = (code: string, id: string, sessions: Session[]): ScheduleUnit => ({
  unitId: id,
  courseCode: code,
  courseName: code,
  credits: 2,
  classIds: [id],
  primaryClassId: id,
  linkedClassId: null,
  primaryType: 'LT+BT',
  isLabTrack: false,
  program: 'CT CHUẨN',
  wave: 'AB',
  note: '',
  lecturer: '',
  teachingType: '',
  enrolled: 10,
  maxEnroll: 50,
  isFreshman: false,
  sessions,
});

const BASE: HardConstraints = {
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

describe('timeSlots: regular, orphan, rare, consecutive periods', () => {
  it('treats 3-week lab day as rareDays, NOT orphanDays, and short regular day as orphanDays', () => {
    const lab3Weeks = mkSession(4, 405, 550, 1, 3, [25, 27, 29]); // 3 weeks (< 6)
    const reg2Periods = mkSession(5, 750, 840, 1, 2, [24, 25, 26, 27, 28, 29, 30, 31]); // 8 weeks (>= 6)
    const reg6PeriodsA = mkSession(2, 405, 550, 1, 3, [24, 25, 26, 27, 28, 29, 30]);
    const reg6PeriodsB = mkSession(2, 560, 705, 4, 6, [24, 25, 26, 27, 28, 29, 30]);

    expect(isRegularSession(lab3Weeks)).toBe(false);
    expect(isRegularSession(reg2Periods)).toBe(true);

    const byDay: Session[][] = [];
    byDay[2] = [reg6PeriodsA, reg6PeriodsB];
    byDay[4] = [lab3Weeks];
    byDay[5] = [reg2Periods];

    const res = classifyOrphanAndRareDays(byDay, 3);
    expect(res.rareDays).toEqual([4]);
    expect(res.orphanDays).toEqual([5]);
    expect(computeMaxConsecutivePeriods(byDay)).toBe(6);
  });

  it('computes max consecutive periods per week monotonically', () => {
    const s1 = mkSession(2, 405, 550, 1, 3, [24, 25, 26, 27, 28, 29]);
    const s2 = mkSession(2, 560, 705, 4, 6, [24, 25, 26, 27, 28, 29]); // gap 10m -> chain of 6
    const s3 = mkSession(2, 720, 810, 1, 2, [24, 25, 26, 27, 28, 29]); // gap 15m -> chain of 8
    const sAlt = mkSession(2, 720, 810, 1, 2, [31, 32, 33, 34, 35, 36]); // different week -> does not extend

    const byDayA: Session[][] = [];
    byDayA[2] = [s1, s2, sAlt];
    expect(computeMaxConsecutivePeriods(byDayA)).toBe(6);

    const byDayB: Session[][] = [];
    byDayB[2] = [s1, s2, s3];
    expect(computeMaxConsecutivePeriods(byDayB)).toBe(8);
  });

  it('converts halfDayOff and detailBusy accurately to TimeMatrix', () => {
    expect(halfDayOffToMatrix(['2-am', '6-pm'])).toEqual({
      '2-1': 'block',
      '2-2': 'block',
      '6-3': 'block',
      '6-4': 'block',
      '6-5': 'block',
    });
    expect(halfDayOffToMatrix(['2-am'], ['3-1', '5-4'], true)).toEqual({
      '3-1': 'block',
      '5-4': 'block',
    });
  });

  it('handles HHMM clock values stored in startPeriod/endPeriod safely', () => {
    expect(sessionPeriodsCount({ startPeriod: 645, endPeriod: 745, startMin: 405, endMin: 465 })).toBe(1);
    expect(sessionPeriodsCount({ startPeriod: 1500, endPeriod: 1700, startMin: 900, endMin: 1020 })).toBe(2);

    for (const info of Object.values(ds.courses)) {
      for (const u of [...info.mainUnits, ...(info.labUnits || [])]) {
        for (const s of u.sessions) {
          const p = sessionPeriodsCount(s);
          expect(p).toBeGreaterThanOrEqual(1);
          expect(p).toBeLessThanOrEqual(12);
        }
      }
    }
  });
});

describe('migratePersistedState', () => {
  it('migrates legacy halfDayOff, detailBusy, priority mode, old weights, and bookmarks cleanly', () => {
    const u1 = mkUnit('AAA1', '1001', [mkSession(2, 405, 550, 1, 3, [24, 25, 26, 27, 28, 29, 30])]);
    const legacyState = {
      selectedCourses: ['AAA1'],
      constraints: {
        programs: ['CT CHUẨN'],
        wave: 'ALL',
        hideFreshman: false,
        onlyOpenSlots: false,
        allowAltWeeks: true,
        requireLunchBreak: false,
        maxDays: 5,
        maxPeriodsPerDay: 12,
        minStartMin: 0,
        maxEndMin: 1440,
        halfDayOff: ['6-am', '6-pm'],
        detailBusy: ['3-1'],
        useDetailBusy: false,
        excludeTerms: [],
        friendClassIds: [],
        friendMode: 'soft',
      },
      sortMode: 'priority',
      priority: ['sleepIn', 'fewDays', 'minGaps'],
      weights: { fewDays: 80, sleepIn: 50 },
      customPresets: [{ id: 'c1', label: 'Cũ', weights: { fewDays: 90 }, isCustom: true }],
      bookmarks: [
        {
          id: '1001',
          label: 'Cũ',
          savedAt: 1,
          schedule: { id: '1001', units: [u1], score: 0, breakdown: {}, metrics: {} },
        },
      ],
    };

    const migrated = migratePersistedState(legacyState, 0) as Record<string, any>;
    expect(migrated.constraints.timeMatrix).toEqual({
      '6-1': 'block',
      '6-2': 'block',
      '6-3': 'block',
      '6-4': 'block',
      '6-5': 'block',
    });
    expect(migrated.constraints.halfDayOff).toEqual([]);
    expect(migrated.constraints.detailBusy).toEqual([]);
    expect(migrated.constraints.useDetailBusy).toBe(false);
    expect(migrated.constraints.minDays).toBe(1);
    expect(migrated.constraints.noOrphanDay).toBe(false);
    expect(migrated.constraints.orphanMaxPeriods).toBe(3);

    expect(migrated.sortMode).toBe('weights');
    expect(migrated.weights.sleepIn).toBe(100);
    expect(migrated.weights.fewDays).toBe(65);
    expect(migrated.weights.minGaps).toBe(30);
    expect(migrated.weights.timeMatrix).toBe(100);
    expect(migrated.weights.noOrphanDays).toBe(0);
    expect(migrated.weights.noMarathon).toBe(0);

    expect(migrated.customPresets[0].weights.fewDays).toBe(90);
    expect(migrated.customPresets[0].weights.noOrphanDays).toBe(0);

    expect(migrated.bookmarks[0].schedule.metrics.orphanDays).toEqual([2]);
    expect(migrated.bookmarks[0].schedule.breakdown.noOrphanDays).toBe(65);

    // detailBusy takes precedence when useDetailBusy is true
    const detailMigrated = migratePersistedState(
      {
        constraints: { ...legacyState.constraints, useDetailBusy: true },
      },
      0
    ) as Record<string, any>;
    expect(detailMigrated.constraints.timeMatrix).toEqual({ '3-1': 'block' });
  });
});

describe('solver accuracy with TimeMatrix, minDays, noOrphanDay, blockedTimeRanges, exceptClassIds (200 seeds)', () => {
  const POOL = Object.values(ds.courses).filter((c) => c.mainUnits.length >= 2 && c.mainUnits.length <= 24);
  const mask = (s: Session) => BigInt('0x' + (s.weeksMask || '0'));

  let seed = 987654321;
  const rnd = () => {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    return seed / 0x7fffffff;
  };
  const pick = <T,>(arr: T[]) => arr[Math.floor(rnd() * arr.length)];

  const unitAllowed = (u: ScheduleUnit, c: HardConstraints, excluded: Set<string>, pinned?: string): boolean => {
    if (pinned) return u.primaryClassId === pinned || u.classIds.includes(pinned);
    if (u.classIds.some((id) => excluded.has(id)) || excluded.has(u.primaryClassId)) return false;
    const exceptSet = new Set(c.exceptClassIds || []);
    const isExempt = exceptSet.has(u.primaryClassId) || u.classIds.some((id) => exceptSet.has(id));
    if (!isExempt) {
      for (const s of u.sessions) {
        if (s.startMin < c.minStartMin || s.endMin > c.maxEndMin) return false;
        for (const k of sessionSlots(s)) {
          if (c.timeMatrix?.[`${s.day}-${k}`] === 'block') return false;
        }
        for (const r of c.blockedTimeRanges || []) {
          if (r.day === s.day && s.startMin < r.endMin && s.endMin > r.startMin) return false;
        }
      }
    }
    return true;
  };

  const clash = (a: Session, b: Session, allowAltWeeks: boolean) => {
    if (a.day !== b.day || !(a.startMin < b.endMin && b.startMin < a.endMin)) return false;
    if (!allowAltWeeks) return true;
    const ma = mask(a);
    const mb = mask(b);
    return ma === 0n || mb === 0n || (ma & mb) !== 0n;
  };

  const scheduleValid = (units: ScheduleUnit[], c: HardConstraints): boolean => {
    const sessions = units.flatMap((u) => u.sessions);
    for (let i = 0; i < units.length; i++) {
      for (let j = i + 1; j < units.length; j++) {
        for (const a of units[i].sessions) {
          for (const b of units[j].sessions) {
            if (clash(a, b, c.allowAltWeeks)) return false;
          }
        }
      }
    }
    const byDay: Session[][] = [];
    const days = new Set<number>();
    for (const s of sessions) {
      days.add(s.day);
      (byDay[s.day] ??= []).push(s);
    }
    if (days.size > c.maxDays || days.size < c.minDays) return false;
    if (c.noOrphanDay && classifyOrphanAndRareDays(byDay, c.orphanMaxPeriods).orphanDays.length > 0) {
      return false;
    }
    if (c.maxPeriodsPerDay < 12) {
      for (const d of days) {
        const peak = computePeakDailyPeriods(
          byDay[d].map((s) => ({ startMin: s.startMin, endMin: s.endMin, weeksMask: mask(s), periods: sessionPeriods(s) }))
        );
        if (peak > c.maxPeriodsPerDay) return false;
      }
    }
    return true;
  };

  const layoutKey = (units: ScheduleUnit[]) =>
    units
      .map(
        (u) =>
          u.courseCode +
          ':' +
          u.sessions
            .map((s) => `${s.day},${s.startMin},${s.endMin},${s.weeksMask},${s.building || ''}`)
            .sort()
            .join(';')
      )
      .sort()
      .join('|');

  it('matches brute force across 200 random matrix + new constraint scenarios', () => {
    let validScenarios = 0;
    for (let i = 0; i < 200; i++) {
      let courses: CourseInfo[] = [];
      for (;;) {
        const n = 3 + Math.floor(rnd() * 2); // 3..4 courses
        courses = [];
        while (courses.length < n) {
          const c = pick(POOL);
          if (!courses.includes(c)) courses.push(c);
        }
        const size = courses.reduce((p, c) => p * c.mainUnits.length, 1);
        if (size <= 6000) break;
      }

      const matrix: TimeMatrix = {};
      for (let d = 2; d <= 7; d++) {
        for (let k = 1; k <= 5; k++) {
          const r = rnd();
          if (r < 0.08) matrix[`${d}-${k}`] = 'block' as MatrixCell;
          else if (r < 0.2) matrix[`${d}-${k}`] = -1;
          else if (r < 0.32) matrix[`${d}-${k}`] = 1;
        }
      }

      const minDays = pick([1, 1, 2, 3]);
      const maxDays = Math.max(minDays, pick([3, 4, 5, 6]));
      const blockedTimeRanges =
        rnd() < 0.3 ? [{ day: pick([2, 3, 4, 5, 6]), startMin: pick([405, 750, 840]), endMin: pick([550, 900, 1000]) }] : [];
      const exceptClassIds = rnd() < 0.25 ? [pick(pick(courses).mainUnits).primaryClassId] : [];
      const constraints: HardConstraints = {
        ...BASE,
        timeMatrix: matrix,
        minDays,
        maxDays,
        noOrphanDay: rnd() < 0.45,
        orphanMaxPeriods: pick([2, 3, 4]),
        blockedTimeRanges,
        exceptClassIds,
        allowAltWeeks: rnd() < 0.85,
      };
      const weights = pick(SORT_PRESETS).weights;

      const out = solveSchedules({
        courseInfos: courses,
        includeLabCourses: [],
        pinnedClasses: {},
        excludedClasses: [],
        constraints,
        sortMode: 'weights',
        weights,
        priority: ['fewDays', 'sleepIn', 'minGaps'],
        topK: 20,
      });

      const lists = courses.map((c) => c.mainUnits.filter((u) => unitAllowed(u, constraints, new Set())));
      const brute = new Map<string, number>();
      const cur: ScheduleUnit[] = [];
      const walk = (d: number) => {
        if (d === lists.length) {
          if (!scheduleValid(cur, constraints)) return;
          const { breakdown } = evaluateSchedule(cur, [], {
            timeMatrix: constraints.timeMatrix,
            orphanMaxPeriods: constraints.orphanMaxPeriods,
          });
          const score = computeWeightedScore(breakdown, weights);
          const k = layoutKey(cur);
          brute.set(k, Math.max(brute.get(k) ?? -1, score));
          return;
        }
        for (const u of lists[d]) {
          cur.push(u);
          walk(d + 1);
          cur.pop();
        }
      };
      walk(0);

      expect(out.results.length > 0, `seed ${i} feasibility mismatch`).toBe(brute.size > 0);
      if (brute.size > 0) validScenarios++;
      expect(out.capped).toBe(false);

      for (const r of out.results) {
        expect(scheduleValid(r.units, constraints), `seed ${i} invalid schedule`).toBe(true);
        expect(brute.has(layoutKey(r.units)), `seed ${i} missing in brute`).toBe(true);
      }

      if (!out.pruned) expect(out.totalFound, `seed ${i} count mismatch`).toBe(brute.size);
      const bruteTop = [...brute.values()].sort((a, b) => b - a).slice(0, out.results.length);
      expect(out.results.map((r) => r.score), `seed ${i} top-K scores mismatch`).toEqual(bruteTop);
    }
    expect(validScenarios).toBeGreaterThan(20);
  });
});

describe('TN lab track migration & solver integration', () => {
  it('flags labAutoDefaultApplied=false when migrating from v0..v4', () => {
    const migrated = migratePersistedState({ selectedCourses: ['IT3080', 'IT3090'], includeLabCourses: [] }, 4);
    expect(migrated.labAutoDefaultApplied).toBe(false);
  });

  it('schedules main + TN lab units without double-counting credits for IT3080 and IT3090', () => {
    const courses = [ds.courses['IT3080'], ds.courses['IT3090']];
    const out = solveSchedules({
      courseInfos: courses,
      includeLabCourses: ['IT3080', 'IT3090'],
      pinnedClasses: {},
      excludedClasses: [],
      constraints: {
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
      },
      sortMode: 'weights',
      weights: SORT_PRESETS[0].weights,
      priority: ['fewDays', 'sleepIn', 'minGaps'],
      topK: 10,
    });

    expect(out.results.length).toBeGreaterThan(0);
    expect(out.courseCandidateCounts['IT3080:TN']).toBe(ds.courses['IT3080'].labUnits.length);
    expect(out.courseCandidateCounts['IT3090:TN']).toBe(ds.courses['IT3090'].labUnits.length);
    for (const r of out.results) {
      expect(r.units.length).toBe(4);
      expect(r.units.filter((u) => u.isLabTrack).length).toBe(2);
      expect(r.metrics.allClassIds.length).toBe(4);
      expect(r.metrics.totalCredits).toBe(6);
    }
  });
});
