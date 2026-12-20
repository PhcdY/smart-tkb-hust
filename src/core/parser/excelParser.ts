import * as XLSX from 'xlsx';
import type {
  ColumnMapping,
  CourseIndexItem,
  CourseInfo,
  ParsedDataset,
  RawClass,
  ScheduleUnit,
  Session,
} from '../types';
import {
  cleanCell,
  extractBuildingPrefix,
  normalizeVi,
  parseCredits,
  parseDay,
  parseNumber,
  parseTimeRange,
  parseWeeksToBitmask,
} from './weekTimeParser';

export const HUST_DEFAULT_MAPPING: ColumnMapping = {
  courseCode: 'Mã_HP',
  courseName: 'Tên_HP',
  classId: 'Mã_lớp',
  linkedClassId: 'Mã_lớp_kèm',
  classType: 'Loại_lớp',
  day: 'Thứ',
  timeRange: 'Thời_gian',
  startPeriod: 'BĐ',
  endPeriod: 'KT',
  shift: 'Kíp',
  room: 'Phòng',
  weeks: 'Tuần',
  lecturer: '',
  credits: 'Khối_lượng',
  enrolled: 'SLĐK',
  maxEnroll: 'SL_Max',
  program: 'Mã_QL',
  wave: 'Đợt_mở',
  status: 'Trạng_thái',
  note: 'Ghi_chú',
  teachingType: 'TeachingType',
};

export const EMPTY_MAPPING: ColumnMapping = {
  courseCode: '',
  courseName: '',
  classId: '',
  linkedClassId: '',
  classType: '',
  day: '',
  timeRange: '',
  startPeriod: '',
  endPeriod: '',
  shift: '',
  room: '',
  weeks: '',
  lecturer: '',
  credits: '',
  enrolled: '',
  maxEnroll: '',
  program: '',
  wave: '',
  status: '',
  note: '',
  teachingType: '',
};

const MAPPING_KEYWORDS: Record<keyof ColumnMapping, string[]> = {
  courseCode: ['ma_hp', 'mahp', 'ma hp', 'ma hoc phan', 'ma mh', 'course code', 'mhp'],
  courseName: ['ten_hp', 'tenhp', 'ten hoc phan', 'ten mh', 'mon hoc', 'course name'],
  classId: ['ma_lop', 'malop', 'ma lop', 'ma lhp', 'nhom/to', 'class id'],
  linkedClassId: ['ma_lop_kem', 'lop kem', 'ma nhom goc', 'linked'],
  classType: ['loai_lop', 'loai lop', 'hinh thuc', 'loai'],
  day: ['thu', 'day'],
  timeRange: ['thoi_gian', 'thoigian', 'gio hoc', 'tiet hoc', 'time'],
  startPeriod: ['bd', 'tiet bd', 'bat dau', 'start'],
  endPeriod: ['kt', 'tiet kt', 'ket thuc', 'end'],
  shift: ['kip', 'buoi', 'ca hoc', 'shift'],
  room: ['phong', 'giang duong', 'room', 'dia diem'],
  weeks: ['tuan', 'week'],
  lecturer: ['giang vien', 'cbgd', 'gv', 'lecturer'],
  credits: ['khoi_luong', 'so tc', 'sotc', 'tin chi', 'stc', 'credits'],
  enrolled: ['sldk', 'si so', 'siso', 'da dk', 'enrolled'],
  maxEnroll: ['sl_max', 'toi da', 'toida', 'max', 'chi tieu'],
  program: ['ma_ql', 'he dao tao', 'chuong trinh', 'ctdt', 'khoa/he'],
  wave: ['dot_mo', 'dot mo', 'dot'],
  status: ['trang_thai', 'trang thai', 'status'],
  note: ['ghi_chu', 'ghi chu', 'note'],
  teachingType: ['teachingtype', 'teaching type', 'hinh thuc day'],
};

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function guessColumnMapping(headers: string[]): ColumnMapping {
  const result: ColumnMapping = { ...EMPTY_MAPPING };
  const normHeaders = headers.map((h) => ({ raw: cleanCell(h), norm: normalizeVi(cleanCell(h)) }));

  for (const key of Object.keys(MAPPING_KEYWORDS) as Array<keyof ColumnMapping>) {
    const keywords = MAPPING_KEYWORDS[key];
    // 1. Exact match
    let found = normHeaders.find((h) => h.norm && keywords.some((kw) => h.norm === kw));
    // 2. Whole-word / token boundary match (prevents 'thu' matching 'hinh thuc' or 'thu tu')
    if (!found) {
      found = normHeaders.find((h) => {
        if (!h.norm) return false;
        return keywords.some((kw) => {
          if (kw === 'thu' && (h.norm.includes('thu tu') || h.norm.includes('thuc'))) return false;
          const re = new RegExp(`(?:^|[\\s_\\-/])${escapeRegExp(kw)}(?:$|[\\s_\\-/])`);
          return re.test(h.norm);
        });
      });
    }
    // 3. Loose substring only for longer keywords (>= 5 chars)
    if (!found) {
      found = normHeaders.find(
        (h) => h.norm && keywords.some((kw) => kw.length >= 5 && h.norm.includes(kw))
      );
    }
    if (found) result[key] = found.raw;
  }
  return result;
}

export function detectHeaderRowIndex(rows: unknown[][]): number {
  const limit = Math.min(rows.length, 15);
  let bestIdx = 0;
  let bestScore = -1;

  for (let i = 0; i < limit; i++) {
    const row = rows[i];
    if (!Array.isArray(row)) continue;
    const normCells = row.map((c) => normalizeVi(cleanCell(c)));
    let score = 0;
    if (normCells.some((c) => c === 'ma_hp' || c === 'mahp' || c.includes('ma hoc phan') || c === 'ma mh')) score += 3;
    if (normCells.some((c) => c === 'ma_lop' || c === 'malop' || c.includes('ma lop'))) score += 3;
    if (normCells.some((c) => c === 'thu' || c === 'day')) score += 2;
    if (normCells.some((c) => c.includes('thoi_gian') || c.includes('tiet'))) score += 2;
    if (normCells.some((c) => c.includes('phong'))) score += 1;
    if (normCells.some((c) => c.includes('tuan'))) score += 1;
    if (score > bestScore) {
      bestScore = score;
      bestIdx = i;
    }
  }
  return bestIdx;
}

function buildColumnIndex(headerRow: unknown[], mapping: ColumnMapping): Record<keyof ColumnMapping, number> {
  const normHeader = headerRow.map((h) => normalizeVi(cleanCell(h)));
  const idxMap = {} as Record<keyof ColumnMapping, number>;
  for (const key of Object.keys(mapping) as Array<keyof ColumnMapping>) {
    const target = normalizeVi(mapping[key] || '');
    idxMap[key] = target ? normHeader.findIndex((h) => h === target) : -1;
  }
  return idxMap;
}

function getVal(row: unknown[], colIdx: number): unknown {
  return colIdx >= 0 && colIdx < row.length ? row[colIdx] : '';
}

function detectSemester(title: string, firstRowSemester?: string): string {
  if (firstRowSemester) return firstRowSemester;
  const m = title.match(/(20\d{2}[123])/);
  return m ? m[1] : '';
}

export interface ParseDatasetOptions {
  schoolId?: string;
  title?: string;
  mapping?: ColumnMapping;
  headerRowIndex?: number;
}

export function parseRowsToDataset(rows: unknown[][], options: ParseDatasetOptions = {}): ParsedDataset {
  const headerIdx = options.headerRowIndex ?? detectHeaderRowIndex(rows);
  const headerRow = (rows[headerIdx] || []) as unknown[];
  const rawTitle = options.title || cleanCell((rows[0] || [])[0]) || 'Thời khóa biểu';
  const guessed = guessColumnMapping(headerRow.map((h) => cleanCell(h)));
  const mapping = options.mapping
    ? { ...options.mapping }
    : guessed.courseCode && guessed.classId
      ? guessed
      : HUST_DEFAULT_MAPPING;

  const col = buildColumnIndex(headerRow, mapping);

  const classMap = new Map<string, RawClass>();
  const programSet = new Set<string>();
  const waveSet = new Set<string>();
  let cohortMax = 0;
  let firstSemester = '';

  for (let i = headerIdx + 1; i < rows.length; i++) {
    const row = rows[i];
    if (!Array.isArray(row) || row.length === 0) continue;

    const status = normalizeVi(cleanCell(getVal(row, col.status)));
    if (status.includes('huy')) continue; // Skip cancelled classes ("Huỷ lớp" / "Hủy lớp")

    const classId = cleanCell(getVal(row, col.classId));
    const courseCode = cleanCell(getVal(row, col.courseCode)).toUpperCase();
    if (!classId || !courseCode) continue;

    if (!firstSemester && row[0]) {
      const sem = cleanCell(row[0]);
      if (/^20\d{2}[123]$/.test(sem)) firstSemester = sem;
    }

    const note = cleanCell(getVal(row, col.note));
    const kMatches = note.matchAll(/\bK(\d{2})\b/gi);
    for (const km of kMatches) {
      const num = Number(km[1]);
      if (num >= 50 && num <= 99 && num > cohortMax) cohortMax = num;
    }

    const program = cleanCell(getVal(row, col.program)) || 'CHUNG';
    const wave = cleanCell(getVal(row, col.wave)) || 'AB';
    const classType = cleanCell(getVal(row, col.classType)) || 'LT+BT';
    const linkedClassId = cleanCell(getVal(row, col.linkedClassId));

    programSet.add(program);
    waveSet.add(wave);

    let cls = classMap.get(classId);
    if (!cls) {
      cls = {
        classId,
        linkedClassId: linkedClassId || classId,
        courseCode,
        courseName: cleanCell(getVal(row, col.courseName)) || courseCode,
        credits: parseCredits(getVal(row, col.credits)),
        classType,
        program,
        wave,
        note,
        lecturer: cleanCell(getVal(row, col.lecturer)),
        teachingType: cleanCell(getVal(row, col.teachingType)),
        enrolled: parseNumber(getVal(row, col.enrolled)),
        maxEnroll: parseNumber(getVal(row, col.maxEnroll)),
        sessions: [],
      };
      classMap.set(classId, cls);
    }

    // Parse session row if day and time are present
    const day = parseDay(getVal(row, col.day));
    const timeInfo = parseTimeRange(
      getVal(row, col.timeRange),
      getVal(row, col.startPeriod),
      getVal(row, col.endPeriod),
      getVal(row, col.shift)
    );
    if (day && timeInfo) {
      const weeks = parseWeeksToBitmask(getVal(row, col.weeks));
      const room = cleanCell(getVal(row, col.room));
      const session: Session = {
        day,
        startMin: timeInfo.startMin,
        endMin: timeInfo.endMin,
        startPeriod: timeInfo.startPeriod,
        endPeriod: timeInfo.endPeriod,
        shift: timeInfo.shift,
        weeksMask: weeks.maskHex,
        weeksLabel: weeks.label,
        room,
        building: extractBuildingPrefix(room),
        sessionType: classType,
      };
      // Deduplicate identical sessions
      const dup = cls.sessions.some(
        (s) =>
          s.day === session.day &&
          s.startMin === session.startMin &&
          s.endMin === session.endMin &&
          s.weeksMask === session.weeksMask &&
          s.room === session.room
      );
      if (!dup) cls.sessions.push(session);
    }
  }

  const finalCohortMax = cohortMax > 0 ? cohortMax : null;
  const freshmanRegex = finalCohortMax ? new RegExp(`\\bK${finalCohortMax}(?:[A-Za-z0-9]|\\b)`, 'i') : null;
  const isFreshmanNote = (note: string) => (freshmanRegex ? freshmanRegex.test(note) : false);

  // Track which LT classes have BT children pointing to them
  const ltWithChildren = new Set<string>();
  for (const cls of classMap.values()) {
    if (cls.linkedClassId && cls.linkedClassId !== cls.classId) {
      const parent = classMap.get(cls.linkedClassId);
      if (parent && parent.courseCode === cls.courseCode && parent.classType.toUpperCase() === 'LT') {
        ltWithChildren.add(parent.classId);
      }
    }
  }

  const coursesAcc = new Map<string, { code: string; name: string; credits: number; main: ScheduleUnit[]; lab: ScheduleUnit[]; other: ScheduleUnit[]; hasLinked: boolean }>();
  const ensureCourse = (cls: RawClass) => {
    let entry = coursesAcc.get(cls.courseCode);
    if (!entry) {
      entry = {
        code: cls.courseCode,
        name: cls.courseName,
        credits: cls.credits,
        main: [],
        lab: [],
        other: [],
        hasLinked: false,
      };
      coursesAcc.set(cls.courseCode, entry);
    }
    return entry;
  };

  for (const cls of classMap.values()) {
    const typeUpper = cls.classType.toUpperCase();
    const isLab = typeUpper === 'TN' || typeUpper === 'TH';
    const isSpecialNoSchedule =
      typeUpper === 'ĐA' || typeUpper === 'ĐATN' || typeUpper === 'KLTN' || typeUpper === 'TT' || typeUpper === 'TTTN';

    // Skip parent LT classes that are merged into their BT children
    if (ltWithChildren.has(cls.classId)) continue;

    // Only keep schedulable classes (with at least 1 session) unless it's a course with no sessions
    const entry = ensureCourse(cls);

    if (cls.linkedClassId && cls.linkedClassId !== cls.classId) {
      const parent = classMap.get(cls.linkedClassId);
      if (parent && parent.courseCode === cls.courseCode && parent.classType.toUpperCase() === 'LT') {
        const mergedSessions = [...parent.sessions, ...cls.sessions];
        if (mergedSessions.length === 0) continue;
        entry.hasLinked = true;
        const unit: ScheduleUnit = {
          unitId: `${cls.classId}+${parent.classId}`,
          courseCode: cls.courseCode,
          courseName: cls.courseName,
          credits: cls.credits || parent.credits,
          classIds: [cls.classId, parent.classId],
          primaryClassId: cls.classId,
          linkedClassId: parent.classId,
          primaryType: 'BT + LT kèm',
          isLabTrack: false,
          program: cls.program || parent.program,
          wave: cls.wave || parent.wave,
          note: [cls.note, parent.note].filter(Boolean).join(' · '),
          lecturer: cls.lecturer || parent.lecturer,
          teachingType: cls.teachingType || parent.teachingType,
          enrolled: cls.enrolled,
          maxEnroll: cls.maxEnroll,
          isFreshman: isFreshmanNote(cls.note) || isFreshmanNote(parent.note),
          sessions: mergedSessions,
        };
        entry.main.push(unit);
        continue;
      }
    }

    if (cls.sessions.length === 0) continue;

    const unit: ScheduleUnit = {
      unitId: cls.classId,
      courseCode: cls.courseCode,
      courseName: cls.courseName,
      credits: cls.credits,
      classIds: [cls.classId],
      primaryClassId: cls.classId,
      linkedClassId: null,
      primaryType: cls.classType,
      isLabTrack: isLab,
      program: cls.program,
      wave: cls.wave,
      note: cls.note,
      lecturer: cls.lecturer,
      teachingType: cls.teachingType,
      enrolled: cls.enrolled,
      maxEnroll: cls.maxEnroll,
      isFreshman: isFreshmanNote(cls.note),
      sessions: cls.sessions,
    };

    if (isLab) {
      entry.lab.push(unit);
    } else if (isSpecialNoSchedule) {
      entry.other.push(unit);
    } else {
      entry.main.push(unit);
    }
  }

  const courses: Record<string, CourseInfo> = {};
  const courseList: CourseIndexItem[] = [];

  for (const entry of coursesAcc.values()) {
    let mainUnits = entry.main;
    let labUnits = entry.lab;

    // If a course only has TN/TH or ĐA/TT classes, promote them so the course can still be scheduled
    if (mainUnits.length === 0 && labUnits.length > 0) {
      mainUnits = labUnits.map((u) => ({ ...u, isLabTrack: false }));
      labUnits = [];
    } else if (mainUnits.length === 0 && entry.other.length > 0) {
      mainUnits = entry.other;
    }

    if (mainUnits.length === 0 && labUnits.length === 0) continue;

    const info: CourseInfo = {
      code: entry.code,
      name: entry.name,
      credits: entry.credits,
      mainUnits,
      labUnits,
      hasLinkedClasses: entry.hasLinked,
      hasLabTrack: labUnits.length > 0,
    };
    courses[entry.code] = info;
    courseList.push({
      code: entry.code,
      name: entry.name,
      nameNorm: normalizeVi(`${entry.code} ${entry.name}`),
      credits: entry.credits,
      mainCount: mainUnits.length,
      labCount: labUnits.length,
      hasLabTrack: labUnits.length > 0,
    });
  }

  courseList.sort((a, b) => a.code.localeCompare(b.code));

  const semester = detectSemester(rawTitle, firstSemester);

  return {
    schoolId: options.schoolId || 'hust',
    title: rawTitle,
    semester,
    cohortMax: finalCohortMax,
    programs: Array.from(programSet).sort(),
    waves: Array.from(waveSet).sort(),
    courses,
    courseList,
  };
}

export function extractExcelPreview(buffer: ArrayBuffer): {
  sheetName: string;
  rows: unknown[][];
  headerRowIndex: number;
  headers: string[];
  guessedMapping: ColumnMapping;
} {
  const wb = XLSX.read(buffer, { type: 'array' });
  const sheetName = wb.SheetNames[0];
  const sheet = wb.Sheets[sheetName];
  const rows = XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, raw: true, defval: '' });
  const headerRowIndex = detectHeaderRowIndex(rows);
  const headers = ((rows[headerRowIndex] || []) as unknown[]).map((c) => cleanCell(c)).filter(Boolean);
  const guessedMapping = guessColumnMapping(headers);
  return { sheetName, rows, headerRowIndex, headers, guessedMapping };
}

export function parseExcelArrayBuffer(buffer: ArrayBuffer, options: ParseDatasetOptions = {}): ParsedDataset {
  const wb = XLSX.read(buffer, { type: 'array' });
  const sheet = wb.Sheets[wb.SheetNames[0]];
  const rows = XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, raw: true, defval: '' });
  return parseRowsToDataset(rows, options);
}
