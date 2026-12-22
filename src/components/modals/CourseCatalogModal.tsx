import { useMemo, useState } from 'react';
import { Check, ChevronDown, Plus, Search, X } from 'lucide-react';
import { useSchedulerStore } from '../../store/useSchedulerStore';
import { formatMinutes, normalizeVi } from '../../core/parser/weekTimeParser';
import type { ScheduleUnit } from '../../core/types';
import { dayShort } from '../uiHelpers';
import { useEscapeKey } from '../useEscapeKey';

interface CourseCatalogModalProps {
  open: boolean;
  onClose: () => void;
}

type SortKey = 'code' | 'mostClasses' | 'fewestClasses' | 'credits';

function formatCapacity(u: ScheduleUnit): string {
  if (u.maxEnroll <= 0) return '';
  if (u.enrolled > 0) return `${u.enrolled}/${u.maxEnroll}`;
  return `Sĩ số ${u.maxEnroll}`;
}

export function CourseCatalogModal({ open, onClose }: CourseCatalogModalProps) {
  const dataset = useSchedulerStore((s) => s.dataset);
  const selectedCourses = useSchedulerStore((s) => s.selectedCourses);
  const addCourse = useSchedulerStore((s) => s.addCourse);
  const removeCourse = useSchedulerStore((s) => s.removeCourse);

  const [query, setQuery] = useState('');
  const [programFilter, setProgramFilter] = useState<string>('ALL');
  const [sortBy, setSortBy] = useState<SortKey>('code');
  const [expandedCode, setExpandedCode] = useState<string | null>(null);

  useEscapeKey(open, onClose);

  const programs = useMemo(() => {
    const list = dataset?.programs || [];
    if (list.length <= 1 && list[0] === 'CHUNG') return [];
    return list;
  }, [dataset?.programs]);

  const filtered = useMemo(() => {
    if (!dataset) return [];
    const norm = normalizeVi(query);
    const items = dataset.courseList.filter((item) => {
      const info = dataset.courses[item.code];
      if (!info) return false;
      if (programFilter !== 'ALL') {
        const hasProg = [...info.mainUnits, ...info.labUnits].some((u) => u.program === programFilter);
        if (!hasProg) return false;
      }
      if (!norm) return true;
      if (item.nameNorm.includes(norm)) return true;
      return [...info.mainUnits, ...info.labUnits].some((u) =>
        normalizeVi(`${u.primaryClassId} ${u.lecturer} ${u.note}`).includes(norm)
      );
    });

    items.sort((a, b) => {
      if (sortBy === 'mostClasses') return b.mainCount - a.mainCount || a.code.localeCompare(b.code);
      if (sortBy === 'fewestClasses') return a.mainCount - b.mainCount || a.code.localeCompare(b.code);
      if (sortBy === 'credits') return b.credits - a.credits || a.code.localeCompare(b.code);
      return a.code.localeCompare(b.code);
    });
    return items;
  }, [dataset, query, programFilter, sortBy]);

  if (!open) return null;

  const totalCredits = selectedCourses.reduce((sum, code) => sum + (dataset?.courses[code]?.credits || 0), 0);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Danh sách toàn bộ học phần"
      className="fixed inset-0 z-50 modal-backdrop flex items-center justify-center p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-4xl rounded-2xl border border-[var(--border)] bg-[var(--card)] shadow-2xl overflow-hidden flex flex-col max-h-[90vh]">
        {/* Header */}
        <div className="px-5 py-4 border-b border-[var(--border)] flex items-center justify-between gap-3">
          <div className="min-w-0">
            <h2 className="m-0 text-base font-bold truncate">
              Danh sách học phần ({filtered.length}/{dataset?.courseList.length ?? 0} môn)
            </h2>
            <p className="m-0 mt-0.5 text-xs text-[var(--muted-foreground)] truncate">
              Xem số lượng lớp và chi tiết từng lớp trước khi thêm vào xếp lịch
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng"
            className="btn btn-ghost btn-icon w-9 h-9 shrink-0"
          >
            <X size={18} />
          </button>
        </div>

        {/* Filter bar */}
        <div className="px-5 py-3 border-b border-[var(--border)] bg-[var(--background)]/60 space-y-2.5">
          <div className="flex flex-wrap gap-2">
            <label className="relative flex-1 min-w-[220px] flex items-center">
              <Search size={16} className="absolute left-3 text-[var(--muted-foreground)] pointer-events-none" />
              <input
                type="text"
                autoFocus
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Tìm theo mã môn, tên môn, giảng viên, đối tượng…"
                className="field h-9 pl-9 pr-3 text-sm"
              />
            </label>
            <select
              aria-label="Sắp xếp danh sách học phần"
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as SortKey)}
              className="field h-9 w-[180px] text-sm"
            >
              <option value="code">Mã học phần (A–Z)</option>
              <option value="mostClasses">Nhiều lớp nhất</option>
              <option value="fewestClasses">Ít lớp nhất</option>
              <option value="credits">Số tín chỉ</option>
            </select>
          </div>

          {programs.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {[{ key: 'ALL', label: 'Tất cả' }, ...programs.map((p) => ({ key: p, label: p }))].map(({ key, label }) => {
                const active = programFilter === key;
                return (
                  <button
                    key={key}
                    type="button"
                    aria-pressed={active}
                    onClick={() => setProgramFilter(key)}
                    className={`h-7 px-2.5 rounded-full border text-xs cursor-pointer transition ${
                      active
                        ? 'border-[var(--primary)] bg-[var(--primary)] text-[var(--primary-foreground)] font-medium'
                        : 'border-[var(--border-strong)] bg-[var(--card)] text-[var(--foreground)] hover:bg-[var(--secondary)]'
                    }`}
                  >
                    {label}
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* List */}
        <div className="flex-1 overflow-y-auto divide-y divide-[var(--border)]">
          {filtered.length === 0 ? (
            <div className="py-12 text-center text-sm text-[var(--muted-foreground)]">
              Không tìm thấy học phần nào phù hợp.
            </div>
          ) : (
            filtered.slice(0, 200).map((item) => {
              const info = dataset?.courses[item.code];
              if (!info) return null;
              const isSelected = selectedCourses.includes(item.code);
              const isExpanded = expandedCode === item.code;
              const visibleUnits =
                programFilter === 'ALL'
                  ? info.mainUnits
                  : info.mainUnits.filter((u) => u.program === programFilter);
              const classBadgeTone =
                item.mainCount <= 2 ? 'chip-warning' : item.mainCount >= 10 ? 'chip-success' : 'chip-neutral';

              return (
                <div key={item.code} className="bg-[var(--card)]">
                  <div className="px-5 py-3 flex flex-wrap sm:flex-nowrap items-center justify-between gap-3 hover:bg-[var(--secondary)]/40 transition">
                    <div className="flex-1 min-w-[200px]">
                      <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                        <b className="text-sm text-[var(--foreground)]">{item.code}</b>
                        <span className="text-sm text-[var(--foreground)]">{item.name}</span>
                      </div>
                      <div className="mt-1 flex flex-wrap items-center gap-1.5 text-xs tabular-nums">
                        <span className="text-[var(--muted-foreground)]">{item.credits} TC</span>
                        <span className={`chip ${classBadgeTone}`}>
                          {programFilter === 'ALL' ? `${item.mainCount} lớp` : `${visibleUnits.length}/${item.mainCount} lớp`}
                        </span>
                        {item.hasLabTrack && <span className="chip chip-primary">+ {item.labCount} TN/TH</span>}
                        {info.hasLinkedClasses && <span className="chip chip-neutral">Có lớp kèm</span>}
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0 ml-auto">
                      <button
                        type="button"
                        onClick={() => setExpandedCode(isExpanded ? null : item.code)}
                        aria-expanded={isExpanded}
                        className="btn btn-secondary h-8 px-2.5 text-xs"
                      >
                        Xem lớp
                        <ChevronDown size={14} className={`transition-transform ${isExpanded ? 'rotate-180' : ''}`} />
                      </button>
                      <button
                        type="button"
                        onClick={() => (isSelected ? removeCourse(item.code) : addCourse(item.code))}
                        className={`btn h-8 px-3 text-xs min-w-[92px] ${isSelected ? 'border border-[var(--primary)] bg-[var(--primary-soft)] text-[var(--primary)] font-semibold' : 'btn-primary'}`}
                      >
                        {isSelected ? (
                          <>
                            <Check size={14} strokeWidth={2.5} />
                            Đã chọn
                          </>
                        ) : (
                          <>
                            <Plus size={14} strokeWidth={2.5} />
                            Chọn
                          </>
                        )}
                      </button>
                    </div>
                  </div>

                  {isExpanded && (
                    <div className="px-5 pb-3.5 pt-1 bg-[var(--background)]/70 border-t border-[var(--border)]">
                      <div className="max-h-60 overflow-y-auto rounded-lg border border-[var(--border)] bg-[var(--card)] divide-y divide-[var(--border)] text-xs">
                        {(visibleUnits.length > 0 ? visibleUnits : info.mainUnits).map((u) => {
                          const cap = formatCapacity(u);
                          const isOnline = u.sessions.some((s) => /online|zoom|lms|team/i.test(s.room));
                          return (
                            <div key={u.unitId} className="px-3 py-2 flex flex-wrap items-center justify-between gap-2">
                              <div className="min-w-0 flex-1 space-y-0.5">
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <b className="font-mono text-[var(--foreground)]">{u.primaryClassId}</b>
                                  {u.linkedClassId && (
                                    <span className="chip chip-neutral text-[11px] py-0">{u.primaryType}</span>
                                  )}
                                  {u.program && u.program !== 'CHUNG' && (
                                    <span className="chip chip-primary text-[11px] py-0">{u.program}</span>
                                  )}
                                  {isOnline && (
                                    <span className="chip chip-warning text-[11px] py-0">Online</span>
                                  )}
                                  {cap && (
                                    <span className="text-[11px] text-[var(--muted-foreground)] tabular-nums">{cap}</span>
                                  )}
                                </div>
                                <div className="text-[var(--muted-foreground)] tabular-nums flex flex-wrap gap-x-2">
                                  {u.sessions.map((s, idx) => (
                                    <span key={idx}>
                                      {dayShort(s.day)} {formatMinutes(s.startMin)}–{formatMinutes(s.endMin)}
                                      {s.room ? ` (${s.room})` : ''}
                                      {s.weeksLabel ? ` · T${s.weeksLabel}` : ''}
                                    </span>
                                  ))}
                                </div>
                                {(u.lecturer || u.note) && (
                                  <div className="text-[11px] text-[var(--muted-foreground)] line-clamp-1">
                                    {[u.lecturer, u.note].filter(Boolean).join(' · ')}
                                  </div>
                                )}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </div>
              );
            })
          )}
          {filtered.length > 200 && (
            <div className="px-5 py-3 text-center text-xs text-[var(--muted-foreground)]">
              Đang hiện 200/{filtered.length} môn đầu tiên. Gõ tìm kiếm để lọc nhanh hơn.
            </div>
          )}
        </div>

        {/* Sticky footer */}
        <div className="px-5 py-3 border-t border-[var(--border)] bg-[var(--background)]/70 flex items-center justify-between gap-3 text-sm">
          <span className="tabular-nums text-[var(--muted-foreground)]">
            Đã chọn <b className="text-[var(--foreground)]">{selectedCourses.length}</b> môn ·{' '}
            <b className="text-[var(--foreground)]">{totalCredits}</b> tín chỉ
          </span>
          <button type="button" onClick={onClose} className="btn btn-primary h-9 px-5 text-sm">
            Xong
          </button>
        </div>
      </div>
    </div>
  );
}
