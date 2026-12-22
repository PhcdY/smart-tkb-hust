import type { ParsedDataset, PeriodScheduleConfig, SchoolScheduleMeta, SlotLabelDef } from './types';
import { SLOT_RANGES } from './timeSlots';

export const HUST_SCHEDULE_META: SchoolScheduleMeta = {
  earlySlotLabel: 'kíp 1',
  earlyStartMin: 405,
  earlyCutoffMin: 420,
  secondMorningStartMin: 555,
  afternoonStartMin: 750,
  afternoonEndMin: 1050,
  lunchWindow: [705, 750],
  lunchMinGapMin: 40,
  lunchCrossBounds: [680, 760, 720, 810],
  slotRanges: SLOT_RANGES,
  slotNames: { 1: 'Kíp 1', 2: 'Kíp 2', 3: 'Kíp 3', 4: 'Kíp 4', 5: 'Tối' },
};

export const SCHOOL_SCHEDULE_METAS: Record<string, SchoolScheduleMeta> = {
  hust: HUST_SCHEDULE_META,
  ulis: {
    earlySlotLabel: 'ca Sáng 1',
    earlyStartMin: 420,
    earlyCutoffMin: 430,
    secondMorningStartMin: 590,
    afternoonStartMin: 780,
    afternoonEndMin: 1105,
    lunchWindow: [745, 780],
    lunchMinGapMin: 30,
    lunchCrossBounds: [690, 760, 765, 840],
    slotRanges: {
      1: [0, 585],
      2: [585, 760],
      3: [760, 945],
      4: [945, 1108],
      5: [1108, 1440],
    },
    slotNames: { 1: 'Sáng 1', 2: 'Sáng 2', 3: 'Chiều 1', 4: 'Chiều 2', 5: 'Tối/LMS' },
  },
  dav: {
    earlySlotLabel: 'Ca 1',
    earlyStartMin: 420,
    earlyCutoffMin: 430,
    secondMorningStartMin: 585,
    afternoonStartMin: 765,
    afternoonEndMin: 1080,
    lunchWindow: [735, 765],
    lunchMinGapMin: 25,
    lunchCrossBounds: [680, 750, 750, 825],
    slotRanges: {
      1: [0, 580],
      2: [580, 750],
      3: [750, 925],
      4: [925, 1090],
      5: [1090, 1440],
    },
    slotNames: { 1: 'Ca 1', 2: 'Ca 2', 3: 'Ca 3', 4: 'Ca 4', 5: 'Tối' },
  },
  ajc: {
    earlySlotLabel: 'ca Sáng 1',
    earlyStartMin: 420,
    earlyCutoffMin: 430,
    secondMorningStartMin: 580,
    afternoonStartMin: 810,
    afternoonEndMin: 1070,
    lunchWindow: [680, 810],
    lunchMinGapMin: 40,
    lunchCrossBounds: [660, 740, 780, 860],
    slotRanges: {
      1: [0, 575],
      2: [575, 740],
      3: [740, 965],
      4: [965, 1075],
      5: [1075, 1440],
    },
    slotNames: { 1: 'Sáng 1', 2: 'Sáng 2', 3: 'Chiều 1', 4: 'Chiều 2', 5: 'Tối' },
  },
  vnu: {
    earlySlotLabel: 'ca Sáng 1',
    earlyStartMin: 420,
    earlyCutoffMin: 430,
    secondMorningStartMin: 600,
    afternoonStartMin: 780,
    afternoonEndMin: 1070,
    lunchWindow: [710, 780],
    lunchMinGapMin: 40,
    lunchCrossBounds: [690, 775, 765, 840],
    slotRanges: {
      1: [0, 595],
      2: [595, 775],
      3: [775, 955],
      4: [955, 1075],
      5: [1075, 1440],
    },
    slotNames: { 1: 'Sáng 1', 2: 'Sáng 2', 3: 'Chiều 1', 4: 'Chiều 2', 5: 'Tối' },
  },
  edusoft: {
    earlySlotLabel: 'ca Sáng 1',
    earlyStartMin: 420,
    earlyCutoffMin: 430,
    secondMorningStartMin: 570,
    afternoonStartMin: 780,
    afternoonEndMin: 1080,
    lunchWindow: [720, 780],
    lunchMinGapMin: 40,
    lunchCrossBounds: [670, 740, 760, 840],
    slotRanges: {
      1: [0, 570],
      2: [570, 750],
      3: [750, 930],
      4: [930, 1080],
      5: [1080, 1440],
    },
    slotNames: { 1: 'Sáng 1', 2: 'Sáng 2', 3: 'Chiều 1', 4: 'Chiều 2', 5: 'Tối' },
  },
  hcmut: {
    earlySlotLabel: 'tiết sáng sớm',
    earlyStartMin: 420,
    earlyCutoffMin: 430,
    secondMorningStartMin: 600,
    afternoonStartMin: 780,
    afternoonEndMin: 1070,
    lunchWindow: [710, 780],
    lunchMinGapMin: 40,
    lunchCrossBounds: [690, 775, 765, 840],
    slotRanges: {
      1: [0, 595],
      2: [595, 750],
      3: [750, 955],
      4: [955, 1075],
      5: [1075, 1440],
    },
    slotNames: { 1: 'Sáng 1', 2: 'Sáng 2', 3: 'Chiều 1', 4: 'Chiều 2', 5: 'Tối' },
  },
  uit: {
    earlySlotLabel: 'ca Sáng 1',
    earlyStartMin: 450,
    earlyCutoffMin: 460,
    secondMorningStartMin: 600,
    afternoonStartMin: 780,
    afternoonEndMin: 1020,
    lunchWindow: [690, 780],
    lunchMinGapMin: 40,
    lunchCrossBounds: [660, 730, 760, 840],
    slotRanges: {
      1: [0, 595],
      2: [595, 730],
      3: [730, 925],
      4: [925, 1050],
      5: [1050, 1440],
    },
    slotNames: { 1: 'Sáng 1', 2: 'Sáng 2', 3: 'Chiều 1', 4: 'Chiều 2', 5: 'Tối' },
  },
  econ: {
    earlySlotLabel: 'Ca 1',
    earlyStartMin: 420,
    earlyCutoffMin: 430,
    secondMorningStartMin: 540,
    afternoonStartMin: 780,
    afternoonEndMin: 1020,
    lunchWindow: [720, 780],
    lunchMinGapMin: 40,
    lunchCrossBounds: [680, 775, 765, 840],
    slotRanges: {
      1: [0, 535],
      2: [535, 775],
      3: [775, 895],
      4: [895, 1015],
      5: [1015, 1440],
    },
    slotNames: { 1: 'Ca 1', 2: 'Ca 2', 3: 'Ca 4', 4: 'Ca 5', 5: 'Tối' },
  },
  fpt: {
    earlySlotLabel: 'Slot 1',
    earlyStartMin: 450,
    earlyCutoffMin: 460,
    secondMorningStartMin: 600,
    afternoonStartMin: 770,
    afternoonEndMin: 1060,
    lunchWindow: [740, 770],
    lunchMinGapMin: 25,
    lunchCrossBounds: [700, 755, 755, 820],
    slotRanges: {
      1: [0, 595],
      2: [595, 755],
      3: [755, 915],
      4: [915, 1070],
      5: [1070, 1440],
    },
    slotNames: { 1: 'Slot 1', 2: 'Slot 2', 3: 'Slot 3', 4: 'Slot 4', 5: 'Slot 5' },
  },
};

function parseTimeLabelMin(label?: string): number | null {
  if (!label) return null;
  const m = label.trim().match(/^(\d{1,2}):(\d{2})$/);
  if (!m) return null;
  return Number(m[1]) * 60 + Number(m[2]);
}

function buildSlotNamesFromLabels(slotLabels?: SlotLabelDef[], fallback?: Record<number, string>): Record<number, string> {
  if (!slotLabels || slotLabels.length < 5) {
    return fallback ? { ...fallback } : { 1: 'Sáng 1', 2: 'Sáng 2', 3: 'Chiều 1', 4: 'Chiều 2', 5: 'Tối' };
  }
  const names: Record<number, string> = {};
  for (const s of slotLabels) {
    names[s.id] = s.shortLabel;
  }
  return names;
}

function computeMetaFromSchedule(
  schedule: PeriodScheduleConfig,
  slotLabels?: SlotLabelDef[],
  baseEarlyLabel?: string
): SchoolScheduleMeta {
  let earlyStartMin = 420;
  let secondMorningStartMin = 570;
  let morningEndMin = 720;
  let afternoonStartMin = 780;
  let afternoonEndMin = 1080;
  let evStartMin = schedule.eveningStartMin ?? 1080;

  if (schedule.system === 'slot' && schedule.slots) {
    const s = schedule.slots;
    earlyStartMin = s[1]?.[0] ?? 450;
    secondMorningStartMin = s[2]?.[0] ?? 600;
    morningEndMin = s[2]?.[1] ?? 740;
    afternoonStartMin = s[3]?.[0] ?? 770;
    afternoonEndMin = s[4]?.[1] ?? 1060;
    evStartMin = s[5]?.[0] ?? schedule.eveningStartMin ?? afternoonEndMin + 10;
  } else if (schedule.system === 'shift-split') {
    const mEntries = Object.entries(schedule.periods)
      .map(([k, v]) => [Number(k), v] as const)
      .sort((a, b) => a[0] - b[0]);
    const aEntries = Object.entries(schedule.afternoonPeriods || {})
      .map(([k, v]) => [Number(k), v] as const)
      .sort((a, b) => a[0] - b[0]);
    if (mEntries.length > 0) {
      earlyStartMin = mEntries[0][1][0];
      secondMorningStartMin = mEntries[Math.min(3, mEntries.length - 1)][1][0];
      morningEndMin = mEntries[mEntries.length - 1][1][1];
    }
    if (aEntries.length > 0) {
      afternoonStartMin = aEntries[0][1][0];
      afternoonEndMin = aEntries[aEntries.length - 1][1][1];
    }
    evStartMin = schedule.eveningStartMin ?? afternoonEndMin + 15;
  } else {
    const entries = Object.entries(schedule.periods)
      .map(([k, v]) => [Number(k), v] as const)
      .sort((a, b) => a[0] - b[0]);
    if (entries.length > 0) {
      earlyStartMin = entries[0][1][0];
      const morning = entries.filter(([, v]) => v[1] <= 760);
      const afternoon = entries.filter(([, v]) => v[0] >= 740 && v[0] < (schedule.eveningStartMin ?? 1080));
      if (morning.length > 0) {
        const midIdx = Math.min(morning.length - 1, Math.max(1, Math.floor(morning.length / 2)));
        secondMorningStartMin = morning[midIdx][1][0];
        morningEndMin = morning[morning.length - 1][1][1];
      }
      if (afternoon.length > 0) {
        afternoonStartMin = afternoon[0][1][0];
        afternoonEndMin = afternoon[afternoon.length - 1][1][1];
      }
      evStartMin = schedule.eveningStartMin ?? Math.max(1080, afternoonEndMin + 5);
    }
  }

  const lunchStart = Math.min(morningEndMin, afternoonStartMin - 20);
  const lunchEnd = Math.max(afternoonStartMin, lunchStart + 25);
  const rawGap = Math.max(0, lunchEnd - lunchStart);
  const lunchMinGapMin = rawGap >= 45 ? 40 : rawGap >= 30 ? Math.max(25, rawGap - 5) : 25;

  const s1End = Math.max(earlyStartMin + 60, secondMorningStartMin - 5);
  const s2End = Math.max(s1End + 60, Math.round((morningEndMin + afternoonStartMin) / 2));
  const s3End = Math.max(s2End + 60, Math.round((afternoonStartMin + afternoonEndMin) / 2));
  const s4End = Math.max(s3End + 60, Math.min(evStartMin, afternoonEndMin + 5));

  const slotNames = buildSlotNamesFromLabels(slotLabels);
  const earlySlotLabel = baseEarlyLabel || slotNames[1] || 'ca Sáng 1';

  return {
    earlySlotLabel,
    earlyStartMin,
    earlyCutoffMin: earlyStartMin + 10,
    secondMorningStartMin,
    afternoonStartMin,
    afternoonEndMin,
    lunchWindow: [lunchStart, lunchEnd],
    lunchMinGapMin,
    lunchCrossBounds: [Math.max(600, morningEndMin - 50), Math.min(800, morningEndMin + 20), Math.max(690, afternoonStartMin - 20), Math.min(870, afternoonStartMin + 60)],
    slotRanges: {
      1: [0, s1End],
      2: [s1End, s2End],
      3: [s2End, s3End],
      4: [s3End, s4End],
      5: [s4End, 1440],
    },
    slotNames,
  };
}

export function deriveSchoolScheduleMeta(
  schoolId: string,
  schedule?: PeriodScheduleConfig,
  slotLabels?: SlotLabelDef[],
  isUserEditedSchedule = false
): SchoolScheduleMeta {
  const key = (schoolId || 'custom').toLowerCase();
  const preset = SCHOOL_SCHEDULE_METAS[key];

  if (preset) {
    if (schedule && isUserEditedSchedule) {
      return computeMetaFromSchedule(schedule, slotLabels, preset.earlySlotLabel);
    }
    return {
      ...preset,
      lunchWindow: [preset.lunchWindow[0], preset.lunchWindow[1]],
      lunchCrossBounds: [...preset.lunchCrossBounds],
      slotRanges: { ...preset.slotRanges },
      slotNames: buildSlotNamesFromLabels(slotLabels, preset.slotNames),
    };
  }

  if (schedule) {
    const rawNames = buildSlotNamesFromLabels(slotLabels);
    const label1 = rawNames[1] ? (rawNames[1].toLowerCase().startsWith('sáng') ? `ca ${rawNames[1]}` : rawNames[1]) : 'ca Sáng 1';
    return computeMetaFromSchedule(schedule, slotLabels, label1);
  }

  // Fallback generic non-HUST meta derived from slotLabels if present
  const names = buildSlotNamesFromLabels(slotLabels);
  const t1 = parseTimeLabelMin(slotLabels?.find((s) => s.id === 1)?.timeLabel) ?? 420;
  const t2 = parseTimeLabelMin(slotLabels?.find((s) => s.id === 2)?.timeLabel) ?? 570;
  const t3 = parseTimeLabelMin(slotLabels?.find((s) => s.id === 3)?.timeLabel) ?? 780;
  const t4 = parseTimeLabelMin(slotLabels?.find((s) => s.id === 4)?.timeLabel) ?? 930;
  const t5 = parseTimeLabelMin(slotLabels?.find((s) => s.id === 5)?.timeLabel) ?? 1080;
  const lStart = Math.max(660, Math.min(720, t3 - 60));
  const label1 = names[1].toLowerCase().startsWith('sáng') ? `ca ${names[1]}` : names[1];
  return {
    earlySlotLabel: label1,
    earlyStartMin: t1,
    earlyCutoffMin: t1 + 10,
    secondMorningStartMin: t2,
    afternoonStartMin: t3,
    afternoonEndMin: t5,
    lunchWindow: [lStart, t3],
    lunchMinGapMin: Math.max(25, Math.min(40, t3 - lStart - 5)),
    lunchCrossBounds: [lStart - 40, lStart + 30, t3 - 20, t3 + 60],
    slotRanges: {
      1: [0, t2 - 5],
      2: [t2 - 5, t3 - 10],
      3: [t3 - 10, t4 - 5],
      4: [t4 - 5, t5],
      5: [t5, 1440],
    },
    slotNames: names,
  };
}

export function getDatasetSchoolMeta(
  dataset?: Pick<ParsedDataset, 'schoolId' | 'scheduleMeta' | 'slotLabels'> | null
): SchoolScheduleMeta {
  if (!dataset) return HUST_SCHEDULE_META;
  if (dataset.scheduleMeta) return dataset.scheduleMeta;
  const key = (dataset.schoolId || '').toLowerCase();
  if (key && SCHOOL_SCHEDULE_METAS[key]) {
    const preset = SCHOOL_SCHEDULE_METAS[key];
    return {
      ...preset,
      slotNames: buildSlotNamesFromLabels(dataset.slotLabels, preset.slotNames),
    };
  }
  return deriveSchoolScheduleMeta(dataset.schoolId || 'custom', undefined, dataset.slotLabels);
}
