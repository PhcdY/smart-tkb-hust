import { Bookmark, CalendarDays, Check, ChevronDown, Moon, Sparkles, Sun } from 'lucide-react';
import { useSchedulerStore } from '../store/useSchedulerStore';
import { formatCount } from './uiHelpers';
import { useSearchPercent } from './SearchStatus';

interface HeaderProps {
  onOpenUpload: () => void;
  onOpenCompare: () => void;
  onOpenChat: () => void;
}

export function Header({ onOpenUpload, onOpenCompare, onOpenChat }: HeaderProps) {
  const dataset = useSchedulerStore((s) => s.dataset);
  const datasetLoading = useSchedulerStore((s) => s.datasetLoading);
  const selectedCourses = useSchedulerStore((s) => s.selectedCourses);
  const step = useSchedulerStore((s) => s.step);
  const setStep = useSchedulerStore((s) => s.setStep);
  const totalFound = useSchedulerStore((s) => s.totalFound);
  const capped = useSchedulerStore((s) => s.capped);
  const pruned = useSchedulerStore((s) => s.pruned);
  const searchPct = useSearchPercent();
  const solving = useSchedulerStore((s) => s.solving);
  const bookmarks = useSchedulerStore((s) => s.bookmarks);
  const theme = useSchedulerStore((s) => s.theme);
  const toggleTheme = useSchedulerStore((s) => s.toggleTheme);

  const semesterLabel = datasetLoading ? 'Đang tải…' : dataset?.semester ? `Học kỳ ${dataset.semester}` : 'Tải file Excel';
  const noResult = !solving && totalFound === 0 && selectedCourses.length > 0;
  const step2Hint = solving
    ? `đang xếp ${Math.round(searchPct * 100)}%`
    : selectedCourses.length === 0
      ? ''
      : noResult
        ? '0 lịch'
        : `${formatCount(totalFound, capped || pruned)} lịch`;

  return (
    <header className="sticky top-0 z-30 border-b border-[var(--border)] bg-[var(--card)]/95 backdrop-blur">
      <div className="px-4 sm:px-8 py-3 flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
        {/* Brand + dataset */}
        <div className="flex items-center gap-3 min-w-0">
          <div
            aria-hidden="true"
            className="w-10 h-10 rounded-xl bg-[var(--brand)] text-white flex items-center justify-center shrink-0"
          >
            <CalendarDays size={22} strokeWidth={2} />
          </div>
          <div className="hidden sm:flex flex-col leading-tight">
            <span className="font-bold text-[17px]">TKB HUST</span>
            <span className="text-xs text-[var(--muted-foreground)]">Xếp thời khóa biểu thông minh</span>
          </div>
          <button
            type="button"
            onClick={onOpenUpload}
            title="Đổi học kỳ hoặc tải file Excel thời khóa biểu khác"
            className="ml-1 h-9 px-3 rounded-full border border-[var(--border-strong)] bg-[var(--card)] hover:bg-[var(--secondary)] text-[13px] font-medium flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
          >
            {semesterLabel}
            <ChevronDown size={16} strokeWidth={2} className="text-[var(--muted-foreground)]" />
          </button>
        </div>

        {/* Stepper */}
        <nav aria-label="Các bước" className="order-3 w-full md:order-none md:w-auto">
          <ol className="flex items-center justify-center gap-3">
            <li>
              <button
                type="button"
                onClick={() => setStep(1)}
                aria-current={step === 1 ? 'step' : undefined}
                className="flex items-center gap-2.5 cursor-pointer rounded-lg px-1 py-1"
              >
                {step === 1 ? (
                  <span className="w-7 h-7 rounded-full bg-[var(--primary)] text-[var(--primary-foreground)] text-sm font-bold flex items-center justify-center">
                    1
                  </span>
                ) : (
                  <span className="w-7 h-7 rounded-full bg-[var(--success-soft)] text-[var(--success)] flex items-center justify-center">
                    <Check size={16} strokeWidth={3} />
                  </span>
                )}
                <span className={`font-semibold ${step === 1 ? '' : 'text-[var(--muted-foreground)]'}`}>Chọn môn</span>
                <span className={`chip ${step === 1 ? 'chip-primary' : 'chip-neutral'}`}>
                  {selectedCourses.length} môn
                </span>
              </button>
            </li>
            <li aria-hidden="true" className={`w-10 h-0.5 rounded ${step === 2 ? 'bg-[var(--primary)]' : 'bg-[var(--border-strong)]'}`} />
            <li>
              <button
                type="button"
                onClick={() => setStep(2)}
                disabled={selectedCourses.length === 0}
                aria-current={step === 2 ? 'step' : undefined}
                className="flex items-center gap-2.5 cursor-pointer rounded-lg px-1 py-1 disabled:cursor-not-allowed disabled:opacity-60"
              >
                <span
                  className={`w-7 h-7 rounded-full text-sm font-bold flex items-center justify-center ${
                    step === 2
                      ? 'bg-[var(--primary)] text-[var(--primary-foreground)]'
                      : 'border-2 border-[var(--border-strong)] text-[var(--muted-foreground)]'
                  }`}
                >
                  2
                </span>
                <span className={`font-semibold ${step === 2 ? '' : 'text-[var(--muted-foreground)]'}`}>Xem lịch</span>
                {step2Hint && (
                  <span className={`chip ${noResult ? 'chip-error' : step === 2 ? 'chip-primary' : 'chip-neutral'}`}>
                    {step2Hint}
                  </span>
                )}
              </button>
            </li>
          </ol>
        </nav>

        {/* Utilities */}
        <div className="flex items-center gap-2">
          <button type="button" onClick={onOpenCompare} className="btn btn-secondary" title="Các phương án bạn đã lưu để so sánh">
            <Bookmark size={18} strokeWidth={2} />
            <span className="hidden lg:inline">Đã lưu</span>
            <span className="chip chip-neutral tabular-nums">{bookmarks.length}</span>
          </button>
          <button type="button" onClick={onOpenChat} className="btn btn-secondary" title="Gõ yêu cầu bằng tiếng Việt, VD: nghỉ thứ 6">
            <Sparkles size={18} strokeWidth={2} className="text-[var(--primary)]" />
            <span className="hidden lg:inline">Trợ lý</span>
          </button>
          <button
            type="button"
            onClick={toggleTheme}
            aria-label={theme === 'light' ? 'Bật giao diện tối' : 'Bật giao diện sáng'}
            className="btn btn-secondary btn-icon text-[var(--muted-foreground)]"
          >
            {theme === 'light' ? <Moon size={18} strokeWidth={2} /> : <Sun size={18} strokeWidth={2} />}
          </button>
        </div>
      </div>
    </header>
  );
}
