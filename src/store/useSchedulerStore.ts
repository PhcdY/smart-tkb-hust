import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import type {
  BookmarkedSchedule,
  ConflictFix,
  ConflictReport,
  CourseInfo,
  HardConstraints,
  ParsedDataset,
  RankedSchedule,
  ScheduleUnit,
  SortCriterionKey,
  SortMode,
  SortPreset,
  SortWeights,
  SolverOutput,
  SolverProgress,
} from '../core/types';
import { SORT_PRESETS, rerankSchedules } from '../core/scoring/scoreEngine';
import { solveSchedules } from '../core/solver/solverEngine';
import { parseVietnameseCommand, mergeHalfDayOff } from '../core/actions/schedulerActions';
import SolverWorker from '../core/solver/solver.worker.ts?worker';

export const DEMO_COURSE_CODES = ['MI1121', 'AC2060', 'AC2070', 'BF2020', 'SSH1131'];

const DEFAULT_CONSTRAINTS: HardConstraints = {
  programs: [],
  wave: 'ALL',
  hideFreshman: false,
  onlyOpenSlots: false,
  allowAltWeeks: true,
  requireLunchBreak: false,
  maxDays: 6,
  maxPeriodsPerDay: 12,
  minStartMin: 0,
  maxEndMin: 1440,
  halfDayOff: [],
  detailBusy: [],
  useDetailBusy: false,
  excludeTerms: [],
  friendClassIds: [],
  friendMode: 'soft',
};

export interface ToastState {
  id: number;
  message: string;
  canUndo: boolean;
}

export interface ChatMessage {
  id: number;
  role: 'user' | 'bot';
  text: string;
  tags: string[];
}

interface UndoSnapshot {
  selectedCourses: string[];
  pinnedClasses: Record<string, string>;
  excludedClasses: string[];
  includeLabCourses: string[];
  constraints: HardConstraints;
  sortMode: SortMode;
  activePresetId: string | null;
  weights: SortWeights;
  priority: [SortCriterionKey, SortCriterionKey, SortCriterionKey];
}

interface SchedulerState {
  // Persisted
  selectedCourses: string[];
  pinnedClasses: Record<string, string>;
  excludedClasses: string[];
  includeLabCourses: string[];
  constraints: HardConstraints;
  sortMode: SortMode;
  activePresetId: string | null;
  weights: SortWeights;
  priority: [SortCriterionKey, SortCriterionKey, SortCriterionKey];
  customPresets: SortPreset[];
  bookmarks: BookmarkedSchedule[];
  theme: 'light' | 'dark';
  /** Stop after scoring this many timetables; 0 = check every combination. */
  searchLimit: number;

  // Runtime
  dataset: ParsedDataset | null;
  datasetLoading: boolean;
  datasetError: string | null;
  step: 1 | 2;
  solving: boolean;
  results: RankedSchedule[];
  totalFound: number;
  /** The search stopped before checking every combination (limit reached or stopped by the user). */
  capped: boolean;
  /** totalFound is a lower bound: some combinations were skipped because they could not reach the top. */
  pruned: boolean;
  /** The user pressed Stop during the last search. */
  stoppedByUser: boolean;
  progress: SolverProgressState | null;
  elapsedMs: number;
  conflict: ConflictReport | null;
  courseCandidateCounts: Record<string, number>;
  currentIdx: number;
  toast: ToastState | null;
  undoStack: UndoSnapshot[];
  chatMessages: ChatMessage[];

  // Actions
  loadDefaultDataset: () => Promise<void>;
  setCustomDataset: (ds: ParsedDataset) => void;
  setStep: (step: 1 | 2) => void;
  toggleTheme: () => void;
  showToast: (message: string, canUndo?: boolean) => void;
  dismissToast: () => void;
  undo: () => void;

  // Course actions
  addCourse: (code: string) => boolean;
  addCoursesBulk: (codes: string[]) => { added: string[]; missing: string[] };
  removeCourse: (code: string) => void;
  loadDemoCourses: () => void;
  toggleIncludeLab: (code: string) => void;
  pinClass: (courseCode: string, classId: string) => void;
  unpinClass: (courseCode: string) => void;
  excludeClass: (classId: string) => void;
  restoreClass: (classId: string) => void;
  markClassFull: (classId: string, courseCode?: string) => void;
  /** Clears every pinned and hidden class. */
  resetAdjustments: () => void;
  /**
   * A class cannot be registered: keep the given classes (pinned), swap the full class for `replacement`
   * and hide the full one. Courses not kept are re-arranged by the solver.
   */
  replaceClass: (fullUnit: ScheduleUnit, replacement: ScheduleUnit, keptUnits: ScheduleUnit[]) => void;

  // Constraint actions
  updateConstraints: (patch: Partial<HardConstraints>, saveUndo?: boolean) => void;
  toggleProgram: (program: string) => void;
  toggleHalfDay: (key: string) => void;
  clearHalfDays: () => void;
  setDetailBusy: (keys: string[]) => void;
  applyConflictFix: (fix: ConflictFix) => void;

  // Sort actions
  applyPreset: (presetId: string) => void;
  setWeights: (patch: Partial<SortWeights>) => void;
  setPriority: (priority: [SortCriterionKey, SortCriterionKey, SortCriterionKey]) => void;
  saveCustomPreset: (label?: string) => void;
  resetWeights: () => void;

  // Results & Bookmarks
  setCurrentIdx: (idx: number) => void;
  toggleBookmark: (schedule: RankedSchedule) => void;
  removeBookmark: (id: string) => void;
  viewBookmark: (bm: BookmarkedSchedule) => void;

  // Solver trigger
  runSolve: () => void;
  stopSolve: () => void;
  setSearchLimit: (limit: number) => void;

  // Assistant (Phase 2 rule-based)
  sendChatCommand: (text: string) => void;
}

export interface SolverProgressState {
  found: number;
  fraction: number;
  elapsedMs: number;
}

/** Options for "Xét tối đa"; 0 means every combination. */
export const SEARCH_LIMIT_OPTIONS = [50_000, 200_000, 1_000_000, 0];
export const DEFAULT_SEARCH_LIMIT = 200_000;
/** How many of the best schedules are kept and listed. */
const TOP_K = 500;

let workerInstance: Worker | null = null;
let latestRequestId = 0;
let solveTimer: ReturnType<typeof setTimeout> | null = null;
let toastTimer: ReturnType<typeof setTimeout> | null = null;
let toastSeq = 1;
let chatSeq = 2;

/** A search runs synchronously inside the worker, so cancelling means replacing the worker. */
function killWorker() {
  if (workerInstance) {
    workerInstance.terminate();
    workerInstance = null;
  }
}

function getWorker(): Worker | null {
  if (typeof Worker === 'undefined') return null;
  if (!workerInstance) {
    try {
      workerInstance = new SolverWorker();
    } catch {
      return null;
    }
  }
  return workerInstance;
}

/** After re-ranking the kept schedules, a new search is needed when they may not hold the new top. */
function needsFullResolve(s: SchedulerState): boolean {
  return s.capped || s.pruned || s.totalFound > s.results.length;
}

function makeSnapshot(s: SchedulerState): UndoSnapshot {
  return {
    selectedCourses: [...s.selectedCourses],
    pinnedClasses: { ...s.pinnedClasses },
    excludedClasses: [...s.excludedClasses],
    includeLabCourses: [...s.includeLabCourses],
    constraints: {
      ...s.constraints,
      programs: [...s.constraints.programs],
      halfDayOff: [...s.constraints.halfDayOff],
      detailBusy: [...s.constraints.detailBusy],
      excludeTerms: [...s.constraints.excludeTerms],
      friendClassIds: [...s.constraints.friendClassIds],
    },
    sortMode: s.sortMode,
    activePresetId: s.activePresetId,
    weights: { ...s.weights },
    priority: [...s.priority] as [SortCriterionKey, SortCriterionKey, SortCriterionKey],
  };
}

export const useSchedulerStore = create<SchedulerState>()(
  persist(
    (set, get) => {
      const pushUndo = () => {
        const snap = makeSnapshot(get());
        set((s) => ({ undoStack: [...s.undoStack.slice(-19), snap] }));
      };

      const scheduleSolve = (delayMs = 60) => {
        if (solveTimer) clearTimeout(solveTimer);
        solveTimer = setTimeout(() => get().runSolve(), delayMs);
      };

      return {
        selectedCourses: [...DEMO_COURSE_CODES],
        pinnedClasses: {},
        excludedClasses: [],
        includeLabCourses: [],
        constraints: { ...DEFAULT_CONSTRAINTS },
        sortMode: 'presets',
        activePresetId: 'balanced',
        weights: { ...SORT_PRESETS[0].weights },
        priority: ['fewDays', 'sleepIn', 'minGaps'],
        customPresets: [],
        bookmarks: [],
        theme: 'light',
        searchLimit: DEFAULT_SEARCH_LIMIT,

        dataset: null,
        datasetLoading: true,
        datasetError: null,
        step: 1,
        solving: false,
        results: [],
        totalFound: 0,
        capped: false,
        pruned: false,
        stoppedByUser: false,
        progress: null,
        elapsedMs: 0,
        conflict: null,
        courseCandidateCounts: {},
        currentIdx: 0,
        toast: null,
        undoStack: [],
        chatMessages: [
          {
            id: 1,
            role: 'bot',
            text: 'Gõ yêu cầu tiếng Việt ngắn gọn, mình sẽ dịch sang thao tác trên bộ lọc và xếp hạng (không tự bịa lịch).',
            tags: [],
          },
        ],

        loadDefaultDataset: async () => {
          set({ datasetLoading: true, datasetError: null });
          try {
            const res = await fetch('./data/hust-20242.json');
            if (!res.ok) throw new Error(`HTTP ${res.status}`);
            const ds = (await res.json()) as ParsedDataset;
            const currentSelected = get().selectedCourses.filter((code) => Boolean(ds.courses[code]));
            const nextSelected = currentSelected.length > 0 ? currentSelected : DEMO_COURSE_CODES.filter((c) => Boolean(ds.courses[c]));
            set({
              dataset: ds,
              datasetLoading: false,
              selectedCourses: nextSelected,
            });
            scheduleSolve(10);
          } catch (err) {
            set({
              datasetLoading: false,
              datasetError: err instanceof Error ? err.message : 'Không tải được dữ liệu mặc định.',
            });
          }
        },

        setCustomDataset: (ds) => {
          const validSelected = get().selectedCourses.filter((code) => Boolean(ds.courses[code]));
          set({
            dataset: ds,
            datasetError: null,
            selectedCourses: validSelected,
            pinnedClasses: {},
            excludedClasses: [],
            includeLabCourses: [],
            currentIdx: 0,
            constraints: { ...get().constraints, programs: [], wave: 'ALL' },
          });
          get().showToast(`Đã nạp ${ds.title} (${ds.courseList.length} môn).`);
          scheduleSolve(10);
        },

        setStep: (step) => {
          set({ step });
          if (step === 2 && get().results.length === 0 && get().selectedCourses.length > 0) {
            get().runSolve();
          }
        },

        toggleTheme: () => {
          const next = get().theme === 'light' ? 'dark' : 'light';
          set({ theme: next });
        },

        showToast: (message, canUndo = false) => {
          const id = toastSeq++;
          set({ toast: { id, message, canUndo } });
          if (toastTimer) clearTimeout(toastTimer);
          toastTimer = setTimeout(() => {
            if (get().toast?.id === id) set({ toast: null });
          }, canUndo ? 8000 : 5000);
        },

        dismissToast: () => set({ toast: null }),

        undo: () => {
          const stack = get().undoStack;
          if (stack.length === 0) return;
          const prev = stack[stack.length - 1];
          set({
            selectedCourses: prev.selectedCourses,
            pinnedClasses: prev.pinnedClasses,
            excludedClasses: prev.excludedClasses,
            includeLabCourses: prev.includeLabCourses,
            constraints: prev.constraints,
            sortMode: prev.sortMode,
            activePresetId: prev.activePresetId,
            weights: prev.weights,
            priority: prev.priority,
            undoStack: stack.slice(0, -1),
            toast: null,
          });
          scheduleSolve(10);
        },

        addCourse: (codeRaw) => {
          const ds = get().dataset;
          const code = codeRaw.trim().toUpperCase();
          if (!ds || !ds.courses[code]) return false;
          if (get().selectedCourses.includes(code)) return true;
          pushUndo();
          set((s) => ({ selectedCourses: [...s.selectedCourses, code] }));
          scheduleSolve();
          return true;
        },

        addCoursesBulk: (codes) => {
          const ds = get().dataset;
          if (!ds) return { added: [], missing: codes };
          const existing = new Set(get().selectedCourses);
          const added: string[] = [];
          const missing: string[] = [];
          for (const raw of codes) {
            const c = raw.trim().toUpperCase();
            if (!c) continue;
            if (!ds.courses[c]) {
              missing.push(c);
            } else if (!existing.has(c)) {
              existing.add(c);
              added.push(c);
            }
          }
          if (added.length > 0) {
            pushUndo();
            set((s) => ({ selectedCourses: [...s.selectedCourses, ...added] }));
            scheduleSolve();
          }
          return { added, missing };
        },

        removeCourse: (code) => {
          pushUndo();
          set((s) => {
            const nextPinned = { ...s.pinnedClasses };
            delete nextPinned[code];
            delete nextPinned[`${code}:TN`];
            return {
              selectedCourses: s.selectedCourses.filter((c) => c !== code),
              includeLabCourses: s.includeLabCourses.filter((c) => c !== code),
              pinnedClasses: nextPinned,
              currentIdx: 0,
            };
          });
          scheduleSolve();
        },

        loadDemoCourses: () => {
          const ds = get().dataset;
          if (!ds) return;
          const valid = DEMO_COURSE_CODES.filter((c) => Boolean(ds.courses[c]));
          set({
            selectedCourses: valid,
            pinnedClasses: {},
            excludedClasses: [],
            currentIdx: 0,
          });
          scheduleSolve(10);
        },

        toggleIncludeLab: (code) => {
          pushUndo();
          set((s) => {
            const exists = s.includeLabCourses.includes(code);
            return {
              includeLabCourses: exists
                ? s.includeLabCourses.filter((c) => c !== code)
                : [...s.includeLabCourses, code],
              currentIdx: 0,
            };
          });
          scheduleSolve();
        },

        pinClass: (courseCode, classId) => {
          pushUndo();
          set((s) => ({
            pinnedClasses: { ...s.pinnedClasses, [courseCode]: classId },
            excludedClasses: s.excludedClasses.filter((id) => id !== classId),
            currentIdx: 0,
          }));
          get().showToast(`Đã ghim cố định lớp ${classId}.`, true);
          scheduleSolve(10);
        },

        unpinClass: (courseCode) => {
          pushUndo();
          set((s) => {
            const next = { ...s.pinnedClasses };
            delete next[courseCode];
            return { pinnedClasses: next, currentIdx: 0 };
          });
          get().showToast(`Đã bỏ ghim lớp của ${courseCode}.`, true);
          scheduleSolve(10);
        },

        excludeClass: (classId) => {
          pushUndo();
          set((s) => {
            const nextPinned = { ...s.pinnedClasses };
            for (const [k, v] of Object.entries(nextPinned)) {
              if (v === classId) delete nextPinned[k];
            }
            return {
              pinnedClasses: nextPinned,
              excludedClasses: s.excludedClasses.includes(classId) ? s.excludedClasses : [...s.excludedClasses, classId],
              currentIdx: 0,
            };
          });
          get().showToast(`Đã ẩn lớp ${classId} và xếp lại lịch.`, true);
          scheduleSolve(10);
        },

        restoreClass: (classId) => {
          pushUndo();
          set((s) => ({
            excludedClasses: s.excludedClasses.filter((id) => id !== classId),
            currentIdx: 0,
          }));
          get().showToast(`Đã hiện lại lớp ${classId}.`, true);
          scheduleSolve(10);
        },

        resetAdjustments: () => {
          const s = get();
          const n = Object.keys(s.pinnedClasses).length + s.excludedClasses.length;
          if (n === 0) return;
          pushUndo();
          set({ pinnedClasses: {}, excludedClasses: [], currentIdx: 0 });
          get().showToast(`Đã bỏ ${n} điều chỉnh (ghim / ẩn lớp).`, true);
          scheduleSolve(10);
        },

        markClassFull: (classId, courseCode) => {
          pushUndo();
          set((s) => {
            const nextPinned = { ...s.pinnedClasses };
            for (const [k, v] of Object.entries(nextPinned)) {
              if (v === classId) delete nextPinned[k];
            }
            return {
              pinnedClasses: nextPinned,
              excludedClasses: s.excludedClasses.includes(classId) ? s.excludedClasses : [...s.excludedClasses, classId],
              currentIdx: 0,
            };
          });
          const label = courseCode ? `${classId} (${courseCode})` : classId;
          get().showToast(`Đã loại lớp Full ${label} và chuyển sang phương án thay thế.`, true);
          scheduleSolve(10);
        },

        replaceClass: (fullUnit, replacement, keptUnits) => {
          pushUndo();
          const pinKey = (u: ScheduleUnit) => (u.isLabTrack ? `${u.courseCode}:TN` : u.courseCode);
          set((s) => {
            const nextPinned = { ...s.pinnedClasses };
            for (const u of keptUnits) nextPinned[pinKey(u)] = u.primaryClassId;
            nextPinned[pinKey(replacement)] = replacement.primaryClassId;
            return {
              pinnedClasses: nextPinned,
              excludedClasses: s.excludedClasses.includes(fullUnit.primaryClassId)
                ? s.excludedClasses
                : [...s.excludedClasses, fullUnit.primaryClassId],
              currentIdx: 0,
            };
          });
          get().showToast(
            `Đã đổi ${fullUnit.courseCode} sang lớp ${replacement.primaryClassId}${
              replacement.linkedClassId ? ` + ${replacement.linkedClassId}` : ''
            }. Hãy đăng ký mã này.`,
            true
          );
          scheduleSolve(10);
        },

        updateConstraints: (patch, saveUndo = false) => {
          if (saveUndo) pushUndo();
          set((s) => ({
            constraints: { ...s.constraints, ...patch },
            currentIdx: 0,
          }));
          scheduleSolve();
        },

        toggleProgram: (program) => {
          pushUndo();
          set((s) => {
            const list = s.constraints.programs;
            const next = list.includes(program) ? list.filter((p) => p !== program) : [...list, program];
            return {
              constraints: { ...s.constraints, programs: next },
              currentIdx: 0,
            };
          });
          scheduleSolve();
        },

        toggleHalfDay: (key) => {
          pushUndo();
          set((s) => {
            const list = s.constraints.halfDayOff;
            const next = list.includes(key) ? list.filter((k) => k !== key) : [...list, key];
            return {
              constraints: { ...s.constraints, halfDayOff: next, useDetailBusy: false },
              currentIdx: 0,
            };
          });
          scheduleSolve();
        },

        clearHalfDays: () => {
          pushUndo();
          set((s) => ({
            constraints: { ...s.constraints, halfDayOff: [], detailBusy: [], useDetailBusy: false },
            currentIdx: 0,
          }));
          scheduleSolve();
        },

        setDetailBusy: (keys) => {
          set((s) => ({
            constraints: { ...s.constraints, detailBusy: keys, useDetailBusy: true },
            currentIdx: 0,
          }));
          scheduleSolve();
        },

        applyConflictFix: (fix) => {
          pushUndo();
          const s = get();
          switch (fix.type) {
            case 'clearHalfDay':
              set({
                constraints: {
                  ...s.constraints,
                  halfDayOff: s.constraints.halfDayOff.filter((k) => k !== fix.key),
                },
                currentIdx: 0,
              });
              break;
            case 'clearAllBusy':
              set({
                constraints: { ...s.constraints, halfDayOff: [], detailBusy: [], useDetailBusy: false },
                currentIdx: 0,
              });
              break;
            case 'relaxFriendMode':
              set({
                constraints: { ...s.constraints, friendMode: 'soft' },
                currentIdx: 0,
              });
              break;
            case 'clearPin': {
              const next = { ...s.pinnedClasses };
              delete next[fix.courseCode];
              set({ pinnedClasses: next, currentIdx: 0 });
              break;
            }
            case 'relaxPrograms':
              set({ constraints: { ...s.constraints, programs: [] }, currentIdx: 0 });
              break;
            case 'relaxWave':
              set({ constraints: { ...s.constraints, wave: 'ALL' }, currentIdx: 0 });
              break;
            case 'relaxFreshman':
              set({ constraints: { ...s.constraints, hideFreshman: false }, currentIdx: 0 });
              break;
            case 'relaxMaxDays':
              set({ constraints: { ...s.constraints, maxDays: 6 }, currentIdx: 0 });
              break;
            case 'relaxMaxPeriods':
              set({ constraints: { ...s.constraints, maxPeriodsPerDay: 12 }, currentIdx: 0 });
              break;
            case 'relaxTimeBounds':
              set({ constraints: { ...s.constraints, minStartMin: 0, maxEndMin: 1440 }, currentIdx: 0 });
              break;
            case 'relaxLunch':
              set({ constraints: { ...s.constraints, requireLunchBreak: false }, currentIdx: 0 });
              break;
            case 'relaxOnlyOpen':
              set({ constraints: { ...s.constraints, onlyOpenSlots: false }, currentIdx: 0 });
              break;
            case 'clearExcludeTerms':
              set({ constraints: { ...s.constraints, excludeTerms: [] }, currentIdx: 0 });
              break;
            case 'clearExcluded':
              set({ excludedClasses: [], currentIdx: 0 });
              break;
            case 'removeCourse': {
              const nextPinned = { ...s.pinnedClasses };
              delete nextPinned[fix.courseCode];
              delete nextPinned[`${fix.courseCode}:TN`];
              set({
                selectedCourses: s.selectedCourses.filter((c) => c !== fix.courseCode),
                includeLabCourses: s.includeLabCourses.filter((c) => c !== fix.courseCode),
                pinnedClasses: nextPinned,
                currentIdx: 0,
              });
              break;
            }
            case 'relaxAllSoft':
              set({
                constraints: {
                  ...DEFAULT_CONSTRAINTS,
                  friendClassIds: s.constraints.friendClassIds,
                },
                currentIdx: 0,
              });
              break;
          }
          get().showToast('Đã nới lỏng ràng buộc và xếp lại lịch.', true);
          scheduleSolve(10);
        },

        applyPreset: (presetId) => {
          const all = [...SORT_PRESETS, ...get().customPresets];
          const found = all.find((p) => p.id === presetId);
          if (!found) return;
          const nextWeights = { ...found.weights };
          const reranked = rerankSchedules(get().results, 'presets', nextWeights, get().priority);
          set({
            sortMode: 'presets',
            activePresetId: found.id,
            weights: nextWeights,
            results: reranked,
            currentIdx: 0,
          });
          if (needsFullResolve(get())) scheduleSolve(100);
        },

        setWeights: (patch) => {
          const nextWeights = { ...get().weights, ...patch };
          const reranked = rerankSchedules(get().results, 'weights', nextWeights, get().priority);
          set({
            sortMode: 'weights',
            activePresetId: null,
            weights: nextWeights,
            results: reranked,
            currentIdx: 0,
          });
          if (needsFullResolve(get())) scheduleSolve(180);
        },

        setPriority: (priority) => {
          const reranked = rerankSchedules(get().results, 'priority', get().weights, priority);
          set({
            sortMode: 'priority',
            activePresetId: null,
            priority,
            results: reranked,
            currentIdx: 0,
          });
          if (needsFullResolve(get())) scheduleSolve(100);
        },

        saveCustomPreset: (label) => {
          const idx = get().customPresets.length + 1;
          const np: SortPreset = {
            id: `custom-${Date.now()}`,
            label: label?.trim() || `Mẫu của tôi #${idx}`,
            weights: { ...get().weights },
            isCustom: true,
          };
          set((s) => ({
            customPresets: [...s.customPresets, np],
            sortMode: 'presets',
            activePresetId: np.id,
          }));
          get().showToast(`Đã lưu "${np.label}".`);
        },

        resetWeights: () => {
          get().applyPreset('balanced');
        },

        setCurrentIdx: (idx) => {
          const len = get().results.length;
          if (len === 0) return;
          const clamped = ((idx % len) + len) % len;
          set({ currentIdx: clamped });
        },

        toggleBookmark: (schedule) => {
          set((s) => {
            const exists = s.bookmarks.some((b) => b.id === schedule.id);
            if (exists) {
              return { bookmarks: s.bookmarks.filter((b) => b.id !== schedule.id) };
            }
            const activePreset = [...SORT_PRESETS, ...s.customPresets].find((p) => p.id === s.activePresetId);
            const label = activePreset ? activePreset.label : s.sortMode === 'priority' ? 'Ưu tiên 1-2-3' : 'Tùy chỉnh';
            const bm: BookmarkedSchedule = {
              id: schedule.id,
              label,
              savedAt: Date.now(),
              schedule,
            };
            return { bookmarks: [...s.bookmarks, bm] };
          });
        },

        removeBookmark: (id) => {
          set((s) => ({ bookmarks: s.bookmarks.filter((b) => b.id !== id) }));
        },

        viewBookmark: (bm) => {
          const list = get().results;
          const foundIdx = list.findIndex((r) => r.id === bm.id);
          if (foundIdx >= 0) {
            set({ step: 2, currentIdx: foundIdx });
          } else {
            set({ step: 2, results: [bm.schedule, ...list], currentIdx: 0 });
          }
        },

        runSolve: () => {
          const s = get();
          const empty = {
            results: [],
            totalFound: 0,
            capped: false,
            pruned: false,
            stoppedByUser: false,
            progress: null,
            elapsedMs: 0,
            conflict: null,
            courseCandidateCounts: {},
            solving: false,
          };
          if (!s.dataset || s.selectedCourses.length === 0) {
            killWorker();
            latestRequestId++;
            set(empty);
            return;
          }
          const courseInfos = s.selectedCourses
            .map((code) => s.dataset?.courses[code])
            .filter((c): c is CourseInfo => Boolean(c));

          if (courseInfos.length === 0) {
            killWorker();
            latestRequestId++;
            set(empty);
            return;
          }

          const input = {
            courseInfos,
            includeLabCourses: s.includeLabCourses,
            pinnedClasses: s.pinnedClasses,
            excludedClasses: s.excludedClasses,
            constraints: s.constraints,
            sortMode: s.sortMode,
            weights: s.weights,
            priority: s.priority,
            topK: TOP_K,
            // No time limit: the search runs until every combination is checked or the user's limit is
            // reached, so the same input always gives the same result.
            maxValid: s.searchLimit > 0 ? s.searchLimit : undefined,
          };

          // An older search still running would block the worker: cancel it.
          if (s.solving) killWorker();
          const reqId = ++latestRequestId;
          set({ solving: true, stoppedByUser: false, progress: { found: 0, fraction: 0, elapsedMs: 0 } });

          const keepViewing = (next: RankedSchedule[]) => {
            const viewingId = get().results[get().currentIdx]?.id;
            const idx = viewingId ? next.findIndex((r) => r.id === viewingId) : -1;
            return idx >= 0 ? idx : 0;
          };

          const applyOutput = (output: SolverOutput) => {
            set({
              solving: false,
              progress: null,
              results: output.results,
              totalFound: output.totalFound,
              capped: output.capped,
              pruned: output.pruned,
              elapsedMs: output.elapsedMs,
              conflict: output.conflict,
              courseCandidateCounts: output.courseCandidateCounts || {},
              currentIdx: 0,
            });
          };

          const worker = getWorker();
          if (worker) {
            worker.onmessage = (ev: MessageEvent) => {
              const { requestId, output, progress, error } = ev.data as {
                requestId: number;
                output?: SolverOutput;
                progress?: SolverProgress;
                error?: string;
              };
              if (requestId !== latestRequestId) return;
              if (progress) {
                const patch: Partial<SchedulerState> = {
                  progress: { found: progress.found, fraction: progress.fraction, elapsedMs: progress.elapsedMs },
                };
                if (progress.partial && progress.partial.length > 0) {
                  patch.results = progress.partial;
                  patch.totalFound = progress.found;
                  patch.conflict = null;
                  patch.currentIdx = keepViewing(progress.partial);
                }
                set(patch);
                return;
              }
              if (error || !output) {
                set({ solving: false, progress: null });
                get().showToast('Có lỗi khi xếp lịch, thử lại nhé.');
                return;
              }
              applyOutput(output);
            };
            worker.postMessage({ requestId: reqId, input });
          } else {
            applyOutput(solveSchedules(input));
          }
        },

        stopSolve: () => {
          const s = get();
          if (!s.solving) return;
          killWorker();
          latestRequestId++;
          const found = Math.max(s.progress?.found ?? 0, s.totalFound);
          set({
            solving: false,
            progress: null,
            capped: true,
            stoppedByUser: true,
            totalFound: found,
            currentIdx: Math.min(s.currentIdx, Math.max(0, s.results.length - 1)),
          });
          get().showToast(
            s.results.length > 0
              ? `Đã dừng. Giữ ${s.results.length} phương án tốt nhất trong ${found.toLocaleString('vi-VN')} phương án đã xét.`
              : 'Đã dừng tìm kiếm.'
          );
        },

        setSearchLimit: (limit) => {
          const prev = get();
          set({ searchLimit: limit });
          // A smaller limit than what was already fully checked changes nothing; otherwise search again.
          const coveredAll = !prev.capped && !prev.solving;
          if (!coveredAll || (limit > 0 && limit < prev.totalFound)) scheduleSolve(10);
        },

        sendChatCommand: (text) => {
          const clean = text.trim();
          if (!clean) return;
          const cmd = parseVietnameseCommand(clean);

          const userMsg: ChatMessage = { id: chatSeq++, role: 'user', text: clean, tags: [] };
          const botMsg: ChatMessage = { id: chatSeq++, role: 'bot', text: cmd.reply, tags: cmd.tags };

          if (cmd.tags.length > 0) pushUndo();

          set((s) => ({ chatMessages: [...s.chatMessages, userMsg, botMsg] }));

          if (cmd.addHalfDayOff || cmd.removeHalfDayOff) {
            const nextHalfDays = mergeHalfDayOff(get().constraints, cmd.addHalfDayOff, cmd.removeHalfDayOff);
            get().updateConstraints({ halfDayOff: nextHalfDays, useDetailBusy: false });
          }
          if (cmd.maxDays !== undefined) {
            get().updateConstraints({ maxDays: cmd.maxDays });
          }
          if (cmd.pinClassId) {
            const ds = get().dataset;
            if (ds) {
              for (const code of get().selectedCourses) {
                const info = ds.courses[code];
                if (!info) continue;
                const match = [...info.mainUnits, ...info.labUnits].find((u) => u.classIds.includes(cmd.pinClassId!));
                if (match) {
                  get().pinClass(match.isLabTrack ? `${code}:TN` : code, match.primaryClassId);
                  break;
                }
              }
            }
          }
          if (cmd.excludeClassId) {
            get().excludeClass(cmd.excludeClassId);
          }
          if (cmd.presetId) {
            get().applyPreset(cmd.presetId);
          }
        },
      };
    },
    {
      name: 'smart-tkb-hust-v2',
      partialize: (s) => ({
        selectedCourses: s.selectedCourses,
        pinnedClasses: s.pinnedClasses,
        excludedClasses: s.excludedClasses,
        includeLabCourses: s.includeLabCourses,
        constraints: s.constraints,
        sortMode: s.sortMode,
        activePresetId: s.activePresetId,
        weights: s.weights,
        priority: s.priority,
        customPresets: s.customPresets,
        bookmarks: s.bookmarks,
        theme: s.theme,
        searchLimit: s.searchLimit,
      }),
    }
  )
);
