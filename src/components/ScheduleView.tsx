import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Bookmark,
  BookmarkCheck,
  CalendarPlus,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Copy,
  Image as ImageIcon,
  Loader2,
  Pin,
  SlidersHorizontal,
} from 'lucide-react';
import { useSchedulerStore } from '../store/useSchedulerStore';
import { formatMinutes } from '../core/parser/weekTimeParser';
import { formatClassIds } from '../core/export/copyClassIds';
import { downloadIcsFile } from '../core/export/icsExporter';
import { SORT_PRESETS } from '../core/scoring/scoreEngine';
import type { RankedSchedule, ScheduleUnit, Session } from '../core/types';
import { BlockPopover, type SelectedBlock } from './BlockPopover';
import { SearchCoverage, SearchLimitSelect, SearchProgress } from './SearchStatus';
import { AdjustmentsBar } from './AdjustmentsBar';
import {
  courseColor,
  dayLong,
  describeDiff,
  formatCount,
  freeDaysLabel,
  maskWeeks,
  orMasks,
  partialWeeksLabel,
  scheduleWeeks,
  scoreTone,
  WEEK_DAYS,
} from './uiHelpers';
import { WeekBar } from './WeekBar';

interface ScheduleViewProps {
  onOpenInsights: () => void;
  onOpenSort: () => void;
  onOpenExportPng: () => void;
  onOpenCourseDetail: (code: string) => void;
  onClassFull: (unit: ScheduleUnit, schedule: RankedSchedule) => void;
}

const HOUR_PX = 64;
const LUNCH_START = 705; // 11:45
const LUNCH_END = 750; // 12:30
const PAGE_SIZE = 12;
const POPOVER_W = 288;
const POPOVER_H = 330;

function isTypingTarget(el: EventTarget | null): boolean {
  if (!(el instanceof HTMLElement)) return false;
  return el.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName);
}

interface LaidOutItem {
  unit: ScheduleUnit;
  session: Session;
  lane: number;
  totalLanes: number;
}

function sameBlock(a: SelectedBlock, b: SelectedBlock): boolean {
  return a.unit.unitId === b.unit.unitId && a.session.day === b.session.day && a.session.startMin === b.session.startMin;
}

function layoutDay(schedule: RankedSchedule, day: number): LaidOutItem[] {
  const items: Array<{ unit: ScheduleUnit; session: Session }> = [];
  for (const u of schedule.units) {
    for (const s of u.sessions) {
      if (s.day === day) items.push({ unit: u, session: s });
    }
  }
  // Sessions of the same class at the same time (e.g. LT + BT on different weeks) become one block.
  const merged = new Map<string, { unit: ScheduleUnit; session: Session }>();
  for (const it of items) {
    const key = `${it.unit.unitId}|${it.session.startMin}|${it.session.endMin}`;
    const prev = merged.get(key);
    if (!prev) {
      merged.set(key, { unit: it.unit, session: it.session });
    } else {
      const types = new Set([...prev.session.sessionType.split(' + '), it.session.sessionType]);
      const weeks = [prev.session.weeksLabel, it.session.weeksLabel].filter(Boolean);
      merged.set(key, {
        unit: prev.unit,
        session: {
          ...prev.session,
          sessionType: Array.from(types).join(' + '),
          weeksLabel: Array.from(new Set(weeks)).join('; '),
          weeksMask: orMasks(prev.session.weeksMask, it.session.weeksMask),
        },
      });
    }
  }
  items.length = 0;
  items.push(...merged.values());
  items.sort((a, b) => a.session.startMin - b.session.startMin || b.session.endMin - a.session.endMin);
  const laneEnds: number[] = [];
  const laidOut: LaidOutItem[] = items.map((item) => {
    let lane = laneEnds.findIndex((end) => end <= item.session.startMin);
    if (lane === -1) {
      lane = laneEnds.length;
      laneEnds.push(item.session.endMin);
    } else {
      laneEnds[lane] = item.session.endMin;
    }
    return { ...item, lane, totalLanes: 1 };
  });
  const overlaps = (a: LaidOutItem, b: LaidOutItem) =>
    a.session.startMin < b.session.endMin && b.session.startMin < a.session.endMin;
  for (const a of laidOut) {
    let maxLane = a.lane;
    for (const b of laidOut) if (a !== b && overlaps(a, b)) maxLane = Math.max(maxLane, b.lane);
    a.totalLanes = maxLane + 1;
  }
  for (const a of laidOut) {
    for (const b of laidOut) {
      if (a !== b && overlaps(a, b)) {
        const shared = Math.max(a.totalLanes, b.totalLanes);
        a.totalLanes = shared;
        b.totalLanes = shared;
      }
    }
  }
  return laidOut;
}

export function ScheduleView({
  onOpenInsights,
  onOpenSort,
  onOpenExportPng,
  onOpenCourseDetail,
  onClassFull,
}: ScheduleViewProps) {
  const results = useSchedulerStore((s) => s.results);
  const totalFound = useSchedulerStore((s) => s.totalFound);
  const capped = useSchedulerStore((s) => s.capped);
  const pruned = useSchedulerStore((s) => s.pruned);
  const solving = useSchedulerStore((s) => s.solving);
  const conflict = useSchedulerStore((s) => s.conflict);
  const currentIdx = useSchedulerStore((s) => s.currentIdx);
  const setCurrentIdx = useSchedulerStore((s) => s.setCurrentIdx);
  const sortMode = useSchedulerStore((s) => s.sortMode);
  const activePresetId = useSchedulerStore((s) => s.activePresetId);
  const customPresets = useSchedulerStore((s) => s.customPresets);
  const applyPreset = useSchedulerStore((s) => s.applyPreset);
  const setStep = useSchedulerStore((s) => s.setStep);
  const bookmarks = useSchedulerStore((s) => s.bookmarks);
  const toggleBookmark = useSchedulerStore((s) => s.toggleBookmark);
  const pinnedClasses = useSchedulerStore((s) => s.pinnedClasses);
  const selectedCourses = useSchedulerStore((s) => s.selectedCourses);
  const dataset = useSchedulerStore((s) => s.dataset);
  const showToast = useSchedulerStore((s) => s.showToast);
  const applyConflictFix = useSchedulerStore((s) => s.applyConflictFix);

  const [exportOpen, setExportOpen] = useState(false);
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);
  const [selected, setSelected] = useState<{ block: SelectedBlock; pos: React.CSSProperties } | null>(null);
  const [viewWeek, setViewWeek] = useState<number | null>(null);
  const [playingWeeks, setPlayingWeeks] = useState(false);
  const exportRef = useRef<HTMLDivElement>(null);
  const calBodyRef = useRef<HTMLDivElement>(null);
  const activeItemRef = useRef<HTMLButtonElement>(null);

  const currentSchedule = results[currentIdx] || null;
  const best = results[0];
  const isBookmarked = currentSchedule ? bookmarks.some((b) => b.id === currentSchedule.id) : false;
  const bookmarkedIds = useMemo(() => new Set(bookmarks.map((b) => b.id)), [bookmarks]);

  const allPresets = [...SORT_PRESETS, ...customPresets];
  const activePreset = sortMode === 'presets' ? allPresets.find((p) => p.id === activePresetId) : undefined;
  const sortLabel = activePreset ? activePreset.label : sortMode === 'priority' ? 'Ưu tiên 1-2-3' : 'Tùy chỉnh';

  const closePopover = useCallback(() => setSelected(null), []);

  // Close popover / export menu when clicking elsewhere.
  useEffect(() => {
    const onDown = (e: MouseEvent) => {
      const t = e.target as HTMLElement;
      if (exportRef.current && !exportRef.current.contains(t)) setExportOpen(false);
      if (!t.closest('[data-block-popover]') && !t.closest('[data-cal-block]')) setSelected(null);
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, []);

  // ← / → to flip between plans.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (isTypingTarget(e.target) || e.altKey || e.ctrlKey || e.metaKey) return;
      if (document.querySelector('[role="dialog"][aria-modal="true"]:not([aria-hidden="true"])')) return;
      if (e.key === 'ArrowRight') setCurrentIdx(currentIdx + 1);
      else if (e.key === 'ArrowLeft') setCurrentIdx(currentIdx - 1);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [currentIdx, setCurrentIdx]);

  useEffect(() => {
    setSelected(null);
    if (currentIdx >= visibleCount) setVisibleCount(Math.ceil((currentIdx + 1) / PAGE_SIZE) * PAGE_SIZE);
    activeItemRef.current?.scrollIntoView({ block: 'nearest' });
  }, [currentIdx, visibleCount]);

  useEffect(() => {
    setVisibleCount(PAGE_SIZE);
  }, [results]);

  // Time axis
  const days = useMemo(() => {
    const hasSunday = currentSchedule?.units.some((u) => u.sessions.some((s) => s.day === 8));
    return hasSunday ? [...WEEK_DAYS, 8] : WEEK_DAYS;
  }, [currentSchedule]);
  // Weeks of the term in which this timetable has classes, and which blocks skip some of them.
  const termWeeks = useMemo(() => (currentSchedule ? scheduleWeeks(currentSchedule.units) : []), [currentSchedule]);
  const week = viewWeek !== null && termWeeks.includes(viewWeek) ? viewWeek : null;
  const partialCount = useMemo(() => {
    if (!currentSchedule) return 0;
    let n = 0;
    for (const day of days) for (const it of layoutDay(currentSchedule, day)) {
      if (partialWeeksLabel(maskWeeks(it.session.weeksMask), termWeeks)) n++;
    }
    return n;
  }, [currentSchedule, days, termWeeks]);
  const latestEnd = currentSchedule?.metrics.latestEndMin ?? 0;
  const minMin = 390; // 06:30
  const maxMin = latestEnd > 1080 ? Math.min(1320, Math.ceil(latestEnd / 60) * 60 + 30) : 1080;
  const gridHeight = ((maxMin - minMin) / 60) * HOUR_PX;
  const toTop = (m: number) => ((m - minMin) / 60) * HOUR_PX;
  const hourMarks: number[] = [];
  for (let h = 7; h * 60 < maxMin; h++) hourMarks.push(h);

  const handleCopy = () => {
    if (!currentSchedule) return;
    const text = formatClassIds(currentSchedule, 'comma');
    navigator.clipboard?.writeText(text).catch(() => {});
    showToast(`Đã copy ${currentSchedule.metrics.allClassIds.length} mã lớp: ${text}`);
  };

  const openBlock = (e: React.MouseEvent<HTMLButtonElement>, block: SelectedBlock) => {
    const body = calBodyRef.current;
    if (!body) return;
    const b = body.getBoundingClientRect();
    const r = e.currentTarget.getBoundingClientRect();
    let left = r.right - b.left + 8;
    if (left + POPOVER_W > b.width) left = r.left - b.left - POPOVER_W - 8;
    if (left < 0) left = Math.max(0, Math.min(b.width - POPOVER_W, r.left - b.left));
    const top = Math.max(4, Math.min(r.top - b.top, Math.max(4, b.height - POPOVER_H)));
    setSelected((prev) =>
      prev && sameBlock(prev.block, block)
        ? null
        : { block, pos: { left, top } }
    );
  };

  // ── Empty / loading / conflict states ──
  if (!currentSchedule) {
    return (
      <main className="flex-1 px-4 sm:px-8 py-10">
        {!dataset ? (
          <div className="card max-w-xl mx-auto p-12 flex flex-col items-center gap-3 text-[var(--muted-foreground)]">
            <Loader2 size={28} className="animate-spin text-[var(--primary)]" />
            Đang tải dữ liệu thời khóa biểu…
          </div>
        ) : solving ? (
          <div className="card max-w-xl mx-auto p-8">
            <SearchProgress />
          </div>
        ) : selectedCourses.length === 0 ? (
          <div className="card max-w-xl mx-auto p-12 flex flex-col items-center gap-4 text-center">
            <p className="m-0 font-semibold">Chưa có môn nào để xếp lịch</p>
            <button type="button" onClick={() => setStep(1)} className="btn btn-primary">
              Chọn môn
            </button>
          </div>
        ) : (
          <div className="card max-w-2xl mx-auto p-6 flex flex-col gap-4">
            <div className="flex items-start gap-3">
              <AlertTriangle size={24} className="text-[var(--error)] shrink-0 mt-0.5" />
              <div className="flex-1">
                <h1 className="m-0 text-xl font-bold">Chưa tìm được lịch nào</h1>
                <p className="m-0 mt-1 text-sm text-[var(--muted-foreground)]">
                  Các môn và mong muốn hiện tại không xếp được cùng nhau. Chọn một cách nới điều kiện dưới đây:
                </p>
              </div>
              <button type="button" onClick={() => setStep(1)} className="btn btn-ghost shrink-0">
                Sửa mong muốn
              </button>
            </div>
            <ul className="list-none m-0 p-0 flex flex-col gap-2">
              {(conflict?.suggestions || []).map((sg) => (
                <li key={sg.id} className="flex flex-col sm:flex-row sm:items-center gap-3 p-4 rounded-xl bg-[var(--background)] border border-[var(--border)]">
                  <div className="flex-1 min-w-0">
                    <div className="font-semibold">{sg.title}</div>
                    <div className="text-sm text-[var(--muted-foreground)]">{sg.detail}</div>
                  </div>
                  <button type="button" onClick={() => applyConflictFix(sg.fix)} className="btn btn-secondary shrink-0">
                    {sg.actionLabel}
                  </button>
                </li>
              ))}
            </ul>
          </div>
        )}
      </main>
    );
  }

  const tone = scoreTone(currentSchedule.score);
  const m = currentSchedule.metrics;
  const visible = results.slice(0, visibleCount);

  return (
    <div className="flex-1 flex flex-wrap gap-6 items-start px-4 sm:px-8 pt-6 pb-10">
      {/* ── Plan list ── */}
      <aside
        aria-label="Các phương án"
        className="card flex-[0_1_300px] min-w-[260px] p-4 flex flex-col gap-3 lg:sticky lg:top-[84px] lg:max-h-[calc(100vh-108px)]"
      >
        <div className="flex items-baseline justify-between gap-2">
          <h2 className="m-0 text-[17px] font-bold">Phương án</h2>
          <span className="text-[13px] text-[var(--muted-foreground)] tabular-nums">
            {formatCount(totalFound, capped || pruned)} lịch
          </span>
        </div>
        {solving && <SearchProgress compact />}
        <label className="flex flex-col gap-1.5">
          <span className="text-[13px] text-[var(--muted-foreground)]">Xếp hạng theo</span>
          <select
            value={activePreset ? activePreset.id : '__custom'}
            onChange={(e) => {
              if (e.target.value === '__open') onOpenSort();
              else if (e.target.value !== '__custom') applyPreset(e.target.value);
            }}
            className="field font-medium cursor-pointer"
          >
            {allPresets.map((p) => (
              <option key={p.id} value={p.id}>
                {p.label}
              </option>
            ))}
            {!activePreset && <option value="__custom">{sortLabel}</option>}
            <option value="__open">Tự chỉnh tiêu chí…</option>
          </select>
        </label>
        <SearchLimitSelect />

        <ul className="list-none m-0 p-0 -mx-1 px-1 flex flex-col gap-2 overflow-y-auto min-h-0">
          {visible.map((r, i) => {
            const active = i === currentIdx;
            const t = scoreTone(r.score);
            return (
              <li key={r.id}>
                <button
                  ref={active ? activeItemRef : undefined}
                  type="button"
                  aria-current={active ? 'true' : undefined}
                  onClick={() => setCurrentIdx(i)}
                  className={`w-full text-left p-3 rounded-xl cursor-pointer flex flex-col gap-1 transition ${
                    active
                      ? 'border-2 border-[var(--primary)] bg-[var(--primary-soft)]/60 p-[11px]'
                      : 'border border-[var(--border)] bg-[var(--card)] hover:border-[var(--border-strong)] hover:bg-[var(--background)]'
                  }`}
                >
                  <span className="flex items-center justify-between gap-2">
                    <span className="flex items-center gap-1.5 font-semibold">
                      Phương án {i + 1}
                      {bookmarkedIds.has(r.id) && <BookmarkCheck size={15} className="text-[var(--primary)]" aria-label="Đã lưu" />}
                    </span>
                    <span className={`chip chip-${t.tone} font-semibold tabular-nums`}>{r.score} điểm</span>
                  </span>
                  <span className="text-[13px]">
                    {r.metrics.days} ngày học · {freeDaysLabel(r)}
                  </span>
                  <span className="text-xs text-[var(--muted-foreground)]">
                    {i === 0 ? `Tốt nhất theo “${sortLabel}”` : `Khác PA 1: ${describeDiff(r, best)}`}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
        {results.length > visibleCount && (
          <button type="button" onClick={() => setVisibleCount((c) => c + PAGE_SIZE)} className="btn btn-secondary w-full shrink-0">
            Xem thêm phương án ({results.length - visibleCount})
          </button>
        )}
        <div className="shrink-0">
          <SearchCoverage />
        </div>
      </aside>

      {/* ── Main ── */}
      <main className="flex-[999_1_720px] min-w-0 flex flex-col gap-4">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-3">
              <h1 className="m-0 text-[26px] leading-tight font-bold">Phương án {currentIdx + 1}</h1>
              <button
                type="button"
                onClick={onOpenInsights}
                title="Xem điểm chi tiết và nhận xét"
                className={`chip chip-${tone.tone} h-8 px-3 text-sm font-semibold cursor-pointer hover:brightness-95`}
              >
                {currentSchedule.score}/100 · {tone.label}
              </button>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => setCurrentIdx(currentIdx - 1)}
                  aria-label="Phương án trước"
                  title="Phương án trước (phím ←)"
                  className="btn btn-ghost btn-icon w-9 h-9"
                >
                  <ChevronLeft size={20} />
                </button>
                <button
                  type="button"
                  onClick={() => setCurrentIdx(currentIdx + 1)}
                  aria-label="Phương án sau"
                  title="Phương án sau (phím →)"
                  className="btn btn-ghost btn-icon w-9 h-9"
                >
                  <ChevronRight size={20} />
                </button>
              </div>
            </div>
            <ul className="list-none m-0 mt-2 p-0 flex flex-wrap gap-x-5 gap-y-1 text-sm text-[var(--muted-foreground)] tabular-nums">
              <li>
                <b className="text-[var(--foreground)] font-medium">{selectedCourses.length} môn</b> · {m.totalCredits} tín chỉ
              </li>
              <li>
                <b className="text-[var(--foreground)] font-medium">Đi học {m.days} ngày</b> ({freeDaysLabel(currentSchedule)})
              </li>
              <li>{m.kip1Count > 0 ? `${m.kip1Count} buổi học kíp 1 (06:45)` : 'Không học kíp 1'}</li>
              <li className={m.hasLunchIssue ? 'text-[var(--warning)]' : ''}>{m.hasLunchIssue ? 'Sát giờ nghỉ trưa' : 'Đủ giờ nghỉ trưa'}</li>
              <li>Về muộn nhất {formatMinutes(m.latestEndMin)}</li>
              {m.friendTotal > 0 && (
                <li>
                  Học cùng bạn {m.friendMatches}/{m.friendTotal} lớp
                </li>
              )}
            </ul>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => toggleBookmark(currentSchedule)}
              aria-pressed={isBookmarked}
              className={`btn h-11 ${isBookmarked ? 'border border-[var(--primary)] bg-[var(--primary-soft)] text-[var(--primary)]' : 'btn-secondary'}`}
            >
              {isBookmarked ? <BookmarkCheck size={18} /> : <Bookmark size={18} />}
              {isBookmarked ? 'Đã lưu' : 'Lưu để so sánh'}
            </button>
            <div className="relative" ref={exportRef}>
              <button
                type="button"
                onClick={() => setExportOpen((v) => !v)}
                aria-expanded={exportOpen}
                aria-haspopup="menu"
                className="btn btn-secondary h-11"
              >
                Xuất
                <ChevronDown size={16} />
              </button>
              {exportOpen && (
                <div role="menu" className="absolute right-0 mt-2 w-60 card rounded-xl shadow-[var(--shadow-pop)] p-1.5 z-30 pop-in">
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setExportOpen(false);
                      onOpenExportPng();
                    }}
                    className="w-full text-left px-3 py-2.5 rounded-lg hover:bg-[var(--secondary)] cursor-pointer flex items-center gap-3"
                  >
                    <ImageIcon size={18} className="text-[var(--muted-foreground)]" />
                    <span>
                      <span className="block text-sm font-medium">Ảnh PNG</span>
                      <span className="block text-xs text-[var(--muted-foreground)]">Để gửi bạn bè, làm hình nền</span>
                    </span>
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setExportOpen(false);
                      downloadIcsFile(currentSchedule, dataset?.semester || 'HUST');
                      showToast('Đã tải file .ics — mở bằng Google Calendar hoặc Lịch trên điện thoại.');
                    }}
                    className="w-full text-left px-3 py-2.5 rounded-lg hover:bg-[var(--secondary)] cursor-pointer flex items-center gap-3"
                  >
                    <CalendarPlus size={18} className="text-[var(--muted-foreground)]" />
                    <span>
                      <span className="block text-sm font-medium">Thêm vào lịch (.ics)</span>
                      <span className="block text-xs text-[var(--muted-foreground)]">Google Calendar, Apple, Outlook</span>
                    </span>
                  </button>
                </div>
              )}
            </div>
            <button type="button" onClick={handleCopy} className="btn btn-primary h-11" title="Copy toàn bộ mã lớp để dán vào trang đăng ký">
              <Copy size={18} />
              Copy mã lớp
            </button>
          </div>
        </div>

        <AdjustmentsBar />

        {/* Calendar */}
        <div className="card overflow-x-auto">
          <WeekBar
            termWeeks={termWeeks}
            week={week}
            onWeek={setViewWeek}
            playing={playingWeeks}
            onPlaying={setPlayingWeeks}
            partialCount={partialCount}
          />
          <div className="min-w-[760px] pr-2 pb-3">
            <div className="flex pl-14 border-b border-[var(--border)]">
              {days.map((d) => {
                const courses = new Set(
                  currentSchedule.units.filter((u) => u.sessions.some((s) => s.day === d)).map((u) => u.courseCode)
                );
                const free = courses.size === 0;
                return (
                  <div key={d} className={`flex-1 min-w-0 px-2 py-3 text-center ${free ? 'bg-[var(--background)]/70' : ''}`}>
                    <div className={`font-semibold ${free ? 'text-[var(--muted-foreground)]' : ''}`}>{dayLong(d)}</div>
                    <div className={`text-xs ${free ? 'text-[var(--success)] font-medium' : 'text-[var(--muted-foreground)]'}`}>
                      {free ? 'Nghỉ' : `${courses.size} môn`}
                    </div>
                  </div>
                );
              })}
            </div>

            <div ref={calBodyRef} className="relative flex" style={{ height: gridHeight }}>
              <div
                className="absolute z-[5] left-14 right-0 bg-[var(--lunch)] text-[var(--lunch-foreground)] text-xs font-medium flex items-center justify-center pointer-events-none"
                style={{ top: toTop(LUNCH_START), height: toTop(LUNCH_END) - toTop(LUNCH_START) }}
              >
                Nghỉ trưa 11:45 – 12:30
              </div>

              <div aria-hidden="true" className="relative w-14 shrink-0 text-xs text-[var(--muted-foreground)] tabular-nums">
                {hourMarks.map((h) => (
                  <span key={h} className="absolute right-2.5 -translate-y-1/2" style={{ top: toTop(h * 60) }}>
                    {String(h).padStart(2, '0')}:00
                  </span>
                ))}
              </div>

              {days.map((day) => {
                const laidOut = layoutDay(currentSchedule, day);
                return (
                  <div
                    key={day}
                    className={`relative flex-1 min-w-0 border-l border-[var(--border)] cal-lines ${
                      laidOut.length === 0 ? 'bg-[var(--background)]/70' : ''
                    }`}
                    style={{ backgroundSize: `100% ${HOUR_PX}px`, backgroundPosition: `0 ${toTop(420)}px` }}
                  >
                    {laidOut.map(({ unit, session, lane, totalLanes }, idx) => {
                      const top = toTop(session.startMin) + 1;
                      const height = Math.max(44, toTop(session.endMin) - toTop(session.startMin) - 2);
                      const pinKey = unit.isLabTrack ? `${unit.courseCode}:TN` : unit.courseCode;
                      const isPinned = pinnedClasses[pinKey] === unit.primaryClassId;
                      const isActive = selected ? sameBlock(selected.block, { unit, session }) : false;
                      const widthPct = 100 / totalLanes;
                      const narrow = totalLanes > 1;
                      const showName = !narrow && height >= 110;
                      const weeks = maskWeeks(session.weeksMask);
                      const partialLabel = partialWeeksLabel(weeks, termWeeks);
                      const offWeek = week !== null && weeks.length > 0 && !weeks.includes(week);
                      const weekOnly = week !== null && !!partialLabel && !offWeek;

                      return (
                        <button
                          key={`${unit.unitId}-${session.sessionType}-${idx}${weekOnly ? `-w${week}` : ''}`}
                          type="button"
                          data-cal-block
                          onClick={(e) => openBlock(e, { unit, session })}
                          aria-label={`${unit.courseCode} ${unit.courseName}, ${dayLong(day)} ${formatMinutes(session.startMin)} đến ${formatMinutes(session.endMin)}, lớp ${unit.primaryClassId}${partialLabel ? `, ${partialLabel.toLowerCase()}` : ''}${offWeek ? `, không học tuần ${week}` : ''}`}
                          className={`course-block ${partialLabel ? 'is-partial' : ''} ${offWeek ? 'is-off-week' : ''} ${weekOnly ? 'is-week-only' : ''} ${isActive ? 'is-active z-[22]' : 'z-10 hover:z-20'} absolute rounded-[10px] text-left px-2.5 py-2 flex flex-col gap-0.5 overflow-hidden cursor-pointer`}
                          style={{
                            top,
                            height,
                            left: `calc(${lane * widthPct}% + 4px)`,
                            width: `calc(${widthPct}% - 8px)`,
                            ['--c' as string]: courseColor(selectedCourses, unit.courseCode),
                          }}
                        >
                          <span className="flex items-center gap-1 min-w-0">
                            <span className="course-ink text-[13px] font-bold truncate">
                              {unit.courseCode}
                              {!showName && !narrow ? <span className="font-medium text-[var(--foreground)]"> · {unit.courseName}</span> : null}
                            </span>
                            {isPinned && <Pin size={13} className="course-ink shrink-0" aria-label="Đã ghim" />}
                          </span>
                          {partialLabel && (
                            <span
                              aria-hidden="true"
                              title={session.weeksLabel ? `Học các tuần: ${session.weeksLabel}` : undefined}
                              className="self-start max-w-full truncate rounded-full px-1.5 py-px text-[11px] font-semibold leading-4 bg-[var(--card)] course-ink border border-current/30"
                            >
                              {partialLabel}
                            </span>
                          )}
                          {showName && (
                            <span className="text-[13px] font-medium leading-snug line-clamp-2">{unit.courseName}</span>
                          )}
                          <span className="text-xs text-[var(--muted-foreground)] tabular-nums truncate">
                            {formatMinutes(session.startMin)}–{formatMinutes(session.endMin)}
                          </span>
                          {session.room && !narrow && height >= 70 && (
                            <span className="text-xs text-[var(--muted-foreground)] truncate">Phòng {session.room}</span>
                          )}
                          {height >= 90 && (
                            <span className="mt-auto text-xs text-[var(--muted-foreground)] tabular-nums truncate">
                              {narrow ? session.sessionType : `Lớp ${unit.primaryClassId} · ${session.sessionType}`}
                            </span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                );
              })}

              {selected && (
                <BlockPopover
                  block={selected.block}
                  color={courseColor(selectedCourses, selected.block.unit.courseCode)}
                  style={selected.pos}
                  onClose={closePopover}
                  onChangeClass={onOpenCourseDetail}
                  onClassFull={(unit) => onClassFull(unit, currentSchedule)}
                />
              )}
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-[13px]">
          {selectedCourses.map((code) => (
            <span key={code} className="flex items-center gap-1.5" style={{ ['--c' as string]: courseColor(selectedCourses, code) }}>
              <span aria-hidden="true" className="course-dot w-2.5 h-2.5 rounded-[3px]" />
              <b className="font-semibold">{code}</b>
              <span className="text-[var(--muted-foreground)] truncate max-w-[180px]">{dataset?.courses[code]?.name}</span>
            </span>
          ))}
          <button type="button" onClick={onOpenSort} className="ml-auto flex items-center gap-1.5 text-[var(--link)] hover:underline cursor-pointer">
            <SlidersHorizontal size={15} />
            Chỉnh tiêu chí chấm điểm
          </button>
        </div>
        <p className="m-0 -mt-2 text-xs text-[var(--muted-foreground)]">
          Mẹo: bấm vào một lớp để ghim, đổi hoặc ẩn · dùng phím ← → để chuyển phương án.
        </p>
      </main>
    </div>
  );
}
