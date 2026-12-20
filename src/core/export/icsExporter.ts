import type { RankedSchedule } from '../types';

const DAY_TO_ICSDOW: Record<number, string> = {
  2: 'MO',
  3: 'TU',
  4: 'WE',
  5: 'TH',
  6: 'FR',
  7: 'SA',
  8: 'SU',
};

function pad(n: number): string {
  return String(n).padStart(2, '0');
}

function formatIcsDateTime(date: Date, minutesFromMidnight: number): string {
  const h = Math.floor(minutesFromMidnight / 60);
  const m = minutesFromMidnight % 60;
  return `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}T${pad(h)}${pad(m)}00`;
}

function nextDateForDay(base: Date, hustDay: number): Date {
  // JS getDay(): 0=Sun, 1=Mon..6=Sat; hustDay: 2=Mon..7=Sat, 8=Sun
  const targetJsDay = hustDay === 8 ? 0 : hustDay - 1;
  const d = new Date(base.getFullYear(), base.getMonth(), base.getDate());
  const diff = (targetJsDay - d.getDay() + 7) % 7;
  d.setDate(d.getDate() + diff);
  return d;
}

function escapeIcsText(s: string): string {
  return s.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\n/g, '\\n');
}

export function generateIcsContent(
  schedule: RankedSchedule,
  semesterLabel = 'HUST',
  startDate: Date = new Date()
): string {
  const lines: string[] = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Smart TKB HUST//VN',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    `X-WR-CALNAME:${escapeIcsText(`TKB ${semesterLabel}`)}`,
  ];

  const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z');
  let eventIdx = 0;

  for (const unit of schedule.units) {
    for (const session of unit.sessions) {
      eventIdx++;
      const firstDate = nextDateForDay(startDate, session.day);
      const dtStart = formatIcsDateTime(firstDate, session.startMin);
      const dtEnd = formatIcsDateTime(firstDate, session.endMin);
      const byDay = DAY_TO_ICSDOW[session.day] || 'MO';
      const summary = `${unit.courseCode} - ${unit.courseName} (${session.sessionType})`;
      const desc = [
        `Mã lớp: ${unit.classIds.join(', ')}`,
        session.weeksLabel ? `Tuần học: ${session.weeksLabel}` : '',
        unit.lecturer ? `Giảng viên: ${unit.lecturer}` : '',
      ]
        .filter(Boolean)
        .join('\n');

      lines.push(
        'BEGIN:VEVENT',
        `UID:tkb-${unit.unitId}-${eventIdx}@smart-tkb-hust`,
        `DTSTAMP:${stamp}`,
        `DTSTART;TZID=Asia/Ho_Chi_Minh:${dtStart}`,
        `DTEND;TZID=Asia/Ho_Chi_Minh:${dtEnd}`,
        `RRULE:FREQ=WEEKLY;COUNT=15;BYDAY=${byDay}`,
        `SUMMARY:${escapeIcsText(summary)}`,
        `LOCATION:${escapeIcsText(session.room || '')}`,
        `DESCRIPTION:${escapeIcsText(desc)}`,
        'END:VEVENT'
      );
    }
  }

  lines.push('END:VCALENDAR');
  return lines.join('\r\n');
}

export function downloadIcsFile(schedule: RankedSchedule, semesterLabel = 'HUST'): void {
  const content = generateIcsContent(schedule, semesterLabel);
  const blob = new Blob([content], { type: 'text/calendar;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `thoi-khoa-bieu-${semesterLabel.replace(/\s+/g, '-')}.ics`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
