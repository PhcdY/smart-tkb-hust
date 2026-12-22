import { useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, ArrowRight, BookOpen, CheckCircle2, ChevronDown, Eye, EyeOff, ListFilter, Loader2, Pin, PinOff, Search, X } from 'lucide-react';
import { useSchedulerStore } from '../store/useSchedulerStore';
import { normalizeVi, formatMinutes } from '../core/parser/weekTimeParser';
import { getSchoolTheme } from '../core/theme/schoolThemes';
import { getDatasetSchoolMeta } from '../core/schoolMeta';
import { courseColor, dayShort, formatCount, freeDaysLabel, scoreTone } from './uiHelpers';
import { SearchCoverage, SearchLimitSelect, SearchProgress } from './SearchStatus';
import { AdjustmentsBar } from './AdjustmentsBar';
import { TimeMatrixGrid } from './TimeMatrixGrid';
import { CourseCatalogModal } from './modals/CourseCatalogModal';

interface SetupViewProps {
  onOpenCourseDetail: (code: string) => void;
  onOpenUpload: () => void;
}

const MAX_CREDITS = 24;

function isTypingTarget(el: EventTarget | null): boolean {
  if (!(el instanceof HTMLElement)) return false;
  return el.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName);
}

export function SetupView({ onOpenCourseDetail, onOpenUpload }: SetupViewProps) {
  const dataset = useSchedulerStore((s) => s.dataset);
  const datasetLoading = useSchedulerStore((s) => s.datasetLoading);
  const datasetError = useSchedulerStore((s) => s.datasetError);
  const selectedCourses = useSchedulerStore((s) => s.selectedCourses);
  const pinnedClasses = useSchedulerStore((s) => s.pinnedClasses);
  const excludedClasses = useSchedulerStore((s) => s.excludedClasses);
  const includeLabCourses = useSchedulerStore((s) => s.includeLabCourses);
  const constraints = useSchedulerStore((s) => s.constraints);
  const courseCandidateCounts = useSchedulerStore((s) => s.courseCandidateCounts);
  const results = useSchedulerStore((s) => s.results);
  const totalFound = useSchedulerStore((s) => s.totalFound);
  const capped = useSchedulerStore((s) => s.capped);
  const pruned = useSchedulerStore((s) => s.pruned);
  const solving = useSchedulerStore((s) => s.solving);
  const resultsCount = useSchedulerStore((s) => s.results.length);
  const conflict = useSchedulerStore((s) => s.conflict);
  const addCourse = useSchedulerStore((s) => s.addCourse);
  const addCoursesBulk = useSchedulerStore((s) => s.addCoursesBulk);
  const removeCourse = useSchedulerStore((s) => s.removeCourse);
  const loadDemoCourses = useSchedulerStore((s) => s.loadDemoCourses);
  const toggleIncludeLab = useSchedulerStore((s) => s.toggleIncludeLab);
  const pinClass = useSchedulerStore((s) => s.pinClass);
  const unpinClass = useSchedulerStore((s) => s.unpinClass);
  const excludeClass = useSchedulerStore((s) => s.excludeClass);
  const restoreClass = useSchedulerStore((s) => s.restoreClass);
  const toggleProgram = useSchedulerStore((s) => s.toggleProgram);
  const updateConstraints = useSchedulerStore((s) => s.updateConstraints);
  const applyConflictFix = useSchedulerStore((s) => s.applyConflictFix);
  const setCurrentIdx = useSchedulerStore((s) => s.setCurrentIdx);
  const setStep = useSchedulerStore((s) => s.setStep);

  const [query, setQuery] = useState('');
  const [showDropdown, setShowDropdown] = useState(false);
  const [activeDropIdx, setActiveDropIdx] = useState(0);
  const [pasteOpen, setPasteOpen] = useState(false);
  const [pasteText, setPasteText] = useState('');
  const [pasteFeedback, setPasteFeedback] = useState('');
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [catalogOpen, setCatalogOpen] = useState(false);
  const [expandedCourses, setExpandedCourses] = useState<Record<string, boolean>>({});
  const [expandedShift, setExpandedShift] = useState<Record<string, 'all' | 'morning' | 'afternoon'>>({});
  const [expandedTrack, setExpandedTrack] = useState<Record<string, 'main' | 'lab'>>({});
  const [friendDraft, setFriendDraft] = useState('');
  const [excludeDraft, setExcludeDraft] = useState(constraints.excludeTerms.join(', '));

  const searchRef = useRef<HTMLInputElement>(null);

  // Press "/" anywhere to jump to the course search box.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === '/' && !isTypingTarget(e.target)) {
        e.preventDefault();
        searchRef.current?.focus();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const searchResults = useMemo(() => {
    if (!dataset) return [];
    const norm = normalizeVi(query);
    if (!norm) return dataset.courseList.slice(0, 12);
    return dataset.courseList.filter((item) => item.nameNorm.includes(norm)).slice(0, 12);
  }, [dataset, query]);

  const totalCredits = selectedCourses.reduce((sum, code) => sum + (dataset?.courses[code]?.credits || 0), 0);
  const schoolMeta = useMemo(() => getDatasetSchoolMeta(dataset), [dataset]);
  const schoolTheme = getSchoolTheme(dataset?.schoolId, dataset?.themeColor);
  const schoolShort = dataset?.schoolShortName || schoolTheme.shortName;
  const schoolFull = dataset?.schoolName || schoolTheme.fullName;
  const programs = dataset?.programs || [];
  const showPrograms = programs.length > 1 || (programs.length === 1 && programs[0] !== 'CHUNG');
  const showWaves = (dataset?.waves?.length ?? 0) > 1;
  const showFreshman = Boolean(dataset?.cohortMax);
  const sampleCourseA = dataset?.courseList[0];
  const sampleCourseB = dataset?.courseList[1];
  const sampleCodes = (dataset?.courseList.slice(0, 3).map((c) => c.code).join(', ')) || '';
  const { sampleFriendClassId, sampleBuildings } = useMemo(() => {
    if (!dataset) return { sampleFriendClassId: '', sampleBuildings: '' };
    let friendId = '';
    const bldSet = new Set<string>();
    for (const c of Object.values(dataset.courses)) {
      for (const u of c.mainUnits) {
        if (!friendId && u.primaryClassId) friendId = u.primaryClassId;
        for (const s of u.sessions) {
          if (s.building && bldSet.size < 2) bldSet.add(s.building);
        }
        if (friendId && bldSet.size >= 2) break;
      }
      if (friendId && bldSet.size >= 2) break;
    }
    return {
      sampleFriendClassId: friendId,
      sampleBuildings: Array.from(bldSet).join(', '),
    };
  }, [dataset]);
  const earlyAfternoonEnd = schoolMeta.slotRanges[3]?.[1] ?? 900;
  const beforeLastEnd = schoolMeta.afternoonEndMin - 1;
  const atAfternoonEnd = schoolMeta.afternoonEndMin;
  const minStartPresets = [0, schoolMeta.secondMorningStartMin, schoolMeta.afternoonStartMin];
  const maxEndPresets = [earlyAfternoonEnd, beforeLastEnd, atAfternoonEnd, 1440];
  const searchPlaceholder = datasetLoading
    ? 'Đang tải danh sách môn…'
    : sampleCourseA
      ? `Tìm môn theo mã hoặc tên, VD: ${sampleCourseA.code}${sampleCourseB ? `, ${sampleCourseB.name.slice(0, 22)}` : ''}…`
      : 'Tìm môn theo mã hoặc tên…';

  const activeAdvancedCount =
    (constraints.maxPeriodsPerDay < 12 ? 1 : 0) +
    (constraints.minStartMin > 0 || constraints.maxEndMin < 1440 ? 1 : 0) +
    (constraints.wave !== 'ALL' ? 1 : 0) +
    (constraints.hideFreshman ? 1 : 0) +
    (constraints.onlyOpenSlots ? 1 : 0) +
    (constraints.requireLunchBreak ? 1 : 0) +
    (!constraints.allowAltWeeks ? 1 : 0) +
    (constraints.excludeTerms.length > 0 ? 1 : 0);

  const handleSelectCourse = (code: string) => {
    addCourse(code);
    setQuery('');
    setActiveDropIdx(0);
  };

  const handlePasteSubmit = () => {
    const tokens = pasteText.split(/[\s,;]+/).filter(Boolean);
    const { added, missing } = addCoursesBulk(tokens);
    if (missing.length > 0) {
      setPasteFeedback(`Đã thêm ${added.length} môn. Không tìm thấy: ${missing.slice(0, 5).join(', ')}${missing.length > 5 ? '…' : ''}`);
    } else {
      setPasteFeedback('');
      setPasteText('');
      setPasteOpen(false);
    }
  };

  const addFriendIds = (raw: string) => {
    const ids = raw
      .split(/[\s,;]+/)
      .map((s) => s.trim())
      .filter(Boolean);
    if (ids.length === 0) return;
    const next = Array.from(new Set([...constraints.friendClassIds, ...ids]));
    updateConstraints({ friendClassIds: next });
    setFriendDraft('');
  };

  const removeFriendId = (id: string) => {
    updateConstraints({ friendClassIds: constraints.friendClassIds.filter((x) => x !== id) });
  };

  const applyExcludeInput = () => {
    const terms = excludeDraft
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    updateConstraints({ excludeTerms: terms });
  };

  const best = results[0];
  const isZero = !solving && selectedCourses.length > 0 && totalFound === 0 && Boolean(dataset);

  const goToBest = () => {
    setCurrentIdx(0);
    setStep(2);
  };

  return (
    <main className="flex-1 w-full max-w-[1200px] mx-auto px-4 sm:px-8 pt-8 pb-12">
      <div className="mb-6">
        <h1 className="text-[28px] leading-tight font-bold m-0">Bạn học những môn nào kỳ này?</h1>
        <p className="mt-1.5 text-[var(--muted-foreground)]">
          Thêm môn và cho biết mong muốn của bạn — hệ thống sẽ tự tìm lịch đẹp nhất.
        </p>
        {dataset && (
          <div className="mt-3 inline-flex flex-wrap items-center gap-2 px-3 py-1.5 rounded-full border border-[var(--border)] bg-[var(--card)] text-[13px] shadow-xs">
            <span
              className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-xs font-semibold text-white"
              style={{ backgroundColor: 'var(--brand)' }}
            >
              {schoolShort}
            </span>
            <span className="font-medium text-[var(--foreground)]">{schoolFull}</span>
            <span className="text-[var(--muted-foreground)]">·</span>
            <span className="text-[var(--muted-foreground)] tabular-nums">
              {dataset.semester ? `Kỳ ${dataset.semester}` : dataset.title} · {dataset.courseList.length} môn
            </span>
            <span className="text-[var(--muted-foreground)]">·</span>
            <button
              type="button"
              onClick={onOpenUpload}
              className="text-[var(--link)] hover:underline font-medium cursor-pointer"
            >
              Đổi trường / Tải file
            </button>
          </div>
        )}
      </div>

      {datasetError && (
        <div role="alert" className="mb-6 p-4 rounded-xl border border-[var(--error)]/40 bg-[var(--error-soft)] text-sm text-[var(--error)] flex items-start gap-3">
          <AlertTriangle size={18} className="shrink-0 mt-0.5" />
          <span>Không tải được dữ liệu học kỳ ({datasetError}). Bấm nút học kỳ ở góc trên bên trái để tải file Excel thời khóa biểu.</span>
        </div>
      )}

      <div className="flex flex-wrap gap-6 items-start">
        {/* ── Left: courses ── */}
        <section aria-label="Môn đã chọn" className="flex-[999_1_560px] min-w-0 flex flex-col gap-4">
          <div className="flex flex-wrap gap-2">
            <div className="relative flex-[1_1_320px] min-w-0">
              <label className="h-14 flex items-center gap-3 px-4 rounded-2xl bg-[var(--card)] border-2 border-[var(--border-strong)] focus-within:border-[var(--primary)] focus-within:shadow-[0_0_0_4px_var(--primary-soft)] transition">
                <Search size={20} className="text-[var(--muted-foreground)] shrink-0" />
                <span className="sr-only">Tìm môn học</span>
                <input
                  ref={searchRef}
                  type="text"
                  value={query}
                  role="combobox"
                  aria-expanded={showDropdown && searchResults.length > 0}
                  aria-controls="course-search-list"
                  onFocus={() => setShowDropdown(true)}
                  onBlur={() => setTimeout(() => setShowDropdown(false), 150)}
                  onChange={(e) => {
                    setQuery(e.target.value);
                    setShowDropdown(true);
                    setActiveDropIdx(0);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Escape') {
                      setShowDropdown(false);
                      return;
                    }
                    if (searchResults.length === 0) return;
                    if (e.key === 'ArrowDown') {
                      e.preventDefault();
                      setShowDropdown(true);
                      setActiveDropIdx((i) => Math.min(searchResults.length - 1, i + 1));
                    } else if (e.key === 'ArrowUp') {
                      e.preventDefault();
                      setActiveDropIdx((i) => Math.max(0, i - 1));
                    } else if (e.key === 'Enter') {
                      e.preventDefault();
                      handleSelectCourse(searchResults[activeDropIdx].code);
                    }
                  }}
                  placeholder={searchPlaceholder}
                  className="flex-1 min-w-0 bg-transparent border-none outline-none text-base text-[var(--foreground)] placeholder:text-[var(--placeholder)]"
                />
                <kbd className="hidden sm:inline text-xs text-[var(--muted-foreground)] border border-[var(--border-strong)] rounded-md px-1.5 font-sans">
                  /
                </kbd>
              </label>

              {showDropdown && dataset && searchResults.length > 0 && (
                <ul
                  id="course-search-list"
                  role="listbox"
                  className="absolute left-0 right-0 mt-2 rounded-2xl border border-[var(--border)] bg-[var(--card)] shadow-[var(--shadow-pop)] z-30 max-h-80 overflow-y-auto py-1.5 pop-in"
                >
                  {searchResults.map((item, idx) => {
                    const alreadyAdded = selectedCourses.includes(item.code);
                    return (
                      <li key={item.code} role="option" aria-selected={idx === activeDropIdx}>
                        <button
                          type="button"
                          onMouseDown={(e) => {
                            e.preventDefault();
                            handleSelectCourse(item.code);
                          }}
                          onMouseEnter={() => setActiveDropIdx(idx)}
                          className={`w-full text-left px-4 py-2.5 flex items-center justify-between gap-3 cursor-pointer ${
                            idx === activeDropIdx ? 'bg-[var(--secondary)]' : ''
                          }`}
                        >
                          <span className="min-w-0 flex items-baseline gap-2">
                            <b className="shrink-0">{item.code}</b>
                            <span className="truncate">{item.name}</span>
                          </span>
                          <span className="flex items-center gap-2 shrink-0 text-sm text-[var(--muted-foreground)] tabular-nums">
                            {item.credits} TC
                            <span className={`chip ${item.mainCount <= 2 ? 'chip-warning' : 'chip-neutral'}`}>
                              {item.mainCount} lớp
                            </span>
                            {item.hasLabTrack && <span className="chip chip-primary">+ {item.labCount} TN</span>}
                            {alreadyAdded && <span className="chip chip-success">Đã chọn</span>}
                          </span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>

            <button
              type="button"
              onClick={() => setCatalogOpen(true)}
              disabled={!dataset}
              className="btn btn-secondary h-14 rounded-2xl px-4"
              title="Xem toàn bộ danh sách môn và số lượng lớp trước khi xếp lịch"
            >
              <ListFilter size={18} />
              <span>Danh sách môn{dataset ? ` (${dataset.courseList.length})` : ''}</span>
            </button>

            <button
              type="button"
              onClick={() => {
                setPasteOpen((v) => !v);
                setPasteFeedback('');
              }}
              aria-expanded={pasteOpen}
              className="btn btn-secondary h-14 rounded-2xl px-4"
            >
              Dán mã
            </button>
          </div>

          {pasteOpen && (
            <div className="card p-4 flex flex-col gap-3 pop-in">
              <label htmlFor="paste-codes" className="text-sm font-semibold">
                Dán nhiều mã môn cùng lúc
              </label>
              <textarea
                id="paste-codes"
                rows={2}
                autoFocus
                value={pasteText}
                onChange={(e) => setPasteText(e.target.value)}
                className="field h-auto py-2.5"
                placeholder={sampleCodes}
              />
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-sm text-[var(--warning)]">{pasteFeedback}</span>
                <div className="flex items-center gap-2 ml-auto">
                  <button type="button" onClick={() => setPasteOpen(false)} className="btn btn-ghost">
                    Đóng
                  </button>
                  <button type="button" onClick={handlePasteSubmit} className="btn btn-primary">
                    Thêm các môn
                  </button>
                </div>
              </div>
            </div>
          )}

          <div className="card overflow-hidden">
            <div className="flex items-center justify-between gap-3 px-5 py-4">
              <h2 className="m-0 text-[17px] font-bold">Môn đã chọn</h2>
              <span className="text-sm text-[var(--muted-foreground)] flex items-center gap-2 tabular-nums">
                <span>
                  <b className="text-[var(--foreground)]">{selectedCourses.length}</b> môn ·{' '}
                  <b className="text-[var(--foreground)]">{totalCredits}</b> tín chỉ
                </span>
                {totalCredits > MAX_CREDITS && <span className="chip chip-warning">Vượt {MAX_CREDITS} TC</span>}
              </span>
            </div>

            {selectedCourses.length > 0 && dataset && !datasetLoading && (() => {
              let rawTotal = 0;
              let availTotal = 0;
              for (const c of selectedCourses) {
                const inf = dataset.courses[c];
                const t = inf?.mainUnits.length ?? 0;
                const rem = courseCandidateCounts[c];
                rawTotal += t;
                availTotal += typeof rem === 'number' ? rem : t;
              }
              return (
                <div className="px-5 py-2.5 border-t border-[var(--border)] bg-[var(--background)]/60 flex flex-wrap items-center gap-1.5 text-xs tabular-nums">
                  <span className="font-semibold text-[var(--foreground)] mr-1">
                    Tổng số lớp: {availTotal === rawTotal ? `${rawTotal} lớp` : `${availTotal}/${rawTotal} lớp phù hợp`}
                  </span>
                  {selectedCourses.map((code) => {
                    const inf = dataset.courses[code];
                    const t = inf?.mainUnits.length ?? 0;
                    const rem = courseCandidateCounts[code];
                    const av = typeof rem === 'number' ? rem : t;
                    const isExp = Boolean(expandedCourses[code]);
                    return (
                      <button
                        key={code}
                        type="button"
                        onClick={() =>
                          setExpandedCourses((prev) => ({ ...prev, [code]: !prev[code] }))
                        }
                        title={`Bấm để ${isExp ? 'thu gọn' : 'xem'} danh sách ${t} lớp của ${code}`}
                        className={`chip cursor-pointer transition ${
                          av === 0
                            ? 'chip-error'
                            : isExp
                              ? 'chip-primary'
                              : av <= 2
                                ? 'chip-warning'
                                : 'chip-neutral hover:border-[var(--primary)]'
                        }`}
                      >
                        {code}: {av === t ? `${t} lớp` : `${av}/${t}`}
                      </button>
                    );
                  })}
                </div>
              );
            })()}

            {selectedCourses.length === 0 ? (
              <div className="border-t border-[var(--border)] px-6 py-12 text-center flex flex-col items-center gap-3">
                <div className="w-12 h-12 rounded-2xl bg-[var(--primary-soft)] text-[var(--primary)] flex items-center justify-center">
                  <BookOpen size={24} />
                </div>
                <p className="m-0 font-semibold">Chưa có môn nào</p>
                <p className="m-0 text-sm text-[var(--muted-foreground)] max-w-sm">
                  Gõ mã hoặc tên môn vào ô tìm kiếm phía trên. Muốn xem thử trước thì nạp bộ môn mẫu.
                </p>
                <button type="button" onClick={loadDemoCourses} className="btn btn-secondary mt-1" disabled={!dataset}>
                  Thử với 5 môn mẫu
                </button>
              </div>
            ) : (
              <ul className="list-none m-0 p-0">
                {selectedCourses.map((code) => {
                  const info = dataset?.courses[code];
                  const total = info?.mainUnits.length ?? 0;
                  const pinnedId = pinnedClasses[code];
                  const remaining = courseCandidateCounts[code];
                  const available = typeof remaining === 'number' ? remaining : total;
                  const zeroLeft = typeof remaining === 'number' && remaining === 0;
                  const labTotal = info?.labUnits.length ?? 0;
                  const labIncluded = includeLabCourses.includes(code);
                  const labRemaining = courseCandidateCounts[`${code}:TN`];
                  const labPinnedId = pinnedClasses[`${code}:TN`];
                  const labZeroLeft = labIncluded && typeof labRemaining === 'number' && labRemaining === 0;
                  const hiddenCount = info
                    ? info.mainUnits.filter((u) => excludedClasses.includes(u.primaryClassId)).length
                    : 0;

                  let status: { cls: string; text: string } | null = null;
                  if (zeroLeft && labZeroLeft) status = { cls: 'chip-error', text: 'Không còn lớp TN hợp mong muốn' };
                  else if (zeroLeft) status = { cls: 'chip-error', text: 'Không còn lớp hợp mong muốn' };
                  else if (pinnedId) status = { cls: 'chip-primary', text: `Đã ghim lớp ${pinnedId}` };
                  else if (available <= 3) status = { cls: 'chip-warning', text: 'Ít lớp – dễ trùng lịch' };
                  else if (available >= 10) status = { cls: 'chip-success', text: 'Nhiều lựa chọn' };

                  const labLabel = labIncluded
                    ? labPinnedId
                      ? `Kèm TN (ghim ${labPinnedId}) ✓`
                      : typeof labRemaining === 'number' && labRemaining !== labTotal
                        ? `Kèm TN (${labRemaining}/${labTotal} lớp) ✓`
                        : `Kèm TN (${labTotal} lớp) ✓`
                    : `+ Kèm TN (${labTotal} lớp)`;

                  const isExpanded = Boolean(expandedCourses[code]);
                  const activeTrack = expandedTrack[code] || 'main';
                  const activeShift = expandedShift[code] || 'all';
                  const previewUnits = info
                    ? (activeTrack === 'lab' ? info.labUnits : info.mainUnits).filter((u) => {
                        if (activeShift === 'all') return true;
                        return u.sessions.some((s) => s.shift === activeShift);
                      })
                    : [];
                  const previewPinKey = activeTrack === 'lab' ? `${code}:TN` : code;
                  const previewPinnedId = pinnedClasses[previewPinKey];

                  return (
                    <li
                      key={code}
                      className={`border-t border-[var(--border)] ${zeroLeft ? 'bg-[var(--error-soft)]/60' : ''}`}
                      style={{ ['--c' as string]: courseColor(selectedCourses, code) }}
                    >
                      <div className="flex flex-col sm:flex-row sm:items-center gap-3 sm:gap-4 px-4 sm:px-5 py-3.5 sm:py-4">
                        <div className="flex items-start sm:items-center gap-3 flex-1 min-w-0">
                          <span aria-hidden="true" className="course-dot w-3 h-3 rounded-full shrink-0 mt-1.5 sm:mt-0" />
                          <div className="flex-1 min-w-0">
                            <div className="min-w-0">
                              <b>{code}</b> <span className="ml-1">{info?.name || (datasetLoading ? 'Đang tải…' : 'Không có trong dữ liệu kỳ này')}</span>
                            </div>
                            <div className="mt-1 flex flex-wrap items-center gap-2 text-[13px] text-[var(--muted-foreground)] tabular-nums">
                              {!datasetLoading && (
                                <span>
                                  {info?.credits ?? 0} tín chỉ ·{' '}
                                  {available === total ? `${total} lớp` : `${available}/${total} lớp phù hợp`}
                                </span>
                              )}
                              {!datasetLoading && status && <span className={`chip ${status.cls}`}>{status.text}</span>}
                              {hiddenCount > 0 && <span className="chip chip-neutral">Đã ẩn {hiddenCount} lớp</span>}
                              {!datasetLoading && info?.hasLabTrack && (
                                <button
                                  type="button"
                                  onClick={() => toggleIncludeLab(code)}
                                  aria-pressed={labIncluded}
                                  title={
                                    labIncluded
                                      ? 'Đang tự động xếp kèm lớp thí nghiệm. Bấm để tắt (nếu đã học hoặc miễn TN).'
                                      : 'Bấm để tự động xếp kèm lớp thí nghiệm cho môn này.'
                                  }
                                  className={`chip cursor-pointer transition ${
                                    labIncluded
                                      ? labZeroLeft
                                        ? 'chip-error'
                                        : 'chip-primary'
                                      : 'chip-neutral border border-dashed border-[var(--border-strong)] hover:border-[var(--primary)] hover:text-[var(--primary)]'
                                  }`}
                                >
                                  {labLabel}
                                </button>
                              )}
                            </div>
                          </div>
                        </div>
                        <div className="flex items-center justify-end gap-2 pl-6 sm:pl-0 shrink-0">
                          {!datasetLoading && info && (
                            <button
                              type="button"
                              onClick={() => setExpandedCourses((prev) => ({ ...prev, [code]: !prev[code] }))}
                              aria-expanded={isExpanded}
                              title="Xem nhanh danh sách lớp trước khi xếp lịch"
                              className={`btn h-9 px-2.5 text-xs shrink-0 ${isExpanded ? 'border border-[var(--primary)] bg-[var(--primary-soft)] text-[var(--primary)] font-medium' : 'btn-ghost text-[var(--muted-foreground)]'}`}
                            >
                              <Eye size={15} />
                              <span className="hidden md:inline">{isExpanded ? 'Ẩn lớp' : `Xem ${total} lớp`}</span>
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => onOpenCourseDetail(code)}
                            title={pinnedId ? 'Đổi hoặc bỏ ghim lớp' : 'Đang để hệ thống tự chọn lớp. Bấm để xem và ghim lớp cụ thể.'}
                            className={`btn shrink-0 ${pinnedId ? 'border border-[var(--primary)] bg-[var(--primary-soft)] text-[var(--primary)]' : 'btn-secondary'}`}
                          >
                            {pinnedId ? `Lớp ${pinnedId}` : 'Tự động xếp lớp'}
                            <ChevronDown size={16} />
                          </button>
                          <button
                            type="button"
                            onClick={() => removeCourse(code)}
                            aria-label={`Bỏ môn ${code}`}
                            title="Bỏ môn này"
                            className="btn btn-ghost btn-icon shrink-0 hover:text-[var(--error)]"
                          >
                            <X size={18} />
                          </button>
                        </div>
                      </div>

                      {isExpanded && info && (
                        <div className="px-4 sm:px-5 pb-4 pt-2 border-t border-[var(--border)] bg-[var(--background)]/60 space-y-2">
                          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                            <div className="flex items-center gap-2">
                              {info.hasLabTrack && (
                                <div className="segmented p-0.5 h-8">
                                  <button
                                    type="button"
                                    aria-pressed={activeTrack === 'main'}
                                    onClick={() => setExpandedTrack((prev) => ({ ...prev, [code]: 'main' }))}
                                    className="h-7 px-2.5 text-xs"
                                  >
                                    Lớp chính ({info.mainUnits.length})
                                  </button>
                                  <button
                                    type="button"
                                    aria-pressed={activeTrack === 'lab'}
                                    onClick={() => setExpandedTrack((prev) => ({ ...prev, [code]: 'lab' }))}
                                    className="h-7 px-2.5 text-xs"
                                  >
                                    TN/TH ({info.labUnits.length})
                                  </button>
                                </div>
                              )}
                              {((activeTrack === 'lab' ? info.labUnits.length : info.mainUnits.length) > 8) && (
                                <div className="segmented p-0.5 h-8">
                                  {([['all', 'Tất cả'], ['morning', 'Sáng'], ['afternoon', 'Chiều']] as const).map(([k, lbl]) => (
                                    <button
                                      key={k}
                                      type="button"
                                      aria-pressed={activeShift === k}
                                      onClick={() => setExpandedShift((prev) => ({ ...prev, [code]: k }))}
                                      className="h-7 px-2 text-xs"
                                    >
                                      {lbl}
                                    </button>
                                  ))}
                                </div>
                              )}
                            </div>
                            <span className="text-[var(--muted-foreground)] tabular-nums">
                              Đang hiện {previewUnits.length} lớp
                            </span>
                          </div>

                          <div className="max-h-64 overflow-y-auto rounded-xl border border-[var(--border)] bg-[var(--card)] divide-y divide-[var(--border)] text-xs">
                            {previewUnits.length === 0 ? (
                              <div className="px-3 py-4 text-center text-[var(--muted-foreground)]">Không có lớp nào trong buổi này.</div>
                            ) : (
                              previewUnits.map((u) => {
                                const isPinned = previewPinnedId === u.primaryClassId;
                                const isHidden = excludedClasses.includes(u.primaryClassId);
                                const isOnline = u.sessions.some((s) => /online|zoom|lms|team/i.test(s.room));
                                const capText =
                                  u.maxEnroll > 0
                                    ? u.enrolled > 0
                                      ? `${u.enrolled}/${u.maxEnroll}`
                                      : `Sĩ số ${u.maxEnroll}`
                                    : '';
                                return (
                                  <div
                                    key={u.unitId}
                                    className={`px-3 py-2 flex flex-wrap sm:flex-nowrap items-center justify-between gap-2 ${isHidden ? 'opacity-50 line-through' : ''}`}
                                  >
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
                                        {capText && (
                                          <span className="text-[11px] text-[var(--muted-foreground)] tabular-nums">{capText}</span>
                                        )}
                                      </div>
                                      <div className="text-[var(--muted-foreground)] tabular-nums flex flex-wrap gap-x-2">
                                        {u.sessions.map((s, si) => (
                                          <span key={si}>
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
                                    <div className="flex items-center gap-1 shrink-0">
                                      <button
                                        type="button"
                                        onClick={() => (isPinned ? unpinClass(previewPinKey) : pinClass(previewPinKey, u.primaryClassId))}
                                        title={isPinned ? 'Bỏ ghim lớp này' : 'Ghim cố định lớp này'}
                                        className={`btn h-7 px-2 text-[11px] ${isPinned ? 'border border-[var(--primary)] bg-[var(--primary-soft)] text-[var(--primary)]' : 'btn-ghost'}`}
                                      >
                                        {isPinned ? <PinOff size={13} /> : <Pin size={13} />}
                                        {isPinned ? 'Bỏ ghim' : 'Ghim'}
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => (isHidden ? restoreClass(u.primaryClassId) : excludeClass(u.primaryClassId))}
                                        title={isHidden ? 'Hiện lại lớp này' : 'Ẩn lớp này'}
                                        className="btn btn-ghost h-7 px-2 text-[11px]"
                                      >
                                        {isHidden ? <Eye size={13} /> : <EyeOff size={13} />}
                                      </button>
                                    </div>
                                  </div>
                                );
                              })
                            )}
                          </div>
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
          <AdjustmentsBar />

          {/* Result / CTA */}
          <div
            className={`card p-5 flex flex-col gap-3.5 shadow-[0_4px_16px_rgba(16,24,40,0.08)] ${
              isZero ? 'border-[var(--error)]/40' : ''
            }`}
            aria-live="polite"
          >
            {selectedCourses.length > 0 && dataset && !datasetLoading && (() => {
              let rawTotal = 0;
              let availTotal = 0;
              for (const c of selectedCourses) {
                const inf = dataset.courses[c];
                const t = inf?.mainUnits.length ?? 0;
                const rem = courseCandidateCounts[c];
                rawTotal += t;
                availTotal += typeof rem === 'number' ? rem : t;
              }
              return (
                <div className="px-5 py-2.5 border-t border-[var(--border)] bg-[var(--background)]/60 flex flex-wrap items-center gap-1.5 text-xs tabular-nums">
                  <span className="font-semibold text-[var(--foreground)] mr-1">
                    Tổng số lớp: {availTotal === rawTotal ? `${rawTotal} lớp` : `${availTotal}/${rawTotal} lớp phù hợp`}
                  </span>
                  {selectedCourses.map((code) => {
                    const inf = dataset.courses[code];
                    const t = inf?.mainUnits.length ?? 0;
                    const rem = courseCandidateCounts[code];
                    const av = typeof rem === 'number' ? rem : t;
                    const isExp = Boolean(expandedCourses[code]);
                    return (
                      <button
                        key={code}
                        type="button"
                        onClick={() =>
                          setExpandedCourses((prev) => ({ ...prev, [code]: !prev[code] }))
                        }
                        title={`Bấm để ${isExp ? 'thu gọn' : 'xem'} danh sách ${t} lớp của ${code}`}
                        className={`chip cursor-pointer transition ${
                          av === 0
                            ? 'chip-error'
                            : isExp
                              ? 'chip-primary'
                              : av <= 2
                                ? 'chip-warning'
                                : 'chip-neutral hover:border-[var(--primary)]'
                        }`}
                      >
                        {code}: {av === t ? `${t} lớp` : `${av}/${t}`}
                      </button>
                    );
                  })}
                </div>
              );
            })()}

            {selectedCourses.length === 0 ? (
              <>
                <p className="m-0 text-sm text-[var(--muted-foreground)]">Thêm ít nhất 1 môn để bắt đầu xếp lịch.</p>
                <button type="button" disabled className="btn btn-primary h-[52px] text-base w-full">
                  Xem lịch
                </button>
              </>
            ) : !dataset ? (
              <div className="flex items-center gap-3">
                <Loader2 size={22} className="animate-spin text-[var(--primary)] shrink-0" />
                <div className="font-semibold">Đang tải dữ liệu thời khóa biểu…</div>
              </div>
            ) : solving ? (
              <>
                <SearchProgress />
                <button
                  type="button"
                  onClick={goToBest}
                  disabled={resultsCount === 0}
                  className="btn btn-primary h-[52px] text-base w-full"
                >
                  {resultsCount > 0 ? 'Xem các lịch tốt nhất hiện có' : 'Xem lịch tốt nhất'}
                  <ArrowRight size={20} />
                </button>
              </>
            ) : isZero ? (
              <>
                <div className="flex gap-3 items-start">
                  <AlertTriangle size={22} className="text-[var(--error)] shrink-0 mt-0.5" />
                  <div>
                    <div className="font-bold">Chưa tìm được lịch nào</div>
                    <div className="text-[13px] text-[var(--muted-foreground)] mt-0.5">
                      Các mong muốn đang mâu thuẫn nhau. Thử nới bớt một điều kiện:
                    </div>
                  </div>
                </div>
                <ul className="list-none m-0 p-0 flex flex-col gap-2">
                  {(conflict?.suggestions || []).slice(0, 3).map((sg) => (
                    <li key={sg.id} className="flex items-center gap-3 p-3 rounded-xl bg-[var(--background)] border border-[var(--border)]">
                      <div className="flex-1 min-w-0">
                        <div className="text-sm font-semibold">{sg.title}</div>
                        <div className="text-xs text-[var(--muted-foreground)]">{sg.detail}</div>
                      </div>
                      <button type="button" onClick={() => applyConflictFix(sg.fix)} className="btn btn-secondary h-9 shrink-0">
                        {sg.actionLabel}
                      </button>
                    </li>
                  ))}
                </ul>
                {(conflict?.suggestions.length ?? 0) > 3 && (
                  <button type="button" onClick={() => setStep(2)} className="text-sm text-[var(--link)] hover:underline cursor-pointer self-start">
                    Xem tất cả {conflict?.suggestions.length} gợi ý
                  </button>
                )}
              </>
            ) : (
              <>
                <div className="flex gap-3 items-start">
                  <CheckCircle2 size={22} className="text-[var(--success)] shrink-0 mt-0.5" />
                  <div>
                    <div className="font-bold">Tìm thấy {formatCount(totalFound, capped || pruned)} phương án</div>
                    {best && (
                      <div className="text-[13px] text-[var(--muted-foreground)] mt-0.5">
                        Tốt nhất: <b className="text-[var(--foreground)]">{best.score}/100</b> ({scoreTone(best.score).label.toLowerCase()}) · đi học{' '}
                        {best.metrics.days} ngày · {freeDaysLabel(best)} ·{' '}
                        {best.metrics.hasLunchIssue ? 'sát giờ trưa' : 'đủ giờ nghỉ trưa'}
                      </div>
                    )}
                  </div>
                </div>
                <button type="button" onClick={goToBest} className="btn btn-primary h-[52px] text-base w-full">
                  Xem lịch tốt nhất
                  <ArrowRight size={20} />
                </button>
                <div className="flex flex-wrap items-end justify-between gap-3 pt-1 border-t border-[var(--border)]">
                  <div className="flex-1 min-w-[220px] pt-3">
                    <SearchCoverage />
                  </div>
                  <SearchLimitSelect className="w-[210px]" />
                </div>
              </>
            )}
          </div>
        </section>

        {/* ── Right: preferences ── */}
        <aside aria-label="Mong muốn của bạn" className="flex-[1_1_380px] min-w-0 flex flex-col gap-4">
          <div className="card p-5 flex flex-col gap-6">
            <h2 className="m-0 text-[17px] font-bold">Mong muốn của bạn</h2>

            {/* Programs */}
            {showPrograms && (
              <div>
                <div className="text-sm font-semibold mb-2.5">Chương trình đào tạo</div>
                <div className="flex flex-wrap gap-2">
                  {[{ key: '__all', label: 'Tất cả' }, ...programs.map((p) => ({ key: p, label: p }))].map(({ key, label }) => {
                    const active = key === '__all' ? constraints.programs.length === 0 : constraints.programs.includes(key);
                    return (
                      <button
                        key={key}
                        type="button"
                        aria-pressed={active}
                        onClick={() => (key === '__all' ? updateConstraints({ programs: [] }, true) : toggleProgram(key))}
                        className={`h-9 px-3.5 rounded-full border text-sm cursor-pointer transition ${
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
              </div>
            )}

            {/* Time matrix grid */}
            <TimeMatrixGrid />

            {/* Study days range + orphan day toggle */}
            <div className="flex flex-col gap-3.5 border-t border-[var(--border)] pt-5">
              <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
                <span className="font-semibold">Số ngày đi học</span>
                <div className="flex items-center gap-2">
                  <span className="text-[var(--muted-foreground)]">từ</span>
                  <select
                    aria-label="Số ngày đi học tối thiểu"
                    value={constraints.minDays}
                    onChange={(e) => {
                      const nextMin = Number(e.target.value);
                      updateConstraints({ minDays: nextMin, maxDays: Math.max(nextMin, constraints.maxDays) }, true);
                    }}
                    className="field w-16 h-9 px-2 text-center tabular-nums"
                  >
                    {[1, 2, 3, 4, 5, 6].map((n) => (
                      <option key={n} value={n}>{n}</option>
                    ))}
                  </select>
                  <span className="text-[var(--muted-foreground)]">đến</span>
                  <select
                    aria-label="Số ngày đi học tối đa"
                    value={constraints.maxDays}
                    onChange={(e) => {
                      const nextMax = Number(e.target.value);
                      updateConstraints({ minDays: Math.min(constraints.minDays, nextMax), maxDays: nextMax }, true);
                    }}
                    className="field w-16 h-9 px-2 text-center tabular-nums"
                  >
                    {[1, 2, 3, 4, 5, 6].map((n) => (
                      <option key={n} value={n}>{n}</option>
                    ))}
                  </select>
                  <span className="text-[var(--muted-foreground)]">ngày/tuần</span>
                </div>
              </div>

              <div className="space-y-2">
                <label className="flex items-center justify-between gap-3 cursor-pointer text-sm">
                  <span>Không để ngày chỉ lên trường học 1 buổi lẻ</span>
                  <input
                    type="checkbox"
                    checked={constraints.noOrphanDay}
                    onChange={(e) => updateConstraints({ noOrphanDay: e.target.checked }, true)}
                    className="w-[18px] h-[18px] accent-[var(--primary)] cursor-pointer shrink-0"
                  />
                </label>
                <div className="flex items-center gap-2 text-xs text-[var(--muted-foreground)] pl-0.5">
                  <span>Ngày lẻ = ngày học ≤</span>
                  <select
                    aria-label="Số tiết tối đa của ngày lẻ"
                    value={constraints.orphanMaxPeriods}
                    onChange={(e) => updateConstraints({ orphanMaxPeriods: Number(e.target.value) }, true)}
                    className="field w-14 h-7 px-1.5 text-center text-xs tabular-nums"
                  >
                    {[2, 3, 4].map((n) => (
                      <option key={n} value={n}>{n}</option>
                    ))}
                  </select>
                  <span>tiết (chỉ tính ca học thường xuyên).</span>
                </div>
              </div>
            </div>

            {/* Friends */}
            <div>
              <label htmlFor="friend-input" className="text-sm font-semibold">
                Học cùng bạn bè
              </label>
              <p className="mt-1 mb-2.5 text-[13px] text-[var(--muted-foreground)]">Nhập mã lớp của bạn bè để xếp chung lớp.</p>
              <div className="flex flex-wrap items-center gap-1.5 min-h-12 px-2 py-1.5 rounded-xl border border-[var(--border-strong)] bg-[var(--card)] focus-within:border-[var(--primary)] focus-within:shadow-[0_0_0_3px_var(--primary-soft)]">
                {constraints.friendClassIds.map((id) => (
                  <span key={id} className="flex items-center gap-1 h-8 pl-2.5 pr-1 rounded-lg bg-[var(--secondary)] text-[13px] font-medium tabular-nums">
                    {id}
                    <button
                      type="button"
                      onClick={() => removeFriendId(id)}
                      aria-label={`Bỏ mã ${id}`}
                      className="w-6 h-6 rounded-md flex items-center justify-center text-[var(--muted-foreground)] hover:bg-[var(--border)] cursor-pointer"
                    >
                      <X size={14} strokeWidth={2.5} />
                    </button>
                  </span>
                ))}
                <input
                  id="friend-input"
                  type="text"
                  value={friendDraft}
                  onChange={(e) => {
                    const v = e.target.value;
                    if (/[\s,;]$/.test(v)) addFriendIds(v);
                    else setFriendDraft(v);
                  }}
                  onBlur={() => addFriendIds(friendDraft)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      addFriendIds(friendDraft);
                    } else if (e.key === 'Backspace' && !friendDraft && constraints.friendClassIds.length > 0) {
                      removeFriendId(constraints.friendClassIds[constraints.friendClassIds.length - 1]);
                    }
                  }}
                  placeholder={
                    constraints.friendClassIds.length
                      ? 'Thêm mã…'
                      : sampleFriendClassId
                        ? `VD: ${sampleFriendClassId} rồi Enter`
                        : 'Nhập mã lớp rồi Enter'
                  }
                  className="flex-1 min-w-[120px] h-8 px-1 bg-transparent border-none outline-none text-sm text-[var(--foreground)] placeholder:text-[var(--placeholder)]"
                />
              </div>
              <div role="group" aria-label="Mức độ học cùng bạn" className="segmented mt-2.5">
                <button type="button" aria-pressed={constraints.friendMode === 'soft'} onClick={() => updateConstraints({ friendMode: 'soft' })}>
                  Ưu tiên
                </button>
                <button type="button" aria-pressed={constraints.friendMode === 'hard'} onClick={() => updateConstraints({ friendMode: 'hard' })}>
                  Bắt buộc
                </button>
              </div>
              <p className="mt-2 mb-0 text-xs text-[var(--muted-foreground)]">
                {constraints.friendMode === 'soft'
                  ? 'Ưu tiên: cố xếp chung nếu được, không được thì thôi.'
                  : 'Bắt buộc: chỉ hiện lịch có đúng các lớp này.'}
              </p>
            </div>

            {/* Advanced */}
            <div className="border-t border-[var(--border)] pt-4">
              <button
                type="button"
                onClick={() => setAdvancedOpen((v) => !v)}
                aria-expanded={advancedOpen}
                className="w-full flex items-center gap-3 text-left cursor-pointer"
              >
                <span className="flex-1 min-w-0">
                  <span className="flex items-center gap-2 text-sm font-semibold">
                    Tùy chọn nâng cao
                    {activeAdvancedCount > 0 && <span className="chip chip-primary">{activeAdvancedCount} đang bật</span>}
                  </span>
                  <span className="block text-[13px] text-[var(--muted-foreground)]">
                    Giờ đến/về, số tiết/ngày, nghỉ trưa, đợt, năm nhất, tránh tòa nhà…
                  </span>
                </span>
                <ChevronDown size={18} className={`text-[var(--muted-foreground)] transition-transform ${advancedOpen ? 'rotate-180' : ''}`} />
              </button>

              {advancedOpen && (
                <div className="mt-5 flex flex-col gap-5 text-sm">
                  <label className="flex flex-col gap-1.5">
                    <span className="flex justify-between">
                      <span className="text-[var(--muted-foreground)]">Số tiết tối đa/ngày</span>
                      <b className="tabular-nums">{constraints.maxPeriodsPerDay}</b>
                    </span>
                    <input
                      type="range"
                      min={4}
                      max={12}
                      value={constraints.maxPeriodsPerDay}
                      onChange={(e) => updateConstraints({ maxPeriodsPerDay: Number(e.target.value) })}
                      className="w-full accent-[var(--primary)]"
                    />
                  </label>

                  <div className="grid grid-cols-2 gap-4">
                    <label className="flex flex-col gap-1.5">
                      <span className="text-[var(--muted-foreground)]">Đến trường sớm nhất</span>
                      <select
                        value={constraints.minStartMin}
                        onChange={(e) => updateConstraints({ minStartMin: Number(e.target.value) })}
                        className="field"
                      >
                        <option value={0}>Giờ nào cũng được</option>
                        <option value={schoolMeta.secondMorningStartMin}>
                          {formatMinutes(schoolMeta.secondMorningStartMin)} (tránh {schoolMeta.earlySlotLabel})
                        </option>
                        <option value={schoolMeta.afternoonStartMin}>
                          {formatMinutes(schoolMeta.afternoonStartMin)} (chỉ học chiều)
                        </option>
                        {!minStartPresets.includes(constraints.minStartMin) && (
                          <option value={constraints.minStartMin}>
                            Sau {formatMinutes(constraints.minStartMin)}
                          </option>
                        )}
                      </select>
                    </label>
                    <label className="flex flex-col gap-1.5">
                      <span className="text-[var(--muted-foreground)]">Về muộn nhất</span>
                      <select
                        value={constraints.maxEndMin}
                        onChange={(e) => updateConstraints({ maxEndMin: Number(e.target.value) })}
                        className="field"
                      >
                        <option value={earlyAfternoonEnd}>{formatMinutes(earlyAfternoonEnd)}</option>
                        <option value={beforeLastEnd}>Trước {formatMinutes(atAfternoonEnd)} (bỏ ca cuối)</option>
                        <option value={atAfternoonEnd}>{formatMinutes(atAfternoonEnd)}</option>
                        <option value={1440}>Giờ nào cũng được</option>
                        {!maxEndPresets.includes(constraints.maxEndMin) && (
                          <option value={constraints.maxEndMin}>
                            {constraints.maxEndMin % 60 === 59
                              ? `Trước ${formatMinutes(constraints.maxEndMin + 1)}`
                              : formatMinutes(constraints.maxEndMin)}
                          </option>
                        )}
                      </select>
                    </label>
                  </div>

                  <div className="flex flex-col gap-3 border-t border-[var(--border)] pt-4">
                    {showWaves && (
                      <label className="flex items-center justify-between gap-3">
                        <span>Đợt mở lớp</span>
                        <select
                          value={constraints.wave}
                          onChange={(e) => updateConstraints({ wave: e.target.value as 'ALL' | 'AB' | 'A' | 'B' })}
                          className="field w-32"
                        >
                          <option value="ALL">Tất cả</option>
                          <option value="AB">AB</option>
                          <option value="A">A</option>
                          <option value="B">B</option>
                        </select>
                      </label>
                    )}
                    {[
                      ...(showFreshman
                        ? [
                            {
                              label: `Ẩn lớp dành cho năm nhất${dataset?.cohortMax ? ` (K${dataset.cohortMax})` : ''}`,
                              checked: constraints.hideFreshman,
                              onChange: (v: boolean) => updateConstraints({ hideFreshman: v }),
                            },
                          ]
                        : []),
                      {
                        label: 'Chỉ lấy lớp còn chỗ',
                        checked: constraints.onlyOpenSlots,
                        onChange: (v: boolean) => updateConstraints({ onlyOpenSlots: v }),
                      },
                      {
                        label: 'Cho phép 2 lớp xen kẽ tuần chẵn/lẻ',
                        checked: constraints.allowAltWeeks,
                        onChange: (v: boolean) => updateConstraints({ allowAltWeeks: v }),
                      },
                      {
                        label: `Bắt buộc có ít nhất ${schoolMeta.lunchMinGapMin} phút nghỉ trưa`,
                        checked: constraints.requireLunchBreak,
                        onChange: (v: boolean) => updateConstraints({ requireLunchBreak: v }),
                      },
                    ].map((opt) => (
                      <label key={opt.label} className="flex items-center justify-between gap-3 cursor-pointer">
                        <span>{opt.label}</span>
                        <input
                          type="checkbox"
                          checked={opt.checked}
                          onChange={(e) => opt.onChange(e.target.checked)}
                          className="w-[18px] h-[18px] accent-[var(--primary)] cursor-pointer shrink-0"
                        />
                      </label>
                    ))}
                  </div>

                  <div className="flex flex-col gap-1.5 border-t border-[var(--border)] pt-4">
                    <label htmlFor="exclude-input" className="text-[var(--muted-foreground)]">
                      Tránh tòa nhà / từ khóa (cách nhau bởi dấu phẩy)
                    </label>
                    <input
                      id="exclude-input"
                      type="text"
                      value={excludeDraft}
                      onChange={(e) => setExcludeDraft(e.target.value)}
                      onBlur={applyExcludeInput}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') applyExcludeInput();
                      }}
                      placeholder={sampleBuildings ? `VD: ${sampleBuildings}` : 'VD: tên tòa nhà, giảng viên'}
                      className="field"
                    />
                  </div>
                </div>
              )}
            </div>
          </div>

        </aside>
      </div>
      <CourseCatalogModal open={catalogOpen} onClose={() => setCatalogOpen(false)} />
    </main>
  );
}
