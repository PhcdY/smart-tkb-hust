import { useMemo } from 'react';
import { Clock, EyeOff, Pin, RotateCcw, ShieldCheck, X } from 'lucide-react';
import { useSchedulerStore } from '../store/useSchedulerStore';
import { formatMinutes } from '../core/parser/weekTimeParser';

/**
 * Always-visible list of the manual changes that shape the schedule (pinned classes, hidden or full
 * classes), each with its own undo, plus a reset for all of them.
 */
export function AdjustmentsBar() {
  const dataset = useSchedulerStore((s) => s.dataset);
  const selectedCourses = useSchedulerStore((s) => s.selectedCourses);
  const pinnedClasses = useSchedulerStore((s) => s.pinnedClasses);
  const excludedClasses = useSchedulerStore((s) => s.excludedClasses);
  const exceptClassIds = useSchedulerStore((s) => s.constraints.exceptClassIds);
  const blockedTimeRanges = useSchedulerStore((s) => s.constraints.blockedTimeRanges);
  const unpinClass = useSchedulerStore((s) => s.unpinClass);
  const restoreClass = useSchedulerStore((s) => s.restoreClass);
  const removeExceptClassId = useSchedulerStore((s) => s.removeExceptClassId);
  const removeBlockedTimeRange = useSchedulerStore((s) => s.removeBlockedTimeRange);
  const resetAdjustments = useSchedulerStore((s) => s.resetAdjustments);

  // Class id -> course code, for the hidden classes (they are stored as bare ids).
  const courseOfClass = useMemo(() => {
    const map = new Map<string, string>();
    if (!dataset) return map;
    const wanted = new Set(excludedClasses);
    if (wanted.size === 0) return map;
    for (const code of selectedCourses) {
      const c = dataset.courses[code];
      if (!c) continue;
      for (const u of [...c.mainUnits, ...c.labUnits]) {
        for (const id of u.classIds) if (wanted.has(id)) map.set(id, code);
      }
    }
    return map;
  }, [dataset, selectedCourses, excludedClasses]);

  const pins = Object.entries(pinnedClasses).filter(([key]) => selectedCourses.includes(key.split(':')[0]));
  const hidden = excludedClasses;
  if (pins.length === 0 && hidden.length === 0 && exceptClassIds.length === 0 && blockedTimeRanges.length === 0) return null;

  return (
    <section aria-label="Điều chỉnh đang áp dụng" className="card px-4 py-3 flex flex-wrap items-center gap-2">
      <span className="text-[13px] font-semibold mr-1">Đang áp dụng:</span>
      {pins.map(([key, classId]) => {
        const [code, lab] = key.split(':');
        return (
          <span key={`pin-${key}`} className="chip chip-primary h-8 pl-2.5 pr-1 gap-1.5">
            <Pin size={13} />
            <span>
              {code}
              {lab ? ' (TN)' : ''} · ghim lớp <b className="tabular-nums">{classId}</b>
            </span>
            <button
              type="button"
              onClick={() => unpinClass(key)}
              aria-label={`Bỏ ghim lớp ${classId} của ${code}`}
              title="Bỏ ghim"
              className="w-6 h-6 rounded-full grid place-items-center hover:bg-black/10 cursor-pointer"
            >
              <X size={13} />
            </button>
          </span>
        );
      })}
      {hidden.map((classId) => {
        const code = courseOfClass.get(classId);
        return (
          <span key={`ex-${classId}`} className="chip chip-neutral h-8 pl-2.5 pr-1 gap-1.5">
            <EyeOff size={13} />
            <span>
              {code ? `${code} · ` : ''}đã ẩn lớp <b className="tabular-nums">{classId}</b>
            </span>
            <button
              type="button"
              onClick={() => restoreClass(classId)}
              aria-label={`Hiện lại lớp ${classId}`}
              title="Hiện lại"
              className="w-6 h-6 rounded-full grid place-items-center hover:bg-black/10 cursor-pointer"
            >
              <X size={13} />
            </button>
          </span>
        );
      })}
      {exceptClassIds.map((classId) => (
        <span key={`exc-${classId}`} className="chip chip-success h-8 pl-2.5 pr-1 gap-1.5">
          <ShieldCheck size={13} />
          <span>
            Lớp <b className="tabular-nums">{classId}</b> được miễn luật giờ
          </span>
          <button
            type="button"
            onClick={() => removeExceptClassId(classId)}
            aria-label={`Bỏ miễn luật giờ cho lớp ${classId}`}
            title="Bỏ miễn luật giờ"
            className="w-6 h-6 rounded-full grid place-items-center hover:bg-black/10 cursor-pointer"
          >
            <X size={13} />
          </button>
        </span>
      ))}
      {blockedTimeRanges.map((r, idx) => (
        <span key={`br-${r.day}-${r.startMin}-${r.endMin}-${idx}`} className="chip chip-warning h-8 pl-2.5 pr-1 gap-1.5">
          <Clock size={13} />
          <span className="tabular-nums">
            T{r.day} bận {formatMinutes(r.startMin)}–{formatMinutes(r.endMin)}
          </span>
          <button
            type="button"
            onClick={() => removeBlockedTimeRange(idx)}
            aria-label={`Xóa khung giờ bận T${r.day} ${formatMinutes(r.startMin)} đến ${formatMinutes(r.endMin)}`}
            title="Xóa khung giờ bận"
            className="w-6 h-6 rounded-full grid place-items-center hover:bg-black/10 cursor-pointer"
          >
            <X size={13} />
          </button>
        </span>
      ))}
      {(pins.length > 0 || hidden.length > 0) && (
        <button
          type="button"
          onClick={resetAdjustments}
          className="ml-auto flex items-center gap-1.5 text-[13px] font-medium text-[var(--link)] hover:underline cursor-pointer"
        >
          <RotateCcw size={14} />
          Đặt lại tất cả
        </button>
      )}
    </section>
  );
}
