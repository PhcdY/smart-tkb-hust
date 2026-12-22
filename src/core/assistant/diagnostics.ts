import type { HardConstraints, RankedSchedule, SchoolScheduleMeta, SortCriterionKey, SortWeights } from '../types';
import { formatMinutes } from '../parser/weekTimeParser';
import { HUST_SCHEDULE_META } from '../schoolMeta';

export type IssueKind =
  | 'orphanDay'
  | 'kip1'
  | 'longGap'
  | 'lateEnd'
  | 'tightLunch'
  | 'marathon'
  | 'matrixAvoid';

export interface Issue {
  kind: IssueKind;
  days: number[];
  title: string;
  detail: string;
  severity: 'warn' | 'info';
}

const fmtDays = (days: number[]) => days.map((d) => (d === 8 ? 'CN' : `T${d}`)).join(', ');

export function issueCriterionKey(kind: IssueKind): SortCriterionKey {
  switch (kind) {
    case 'orphanDay':
      return 'noOrphanDays';
    case 'kip1':
      return 'sleepIn';
    case 'longGap':
      return 'minGaps';
    case 'lateEnd':
      return 'finishEarly';
    case 'tightLunch':
      return 'lunchBreak';
    case 'marathon':
      return 'noMarathon';
    case 'matrixAvoid':
      return 'timeMatrix';
  }
}

export function criterionToIssueKind(key: string): IssueKind | null {
  switch (key) {
    case 'noOrphanDays':
      return 'orphanDay';
    case 'sleepIn':
      return 'kip1';
    case 'minGaps':
      return 'longGap';
    case 'finishEarly':
      return 'lateEnd';
    case 'lunchBreak':
      return 'tightLunch';
    case 'noMarathon':
      return 'marathon';
    case 'timeMatrix':
      return 'matrixAvoid';
    default:
      return null;
  }
}

/**
 * Pure, fast (<5ms) diagnostic scan of a single timetable.
 * Always reports orphan days; reports other issues only when the user cares about the matching criterion (> 0).
 */
export function diagnose(
  schedule: RankedSchedule | null | undefined,
  _constraints: HardConstraints,
  weights: SortWeights,
  schoolMeta: SchoolScheduleMeta = HUST_SCHEDULE_META
): Issue[] {
  if (!schedule) return [];
  const m = schedule.metrics;
  const issues: Issue[] = [];

  // Orphan days are always reported
  if (m.orphanDays.length > 0) {
    const firstDay = m.orphanDays[0];
    const p = m.dailyPeriods[firstDay] || 0;
    const title =
      m.orphanDays.length === 1
        ? `T${firstDay} chỉ học 1 buổi (${p} tiết)`
        : `${m.orphanDays.length} ngày học lẻ (${fmtDays(m.orphanDays)})`;
    issues.push({
      kind: 'orphanDay',
      days: [...m.orphanDays],
      title,
      detail: 'Cả ngày lên trường nhưng học ít tiết.',
      severity: 'warn',
    });
  }

  // Early morning class (per-school first slot)
  if ((weights.sleepIn ?? 0) > 0 && m.kip1Count > 0) {
    const earlySessions = schedule.units.flatMap((u) => u.sessions.filter((s) => s.startMin <= schoolMeta.earlyCutoffMin));
    const kip1Days = Array.from(new Set(earlySessions.map((s) => s.day))).sort((a, b) => a - b);
    const earliestMin = earlySessions.length > 0 ? Math.min(...earlySessions.map((s) => s.startMin)) : schoolMeta.earlyStartMin;
    issues.push({
      kind: 'kip1',
      days: kip1Days,
      title: `${m.kip1Count} buổi ${schoolMeta.earlySlotLabel} (${fmtDays(kip1Days)})`,
      detail: `Phải vào lớp lúc ${formatMinutes(earliestMin)}.`,
      severity: m.kip1Count >= 2 ? 'warn' : 'info',
    });
  }

  // Matrix avoid hits
  if ((weights.timeMatrix ?? 0) > 0 && m.matrixHits.avoid > 0) {
    issues.push({
      kind: 'matrixAvoid',
      days: [],
      title: `${m.matrixHits.avoid} ca rơi vào ô Né`,
      detail: 'Có buổi học nằm ở khung giờ bạn đánh dấu Né nếu được.',
      severity: 'warn',
    });
  }

  // Tight lunch
  if ((weights.lunchBreak ?? 0) > 0 && m.hasLunchIssue) {
    issues.push({
      kind: 'tightLunch',
      days: [],
      title: `Sát giờ nghỉ trưa (< ${schoolMeta.lunchMinGapMin} phút)`,
      detail: 'Có ngày ca sáng và ca chiều kẹp sát giờ ăn trưa.',
      severity: 'warn',
    });
  }

  // Late end (> school's official afternoon end)
  if ((weights.finishEarly ?? 0) > 0 && m.latestEndMin > schoolMeta.afternoonEndMin) {
    const lateDays = Array.from(
      new Set(schedule.units.flatMap((u) => u.sessions.filter((s) => s.endMin > schoolMeta.afternoonEndMin).map((s) => s.day)))
    ).sort((a, b) => a - b);
    const afEndStr = formatMinutes(schoolMeta.afternoonEndMin);
    issues.push({
      kind: 'lateEnd',
      days: lateDays,
      title: `Về muộn nhất ${formatMinutes(m.latestEndMin)}`,
      detail: `Có buổi học sau ${afEndStr} (${fmtDays(lateDays)}).`,
      severity: 'info',
    });
  }

  // Long gaps (>= 120m/week)
  if ((weights.minGaps ?? 0) > 0 && m.totalGapMin >= 120) {
    const hours = (m.totalGapMin / 60).toFixed(1).replace('.', ',');
    issues.push({
      kind: 'longGap',
      days: [],
      title: `Chờ trống ${hours} giờ/tuần`,
      detail: 'Khoảng nghỉ giữa các ca trong ngày hơi dài.',
      severity: m.totalGapMin >= 240 ? 'warn' : 'info',
    });
  }

  // Marathon (> 6 consecutive periods)
  if ((weights.noMarathon ?? 0) > 0 && m.maxConsecutivePeriods > 6) {
    issues.push({
      kind: 'marathon',
      days: [],
      title: `Học liền ${m.maxConsecutivePeriods} tiết`,
      detail: 'Có buổi học dồn nhiều tiết liên tiếp.',
      severity: 'info',
    });
  }

  return issues;
}
