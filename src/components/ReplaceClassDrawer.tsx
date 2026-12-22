import { useMemo, useState } from 'react';
import { AlertTriangle, ArrowRight, Check, ChevronDown } from 'lucide-react';
import { useSchedulerStore } from '../store/useSchedulerStore';
import { findReplacements, type ReplacementOption } from '../core/solver/solverEngine';
import { formatMinutes } from '../core/parser/weekTimeParser';
import { getDatasetSchoolMeta } from '../core/schoolMeta';
import type { ScheduleUnit } from '../core/types';
import { dayLong } from './uiHelpers';

interface ReplaceClassDrawerProps {
  fullUnit: ScheduleUnit;
  /** The classes of the timetable the student was following when the class turned out full. */
  scheduleUnits: ScheduleUnit[];
  baseScore: number;
  baseDays: number;
  onDone: () => void;
}

function classLabel(u: ScheduleUnit) {
  return `${u.primaryClassId}${u.linkedClassId ? ` + ${u.linkedClassId}` : ''}`;
}

function sessionsLabel(u: ScheduleUnit) {
  return u.sessions
    .map((s) => `${dayLong(s.day)} ${formatMinutes(s.startMin)}–${formatMinutes(s.endMin)}`)
    .filter((v, i, arr) => arr.indexOf(v) === i)
    .join(' · ');
}

function seatsChip(u: ScheduleUnit) {
  if (u.maxEnroll <= 0) return null;
  const left = u.maxEnroll - u.enrolled;
  return left > 0 ? (
    <span className="chip chip-success">còn {left} chỗ</span>
  ) : (
    <span className="chip chip-warning">có thể đã đầy</span>
  );
}

export function ReplaceClassDrawer({ fullUnit, scheduleUnits, baseScore, baseDays, onDone }: ReplaceClassDrawerProps) {
  const dataset = useSchedulerStore((s) => s.dataset);
  const constraints = useSchedulerStore((s) => s.constraints);
  const excludedClasses = useSchedulerStore((s) => s.excludedClasses);
  const sortMode = useSchedulerStore((s) => s.sortMode);
  const weights = useSchedulerStore((s) => s.weights);
  const priority = useSchedulerStore((s) => s.priority);
  const replaceClass = useSchedulerStore((s) => s.replaceClass);
  const markClassFull = useSchedulerStore((s) => s.markClassFull);
  const removeCourse = useSchedulerStore((s) => s.removeCourse);

  const others = useMemo(() => scheduleUnits.filter((u) => u.unitId !== fullUnit.unitId), [scheduleUnits, fullUnit]);
  // By default every other class is treated as already registered, so only the full class changes.
  const [keptIds, setKeptIds] = useState<Set<string>>(() => new Set(others.map((u) => u.unitId)));
  const [showBlocked, setShowBlocked] = useState(false);

  const keptUnits = others.filter((u) => keptIds.has(u.unitId));
  const complete = keptUnits.length === others.length;
  const courseInfo = dataset?.courses[fullUnit.courseCode];

  const options = useMemo<ReplacementOption[]>(() => {
    if (!courseInfo) return [];
    return findReplacements({
      courseInfo,
      isLab: fullUnit.isLabTrack,
      fullUnit,
      keptUnits,
      complete,
      excludedClasses,
      constraints,
      sortMode,
      weights,
      priority,
      schoolMeta: getDatasetSchoolMeta(dataset),
    });
    // keptUnits is derived from keptIds
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [courseInfo, fullUnit, keptIds, complete, excludedClasses, constraints, sortMode, weights, priority, dataset]);

  const fitting = options.filter((o) => o.fits);
  const sameTime = fitting.filter((o) => o.sameTime);
  const otherTime = fitting.filter((o) => !o.sameTime);
  const blocked = options.filter((o) => !o.fits);

  const choose = (o: ReplacementOption) => {
    replaceClass(fullUnit, o.unit, keptUnits);
    onDone();
  };

  const toggleKept = (id: string) =>
    setKeptIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const card = (o: ReplacementOption) => {
    const delta = o.schedule ? o.schedule.score - baseScore : null;
    const dayDelta = o.schedule ? o.schedule.metrics.days - baseDays : 0;
    return (
      <li key={o.unit.unitId} className="rounded-xl border border-[var(--border)] p-3 flex flex-col gap-2">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <div className="font-semibold tabular-nums">Lớp {classLabel(o.unit)}</div>
            <div className="text-[13px] text-[var(--muted-foreground)]">{sessionsLabel(o.unit)}</div>
          </div>
          {seatsChip(o.unit)}
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-[13px]">
            {o.sameTime ? (
              <span className="text-[var(--success)] font-medium">Cùng giờ – các lớp khác không đổi</span>
            ) : delta !== null ? (
              <>
                Điểm {baseScore} → <b>{o.schedule!.score}</b>
                {dayDelta !== 0 && (
                  <span className="text-[var(--muted-foreground)]">
                    {' '}
                    · {dayDelta > 0 ? `thêm ${dayDelta}` : `bớt ${-dayDelta}`} ngày học
                  </span>
                )}
              </>
            ) : (
              <span className="text-[var(--muted-foreground)]">Các môn bỏ tích sẽ được xếp lại</span>
            )}
          </span>
          <button type="button" onClick={() => choose(o)} className="btn btn-primary h-9">
            Chọn lớp này
          </button>
        </div>
      </li>
    );
  };

  return (
    <div className="flex flex-col gap-5">
      <div className="rounded-xl bg-[var(--warning-soft)] p-3.5 text-[13px] leading-relaxed">
        Lớp <b className="tabular-nums">{classLabel(fullUnit)}</b> ({fullUnit.courseCode} · {sessionsLabel(fullUnit)}) không đăng ký
        được. Chọn một lớp thay thế bên dưới; các lớp bạn đã đăng ký được giữ nguyên.
      </div>

      {others.length > 0 && (
        <section className="flex flex-col gap-2">
          <h3 className="m-0 text-sm font-semibold">1. Lớp bạn đã đăng ký được</h3>
          <p className="m-0 text-xs text-[var(--muted-foreground)]">
            Bỏ tích môn nào bạn chưa đăng ký, để hệ thống được đổi lớp của môn đó nếu cần.
          </p>
          <ul className="list-none m-0 p-0 flex flex-col gap-1">
            {others.map((u) => (
              <li key={u.unitId}>
                <label className="flex items-center gap-2.5 py-1.5 cursor-pointer text-[13px]">
                  <input
                    type="checkbox"
                    checked={keptIds.has(u.unitId)}
                    onChange={() => toggleKept(u.unitId)}
                    className="w-4 h-4 accent-[var(--primary)]"
                  />
                  <span className="font-semibold">{u.courseCode}</span>
                  <span className="text-[var(--muted-foreground)] truncate">
                    Lớp {classLabel(u)} · {u.courseName}
                  </span>
                </label>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="flex flex-col gap-3">
        <h3 className="m-0 text-sm font-semibold">
          {others.length > 0 ? '2. ' : ''}Chọn lớp {fullUnit.courseCode} thay thế
          <span className="font-normal text-[var(--muted-foreground)]"> · {fitting.length} lớp phù hợp</span>
        </h3>

        {fitting.length === 0 && (
          <div className="rounded-xl border border-[var(--error)]/40 bg-[var(--error-soft)] p-3.5 flex flex-col gap-2.5 text-[13px]">
            <div className="flex gap-2 font-semibold">
              <AlertTriangle size={16} className="text-[var(--error)] shrink-0 mt-0.5" />
              Không có lớp {fullUnit.courseCode} nào hợp với các lớp bạn đang giữ.
            </div>
            <p className="m-0">
              {blocked.some((b) => b.conflictsWith.length > 0)
                ? 'Thử bỏ tích những môn bạn chưa đăng ký ở bước 1 (xem lý do từng lớp bên dưới).'
                : 'Các lớp còn lại đều không hợp mong muốn của bạn hoặc đã bị ẩn.'}
            </p>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => {
                  removeCourse(fullUnit.courseCode);
                  onDone();
                }}
                className="btn btn-secondary h-9"
              >
                Bỏ môn {fullUnit.courseCode} kỳ này
              </button>
            </div>
          </div>
        )}

        {sameTime.length > 0 && (
          <div className="flex flex-col gap-2">
            <div className="text-xs font-semibold text-[var(--muted-foreground)] uppercase tracking-wide">Cùng giờ</div>
            <ul className="list-none m-0 p-0 flex flex-col gap-2">{sameTime.map(card)}</ul>
          </div>
        )}
        {otherTime.length > 0 && (
          <div className="flex flex-col gap-2">
            <div className="text-xs font-semibold text-[var(--muted-foreground)] uppercase tracking-wide">
              Giờ khác{complete ? ' · xếp theo điểm' : ''}
            </div>
            <ul className="list-none m-0 p-0 flex flex-col gap-2">{otherTime.slice(0, 30).map(card)}</ul>
            {otherTime.length > 30 && (
              <p className="m-0 text-xs text-[var(--muted-foreground)]">Đang hiện 30 lớp tốt nhất.</p>
            )}
          </div>
        )}

        {blocked.length > 0 && (
          <div>
            <button
              type="button"
              onClick={() => setShowBlocked((v) => !v)}
              aria-expanded={showBlocked}
              className="flex items-center gap-1 text-[13px] text-[var(--muted-foreground)] hover:text-[var(--foreground)] cursor-pointer"
            >
              <ChevronDown size={15} className={`transition ${showBlocked ? 'rotate-180' : ''}`} />
              {blocked.length} lớp không dùng được và lý do
            </button>
            {showBlocked && (
              <ul className="list-none m-0 mt-2 p-0 flex flex-col gap-1.5 text-[13px]">
                {blocked.slice(0, 60).map((o) => (
                  <li key={o.unit.unitId} className="flex flex-col">
                    <span className="tabular-nums">
                      Lớp {classLabel(o.unit)} <span className="text-[var(--muted-foreground)]">· {sessionsLabel(o.unit)}</span>
                    </span>
                    <span className="text-xs text-[var(--error)]">{o.reason}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </section>

      <div className="border-t border-[var(--border)] pt-4 flex flex-col gap-1.5 text-[13px]">
        <span className="text-[var(--muted-foreground)]">Chưa đăng ký lớp nào?</span>
        <button
          type="button"
          onClick={() => {
            markClassFull(fullUnit.primaryClassId, fullUnit.courseCode);
            onDone();
          }}
          className="self-start flex items-center gap-1 text-[var(--link)] font-medium hover:underline cursor-pointer"
        >
          Xếp lại toàn bộ lịch không có lớp này
          <ArrowRight size={14} />
        </button>
      </div>

      <p className="m-0 flex gap-1.5 text-xs text-[var(--muted-foreground)]">
        <Check size={14} className="shrink-0 mt-px" />
        Sau khi chọn, các lớp được giữ sẽ được ghim lại, lớp đầy bị ẩn, và lịch cập nhật ngay. Có thể bấm Hoàn tác.
      </p>
    </div>
  );
}
