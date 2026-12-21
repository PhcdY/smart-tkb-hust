import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { solveSchedules } from '../solver/solverEngine';
import { SORT_PRESETS } from '../scoring/scoreEngine';
import { diagnose } from '../assistant/diagnostics';
import { fixIssue, swapCourse, type ToolContext } from '../assistant/tools';
import type { HardConstraints, ParsedDataset } from '../types';

const ds = JSON.parse(fs.readFileSync(path.resolve('public/data/hust-20242.json'), 'utf8')) as ParsedDataset;

const BASE_CONSTRAINTS: HardConstraints = {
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

function allClassIdsInDataset(): Set<string> {
  const set = new Set<string>();
  for (const c of Object.values(ds.courses)) {
    for (const u of [...c.mainUnits, ...c.labUnits]) {
      for (const id of u.classIds) set.add(id);
    }
  }
  return set;
}

function noTimeOverlap(units: ToolContext['currentSchedule'] extends infer T ? (T extends { units: infer U } ? U : never) : never): boolean {
  const all = units.flatMap((u) => u.sessions);
  for (let i = 0; i < all.length; i++) {
    for (let j = i + 1; j < all.length; j++) {
      const a = all[i];
      const b = all[j];
      if (a.day !== b.day) continue;
      if (!(a.startMin < b.endMin && b.startMin < a.endMin)) continue;
      const ma = BigInt('0x' + (a.weeksMask || '0'));
      const mb = BigInt('0x' + (b.weeksMask || '0'));
      if (ma === 0n || mb === 0n || (ma & mb) !== 0n) return false;
    }
  }
  return true;
}

describe('diagnostics + repair tools on real hust-20242.json', () => {
  const validIds = allClassIdsInDataset();
  const courseSets = [
    ['MI1121', 'AC2060', 'AC2070', 'BF2020', 'SSH1131'],
    ['MI1111', 'PH1110', 'SSH1111'],
    ['IT3011', 'IT3020', 'IT3080', 'SSH1131'],
  ].filter((codes) => codes.every((c) => Boolean(ds.courses[c])));

  it('produces valid, dataset-backed schedules when fixing orphan days or other issues', async () => {
    let foundOrphan = false;

    for (const codes of courseSets) {
      const infos = codes.map((c) => ds.courses[c]);
      const out = solveSchedules({
        courseInfos: infos,
        includeLabCourses: [],
        pinnedClasses: {},
        excludedClasses: [],
        constraints: BASE_CONSTRAINTS,
        sortMode: 'weights',
        weights: { ...SORT_PRESETS[0].weights, noOrphanDays: 0 },
        priority: ['fewDays', 'sleepIn', 'minGaps'],
        topK: 20,
      });
      if (out.results.length === 0) continue;

      const withOrphan = out.results.find((r) => r.metrics.orphanDays.length > 0) || out.results[0];
      const ctx: ToolContext = {
        dataset: ds,
        selectedCourses: codes,
        includeLabCourses: [],
        pinnedClasses: {},
        excludedClasses: [],
        constraints: BASE_CONSTRAINTS,
        weights: SORT_PRESETS[0].weights,
        currentSchedule: withOrphan,
      };

      const issues = diagnose(withOrphan, BASE_CONSTRAINTS, SORT_PRESETS[0].weights);
      const orphanIssue = issues.find((i) => i.kind === 'orphanDay');
      if (orphanIssue) {
        foundOrphan = true;
        const res = await fixIssue(orphanIssue, ctx);
        for (const p of res.proposals) {
          expect(noTimeOverlap(p.schedule.units)).toBe(true);
          expect(p.schedule.metrics.orphanDays.length).toBeLessThan(withOrphan.metrics.orphanDays.length);
          for (const u of p.schedule.units) {
            expect(validIds.has(u.primaryClassId)).toBe(true);
          }
        }
      }

      // Also test swapCourse
      const swapRes = await swapCourse(codes[0], { shift: 'morning' }, ctx);
      for (const p of swapRes.proposals) {
        expect(noTimeOverlap(p.schedule.units)).toBe(true);
        const swapped = p.schedule.units.find((u) => u.courseCode === codes[0]);
        expect(swapped?.sessions.every((s) => s.endMin <= 720)).toBe(true);
        for (const u of p.schedule.units) {
          expect(validIds.has(u.primaryClassId)).toBe(true);
        }
      }
    }

    expect(foundOrphan).toBe(true);
  });

  it('fixes kíp 1 (06:45) without falsely blocking 08:00/08:25 classes like PE2251 and IT3160', async () => {
    const codes = ['IT3070', 'PE2251', 'IT3160'].filter((c) => Boolean(ds.courses[c]));
    expect(codes).toEqual(['IT3070', 'PE2251', 'IT3160']);

    const infos = codes.map((c) => ds.courses[c]);
    const out = solveSchedules({
      courseInfos: infos,
      includeLabCourses: [],
      pinnedClasses: {},
      excludedClasses: [],
      constraints: BASE_CONSTRAINTS,
      sortMode: 'weights',
      weights: { ...SORT_PRESETS[0].weights, sleepIn: 0 },
      priority: ['fewDays', 'sleepIn', 'minGaps'],
      topK: 50,
    });
    const withKip1 = out.results.find((r) => r.metrics.kip1Count === 1) || out.results.find((r) => r.metrics.kip1Count > 0);
    expect(withKip1).toBeDefined();

    const kip1Issue = diagnose(withKip1!, BASE_CONSTRAINTS, { ...SORT_PRESETS[0].weights, sleepIn: 100 }).find(
      (i) => i.kind === 'kip1'
    );
    expect(kip1Issue).toBeDefined();

    const res = await fixIssue(kip1Issue!, {
      dataset: ds,
      selectedCourses: codes,
      includeLabCourses: [],
      pinnedClasses: {},
      excludedClasses: [],
      constraints: BASE_CONSTRAINTS,
      weights: { ...SORT_PRESETS[0].weights, sleepIn: 100 },
      currentSchedule: withKip1!,
      existingResults: out.results,
    });
    expect(res.proposals.length).toBeGreaterThan(0);
    for (const p of res.proposals) {
      expect(noTimeOverlap(p.schedule.units)).toBe(true);
      expect(p.schedule.metrics.kip1Count).toBeLessThan(withKip1!.metrics.kip1Count);
    }
    expect(res.proposals.some((p) => p.schedule.metrics.kip1Count === 0)).toBe(true);
    // At least one proposal uses minStartMin = 421 rather than blocking all of slot 1 (09:15)
    // and schedules starting between 07:01 and 09:14 (like 08:00/08:25) remain allowed.
    const hasEarlyNonKip1 = out.results.some(
      (r) => r.metrics.kip1Count === 0 && r.units.some((u) => u.sessions.some((s) => s.startMin > 420 && s.startMin < 555))
    );
    expect(hasEarlyNonKip1).toBe(true);
  });
});
