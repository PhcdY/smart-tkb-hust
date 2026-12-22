import * as XLSX from 'xlsx';
import { describe, expect, it } from 'vitest';
import { inspectWorkbook, parseExcelArrayBuffer, parseMultipleSheetsToDataset, parseRowsWithDiagnostics } from '../parser/excelParser';
import { getSchoolProfileById } from '../parser/schoolProfiles';
import { parseDay, parseTimeRange, parseWeeksToBitmask } from '../parser/weekTimeParser';
import { parseCombinedScheduleText } from '../parser/scheduleCellParser';
import { buildPaletteFromHex, getSchoolTheme } from '../theme/schoolThemes';
import { solveSchedules } from '../solver/solverEngine';
import { SORT_PRESETS, analyzeSchedule, evaluateSchedule, getSortCriteria } from '../scoring/scoreEngine';
import { getDatasetSchoolMeta, SCHOOL_SCHEDULE_METAS } from '../schoolMeta';
import { sessionSlots } from '../timeSlots';
import { diagnose } from '../assistant/diagnostics';
import { getSuggestedSamples } from '../nlp/lexicon';
import type { HardConstraints, ParsedDataset, ScheduleUnit } from '../types';

function makeWorkbookBuffer(
  sheets: Array<{ name: string; rows: unknown[][]; merges?: XLSX.Range[] }>
): ArrayBuffer {
  const wb = XLSX.utils.book_new();
  for (const s of sheets) {
    const ws = XLSX.utils.aoa_to_sheet(s.rows);
    if (s.merges) ws['!merges'] = s.merges;
    XLSX.utils.book_append_sheet(wb, ws, s.name);
  }
  const out = XLSX.write(wb, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer | Uint8Array;
  return out instanceof ArrayBuffer
    ? out
    : out.buffer.slice(out.byteOffset, out.byteOffset + out.byteLength);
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

function assertNoOverlap(ds: ParsedDataset, codes: string[]): void {
  const out = solveSchedules({
    courseInfos: codes.map((c) => ds.courses[c]),
    includeLabCourses: [],
    pinnedClasses: {},
    excludedClasses: [],
    constraints: OPEN_CONSTRAINTS,
    sortMode: 'presets',
    weights: SORT_PRESETS[0].weights,
    priority: ['fewDays', 'sleepIn', 'minGaps'],
    topK: 20,
  });
  expect(out.results.length).toBeGreaterThan(0);
  const top = out.results[0];
  const all = top.units.flatMap((u) => u.sessions);
  for (let i = 0; i < all.length; i++) {
    for (let j = i + 1; j < all.length; j++) {
      const a = all[i];
      const b = all[j];
      if (a.day !== b.day) continue;
      const tHit = a.startMin < b.endMin && b.startMin < a.endMin;
      if (!tHit) continue;
      const wHit =
        a.weeksMask === '0' ||
        b.weeksMask === '0' ||
        (BigInt('0x' + a.weeksMask) & BigInt('0x' + b.weeksMask)) !== 0n;
      expect(wHit).toBe(false);
    }
  }
}

describe('weekTimeParser multi-school edge cases', () => {
  it('distinguishes Vietnamese "Thứ 2" from English "Thu"', () => {
    expect(parseDay('Thứ 2')).toBe(2);
    expect(parseDay('Thứ hai')).toBe(2);
    expect(parseDay('Thứ 5')).toBe(5);
    expect(parseDay('Thu')).toBe(5);
    expect(parseDay('Thursday')).toBe(5);
    expect(parseDay('Mon')).toBe(2);
    expect(parseDay('CN')).toBe(8);
  });

  it('parses Edusoft positional week masks without breaking HUST week quirks', () => {
    const pos = parseWeeksToBitmask('--3456-89012---');
    const pm = BigInt('0x' + pos.maskHex);
    expect((pm & (1n << 1n)) !== 0n).toBe(false);
    expect((pm & (1n << 3n)) !== 0n).toBe(true);
    expect((pm & (1n << 6n)) !== 0n).toBe(true);
    expect((pm & (1n << 7n)) !== 0n).toBe(false);
    expect((pm & (1n << 8n)) !== 0n).toBe(true);
    expect((pm & (1n << 12n)) !== 0n).toBe(true);

    const pure15 = parseWeeksToBitmask('123456789012345');
    const p15 = BigInt('0x' + pure15.maskHex);
    expect((p15 & (1n << 1n)) !== 0n).toBe(true);
    expect((p15 & (1n << 15n)) !== 0n).toBe(true);
    expect((p15 & (1n << 16n)) !== 0n).toBe(false);

    // HUST regression
    const hustQuirk = parseWeeksToBitmask('37.4');
    const hm = BigInt('0x' + hustQuirk.maskHex);
    expect((hm & (1n << 37n)) !== 0n).toBe(true);
    expect((hm & (1n << 40n)) !== 0n).toBe(true);
  });

  it('parses visual period masks and combined schedule text', () => {
    const hcmut = getSchoolProfileById('hcmut');
    const t = parseTimeRange('---456-------', undefined, undefined, undefined, {
      schedule: hcmut.periodSchedule,
    });
    expect(t?.startPeriod).toBe(4);
    expect(t?.endPeriod).toBe(6);
    expect(t?.startMin).toBe(540); // 09:00
    expect(t?.endMin).toBe(710); // 11:50

    const combined = parseCombinedScheduleText('T2(1-3) A101; T5(4-6) B202', getSchoolProfileById('edusoft').periodSchedule);
    expect(combined.length).toBe(2);
    expect(combined[0].day).toBe(2);
    expect(combined[0].room).toBe('A101');
    expect(combined[1].day).toBe(5);
    expect(combined[1].room).toBe('B202');
  });
});

describe('multi-school workbook parsing & auto-detection', () => {
  it('parses DAV timetable with both Ca 1..4 and Tiết 1-3..10-12', () => {
    const buf = makeWorkbookBuffer([
      {
        name: 'TKB DAV HK1',
        rows: [
          ['HỌC VIỆN NGOẠI GIAO - THỜI KHÓA BIỂU HK1 2025'],
          ['Mã học phần', 'Tên học phần', 'Mã lớp', 'Tín chỉ', 'Thứ', 'Ca học', 'Phòng', 'Tuần'],
          ['QHQT101', 'Quan hệ quốc tế', 'QHQT101.01', 3, 2, 'Ca 1', 'A-201', '1-15'],
          ['QHQT101', 'Quan hệ quốc tế', 'QHQT101.02', 3, 3, 'Ca 2', 'A-202', '1-15'],
          ['LUAT201', 'Luật quốc tế', 'LUAT201.01', 3, 4, '3', 'B-301', '1-15'],
          ['LUAT201', 'Luật quốc tế', 'LUAT201.02', 3, 5, '10-12', 'B-302', '1-15'],
        ],
      },
    ]);

    const insp = inspectWorkbook(buf, 'TKB_DAV_HK1.xlsx');
    expect(insp.suggestedProfileId).toBe('dav');
    expect(insp.confidence).toBe('high');

    const davProfile = getSchoolProfileById('dav');
    const ds = parseExcelArrayBuffer(buf, { profile: davProfile, schoolId: 'dav', mapping: insp.suggestedMapping });
    const s1 = ds.courses['QHQT101'].mainUnits[0].sessions[0];
    expect(s1.startMin).toBe(420); // 07:00
    expect(s1.endMin).toBe(570); // 09:30

    const s2 = ds.courses['QHQT101'].mainUnits[1].sessions[0];
    expect(s2.startMin).toBe(585); // 09:45
    expect(s2.endMin).toBe(735); // 12:15

    const s4 = ds.courses['LUAT201'].mainUnits[1].sessions[0];
    expect(s4.startMin).toBe(930); // 15:30
    expect(s4.endMin).toBe(1080); // 18:00

    assertNoOverlap(ds, ['QHQT101', 'LUAT201']);
  });

  it('parses AJC multi-sheet workbook with vertical merges and 13:30 afternoon start', () => {
    const buf = makeWorkbookBuffer([
      {
        name: 'Hướng dẫn',
        rows: [['Ghi chú về thời khóa biểu Học viện Báo chí và Tuyên truyền']],
      },
      {
        name: 'K44',
        rows: [
          ['Mã học phần', 'Tên học phần', 'Lớp tín chỉ', 'Tín chỉ', 'Thứ', 'Tiết', 'Giảng đường', 'Tuần'],
          ['BAO101', 'Lý thuyết báo chí', 'BAO101-K44-01', 3, 2, '1-3', 'A1-201', '1-15'],
          ['', '', '', '', 4, '6-8', 'A1-202', '1-15'],
          ['BAO101', 'Lý thuyết báo chí', 'BAO101-K44-02', 3, 3, '6-8', 'B1-101', '1-15'],
        ],
        merges: [
          { s: { r: 1, c: 0 }, e: { r: 2, c: 0 } },
          { s: { r: 1, c: 1 }, e: { r: 2, c: 1 } },
          { s: { r: 1, c: 2 }, e: { r: 2, c: 2 } },
          { s: { r: 1, c: 3 }, e: { r: 2, c: 3 } },
        ],
      },
      {
        name: 'K45',
        rows: [
          ['Mã học phần', 'Tên học phần', 'Lớp tín chỉ', 'Tín chỉ', 'Thứ', 'Tiết', 'Giảng đường', 'Tuần'],
          ['PR102', 'Quan hệ công chúng', 'PR102-K45-01', 3, 5, '6-8', 'C1-301', '1-15'],
        ],
      },
    ]);

    const insp = inspectWorkbook(buf, 'TKB_AJC_HK1.xlsx');
    expect(insp.suggestedProfileId).toBe('ajc');
    expect(insp.sheets.length).toBe(3);

    const ajcProfile = getSchoolProfileById('ajc');
    const usable = insp.sheets.filter((s) => s.score >= 6);
    expect(usable.length).toBe(2);

    const { dataset } = parseMultipleSheetsToDataset(usable, { profile: ajcProfile, schoolId: 'ajc' });
    expect(dataset.courseList.length).toBe(2);

    const baoUnit = dataset.courses['BAO101'].mainUnits[0];
    expect(baoUnit.sessions.length).toBe(2); // inherited merged vertical row!
    expect(baoUnit.sessions[1].startMin).toBe(810); // 13:30
    expect(baoUnit.sessions[1].endMin).toBe(960); // 16:00

    assertNoOverlap(dataset, ['BAO101', 'PR102']);
  });

  it('parses Edusoft/PTIT without group-id collision, splits multi-line cells & links LT+TH', () => {
    const buf = makeWorkbookBuffer([
      {
        name: 'TKB',
        rows: [
          ['Mã MH', 'Tên MH', 'NMH', 'TTH', 'STC', 'Thứ', 'Tiết BĐ', 'Số tiết', 'Phòng', 'Tuần'],
          ['INT1154', 'Tin học cơ sở', '01', '', 3, '2\n5', '1\n7', '3\n2', 'A101\nB202', '123456789012345'],
          ['INT1154', 'Tin học cơ sở', '01', '01', 3, 3, 4, 2, 'Lab1', '--3456-89012---'],
          ['BAS1201', 'Giải tích 1', '01', '', 3, 4, 1, 3, 'C301', '123456789012345'],
        ],
      },
    ]);

    const insp = inspectWorkbook(buf, 'TKB_PTIT.xlsx');
    expect(insp.suggestedProfileId).toBe('edusoft');

    const ptitProfile = getSchoolProfileById('edusoft');
    const ds = parseExcelArrayBuffer(buf, { profile: ptitProfile, schoolId: 'edusoft' });

    // Both courses have NMH = "01", must NOT overwrite each other
    expect(ds.courses['INT1154']).toBeDefined();
    expect(ds.courses['BAS1201']).toBeDefined();

    // INT1154 should link LT (2 sessions) + TH (1 session) = 3 sessions
    const intUnit = ds.courses['INT1154'].mainUnits[0];
    expect(intUnit.sessions.length).toBe(3);
    expect(intUnit.linkedClassId).not.toBeNull();

    assertNoOverlap(ds, ['INT1154', 'BAS1201']);
  });

  it('parses ULIS (VNU) timetable with D-M corrupted periods, PHÒNG+GĐ, Zoom/LMS Tiết 13, QH cohorts & skipped non-open rows', () => {
    const wb = XLSX.utils.book_new();
    const rows: unknown[][] = [
      ['THỜI KHOÁ BIỂU MÔN CHUNG HỌC KỲ 2 NĂM HỌC 2026-2027 (dự kiến)'],
      ['QH2023, QH2024, QH2025, QH2026 học từ 18/01/2026.'],
      ['(SV QH2026 dự kiến đi học GDQPAN và GDTC từ 19/3/2027 đến 29/4/2027)'],
      [],
      ['STT', 'Mã học phần', 'Tên học phần', 'Số TC', 'Số tiết', 'Mã lớp học phần', 'Thứ', 'Tiết', 'PHÒNG', 'GĐ', 'Sĩ số', 'Ghi chú', 'Ngôn ngữ/\nĐơn vị giảng dạy', 'Đối tượng học', 'Họ và tên giáo viên', 'ĐT liên hệ'],
      [],
      ['', 'CÁC HỌC PHẦN DÀNH CHO SINH VIÊN KHÓA QH2026.F1'],
      // Row 8 (idx 7): PHI1006 merged block
      [1, 'PHI1006', 'Triết học Mác Lênin', 3, 3, 'PHI1006-01', 2, '1-3', 104, 'B2', 80, '', 'Tiếng Việt', 'QH2026 toàn trường', '', ''],
      ['', '', '', '', '', 'PHI1006-02', 2, '4-6', 104, 'B2', 80, '', '', '', '', ''],
      ['', '', '', '', '', '', '', '', '', '', '160*', '', '', '', '', ''], // subtotal row
      // Row 11 (idx 10): HIS1056 Zoom/LMS Tiết 13 + long GĐ note
      [2, 'HIS1056', 'Cơ sở văn hóa Việt Nam', 3, 3, 'HIS1056-01 (trực tuyến)', 3, 13, 'Zoom', 'Bắt đầu đi học sau 2 tuần học chính thức (có TB chi tiết sau)', 1300, 'Zoom và LMS', 'Tiếng Việt', 'QH2026 Nhật, Anh', 'Ngô Thanh Mai', ''],
      // Row 12 (idx 11): Non-open row & faculty-managed row & footnote asterisks
      [3, 'FLF1015', 'Học tập cùng cộng đồng', 3, 3, 'Không mở lớp ở HK2', '', '', '', '', '', '', '', 'QH2026', '', ''],
      [4, 'FLF1056', 'Tư duy phê phán', 3, 3, 'Khoa SPTA xây dựng TKB và xếp lớp cho sinh viên', '', '', '', '', 50, '', 'Tiếng Anh', 'QH2025', '', ''],
      [5, 'ENG2078***', 'Dự án giáo dục cách tân', 3, 3, 'ENG2078***-01', 5, '4-6', 506, 'B2', 30, '', 'K. Tâm lý', 'QH2026 CLC SP Anh', 'Nguyễn Thu Lệ Hằng', ''],
      // Row 15-17 (idx 14-16): PSF3010 with REAL Excel D-M date-formatted cells for "1-3", "4-6", "7-9", "10-12"
      [6, 'PSF3010', 'Phát triển nghề nghiệp', 3, 3, 'PSF3010-01', 4, 46082, 402, 'B2', 45, '', 'Tiếng Việt', 'QH2024 ngành Sư phạm', 'Đào Thị Diệu Linh', ''],
      ['', '', '', '', '', 'PSF3010-02', 4, 46177, 402, 'B2', 45, '', '', '', 'Đào Thị Diệu Linh', ''],
      ['', '', '', '', '', 'PSF3010-03', 5, 46272, 507, 'B2', 45, '', '', '', 'Tạ Nhật Ánh', ''],
      ['', '', '', '', '', 'PSF3010-04', 6, 46366, 301, 'B2', 45, '', '', '', 'Nguyễn Anh Tuấn', ''],
    ];
    const ws = XLSX.utils.aoa_to_sheet(rows);
    ws['!merges'] = [
      { s: { r: 0, c: 0 }, e: { r: 0, c: 13 } },
      { s: { r: 6, c: 1 }, e: { r: 6, c: 13 } },
      { s: { r: 7, c: 1 }, e: { r: 9, c: 1 } }, // B8:B10
      { s: { r: 7, c: 2 }, e: { r: 9, c: 2 } }, // C8:C10
      { s: { r: 7, c: 3 }, e: { r: 9, c: 3 } }, // D8:D10
      { s: { r: 7, c: 13 }, e: { r: 9, c: 13 } }, // N8:N10
      { s: { r: 14, c: 1 }, e: { r: 17, c: 1 } }, // B15:B18
      { s: { r: 14, c: 2 }, e: { r: 17, c: 2 } },
      { s: { r: 14, c: 3 }, e: { r: 17, c: 3 } },
      { s: { r: 14, c: 13 }, e: { r: 17, c: 13 } },
    ];
    // Mark H15..H18 as Excel numeric cells formatted as "D-M" (exact real-world ULIS quirk!)
    // Serial 46082 = 2026-03-01 (1-3), 46177 = 2026-06-04 (4-6), 46272 = 2026-09-07 (7-9), 46366 = 2026-12-10 (10-12)
    for (const [addr, serial, text] of [
      ['H15', 46082, '1-3'],
      ['H16', 46177, '4-6'],
      ['H17', 46272, '7-9'],
      ['H18', 46366, '10-12'],
    ] as const) {
      ws[addr] = { t: 'n', v: serial, z: 'D-M', w: text };
    }
    XLSX.utils.book_append_sheet(wb, ws, 'HK2 2627');
    const out = XLSX.write(wb, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer | Uint8Array;
    const buf = out instanceof ArrayBuffer ? out : out.buffer.slice(out.byteOffset, out.byteOffset + out.byteLength);

    const insp = inspectWorkbook(buf, 'ULIS_TKB_mon_chung_HK2_2627.xlsx');
    expect(insp.suggestedProfileId).toBe('ulis');
    expect(insp.confidence).toBe('high');
    expect(insp.suggestedMapping.building).toBe('GĐ');
    expect(insp.suggestedMapping.targetAudience).toBe('Đối tượng học');
    expect(insp.suggestedMapping.lecturer).toBe('Họ và tên giáo viên');

    const sh = insp.sheets[insp.bestSheetIndex];
    const { dataset, diagnostics } = parseRowsWithDiagnostics(sh.rows, {
      profile: getSchoolProfileById('ulis'),
      schoolId: 'ulis',
      headerRowIndex: sh.headerRowIndex,
      dataStartRow: sh.dataStartRow,
      headers: sh.headers,
      mapping: insp.suggestedMapping,
    });

    expect(diagnostics.skippedBadTime).toBe(0);
    expect(diagnostics.skippedCancelled).toBe(1); // Không mở lớp ở HK2
    expect(diagnostics.skippedNoSchedule).toBe(1); // Khoa SPTA xây dựng TKB...

    // PHI1006: 2 classes, PHÒNG + GĐ combined as B2-104, exact ULIS times, capacity in maxEnroll
    const phi = dataset.courses['PHI1006'];
    expect(phi.mainUnits.length).toBe(2);
    expect(phi.mainUnits[0].program).toBe('QH2026');
    expect(phi.mainUnits[0].enrolled).toBe(0);
    expect(phi.mainUnits[0].maxEnroll).toBe(80);
    expect(phi.mainUnits[0].sessions[0].room).toBe('B2-104');
    expect(phi.mainUnits[0].sessions[0].startMin).toBe(420); // 07:00
    expect(phi.mainUnits[0].sessions[0].endMin).toBe(575); // 09:35
    expect(phi.mainUnits[1].sessions[0].startMin).toBe(590); // 09:50
    expect(phi.mainUnits[1].sessions[0].endMin).toBe(745); // 12:25

    // HIS1056: Tiết 13 Zoom/LMS = 18:30-19:20, long GĐ text moved into note
    const his = dataset.courses['HIS1056'].mainUnits[0];
    expect(his.sessions[0].startMin).toBe(1110); // 18:30
    expect(his.sessions[0].endMin).toBe(1160); // 19:20
    expect(his.note).toContain('Bắt đầu đi học sau 2 tuần');

    // ENG2078*** normalized to ENG2078
    expect(dataset.courses['ENG2078']).toBeDefined();

    // PSF3010: ALL 4 Excel D-M corrupted period cells recovered!
    const psf = dataset.courses['PSF3010'];
    expect(psf.mainUnits.length).toBe(4);
    expect(psf.mainUnits[0].program).toBe('QH2024');
    expect(psf.mainUnits[0].sessions[0].startMin).toBe(420); // 1-3: 07:00
    expect(psf.mainUnits[1].sessions[0].startMin).toBe(590); // 4-6: 09:50
    expect(psf.mainUnits[2].sessions[0].startMin).toBe(780); // 7-9: 13:00
    expect(psf.mainUnits[3].sessions[0].startMin).toBe(950); // 10-12: 15:50

    assertNoOverlap(dataset, ['PHI1006', 'HIS1056', 'ENG2078', 'PSF3010']);
  });

  it('links VNU UET/HUS CL (Cả lớp) with N1/N2 lab/exercise subgroups without merging N1 and N2 together', () => {
    const buf = makeWorkbookBuffer([
      {
        name: 'UET',
        rows: [
          ['Mã MH', 'Tên môn học', 'Số tín chỉ', 'Mã LHP', 'Nhóm', 'Thứ', 'Tiết', 'Giảng đường'],
          ['INT2204', 'Lập trình hướng đối tượng', 3, 'INT2204 1', 'CL', 2, '1-3', '301-G2'],
          ['INT2204', 'Lập trình hướng đối tượng', 3, 'INT2204 1', 'N1', 4, '7-9', 'PM1-G2'],
          ['INT2204', 'Lập trình hướng đối tượng', 3, 'INT2204 1', 'N2', 5, '7-9', 'PM2-G2'],
          ['INT1001', 'Nhập môn CNTT', 2, 'INT1001 1', 'CL', 3, '1-3', '101-G2'],
        ],
      },
    ]);

    const insp = inspectWorkbook(buf, 'TKB_UET_CL_N1.xlsx');
    expect(insp.suggestedProfileId).toBe('vnu');
    const sh = insp.sheets[insp.bestSheetIndex];
    const { dataset } = parseRowsWithDiagnostics(sh.rows, {
      profile: getSchoolProfileById('vnu'),
      schoolId: 'vnu',
      headerRowIndex: sh.headerRowIndex,
      dataStartRow: sh.dataStartRow,
      headers: sh.headers,
      mapping: insp.suggestedMapping,
    });

    const oop = dataset.courses['INT2204'];
    expect(oop.hasLinkedClasses).toBe(true);
    expect(oop.mainUnits.length).toBe(2);
    expect(oop.mainUnits[0].primaryClassId).toBe('INT2204 1 (N1)');
    expect(oop.mainUnits[0].sessions.length).toBe(2);
    expect(oop.mainUnits[1].primaryClassId).toBe('INT2204 1 (N2)');
    expect(oop.mainUnits[1].sessions.length).toBe(2);

    // Standalone CL-only course stays intact
    expect(dataset.courses['INT1001'].mainUnits.length).toBe(1);
    expect(dataset.courses['INT1001'].mainUnits[0].sessions.length).toBe(1);

    assertNoOverlap(dataset, ['INT2204', 'INT1001']);
  });

  it('parses VNU/UET 2-row merged header', () => {
    const buf = makeWorkbookBuffer([
      {
        name: 'UET',
        rows: [
          ['Mã MH', 'Mã LHP', 'Tên môn học', 'Số tín chỉ', 'Thời gian', '', '', 'Giảng đường'],
          ['', '', '', '', 'Thứ', 'Tiết', 'Tuần', ''],
          ['INT2210', 'INT2210 1', 'Cấu trúc dữ liệu', 3, 2, '1-3', '1-15', '301-G2'],
          ['INT2210', 'INT2210 2', 'Cấu trúc dữ liệu', 3, 4, '7-9', '1-15', '205-G2'],
        ],
        merges: [
          { s: { r: 0, c: 4 }, e: { r: 0, c: 6 } },
        ],
      },
    ]);

    const insp = inspectWorkbook(buf, 'TKB_UET.xlsx');
    expect(insp.suggestedProfileId).toBe('vnu');
    const ds = parseExcelArrayBuffer(buf, { profile: getSchoolProfileById('vnu'), schoolId: 'vnu' });
    expect(ds.courses['INT2210'].mainUnits.length).toBe(2);
    expect(ds.courses['INT2210'].mainUnits[0].sessions[0].day).toBe(2);
    expect(ds.courses['INT2210'].mainUnits[0].sessions[0].room).toBe('301-G2');
  });

  it('parses UIT date ranges with Cách tuần = 2 and code-suffix linking', () => {
    const buf = makeWorkbookBuffer([
      {
        name: 'UIT',
        rows: [
          ['Mã MH', 'Tên MH', 'Mã lớp', 'TC', 'Thứ', 'Tiết', 'Phòng', 'Ngày BĐ', 'Ngày KT', 'Cách tuần'],
          ['IT001', 'Nhập môn lập trình', 'IT001.O11', 4, 2, '1-3', 'C101', '01/09/2025', '01/12/2025', 1],
          ['IT001', 'Nhập môn lập trình', 'IT001.O11.1', 4, 4, '6-8', 'B1.02', '01/09/2025', '01/12/2025', 2],
        ],
      },
    ]);

    const insp = inspectWorkbook(buf, 'UIT_HK1.xlsx');
    expect(insp.suggestedProfileId).toBe('uit');
    const ds = parseExcelArrayBuffer(buf, { profile: getSchoolProfileById('uit'), schoolId: 'uit' });
    expect(ds.courses['IT001'].hasLinkedClasses).toBe(true);
    const unit = ds.courses['IT001'].mainUnits[0];
    expect(unit.sessions.length).toBe(2);
    const biweeklyMask = BigInt('0x' + unit.sessions[1].weeksMask);
    expect((biweeklyMask & (1n << 1n)) !== 0n).toBe(true);
    expect((biweeklyMask & (1n << 2n)) !== 0n).toBe(false);
    expect((biweeklyMask & (1n << 3n)) !== 0n).toBe(true);
  });

  it('handles real-world AJC quirks: 3-row merged headers, day ranges (2-6, 2->CN), parenthetical period notes & year-less dates', () => {
    const buf = makeWorkbookBuffer([
      {
        name: 'K43',
        rows: [
          ['HỌC VIỆN BÁO CHÍ VÀ TUYÊN TRUYỀN'],
          ['LỊCH HỌC HỌC KỲ 2, NĂM HỌC 2026-2027'],
          ['TT', 'Mã học phần', 'Tên học phần', 'Tín chỉ', 'Số tiết', '', 'Lớp tín chỉ', 'Thứ', 'Tiết', 'Thời gian học', 'Phòng học'],
          ['', '', '', '', 'Lý thuyết', 'Thực hành', '', '', '', '', ''],
          ['', '', '', '', 'Trực tiếp', 'Tại phòng', '', '', '', '', ''],
          [1, 'BC02610', 'Bản quyền và sở hữu trí tuệ', 3, 20, 10, 'BC02610_2.26_K43.1', '2-6', '1-5', '04/01 - 26/02', 'B6.203'],
          [2, 'QP01001', 'Giáo dục quốc phòng', 3, 30, 0, 'QP01001_2.26_K43.1', '2->CN', '1->15 (Quốc phòng tập trung)', '11/01 - 22/01', 'HT'],
        ],
        merges: [
          { s: { r: 2, c: 4 }, e: { r: 2, c: 5 } },
        ],
      },
    ]);

    const insp = inspectWorkbook(buf, 'lich-hoc-ajc-ky2.xlsx');
    expect(insp.suggestedProfileId).toBe('ajc');
    expect(insp.confidence).toBe('high');
    expect(insp.suggestedMapping.weeks).toBe('Thời gian học');

    const sh = insp.sheets[insp.bestSheetIndex];
    const { dataset, diagnostics } = parseRowsWithDiagnostics(sh.rows, {
      profile: getSchoolProfileById('ajc'),
      schoolId: 'ajc',
      headerRowIndex: sh.headerRowIndex,
      dataStartRow: sh.dataStartRow,
      headers: sh.headers,
      mapping: insp.suggestedMapping,
    });
    expect(diagnostics.skippedBadTime).toBe(0);
    expect(dataset.courses['BC02610'].mainUnits[0].sessions.length).toBe(5); // T2..T6
    expect(dataset.courses['BC02610'].mainUnits[0].sessions[0].weeksLabel).toBe('1-8');
    expect(dataset.courses['QP01001'].mainUnits[0].sessions.length).toBe(7); // T2..CN
  });

  it('handles real-world FTU quirks: duplicate header row, official sheet selection, exam-break exclusion, date typo 05/01/08/03 & fallback room', () => {
    const buf = makeWorkbookBuffer([
      {
        name: '25262',
        rows: [
          ['STT', 'Mã học phần', 'Tên học phần', 'Mã lớp tín chỉ', 'Lịch học', 'Tiến độ', 'Tuần nghỉ thi GD1', 'Loại phòng', 'Số tín chỉ', 'Số tiết'],
          ['STT', 'Mã học phần', 'Tên học phần', 'Mã lớp tín chỉ', 'Lịch học', 'Tiến độ', 'Tuần nghỉ thi GD1', 'Loại phòng', 'Số tín chỉ', 'Số tiết'],
          [1, 'KET306', 'Báo cáo tài chính', 'KET306(2526-2)GD1.01', 'Thứ 3(07-09)', '05/01-15/03', '30/03-12/04', 'LOPDONG', 3, 45],
        ],
      },
      {
        name: 'TKB 2526 HK2 chính thức',
        rows: [
          ['STT', 'Mã học phần', 'Tên học phần', 'Mã lớp tín chỉ', 'Lịch học', 'Tiến độ', 'Tuần nghỉ thi GD1', 'SS Đã đăng ký', 'Phòng học', 'Số tín chỉ', 'Chương trình'],
          [1, 'BUS405A', 'Tinh thần doanh nhân', 'BUS405A(2526-2)GD2.01', 'Thứ 2(04-06)', '18/05-12/06', '30/03-12/04', 39, 'GD2', 3, 'Tiêu chuẩn'],
          [2, 'KET306', 'Báo cáo tài chính', 'KET306(2526-2)GD1.01', 'Thứ 5(07-09)', '05/01/08/03', '30/03-12/04', 45, 'B411', 3, 'Tiêu chuẩn'],
          [3, 'INT999', 'Thực tập', 'INT999(2526-2)GD1.01', 'THUCTAP', '05/01-15/03', '', 10, '', 3, 'Tiêu chuẩn'],
        ],
      },
    ]);

    const insp = inspectWorkbook(buf, 'FTU_HK2.xlsx');
    expect(insp.suggestedProfileId).toBe('econ');
    expect(insp.sheets[insp.bestSheetIndex].name).toBe('TKB 2526 HK2 chính thức');
    expect(insp.suggestedMapping.weeks).toBe('Tiến độ');
    expect(insp.suggestedMapping.room).toBe('Phòng học');
    expect(insp.suggestedMapping.enrolled).toBe('SS Đã đăng ký');

    const sh = insp.sheets[insp.bestSheetIndex];
    const { dataset, diagnostics } = parseRowsWithDiagnostics(sh.rows, {
      profile: getSchoolProfileById('econ'),
      schoolId: 'econ',
      headerRowIndex: sh.headerRowIndex,
      dataStartRow: sh.dataStartRow,
      headers: sh.headers,
      mapping: insp.suggestedMapping,
    });
    expect(diagnostics.skippedBadTime).toBe(0);
    expect(diagnostics.skippedNoSchedule).toBe(1); // THUCTAP
    const bus = dataset.courses['BUS405A'].mainUnits[0];
    expect(bus.primaryClassId).toBe('BUS405A(2526-2)GD2.01');
    expect(bus.sessions[0].room).toBe('GD2');
    expect(bus.sessions[0].weeksLabel).toBe('20-23');
    const ket = dataset.courses['KET306'].mainUnits[0];
    expect(ket.sessions[0].room).toBe('B411');
    expect(ket.sessions[0].weeksLabel).toBe('1-9'); // typo 05/01/08/03 parsed cleanly as 2026, not 2008!
  });

  it('parses FPT Slot system and diagnostics report', () => {
    const buf = makeWorkbookBuffer([
      {
        name: 'FPT',
        rows: [
          ['Subject Code', 'Subject Name', 'Class Name', 'Day', 'Slot', 'Room'],
          ['PRJ301', 'Java Web', 'SE1801', 'Mon', 'Slot 1', 'DE-201'],
          ['PRJ301', 'Java Web', 'SE1802', 'Thu', 'Slot 3', 'DE-202'],
          ['BAD101', 'Broken Row', 'SE1803', 'Mon', 'invalid-time', 'DE-203'],
        ],
      },
    ]);

    const insp = inspectWorkbook(buf, 'FPT_Spring.xlsx');
    expect(insp.suggestedProfileId).toBe('fpt');
    const sh = insp.sheets[insp.bestSheetIndex];
    const { dataset, diagnostics } = parseRowsWithDiagnostics(sh.rows, {
      profile: getSchoolProfileById('fpt'),
      schoolId: 'fpt',
      headerRowIndex: sh.headerRowIndex,
      dataStartRow: sh.dataStartRow,
      headers: sh.headers,
      mapping: insp.suggestedMapping,
    });
    expect(dataset.courses['PRJ301'].mainUnits.length).toBe(2);
    expect(dataset.courses['PRJ301'].mainUnits[0].sessions[0].startMin).toBe(450); // 07:30
    expect(dataset.courses['PRJ301'].mainUnits[0].sessions[0].endMin).toBe(590); // 09:50
    expect(diagnostics.skippedBadTime).toBe(1);
    expect(diagnostics.sampleErrors.length).toBe(1);
  });
});

describe('schoolThemes', () => {
  it('provides distinct brand colors for HUST, DAV, AJC, VNU, FPT', () => {
    const ids = ['hust', 'dav', 'ajc', 'vnu', 'fpt', 'uit', 'hcmut'];
    const brands = new Set(ids.map((id) => getSchoolTheme(id).light.brand));
    expect(brands.size).toBe(ids.length);
  });

  it('generates valid light and dark palettes from a custom hex color', () => {
    const p = buildPaletteFromHex('#12805c');
    expect(p.light.brand).toMatch(/^#[0-9a-f]{6}$/i);
    expect(p.dark.brand).toMatch(/^#[0-9a-f]{6}$/i);
    expect(p.light.background).toMatch(/^#[0-9a-f]{6}$/i);
    expect(p.dark.background).toMatch(/^#[0-9a-f]{6}$/i);
  });
});

describe('per-school scheduleMeta & zero HUST leakage', () => {
  const makeUnit = (
    courseCode: string,
    classId: string,
    day: number,
    startMin: number,
    endMin: number,
    shift: 'morning' | 'afternoon' | 'evening'
  ): ScheduleUnit => ({
    unitId: `${courseCode}::${classId}`,
    courseCode,
    courseName: courseCode,
    credits: 3,
    classIds: [classId],
    primaryClassId: classId,
    linkedClassId: null,
    primaryType: 'LT',
    isLabTrack: false,
    program: 'CHUNG',
    wave: 'AB',
    note: '',
    lecturer: '',
    teachingType: 'OFFLINE',
    enrolled: 10,
    maxEnroll: 50,
    isFreshman: false,
    sessions: [
      {
        day,
        startMin,
        endMin,
        startPeriod: null,
        endPeriod: null,
        shift,
        weeksMask: '7fff',
        weeksLabel: '1-15',
        room: 'A101',
        building: 'A1',
        sessionType: 'LT',
      },
    ],
  });

  it('strips footnote asterisks from classId while keeping note indicator', () => {
    const buf = makeWorkbookBuffer([
      {
        name: 'ULIS',
        rows: [
          ['MÃ HP', 'TÊN HP', 'MÃ LHP', 'SỐ TC', 'THỨ', 'TIẾT', 'PHÒNG', 'GĐ', 'SĨ SỐ', 'Đối tượng học'],
          ['ENG2078***', 'Ngôn ngữ học', 'ENG2078***-01', 3, 2, '1-3', '104', 'B2', 40, 'QH2025'],
        ],
      },
    ]);
    const insp = inspectWorkbook(buf, 'ULIS_HK2.xlsx');
    const sh = insp.sheets[insp.bestSheetIndex];
    const { dataset } = parseRowsWithDiagnostics(sh.rows, {
      profile: getSchoolProfileById('ulis'),
      schoolId: 'ulis',
      headerRowIndex: sh.headerRowIndex,
      dataStartRow: sh.dataStartRow,
      headers: sh.headers,
      mapping: insp.suggestedMapping,
    });
    const unit = dataset.courses['ENG2078'].mainUnits[0];
    expect(unit.primaryClassId).toBe('ENG2078-01');
    expect(unit.primaryClassId).not.toContain('*');
    expect(unit.note).toContain('Xem lưu ý gốc (*)');
    expect(dataset.scheduleMeta?.lunchWindow).toEqual([745, 780]);
    expect(dataset.scheduleMeta?.earlyStartMin).toBe(420);
  });

  it('preserves handcrafted schoolMeta presets across all built-in profiles (e.g. econ/FTU, ajc, dav, fpt)', () => {
    for (const id of ['hust', 'ulis', 'dav', 'ajc', 'vnu', 'edusoft', 'hcmut', 'uit', 'econ', 'fpt']) {
      const profile = getSchoolProfileById(id);
      const buf = makeWorkbookBuffer([
        {
          name: 'TKB',
          rows: [
            ['Mã HP', 'Tên HP', 'Mã lớp', 'Thứ', 'Tiết', 'Phòng'],
            ['CS101', 'Nhập môn', 'CS101-01', 2, '1-3', 'A101'],
          ],
        },
      ]);
      const ds = parseExcelArrayBuffer(buf, { profile, schoolId: id, periodSchedule: profile.periodSchedule });
      expect(ds.scheduleMeta?.lunchWindow).toEqual(SCHOOL_SCHEDULE_METAS[id].lunchWindow);
      expect(ds.scheduleMeta?.lunchMinGapMin).toBe(SCHOOL_SCHEDULE_METAS[id].lunchMinGapMin);
      expect(ds.scheduleMeta?.secondMorningStartMin).toBe(SCHOOL_SCHEDULE_METAS[id].secondMorningStartMin);
      expect(ds.scheduleMeta?.afternoonEndMin).toBe(SCHOOL_SCHEDULE_METAS[id].afternoonEndMin);
    }
  });

  it('maps each school session to strictly the right TimeMatrix slot', () => {
    // ULIS Sáng 2 (09:50–12:25) must ONLY overlap slot 2, never slot 3
    expect(sessionSlots({ startMin: 590, endMin: 745 }, SCHOOL_SCHEDULE_METAS.ulis.slotRanges)).toEqual([2]);
    // ULIS Chiều 1 (13:00–15:35) must ONLY overlap slot 3
    expect(sessionSlots({ startMin: 780, endMin: 935 }, SCHOOL_SCHEDULE_METAS.ulis.slotRanges)).toEqual([3]);
    // AJC Chiều 1 (13:30–16:00) must ONLY overlap slot 3
    expect(sessionSlots({ startMin: 810, endMin: 960 }, SCHOOL_SCHEDULE_METAS.ajc.slotRanges)).toEqual([3]);
    // FPT Slots 1..4 must map 1-to-1
    expect(sessionSlots({ startMin: 450, endMin: 590 }, SCHOOL_SCHEDULE_METAS.fpt.slotRanges)).toEqual([1]);
    expect(sessionSlots({ startMin: 600, endMin: 740 }, SCHOOL_SCHEDULE_METAS.fpt.slotRanges)).toEqual([2]);
    expect(sessionSlots({ startMin: 770, endMin: 910 }, SCHOOL_SCHEDULE_METAS.fpt.slotRanges)).toEqual([3]);
    expect(sessionSlots({ startMin: 920, endMin: 1060 }, SCHOOL_SCHEDULE_METAS.fpt.slotRanges)).toEqual([4]);
  });

  it('uses per-school lunchMinGapMin so official bell breaks are not flagged as tight lunch', () => {
    // ULIS T6 ends 12:25 (745), T7 starts 13:00 (780) => 35m official break
    const ulisUnits = [
      makeUnit('PHI1006', 'PHI1006-01', 2, 590, 745, 'morning'),
      makeUnit('HIS1056', 'HIS1056-01', 2, 780, 935, 'afternoon'),
    ];
    const ulisEval = evaluateSchedule(ulisUnits, [], { schoolMeta: SCHOOL_SCHEDULE_METAS.ulis });
    expect(ulisEval.metrics.hasLunchIssue).toBe(false);

    // DAV Ca 2 ends 12:15 (735), Ca 3 starts 12:45 (765) => 30m official break
    const davUnits = [
      makeUnit('DAV101', 'DAV101-01', 3, 585, 735, 'morning'),
      makeUnit('DAV102', 'DAV102-01', 3, 765, 915, 'afternoon'),
    ];
    const davEval = evaluateSchedule(davUnits, [], { schoolMeta: SCHOOL_SCHEDULE_METAS.dav });
    expect(davEval.metrics.hasLunchIssue).toBe(false);

    // FPT Slot 2 ends 12:20 (740), Slot 3 starts 12:50 (770) => 30m official break
    const fptUnits = [
      makeUnit('PRJ301', 'SE1801', 4, 600, 740, 'morning'),
      makeUnit('SWP391', 'SE1802', 4, 770, 910, 'afternoon'),
    ];
    const fptEval = evaluateSchedule(fptUnits, [], { schoolMeta: SCHOOL_SCHEDULE_METAS.fpt });
    expect(fptEval.metrics.hasLunchIssue).toBe(false);
  });

  it('counts 07:30 first slots as early classes for FPT and UIT', () => {
    const fptUnit = makeUnit('PRJ301', 'SE1801', 2, 450, 590, 'morning');
    const fptRes = evaluateSchedule([fptUnit], [], { schoolMeta: SCHOOL_SCHEDULE_METAS.fpt });
    expect(fptRes.metrics.kip1Count).toBe(1);

    const uitUnit = makeUnit('IT001', 'IT001.O11', 2, 450, 585, 'morning');
    const uitRes = evaluateSchedule([uitUnit], [], { schoolMeta: SCHOOL_SCHEDULE_METAS.uit });
    expect(uitRes.metrics.kip1Count).toBe(1);

    // Under HUST meta (cutoff 07:00), 07:30 is NOT kíp 1
    const hustRes = evaluateSchedule([fptUnit], [], { schoolMeta: SCHOOL_SCHEDULE_METAS.hust });
    expect(hustRes.metrics.kip1Count).toBe(0);
  });

  it('contains zero HUST copy in labels, diagnostics, analysis, and NLP samples for non-HUST schools', () => {
    for (const schoolId of ['ulis', 'dav', 'ajc', 'fpt', 'uit', 'econ', 'vnu']) {
      const meta = getDatasetSchoolMeta({ schoolId });
      const criteriaText = getSortCriteria(meta).map((c) => `${c.label} ${c.desc}`).join(' ');
      expect(criteriaText).not.toMatch(/kíp 1|06:45/i);

      const earlyUnit = makeUnit('M101', 'M101-01', 2, meta.earlyStartMin, meta.earlyStartMin + 120, 'morning');
      const { metrics, breakdown } = evaluateSchedule([earlyUnit], [], { schoolMeta: meta });
      const ranked = { id: 'r1', units: [earlyUnit], score: 80, breakdown, metrics };
      const analysis = analyzeSchedule(ranked, meta);
      const analysisText = [...analysis.pros, ...analysis.warnings].join(' ');
      expect(analysisText).not.toMatch(/kíp 1|06:45/i);

      const issues = diagnose(ranked, OPEN_CONSTRAINTS, SORT_PRESETS[0].weights, meta);
      const issuesText = issues.map((i) => `${i.title} ${i.detail}`).join(' ');
      expect(issuesText).not.toMatch(/kíp 1|06:45/i);

      const mockDs: ParsedDataset = {
        schoolId,
        title: 'Test',
        semester: '20261',
        cohortMax: null,
        programs: [],
        waves: [],
        courses: { M101: { code: 'M101', name: 'Tin học cơ sở', credits: 3, mainUnits: [earlyUnit], labUnits: [], hasLinkedClasses: false, hasLabTrack: false } },
        courseList: [{ code: 'M101', name: 'Tin học cơ sở', nameNorm: 'm101 tin hoc co so', credits: 3, mainCount: 1, labCount: 0, hasLabTrack: false }],
        scheduleMeta: meta,
      };
      const samplesText = getSuggestedSamples(mockDs).flatMap((g) => g.items).join(' ');
      expect(samplesText).not.toMatch(/kíp 1|159908|giải tích/i);
    }
  });
});
