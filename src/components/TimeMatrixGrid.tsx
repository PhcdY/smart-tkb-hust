import { useEffect, useRef, useState } from 'react';
import { Heart, TriangleAlert, X } from 'lucide-react';
import { useSchedulerStore } from '../store/useSchedulerStore';
import type { MatrixCell, TimeMatrix } from '../core/types';
import { WEEK_DAYS } from './uiHelpers';

type Brush = MatrixCell | 0;

interface SlotDef {
  id: number;
  shortLabel: string;
  timeLabel: string;
  group: 'am' | 'pm' | 'ev';
}

const HUST_SLOTS: SlotDef[] = [
  { id: 1, shortLabel: 'K1', timeLabel: '06:45', group: 'am' },
  { id: 2, shortLabel: 'K2', timeLabel: '09:20', group: 'am' },
  { id: 3, shortLabel: 'K3', timeLabel: '12:30', group: 'pm' },
  { id: 4, shortLabel: 'K4', timeLabel: '15:05', group: 'pm' },
  { id: 5, shortLabel: 'Tối', timeLabel: '17:45', group: 'ev' },
];

const GENERIC_SLOTS: SlotDef[] = [
  { id: 1, shortLabel: 'Sáng 1', timeLabel: '07:00', group: 'am' },
  { id: 2, shortLabel: 'Sáng 2', timeLabel: '09:30', group: 'am' },
  { id: 3, shortLabel: 'Chiều 1', timeLabel: '13:00', group: 'pm' },
  { id: 4, shortLabel: 'Chiều 2', timeLabel: '15:30', group: 'pm' },
  { id: 5, shortLabel: 'Tối', timeLabel: '18:00', group: 'ev' },
];

const BRUSHES: Array<{ value: Brush; label: string; shortLabel: string }> = [
  { value: 'block', label: 'Bận', shortLabel: 'Bận' },
  { value: -1, label: 'Né nếu được', shortLabel: 'Né' },
  { value: 1, label: 'Thích học', shortLabel: 'Thích' },
  { value: 0, label: 'Xóa', shortLabel: 'Xóa' },
];

const GROUP_SLOTS: Record<'am' | 'pm' | 'ev', number[]> = {
  am: [1, 2],
  pm: [3, 4],
  ev: [5],
};

const GROUP_LABELS: Record<'am' | 'pm' | 'ev', string> = {
  am: 'Sáng',
  pm: 'Chiều',
  ev: 'Tối',
};

function cellValueText(v: MatrixCell | undefined): string {
  if (v === 'block') return 'bận';
  if (v === -1) return 'né nếu được';
  if (v === 1) return 'thích học';
  return 'bình thường';
}

function applyKeys(base: TimeMatrix, keys: string[], value: Brush): TimeMatrix {
  const next: TimeMatrix = { ...base };
  for (const k of keys) {
    if (value === 0) delete next[k];
    else next[k] = value;
  }
  return next;
}

export function TimeMatrixGrid() {
  const dataset = useSchedulerStore((s) => s.dataset);
  const timeMatrix = useSchedulerStore((s) => s.constraints.timeMatrix);
  const updateTimeMatrix = useSchedulerStore((s) => s.updateTimeMatrix);
  const clearTimeMatrix = useSchedulerStore((s) => s.clearTimeMatrix);

  const SLOTS: SlotDef[] =
    dataset?.slotLabels && dataset.slotLabels.length === 5
      ? dataset.slotLabels
      : !dataset || dataset.schoolId === 'hust'
        ? HUST_SLOTS
        : GENERIC_SLOTS;

  const [brush, setBrush] = useState<Brush>('block');
  const dragRef = useRef<{ active: boolean; targetValue: Brush; matrix: TimeMatrix; pushedUndo: boolean }>({
    active: false,
    targetValue: 'block',
    matrix: {},
    pushedUndo: false,
  });

  useEffect(() => {
    const onUp = () => {
      dragRef.current.active = false;
    };
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
    return () => {
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
    };
  }, []);

  let blockCount = 0;
  let avoidCount = 0;
  let preferCount = 0;
  for (const v of Object.values(timeMatrix || {})) {
    if (v === 'block') blockCount++;
    else if (v === -1) avoidCount++;
    else if (v === 1) preferCount++;
  }
  const totalCount = blockCount + avoidCount + preferCount;

  const summaryParts: string[] = [];
  if (blockCount > 0) summaryParts.push(`${blockCount} bận`);
  if (avoidCount > 0) summaryParts.push(`${avoidCount} né`);
  if (preferCount > 0) summaryParts.push(`${preferCount} thích`);

  const toggleGroup = (keys: string[]) => {
    if (keys.length === 0) return;
    const allMatch =
      brush === 0
        ? keys.every((k) => !timeMatrix[k])
        : keys.every((k) => timeMatrix[k] === brush);
    const value: Brush = allMatch && brush !== 0 ? 0 : brush;
    updateTimeMatrix(applyKeys(timeMatrix, keys, value), true);
  };

  const paintCell = (key: string, value: Brush) => {
    const current = dragRef.current.matrix[key] ?? 0;
    if (current === value) return;
    const next = applyKeys(dragRef.current.matrix, [key], value);
    dragRef.current.matrix = next;
    const saveUndo = !dragRef.current.pushedUndo;
    dragRef.current.pushedUndo = true;
    updateTimeMatrix(next, saveUndo);
  };

  return (
    <div>
      <div className="flex flex-wrap items-baseline justify-between gap-2 mb-2.5">
        <span className="text-sm font-semibold">Lịch rảnh của bạn</span>
        {totalCount > 0 ? (
          <div className="flex items-center gap-2 text-[13px] tabular-nums">
            <span className="text-[var(--muted-foreground)]">{summaryParts.join(' · ')}</span>
            <button
              type="button"
              onClick={clearTimeMatrix}
              className="text-[var(--link)] hover:underline cursor-pointer font-medium"
            >
              Xóa hết
            </button>
          </div>
        ) : (
          <span className="text-[13px] text-[var(--muted-foreground)]">Chưa chọn</span>
        )}
      </div>

      {/* Brush selector */}
      <div role="group" aria-label="Chọn bút tô lịch rảnh" className="segmented mb-3">
        {BRUSHES.map((b) => {
          const active = brush === b.value;
          return (
            <button
              key={String(b.value)}
              type="button"
              aria-pressed={active}
              onClick={() => setBrush(b.value)}
              className="flex items-center justify-center gap-1 text-[13px] px-1.5"
            >
              {b.value === 'block' && <X size={13} strokeWidth={2.5} aria-hidden="true" />}
              {b.value === -1 && <TriangleAlert size={13} strokeWidth={2.2} className={active ? 'text-[var(--warning)]' : ''} aria-hidden="true" />}
              {b.value === 1 && <Heart size={13} strokeWidth={2.2} className={active ? 'text-[var(--success)]' : ''} aria-hidden="true" />}
              <span className="hidden sm:inline">{b.label}</span>
              <span className="sm:hidden">{b.shortLabel}</span>
            </button>
          );
        })}
      </div>

      {/* Matrix grid: group | slot | T2..T7 */}
      <div className="grid grid-cols-[44px_34px_repeat(6,minmax(0,1fr))] sm:grid-cols-[48px_72px_repeat(6,minmax(0,1fr))] gap-1 items-center">
        <span />
        <span />
        {WEEK_DAYS.map((d) => (
          <button
            key={d}
            type="button"
            title={`Tô hoặc bỏ cả Thứ ${d}`}
            aria-label={`Tô cả Thứ ${d}`}
            onClick={() => toggleGroup(SLOTS.map((s) => `${d}-${s.id}`))}
            className="h-7 rounded-md text-xs font-semibold text-[var(--muted-foreground)] hover:bg-[var(--secondary)] hover:text-[var(--foreground)] cursor-pointer transition"
          >
            T{d}
          </button>
        ))}

        {SLOTS.map((slot, idx) => {
          const isGroupStart = idx === 0 || SLOTS[idx - 1].group !== slot.group;
          const groupSpan = GROUP_SLOTS[slot.group].length;
          return (
            <div key={slot.id} className="contents">
              {isGroupStart && (
                <button
                  type="button"
                  title={`Tô hoặc bỏ buổi ${GROUP_LABELS[slot.group]} cả tuần`}
                  aria-label={`Tô buổi ${GROUP_LABELS[slot.group]} cả tuần`}
                  onClick={() =>
                    toggleGroup(
                      WEEK_DAYS.flatMap((d) => GROUP_SLOTS[slot.group].map((sid) => `${d}-${sid}`))
                    )
                  }
                  style={{ gridRow: `span ${groupSpan} / span ${groupSpan}` }}
                  className="self-stretch rounded-md text-[12px] font-medium text-[var(--muted-foreground)] hover:bg-[var(--secondary)] hover:text-[var(--foreground)] cursor-pointer transition flex items-center justify-center px-0.5"
                >
                  {GROUP_LABELS[slot.group]}
                </button>
              )}

              <button
                type="button"
                title={`Tô hoặc bỏ ${slot.shortLabel} cả tuần`}
                aria-label={`Tô ${slot.shortLabel} cả tuần`}
                onClick={() => toggleGroup(WEEK_DAYS.map((d) => `${d}-${slot.id}`))}
                className="h-10 rounded-md text-left px-1 text-xs text-[var(--muted-foreground)] hover:bg-[var(--secondary)] hover:text-[var(--foreground)] cursor-pointer transition flex items-center gap-1 whitespace-nowrap"
              >
                <span className="font-medium text-[var(--foreground)]">{slot.shortLabel}</span>
                <span className="hidden sm:inline tabular-nums">{slot.timeLabel}</span>
              </button>

              {WEEK_DAYS.map((day) => {
                const key = `${day}-${slot.id}`;
                const val = timeMatrix?.[key];
                const label = `${slot.shortLabel} (${slot.timeLabel}) Thứ ${day}: ${cellValueText(val)}`;
                const isActive = Boolean(val);
                let cellClass =
                  'border border-[var(--border-strong)] bg-[var(--background)] text-[var(--muted-foreground)] hover:border-[var(--primary)]';
                if (val === 'block') {
                  cellClass = 'off-cell border border-dashed border-[var(--muted-foreground)] text-[var(--foreground)]';
                } else if (val === -1) {
                  cellClass = 'bg-[var(--warning-soft)] border border-[var(--warning)]/40 text-[var(--warning)]';
                } else if (val === 1) {
                  cellClass = 'bg-[var(--success-soft)] border border-[var(--success)]/40 text-[var(--success)]';
                }

                return (
                  <button
                    key={key}
                    type="button"
                    aria-pressed={isActive}
                    aria-label={label}
                    title={label}
                    onPointerDown={(e) => {
                      e.preventDefault();
                      const current = timeMatrix?.[key] ?? 0;
                      const targetValue: Brush = brush === 0 ? 0 : current === brush ? 0 : brush;
                      dragRef.current = {
                        active: true,
                        targetValue,
                        matrix: timeMatrix || {},
                        pushedUndo: false,
                      };
                      paintCell(key, targetValue);
                    }}
                    onPointerEnter={() => {
                      if (dragRef.current.active) paintCell(key, dragRef.current.targetValue);
                    }}
                    onClick={(e) => {
                      // Keyboard activation (Enter / Space) produces detail === 0
                      if (e.detail === 0) {
                        const current = timeMatrix?.[key] ?? 0;
                        const targetValue: Brush = brush === 0 ? 0 : current === brush ? 0 : brush;
                        updateTimeMatrix(applyKeys(timeMatrix || {}, [key], targetValue), true);
                      }
                    }}
                    className={`busy-cell h-10 rounded-lg cursor-pointer transition flex items-center justify-center ${cellClass}`}
                  >
                    {val === 'block' && <X size={15} strokeWidth={2.5} aria-hidden="true" />}
                    {val === -1 && <TriangleAlert size={15} strokeWidth={2.2} aria-hidden="true" />}
                    {val === 1 && <Heart size={15} strokeWidth={2.2} aria-hidden="true" />}
                  </button>
                );
              })}
            </div>
          );
        })}
      </div>

      <div className="mt-2.5 space-y-0.5 text-xs text-[var(--muted-foreground)] leading-relaxed">
        <p className="m-0 flex items-center gap-1.5">
          <X size={12} strokeWidth={2.5} className="text-[var(--foreground)] shrink-0" aria-hidden="true" />
          <span><b className="text-[var(--foreground)]">Bận</b>: không bao giờ xếp lớp vào ô này.</span>
        </p>
        <p className="m-0 flex items-center gap-1.5">
          <TriangleAlert size={12} strokeWidth={2.2} className="text-[var(--warning)] shrink-0" aria-hidden="true" />
          <Heart size={12} strokeWidth={2.2} className="text-[var(--success)] shrink-0" aria-hidden="true" />
          <span><b className="text-[var(--foreground)]">Né / Thích</b>: chỉ ảnh hưởng thứ hạng. Bấm tiêu đề cột hoặc hàng để tô cả loạt.</span>
        </p>
      </div>
    </div>
  );
}
