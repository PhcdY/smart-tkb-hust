import { Bookmark, Check, ChevronDown, Moon, Sparkles, Sun } from 'lucide-react';
import { useSchedulerStore } from '../store/useSchedulerStore';
import { getSchoolTheme } from '../core/theme/schoolThemes';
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

  const schoolTheme = getSchoolTheme(dataset?.schoolId, dataset?.themeColor);
  const schoolShort = (dataset?.schoolShortName || schoolTheme.shortName || 'TKB').trim();
  const schoolFull = dataset?.schoolName || (dataset ? schoolTheme.fullName : 'Xếp thời khóa biểu thông minh');
  const badgeText = schoolShort.length <= 4 ? schoolShort.toUpperCase() : schoolShort.slice(0, 3).toUpperCase();

  const semesterLabel = datasetLoading
    ? 'Đang tải…'
    : dataset
      ? dataset.semester
        ? `${schoolShort} · ${dataset.semester}`
        : `${schoolShort} · ${dataset.title.length > 18 ? `${dataset.title.slice(0, 18)}…` : dataset.title}`
      : 'Tải file Excel';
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
      <div
        aria-hidden="true"
        className="h-[3px] w-full"
        style={{ background: 'linear-gradient(90deg, var(--brand), var(--brand-accent))' }}
      />
      <div className="px-4 sm:px-6 py-2.5 flex flex-wrap lg:flex-nowrap items-center justify-between gap-x-3 xl:gap-x-6 gap-y-2.5">
        {/* Brand + dataset */}
        <div className="flex items-center gap-2.5 min-w-0 shrink">
          <div
            aria-hidden="true"
            className="w-9 h-9 xl:w-10 xl:h-10 rounded-xl bg-[var(--brand)] text-white flex items-center justify-center shrink-0 font-extrabold tracking-tight shadow-sm transition-colors duration-200"
            style={{ fontSize: badgeText.length >= 4 ? '11px' : badgeText.length === 3 ? '12.5px' : '14px' }}
          >
            {badgeText}
          </div>
          <div className="hidden sm:flex flex-col leading-tight min-w-0">
            <span className="font-bold text-[15px] xl:text-[17px] truncate">TKB {schoolShort}</span>
            <span className="text-xs text-[var(--muted-foreground)] truncate max-w-[140px] xl:max-w-[190px]">{schoolFull}</span>
          </div>
          <button
            type="button"
            onClick={onOpenUpload}
            title="Đổi trường, học kỳ hoặc tải file Excel thời khóa biểu khác"
            className="ml-0.5 h-9 px-2.5 xl:px-3 rounded-full border border-[var(--border-strong)] bg-[var(--card)] hover:bg-[var(--secondary)] text-[12.5px] xl:text-[13px] font-medium flex items-center gap-1.5 xl:gap-2 cursor-pointer whitespace-nowrap max-w-[175px] xl:max-w-[210px] shrink-0"
          >
            <span
              aria-hidden="true"
              className="w-2.5 h-2.5 rounded-full shrink-0"
              style={{ backgroundColor: 'var(--brand)' }}
            />
            <span className="truncate">{semesterLabel}</span>
            <ChevronDown size={16} strokeWidth={2} className="text-[var(--muted-foreground)] shrink-0" />
          </button>
        </div>

        {/* Stepper */}
        <nav aria-label="Các bước" className="order-3 w-full md:order-none md:w-auto shrink-0">
          <ol className="flex items-center justify-center gap-2 xl:gap-3">
            <li>
              <button
                type="button"
                onClick={() => setStep(1)}
                aria-current={step === 1 ? 'step' : undefined}
                className="flex items-center gap-2 cursor-pointer rounded-lg px-1 py-1 whitespace-nowrap"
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
                <span className={`font-semibold text-[14px] xl:text-[15px] ${step === 1 ? '' : 'text-[var(--muted-foreground)]'}`}>Chọn môn</span>
                <span className={`chip ${step === 1 ? 'chip-primary' : 'chip-neutral'}`}>
                  {selectedCourses.length} môn
                </span>
              </button>
            </li>
            <li aria-hidden="true" className={`w-6 xl:w-10 h-0.5 rounded ${step === 2 ? 'bg-[var(--primary)]' : 'bg-[var(--border-strong)]'}`} />
            <li>
              <button
                type="button"
                onClick={() => setStep(2)}
                disabled={selectedCourses.length === 0}
                aria-current={step === 2 ? 'step' : undefined}
                className="flex items-center gap-2 cursor-pointer rounded-lg px-1 py-1 disabled:cursor-not-allowed disabled:opacity-60 whitespace-nowrap"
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
                <span className={`font-semibold text-[14px] xl:text-[15px] ${step === 2 ? '' : 'text-[var(--muted-foreground)]'}`}>Xem lịch</span>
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
        <div className="flex items-center gap-1.5 xl:gap-2 shrink-0">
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
