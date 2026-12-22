import type { ColumnMapping, PeriodScheduleConfig, PeriodSystem, SlotLabelDef } from '../types';
import { SCHOOL_THEMES } from '../theme/schoolThemes';

export interface SchoolProfile {
  id: string;
  name: string;
  shortName: string;
  description: string;
  periodSchedule: PeriodScheduleConfig;
  slotLabels: SlotLabelDef[];
  defaultMapping: Partial<ColumnMapping>;
  classIdStrategy: 'unique' | 'course-group';
  linkingStrategy: 'explicit-column' | 'group-subgroup' | 'cl-subgroup' | 'code-suffix' | 'none';
  headerSignatureKeywords: string[];
  fileNameHints?: string[];
  themeColor?: string;
  isCustom?: boolean;
  headerFingerprint?: string;
}

export interface BuildPeriodScheduleOptions {
  system?: PeriodSystem;
  morningStartMin: number;
  afternoonStartMin: number;
  periodMin: number;
  breakMin?: number;
  longBreakAfter?: number;
  longBreakMin?: number;
  morningCount?: number;
  totalPeriods?: number;
  eveningStartMin?: number;
}

function fmtHHMM(totalMin: number): string {
  const clamped = Math.max(0, Math.round(totalMin));
  const h = Math.floor(clamped / 60);
  const m = clamped % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

export function buildStandardPeriodSchedule(opts: BuildPeriodScheduleOptions): PeriodScheduleConfig {
  const {
    system = 'continuous',
    morningStartMin,
    afternoonStartMin,
    periodMin,
    breakMin = 0,
    longBreakAfter,
    longBreakMin = 10,
    morningCount = 5,
    totalPeriods = 12,
    eveningStartMin,
  } = opts;

  const periods: Record<number, [number, number]> = {};
  if (system === 'shift-split') {
    const afternoonPeriods: Record<number, [number, number]> = {};
    let mCur = morningStartMin;
    for (let i = 1; i <= 6; i++) {
      periods[i] = [mCur, mCur + periodMin];
      mCur += periodMin + (longBreakAfter && i === longBreakAfter ? longBreakMin : breakMin);
    }
    let aCur = afternoonStartMin;
    for (let i = 1; i <= 6; i++) {
      afternoonPeriods[i] = [aCur, aCur + periodMin];
      aCur += periodMin + (longBreakAfter && i === longBreakAfter ? longBreakMin : breakMin);
    }
    return {
      system: 'shift-split',
      periods,
      afternoonPeriods,
      eveningStartMin: eveningStartMin ?? Math.max(aCur, 1065),
      slotDurationMin: periodMin,
    };
  }

  let cur = morningStartMin;
  for (let i = 1; i <= totalPeriods; i++) {
    if (i === morningCount + 1) {
      cur = Math.max(cur, afternoonStartMin);
    }
    const start = cur;
    const end = start + periodMin;
    periods[i] = [start, end];

    if (i === morningCount) {
      cur = afternoonStartMin;
    } else if (longBreakAfter && i % longBreakAfter === 0) {
      cur = end + longBreakMin;
    } else {
      cur = end + breakMin;
    }
  }

  if (eveningStartMin !== undefined) {
    const evStartIdx = Math.min(totalPeriods, Math.max(morningCount + 5, 11));
    if (periods[evStartIdx] && periods[evStartIdx][0] < eveningStartMin) {
      let evCur = eveningStartMin;
      for (let i = evStartIdx; i <= Math.max(totalPeriods, evStartIdx + 2); i++) {
        periods[i] = [evCur, evCur + periodMin];
        evCur += periodMin + breakMin;
      }
    }
  }

  return {
    system,
    periods,
    eveningStartMin: eveningStartMin ?? 1080,
    slotDurationMin: periodMin,
  };
}

export function deriveSlotLabelsFromSchedule(schedule: PeriodScheduleConfig): SlotLabelDef[] {
  if (schedule.system === 'slot' && schedule.slots) {
    const s = schedule.slots;
    return [
      { id: 1, shortLabel: 'Slot 1', timeLabel: fmtHHMM(s[1]?.[0] ?? 450), group: 'am' },
      { id: 2, shortLabel: 'Slot 2', timeLabel: fmtHHMM(s[2]?.[0] ?? 600), group: 'am' },
      { id: 3, shortLabel: 'Slot 3', timeLabel: fmtHHMM(s[3]?.[0] ?? 770), group: 'pm' },
      { id: 4, shortLabel: 'Slot 4', timeLabel: fmtHHMM(s[4]?.[0] ?? 920), group: 'pm' },
      { id: 5, shortLabel: 'Tối', timeLabel: fmtHHMM(s[5]?.[0] ?? 1080), group: 'ev' },
    ];
  }

  if (schedule.system === 'shift-split') {
    const m1 = schedule.periods[1]?.[0] ?? 405;
    const m4 = schedule.periods[4]?.[0] ?? 560;
    const a1 = schedule.afternoonPeriods?.[1]?.[0] ?? 750;
    const a4 = schedule.afternoonPeriods?.[4]?.[0] ?? 905;
    const ev = schedule.eveningStartMin ?? 1065;
    return [
      { id: 1, shortLabel: 'K1', timeLabel: fmtHHMM(m1), group: 'am' },
      { id: 2, shortLabel: 'K2', timeLabel: fmtHHMM(m4), group: 'am' },
      { id: 3, shortLabel: 'K3', timeLabel: fmtHHMM(a1), group: 'pm' },
      { id: 4, shortLabel: 'K4', timeLabel: fmtHHMM(a4), group: 'pm' },
      { id: 5, shortLabel: 'Tối', timeLabel: fmtHHMM(ev), group: 'ev' },
    ];
  }

  const p1 = schedule.periods[1]?.[0] ?? 420;
  const p4 = schedule.periods[4]?.[0] ?? 580;
  const p7 = schedule.periods[6]?.[0] >= 720 ? schedule.periods[6][0] : (schedule.periods[7]?.[0] ?? 780);
  const p9 = schedule.periods[6]?.[0] >= 720 ? (schedule.periods[9]?.[0] ?? 960) : (schedule.periods[10]?.[0] ?? 930);
  const ev = schedule.eveningStartMin ?? 1080;
  return [
    { id: 1, shortLabel: 'Sáng 1', timeLabel: fmtHHMM(p1), group: 'am' },
    { id: 2, shortLabel: 'Sáng 2', timeLabel: fmtHHMM(p4), group: 'am' },
    { id: 3, shortLabel: 'Chiều 1', timeLabel: fmtHHMM(p7), group: 'pm' },
    { id: 4, shortLabel: 'Chiều 2', timeLabel: fmtHHMM(p9), group: 'pm' },
    { id: 5, shortLabel: 'Tối', timeLabel: fmtHHMM(ev), group: 'ev' },
  ];
}

export const HUST_SLOT_LABELS: SlotLabelDef[] = [
  { id: 1, shortLabel: 'K1', timeLabel: '06:45', group: 'am' },
  { id: 2, shortLabel: 'K2', timeLabel: '09:20', group: 'am' },
  { id: 3, shortLabel: 'K3', timeLabel: '12:30', group: 'pm' },
  { id: 4, shortLabel: 'K4', timeLabel: '15:05', group: 'pm' },
  { id: 5, shortLabel: 'Tối', timeLabel: '17:45', group: 'ev' },
];

export const GENERIC_SLOT_LABELS: SlotLabelDef[] = [
  { id: 1, shortLabel: 'Sáng 1', timeLabel: '07:00', group: 'am' },
  { id: 2, shortLabel: 'Sáng 2', timeLabel: '09:30', group: 'am' },
  { id: 3, shortLabel: 'Chiều 1', timeLabel: '13:00', group: 'pm' },
  { id: 4, shortLabel: 'Chiều 2', timeLabel: '15:30', group: 'pm' },
  { id: 5, shortLabel: 'Tối', timeLabel: '18:00', group: 'ev' },
];

export const BUILT_IN_SCHOOL_PROFILES: SchoolProfile[] = [
  {
    id: 'hust',
    name: 'ĐH Bách khoa Hà Nội',
    shortName: 'HUST',
    description: 'Kíp Sáng/Chiều 1–6 (06:45 / 12:30), liên kết lớp LT/BT qua Mã_lớp_kèm',
    periodSchedule: {
      system: 'shift-split',
      periods: {
        1: [405, 450],
        2: [455, 500],
        3: [510, 550],
        4: [560, 605],
        5: [615, 655],
        6: [665, 705],
      },
      afternoonPeriods: {
        1: [750, 795],
        2: [795, 840],
        3: [850, 895],
        4: [905, 950],
        5: [955, 1000],
        6: [1005, 1050],
      },
      eveningStartMin: 1065,
      slotDurationMin: 50,
    },
    slotLabels: HUST_SLOT_LABELS,
    defaultMapping: {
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
      credits: 'Khối_lượng',
      enrolled: 'SLĐK',
      maxEnroll: 'SL_Max',
      program: 'Mã_QL',
      wave: 'Đợt_mở',
      status: 'Trạng_thái',
      note: 'Ghi_chú',
      teachingType: 'TeachingType',
    },
    classIdStrategy: 'unique',
    linkingStrategy: 'explicit-column',
    headerSignatureKeywords: ['ma_hp', 'ma_lop', 'ma_lop_kem', 'khoi_luong', 'ma_ql', 'dot_mo', 'sldk', 'teachingtype'],
    fileNameHints: ['hust', 'bach khoa', 'bk'],
    themeColor: SCHOOL_THEMES.hust.swatchHex,
  },
  {
    id: 'dav',
    name: 'Học viện Ngoại giao',
    shortName: 'DAV',
    description: '4 ca / 12 tiết liên tục (Ca 1: 07:00–09:30, Ca 2: 09:45–12:15, Ca 3: 12:45–15:15, Ca 4: 15:30–18:00)',
    periodSchedule: {
      system: 'continuous',
      periods: {
        1: [420, 470],
        2: [470, 520],
        3: [520, 570],
        4: [585, 635],
        5: [635, 685],
        6: [685, 735],
        7: [765, 815],
        8: [815, 865],
        9: [865, 915],
        10: [930, 980],
        11: [980, 1030],
        12: [1030, 1080],
        13: [1095, 1145],
        14: [1145, 1195],
        15: [1195, 1245],
      },
      slots: {
        1: [420, 570], // Ca 1: 07:00 - 09:30
        2: [585, 735], // Ca 2: 09:45 - 12:15
        3: [765, 915], // Ca 3: 12:45 - 15:15
        4: [930, 1080], // Ca 4: 15:30 - 18:00
        5: [1095, 1245], // Ca 5: 18:15 - 20:45
      },
      eveningStartMin: 1095,
      slotDurationMin: 50,
    },
    slotLabels: [
      { id: 1, shortLabel: 'Ca 1', timeLabel: '07:00', group: 'am' },
      { id: 2, shortLabel: 'Ca 2', timeLabel: '09:45', group: 'am' },
      { id: 3, shortLabel: 'Ca 3', timeLabel: '12:45', group: 'pm' },
      { id: 4, shortLabel: 'Ca 4', timeLabel: '15:30', group: 'pm' },
      { id: 5, shortLabel: 'Tối', timeLabel: '18:15', group: 'ev' },
    ],
    defaultMapping: {},
    classIdStrategy: 'unique',
    linkingStrategy: 'none',
    headerSignatureKeywords: ['ca hoc', 'hoc vien ngoai giao', 'dav'],
    fileNameHints: ['dav', 'ngoai giao', 'hvng'],
    themeColor: SCHOOL_THEMES.dav.swatchHex,
  },
  {
    id: 'ajc',
    name: 'Học viện Báo chí & Tuyên truyền',
    shortName: 'AJC',
    description: '10 tiết/ngày (Sáng 07:00–11:20, Chiều 13:30–17:50), hỗ trợ nhiều sheet & ô gộp dọc',
    periodSchedule: {
      system: 'continuous',
      periods: {
        1: [420, 470], // 07:00 - 07:50
        2: [470, 520], // 07:50 - 08:40
        3: [520, 570], // 08:40 - 09:30
        4: [580, 630], // 09:40 - 10:30
        5: [630, 680], // 10:30 - 11:20
        6: [810, 860], // 13:30 - 14:20
        7: [860, 910], // 14:20 - 15:10
        8: [910, 960], // 15:10 - 16:00
        9: [970, 1020], // 16:10 - 17:00
        10: [1020, 1070], // 17:00 - 17:50
        11: [1080, 1130], // 18:00 - 18:50
        12: [1130, 1180], // 18:50 - 19:40
        13: [1180, 1230], // 19:40 - 20:30
      },
      eveningStartMin: 1080,
      slotDurationMin: 50,
    },
    slotLabels: [
      { id: 1, shortLabel: 'Sáng 1', timeLabel: '07:00', group: 'am' },
      { id: 2, shortLabel: 'Sáng 2', timeLabel: '09:40', group: 'am' },
      { id: 3, shortLabel: 'Chiều 1', timeLabel: '13:30', group: 'pm' },
      { id: 4, shortLabel: 'Chiều 2', timeLabel: '16:10', group: 'pm' },
      { id: 5, shortLabel: 'Tối', timeLabel: '18:00', group: 'ev' },
    ],
    defaultMapping: {},
    classIdStrategy: 'unique',
    linkingStrategy: 'none',
    headerSignatureKeywords: ['lop tin chi', 'hoc vien bao chi', 'ajc', 'giang duong'],
    fileNameHints: ['ajc', 'bao chi', 'hvbctt'],
    themeColor: SCHOOL_THEMES.ajc.swatchHex,
  },
  {
    id: 'edusoft',
    name: 'Edusoft / PTIT, HUTECH, TDTU…',
    shortName: 'PTIT',
    description: 'Tiết liên tục 1–12, hỗ trợ Nhóm/Tổ TH, Số tiết & chuỗi tuần 1234567890...',
    periodSchedule: {
      system: 'continuous',
      periods: {
        1: [420, 470],
        2: [470, 520],
        3: [520, 570],
        4: [570, 620],
        5: [620, 670],
        6: [670, 720],
        7: [780, 830],
        8: [830, 880],
        9: [880, 930],
        10: [930, 980],
        11: [980, 1030],
        12: [1030, 1080],
        13: [1080, 1130],
        14: [1130, 1180],
        15: [1180, 1230],
      },
      eveningStartMin: 1080,
      slotDurationMin: 50,
    },
    slotLabels: GENERIC_SLOT_LABELS,
    defaultMapping: {},
    classIdStrategy: 'course-group',
    linkingStrategy: 'group-subgroup',
    headerSignatureKeywords: ['nmh', 'tth', 'to th', 'tiet bd', 'edusoft', 'ptit'],
    fileNameHints: ['ptit', 'edusoft', 'hutech', 'tdtu', 'hcmus', 'buu chinh'],
    themeColor: SCHOOL_THEMES.edusoft.swatchHex,
  },
  {
    id: 'ulis',
    name: 'ĐH Ngoại ngữ – ĐHQGHN',
    shortName: 'ULIS',
    description: '12 tiết chuẩn ULIS (07:00–18:25) + Tiết 13 (Zoom/LMS), ghép PHÒNG+GĐ & Đối tượng khóa QH',
    periodSchedule: {
      system: 'continuous',
      periods: {
        1: [420, 470], // 07:00 - 07:50
        2: [470, 520], // 07:50 - 08:40
        3: [525, 575], // 08:45 - 09:35
        4: [590, 640], // 09:50 - 10:40
        5: [645, 695], // 10:45 - 11:35
        6: [695, 745], // 11:35 - 12:25
        7: [780, 830], // 13:00 - 13:50
        8: [830, 880], // 13:50 - 14:40
        9: [885, 935], // 14:45 - 15:35
        10: [950, 1000], // 15:50 - 16:40
        11: [1005, 1055], // 16:45 - 17:35
        12: [1055, 1105], // 17:35 - 18:25
        13: [1110, 1160], // 18:30 - 19:20 (Zoom/LMS online)
        14: [1160, 1210],
        15: [1210, 1260],
      },
      eveningStartMin: 1110,
      slotDurationMin: 50,
    },
    slotLabels: [
      { id: 1, shortLabel: 'Sáng 1', timeLabel: '07:00', group: 'am' },
      { id: 2, shortLabel: 'Sáng 2', timeLabel: '09:50', group: 'am' },
      { id: 3, shortLabel: 'Chiều 1', timeLabel: '13:00', group: 'pm' },
      { id: 4, shortLabel: 'Chiều 2', timeLabel: '15:50', group: 'pm' },
      { id: 5, shortLabel: 'Tối/LMS', timeLabel: '18:30', group: 'ev' },
    ],
    defaultMapping: {},
    classIdStrategy: 'unique',
    linkingStrategy: 'none',
    headerSignatureKeywords: ['doi tuong hoc', 'qh2026', 'qh2025', 'qh2024', 'qh2023', 'ulis', 'dhnn', 'ngon ngu', 'ho va ten giao vien'],
    fileNameHints: ['ulis', 'ngoai ngu', 'dhnn', 'mon chung'],
    themeColor: SCHOOL_THEMES.ulis.swatchHex,
  },
  {
    id: 'vnu',
    name: 'VNU / UET / HUS – ĐHQG Hà Nội',
    shortName: 'VNU',
    description: 'Tiết liên tục 1–14 (07:00–20:50), hỗ trợ header gộp 2 dòng & ghép lớp CL + nhóm TH (N1, N2…)',
    periodSchedule: {
      system: 'continuous',
      periods: {
        1: [420, 470],
        2: [480, 530],
        3: [540, 590],
        4: [600, 650],
        5: [660, 710],
        6: [720, 770],
        7: [780, 830],
        8: [840, 890],
        9: [900, 950],
        10: [960, 1010],
        11: [1020, 1070],
        12: [1080, 1130],
        13: [1140, 1190],
        14: [1200, 1250],
      },
      eveningStartMin: 1080,
      slotDurationMin: 50,
    },
    slotLabels: [
      { id: 1, shortLabel: 'Sáng 1', timeLabel: '07:00', group: 'am' },
      { id: 2, shortLabel: 'Sáng 2', timeLabel: '10:00', group: 'am' },
      { id: 3, shortLabel: 'Chiều 1', timeLabel: '13:00', group: 'pm' },
      { id: 4, shortLabel: 'Chiều 2', timeLabel: '16:00', group: 'pm' },
      { id: 5, shortLabel: 'Tối', timeLabel: '18:00', group: 'ev' },
    ],
    defaultMapping: {},
    classIdStrategy: 'unique',
    linkingStrategy: 'cl-subgroup',
    headerSignatureKeywords: ['ma lhp', 'giang duong', 'so tin chi', 'lop mon hoc', 'uet', 'hus'],
    fileNameHints: ['vnu', 'uet', 'ussh', 'hus', 'dhqg'],
    themeColor: SCHOOL_THEMES.vnu.swatchHex,
  },
  {
    id: 'hcmut',
    name: 'HCMUT / BKU – ĐH Bách khoa TP.HCM',
    shortName: 'BKU',
    description: 'Tiết liên tục 1–16 (06:00–21:50), mặt nạ tiết ---456--- & Nhóm-Tổ',
    periodSchedule: {
      system: 'continuous',
      periods: {
        1: [360, 410],
        2: [420, 470],
        3: [480, 530],
        4: [540, 590],
        5: [600, 650],
        6: [660, 710],
        7: [720, 770],
        8: [780, 830],
        9: [840, 890],
        10: [900, 950],
        11: [960, 1010],
        12: [1020, 1070],
        13: [1080, 1130],
        14: [1140, 1190],
        15: [1200, 1250],
        16: [1260, 1310],
      },
      eveningStartMin: 1080,
      slotDurationMin: 50,
    },
    slotLabels: [
      { id: 1, shortLabel: 'Sáng 1', timeLabel: '07:00', group: 'am' },
      { id: 2, shortLabel: 'Sáng 2', timeLabel: '10:00', group: 'am' },
      { id: 3, shortLabel: 'Chiều 1', timeLabel: '13:00', group: 'pm' },
      { id: 4, shortLabel: 'Chiều 2', timeLabel: '16:00', group: 'pm' },
      { id: 5, shortLabel: 'Tối', timeLabel: '18:00', group: 'ev' },
    ],
    defaultMapping: {},
    classIdStrategy: 'course-group',
    linkingStrategy: 'group-subgroup',
    headerSignatureKeywords: ['nhom-to', 'nhom to', 'ma mh', 'tuan hoc', 'hcmut', 'bku'],
    fileNameHints: ['hcmut', 'bku', 'bktphcm', 'bk hcm'],
    themeColor: SCHOOL_THEMES.hcmut.swatchHex,
  },
  {
    id: 'uit',
    name: 'UIT – ĐH CNTT ĐHQG TP.HCM',
    shortName: 'UIT',
    description: '10 tiết (45p/tiết, 07:30–17:00), hỗ trợ Ngày BĐ/KT, Cách tuần & mã lớp đuôi .1',
    periodSchedule: {
      system: 'continuous',
      periods: {
        1: [450, 495],
        2: [495, 540],
        3: [540, 585],
        4: [600, 645],
        5: [645, 690],
        6: [780, 825],
        7: [825, 870],
        8: [870, 915],
        9: [930, 975],
        10: [975, 1020],
        11: [1080, 1125],
        12: [1125, 1170],
      },
      eveningStartMin: 1080,
      slotDurationMin: 45,
    },
    slotLabels: [
      { id: 1, shortLabel: 'Sáng 1', timeLabel: '07:30', group: 'am' },
      { id: 2, shortLabel: 'Sáng 2', timeLabel: '10:00', group: 'am' },
      { id: 3, shortLabel: 'Chiều 1', timeLabel: '13:00', group: 'pm' },
      { id: 4, shortLabel: 'Chiều 2', timeLabel: '15:30', group: 'pm' },
      { id: 5, shortLabel: 'Tối', timeLabel: '18:00', group: 'ev' },
    ],
    defaultMapping: {},
    classIdStrategy: 'unique',
    linkingStrategy: 'code-suffix',
    headerSignatureKeywords: ['cach tuan', 'ngay bd', 'ngay kt', 'ma lop', 'uit', 'nbd', 'nkt'],
    fileNameHints: ['uit', 'cntt'],
    themeColor: SCHOOL_THEMES.uit.swatchHex,
  },
  {
    id: 'econ',
    name: 'NEU / FTU / Khối Kinh tế',
    shortName: 'NEU',
    description: 'Hệ 6 Ca hoặc 12 tiết liên tục (Ca 1: 07:00–08:50 ... Ca 6: 17:00–18:50)',
    periodSchedule: {
      system: 'continuous',
      periods: {
        1: [420, 470],
        2: [470, 520],
        3: [540, 590],
        4: [590, 640],
        5: [660, 710],
        6: [710, 760],
        7: [780, 830],
        8: [830, 880],
        9: [900, 950],
        10: [950, 1000],
        11: [1020, 1070],
        12: [1070, 1120],
      },
      slots: {
        1: [420, 530], // Ca 1: 07:00 - 08:50
        2: [540, 650], // Ca 2: 09:00 - 10:50
        3: [660, 770], // Ca 3: 11:00 - 12:50
        4: [780, 890], // Ca 4: 13:00 - 14:50
        5: [900, 1010], // Ca 5: 15:00 - 16:50
        6: [1020, 1130], // Ca 6: 17:00 - 18:50
      },
      eveningStartMin: 1020,
      slotDurationMin: 50,
    },
    slotLabels: [
      { id: 1, shortLabel: 'Ca 1', timeLabel: '07:00', group: 'am' },
      { id: 2, shortLabel: 'Ca 2', timeLabel: '09:00', group: 'am' },
      { id: 3, shortLabel: 'Ca 4', timeLabel: '13:00', group: 'pm' },
      { id: 4, shortLabel: 'Ca 5', timeLabel: '15:00', group: 'pm' },
      { id: 5, shortLabel: 'Tối', timeLabel: '17:00', group: 'ev' },
    ],
    defaultMapping: {},
    classIdStrategy: 'unique',
    linkingStrategy: 'none',
    headerSignatureKeywords: ['ca hoc', 'neu', 'ftu', 'tmu', 'aof', 'kinh te quoc dan', 'tien do', 'ma lop tin chi', 'giai doan'],
    fileNameHints: ['neu', 'ftu', 'tmu', 'aof', 'ktqd', 'ngoai thuong'],
    themeColor: SCHOOL_THEMES.econ.swatchHex,
  },
  {
    id: 'fpt',
    name: 'ĐH FPT',
    shortName: 'FPT',
    description: 'Hệ Slot 1–6 (Slot 1: 07:30–09:50, Slot 2: 10:00–12:20, Slot 3: 12:50–15:10, Slot 4: 15:20–17:40)',
    periodSchedule: {
      system: 'slot',
      periods: {},
      slots: {
        1: [450, 590], // 07:30 - 09:50
        2: [600, 740], // 10:00 - 12:20
        3: [770, 910], // 12:50 - 15:10
        4: [920, 1060], // 15:20 - 17:40
        5: [1080, 1220], // 18:00 - 20:20
        6: [1230, 1320], // 20:30 - 22:00
      },
      eveningStartMin: 1080,
      slotDurationMin: 140,
    },
    slotLabels: [
      { id: 1, shortLabel: 'Slot 1', timeLabel: '07:30', group: 'am' },
      { id: 2, shortLabel: 'Slot 2', timeLabel: '10:00', group: 'am' },
      { id: 3, shortLabel: 'Slot 3', timeLabel: '12:50', group: 'pm' },
      { id: 4, shortLabel: 'Slot 4', timeLabel: '15:20', group: 'pm' },
      { id: 5, shortLabel: 'Slot 5', timeLabel: '18:00', group: 'ev' },
    ],
    defaultMapping: {},
    classIdStrategy: 'unique',
    linkingStrategy: 'none',
    headerSignatureKeywords: ['slot', 'fpt', 'subject code', 'class name'],
    fileNameHints: ['fpt', 'fu'],
    themeColor: SCHOOL_THEMES.fpt.swatchHex,
  },
  {
    id: 'custom',
    name: 'Trường khác / Tự động',
    shortName: 'TKB',
    description: 'Tự nhận diện cột & chỉnh linh hoạt khung giờ tiết học cho mọi trường đại học',
    periodSchedule: buildStandardPeriodSchedule({
      system: 'continuous',
      morningStartMin: 420,
      afternoonStartMin: 780,
      periodMin: 50,
      breakMin: 0,
      morningCount: 6,
      totalPeriods: 12,
      eveningStartMin: 1080,
    }),
    slotLabels: GENERIC_SLOT_LABELS,
    defaultMapping: {},
    classIdStrategy: 'course-group',
    linkingStrategy: 'group-subgroup',
    headerSignatureKeywords: [],
    themeColor: SCHOOL_THEMES.custom.swatchHex,
  },
];

const CUSTOM_PROFILES_KEY = 'smart-tkb-custom-profiles-v1';

export function computeHeaderFingerprint(headers: string[]): string {
  return headers
    .map((h) => h.trim().toLowerCase().replace(/\s+/g, ' '))
    .filter(Boolean)
    .sort()
    .join('|');
}

export function loadCustomProfiles(): SchoolProfile[] {
  if (typeof localStorage === 'undefined') return [];
  try {
    const raw = localStorage.getItem(CUSTOM_PROFILES_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as SchoolProfile[]) : [];
  } catch {
    return [];
  }
}

export function saveCustomProfile(profile: SchoolProfile): SchoolProfile[] {
  const existing = loadCustomProfiles();
  const toSave: SchoolProfile = { ...profile, isCustom: true };
  const idx = existing.findIndex((p) => p.id === toSave.id);
  const next = idx >= 0 ? existing.map((p, i) => (i === idx ? toSave : p)) : [toSave, ...existing];
  if (typeof localStorage !== 'undefined') {
    try {
      localStorage.setItem(CUSTOM_PROFILES_KEY, JSON.stringify(next.slice(0, 20)));
    } catch {
      // Ignore quota errors
    }
  }
  return next;
}

export function deleteCustomProfile(id: string): SchoolProfile[] {
  const next = loadCustomProfiles().filter((p) => p.id !== id);
  if (typeof localStorage !== 'undefined') {
    try {
      localStorage.setItem(CUSTOM_PROFILES_KEY, JSON.stringify(next));
    } catch {
      // Ignore quota errors
    }
  }
  return next;
}

export function getAllSchoolProfiles(): SchoolProfile[] {
  return [...BUILT_IN_SCHOOL_PROFILES, ...loadCustomProfiles()];
}

export function getSchoolProfileById(id?: string): SchoolProfile {
  if (!id) return BUILT_IN_SCHOOL_PROFILES[0];
  const all = getAllSchoolProfiles();
  return all.find((p) => p.id === id) || BUILT_IN_SCHOOL_PROFILES.find((p) => p.id === 'custom')!;
}

export function findCustomProfileByFingerprint(headers: string[]): SchoolProfile | null {
  const fp = computeHeaderFingerprint(headers);
  if (!fp) return null;
  const custom = loadCustomProfiles();
  return custom.find((p) => p.headerFingerprint && p.headerFingerprint === fp) || null;
}

export function exportProfileJson(profile: SchoolProfile): string {
  return JSON.stringify(profile, null, 2);
}

export function importProfileJson(jsonText: string): SchoolProfile {
  const parsed = JSON.parse(jsonText) as Partial<SchoolProfile>;
  if (!parsed || typeof parsed !== 'object' || !parsed.name || !parsed.periodSchedule) {
    throw new Error('File cấu hình trường không hợp lệ.');
  }
  const id = parsed.id?.trim() || `custom-${Date.now()}`;
  return {
    id,
    name: String(parsed.name),
    shortName: String(parsed.shortName || parsed.name.slice(0, 4).toUpperCase()),
    description: String(parsed.description || 'Cấu hình trường đã nhập'),
    periodSchedule: parsed.periodSchedule,
    slotLabels: Array.isArray(parsed.slotLabels) && parsed.slotLabels.length === 5
      ? parsed.slotLabels
      : deriveSlotLabelsFromSchedule(parsed.periodSchedule),
    defaultMapping: parsed.defaultMapping || {},
    classIdStrategy: parsed.classIdStrategy || 'course-group',
    linkingStrategy: parsed.linkingStrategy || 'group-subgroup',
    headerSignatureKeywords: Array.isArray(parsed.headerSignatureKeywords) ? parsed.headerSignatureKeywords : [],
    themeColor: parsed.themeColor || SCHOOL_THEMES.custom.swatchHex,
    isCustom: true,
    headerFingerprint: parsed.headerFingerprint,
  };
}
