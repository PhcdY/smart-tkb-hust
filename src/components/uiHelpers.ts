import type { RankedSchedule, ScheduleUnit } from '../core/types';

export const COURSE_COLORS = [
  'var(--course-1)',
  'var(--course-2)',
  'var(--course-3)',
  'var(--course-4)',
  'var(--course-5)',
  'var(--course-6)',
  'var(--course-7)',
  'var(--course-8)',
];

export const WEEK_DAYS = [2, 3, 4, 5, 6, 7];

export function courseColor(selectedCourses: string[], code: string): string {
  const idx = selectedCourses.indexOf(code);
  return COURSE_COLORS[(idx < 0 ? 0 : idx) % COURSE_COLORS.length];
}

export function dayShort(day: number): string {
  return day === 8 ? 'CN' : `T${day}`;
}

export function dayLong(day: number): string {
  return day === 8 ? 'Chủ nhật' : `Thứ ${day}`;
}

export function formatCount(n: number, capped: boolean): string {
  return `${n.toLocaleString('vi-VN')}${capped ? '+' : ''}`;
}

export type ScoreTone = 'success' | 'warning' | 'error';

export function scoreTone(score: number): { tone: ScoreTone; label: string } {
  if (score >= 75) return { tone: 'success', label: 'Tốt' };
  if (score >= 60) return { tone: 'warning', label: 'Khá' };
  return { tone: 'error', label: 'Chưa tốt' };
}

/** Weekdays (T2–T7) on which the schedule has no class. */
export function freeDays(schedule: RankedSchedule): number[] {
  const active = new Set(schedule.metrics.activeDays);
  return WEEK_DAYS.filter((d) => !active.has(d));
}

export function freeDaysLabel(schedule: RankedSchedule): string {
  const free = freeDays(schedule);
  return free.length ? `nghỉ ${free.map(dayShort).join(', ')}` : 'không có ngày nghỉ';
}

function unitKey(u: ScheduleUnit): string {
  return u.isLabTrack ? `${u.courseCode}:TN` : u.courseCode;
}

/** Short human description of how `schedule` differs from `base`, e.g. "MI1121 → lớp 159922". */
export function describeDiff(schedule: RankedSchedule, base: RankedSchedule | undefined): string {
  if (!base || base.id === schedule.id) return '';
  const baseMap = new Map(base.units.map((u) => [unitKey(u), u.primaryClassId]));
  const changes: string[] = [];
  for (const u of schedule.units) {
    const prev = baseMap.get(unitKey(u));
    if (prev && prev !== u.primaryClassId) {
      changes.push(`${u.courseCode}${u.isLabTrack ? ' (TN)' : ''} → lớp ${u.primaryClassId}`);
    }
  }
  if (changes.length === 0) return 'Cùng lớp, khác cách tính điểm';
  if (changes.length <= 2) return changes.join(' · ');
  return `${changes.slice(0, 2).join(' · ')} · +${changes.length - 2} môn khác`;
}

// ── Weeks ──

/** Week numbers in a hex week mask (bit n = week n). Empty for an unknown mask ("0"). */
export function maskWeeks(hex: string): number[] {
  const m = BigInt('0x' + (hex || '0'));
  const out: number[] = [];
  for (let w = 0; w < 64; w++) if ((m >> BigInt(w)) & 1n) out.push(w);
  return out;
}

export function orMasks(a: string, b: string): string {
  return (BigInt('0x' + (a || '0')) | BigInt('0x' + (b || '0'))).toString(16);
}

/** Every week in which the schedule has at least one class. */
export function scheduleWeeks(units: { sessions: { weeksMask: string }[] }[]): number[] {
  let m = 0n;
  for (const u of units) for (const s of u.sessions) m |= BigInt('0x' + (s.weeksMask || '0'));
  return maskWeeks(m.toString(16));
}

/**
 * Short label for a session that does not run every week of the term ("Tuần chẵn", "Tuần 39–41",
 * "5 tuần"), or null when it runs (almost) every week.
 */
export function partialWeeksLabel(weeks: number[], termWeeks: number[]): string | null {
  if (weeks.length === 0 || termWeeks.length === 0) return null;
  if (weeks.length > termWeeks.length * 0.75) return null;
  if (weeks.length >= 4 && weeks.every((w) => w % 2 === 0)) return 'Tuần chẵn';
  if (weeks.length >= 4 && weeks.every((w) => w % 2 === 1)) return 'Tuần lẻ';
  const contiguous = weeks.every((w, i) => i === 0 || w === weeks[i - 1] + 1);
  if (contiguous) return weeks.length === 1 ? `Chỉ tuần ${weeks[0]}` : `Tuần ${weeks[0]}–${weeks[weeks.length - 1]}`;
  return `${weeks.length} tuần`;
}
