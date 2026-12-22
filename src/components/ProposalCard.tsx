import { Eye, Check } from 'lucide-react';
import type { ActionProposal } from '../core/assistant/tools';

interface ProposalCardProps {
  proposal: ActionProposal;
  isPreviewing: boolean;
  onPreview: (proposal: ActionProposal) => void;
  onApply: (proposal: ActionProposal) => void;
}

export function ProposalCard({ proposal, isPreviewing, onPreview, onApply }: ProposalCardProps) {
  return (
    <div
      className={`rounded-xl border p-3 space-y-2 transition ${
        isPreviewing
          ? 'border-[var(--primary)] bg-[var(--primary-soft)]/50'
          : 'border-[var(--border)] bg-[var(--card)]'
      }`}
    >
      <div className="flex items-start justify-between gap-2">
        <div className="font-semibold text-[13.5px] leading-snug">{proposal.title}</div>
        {proposal.approximate && (
          <span className="chip chip-neutral text-[11px] shrink-0" title="Tìm nhanh, có thể chưa phải tốt nhất">
            gần đúng
          </span>
        )}
      </div>

      {proposal.diffLines.length > 0 && (
        <ul className="list-none m-0 p-0 space-y-0.5 text-[12.5px] leading-relaxed tabular-nums">
          {proposal.diffLines.map((line, i) => {
            const isGood =
              line.startsWith('Bỏ ') ||
              line.startsWith('Hết ') ||
              line.includes('bỏ ngày lẻ') ||
              line.includes('tốt hơn') ||
              line.includes('không học') ||
              line.includes('Bỏ hết buổi') ||
              line.includes('Đã đủ nghỉ trưa') ||
              line.includes('đủ nghỉ trưa');
            const isWarn = line.startsWith('Đổi ') || line.includes('thêm ') || line.includes('giảm ');
            return (
              <li
                key={i}
                className={
                  isGood
                    ? 'text-[var(--success)] font-medium'
                    : isWarn
                      ? 'text-[var(--warning)]'
                      : 'text-[var(--muted-foreground)]'
                }
              >
                {line}
              </li>
            );
          })}
        </ul>
      )}

      <div className="flex items-center gap-2 pt-1">
        <button
          type="button"
          onClick={() => onPreview(proposal)}
          className={`btn h-8 px-3 text-[13px] flex-1 ${
            isPreviewing ? 'btn-secondary border-[var(--primary)] text-[var(--primary)]' : 'btn-secondary'
          }`}
        >
          <Eye size={14} aria-hidden="true" />
          {isPreviewing ? 'Đang xem thử' : 'Xem thử'}
        </button>
        <button
          type="button"
          onClick={() => onApply(proposal)}
          className="btn btn-primary h-8 px-3 text-[13px] flex-1"
        >
          <Check size={14} aria-hidden="true" />
          Áp dụng
        </button>
      </div>
    </div>
  );
}
