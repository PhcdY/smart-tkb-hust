import { CheckCircle2, Info, Loader2, Square } from 'lucide-react';
import { SEARCH_LIMIT_OPTIONS, useSchedulerStore } from '../store/useSchedulerStore';

/** Rough time left, from how much of the search space is done so far. */
function etaLabel(elapsedMs: number, pct: number): string | null {
  if (elapsedMs < 3000 || pct <= 0) return null;
  const leftMs = (elapsedMs / pct) * (1 - pct);
  const min = leftMs / 60000;
  if (min < 1) return 'còn dưới 1 phút';
  if (min < 90) return `còn khoảng ${Math.ceil(min)} phút`;
  return 'có thể mất hàng giờ – nên bấm Dừng hoặc chọn giới hạn nhỏ hơn';
}

export function formatLimit(limit: number): string {
  return limit === 0 ? 'Tất cả' : limit.toLocaleString('vi-VN');
}

/** Progress share 0..1 of the running search, taking the user's limit into account. */
export function useSearchPercent(): number {
  const progress = useSchedulerStore((s) => s.progress);
  const limit = useSchedulerStore((s) => s.searchLimit);
  if (!progress) return 0;
  const byLimit = limit > 0 ? progress.found / limit : 0;
  return Math.min(0.99, Math.max(progress.fraction, byLimit));
}

/** Progress bar with a Stop button, shown while a search runs. */
export function SearchProgress({ compact = false }: { compact?: boolean }) {
  const progress = useSchedulerStore((s) => s.progress);
  const stopSolve = useSchedulerStore((s) => s.stopSolve);
  const pct = useSearchPercent();
  const found = progress?.found ?? 0;
  const slow = (progress?.elapsedMs ?? 0) > 1500;
  const eta = etaLabel(progress?.elapsedMs ?? 0, pct);

  return (
    <div className="flex flex-col gap-2" role="status" aria-live="polite">
      <div className="flex items-center gap-3">
        <Loader2 size={compact ? 16 : 22} className="animate-spin text-[var(--primary)] shrink-0" />
        <div className="flex-1 min-w-0">
          <div className={compact ? 'text-[13px] font-semibold' : 'font-semibold'}>
            Đang xét các tổ hợp lớp… {Math.round(pct * 100)}%
          </div>
          <div className="text-xs text-[var(--muted-foreground)] tabular-nums">
            Đã chấm {found.toLocaleString('vi-VN')} phương án
            {eta ? ` · ${eta}` : slow && !compact ? ' · danh sách đang cập nhật dần' : ''}
          </div>
        </div>
        <button
          type="button"
          onClick={stopSolve}
          className={`btn btn-secondary shrink-0 ${compact ? 'h-8 px-2.5 text-[13px]' : 'h-9'}`}
          title="Dừng và giữ các phương án tốt nhất đã tìm được"
        >
          <Square size={13} className="fill-current" />
          Dừng
        </button>
      </div>
      <div className="h-1.5 rounded-full bg-[var(--secondary)] overflow-hidden" aria-hidden="true">
        <div
          className="h-full bg-[var(--primary)] rounded-full transition-[width] duration-300"
          style={{ width: `${Math.max(3, pct * 100)}%` }}
        />
      </div>
    </div>
  );
}

/** "Xét tối đa" select. */
export function SearchLimitSelect({ className = '' }: { className?: string }) {
  const searchLimit = useSchedulerStore((s) => s.searchLimit);
  const setSearchLimit = useSchedulerStore((s) => s.setSearchLimit);
  const options = SEARCH_LIMIT_OPTIONS.includes(searchLimit) ? SEARCH_LIMIT_OPTIONS : [...SEARCH_LIMIT_OPTIONS, searchLimit];

  return (
    <label className={`flex flex-col gap-1.5 ${className}`}>
      <span className="text-[13px] text-[var(--muted-foreground)]">Xét tối đa</span>
      <select
        value={searchLimit}
        onChange={(e) => setSearchLimit(Number(e.target.value))}
        className="field cursor-pointer"
      >
        {options.map((n) => (
          <option key={n} value={n}>
            {n === 0 ? 'Tất cả tổ hợp' : `${formatLimit(n)} phương án`}
          </option>
        ))}
      </select>
    </label>
  );
}

/** One line saying how much of the search space the shown results cover. */
export function SearchCoverage() {
  const solving = useSchedulerStore((s) => s.solving);
  const capped = useSchedulerStore((s) => s.capped);
  const stoppedByUser = useSchedulerStore((s) => s.stoppedByUser);
  const totalFound = useSchedulerStore((s) => s.totalFound);
  const resultsCount = useSchedulerStore((s) => s.results.length);
  const searchLimit = useSchedulerStore((s) => s.searchLimit);
  const runSolve = useSchedulerStore((s) => s.runSolve);
  const setSearchLimit = useSchedulerStore((s) => s.setSearchLimit);

  if (solving || resultsCount === 0) return null;

  if (!capped) {
    return (
      <p className="m-0 flex gap-2 text-xs text-[var(--muted-foreground)]">
        <CheckCircle2 size={14} className="text-[var(--success)] shrink-0 mt-px" />
        <span>Đã xét toàn bộ tổ hợp lớp. Đây là {resultsCount.toLocaleString('vi-VN')} phương án tốt nhất.</span>
      </p>
    );
  }

  return (
    <div className="flex gap-2 text-xs text-[var(--muted-foreground)]">
      <Info size={14} className="text-[var(--warning)] shrink-0 mt-px" />
      <div className="flex flex-col gap-1 items-start">
        <span>
          {stoppedByUser
            ? `Bạn đã dừng giữa chừng: kết quả là tốt nhất trong ${totalFound.toLocaleString('vi-VN')} phương án đã xét.`
            : `Đã xét ${formatLimit(searchLimit)} phương án theo giới hạn bạn chọn, chưa phải toàn bộ.`}
        </span>
        <button
          type="button"
          onClick={() => (stoppedByUser ? runSolve() : setSearchLimit(0))}
          className="text-[var(--link)] font-medium hover:underline cursor-pointer"
        >
          {stoppedByUser ? 'Chạy lại đến hết' : 'Xét tất cả tổ hợp'}
        </button>
      </div>
    </div>
  );
}
