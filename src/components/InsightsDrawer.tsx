import { useMemo, useState } from 'react';
import { useSchedulerStore } from '../store/useSchedulerStore';
import { analyzeSchedule, getSortCriteria } from '../core/scoring/scoreEngine';
import { getDatasetSchoolMeta } from '../core/schoolMeta';
import { hasSoftMatrixCells } from '../core/timeSlots';
import { formatClassIds, type CopyFormat } from '../core/export/copyClassIds';

interface InsightsDrawerProps {
  onOpenTuneWeights: () => void;
  onFixIssueKind?: (criterionKey: string) => void;
}

export function InsightsDrawer({ onOpenTuneWeights, onFixIssueKind }: InsightsDrawerProps) {
  const dataset = useSchedulerStore((s) => s.dataset);
  const results = useSchedulerStore((s) => s.results);
  const currentIdx = useSchedulerStore((s) => s.currentIdx);
  const weights = useSchedulerStore((s) => s.weights);
  const constraints = useSchedulerStore((s) => s.constraints);
  const showToast = useSchedulerStore((s) => s.showToast);
  const [copyFmt, setCopyFmt] = useState<CopyFormat>('comma');

  const schoolMeta = useMemo(() => getDatasetSchoolMeta(dataset), [dataset]);
  const sortCriteria = useMemo(() => getSortCriteria(schoolMeta), [schoolMeta]);

  const schedule = results[currentIdx];
  if (!schedule) {
    return <p className="text-[var(--muted-foreground)]">Chưa có phương án để phân tích.</p>;
  }

  const { pros, warnings } = analyzeSchedule(schedule, schoolMeta);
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

      {/* Why this score? */}
      <div className="space-y-2.5 pt-4 border-t border-[var(--border)]">
        <div className="flex items-center justify-between gap-2">
          <h3 className="font-semibold">Vì sao được {schedule.score} điểm?</h3>
          <button
            type="button"
            onClick={onOpenTuneWeights}
            className="text-[var(--link)] hover:underline cursor-pointer text-[13px] shrink-0"
          >
            Chỉnh điều bạn coi trọng
          </button>
        </div>
        {(() => {
          const hasSoftMat = hasSoftMatrixCells(constraints.timeMatrix);
          const sumW = sortCriteria.reduce((acc, c) => acc + Math.max(0, Number(weights[c.key] || 0)), 0);
          const losses = sortCriteria.map((c) => {
            const w = Math.max(0, Number(weights[c.key] || 0));
            const val = schedule.breakdown[c.key] ?? 50;
            const lost = sumW > 0 ? (w * (100 - val)) / sumW : 0;
            return { c, w, lost };
          })
            .filter((item) => {
              if (item.w <= 0 || item.lost < 1) return false;
              if (item.c.key === 'timeMatrix' && !hasSoftMat) return false;
              if (item.c.key === 'friendMatch' && schedule.metrics.friendTotal === 0) return false;
              return true;
            })
            .sort((a, b) => b.lost - a.lost);

          const ignored = sortCriteria.filter((c) => Number(weights[c.key] || 0) === 0);
          const fixable = new Set(['noOrphanDays', 'sleepIn', 'minGaps', 'finishEarly', 'lunchBreak', 'noMarathon', 'timeMatrix']);

          return (
            <div className="space-y-2 tabular-nums">
              {losses.length === 0 ? (
                <p className="text-[13px] text-[var(--success)] m-0">Lịch này gần như đạt điểm tối đa theo ưu tiên của bạn.</p>
              ) : (
                <ul className="list-none m-0 p-0 space-y-1.5">
                  {losses.map(({ c, lost }) => (
                    <li
                      key={c.key}
                      className="flex items-center justify-between gap-2 rounded-lg border border-[var(--border)] bg-[var(--background)] px-2.5 py-2 text-[13px]"
                    >
                      <div className="min-w-0">
                        <span className="font-semibold text-[var(--warning)]">−{Math.round(lost)} điểm</span>
                        <span className="text-[var(--muted-foreground)]"> · </span>
                        <span className="font-medium">{c.label}</span>
                        <span className="text-[var(--muted-foreground)]"> · {c.measure(schedule.metrics, constraints)}</span>
                      </div>
                      {onFixIssueKind && fixable.has(c.key) && (
                        <button
                          type="button"
                          onClick={() => onFixIssueKind(c.key)}
                          className="text-xs font-semibold text-[var(--link)] hover:underline cursor-pointer shrink-0"
                        >
                          Sửa
                        </button>
                      )}
                    </li>
                  ))}
                </ul>
              )}
              {ignored.length > 0 && (
                <p className="m-0 pt-1 text-xs text-[var(--muted-foreground)]">
                  Không tính: {ignored.map((c) => c.label).join(', ')} (bạn để Kệ)
                </p>
              )}
            </div>
          );
        })()}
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
