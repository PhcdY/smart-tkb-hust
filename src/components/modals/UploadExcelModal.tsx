import { useRef, useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { useSchedulerStore } from '../../store/useSchedulerStore';
import { extractExcelPreview, parseRowsToDataset } from '../../core/parser/excelParser';
import type { ColumnMapping } from '../../core/types';
import { useEscapeKey } from '../useEscapeKey';

interface UploadExcelModalProps {
  open: boolean;
  onClose: () => void;
}

const MAPPING_FIELDS: Array<{ key: keyof ColumnMapping; label: string; required?: boolean }> = [
  { key: 'courseCode', label: 'Mã học phần', required: true },
  { key: 'courseName', label: 'Tên học phần' },
  { key: 'classId', label: 'Mã lớp đăng ký', required: true },
  { key: 'linkedClassId', label: 'Mã lớp kèm (LT/BT)' },
  { key: 'classType', label: 'Loại lớp (LT/BT/TN)' },
  { key: 'day', label: 'Thứ trong tuần', required: true },
  { key: 'timeRange', label: 'Khung giờ học', required: true },
  { key: 'room', label: 'Phòng học' },
  { key: 'weeks', label: 'Tuần học' },
  { key: 'credits', label: 'Tín chỉ / Khối lượng' },
  { key: 'program', label: 'Hệ / CTĐT' },
];

export function UploadExcelModal({ open, onClose }: UploadExcelModalProps) {
  const dataset = useSchedulerStore((s) => s.dataset);
  const loadDefaultDataset = useSchedulerStore((s) => s.loadDefaultDataset);
  const setCustomDataset = useSchedulerStore((s) => s.setCustomDataset);

  const [multiOpen, setMultiOpen] = useState(false);
  const [error, setError] = useState('');
  const [pendingFile, setPendingFile] = useState<{
    name: string;
    rows: unknown[][];
    headerRowIndex: number;
    headers: string[];
    mapping: ColumnMapping;
  } | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEscapeKey(open, onClose);

  if (!open) return null;

  const handleFile = async (file: File) => {
    setError('');
    try {
      const buf = await file.arrayBuffer();
      const preview = extractExcelPreview(buf);
      if (preview.headers.length === 0) {
        setError('Không đọc được dòng tiêu đề trong file Excel.');
        return;
      }

      // If HUST standard columns are clearly detected and user didn't open manual mapping, parse directly
      const isDirectHust =
        preview.guessedMapping.courseCode &&
        preview.guessedMapping.classId &&
        preview.guessedMapping.day &&
        (preview.guessedMapping.timeRange || preview.guessedMapping.startPeriod);

      if (isDirectHust && !multiOpen) {
        const ds = parseRowsToDataset(preview.rows, {
          schoolId: 'hust',
          title: file.name.replace(/\.(xlsx|xls|csv)$/i, ''),
          mapping: preview.guessedMapping,
          headerRowIndex: preview.headerRowIndex,
        });
        if (ds.courseList.length === 0) {
          setError('Không tìm thấy lớp học hợp lệ trong file.');
          return;
        }
        setCustomDataset(ds);
        onClose();
        return;
      }

      // Otherwise open column mapper so user can verify/map columns (multi-school prep)
      setMultiOpen(true);
      setPendingFile({
        name: file.name,
        rows: preview.rows,
        headerRowIndex: preview.headerRowIndex,
        headers: preview.headers,
        mapping: preview.guessedMapping,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không đọc được file Excel.');
    }
  };

  const applyMappedImport = () => {
    if (!pendingFile) return;
    setError('');
    try {
      const ds = parseRowsToDataset(pendingFile.rows, {
        schoolId: 'custom',
        title: pendingFile.name.replace(/\.(xlsx|xls|csv)$/i, ''),
        mapping: pendingFile.mapping,
        headerRowIndex: pendingFile.headerRowIndex,
      });
      if (ds.courseList.length === 0) {
        setError('Chưa trích xuất được lớp học nào. Hãy kiểm tra lại cột Mã học phần, Mã lớp, Thứ, Giờ học.');
        return;
      }
      setCustomDataset(ds);
      setPendingFile(null);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Lỗi khi đọc dữ liệu.');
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
      <div className="w-full max-w-lg rounded-xl border border-[var(--border)] bg-[var(--card)] shadow-2xl overflow-hidden flex flex-col max-h-[88vh]">
        <div className="px-5 py-3.5 border-b border-[var(--border)] flex items-center justify-between">
          <h2 className="text-sm font-semibold">Tải file Excel thời khóa biểu</h2>
          <button
            type="button"
            onClick={onClose}
            className="text-xs text-[var(--muted-foreground)] hover:text-[var(--foreground)] cursor-pointer"
          >
            Đóng
          </button>
        </div>

        <div className="p-5 overflow-y-auto space-y-4 text-xs">
          {/* Built-in HUST option */}
          <div className="p-3.5 rounded-lg border border-[var(--primary)] bg-[var(--secondary)]/50 flex items-center justify-between gap-3">
            <div>
              <div className="font-semibold text-[var(--foreground)]">HUST · Kỳ 20242 (Có sẵn)</div>
              <div className="text-[var(--muted-foreground)] tabular-nums">
                Dữ liệu từ TKB.xlsx · {dataset?.schoolId === 'hust' ? `${dataset.courseList.length} học phần` : 'Sẵn sàng nạp lại'}
              </div>
            </div>
            {dataset?.schoolId === 'hust' ? (
              <span className="text-xs font-medium text-[var(--primary)] shrink-0">Đang dùng</span>
            ) : (
              <button
                type="button"
                onClick={() => {
                  loadDefaultDataset();
                  onClose();
                }}
                className="px-3 py-1 rounded-md border border-[var(--border)] bg-[var(--card)] hover:bg-[var(--secondary)] font-medium cursor-pointer shrink-0"
              >
                Dùng lại
              </button>
            )}
          </div>

          {/* Dropzone / file picker */}
          <div
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => {
              e.preventDefault();
              const f = e.dataTransfer.files?.[0];
              if (f) handleFile(f);
            }}
            className="p-6 rounded-lg border border-dashed border-[var(--border)] bg-[var(--background)] text-center space-y-2"
          >
            <p className="font-medium text-[var(--foreground)]">Tải lên file TKB dự kiến mới</p>
            <p className="text-[var(--muted-foreground)]">Kéo thả hoặc chọn file .xlsx, .xls, .csv từ máy</p>
            <input
              ref={inputRef}
              type="file"
              accept=".xlsx,.xls,.csv"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) handleFile(f);
              }}
            />
            <button
              type="button"
              onClick={() => inputRef.current?.click()}
              className="mt-1 px-3.5 py-1.5 rounded-md border border-[var(--border)] bg-[var(--card)] hover:bg-[var(--secondary)] font-medium cursor-pointer"
            >
              Chọn file từ máy
            </button>
          </div>

          {error && <p className="text-[var(--error)]">{error}</p>}

          {/* Collapsed Multi-school Adapter prep */}
          <div className="pt-3 border-t border-[var(--border)]">
            <button
              type="button"
              onClick={() => setMultiOpen((v) => !v)}
              className="w-full flex items-center justify-between text-xs font-medium text-[var(--muted-foreground)] hover:text-[var(--foreground)] cursor-pointer py-1"
            >
              <span>Dùng file Excel của trường khác? (Chuẩn bị cho bản mở rộng)</span>
              <ChevronDown
                size={14}
                strokeWidth={2}
                className={`transition-transform ${multiOpen ? 'rotate-180' : ''}`}
              />
            </button>

            {multiOpen && (
              <div className="mt-3 space-y-3">
                {pendingFile ? (
                  <>
                    <p className="text-[var(--muted-foreground)]">
                      Ánh xạ cột cho file <strong className="text-[var(--foreground)]">{pendingFile.name}</strong>:
                    </p>
                    <div className="rounded-lg border border-[var(--border)] divide-y divide-[var(--border)] overflow-hidden">
                      {MAPPING_FIELDS.map((f) => (
                        <div key={f.key} className="px-3 py-2 flex items-center justify-between gap-2 bg-[var(--background)]">
                          <span>
                            {f.label}
                            {f.required && <span className="text-[var(--error)]"> *</span>}
                          </span>
                          <select
                            value={pendingFile.mapping[f.key]}
                            onChange={(e) =>
                              setPendingFile({
                                ...pendingFile,
                                mapping: { ...pendingFile.mapping, [f.key]: e.target.value },
                              })
                            }
                            className="max-w-[180px] px-2 py-1 rounded border border-[var(--border)] bg-[var(--card)] text-xs text-[var(--foreground)]"
                          >
                            <option value="">(Không có)</option>
                            {pendingFile.headers.map((h) => (
                              <option key={h} value={h}>
                                {h}
                              </option>
                            ))}
                          </select>
                        </div>
                      ))}
                    </div>
                    <button
                      type="button"
                      onClick={applyMappedImport}
                      className="w-full py-2 rounded-md bg-[var(--primary)] text-[var(--primary-foreground)] font-medium cursor-pointer hover:opacity-90"
                    >
                      Đọc dữ liệu theo cấu hình này
                    </button>
                  </>
                ) : (
                  <>
                    <p className="text-[var(--muted-foreground)]">
                      Core đã chuẩn bị sẵn tầng Adapter chuyển đổi cột. Khi tải file Excel có cấu trúc khác HUST, bảng ánh xạ cột sẽ hiện ra tại đây.
                    </p>
                    <div className="rounded-lg border border-[var(--border)] divide-y divide-[var(--border)] overflow-hidden">
                      <div className="px-3 py-2 flex items-center justify-between gap-2 bg-[var(--background)]">
                        <span>Mã học phần</span>
                        <span className="font-mono text-[var(--muted-foreground)]">Mã_HP / MaHP</span>
                      </div>
                      <div className="px-3 py-2 flex items-center justify-between gap-2 bg-[var(--background)]">
                        <span>Mã lớp / Mã lớp kèm</span>
                        <span className="font-mono text-[var(--muted-foreground)]">Mã_lớp / Mã_lớp_kèm</span>
                      </div>
                      <div className="px-3 py-2 flex items-center justify-between gap-2 bg-[var(--background)]">
                        <span>Thứ &amp; Khung giờ</span>
                        <span className="font-mono text-[var(--muted-foreground)]">Thứ / Thời_gian</span>
                      </div>
                    </div>
                  </>
                )}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
