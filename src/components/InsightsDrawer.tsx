import { useState } from 'react';
import { useSchedulerStore } from '../store/useSchedulerStore';
import { SORT_CRITERIA, analyzeSchedule } from '../core/scoring/scoreEngine';
import { formatClassIds, type CopyFormat } from '../core/export/copyClassIds';

interface InsightsDrawerProps {
  onOpenTuneWeights: () => void;
}

export function InsightsDrawer({ onOpenTuneWeights }: InsightsDrawerProps) {
  const results = useSchedulerStore((s) => s.results);
  const currentIdx = useSchedulerStore((s) => s.currentIdx);
  const showToast = useSchedulerStore((s) => s.showToast);
  const [copyFmt, setCopyFmt] = useState<CopyFormat>('comma');

  const schedule = results[currentIdx];
  if (!schedule) {
    return <p className="text-[var(--muted-foreground)]">Chưa có phương án để phân tích.</p>;
  }

  const { pros, warnings } = analyzeSchedule(schedule);
  const maxP = Math.max(8, ...Object.values(schedule.metrics.dailyPeriods));
  const copyText = formatClassIds(schedule, copyFmt);

  return (
    <div className="space-y-5">
      {/* Pros & Warnings */}
      <div className="space-y-2">
        <h3 className="font-semibold">Đánh giá nhanh</h3>
        <ul className="space-y-1.5 text-[var(--muted-foreground)] leading-relaxed">
          {pros.map((p, i) => (
            <li key={`p-${i}`} className="flex gap-2">
              <span className="text-[var(--success)] font-bold">+</span>
              <span>{p}</span>
            </li>
          ))}
          {warnings.map((w, i) => (
            <li key={`w-${i}`} className="flex gap-2">
              <span className="text-[var(--warning)] font-bold">!</span>
              <span>{w}</span>
            </li>
          ))}
        </ul>
      </div>

      {/* Daily Load */}
      <div className="space-y-2 pt-4 border-t border-[var(--border)]">
        <h3 className="font-semibold">Số tiết theo từng ngày</h3>
        <div className="space-y-1.5 tabular-nums">
          {[2, 3, 4, 5, 6, 7].map((d) => {
            const v = schedule.metrics.dailyPeriods[d] || 0;
            const pct = Math.round((v / maxP) * 100);
            return (
              <div key={d} className="flex items-center gap-2.5">
                <span className="w-10 text-[var(--muted-foreground)]">Thứ {d}</span>
                <div className="flex-1 h-2 rounded-full bg-[var(--secondary)] overflow-hidden">
                  <div
                    className="h-full rounded-full"
                    style={{
                      width: `${pct}%`,
                      backgroundColor: v >= 9 ? 'var(--warning)' : 'var(--primary)',
                    }}
                  />
                </div>
                <span className="w-10 text-right font-mono">{v}t</span>
              </div>
            );
          })}
        </div>
      </div>

      {/* Score Breakdown */}
      <div className="space-y-2 pt-4 border-t border-[var(--border)]">
        <div className="flex items-center justify-between">
          <h3 className="font-semibold">Điểm thành phần</h3>
          <button
            type="button"
            onClick={onOpenTuneWeights}
            className="text-[var(--link)] hover:underline cursor-pointer"
          >
            Chỉnh trọng số
          </button>
        </div>
        <div className="space-y-2 tabular-nums">
          {SORT_CRITERIA.map((c) => {
            const val = schedule.breakdown[c.key];
            return (
              <div key={c.key} className="space-y-0.5">
                <div className="flex justify-between">
                  <span className="text-[var(--muted-foreground)]">{c.label}</span>
                  <span className="font-mono font-medium">{val}</span>
                </div>
                <div className="h-1.5 rounded-full bg-[var(--secondary)] overflow-hidden">
                  <div
                    className="h-full rounded-full"
                    style={{ width: `${val}%`, backgroundColor: val >= 70 ? 'var(--success)' : val >= 40 ? 'var(--primary)' : 'var(--warning)' }}
                  />
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Registration Class IDs */}
      <div className="space-y-2 pt-4 border-t border-[var(--border)]">
        <div className="flex items-center justify-between gap-2">
          <h3 className="font-semibold">Mã lớp cần đăng ký</h3>
          <div className="flex rounded border border-[var(--border)] bg-[var(--background)] p-0.5 gap-0.5">
            <button
              type="button"
              onClick={() => setCopyFmt('comma')}
              className={`px-2 py-0.5 rounded cursor-pointer ${
                copyFmt === 'comma' ? 'bg-[var(--card)] font-medium shadow-sm' : 'text-[var(--muted-foreground)]'
              }`}
            >
              Dấu phẩy
            </button>
            <button
              type="button"
              onClick={() => setCopyFmt('newline')}
              className={`px-2 py-0.5 rounded cursor-pointer ${
                copyFmt === 'newline' ? 'bg-[var(--card)] font-medium shadow-sm' : 'text-[var(--muted-foreground)]'
              }`}
            >
              Mỗi dòng
            </button>
          </div>
        </div>
        <div className="p-2.5 rounded-lg border border-[var(--border)] bg-[var(--background)] font-mono break-words whitespace-pre-line">
          {copyText}
        </div>
        <button
          type="button"
          onClick={() => {
            navigator.clipboard?.writeText(copyText).catch(() => {});
            showToast(`Đã copy ${schedule.metrics.allClassIds.length} mã lớp.`);
          }}
          className="btn btn-primary w-full"
        >
          Copy danh sách mã lớp
        </button>
      </div>
    </div>
  );
}
