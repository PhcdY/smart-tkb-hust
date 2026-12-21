import { CheckCircle2, X } from 'lucide-react';
import { useSchedulerStore } from '../store/useSchedulerStore';

export function Toast() {
  const toast = useSchedulerStore((s) => s.toast);
  const undo = useSchedulerStore((s) => s.undo);
  const dismissToast = useSchedulerStore((s) => s.dismissToast);

  return (
    <div aria-live="polite" className="fixed bottom-6 left-1/2 z-[60] pointer-events-none" style={{ transform: 'translateX(-50%)' }}>
      {toast && (
        <div
          key={toast.id}
          className="toast-in pointer-events-auto max-w-[min(560px,calc(100vw-32px))] flex items-center gap-3 pl-4 pr-2 py-2.5 rounded-2xl bg-[#1b2030] text-white shadow-[var(--shadow-pop)] text-sm"
        >
          <CheckCircle2 size={18} className="text-[#6ee7a8] shrink-0" />
          <span className="min-w-0 break-words">{toast.message}</span>
          {toast.action && (
            <button
              type="button"
              onClick={() => {
                toast.action?.onClick();
                dismissToast();
              }}
              className="shrink-0 h-8 px-3 rounded-lg font-semibold text-white bg-white/15 hover:bg-white/25 cursor-pointer"
            >
              {toast.action.label}
            </button>
          )}
          {toast.canUndo && (
            <button
              type="button"
              onClick={undo}
              className="shrink-0 h-8 px-3 rounded-lg font-semibold text-[#b7c0ff] hover:bg-white/10 cursor-pointer"
            >
              Hoàn tác
            </button>
          )}
          <button
            type="button"
            onClick={dismissToast}
            aria-label="Đóng thông báo"
            className="shrink-0 w-8 h-8 rounded-lg flex items-center justify-center text-white/70 hover:bg-white/10 cursor-pointer"
          >
            <X size={16} />
          </button>
        </div>
      )}
    </div>
  );
}
