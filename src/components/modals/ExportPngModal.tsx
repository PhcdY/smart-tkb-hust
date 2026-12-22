import { useRef, useState } from 'react';
import { useSchedulerStore } from '../../store/useSchedulerStore';
import { exportScheduleToPng } from '../../core/export/pngExporter';
import { getSchoolTheme } from '../../core/theme/schoolThemes';
import { getDatasetSchoolMeta } from '../../core/schoolMeta';
import { useEscapeKey } from '../useEscapeKey';

interface ExportPngModalProps {
  open: boolean;
  onClose: () => void;
}

export function ExportPngModal({ open, onClose }: ExportPngModalProps) {
  const results = useSchedulerStore((s) => s.results);
  const currentIdx = useSchedulerStore((s) => s.currentIdx);
  const dataset = useSchedulerStore((s) => s.dataset);
  const showToast = useSchedulerStore((s) => s.showToast);

  const [theme, setTheme] = useState<'light' | 'dark' | 'custom'>('light');
  const [ratio, setRatio] = useState<'16:9' | '9:16'>('16:9');
  const [showRoom, setShowRoom] = useState(true);
  const [showWeeks, setShowWeeks] = useState(true);
  const [showClassId, setShowClassId] = useState(true);
  const [customBg, setCustomBg] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  useEscapeKey(open, onClose);

  if (!open) return null;
  const schedule = results[currentIdx];

  const handleDownload = async () => {
    if (!schedule) return;
    setExporting(true);
    try {
      const schoolTheme = getSchoolTheme(dataset?.schoolId, dataset?.themeColor);
      const schoolMeta = getDatasetSchoolMeta(dataset);
      const shortName = dataset?.schoolShortName || schoolTheme.shortName;
      const suffix = dataset?.semester ? `Kỳ ${dataset.semester}` : dataset?.title || '';
      await exportScheduleToPng(schedule, {
        theme,
        ratio,
        showRoom,
        showWeeks,
        showClassId,
        customBgDataUrl: customBg,
        title: suffix ? `Thời khóa biểu ${shortName} · ${suffix}` : `Thời khóa biểu ${shortName}`,
        brandColor: schoolTheme.light.brand,
        lunchWindow: schoolMeta.lunchWindow,
      });
      showToast('Đã tải ảnh thời khóa biểu PNG.');
      onClose();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Không xuất được ảnh PNG.');
    } finally {
      setExporting(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      className="fixed inset-0 z-50 modal-backdrop flex items-center justify-center p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-md rounded-xl border border-[var(--border)] bg-[var(--card)] shadow-2xl overflow-hidden">
        <div className="px-5 py-3.5 border-b border-[var(--border)] flex items-center justify-between">
          <h2 className="text-sm font-semibold">Xuất ảnh thời khóa biểu</h2>
          <button
            type="button"
            onClick={onClose}
            className="text-xs text-[var(--muted-foreground)] hover:text-[var(--foreground)] cursor-pointer"
          >
            Đóng
          </button>
        </div>

        <div className="p-5 space-y-4 text-xs">
          <div className="space-y-1.5">
            <span className="font-medium text-[var(--muted-foreground)] block">Giao diện ảnh</span>
            <div className="grid grid-cols-3 gap-1.5">
              {([
                ['light', 'Sáng'],
                ['dark', 'Tối'],
                ['custom', 'Ảnh nền riêng'],
              ] as const).map(([val, lbl]) => (
                <button
                  key={val}
                  type="button"
                  onClick={() => {
                    setTheme(val);
                    if (val === 'custom' && !customBg) fileRef.current?.click();
                  }}
                  className={`py-2 rounded-md border cursor-pointer ${
                    theme === val
                      ? 'border-[var(--primary)] bg-[var(--secondary)] font-medium'
                      : 'border-[var(--border)] bg-[var(--background)]'
                  }`}
                >
                  {lbl}
                </button>
              ))}
            </div>
            <input
              ref={fileRef}
              type="file"
              accept="image/*"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (!f) return;
                const reader = new FileReader();
                reader.onload = () => setCustomBg(String(reader.result));
                reader.readAsDataURL(f);
              }}
            />
            {theme === 'custom' && (
              <button
                type="button"
                onClick={() => fileRef.current?.click()}
                className="text-[var(--link)] hover:underline cursor-pointer"
              >
                {customBg ? 'Đổi ảnh nền khác' : 'Chọn ảnh nền từ máy'}
              </button>
            )}
          </div>

          <div className="space-y-1.5">
            <span className="font-medium text-[var(--muted-foreground)] block">Tỉ lệ</span>
            <div className="grid grid-cols-2 gap-1.5">
              {([
                ['16:9', 'Máy tính (16:9)'],
                ['9:16', 'Điện thoại (9:16)'],
              ] as const).map(([val, lbl]) => (
                <button
                  key={val}
                  type="button"
                  onClick={() => setRatio(val)}
                  className={`py-2 rounded-md border cursor-pointer ${
                    ratio === val
                      ? 'border-[var(--primary)] bg-[var(--secondary)] font-medium'
                      : 'border-[var(--border)] bg-[var(--background)]'
                  }`}
                >
                  {lbl}
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-2 pt-2 border-t border-[var(--border)]">
            <label className="flex items-center justify-between cursor-pointer">
              <span>Hiện phòng học</span>
              <input
                type="checkbox"
                checked={showRoom}
                onChange={(e) => setShowRoom(e.target.checked)}
                className="accent-[var(--primary)]"
              />
            </label>
            <label className="flex items-center justify-between cursor-pointer">
              <span>Hiện tuần học</span>
              <input
                type="checkbox"
                checked={showWeeks}
                onChange={(e) => setShowWeeks(e.target.checked)}
                className="accent-[var(--primary)]"
              />
            </label>
            <label className="flex items-center justify-between cursor-pointer">
              <span>Hiện mã lớp đăng ký</span>
              <input
                type="checkbox"
                checked={showClassId}
                onChange={(e) => setShowClassId(e.target.checked)}
                className="accent-[var(--primary)]"
              />
            </label>
          </div>
        </div>

        <div className="px-5 py-3 border-t border-[var(--border)] bg-[var(--background)]/50 flex justify-end gap-2 text-xs">
          <button
            type="button"
            onClick={onClose}
            className="px-3 py-1.5 rounded-md hover:bg-[var(--secondary)] cursor-pointer"
          >
            Hủy
          </button>
          <button
            type="button"
            disabled={!schedule || exporting}
            onClick={handleDownload}
            className="px-4 py-1.5 rounded-md bg-[var(--primary)] text-[var(--primary-foreground)] font-medium cursor-pointer hover:opacity-90 disabled:opacity-50"
          >
            {exporting ? 'Đang tạo ảnh...' : 'Tải ảnh PNG'}
          </button>
        </div>
      </div>
    </div>
  );
}
