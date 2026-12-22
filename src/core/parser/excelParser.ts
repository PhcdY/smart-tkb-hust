import * as XLSX from 'xlsx';
import type {
  ColumnMapping,
  CourseIndexItem,
  CourseInfo,
  ParseDiagnostics,
  ParsedDataset,
  PeriodScheduleConfig,
  RawClass,
  ScheduleUnit,
  Session,
} from '../types';
import {
  cleanCell,
  extractBuildingPrefix,
  getMondayOfWeek,
  normalizeVi,
  parseCredits,
  parseDateValue,
  parseDays,
  parseNumber,
  parseTimeRange,
  parseWeeksToBitmask,
} from './weekTimeParser';
import {
  detectHeaderRowIndexFromRows,
  extractWorkbookSheets,
  type SheetInfo,
} from './sheetPreprocessor';
import { parseCombinedScheduleText, splitMultiLineSessions } from './scheduleCellParser';
import {
  BUILT_IN_SCHOOL_PROFILES,
  findCustomProfileByFingerprint,
  getAllSchoolProfiles,
  getSchoolProfileById,
  type SchoolProfile,
} from './schoolProfiles';
import { deriveSchoolScheduleMeta } from '../schoolMeta';

export const HUST_DEFAULT_MAPPING: ColumnMapping = {
  courseCode: 'Mã_HP',
  courseName: 'Tên_HP',
  classId: 'Mã_lớp',
  linkedClassId: 'Mã_lớp_kèm',
  group: '',
  subGroup: '',
  classType: 'Loại_lớp',
  day: 'Thứ',
  timeRange: 'Thời_gian',
  scheduleText: '',
  startPeriod: 'BĐ',
  endPeriod: 'KT',
  periodCount: '',
  shift: 'Kíp',
  room: 'Phòng',
  building: '',
  targetAudience: '',
  weeks: 'Tuần',
  startDate: '',
  endDate: '',
  weekStep: '',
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
  group: '',
  subGroup: '',
  classType: '',
  day: '',
  timeRange: '',
  scheduleText: '',
  startPeriod: '',
  endPeriod: '',
  periodCount: '',
  shift: '',
  room: '',
  building: '',
  targetAudience: '',
  weeks: '',
  startDate: '',
  endDate: '',
  weekStep: '',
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
  courseCode: [
    'ma_hp',
    'mahp',
    'ma hp',
    'ma hoc phan',
    'ma mh',
    'mamh',
    'ma mon hoc',
    'ma mon',
    'course code',
    'subject code',
    'mhp',
  ],
  courseName: [
    'ten_hp',
    'tenhp',
    'ten hp',
    'ten hoc phan',
    'ten mh',
    'ten mon hoc',
    'ten mon',
    'mon hoc',
    'course name',
    'subject name',
  ],
  classId: [
    'ma_lop',
    'malop',
    'ma lop',
    'ma lhp',
    'ma lop hoc phan',
    'lop hoc phan',
    'lop tin chi',
    'lop mon hoc',
    'ma lop tin chi',
    'class id',
    'class name',
    'class code',
    'ten lop',
  ],
  linkedClassId: ['ma_lop_kem', 'lop kem', 'ma nhom goc', 'linked', 'lop goc'],
  group: ['nmh', 'nhom', 'nhom mon hoc', 'nhom-to', 'nhom to', 'nhom/to', 'group'],
  subGroup: ['tth', 'to th', 'to thuc hanh', 'to', 'sub group', 'subgroup'],
  classType: ['loai_lop', 'loai lop', 'hinh thuc', 'loai hinh', 'loai', 'type'],
  day: ['thu', 'thu hoc', 'day', 'weekday', 'ngay/thu'],
  timeRange: ['thoi_gian', 'thoigian', 'thoi gian', 'gio hoc', 'tiet hoc', 'tiet', 'ca hoc', 'ca', 'slot', 'time'],
  scheduleText: ['lich hoc', 'thoi khoa bieu', 'tkb', 'lich', 'schedule'],
  startPeriod: ['bd', 'tiet bd', 'tiet bat dau', 'bat dau', 'start period', 'start'],
  endPeriod: ['kt', 'tiet kt', 'tiet ket thuc', 'ket thuc', 'end period', 'end'],
  periodCount: ['so tiet', 'sotiet', 'st', 'periods', 'duration'],
  shift: ['kip', 'buoi', 'ca hoc', 'shift', 'session'],
  room: ['phong', 'phong hoc', 'giang duong', 'room', 'dia diem', 'location'],
  building: ['gd', 'giang duong', 'toa nha', 'nha', 'co so', 'building'],
  targetAudience: ['doi tuong hoc', 'doi tuong', 'lop hanh chinh', 'lop sinh vien', 'khoa'],
  weeks: ['tuan', 'tuan hoc', 'ds tuan', 'danh sach tuan', 'week', 'weeks', 'tien do', 'thoi gian hoc'],
  startDate: ['ngay bd', 'ngay bat dau', 'tu ngay', 'nbd', 'start date'],
  endDate: ['ngay kt', 'ngay ket thuc', 'den ngay', 'nkt', 'end date'],
  weekStep: ['cach tuan', 'buoc tuan', 'week step', 'tan suat'],
  lecturer: ['ho va ten giao vien', 'ho ten gv', 'giao vien', 'giang vien', 'cbgd', 'gv', 'can bo giang day', 'lecturer', 'teacher', 'instructor'],
  credits: ['khoi_luong', 'so tc', 'sotc', 'so tin chi', 'tin chi', 'stc', 'credits', 'tc'],
  enrolled: ['sldk', 'ss da dang ky', 'ss dk', 'si so', 'siso', 'da dk', 'da dang ky', 'enrolled'],
  maxEnroll: ['sl_max', 'toi da', 'toida', 'max', 'chi tieu', 'slot', 'so luong'],
  program: ['ma_ql', 'he dao tao', 'chuong trinh', 'ctdt', 'khoa/he', 'he', 'program'],
  wave: ['dot_mo', 'dot mo', 'dot'],
  status: ['trang_thai', 'trang thai', 'status', 'tinh trang'],
  note: ['ghi_chu', 'ghi chu', 'note', 'notes'],
  teachingType: ['teachingtype', 'teaching type', 'hinh thuc day'],
};

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function guessColumnMapping(headers: string[]): ColumnMapping {
  const result: ColumnMapping = { ...EMPTY_MAPPING };
  const normHeaders = headers.map((h) => ({ raw: cleanCell(h), norm: normalizeVi(cleanCell(h)) }));
  const usedFor = new Map<string, keyof ColumnMapping>();

  // Priority order so more specific columns claim their header first
  const keyOrder: Array<keyof ColumnMapping> = [
    'courseCode',
    'courseName',
    'linkedClassId',
    'classId',
    'group',
    'subGroup',
    'startDate',
    'endDate',
    'weekStep',
    'startPeriod',
    'endPeriod',
    'periodCount',
    'scheduleText',
    'day',
    'timeRange',
    'shift',
    'room',
    'building',
    'weeks',
    'classType',
    'lecturer',
    'credits',
    'enrolled',
    'maxEnroll',
    'program',
    'targetAudience',
    'wave',
    'status',
    'note',
    'teachingType',
  ];

  const isExcluded = (key: keyof ColumnMapping, hNorm: string): boolean => {
    const tail = hNorm.includes(' - ') ? hNorm.split(' - ').pop()!.trim() : hNorm;
    if (key === 'day' && (tail.includes('thu tu') || tail.includes('thuc') || tail.includes('thoi'))) return true;
    if (key === 'startPeriod' && (tail.includes('ngay') || tail.includes('date'))) return true;
    if (key === 'endPeriod' && (tail.includes('ngay') || tail.includes('date'))) return true;
    if (key === 'group' && (tail.includes('nhom goc') || tail.includes('ten'))) return true;
    if (key === 'subGroup' && (tail.includes('tong') || tail.includes('ngay') || tail.includes('toan'))) return true;
    if (key === 'maxEnroll' && tail.includes('slot') && normHeaders.some((x) => x.norm === 'slot' || x.norm.includes('ca '))) return true;
    if (key === 'periodCount' && (tail === 'st' && tail.includes('stt'))) return true;
    if (key === 'credits' && tail === 'tc' && tail.includes('tcc')) return true;
    if (key === 'timeRange' && (tail.includes('tiet bd') || tail.includes('tiet kt') || tail.includes('so tiet'))) return true;
    if (key === 'weeks' && (tail.includes('nghi') || tail.includes('thi'))) return true;
    if (key === 'room' && (tail.includes('loai phong') || tail.includes('ghi chu'))) return true;
    if (key === 'building' && (tail.includes('loai phong') || tail.includes('ghi chu') || tail.includes('giai doan'))) return true;
    if (key === 'program' && (tail.includes('ngon ngu') || tail.includes('khoa/nganh'))) return true;
    if (key === 'lecturer' && (tail.includes('lien he') || tail.includes('dt '))) return true;
    return false;
  };

  for (const key of keyOrder) {
    const keywords = MAPPING_KEYWORDS[key];
    // 1. Exact match (allow sub-header tail match for 2-row merged headers like "Thời gian - Thứ")
    let found = normHeaders.find(
      (h) =>
        h.norm &&
        !usedFor.has(h.raw) &&
        !isExcluded(key, h.norm) &&
        keywords.some((kw) => h.norm === kw || h.norm.endsWith(` - ${kw}`))
    );
    // 2. Whole-word / token boundary match
    if (!found) {
      found = normHeaders.find((h) => {
        if (!h.norm || usedFor.has(h.raw) || isExcluded(key, h.norm)) return false;
        return keywords.some((kw) => {
          if (kw.length < 2) return false;
          if (kw === 'to' || kw === 'st' || kw === 'ca' || kw === 'he' || kw === 'gd') {
            return h.norm === kw || h.norm.endsWith(` - ${kw}`);
          }
          const re = new RegExp(`(?:^|[\\s_\\-/])${escapeRegExp(kw)}(?:$|[\\s_\\-/])`);
          return re.test(h.norm);
        });
      });
    }
    // 3. Loose substring only for longer keywords (>= 5 chars)
    if (!found) {
      found = normHeaders.find(
        (h) =>
          h.norm &&
          !usedFor.has(h.raw) &&
          !isExcluded(key, h.norm) &&
          keywords.some((kw) => kw.length >= 5 && h.norm.includes(kw))
      );
    }
    if (found) {
      result[key] = found.raw;
      // Allow 'ca hoc' to serve as timeRange only if shift isn't claiming a separate column
      if (!(key === 'shift' && result.timeRange === found.raw)) {
        usedFor.set(found.raw, key);
      }
    }
  }

  // Fallback: if neither classId nor group matched, allow classId to reuse group? Handled by parser too.
  // Special case: if timeRange is empty and a column is literally "Ca" or "Ca học", assign it.
  if (!result.timeRange && result.shift) {
    const shiftNorm = normalizeVi(result.shift);
    if (shiftNorm === 'ca' || shiftNorm.includes('ca hoc') || shiftNorm.includes('slot')) {
      result.timeRange = result.shift;
    }
  }

  return result;
}

export function detectHeaderRowIndex(rows: unknown[][]): number {
  return detectHeaderRowIndexFromRows(rows).headerRowIndex;
}

function buildColumnIndex(
  headerRow: unknown[],
  mapping: ColumnMapping
): Record<keyof ColumnMapping, number> {
  const normHeader = headerRow.map((h) => normalizeVi(cleanCell(h)));
  const idxMap = {} as Record<keyof ColumnMapping, number>;
  for (const key of Object.keys(EMPTY_MAPPING) as Array<keyof ColumnMapping>) {
    const target = normalizeVi(mapping[key] || '');
    if (!target) {
      idxMap[key] = -1;
      continue;
    }
    let found = normHeader.findIndex((h) => h === target);
    // Allow matching the sub-header portion of a 2-row merged header ("Thời gian - Thứ")
    if (found === -1) {
      found = normHeader.findIndex((h) => h.endsWith(` - ${target}`));
    }
    idxMap[key] = found;
  }
  return idxMap;
}

function getVal(row: unknown[], colIdx: number): unknown {
  return colIdx >= 0 && colIdx < row.length ? row[colIdx] : '';
}

function detectSemester(title: string, firstRowSemester?: string): string {
  if (firstRowSemester) return firstRowSemester;
  const m = title.match(/(20\d{2}[123])/);
  if (m) return m[1];
  const hk = title.match(/HK\s*([123])[\s\-_]*(20\d{2})/i);
  if (hk) return `HK${hk[1]} ${hk[2]}`;
  return '';
}

function isLabClassType(typeUpper: string): boolean {
  return (
    typeUpper === 'TN' ||
    typeUpper === 'TH' ||
    typeUpper === 'LAB' ||
    typeUpper.includes('THUC HANH') ||
    typeUpper.includes('THI NGHIEM') ||
    typeUpper.includes('THỰC HÀNH') ||
    typeUpper.includes('THÍ NGHIỆM')
  );
}

function splitGroupAndSubGroup(raw: string): { group: string; subGroup: string } {
  const s = cleanCell(raw);
  if (!s) return { group: '', subGroup: '' };
  const m = s.match(/^([A-Za-z0-9]+)\s*[-./]\s*(\d{1,3})$/);
  if (m) return { group: m[1], subGroup: m[2] };
  return { group: s, subGroup: '' };
}

interface InternalRawClass extends RawClass {
  groupKey: string;
  subGroupKey: string;
}

export interface ParseDatasetOptions {
  id?: string;
  schoolId?: string;
  schoolName?: string;
  schoolShortName?: string;
  themeColor?: string;
  sourceFileName?: string;
  title?: string;
  mapping?: ColumnMapping;
  headerRowIndex?: number;
  dataStartRow?: number;
  headers?: string[];
  profile?: SchoolProfile;
  periodSchedule?: PeriodScheduleConfig;
  classIdStrategy?: 'unique' | 'course-group';
  linkingStrategy?: 'explicit-column' | 'group-subgroup' | 'cl-subgroup' | 'code-suffix' | 'none';
}

interface AccumulatorState {
  classMap: Map<string, InternalRawClass>;
  programSet: Set<string>;
  waveSet: Set<string>;
  cohortMax: number;
  firstSemester: string;
  diagnostics: ParseDiagnostics;
}

function createAccumulator(): AccumulatorState {
  return {
    classMap: new Map(),
    programSet: new Set(),
    waveSet: new Set(),
    cohortMax: 0,
    firstSemester: '',
    diagnostics: {
      totalRows: 0,
      parsedCourses: 0,
      parsedUnits: 0,
      parsedSessions: 0,
      skippedCancelled: 0,
      skippedNoSchedule: 0,
      skippedMissingKey: 0,
      skippedBadTime: 0,
      sampleErrors: [],
    },
  };
}

function pushSampleError(diag: ParseDiagnostics, rowNum: number, reason: string, row: unknown[]): void {
  if (diag.sampleErrors.length >= 5) return;
  const preview = row
    .map((c) => cleanCell(c))
    .filter(Boolean)
    .slice(0, 5)
    .join(' | ')
    .slice(0, 90);
  diag.sampleErrors.push({ row: rowNum, reason, preview });
}

function findSemesterAnchorMonday(
  sheets: Array<{ rows: unknown[][]; dataStartRow: number; col: Record<keyof ColumnMapping, number> }>,
  defaultYear = new Date().getFullYear()
): Date | null {
  let earliest: Date | null = null;
  for (const s of sheets) {
    if (s.col.startDate < 0 && s.col.weeks < 0) continue;
    for (let i = s.dataStartRow; i < s.rows.length; i++) {
      const row = s.rows[i];
      if (!Array.isArray(row)) continue;
      let d: Date | null = null;
      if (s.col.startDate >= 0) {
        d = parseDateValue(getVal(row, s.col.startDate));
      } else if (s.col.weeks >= 0) {
        const w = cleanCell(getVal(row, s.col.weeks));
        const shortM = w.match(/^(\d{1,2})\/(\d{1,2})\s*(?:[-–—~/])\s*(\d{1,2})\/(\d{1,2})$/);
        if (shortM) {
          const day = Number(shortM[1]);
          const mon = Number(shortM[2]);
          if (mon >= 1 && mon <= 12 && day >= 1 && day <= 31) {
            d = new Date(defaultYear, mon - 1, day);
          }
        } else {
          const fullM = w.match(/(\d{1,2}[-/.]\d{1,2}[-/.]\d{4})/);
          if (fullM) {
            const parsed = parseDateValue(fullM[1]);
            if (parsed && Math.abs(parsed.getFullYear() - defaultYear) <= 1) {
              d = parsed;
            }
          }
        }
      }
      if (d && (!earliest || d < earliest)) {
        earliest = d;
      }
    }
  }
  return earliest ? getMondayOfWeek(earliest) : null;
}

function inferDefaultYear(title: string, rows: unknown[][]): number {
  const banner = [
    title,
    ...rows.slice(0, 8).flat().map((c) => cleanCell(c)),
  ].join(' ');
  const m = banner.match(/(20\d{2})\s*[-–/]\s*(20\d{2})/);
  if (m) {
    const y1 = Number(m[1]);
    const y2 = Number(m[2]);
    if (/k[yỳ]\s*2|hk\s*2|hoc\s*ky\s*2/i.test(normalizeVi(banner))) return y2;
    return y1;
  }
  const single = banner.match(/\b(20\d{2})\b/);
  return single ? Number(single[1]) : new Date().getFullYear();
}

function ingestRowsIntoAccumulator(
  rows: unknown[][],
  dataStartRow: number,
  col: Record<keyof ColumnMapping, number>,
  options: ParseDatasetOptions,
  anchorMonday: Date | null,
  acc: AccumulatorState,
  defaultYear = new Date().getFullYear(),
  enrolledIsCapacity = false
): void {
  const schedule = options.periodSchedule || options.profile?.periodSchedule;
  const classIdStrategy = options.classIdStrategy || options.profile?.classIdStrategy || 'unique';
  const linkingStrategy = options.linkingStrategy || options.profile?.linkingStrategy || 'explicit-column';

  for (let i = dataStartRow; i < rows.length; i++) {
    const row = rows[i];
    if (!Array.isArray(row) || row.length === 0) continue;
    const hasAnyValue = row.some((c) => cleanCell(c) !== '');
    if (!hasAnyValue) continue;

    acc.diagnostics.totalRows++;

    const status = normalizeVi(cleanCell(getVal(row, col.status)));
    if (status.includes('huy') || status.includes('cancel')) {
      acc.diagnostics.skippedCancelled++;
      continue;
    }

    const rawCourseCodeCell = cleanCell(getVal(row, col.courseCode));
    const rawClassIdRaw = cleanCell(getVal(row, col.classId)).replace(/\s+/g, ' ').trim();
    const hadFootnoteAsterisks = /\*+/.test(rawCourseCodeCell) || /\*+/.test(rawClassIdRaw);
    const courseCode = rawCourseCodeCell.replace(/\*+$/g, '').replace(/\s+/g, ' ').trim().toUpperCase();
    const rawClassId = rawClassIdRaw.replace(/\*+/g, '').trim();
    let rawGroup = cleanCell(getVal(row, col.group));
    let rawSubGroup = cleanCell(getVal(row, col.subGroup));

    // Skip section banner rows (e.g. "CÁC HỌC PHẦN DÀNH CHO SINH VIÊN KHÓA QH2026.F1")
    // and formula subtotal rows (e.g. ULIS K40 =SUM(...)) silently without polluting diagnostics.
    const rawDayPeek = cleanCell(getVal(row, col.day));
    const rawTimePeek = cleanCell(getVal(row, col.timeRange));
    const rawStartPeek = cleanCell(getVal(row, col.startPeriod));
    if (!rawClassId && !rawGroup) {
      const codeNorm = normalizeVi(courseCode);
      const isSectionBanner = codeNorm.includes('cac hoc phan') || codeNorm.includes('ngoai ngu 2');
      const isSubtotal = !rawDayPeek && !rawTimePeek && !rawStartPeek;
      if (isSectionBanner || isSubtotal) continue;
    }

    // Handle ULIS non-open / faculty-managed rows cleanly
    const classIdNorm = normalizeVi(rawClassId);
    if (
      classIdNorm.includes('khong mo lop') ||
      classIdNorm.includes('khong to chuc') ||
      classIdNorm.includes('huy lop')
    ) {
      acc.diagnostics.skippedCancelled++;
      continue;
    }
    if (
      classIdNorm.includes('xay dung tkb') ||
      classIdNorm.includes('xep lop cho sinh vien') ||
      classIdNorm.includes('xep lich cho sinh vien')
    ) {
      acc.diagnostics.skippedNoSchedule++;
      continue;
    }

    // Handle combined Nhóm-Tổ format like "L01-02" or "01.01"
    if (rawGroup && !rawSubGroup && /[-./]/.test(rawGroup)) {
      const split = splitGroupAndSubGroup(rawGroup);
      rawGroup = split.group;
      rawSubGroup = split.subGroup;
    }
    if (!rawGroup && rawClassId && classIdStrategy === 'course-group') {
      const split = splitGroupAndSubGroup(rawClassId);
      rawGroup = split.group;
      if (!rawSubGroup) rawSubGroup = split.subGroup;
    }

    if (!courseCode || (!rawClassId && !rawGroup)) {
      acc.diagnostics.skippedMissingKey++;
      if (acc.diagnostics.totalRows <= 200) {
        pushSampleError(acc.diagnostics, i + 1, 'Thiếu Mã HP hoặc Mã lớp/Nhóm', row);
      }
      continue;
    }

    // Build effective display classId & collision-free map key
    let classId = rawClassId;
    let groupKey = rawGroup;
    let subGroupKey = rawSubGroup;
    let mapKey = `${courseCode}::${classId}`;

    // Handle VNU UET / HUS CL + N1/N2/N3 subgroup linking
    const rawTokenUpper = (rawSubGroup || rawGroup || '').toUpperCase().replace(/\s+/g, '');
    const isClMode =
      linkingStrategy === 'cl-subgroup' &&
      Boolean(rawClassId) &&
      (rawTokenUpper === 'CL' || rawTokenUpper === 'LT' || /^N\d+$/.test(rawTokenUpper) || /^TH\d*$/.test(rawTokenUpper));

    if (isClMode) {
      groupKey = rawClassId;
      if (rawTokenUpper === 'CL' || rawTokenUpper === 'LT' || !rawTokenUpper) {
        subGroupKey = '';
        mapKey = `${courseCode}::${rawClassId}::__CL__`;
      } else {
        subGroupKey = rawTokenUpper;
        classId = `${rawClassId} (${rawTokenUpper})`;
        mapKey = `${courseCode}::${rawClassId}::${rawTokenUpper}`;
      }
    } else if (classIdStrategy === 'course-group' && rawGroup) {
      classId = rawSubGroup ? `${courseCode}-${rawGroup}.${rawSubGroup}` : `${courseCode}-${rawGroup}`;
      mapKey = `${courseCode}::${classId}`;
    } else if (!classId) {
      classId = rawSubGroup ? `${courseCode}-${rawGroup}.${rawSubGroup}` : `${courseCode}-${rawGroup}`;
      mapKey = `${courseCode}::${classId}`;
    }

    if (!acc.firstSemester && row[0]) {
      const sem = cleanCell(row[0]);
      if (/^20\d{2}[123]$/.test(sem)) acc.firstSemester = sem;
    }

    const baseNote = cleanCell(getVal(row, col.note)).replace(/\s+/g, ' ').trim();
    const targetAudience = cleanCell(getVal(row, col.targetAudience)).replace(/\s+/g, ' ').trim();
    const rawBuildingCell = cleanCell(getVal(row, col.building)).replace(/\s+/g, ' ').trim();
    const isLongBuildingNote = rawBuildingCell.length > 20;
    const noteParts = [baseNote, isLongBuildingNote ? rawBuildingCell : '', targetAudience].filter(Boolean);
    if (hadFootnoteAsterisks && !noteParts.some((n) => n.includes('lưu ý'))) {
      noteParts.push('Xem lưu ý gốc (*)');
    }
    const note = Array.from(new Set(noteParts)).join(' · ');

    const kMatches = note.matchAll(/\bK(\d{2})\b/gi);
    for (const km of kMatches) {
      const num = Number(km[1]);
      if (num >= 50 && num <= 99 && num > acc.cohortMax) acc.cohortMax = num;
    }

    let program = cleanCell(getVal(row, col.program));
    if (!program && targetAudience) {
      const cohortMatch = targetAudience.match(/\b(QH\s*20\d{2}|K\d{2})\b/i);
      if (cohortMatch) {
        program = cohortMatch[1].replace(/\s+/g, '').toUpperCase();
      }
    }
    if (!program) program = 'CHUNG';

    const wave = cleanCell(getVal(row, col.wave)) || 'AB';
    const inferredType = subGroupKey ? 'TH' : 'LT+BT';
    const classType = cleanCell(getVal(row, col.classType)) || inferredType;
    const linkedClassId = cleanCell(getVal(row, col.linkedClassId));

    const rawEnrolledVal = parseNumber(getVal(row, col.enrolled));
    const rawMaxVal = parseNumber(getVal(row, col.maxEnroll));
    const enrolled = col.maxEnroll < 0 && enrolledIsCapacity ? 0 : rawEnrolledVal;
    const maxEnroll = col.maxEnroll < 0 && enrolledIsCapacity ? rawEnrolledVal : rawMaxVal;

    acc.programSet.add(program);
    acc.waveSet.add(wave);

    let cls = acc.classMap.get(mapKey);
    if (!cls) {
      cls = {
        classId,
        linkedClassId: linkedClassId || classId,
        courseCode,
        courseName: cleanCell(getVal(row, col.courseName)).replace(/\s+/g, ' ').trim() || courseCode,
        credits: parseCredits(getVal(row, col.credits)),
        classType,
        program,
        wave,
        note,
        lecturer: cleanCell(getVal(row, col.lecturer)).replace(/\s+/g, ' ').trim(),
        teachingType: cleanCell(getVal(row, col.teachingType)),
        enrolled,
        maxEnroll,
        sessions: [],
        groupKey,
        subGroupKey,
      };
      acc.classMap.set(mapKey, cls);
    }

    // Parse schedule cell(s): combined column OR standard columns (with multi-line splitting)
    const scheduleTextVal = getVal(row, col.scheduleText);
    const hasDayOrTime =
      cleanCell(getVal(row, col.day)) !== '' ||
      cleanCell(getVal(row, col.timeRange)) !== '' ||
      cleanCell(getVal(row, col.startPeriod)) !== '';

    let hadValidSession = false;

    if (!hasDayOrTime && cleanCell(scheduleTextVal) !== '') {
      const schedNorm = normalizeVi(cleanCell(scheduleTextVal));
      if (schedNorm === 'thuctap' || schedNorm === 'gvmg' || schedNorm === 'online' || schedNorm.includes('tu hoc') || schedNorm.includes('chua co')) {
        acc.diagnostics.skippedNoSchedule++;
        continue;
      }
      const combined = parseCombinedScheduleText(scheduleTextVal, schedule);
      for (const item of combined) {
        hadValidSession = true;
        const weeks = parseWeeksToBitmask(item.weeksRaw || getVal(row, col.weeks), {
          startDate: col.startDate >= 0 ? getVal(row, col.startDate) : undefined,
          endDate: col.endDate >= 0 ? getVal(row, col.endDate) : undefined,
          weekStep: col.weekStep >= 0 ? Number(cleanCell(getVal(row, col.weekStep))) || 1 : 1,
          semesterAnchorMonday: anchorMonday,
          defaultYear,
        });
        const room = item.room || cleanCell(getVal(row, col.room));
        const session: Session = {
          day: item.day,
          startMin: item.startMin,
          endMin: item.endMin,
          startPeriod: item.startPeriod,
          endPeriod: item.endPeriod,
          shift: item.shift,
          weeksMask: weeks.maskHex,
          weeksLabel: weeks.label,
          room,
          building: extractBuildingPrefix(room),
          sessionType: classType,
        };
        if (!isDuplicateSession(cls.sessions, session)) {
          cls.sessions.push(session);
          acc.diagnostics.parsedSessions++;
        }
      }
      if (!hadValidSession) {
        acc.diagnostics.skippedBadTime++;
        pushSampleError(acc.diagnostics, i + 1, 'Không đọc được cột lịch học gộp', row);
      }
      continue;
    }

    if (!hasDayOrTime) {
      acc.diagnostics.skippedNoSchedule++;
      continue;
    }

    const parts = splitMultiLineSessions({
      dayRaw: getVal(row, col.day),
      timeRangeRaw: getVal(row, col.timeRange),
      startPeriodRaw: getVal(row, col.startPeriod),
      endPeriodRaw: getVal(row, col.endPeriod),
      periodCountRaw: getVal(row, col.periodCount),
      shiftRaw: getVal(row, col.shift),
      roomRaw: getVal(row, col.room),
      weeksRaw: getVal(row, col.weeks),
      startDateRaw: col.startDate >= 0 ? getVal(row, col.startDate) : undefined,
      endDateRaw: col.endDate >= 0 ? getVal(row, col.endDate) : undefined,
      weekStepRaw: col.weekStep >= 0 ? getVal(row, col.weekStep) : undefined,
      scheduleTextRaw: scheduleTextVal,
    });

    for (const part of parts) {
      const days = parseDays(part.dayRaw);
      const timeInfo = parseTimeRange(
        part.timeRangeRaw,
        part.startPeriodRaw,
        part.endPeriodRaw,
        part.shiftRaw,
        { periodCountRaw: part.periodCountRaw, schedule }
      );
      if (days.length === 0 || !timeInfo) continue;

      const weeks = parseWeeksToBitmask(part.weeksRaw, {
        startDate: col.startDate >= 0 ? part.startDateRaw : undefined,
        endDate: col.endDate >= 0 ? part.endDateRaw : undefined,
        weekStep: col.weekStep >= 0 ? Number(cleanCell(part.weekStepRaw)) || 1 : 1,
        semesterAnchorMonday: anchorMonday,
        defaultYear,
      });
      const rawRoom = cleanCell(part.roomRaw);
      const safeBuilding = !isLongBuildingNote ? rawBuildingCell : '';
      let room = rawRoom;
      if (!rawRoom && safeBuilding) {
        room = safeBuilding;
      } else if (rawRoom && safeBuilding) {
        if (/zoom/i.test(safeBuilding) && /lms/i.test(rawRoom)) {
          room = `${rawRoom} (${safeBuilding})`;
        } else if (!normalizeVi(rawRoom).includes(normalizeVi(safeBuilding)) && !/online|zoom|lms/i.test(rawRoom)) {
          room = `${safeBuilding}-${rawRoom}`;
        }
      }
      const building =
        safeBuilding && !/online|zoom|lms/i.test(safeBuilding)
          ? safeBuilding.toUpperCase()
          : extractBuildingPrefix(room);

      for (const day of days) {
        hadValidSession = true;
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
          building,
          sessionType: classType,
        };
        if (!isDuplicateSession(cls.sessions, session)) {
          cls.sessions.push(session);
          acc.diagnostics.parsedSessions++;
        }
      }
    }

    if (!hadValidSession) {
      acc.diagnostics.skippedBadTime++;
      pushSampleError(acc.diagnostics, i + 1, 'Không đọc được Thứ hoặc Giờ/Tiết học', row);
    }
  }
}

function isDuplicateSession(list: Session[], candidate: Session): boolean {
  return list.some(
    (s) =>
      s.day === candidate.day &&
      s.startMin === candidate.startMin &&
      s.endMin === candidate.endMin &&
      s.weeksMask === candidate.weeksMask &&
      s.room === candidate.room
  );
}

function finalizeDatasetFromAccumulator(
  acc: AccumulatorState,
  rawTitle: string,
  options: ParseDatasetOptions
): { dataset: ParsedDataset; diagnostics: ParseDiagnostics } {
  const linkingStrategy = options.linkingStrategy || options.profile?.linkingStrategy || 'explicit-column';
  const finalCohortMax = acc.cohortMax > 0 ? acc.cohortMax : null;
  const freshmanRegex = finalCohortMax ? new RegExp(`\\bK${finalCohortMax}(?:[A-Za-z0-9]|\\b)`, 'i') : null;
  const isFreshmanNote = (note: string) => (freshmanRegex ? freshmanRegex.test(note) : false);

  // Build quick lookup by (courseCode, classId) AND (courseCode, groupKey) parent LT
  const byCourseAndId = new Map<string, InternalRawClass>();
  const ltParentByCourseGroup = new Map<string, InternalRawClass>();
  for (const cls of acc.classMap.values()) {
    byCourseAndId.set(`${cls.courseCode}::${cls.classId}`, cls);
    if (cls.groupKey && !cls.subGroupKey) {
      ltParentByCourseGroup.set(`${cls.courseCode}::${cls.groupKey}`, cls);
    }
  }

  // Determine parent-child merges according to linkingStrategy
  const parentMergedKeys = new Set<string>();
  const childToParentKey = new Map<string, string>();

  for (const [key, cls] of acc.classMap.entries()) {
    if (linkingStrategy === 'explicit-column') {
      if (cls.linkedClassId && cls.linkedClassId !== cls.classId) {
        const parentKey = `${cls.courseCode}::${cls.linkedClassId}`;
        const parent = byCourseAndId.get(parentKey);
        if (parent && parent.classType.toUpperCase() === 'LT') {
          parentMergedKeys.add(parentKey);
          childToParentKey.set(key, parentKey);
        }
      }
    } else if (linkingStrategy === 'group-subgroup' || linkingStrategy === 'cl-subgroup') {
      if (cls.groupKey && cls.subGroupKey) {
        const parent = ltParentByCourseGroup.get(`${cls.courseCode}::${cls.groupKey}`);
        if (parent && parent.classId !== cls.classId) {
          const parentKey =
            linkingStrategy === 'cl-subgroup'
              ? `${parent.courseCode}::${parent.classId}::__CL__`
              : `${parent.courseCode}::${parent.classId}`;
          const resolvedParentKey = acc.classMap.has(parentKey)
            ? parentKey
            : `${parent.courseCode}::${parent.classId}`;
          if (acc.classMap.has(resolvedParentKey)) {
            parentMergedKeys.add(resolvedParentKey);
            childToParentKey.set(key, resolvedParentKey);
          }
        }
      }
    } else if (linkingStrategy === 'code-suffix') {
      const m = cls.classId.match(/^(.+)\.(\d+)$/);
      if (m) {
        const parentId = m[1];
        const parentKey = `${cls.courseCode}::${parentId}`;
        if (byCourseAndId.has(parentKey)) {
          parentMergedKeys.add(parentKey);
          childToParentKey.set(key, parentKey);
        }
      }
    }
  }

  const coursesAcc = new Map<
    string,
    { code: string; name: string; credits: number; main: ScheduleUnit[]; lab: ScheduleUnit[]; other: ScheduleUnit[]; hasLinked: boolean }
  >();
  const ensureCourse = (cls: InternalRawClass) => {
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

  for (const [key, cls] of acc.classMap.entries()) {
    if (parentMergedKeys.has(key)) continue;

    const typeUpper = cls.classType.toUpperCase();
    const isLab = isLabClassType(typeUpper) && !childToParentKey.has(key);
    const isSpecialNoSchedule =
      typeUpper === 'ĐA' || typeUpper === 'ĐATN' || typeUpper === 'KLTN' || typeUpper === 'TT' || typeUpper === 'TTTN';

    const entry = ensureCourse(cls);

    const parentKey = childToParentKey.get(key);
    if (parentKey) {
      const parent = acc.classMap.get(parentKey);
      if (parent) {
        const mergedSessions = [...parent.sessions, ...cls.sessions];
        if (mergedSessions.length === 0) continue;
        entry.hasLinked = true;
        const unitLabel =
          linkingStrategy === 'explicit-column'
            ? 'BT + LT kèm'
            : linkingStrategy === 'cl-subgroup'
              ? `CL + ${cls.subGroupKey}`
              : 'LT + TH';
        const unit: ScheduleUnit = {
          unitId: `${cls.classId}+${parent.classId}`,
          courseCode: cls.courseCode,
          courseName: cls.courseName,
          credits: cls.credits || parent.credits,
          classIds: [cls.classId, parent.classId],
          primaryClassId: cls.classId,
          linkedClassId: parent.classId,
          primaryType: unitLabel,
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
        acc.diagnostics.parsedUnits++;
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

    if (isLab) entry.lab.push(unit);
    else if (isSpecialNoSchedule) entry.other.push(unit);
    else entry.main.push(unit);
    acc.diagnostics.parsedUnits++;
  }

  const courses: Record<string, CourseInfo> = {};
  const courseList: CourseIndexItem[] = [];

  for (const entry of coursesAcc.values()) {
    let mainUnits = entry.main;
    let labUnits = entry.lab;

    if (mainUnits.length === 0 && labUnits.length > 0) {
      mainUnits = labUnits.map((u) => ({ ...u, isLabTrack: false }));
      labUnits = [];
    } else if (mainUnits.length === 0 && entry.other.length > 0) {
      mainUnits = entry.other;
    }

    if (mainUnits.length === 0 && labUnits.length === 0) continue;

    courses[entry.code] = {
      code: entry.code,
      name: entry.name,
      credits: entry.credits,
      mainUnits,
      labUnits,
      hasLinkedClasses: entry.hasLinked,
      hasLabTrack: labUnits.length > 0,
    };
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
  acc.diagnostics.parsedCourses = courseList.length;

  const schoolId = options.schoolId || options.profile?.id || 'hust';
  const profile = options.profile || getSchoolProfileById(schoolId);
  const semester = detectSemester(rawTitle, acc.firstSemester);

    const isEditedSchedule =
      Boolean(options.periodSchedule) &&
      JSON.stringify(options.periodSchedule) !== JSON.stringify(profile.periodSchedule);
    const dataset: ParsedDataset = {
      id: options.id,
      schoolId,
      schoolName: options.schoolName || profile.name,
      schoolShortName: options.schoolShortName || profile.shortName,
      themeColor: options.themeColor || profile.themeColor,
      sourceFileName: options.sourceFileName,
      periodSystem: options.periodSchedule?.system || profile.periodSchedule.system,
      slotLabels: profile.slotLabels,
      scheduleMeta: deriveSchoolScheduleMeta(
        schoolId,
        options.periodSchedule || profile.periodSchedule,
        profile.slotLabels,
        isEditedSchedule
      ),
    title: rawTitle,
    semester,
    cohortMax: finalCohortMax,
    programs: Array.from(acc.programSet).sort(),
    waves: Array.from(acc.waveSet).sort(),
    courses,
    courseList,
  };

  return { dataset, diagnostics: acc.diagnostics };
}

export function parseRowsWithDiagnostics(
  rows: unknown[][],
  options: ParseDatasetOptions = {}
): { dataset: ParsedDataset; diagnostics: ParseDiagnostics } {
  const headerIdx = options.headerRowIndex ?? detectHeaderRowIndex(rows);
  const dataStartRow = options.dataStartRow ?? headerIdx + 1;
  const headerRow = options.headers || ((rows[headerIdx] || []) as unknown[]).map((c) => cleanCell(c));
  const rawTitle = options.title || cleanCell((rows[0] || [])[0]) || 'Thời khóa biểu';

  const guessed = guessColumnMapping(headerRow.map((h) => cleanCell(h)));
  const mapping = options.mapping
    ? { ...EMPTY_MAPPING, ...options.mapping }
    : guessed.courseCode && (guessed.classId || guessed.group)
      ? guessed
      : HUST_DEFAULT_MAPPING;

  const col = buildColumnIndex(headerRow, mapping);
  const enrolledHeaderNorm = col.enrolled >= 0 ? normalizeVi(cleanCell(headerRow[col.enrolled])) : '';
  const enrolledIsCapacity =
    enrolledHeaderNorm === 'si so' || enrolledHeaderNorm === 'siso' || enrolledHeaderNorm === 'so luong';
  const defaultYear = inferDefaultYear(rawTitle, rows);
  const anchorMonday = findSemesterAnchorMonday([{ rows, dataStartRow, col }], defaultYear);
  const acc = createAccumulator();
  ingestRowsIntoAccumulator(rows, dataStartRow, col, options, anchorMonday, acc, defaultYear, enrolledIsCapacity);
  return finalizeDatasetFromAccumulator(acc, rawTitle, options);
}

export function parseRowsToDataset(rows: unknown[][], options: ParseDatasetOptions = {}): ParsedDataset {
  return parseRowsWithDiagnostics(rows, options).dataset;
}

export function parseMultipleSheetsToDataset(
  sheets: SheetInfo[],
  options: ParseDatasetOptions = {}
): { dataset: ParsedDataset; diagnostics: ParseDiagnostics } {
  const validSheets = sheets.filter((s) => s.headers.length > 0 && s.rows.length > s.dataStartRow);
  const prepared = validSheets.map((s) => {
    const guessed = guessColumnMapping(s.headers);
    const mapping = options.mapping
      ? { ...EMPTY_MAPPING, ...options.mapping }
      : guessed.courseCode && (guessed.classId || guessed.group)
        ? guessed
        : HUST_DEFAULT_MAPPING;
    const col = buildColumnIndex(s.headers, mapping);
    const enrolledHeaderNorm = col.enrolled >= 0 ? normalizeVi(cleanCell(s.headers[col.enrolled])) : '';
    const enrolledIsCapacity =
      enrolledHeaderNorm === 'si so' || enrolledHeaderNorm === 'siso' || enrolledHeaderNorm === 'so luong';
    return { rows: s.rows, dataStartRow: s.dataStartRow, col, enrolledIsCapacity };
  });

  const rawTitle = options.title || validSheets[0]?.name || 'Thời khóa biểu';
  const defaultYear = inferDefaultYear(rawTitle, validSheets[0]?.rows || []);
  const anchorMonday = findSemesterAnchorMonday(prepared, defaultYear);
  const acc = createAccumulator();
  for (const s of prepared) {
    ingestRowsIntoAccumulator(s.rows, s.dataStartRow, s.col, options, anchorMonday, acc, defaultYear, s.enrolledIsCapacity);
  }
  return finalizeDatasetFromAccumulator(acc, rawTitle, options);
}

export interface WorkbookInspection {
  sheets: SheetInfo[];
  bestSheetIndex: number;
  suggestedProfileId: string;
  confidence: 'high' | 'medium' | 'low';
  suggestedMapping: ColumnMapping;
  sampleValuesByHeader: Record<string, string[]>;
}

function collectSampleValues(rows: unknown[][], headers: string[], dataStartRow: number): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  const limit = Math.min(rows.length, dataStartRow + 15);
  headers.forEach((h, colIdx) => {
    if (!h) return;
    const vals: string[] = [];
    const seen = new Set<string>();
    for (let r = dataStartRow; r < limit && vals.length < 3; r++) {
      const v = cleanCell(rows[r]?.[colIdx]);
      if (v && !seen.has(v)) {
        seen.add(v);
        vals.push(v.length > 26 ? `${v.slice(0, 26)}…` : v);
      }
    }
    out[h] = vals;
  });
  return out;
}

function scoreProfileMatch(
  profile: SchoolProfile,
  headersNorm: string[],
  fileNameNorm: string,
  sheetNamesNorm: string[],
  bannerNorm: string
): number {
  let score = 0;

  // Header signature matches
  for (const kw of profile.headerSignatureKeywords) {
    const kwNorm = normalizeVi(kw);
    if (headersNorm.some((h) => h === kwNorm || h.includes(kwNorm))) {
      score += 3;
    } else if (bannerNorm.includes(kwNorm)) {
      score += 4;
    }
  }

  // Filename hints
  if (profile.fileNameHints) {
    for (const hint of profile.fileNameHints) {
      const h = normalizeVi(hint);
      if (new RegExp(`(?:^|[\\s_\\-.])${escapeRegExp(h)}(?:$|[\\s_\\-.])`).test(fileNameNorm)) {
        score += 5;
      } else if (sheetNamesNorm.some((sn) => sn.includes(h))) {
        score += 2;
      }
    }
  }

  // School shortName in banner/title
  if (profile.id !== 'custom') {
    const sn = normalizeVi(profile.shortName);
    if (sn.length >= 3 && bannerNorm.includes(sn)) score += 3;
  }

  return score;
}

export function inspectWorkbook(buffer: ArrayBuffer, fileName = ''): WorkbookInspection {
  const { sheets, bestSheetIndex } = extractWorkbookSheets(buffer);
  const bestSheet = sheets[bestSheetIndex];
  if (!bestSheet) {
    return {
      sheets: [],
      bestSheetIndex: 0,
      suggestedProfileId: 'custom',
      confidence: 'low',
      suggestedMapping: { ...EMPTY_MAPPING },
      sampleValuesByHeader: {},
    };
  }

  const headers = bestSheet.headers.filter(Boolean);
  const headersNorm = headers.map((h) => normalizeVi(h));
  const fileNameNorm = normalizeVi(fileName.replace(/\.(xlsx|xls|csv)$/i, ''));
  const sheetNamesNorm = sheets.map((s) => normalizeVi(s.name));
  const bannerNorm = normalizeVi(
    bestSheet.rows
      .slice(0, bestSheet.headerRowIndex)
      .flat()
      .map((c) => cleanCell(c))
      .join(' ')
  );

  // 1. Check user-saved custom profiles by exact header fingerprint first
  const fpMatch = findCustomProfileByFingerprint(headers);
  let suggestedProfileId = 'custom';
  let bestScore = 0;

  if (fpMatch) {
    suggestedProfileId = fpMatch.id;
    bestScore = 100;
  } else {
    const allProfiles = getAllSchoolProfiles();
    for (const profile of allProfiles) {
      if (profile.id === 'custom') continue;
      const sc = scoreProfileMatch(profile, headersNorm, fileNameNorm, sheetNamesNorm, bannerNorm);
      if (sc > bestScore) {
        bestScore = sc;
        suggestedProfileId = profile.id;
      }
    }
  }

  const guessedMapping = guessColumnMapping(bestSheet.headers);
  const suggestedMapping: ColumnMapping = { ...guessedMapping };

  // Check if a built-in profile has exact HUST columns
  const hasHustCore =
    headersNorm.includes('ma_hp') && headersNorm.includes('ma_lop') && headersNorm.includes('thoi_gian');
  if (hasHustCore && bestScore < 6) {
    suggestedProfileId = 'hust';
    bestScore = 10;
  }

  const hasRequiredMapped =
    Boolean(suggestedMapping.courseCode) &&
    Boolean(suggestedMapping.classId || suggestedMapping.group) &&
    (Boolean(suggestedMapping.scheduleText) ||
      (Boolean(suggestedMapping.day) &&
        (Boolean(suggestedMapping.timeRange) || Boolean(suggestedMapping.startPeriod))));

  let confidence: 'high' | 'medium' | 'low' = 'low';
  if (hasRequiredMapped && (bestScore >= 6 || fpMatch)) {
    confidence = 'high';
  } else if (hasRequiredMapped && bestScore >= 3) {
    confidence = 'medium';
  } else if (hasRequiredMapped && suggestedProfileId !== 'custom') {
    confidence = 'medium';
  }

  // If custom profile matched via fingerprint, overlay its default mapping
  if (fpMatch?.defaultMapping) {
    for (const [k, v] of Object.entries(fpMatch.defaultMapping)) {
      if (typeof v === 'string' && v && headers.includes(v)) {
        suggestedMapping[k as keyof ColumnMapping] = v;
      }
    }
  }

  // Apply HUST defaults when confidently HUST
  if (suggestedProfileId === 'hust' && hasHustCore) {
    const hustProfile = BUILT_IN_SCHOOL_PROFILES[0];
    for (const [k, v] of Object.entries(hustProfile.defaultMapping)) {
      if (typeof v === 'string' && v && headers.includes(v) && !suggestedMapping[k as keyof ColumnMapping]) {
        suggestedMapping[k as keyof ColumnMapping] = v;
      }
    }
  }

  return {
    sheets,
    bestSheetIndex,
    suggestedProfileId,
    confidence,
    suggestedMapping,
    sampleValuesByHeader: collectSampleValues(bestSheet.rows, bestSheet.headers, bestSheet.dataStartRow),
  };
}

export function extractExcelPreview(buffer: ArrayBuffer): {
  sheetName: string;
  rows: unknown[][];
  headerRowIndex: number;
  headers: string[];
  guessedMapping: ColumnMapping;
} {
  const { sheets, bestSheetIndex } = extractWorkbookSheets(buffer);
  const sheet = sheets[bestSheetIndex];
  if (!sheet) {
    return { sheetName: '', rows: [], headerRowIndex: 0, headers: [], guessedMapping: { ...EMPTY_MAPPING } };
  }
  const headers = sheet.headers.filter(Boolean);
  return {
    sheetName: sheet.name,
    rows: sheet.rows,
    headerRowIndex: sheet.headerRowIndex,
    headers,
    guessedMapping: guessColumnMapping(headers),
  };
}

export function parseExcelArrayBuffer(buffer: ArrayBuffer, options: ParseDatasetOptions = {}): ParsedDataset {
  const { sheets, bestSheetIndex } = extractWorkbookSheets(buffer);
  const sheet = sheets[bestSheetIndex];
  if (!sheet) {
    const wb = XLSX.read(buffer, { type: 'array' });
    const rows = XLSX.utils.sheet_to_json<unknown[]>(wb.Sheets[wb.SheetNames[0]], { header: 1, raw: true, defval: '' });
    return parseRowsToDataset(rows, options);
  }
  return parseRowsToDataset(sheet.rows, {
    ...options,
    headerRowIndex: options.headerRowIndex ?? sheet.headerRowIndex,
    dataStartRow: options.dataStartRow ?? sheet.dataStartRow,
    headers: options.headers ?? sheet.headers,
  });
}
