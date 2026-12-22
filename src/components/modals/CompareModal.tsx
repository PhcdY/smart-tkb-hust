import { useSchedulerStore } from '../../store/useSchedulerStore';
import { formatMinutes } from '../../core/parser/weekTimeParser';
import { getDatasetSchoolMeta } from '../../core/schoolMeta';
import { useEscapeKey } from '../useEscapeKey';

interface CompareModalProps {
  open: boolean;
  onClose: () => void;
}

export function CompareModal({ open, onClose }: CompareModalProps) {
  const dataset = useSchedulerStore((s) => s.dataset);
  const bookmarks = useSchedulerStore((s) => s.bookmarks);
  const viewBookmark = useSchedulerStore((s) => s.viewBookmark);
  const removeBookmark = useSchedulerStore((s) => s.removeBookmark);
  const schoolMeta = getDatasetSchoolMeta(dataset);

  useEscapeKey(open, onClose);

  if (!open) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      className="fixed inset-0 z-50 modal-backdrop flex items-center justify-center p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-3xl rounded-xl border border-[var(--border)] bg-[var(--card)] shadow-2xl overflow-hidden flex flex-col max-h-[88vh]">
        <div className="px-5 py-3.5 border-b border-[var(--border)] flex items-center justify-between">
          <h2 className="text-sm font-semibold">So sánh các phương án đã lưu</h2>
          <button
            type="button"
            onClick={onClose}
            className="text-xs text-[var(--muted-foreground)] hover:text-[var(--foreground)] cursor-pointer"
          >
            Đóng
          </button>
        </div>

        <div className="p-5 overflow-auto text-xs">
          {bookmarks.length === 0 ? (
            <div className="py-10 text-center text-[var(--muted-foreground)]">
              Chưa có phương án nào được lưu. Ở màn "2. Xem lịch", bấm nút "Lưu" để thêm vào bảng so sánh.
            </div>
          ) : (
            <table className="w-full text-left border-collapse tabular-nums min-w-[520px]">
              <thead>
                <tr className="border-b border-[var(--border)] text-[var(--muted-foreground)]">
                  <th className="py-2 pr-3 font-medium">Tiêu chí</th>
                  {bookmarks.map((bm, i) => (
                    <th key={bm.id} className="py-2 px-3 font-semibold text-[var(--foreground)]">
                      <div>Phương án lưu #{i + 1}</div>
                      <div className="font-normal text-[var(--muted-foreground)]">{bm.label}</div>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border)]">
                <tr>
                  <td className="py-2.5 pr-3 text-[var(--muted-foreground)]">Điểm tổng</td>
                  {bookmarks.map((bm) => (
                    <td key={bm.id} className="py-2.5 px-3 font-semibold">
                      {bm.schedule.score} / 100
                    </td>
                  ))}
                </tr>
                <tr>
                  <td className="py-2.5 pr-3 text-[var(--muted-foreground)]">Số ngày đi học</td>
                  {bookmarks.map((bm) => (
                    <td key={bm.id} className="py-2.5 px-3">
                      {bm.schedule.metrics.days} ngày (
                      {bm.schedule.metrics.activeDays.map((d) => (d === 8 ? 'CN' : `T${d}`)).join(', ')})
                    </td>
                  ))}
                </tr>
                <tr>
                  <td className="py-2.5 pr-3 text-[var(--muted-foreground)]">Số buổi {schoolMeta.earlySlotLabel}</td>
                  {bookmarks.map((bm) => (
                    <td key={bm.id} className="py-2.5 px-3">
                      {bm.schedule.metrics.kip1Count} buổi
                    </td>
                  ))}
                </tr>
                <tr>
                  <td className="py-2.5 pr-3 text-[var(--muted-foreground)]">Giờ về muộn nhất</td>
                  {bookmarks.map((bm) => (
                    <td key={bm.id} className="py-2.5 px-3 font-mono">
                      {formatMinutes(bm.schedule.metrics.latestEndMin)}
                    </td>
                  ))}
                </tr>
                <tr>
                  <td className="py-2.5 pr-3 text-[var(--muted-foreground)]">Giờ trống chờ</td>
                  {bookmarks.map((bm) => (
                    <td key={bm.id} className="py-2.5 px-3 font-mono">
                      {(bm.schedule.metrics.totalGapMin / 60).toFixed(1)}h
                    </td>
                  ))}
                </tr>
                <tr>
                  <td className="py-2.5 pr-3 text-[var(--muted-foreground)]">Nghỉ trưa</td>
                  {bookmarks.map((bm) => (
                    <td key={bm.id} className="py-2.5 px-3">
                      {bm.schedule.metrics.hasLunchIssue ? 'Sát giờ trưa' : 'Đủ nghỉ trưa'}
                    </td>
                  ))}
                </tr>
                <tr>
                  <td className="py-2.5 pr-3 text-[var(--muted-foreground)]">Đổi tòa liền kề</td>
                  {bookmarks.map((bm) => (
                    <td key={bm.id} className="py-2.5 px-3">
                      {bm.schedule.metrics.buildingSwitches} lần
                    </td>
                  ))}
                </tr>
                <tr>
                  <td className="py-2.5 pr-3 text-[var(--muted-foreground)]">Số mã lớp</td>
                  {bookmarks.map((bm) => (
                    <td key={bm.id} className="py-2.5 px-3">
                      {bm.schedule.metrics.allClassIds.length} mã
                    </td>
                  ))}
                </tr>
                <tr>
                  <td />
                  {bookmarks.map((bm) => (
                    <td key={bm.id} className="py-3 px-3">
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            viewBookmark(bm);
                            onClose();
                          }}
                          className="px-3 py-1.5 rounded-md border border-[var(--border)] bg-[var(--background)] hover:bg-[var(--secondary)] font-medium cursor-pointer"
                        >
                          Xem lịch này
                        </button>
                        <button
                          type="button"
                          onClick={() => removeBookmark(bm.id)}
                          className="text-[var(--muted-foreground)] hover:text-[var(--error)] cursor-pointer"
                        >
                          Xóa
                        </button>
                      </div>
                    </td>
                  ))}
                </tr>
              </tbody>
            </table>
          )}
        </div>
      </div>
    </div>
  );
}
