import { useEffect } from 'react';
import { ChevronLeft, ChevronRight, Pause, Play } from 'lucide-react';

interface WeekBarProps {
  termWeeks: number[];
  week: number | null;
  onWeek: (week: number | null) => void;
  playing: boolean;
  onPlaying: (playing: boolean) => void;
  /** How many blocks of the timetable do not run every week. */
  partialCount: number;
}

const PLAY_STEP_MS = 1100;

/** "Cả kỳ / Tuần N" switcher with a play button that walks through the term week by week. */
export function WeekBar({ termWeeks, week, onWeek, playing, onPlaying, partialCount }: WeekBarProps) {
  const idx = week === null ? -1 : termWeeks.indexOf(week);

  useEffect(() => {
    if (!playing) return;
    const timer = setTimeout(() => {
      if (idx >= termWeeks.length - 1) {
        onPlaying(false);
        onWeek(null);
      } else {
        onWeek(termWeeks[idx + 1]);
      }
    }, week === null ? 200 : PLAY_STEP_MS);
    return () => clearTimeout(timer);
  }, [playing, idx, week, termWeeks, onWeek, onPlaying]);

  if (termWeeks.length < 2) return null;

  const step = (d: number) => {
    onPlaying(false);
    const next = idx === -1 ? (d > 0 ? 0 : termWeeks.length - 1) : idx + d;
    if (next < 0 || next >= termWeeks.length) onWeek(null);
    else onWeek(termWeeks[next]);
  };

  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-2.5 border-b border-[var(--border)]">
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="text-[13px] font-semibold mr-1">Xem theo tuần</span>
        <div className="segmented">
          <button type="button" aria-pressed={week === null} onClick={() => { onPlaying(false); onWeek(null); }}>
            Cả kỳ
          </button>
        </div>
        <button type="button" onClick={() => step(-1)} aria-label="Tuần trước" className="btn btn-ghost btn-icon w-8 h-8">
          <ChevronLeft size={16} />
        </button>
        <select
          value={week ?? ''}
          onChange={(e) => {
            onPlaying(false);
            onWeek(e.target.value === '' ? null : Number(e.target.value));
          }}
          aria-label="Chọn tuần"
          className="field h-8 py-0 w-[132px] shrink-0 cursor-pointer tabular-nums"
        >
          <option value="">Chọn tuần…</option>
          {termWeeks.map((w) => (
            <option key={w} value={w}>
              Tuần {w}
            </option>
          ))}
        </select>
        <button type="button" onClick={() => step(1)} aria-label="Tuần sau" className="btn btn-ghost btn-icon w-8 h-8">
          <ChevronRight size={16} />
        </button>
        <button
          type="button"
          onClick={() => onPlaying(!playing)}
          aria-pressed={playing}
          className="btn btn-secondary h-8 px-3 text-[13px]"
          title="Tự chuyển qua từng tuần để thấy lớp nào học tuần nào"
        >
          {playing ? <Pause size={14} /> : <Play size={14} />}
          {playing ? 'Dừng' : 'Chạy qua các tuần'}
        </button>
      </div>
      <span className="flex items-center gap-2 text-xs text-[var(--muted-foreground)]">
        {week === null ? (
          partialCount > 0 ? (
            <>
              <span aria-hidden="true" className="legend-partial w-5 h-3.5 rounded-[4px]" />
              {partialCount} buổi chỉ học một số tuần (thí nghiệm, tuần chẵn/lẻ)
            </>
          ) : (
            'Mọi buổi đều học đủ các tuần'
          )
        ) : (
          <>Buổi mờ là không học trong tuần {week}</>
        )}
      </span>
    </div>
  );
}
