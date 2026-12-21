import { useEffect, useMemo, useRef } from 'react';
import { EyeOff, Pin, PinOff, Repeat, X } from 'lucide-react';
import { useSchedulerStore } from '../store/useSchedulerStore';
import { formatMinutes } from '../core/parser/weekTimeParser';
import type { ScheduleUnit, Session } from '../core/types';
import { dayLong } from './uiHelpers';

export interface SelectedBlock {
  unit: ScheduleUnit;
  session: Session;
}

interface BlockPopoverProps {
  block: SelectedBlock;
  color: string;
  style: React.CSSProperties;
  onClose: () => void;
  onChangeClass: (courseCode: string, isLab?: boolean) => void;
  /** The class turned out full / cannot be registered. */
  onClassFull: (unit: ScheduleUnit) => void;
}

export function BlockPopover({ block, color, style, onClose, onChangeClass, onClassFull }: BlockPopoverProps) {
  const { unit, session } = block;
  const pinnedClasses = useSchedulerStore((s) => s.pinnedClasses);
  const pinClass = useSchedulerStore((s) => s.pinClass);
  const unpinClass = useSchedulerStore((s) => s.unpinClass);
  const excludeClass = useSchedulerStore((s) => s.excludeClass);
  const dataset = useSchedulerStore((s) => s.dataset);
  const excludedClasses = useSchedulerStore((s) => s.excludedClasses);
  const ref = useRef<HTMLDivElement>(null);

  const pinKey = unit.isLabTrack ? `${unit.courseCode}:TN` : unit.courseCode;
  const isPinned = pinnedClasses[pinKey] === unit.primaryClassId;
  const seatsLeft = unit.maxEnroll > 0 ? unit.maxEnroll - unit.enrolled : null;
  const otherSessions = unit.sessions.filter(
    (s) => !(s.day === session.day && s.startMin === session.startMin && s.endMin === session.endMin)
  );

  // The solver treats classes with identical times as one timetable and shows the best of them,
  // so list the others: any of them gives exactly the same timetable.
  const sameTime = useMemo(() => {
    const course = dataset?.courses[unit.courseCode];
    if (!course) return [];
    const sig = (u: ScheduleUnit) =>
      u.sessions
        .map((s) => `${s.day},${s.startMin},${s.endMin},${s.weeksMask}`)
        .sort()
        .join(';');
    const mine = sig(unit);
    const excluded = new Set(excludedClasses);
    return (unit.isLabTrack ? course.labUnits : course.mainUnits).filter(
      (u) => u.unitId !== unit.unitId && !excluded.has(u.primaryClassId) && sig(u) === mine
    );
  }, [dataset, unit, excludedClasses]);

  useEffect(() => {
    ref.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const run = (fn: () => void) => {
    fn();
    onClose();
  };

  return (
    <div
      ref={ref}
      role="dialog"
      aria-label={`Lớp ${unit.primaryClassId} – ${unit.courseName}`}
      tabIndex={-1}
      data-block-popover
      className="absolute z-40 w-[288px] card rounded-2xl shadow-[var(--shadow-pop)] p-4 flex flex-col gap-3 pop-in outline-none"
      style={{ ...style, ['--c' as string]: color }}
    >
      <div className="flex items-start gap-2">
        <div className="flex-1 min-w-0">
          <div className="course-ink text-[13px] font-bold">
            {unit.courseCode}
            {unit.isLabTrack ? ' (TN)' : ''} · Lớp {unit.primaryClassId}
            {unit.linkedClassId ? ` + ${unit.linkedClassId}` : ''}
          </div>
          <div className="font-semibold leading-snug">{unit.courseName}</div>
        </div>
        <button type="button" onClick={onClose} aria-label="Đóng" className="btn btn-ghost btn-icon w-8 h-8 -mr-1 -mt-1">
          <X size={16} />
        </button>
      </div>

      <dl className="m-0 grid grid-cols-[72px_minmax(0,1fr)] gap-x-2 gap-y-1 text-[13px]">
        <dt className="text-[var(--muted-foreground)]">Giờ học</dt>
        <dd className="m-0 tabular-nums">
          {dayLong(session.day)} · {formatMinutes(session.startMin)}–{formatMinutes(session.endMin)} ({session.sessionType})
        </dd>
        <dt className="text-[var(--muted-foreground)]">Phòng</dt>
        <dd className="m-0">{session.room || '—'}</dd>
        {session.weeksLabel && (
          <>
            <dt className="text-[var(--muted-foreground)]">Tuần</dt>
            <dd className="m-0">{session.weeksLabel}</dd>
          </>
        )}
        {seatsLeft !== null && (
          <>
            <dt className="text-[var(--muted-foreground)]">Sĩ số</dt>
            <dd className="m-0 tabular-nums">
              {unit.enrolled}/{unit.maxEnroll} ·{' '}
              {seatsLeft > 0 ? (
                <span className="text-[var(--success)]">còn {seatsLeft} chỗ</span>
              ) : (
                <span className="text-[var(--error)]">đã đầy</span>
              )}
            </dd>
          </>
        )}
        {unit.lecturer && (
          <>
            <dt className="text-[var(--muted-foreground)]">Giảng viên</dt>
            <dd className="m-0">{unit.lecturer}</dd>
          </>
        )}
        <dt className="text-[var(--muted-foreground)]">Hệ · Đợt</dt>
        <dd className="m-0">
          {unit.program || '—'}
          {unit.wave ? ` · ${unit.wave}` : ''}
        </dd>
        {unit.note && (
          <>
            <dt className="text-[var(--muted-foreground)]">Ghi chú</dt>
            <dd className="m-0">{unit.note}</dd>
          </>
        )}
        {otherSessions.length > 0 && (
          <>
            <dt className="text-[var(--muted-foreground)]">Buổi khác</dt>
            <dd className="m-0 tabular-nums">
              {otherSessions.map((s, i) => (
                <div key={i}>
                  {dayLong(s.day)} · {formatMinutes(s.startMin)}–{formatMinutes(s.endMin)} ({s.sessionType})
                </div>
              ))}
            </dd>
          </>
        )}
        {sameTime.length > 0 && (
          <>
            <dt className="text-[var(--muted-foreground)]">Cùng giờ</dt>
            <dd className="m-0">
              còn {sameTime.length} lớp khác:{' '}
              <span className="tabular-nums">
                {sameTime
                  .slice(0, 4)
                  .map((u) => u.primaryClassId)
                  .join(', ')}
                {sameTime.length > 4 ? '…' : ''}
              </span>
            </dd>
          </>
        )}
      </dl>

      <div className="grid grid-cols-2 gap-2">
        <button
          type="button"
          onClick={() => run(() => (isPinned ? unpinClass(pinKey) : pinClass(pinKey, unit.primaryClassId)))}
          className={`btn h-10 px-2 ${isPinned ? 'border border-[var(--primary)] bg-[var(--primary-soft)] text-[var(--primary)]' : 'btn-secondary'}`}
          title={isPinned ? 'Cho phép hệ thống chọn lớp khác cho môn này' : 'Giữ cố định lớp này ở mọi phương án'}
        >
          {isPinned ? <PinOff size={16} /> : <Pin size={16} />}
          {isPinned ? 'Bỏ ghim' : 'Ghim lớp'}
        </button>
        <button type="button" onClick={() => run(() => onChangeClass(unit.courseCode, unit.isLabTrack))} className="btn btn-secondary h-10 px-2">
          <Repeat size={16} />
          Đổi lớp khác
        </button>
      </div>
      <div className="flex flex-col items-start gap-2 text-[13px] border-t border-[var(--border)] pt-3">
        <button
          type="button"
          onClick={() => run(() => excludeClass(unit.primaryClassId))}
          className="flex items-center gap-1.5 text-[var(--muted-foreground)] hover:text-[var(--foreground)] cursor-pointer"
        >
          <EyeOff size={15} />
          Ẩn lớp này
        </button>
        <button
          type="button"
          onClick={() => run(() => onClassFull(unit))}
          className="text-[var(--link)] font-medium hover:underline cursor-pointer"
        >
          Lớp đã đầy / không đăng ký được?
        </button>
      </div>
    </div>
  );
}
