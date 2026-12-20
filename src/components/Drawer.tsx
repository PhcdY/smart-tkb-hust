import { useEffect } from 'react';
import { X } from 'lucide-react';

interface DrawerProps {
  open: boolean;
  title: string;
  subtitle?: string;
  onClose: () => void;
  footer?: React.ReactNode;
  children: React.ReactNode;
}

export function Drawer({ open, title, subtitle, onClose, footer, children }: DrawerProps) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  return (
    <>
      {open && (
        <div
          className="fixed inset-0 z-40 modal-backdrop"
          onClick={onClose}
          aria-hidden="true"
        />
      )}
      <aside
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className={`drawer-panel ${open ? 'is-open' : ''} fixed top-0 right-0 z-50 h-full w-full max-w-md border-l border-[var(--border)] bg-[var(--card)] shadow-[var(--shadow-pop)] flex flex-col`}
        aria-hidden={!open}
      >
        <div className="min-h-16 px-5 py-3 border-b border-[var(--border)] flex items-center justify-between gap-3 shrink-0">
          <div className="min-w-0">
            <h2 className="m-0 text-[17px] font-bold truncate">{title}</h2>
            {subtitle && <p className="m-0 text-[13px] text-[var(--muted-foreground)] truncate">{subtitle}</p>}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng"
            className="btn btn-ghost btn-icon shrink-0"
          >
            <X size={18} strokeWidth={2} />
          </button>
        </div>
        <div className="flex-1 overflow-y-auto p-5 text-sm">{children}</div>
        {footer && (
          <div className="px-5 py-4 border-t border-[var(--border)] bg-[var(--background)]/60 shrink-0">
            {footer}
          </div>
        )}
      </aside>
    </>
  );
}
