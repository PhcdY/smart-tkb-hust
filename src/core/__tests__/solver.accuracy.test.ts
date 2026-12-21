/**
 * Accuracy checks for the solver against an independent brute force.
 *
 * For many random scenarios (random courses, days off, max days, lunch rule, alternate weeks, programs,
 * hidden and pinned classes, ranking presets), this file:
 *  1. enumerates EVERY combination of classes with a simple loop written here, not the solver's code,
 *  2. checks each returned schedule against the rules (no clash, filters, pins, hidden classes),
 *  3. checks the solver's best scores equal the brute force's best scores, and its count equals
 *     the number of distinct timetables,
 *  4. checks the "replacement class" finder: an option is offered as fitting exactly when it is valid.
 *
 * Run it with: npm test
 */
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { findReplacements, solveSchedules } from '../solver/solverEngine';
import { computePeakDailyPeriods, computeWeightedScore, evaluateSchedule, sessionPeriods, SORT_PRESETS } from '../scoring/scoreEngine';
import { halfDayOffToMatrix, sessionSlots } from '../timeSlots';
import type { CourseInfo, HardConstraints, ParsedDataset, ScheduleUnit, Session, SortCriterionKey } from '../types';

const ds = JSON.parse(fs.readFileSync(path.resolve('public/data/hust-20242.json'), 'utf8')) as ParsedDataset;

// Deterministic random numbers, so a failure can be reproduced.
let seed = 20261219;
const rnd = () => {
  seed = (seed * 1103515245 + 12345) & 0x7fffffff;
  return seed / 0x7fffffff;
};
const pick = <T,>(arr: T[]) => arr[Math.floor(rnd() * arr.length)];

const mask = (s: Session) => BigInt('0x' + (s.weeksMask || '0'));

/** The rules, written independently of the solver. */
function unitAllowed(u: ScheduleUnit, c: HardConstraints, excluded: Set<string>, pinned: string | undefined): boolean {
  if (pinned) return u.primaryClassId === pinned || u.classIds.includes(pinned);
  if (u.classIds.some((id) => excluded.has(id)) || excluded.has(u.primaryClassId)) return false;
  if (c.programs.length > 0 && !c.programs.includes(u.program)) return false;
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
}

function clash(a: Session, b: Session, allowAltWeeks: boolean): boolean {
  if (a.day !== b.day || !(a.startMin < b.endMin && b.startMin < a.endMin)) return false;
  if (!allowAltWeeks) return true;
  const ma = mask(a);
  const mb = mask(b);
  return ma === 0n || mb === 0n || (ma & mb) !== 0n;
}

function tightLunch(a: Session, b: Session): boolean {
  const [first, second] = a.endMin <= b.startMin ? [a, b] : b.endMin <= a.startMin ? [b, a] : [null, null];
  if (!first || !second || first.day !== second.day) return false;
  const crossesLunch = first.endMin >= 680 && first.endMin <= 760 && second.startMin >= 720 && second.startMin <= 810;
  if (!crossesLunch) return false;
  const ma = mask(first);
  const mb = mask(second);
  const sameWeeks = ma === 0n || mb === 0n || (ma & mb) !== 0n;
  return sameWeeks && second.startMin - first.endMin < 40;
}

function scheduleValid(units: ScheduleUnit[], c: HardConstraints): boolean {
  const sessions = units.flatMap((u) => u.sessions);
  for (let i = 0; i < units.length; i++) {
    for (let j = i + 1; j < units.length; j++) {
      for (const a of units[i].sessions) {
        for (const b of units[j].sessions) {
          if (clash(a, b, c.allowAltWeeks)) return false;
          if (c.requireLunchBreak && tightLunch(a, b)) return false;
        }
      }
    }
  }
  const days = new Set(sessions.map((s) => s.day));
  if (days.size > c.maxDays) return false;
  if (c.maxPeriodsPerDay < 12) {
    for (const d of days) {
      const peak = computePeakDailyPeriods(
        sessions
          .filter((s) => s.day === d)
          .map((s) => ({ startMin: s.startMin, endMin: s.endMin, weeksMask: mask(s), periods: sessionPeriods(s) }))
      );
      if (peak > c.maxPeriodsPerDay) return false;
    }
  }
  return true;
}

/** Same timetable = same times, weeks and buildings for every course. */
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

const POOL = Object.values(ds.courses).filter((c) => c.mainUnits.length >= 2 && c.mainUnits.length <= 40);
const HALF_DAYS = ['2-am', '2-pm', '3-am', '3-pm', '4-am', '4-pm', '5-am', '5-pm', '6-am', '6-pm', '7-am', '7-pm'];

function randomScenario() {
  // 3–5 courses with at most ~30k combinations, so the brute force stays fast.
  for (;;) {
    const n = 3 + Math.floor(rnd() * 3);
    const courses: CourseInfo[] = [];
    while (courses.length < n) {
      const c = pick(POOL);
      if (!courses.includes(c)) courses.push(c);
    }
    const size = courses.reduce((p, c) => p * c.mainUnits.length, 1);
    if (size > 30000) continue;

    const constraints: HardConstraints = {
      ...BASE,
      timeMatrix: halfDayOffToMatrix(HALF_DAYS.filter(() => rnd() < 0.12)),
      maxDays: pick([4, 5, 6, 6]),
      requireLunchBreak: rnd() < 0.3,
      allowAltWeeks: rnd() < 0.8,
      maxPeriodsPerDay: pick([8, 10, 12, 12]),
      programs: rnd() < 0.2 ? ['CT CHUẨN'] : [],
    };
    const excluded = courses.flatMap((c) => (rnd() < 0.3 ? [pick(c.mainUnits).primaryClassId] : []));
    const pinned: Record<string, string> = {};
    if (rnd() < 0.25) {
      const c = pick(courses);
      pinned[c.code] = pick(c.mainUnits).primaryClassId;
    }
    const preset = pick(SORT_PRESETS);
    const sortMode = rnd() < 0.3 ? ('priority' as const) : ('presets' as const);
    const priority: [SortCriterionKey, SortCriterionKey, SortCriterionKey] = [
      pick(['fewDays', 'sleepIn', 'finishEarly'] as SortCriterionKey[]),
      pick(['minGaps', 'lunchBreak'] as SortCriterionKey[]),
      pick(['balancedDays', 'easyRegister'] as SortCriterionKey[]),
    ];
    return { courses, constraints, excluded, pinned, weights: preset.weights, sortMode, priority };
  }
}

function bruteForce(sc: ReturnType<typeof randomScenario>) {
  const excluded = new Set(sc.excluded);
  const lists = sc.courses.map((c) => c.mainUnits.filter((u) => unitAllowed(u, sc.constraints, excluded, sc.pinned[c.code])));
  const best = new Map<string, number>();
  const pickNow: ScheduleUnit[] = [];
  const walk = (d: number) => {
    if (d === lists.length) {
      if (!scheduleValid(pickNow, sc.constraints)) return;
      const { breakdown } = evaluateSchedule(pickNow, [], {
        timeMatrix: sc.constraints.timeMatrix,
        orphanMaxPeriods: sc.constraints.orphanMaxPeriods,
      });
      const score = computeWeightedScore(breakdown, sc.weights);
      const key = layoutKey(pickNow);
      best.set(key, Math.max(best.get(key) ?? -1, score));
      return;
    }
    for (const u of lists[d]) {
      pickNow.push(u);
      walk(d + 1);
      pickNow.pop();
    }
  };
  walk(0);
  return best;
}

describe('solver accuracy against an independent brute force', () => {
  const scenarios = Array.from({ length: 30 }, randomScenario);

  it.each(scenarios.map((sc, i) => [i, sc] as const))('scenario %i', (_i, sc) => {
    const out = solveSchedules({
      courseInfos: sc.courses,
      includeLabCourses: [],
      pinnedClasses: sc.pinned,
      excludedClasses: sc.excluded,
      constraints: sc.constraints,
      sortMode: sc.sortMode,
      weights: sc.weights,
      priority: sc.priority,
      topK: 40,
    });
    const brute = bruteForce(sc);

    // Same answer to "is there any timetable?"
    expect(out.results.length > 0).toBe(brute.size > 0);
    expect(out.capped).toBe(false);

    // Every returned timetable follows every rule.
    const excluded = new Set(sc.excluded);
    for (const r of out.results) {
      expect(r.units.map((u) => u.courseCode).sort()).toEqual(sc.courses.map((c) => c.code).sort());
      expect(scheduleValid(r.units, sc.constraints)).toBe(true);
      for (const u of r.units) expect(unitAllowed(u, sc.constraints, excluded, sc.pinned[u.courseCode])).toBe(true);
      expect(brute.has(layoutKey(r.units))).toBe(true);
    }

    // No duplicate timetables.
    expect(new Set(out.results.map((r) => layoutKey(r.units))).size).toBe(out.results.length);

    // Count: every distinct timetable was found (unless some were skipped because they cannot reach the top).
    if (!out.pruned) expect(out.totalFound).toBe(brute.size);

    // In score mode, the K best scores are exactly the brute force's K best.
    if (sc.sortMode === 'presets') {
      const bruteTop = [...brute.values()].sort((a, b) => b - a).slice(0, out.results.length);
      expect(out.results.map((r) => r.score)).toEqual(bruteTop);
    }
  });

  it('offers a replacement class exactly when it fits the kept classes', () => {
    let checked = 0;
    for (const sc of scenarios) {
      const out = solveSchedules({
        courseInfos: sc.courses,
        includeLabCourses: [],
        pinnedClasses: {},
        excludedClasses: sc.excluded,
        constraints: sc.constraints,
        sortMode: 'presets',
        weights: sc.weights,
        priority: sc.priority,
        topK: 1,
      });
      const best = out.results[0];
      if (!best) continue;
      for (const full of best.units) {
        const kept = best.units.filter((u) => u !== full);
        const course = sc.courses.find((c) => c.code === full.courseCode)!;
        const options = findReplacements({
          courseInfo: course,
          isLab: false,
          fullUnit: full,
          keptUnits: kept,
          complete: true,
          excludedClasses: sc.excluded,
          constraints: sc.constraints,
          sortMode: 'presets',
          weights: sc.weights,
          priority: sc.priority,
        });
        const excluded = new Set([...sc.excluded, full.primaryClassId]);
        for (const o of options) {
          expect(o.unit.unitId).not.toBe(full.unitId);
          const valid = unitAllowed(o.unit, sc.constraints, excluded, undefined) && scheduleValid([...kept, o.unit], sc.constraints);
          expect(o.fits).toBe(valid);
          checked++;
        }
      }
    }
    expect(checked).toBeGreaterThan(100);
  });
});
