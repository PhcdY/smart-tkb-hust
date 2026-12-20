import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseWeeksToBitmask, parseTimeRange, extractBuildingPrefix, normalizeVi } from '../parser/weekTimeParser';
import { parseExcelArrayBuffer } from '../parser/excelParser';
import { solveSchedules } from '../solver/solverEngine';
import { SORT_PRESETS } from '../scoring/scoreEngine';
import { generateIcsContent } from '../export/icsExporter';
import { parseVietnameseCommand } from '../actions/schedulerActions';
import type { HardConstraints } from '../types';

const BASE_CONSTRAINTS: HardConstraints = {
  programs: ['CT CHUẨN'],
  wave: 'ALL',
  hideFreshman: false,
  onlyOpenSlots: false,
  allowAltWeeks: true,
  requireLunchBreak: true,
  maxDays: 5,
  maxPeriodsPerDay: 10,
  minStartMin: 405,
  maxEndMin: 1050,
  halfDayOff: ['7-am', '7-pm'],
  detailBusy: [],
  useDetailBusy: false,
  excludeTerms: [],
  friendClassIds: [],
  friendMode: 'soft',
};

describe('weekTimeParser', () => {
  it('parses standard week ranges and Excel float quirks', () => {
    const std = parseWeeksToBitmask('24-31,33-41');
    const mask = BigInt('0x' + std.maskHex);
    expect((mask & (1n << 24n)) !== 0n).toBe(true);
    expect((mask & (1n << 32n)) !== 0n).toBe(false);
    expect((mask & (1n << 41n)) !== 0n).toBe(true);

    const float1 = parseWeeksToBitmask('33.340000000000003');
    const m1 = BigInt('0x' + float1.maskHex);
    expect((m1 & (1n << 33n)) !== 0n).toBe(true);
    expect((m1 & (1n << 34n)) !== 0n).toBe(true);
    expect(float1.label).toBe('33,34');

    const float2 = parseWeeksToBitmask('37.4');
    const m2 = BigInt('0x' + float2.maskHex);
    expect((m2 & (1n << 37n)) !== 0n).toBe(true);
    expect((m2 & (1n << 40n)) !== 0n).toBe(true);
    expect(float2.label).toBe('37,40');

    expect(parseWeeksToBitmask('NULL').maskHex).toBe('0');
  });

  it('parses time ranges and building prefixes', () => {
    const t = parseTimeRange('0645-0910', 1, 3, 'Sáng');
    expect(t?.startMin).toBe(405);
    expect(t?.endMin).toBe(550);
    expect(t?.shift).toBe('morning');

    const t2 = parseTimeRange('13:15-14:55');
    expect(t2?.startMin).toBe(795);
    expect(t2?.endMin).toBe(895);

    expect(extractBuildingPrefix('D3-5-201')).toBe('D3-5');
    expect(extractBuildingPrefix('C7-103')).toBe('C7');
    expect(extractBuildingPrefix('Online')).toBeNull();
    expect(normalizeVi('Đại học Bách Khoa')).toBe('dai hoc bach khoa');
  });
});

describe('excelParser + solverEngine + exporters on real TKB.xlsx', () => {
  const xlsxPath = path.resolve('..', 'soan-tkb-hust', 'static', 'TKB.xlsx');
  if (!fs.existsSync(xlsxPath)) {
    // The original Excel file is not part of this repository.
    it.skip('needs ../soan-tkb-hust/static/TKB.xlsx', () => {});
    return;
  }
  const buf = fs.readFileSync(xlsxPath);
  const arrayBuffer = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
  const ds = parseExcelArrayBuffer(arrayBuffer, { schoolId: 'hust' });

  it('parses real HUST TKB.xlsx accurately', () => {
    expect(ds.courseList.length).toBeGreaterThan(1300);
    expect(ds.cohortMax).toBe(69);
    expect(ds.programs).toContain('CT CHUẨN');

    const mi = ds.courses['MI1121'];
    expect(mi).toBeDefined();
    expect(mi.hasLinkedClasses).toBe(true);
    const linked = mi.mainUnits.find((u) => u.linkedClassId !== null);
    expect(linked).toBeDefined();
    expect(linked!.classIds.length).toBe(2);
    expect(linked!.sessions.length).toBeGreaterThanOrEqual(2);
  });

  it('solves 5 real courses without time+week overlap', () => {
    const codes = ['MI1121', 'AC2060', 'AC2070', 'BF2020', 'SSH1131'];
    const infos = codes.map((c) => ds.courses[c]);
    const out = solveSchedules({
      courseInfos: infos,
      includeLabCourses: [],
      pinnedClasses: {},
      excludedClasses: [],
      constraints: BASE_CONSTRAINTS,
      sortMode: 'presets',
      weights: SORT_PRESETS[0].weights,
      priority: ['fewDays', 'sleepIn', 'minGaps'],
      topK: 200,
    });

    expect(out.results.length).toBeGreaterThan(0);
    expect(out.conflict).toBeNull();

    // Verify zero time+week conflict on top result
    const top = out.results[0];
    const allSessions = top.units.flatMap((u) => u.sessions);
    for (let i = 0; i < allSessions.length; i++) {
      for (let j = i + 1; j < allSessions.length; j++) {
        const a = allSessions[i];
        const b = allSessions[j];
        if (a.day !== b.day) continue;
        const timeOverlap = a.startMin < b.endMin && b.startMin < a.endMin;
        if (!timeOverlap) continue;
        const weekOverlap = (BigInt('0x' + a.weeksMask) & BigInt('0x' + b.weeksMask)) !== 0n;
        expect(weekOverlap).toBe(false);
      }
    }

    // Export .ics check
    const ics = generateIcsContent(top, '20242');
    expect(ics).toContain('BEGIN:VCALENDAR');
    expect(ics).toContain('BEGIN:VEVENT');
    expect(ics).toContain('END:VCALENDAR');
  });

  it('is deterministic and returns the exact top K of every combination', () => {
    const infos = ['MI1121', 'AC2060', 'AC2070', 'BF2020', 'SSH1131'].map((c) => ds.courses[c]);
    const open: HardConstraints = { ...BASE_CONSTRAINTS, programs: [], requireLunchBreak: false, maxDays: 6, maxPeriodsPerDay: 12 };
    for (const sortMode of ['presets', 'priority'] as const) {
      const input = {
        courseInfos: infos,
        includeLabCourses: [],
        pinnedClasses: {},
        excludedClasses: [],
        constraints: open,
        sortMode,
        weights: SORT_PRESETS[0].weights,
        priority: ['sleepIn', 'fewDays', 'lunchBreak'] as ['sleepIn', 'fewDays', 'lunchBreak'],
      };
      const a = solveSchedules({ ...input, topK: 50 });
      const b = solveSchedules({ ...input, topK: 50 });
      const everything = solveSchedules({ ...input, topK: 1e9 });
      expect(a.capped).toBe(false);
      expect(a.results.map((r) => r.id)).toEqual(b.results.map((r) => r.id));
      expect(a.results.map((r) => r.id)).toEqual(everything.results.slice(0, 50).map((r) => r.id));
    }
  });

  it('stops at the chosen limit, with the same result every time', () => {
    const infos = ['MI1121', 'BF2020', 'SSH1131'].map((c) => ds.courses[c]);
    const input = {
      courseInfos: infos,
      includeLabCourses: [],
      pinnedClasses: {},
      excludedClasses: [],
      constraints: { ...BASE_CONSTRAINTS, programs: [], requireLunchBreak: false, maxDays: 6, maxPeriodsPerDay: 12 },
      sortMode: 'presets' as const,
      weights: SORT_PRESETS[0].weights,
      priority: ['fewDays', 'sleepIn', 'minGaps'] as ['fewDays', 'sleepIn', 'minGaps'],
      topK: 30,
      maxValid: 500,
    };
    const a = solveSchedules(input);
    const b = solveSchedules(input);
    expect(a.capped).toBe(true);
    expect(a.totalFound).toBe(500);
    expect(a.results.map((r) => r.id)).toEqual(b.results.map((r) => r.id));
  });

  it('supports Pin and Exclude (markClassFull)', () => {
    const infos = ['MI1121', 'AC2060', 'AC2070'].map((c) => ds.courses[c]);
    const targetPin = infos[1].mainUnits[0].primaryClassId; // AC2060
    const out = solveSchedules({
      courseInfos: infos,
      includeLabCourses: [],
      pinnedClasses: { AC2060: targetPin },
      excludedClasses: [],
      constraints: BASE_CONSTRAINTS,
      sortMode: 'presets',
      weights: SORT_PRESETS[0].weights,
      priority: ['fewDays', 'sleepIn', 'minGaps'],
      topK: 20,
    });
    expect(out.results.length).toBeGreaterThan(0);
    expect(out.results.every((r) => r.metrics.allClassIds.includes(targetPin))).toBe(true);

    const outEx = solveSchedules({
      courseInfos: infos,
      includeLabCourses: [],
      pinnedClasses: {},
      excludedClasses: [targetPin],
      constraints: BASE_CONSTRAINTS,
      sortMode: 'presets',
      weights: SORT_PRESETS[0].weights,
      priority: ['fewDays', 'sleepIn', 'minGaps'],
      topK: 20,
    });
    expect(outEx.results.every((r) => !r.metrics.allClassIds.includes(targetPin))).toBe(true);
  });

  it('explains zero results when over-constrained', () => {
    const infos = ['AC2060', 'AC2070'].map((c) => ds.courses[c]);
    const out = solveSchedules({
      courseInfos: infos,
      includeLabCourses: [],
      pinnedClasses: {},
      excludedClasses: [],
      constraints: {
        ...BASE_CONSTRAINTS,
        halfDayOff: ['2-am', '2-pm', '3-am', '3-pm', '4-am', '4-pm', '5-am', '5-pm', '6-am', '6-pm', '7-am', '7-pm'],
      },
      sortMode: 'presets',
      weights: SORT_PRESETS[0].weights,
      priority: ['fewDays', 'sleepIn', 'minGaps'],
    });
    expect(out.results.length).toBe(0);
    expect(out.courseCandidateCounts['AC2060']).toBe(0);
    expect(out.conflict).not.toBeNull();
    expect(out.conflict!.suggestions.length).toBeGreaterThan(0);
  });

  it('handles multi-week TN sessions without false maxPeriodsPerDay pruning', () => {
    const tnCourse = {
      code: 'TN1001',
      name: 'Thí nghiệm mẫu',
      credits: 1,
      hasLinkedClasses: false,
      hasLabTrack: false,
      labUnits: [],
      mainUnits: [
        {
          unitId: '999001',
          courseCode: 'TN1001',
          courseName: 'Thí nghiệm mẫu',
          credits: 1,
          classIds: ['999001'],
          primaryClassId: '999001',
          linkedClassId: null,
          primaryType: 'TN',
          isLabTrack: false,
          program: 'CT CHUẨN',
          wave: 'AB',
          note: '',
          lecturer: '',
          teachingType: '',
          enrolled: 10,
          maxEnroll: 30,
          isFreshman: false,
          // 10 sessions on Monday across 10 different weeks (3 periods each -> naive sum = 30, real peak = 3!)
          sessions: Array.from({ length: 10 }, (_, idx) => ({
            day: 2,
            startMin: 405,
            endMin: 550,
            startPeriod: 1,
            endPeriod: 3,
            shift: 'morning' as const,
            weeksMask: (1n << BigInt(24 + idx)).toString(16),
            weeksLabel: String(24 + idx),
            room: 'C4-111',
            building: 'C4',
            sessionType: 'TN',
          })),
        },
      ],
    };

    const out = solveSchedules({
      courseInfos: [tnCourse],
      includeLabCourses: [],
      pinnedClasses: {},
      excludedClasses: [],
      constraints: {
        ...BASE_CONSTRAINTS,
        programs: [],
        halfDayOff: [],
        maxPeriodsPerDay: 6,
      },
      sortMode: 'presets',
      weights: SORT_PRESETS[0].weights,
      priority: ['fewDays', 'sleepIn', 'minGaps'],
    });
    expect(out.results.length).toBe(1);
    expect(out.results[0].metrics.dailyPeriods[2]).toBe(3);
  });

  it('pinpoints exact time-bound and pairwise course conflicts', () => {
    const mkUnit = (code: string, id: string, day: number, startMin: number, endMin: number) => ({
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
      sessions: [
        {
          day,
          startMin,
          endMin,
          startPeriod: 1,
          endPeriod: 3,
          shift: 'morning' as const,
          weeksMask: (1n << 24n).toString(16),
          weeksLabel: '24',
          room: 'D3-101',
          building: 'D3',
          sessionType: 'LT+BT',
        },
      ],
    });

    const a = { code: 'AAA1', name: 'A', credits: 2, hasLinkedClasses: false, hasLabTrack: false, labUnits: [], mainUnits: [mkUnit('AAA1', '1', 2, 405, 550)] };
    const b = { code: 'BBB1', name: 'B', credits: 2, hasLinkedClasses: false, hasLabTrack: false, labUnits: [], mainUnits: [mkUnit('BBB1', '2', 2, 405, 550)] };

    // Pairwise overlap
    const pairOut = solveSchedules({
      courseInfos: [a, b],
      includeLabCourses: [],
      pinnedClasses: {},
      excludedClasses: [],
      constraints: { ...BASE_CONSTRAINTS, programs: [], halfDayOff: [], requireLunchBreak: false },
      sortMode: 'presets',
      weights: SORT_PRESETS[0].weights,
      priority: ['fewDays', 'sleepIn', 'minGaps'],
    });
    expect(pairOut.results.length).toBe(0);
    expect(pairOut.conflict?.suggestions[0].fix.type).toBe('removeCourse');

    // Time bound cutoff
    const timeOut = solveSchedules({
      courseInfos: [a],
      includeLabCourses: [],
      pinnedClasses: {},
      excludedClasses: [],
      constraints: { ...BASE_CONSTRAINTS, programs: [], halfDayOff: [], minStartMin: 720 },
      sortMode: 'presets',
      weights: SORT_PRESETS[0].weights,
      priority: ['fewDays', 'sleepIn', 'minGaps'],
    });
    expect(timeOut.results.length).toBe(0);
    expect(timeOut.conflict?.suggestions.some((s) => s.fix.type === 'relaxTimeBounds')).toBe(true);
  });

  it('parses Vietnamese commands cleanly', () => {
    const cmd = parseVietnameseCommand('Cho t ngủ nướng và nghỉ thứ 6');
    expect(cmd.presetId).toBe('sleepin');
    expect(cmd.addHalfDayOff).toEqual(['6-am', '6-pm']);
  });
});
