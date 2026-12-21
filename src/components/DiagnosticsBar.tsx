import { AlertTriangle, Info, Wrench } from 'lucide-react';
import type { Issue } from '../core/assistant/diagnostics';

interface DiagnosticsBarProps {
  issues: Issue[];
  onFixIssue: (issue: Issue) => void;
}

export function DiagnosticsBar({ issues, onFixIssue }: DiagnosticsBarProps) {
  if (issues.length === 0) return null;

  return (
    <section
      aria-label="Lịch này có thể tốt hơn"
      className="card px-4 py-3 space-y-2 border-[var(--warning)]/30 bg-[var(--warning-soft)]/35"
    >
      <div className="text-[13px] font-semibold flex items-center gap-1.5 text-[var(--foreground)]">
        <Wrench size={14} className="text-[var(--warning)]" aria-hidden="true" />
        Lịch này có thể tốt hơn
      </div>
      <ul className="list-none m-0 p-0 space-y-1.5">
        {issues.map((issue, idx) => (
          <li
            key={`${issue.kind}-${idx}`}
            className="flex flex-wrap sm:flex-nowrap items-center justify-between gap-2 text-[13px] rounded-lg bg-[var(--card)] border border-[var(--border)] px-3 py-2"
          >
            <div className="flex items-start gap-2 min-w-0">
              {issue.severity === 'warn' ? (
                <AlertTriangle size={15} className="text-[var(--warning)] shrink-0 mt-0.5" aria-hidden="true" />
              ) : (
                <Info size={15} className="text-[var(--muted-foreground)] shrink-0 mt-0.5" aria-hidden="true" />
              )}
              <div className="min-w-0">
                <span className="font-semibold text-[var(--foreground)]">{issue.title}</span>
                <span className="hidden sm:inline text-[var(--muted-foreground)]"> · {issue.detail}</span>
              </div>
            </div>
            <button
              type="button"
              onClick={() => onFixIssue(issue)}
              className="btn btn-secondary h-8 px-3 text-xs font-semibold shrink-0 ml-auto"
            >
              Xem cách sửa
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
