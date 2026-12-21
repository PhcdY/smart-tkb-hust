import { useEffect, useState } from 'react';
import { Eye, EyeOff, Pin, PinOff } from 'lucide-react';
import { useSchedulerStore } from '../store/useSchedulerStore';
import { formatMinutes } from '../core/parser/weekTimeParser';
import { dayLong } from './uiHelpers';

interface CourseDetailDrawerProps {
  courseCode: string;
  initialTrack?: 'main' | 'lab';
}

export function CourseDetailDrawer({ courseCode, initialTrack }: CourseDetailDrawerProps) {
  const dataset = useSchedulerStore((s) => s.dataset);
  const pinnedClasses = useSchedulerStore((s) => s.pinnedClasses);
  const excludedClasses = useSchedulerStore((s) => s.excludedClasses);
  const includeLabCourses = useSchedulerStore((s) => s.includeLabCourses);
  const results = useSchedulerStore((s) => s.results);
  const currentIdx = useSchedulerStore((s) => s.currentIdx);
  const pinClass = useSchedulerStore((s) => s.pinClass);
  const unpinClass = useSchedulerStore((s) => s.unpinClass);
  const excludeClass = useSchedulerStore((s) => s.excludeClass);
  const restoreClass = useSchedulerStore((s) => s.restoreClass);
  const toggleIncludeLab = useSchedulerStore((s) => s.toggleIncludeLab);

  const [shiftFilter, setShiftFilter] = useState<'all' | 'morning' | 'afternoon'>('all');
  const [track, setTrack] = useState<'main' | 'lab'>(initialTrack || 'main');
  const [hideHidden, setHideHidden] = useState(false);

  useEffect(() => {
    setTrack(initialTrack || 'main');
  }, [courseCode, initialTrack]);

  const info = dataset?.courses[courseCode];
  if (!info) return null;

  const units = track === 'lab' ? info.labUnits : info.mainUnits;
  const filtered = units.filter((u) => {
    if (hideHidden && excludedClasses.includes(u.primaryClassId)) return false;
    if (shiftFilter === 'all') return true;
    return u.sessions.some((s) => s.shift === shiftFilter);
  });

  const pinKey = track === 'lab' ? `${courseCode}:TN` : courseCode;
  const pinnedId = pinnedClasses[pinKey];
  const inCurrent = new Set(results[currentIdx]?.units.map((u) => u.primaryClassId) ?? []);
  const hiddenCount = units.filter((u) => excludedClasses.includes(u.primaryClassId)).length;

  return (
    <div className="flex flex-col gap-4">
      <p className="m-0 text-[var(--muted-foreground)]">
        {pinnedId ? (
          <>
            Đang ghim lớp <b className="text-[var(--foreground)]">{pinnedId}</b>. Mọi phương án sẽ dùng lớp này.
          </>
        ) : (
          'Hệ thống đang tự chọn lớp tốt nhất. Ghim một lớp nếu bạn đã chắc chắn, hoặc ẩn lớp bạn không muốn học.'
        )}
      </p>

      {info.hasLabTrack && (
        <label className="p-3.5 rounded-xl border border-[var(--border)] bg-[var(--background)] flex items-center justify-between gap-3 cursor-pointer">
          <span>
            <span className="block font-medium">Xếp kèm lớp thí nghiệm</span>
            <span className="block text-xs text-[var(--muted-foreground)]">
              Tự động bật cho môn có lớp TN. Bỏ chọn nếu đã học hoặc miễn TN.
            </span>
          </span>
          <input
            type="checkbox"
            checked={includeLabCourses.includes(courseCode)}
            onChange={() => toggleIncludeLab(courseCode)}
            className="w-[18px] h-[18px] accent-[var(--primary)]"
          />
        </label>
      )}

      {info.hasLabTrack && (
        <div className="segmented">
          <button type="button" aria-pressed={track === 'main'} onClick={() => setTrack('main')}>
            Lớp chính ({info.mainUnits.length})
          </button>
          <button type="button" aria-pressed={track === 'lab'} onClick={() => setTrack('lab')}>
            Thí nghiệm ({info.labUnits.length})
          </button>
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="segmented w-fit">
          {([
            ['all', 'Tất cả'],
            ['morning', 'Sáng'],
            ['afternoon', 'Chiều'],
          ] as const).map(([key, label]) => (
            <button key={key} type="button" aria-pressed={shiftFilter === key} onClick={() => setShiftFilter(key)}>
              {label}
            </button>
          ))}
        </div>
        {hiddenCount > 0 && (
          <label className="flex items-center gap-2 text-[13px] text-[var(--muted-foreground)] cursor-pointer">
            <input type="checkbox" checked={hideHidden} onChange={(e) => setHideHidden(e.target.checked)} className="accent-[var(--primary)]" />
            Không hiện {hiddenCount} lớp đã ẩn
          </label>
        )}
      </div>

      <ul className="list-none m-0 p-0 flex flex-col gap-2.5">
        {filtered.length === 0 ? (
          <li className="text-[var(--muted-foreground)] py-6 text-center">Không có lớp phù hợp</li>
        ) : (
          filtered.slice(0, 80).map((u) => {
            const isPinned = pinnedId === u.primaryClassId;
            const isExcluded = excludedClasses.includes(u.primaryClassId);
            const isCurrent = inCurrent.has(u.primaryClassId);
            const seatsLeft = u.maxEnroll > 0 ? u.maxEnroll - u.enrolled : null;
            return (
              <li
                key={u.unitId}
                className={`p-3.5 rounded-xl border flex flex-col gap-2 ${
                  isPinned
                    ? 'border-[var(--primary)] bg-[var(--primary-soft)]/50'
                    : 'border-[var(--border)] bg-[var(--card)]'
                } ${isExcluded ? 'opacity-55' : ''}`}
              >
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <span className="font-bold tabular-nums">
                    Lớp {u.primaryClassId}
                    {u.linkedClassId ? <span className="font-normal text-[var(--muted-foreground)]"> + {u.linkedClassId}</span> : ''}
                  </span>
                  <span className="flex items-center gap-1.5">
                    {isCurrent && !isExcluded && <span className="chip chip-success">Đang dùng trong lịch</span>}
                    {isExcluded && <span className="chip chip-neutral">Đã ẩn</span>}
                    <span className="chip chip-neutral">{u.primaryType}</span>
                  </span>
                </div>

                <div className="flex flex-col gap-0.5 text-[13px] tabular-nums">
                  {u.sessions.map((s, idx) => (
                    <div key={idx}>
                      <b className="font-medium">{dayLong(s.day)}</b> · {formatMinutes(s.startMin)}–{formatMinutes(s.endMin)}
                      {s.room ? <span className="text-[var(--muted-foreground)]"> · {s.room}</span> : ''}
                    </div>
                  ))}
                  <div className="text-xs text-[var(--muted-foreground)] flex flex-wrap gap-x-1.5">
                    <span>{u.program}</span>
                    {u.wave && u.wave !== 'AB' && <span>· Đợt {u.wave}</span>}
                    {u.isFreshman && <span>· Năm nhất</span>}
                    {seatsLeft !== null && (
                      <span className={seatsLeft > 0 ? '' : 'text-[var(--error)]'}>
                        · {seatsLeft > 0 ? `còn ${seatsLeft}/${u.maxEnroll} chỗ` : 'đã đầy'}
                      </span>
                    )}
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => (isPinned ? unpinClass(pinKey) : pinClass(pinKey, u.primaryClassId))}
                    className={`btn h-9 px-3 ${isPinned ? 'btn-primary' : 'btn-secondary'}`}
                  >
                    {isPinned ? <PinOff size={15} /> : <Pin size={15} />}
                    {isPinned ? 'Bỏ ghim' : 'Ghim lớp này'}
                  </button>
                  <button
                    type="button"
                    onClick={() => (isExcluded ? restoreClass(u.primaryClassId) : excludeClass(u.primaryClassId))}
                    className="btn btn-ghost h-9 px-3"
                  >
                    {isExcluded ? <Eye size={15} /> : <EyeOff size={15} />}
                    {isExcluded ? 'Hiện lại' : 'Ẩn'}
                  </button>
                </div>
              </li>
            );
          })
        )}
      </ul>
      {filtered.length > 80 && (
        <p className="m-0 text-center text-xs text-[var(--muted-foreground)]">
          Đang hiện 80/{filtered.length} lớp. Lọc theo Sáng/Chiều để xem bớt.
        </p>
      )}
    </div>
  );
}
