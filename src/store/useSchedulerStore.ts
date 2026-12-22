import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import type {
  BookmarkedSchedule,
  ConflictFix,
  ConflictReport,
  ConflictSuggestion,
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
  TimeMatrix,
} from '../core/types';
import { SORT_PRESETS, computeWeightedScore, evaluateSchedule, fillMissingWeights, rerankSchedules } from '../core/scoring/scoreEngine';
import { solveSchedules } from '../core/solver/solverEngine';
import { HUST_SCHEDULE_META, getDatasetSchoolMeta } from '../core/schoolMeta';
import { halfDayOffToMatrix, hasSoftMatrixCells } from '../core/timeSlots';
import { fixIssue, refineProposal, swapCourse, type ActionProposal, type StoreOp, type TradeoffOption } from '../core/assistant/tools';
import type { Issue } from '../core/assistant/diagnostics';
import { runAssistantCommand } from '../core/assistant/assistantEngine';
import { emptyDialogueContext } from '../core/nlp/dialogueContext';
import type { ChatOp, ClarifyChoice, DialogueContext } from '../core/nlp/types';
import {
  deleteDatasetFromDb,
  listSavedDatasets,
  loadDatasetFromDb,
  saveDatasetToDb,
  type SavedDatasetMeta,
} from '../core/storage/datasetStorage';
import SolverWorker from '../core/solver/solver.worker.ts?worker';

export const DEMO_COURSE_CODES = ['MI1121', 'AC2060', 'AC2070', 'BF2020', 'SSH1131'];

export const DEFAULT_CONSTRAINTS: HardConstraints = {
  programs: [],
  wave: 'ALL',
  hideFreshman: false,
  onlyOpenSlots: false,
  allowAltWeeks: true,
  requireLunchBreak: false,
  minDays: 1,
  maxDays: 6,
  noOrphanDay: false,
  orphanMaxPeriods: 3,
  maxPeriodsPerDay: 12,
  minStartMin: 0,
  maxEndMin: 1440,
  timeMatrix: {},
  blockedTimeRanges: [],
  exceptClassIds: [],
  halfDayOff: [],
  detailBusy: [],
  useDetailBusy: false,
  excludeTerms: [],
  friendClassIds: [],
  friendMode: 'soft',
};

/**
 * Migrates persisted localStorage state from v0..v3 into v4 (matrix-based constraints, 13 criteria, active timeMatrix weight).
 */
export function migratePersistedState(persisted: unknown, fromVersion: number): Record<string, unknown> {
  if (!persisted || typeof persisted !== 'object') return {};
  const s = { ...(persisted as Record<string, unknown>) };

  const rawC = (s.constraints && typeof s.constraints === 'object' ? s.constraints : {}) as Partial<HardConstraints>;
  const hasExistingMatrix = rawC.timeMatrix && typeof rawC.timeMatrix === 'object' && Object.keys(rawC.timeMatrix).length > 0;
  const legacyMatrix =
    !hasExistingMatrix && ((rawC.halfDayOff?.length ?? 0) > 0 || (rawC.detailBusy?.length ?? 0) > 0)
      ? halfDayOffToMatrix(rawC.halfDayOff, rawC.detailBusy, Boolean(rawC.useDetailBusy))
      : {};

  const minDays = typeof rawC.minDays === 'number' ? Math.max(1, Math.min(6, rawC.minDays)) : 1;
  const maxDays = typeof rawC.maxDays === 'number' ? Math.max(minDays, Math.min(6, rawC.maxDays)) : 6;
  const migratedConstraints: HardConstraints = {
    ...DEFAULT_CONSTRAINTS,
    ...rawC,
    minDays,
    maxDays,
    noOrphanDay: Boolean(rawC.noOrphanDay),
    orphanMaxPeriods:
      typeof rawC.orphanMaxPeriods === 'number' && rawC.orphanMaxPeriods >= 2 && rawC.orphanMaxPeriods <= 4
        ? rawC.orphanMaxPeriods
        : 3,
    timeMatrix: hasExistingMatrix ? { ...rawC.timeMatrix! } : legacyMatrix,
    blockedTimeRanges: Array.isArray(rawC.blockedTimeRanges) ? [...rawC.blockedTimeRanges] : [],
    exceptClassIds: Array.isArray(rawC.exceptClassIds) ? [...rawC.exceptClassIds] : [],
    halfDayOff: [],
    detailBusy: [],
    useDetailBusy: false,
  };
  s.constraints = migratedConstraints;

  // Migrate weights & priority mode
  let nextWeights = fillMissingWeights(s.weights as Partial<SortWeights> | undefined);
  if (s.sortMode === 'priority' && Array.isArray(s.priority) && s.priority.length === 3) {
    const prio = s.priority as [SortCriterionKey, SortCriterionKey, SortCriterionKey];
    const prioWeights = fillMissingWeights();
    prioWeights[prio[0]] = 100;
    prioWeights[prio[1]] = 65;
    prioWeights[prio[2]] = 30;
    nextWeights = prioWeights;
    s.sortMode = 'weights';
    s.activePresetId = null;
  }
  // Ensure soft TimeMatrix preferences actually take effect for migrated users from v0..v3
  if (fromVersion < 4 && (nextWeights.timeMatrix ?? 0) === 0) {
    nextWeights.timeMatrix = 100;
  }
  s.weights = nextWeights;

  // Auto-enable TN lab tracks once for existing users upgrading from v0..v4
  if (fromVersion < 5) {
    s.labAutoDefaultApplied = false;
  }

  if (typeof s.activeDatasetId !== 'string' || !s.activeDatasetId) {
    s.activeDatasetId = 'hust-default';
  }

  // Migrate customPresets
  if (Array.isArray(s.customPresets)) {
    s.customPresets = (s.customPresets as SortPreset[]).map((p) => ({
      ...p,
      weights: fillMissingWeights(p.weights),
    }));
  }

  // Recompute bookmark breakdown & metrics so new fields are always populated
  if (Array.isArray(s.bookmarks)) {
    const friendIds = migratedConstraints.friendClassIds || [];
    s.bookmarks = (s.bookmarks as BookmarkedSchedule[]).map((bm) => {
      if (!bm?.schedule?.units) return bm;
      const { metrics, breakdown } = evaluateSchedule(bm.schedule.units, friendIds, {
        timeMatrix: migratedConstraints.timeMatrix,
        orphanMaxPeriods: migratedConstraints.orphanMaxPeriods,
      });
      return {
        ...bm,
        schedule: {
          ...bm.schedule,
          metrics,
          breakdown,
          score: computeWeightedScore(breakdown, nextWeights),
        },
      };
    });
  }

  return s;
}

export interface ToastState {
  id: number;
  message: string;
  canUndo: boolean;
  action?: { label: string; onClick: () => void };
}

export interface ChatMessageChip {
  label: string;
  op: ChatOp;
  removed?: boolean;
}

export interface ChatMessage {
  id: number;
  role: 'user' | 'bot';
  text: string;
  tags: string[];
  loading?: boolean;
  proposals?: ActionProposal[];
  conflictSuggestions?: ConflictSuggestion[];
  tradeoffs?: TradeoffOption[];
  chips?: ChatMessageChip[];
  note?: string;
  clarify?: { question: string; options: ClarifyChoice[] };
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
  customPresets: SortPreset[];
}

interface SchedulerState {
  // Persisted
  selectedCourses: string[];
  pinnedClasses: Record<string, string>;
  excludedClasses: string[];
  includeLabCourses: string[];
  labAutoDefaultApplied: boolean;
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
  activeDatasetId: string;

  // Runtime
  dataset: ParsedDataset | null;
  savedDatasets: SavedDatasetMeta[];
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
  dialogueContext: DialogueContext;
  preview: { proposal: ActionProposal } | null;

  // Actions
  initDataset: () => Promise<void>;
  loadDefaultDataset: () => Promise<void>;
  setCustomDataset: (ds: ParsedDataset) => void;
  switchSavedDataset: (id: string) => Promise<void>;
  removeSavedDataset: (id: string) => Promise<void>;
  updateDatasetThemeColor: (hex: string) => void;
  setStep: (step: 1 | 2) => void;
  toggleTheme: () => void;
  showToast: (message: string, canUndo?: boolean, action?: ToastState['action']) => void;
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
  updateTimeMatrix: (nextMatrix: TimeMatrix, saveUndo?: boolean) => void;
  clearTimeMatrix: () => void;
  removeExceptClassId: (classId: string) => void;
  removeBlockedTimeRange: (index: number) => void;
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
  deleteCustomPreset: (id: string) => void;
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

  // Assistant & Preview
  sendChatCommand: (text: string) => void;
  applyChatChoice: (choice: ClarifyChoice) => void;
  removeChatChip: (msgId: number, chipIdx: number) => void;
  runFixIssue: (issue: Issue) => Promise<void>;
  setPreview: (proposal: ActionProposal | null) => void;
  applyProposal: (proposal: ActionProposal) => void;
  resetChat: () => void;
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
let lastWeightUndoAt = 0;
let pendingSelectScheduleId: string | null = null;
let pendingFallbackUnits: ScheduleUnit[] | null = null;
let pendingChatSummaryMsgId: number | null = null;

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
      timeMatrix: { ...s.constraints.timeMatrix },
      blockedTimeRanges: s.constraints.blockedTimeRanges.map((r) => ({ ...r })),
      exceptClassIds: [...s.constraints.exceptClassIds],
      halfDayOff: [...s.constraints.halfDayOff],
      detailBusy: [...s.constraints.detailBusy],
      excludeTerms: [...s.constraints.excludeTerms],
      friendClassIds: [...s.constraints.friendClassIds],
    },
    sortMode: s.sortMode,
    activePresetId: s.activePresetId,
    weights: { ...s.weights },
    priority: [...s.priority] as [SortCriterionKey, SortCriterionKey, SortCriterionKey],
    customPresets: s.customPresets.map((p) => ({ ...p, weights: { ...p.weights } })),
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
        labAutoDefaultApplied: true,
        constraints: { ...DEFAULT_CONSTRAINTS },
        sortMode: 'presets',
        activePresetId: 'balanced',
        weights: { ...SORT_PRESETS[0].weights },
        priority: ['fewDays', 'sleepIn', 'minGaps'],
        customPresets: [],
        bookmarks: [],
        theme: 'light',
        searchLimit: DEFAULT_SEARCH_LIMIT,
        activeDatasetId: 'hust-default',

        dataset: null,
        savedDatasets: [],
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
        dialogueContext: emptyDialogueContext(),
        preview: null,
        chatMessages: [
          {
            id: 1,
            role: 'bot',
            text: 'Mô tả lịch bạn muốn bằng lời, mình sẽ chỉnh bộ lọc hoặc tìm cách sửa lịch. Mình không bịa mã lớp, mọi đề xuất đều là lịch có thật.',
            tags: [],
          },
        ],

        initDataset: async () => {
          set({ datasetLoading: true, datasetError: null });
          const savedList = await listSavedDatasets();
          set({ savedDatasets: savedList });

          const activeId = get().activeDatasetId;
          if (activeId && activeId !== 'hust-default') {
            const stored = await loadDatasetFromDb(activeId);
            if (stored) {
              const validSelected = get().selectedCourses.filter((code) => Boolean(stored.courses[code]));
              const nextLabs = get().includeLabCourses.filter(
                (c) => validSelected.includes(c) && Boolean(stored.courses[c]?.hasLabTrack)
              );
              set({
                dataset: stored,
                datasetLoading: false,
                selectedCourses: validSelected,
                includeLabCourses: nextLabs,
              });
              scheduleSolve(10);
              return;
            }
          }
          await get().loadDefaultDataset();
        },

        loadDefaultDataset: async () => {
          set({ datasetLoading: true, datasetError: null });
          try {
            const res = await fetch('./data/hust-20242.json');
            if (!res.ok) throw new Error(`HTTP ${res.status}`);
            const rawDs = (await res.json()) as ParsedDataset;
            const ds: ParsedDataset = {
              ...rawDs,
              id: 'hust-default',
              schoolId: rawDs.schoolId || 'hust',
              schoolName: rawDs.schoolName || 'ĐH Bách khoa Hà Nội',
              schoolShortName: rawDs.schoolShortName || 'HUST',
              periodSystem: rawDs.periodSystem || 'shift-split',
              scheduleMeta: HUST_SCHEDULE_META,
            };
            const currentSelected = get().selectedCourses.filter((code) => Boolean(ds.courses[code]));
            const nextSelected = currentSelected.length > 0 ? currentSelected : DEMO_COURSE_CODES.filter((c) => Boolean(ds.courses[c]));
            const existingLabs = get().includeLabCourses.filter(
              (c) => nextSelected.includes(c) && Boolean(ds.courses[c]?.hasLabTrack)
            );
            const autoApplied = get().labAutoDefaultApplied;
            const nextLabs = autoApplied
              ? existingLabs
              : Array.from(
                  new Set([
                    ...existingLabs,
                    ...nextSelected.filter((c) => Boolean(ds.courses[c]?.hasLabTrack)),
                  ])
                );
            set({
              dataset: ds,
              activeDatasetId: 'hust-default',
              datasetLoading: false,
              selectedCourses: nextSelected,
              includeLabCourses: nextLabs,
              labAutoDefaultApplied: true,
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
          const id = ds.id || `ds-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
          const enriched: ParsedDataset = { ...ds, id };
          const validSelected = get().selectedCourses.filter((code) => Boolean(enriched.courses[code]));
          const prevC = get().constraints;
          set({
            dataset: enriched,
            activeDatasetId: id,
            datasetError: null,
            selectedCourses: validSelected,
            pinnedClasses: {},
            excludedClasses: [],
            includeLabCourses: validSelected.filter((c) => Boolean(enriched.courses[c]?.hasLabTrack)),
            labAutoDefaultApplied: true,
            currentIdx: 0,
            step: validSelected.length > 0 ? get().step : 1,
            constraints: {
              ...prevC,
              programs: [],
              wave: 'ALL',
              hideFreshman: enriched.cohortMax ? prevC.hideFreshman : false,
            },
          });
          const label = enriched.schoolShortName || enriched.schoolName || enriched.title;
          get().showToast(`Đã nạp ${label} · ${enriched.courseList.length} môn.`);
          void saveDatasetToDb(enriched).then(async () => {
            const list = await listSavedDatasets();
            set({ savedDatasets: list });
          });
          scheduleSolve(10);
        },

        switchSavedDataset: async (id) => {
          if (id === 'hust-default') {
            await get().loadDefaultDataset();
            get().showToast('Đã chuyển về HUST · Kỳ 20242.');
            return;
          }
          set({ datasetLoading: true, datasetError: null });
          const ds = await loadDatasetFromDb(id);
          if (!ds) {
            set({ datasetLoading: false });
            get().showToast('Không tìm thấy dữ liệu đã lưu này.');
            return;
          }
          const validSelected = get().selectedCourses.filter((code) => Boolean(ds.courses[code]));
          const prevC = get().constraints;
          set({
            dataset: ds,
            activeDatasetId: id,
            datasetLoading: false,
            selectedCourses: validSelected,
            pinnedClasses: {},
            excludedClasses: [],
            includeLabCourses: validSelected.filter((c) => Boolean(ds.courses[c]?.hasLabTrack)),
            currentIdx: 0,
            step: validSelected.length > 0 ? get().step : 1,
            constraints: {
              ...prevC,
              programs: [],
              wave: 'ALL',
              hideFreshman: ds.cohortMax ? prevC.hideFreshman : false,
            },
          });
          const label = ds.schoolShortName || ds.schoolName || ds.title;
          get().showToast(`Đã chuyển sang ${label} (${ds.courseList.length} môn).`);
          scheduleSolve(10);
        },

        removeSavedDataset: async (id) => {
          await deleteDatasetFromDb(id);
          const list = await listSavedDatasets();
          set({ savedDatasets: list });
          if (get().activeDatasetId === id) {
            await get().loadDefaultDataset();
          }
          get().showToast('Đã xóa bộ dữ liệu đã lưu.');
        },

        updateDatasetThemeColor: (hex) => {
          const ds = get().dataset;
          if (!ds) return;
          const updated: ParsedDataset = { ...ds, themeColor: hex };
          set({ dataset: updated });
          if (updated.id && updated.id !== 'hust-default') {
            void saveDatasetToDb(updated).then(async () => {
              const list = await listSavedDatasets();
              set({ savedDatasets: list });
            });
          }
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

        showToast: (message, canUndo = false, action) => {
          const id = toastSeq++;
          set({ toast: { id, message, canUndo, action } });
          if (toastTimer) clearTimeout(toastTimer);
          toastTimer = setTimeout(() => {
            if (get().toast?.id === id) set({ toast: null });
          }, canUndo || action ? 8000 : 5000);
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
            customPresets: prev.customPresets,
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
          set((s) => ({
            selectedCourses: [...s.selectedCourses, code],
            includeLabCourses:
              ds.courses[code]?.hasLabTrack && !s.includeLabCourses.includes(code)
                ? [...s.includeLabCourses, code]
                : s.includeLabCourses,
          }));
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
            const addedLabs = added.filter((c) => Boolean(ds.courses[c]?.hasLabTrack));
            set((s) => ({
              selectedCourses: [...s.selectedCourses, ...added],
              includeLabCourses:
                addedLabs.length > 0
                  ? Array.from(new Set([...s.includeLabCourses, ...addedLabs]))
                  : s.includeLabCourses,
            }));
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
          let valid = DEMO_COURSE_CODES.filter((c) => Boolean(ds.courses[c]));
          if (valid.length === 0) {
            const multiClass = [...ds.courseList]
              .sort((a, b) => b.mainCount - a.mainCount)
              .slice(0, 5)
              .map((c) => c.code);
            valid = multiClass;
          }
          set({
            selectedCourses: valid,
            includeLabCourses: valid.filter((c) => Boolean(ds.courses[c]?.hasLabTrack)),
            labAutoDefaultApplied: true,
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
            const nextPinned = { ...s.pinnedClasses };
            if (exists) delete nextPinned[`${code}:TN`];
            return {
              includeLabCourses: exists
                ? s.includeLabCourses.filter((c) => c !== code)
                : [...s.includeLabCourses, code],
              pinnedClasses: nextPinned,
              currentIdx: 0,
            };
          });
          scheduleSolve();
        },

        pinClass: (courseCode, classId) => {
          pushUndo();
          set((s) => {
            const baseCode = courseCode.endsWith(':TN') ? courseCode.slice(0, -3) : null;
            const shouldEnableLab =
              baseCode !== null &&
              Boolean(s.dataset?.courses[baseCode]?.hasLabTrack) &&
              !s.includeLabCourses.includes(baseCode);
            return {
              pinnedClasses: { ...s.pinnedClasses, [courseCode]: classId },
              excludedClasses: s.excludedClasses.filter((id) => id !== classId),
              includeLabCourses: shouldEnableLab ? [...s.includeLabCourses, baseCode] : s.includeLabCourses,
              currentIdx: 0,
            };
          });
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
          set((s) => {
            const next = { ...s.constraints, ...patch };
            if (patch.maxDays !== undefined && patch.minDays === undefined) {
              next.minDays = Math.min(next.minDays, next.maxDays);
            } else if (patch.minDays !== undefined && patch.maxDays === undefined) {
              next.maxDays = Math.max(next.maxDays, next.minDays);
            }
            return {
              constraints: next,
              currentIdx: 0,
            };
          });
          scheduleSolve();
        },

        updateTimeMatrix: (nextMatrix, saveUndo = true) => {
          if (saveUndo) pushUndo();
          set((s) => ({
            constraints: { ...s.constraints, timeMatrix: nextMatrix, halfDayOff: [], detailBusy: [], useDetailBusy: false },
            weights:
              hasSoftMatrixCells(nextMatrix) && (s.weights.timeMatrix ?? 0) === 0
                ? { ...s.weights, timeMatrix: 100 }
                : s.weights,
            currentIdx: 0,
          }));
          scheduleSolve();
        },

        clearTimeMatrix: () => {
          pushUndo();
          set((s) => ({
            constraints: { ...s.constraints, timeMatrix: {}, halfDayOff: [], detailBusy: [], useDetailBusy: false },
            currentIdx: 0,
          }));
          scheduleSolve();
        },

        removeExceptClassId: (classId) => {
          pushUndo();
          set((s) => ({
            constraints: {
              ...s.constraints,
              exceptClassIds: s.constraints.exceptClassIds.filter((id) => id !== classId),
            },
            currentIdx: 0,
          }));
          get().showToast(`Đã bỏ ngoại lệ giờ cho lớp ${classId}.`, true);
          scheduleSolve();
        },

        removeBlockedTimeRange: (index) => {
          pushUndo();
          set((s) => ({
            constraints: {
              ...s.constraints,
              blockedTimeRanges: s.constraints.blockedTimeRanges.filter((_, i) => i !== index),
            },
            currentIdx: 0,
          }));
          get().showToast('Đã xóa khung giờ bận cụ thể.', true);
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
            const [dStr, half] = key.split('-');
            const d = Number(dStr);
            const slots = half === 'am' ? [1, 2] : [3, 4, 5];
            const nextMat: TimeMatrix = { ...s.constraints.timeMatrix };
            const allBlocked = slots.every((k) => nextMat[`${d}-${k}`] === 'block');
            for (const k of slots) {
              if (allBlocked) delete nextMat[`${d}-${k}`];
              else nextMat[`${d}-${k}`] = 'block';
            }
            return {
              constraints: { ...s.constraints, timeMatrix: nextMat, halfDayOff: [], detailBusy: [], useDetailBusy: false },
              currentIdx: 0,
            };
          });
          scheduleSolve();
        },

        clearHalfDays: () => {
          pushUndo();
          set((s) => ({
            constraints: { ...s.constraints, timeMatrix: {}, halfDayOff: [], detailBusy: [], useDetailBusy: false },
            currentIdx: 0,
          }));
          scheduleSolve();
        },

        setDetailBusy: (keys) => {
          set((s) => {
            const nextMat: TimeMatrix = {};
            for (const [k, v] of Object.entries(s.constraints.timeMatrix || {})) {
              if (v !== 'block') nextMat[k] = v;
            }
            for (const k of keys) nextMat[k] = 'block';
            return {
              constraints: { ...s.constraints, timeMatrix: nextMat, halfDayOff: [], detailBusy: [], useDetailBusy: false },
              currentIdx: 0,
            };
          });
          scheduleSolve();
        },

        applyConflictFix: (fix) => {
          pushUndo();
          const s = get();
          switch (fix.type) {
            case 'clearMatrixBlock': {
              const nextMat = { ...s.constraints.timeMatrix };
              delete nextMat[fix.key];
              set({
                constraints: { ...s.constraints, timeMatrix: nextMat },
                currentIdx: 0,
              });
              break;
            }
            case 'clearAllBlocks': {
              const softOnly: TimeMatrix = {};
              for (const [k, v] of Object.entries(s.constraints.timeMatrix || {})) {
                if (v !== 'block') softOnly[k] = v;
              }
              set({
                constraints: { ...s.constraints, timeMatrix: softOnly, blockedTimeRanges: [], halfDayOff: [], detailBusy: [], useDetailBusy: false },
                currentIdx: 0,
              });
              break;
            }
            case 'clearBlockedRanges':
              set({
                constraints: { ...s.constraints, blockedTimeRanges: [] },
                currentIdx: 0,
              });
              break;
            case 'relaxMinDays':
              set({
                constraints: { ...s.constraints, minDays: 1 },
                currentIdx: 0,
              });
              break;
            case 'relaxNoOrphanDay':
              set({
                constraints: { ...s.constraints, noOrphanDay: false },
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
          const s = get();
          const all = [...SORT_PRESETS, ...s.customPresets];
          const found = all.find((p) => p.id === presetId);
          if (!found) return;
          pushUndo();
          const prevIdx = s.currentIdx;
          const viewingId = s.results[prevIdx]?.id;
          const nextWeights = fillMissingWeights(found.weights);
          const reranked = rerankSchedules(s.results, 'presets', nextWeights, s.priority);
          const newIdx = viewingId ? reranked.findIndex((r) => r.id === viewingId) : 0;
          const resolvedIdx = newIdx >= 0 ? newIdx : 0;
          set({
            sortMode: 'presets',
            activePresetId: found.id,
            weights: nextWeights,
            results: reranked,
            currentIdx: resolvedIdx,
          });
          if (newIdx > 0 && newIdx !== prevIdx) {
            get().showToast(`Phương án bạn đang xem giờ đứng thứ ${newIdx + 1}`, false, {
              label: 'Xem phương án đứng đầu',
              onClick: () => get().setCurrentIdx(0),
            });
          }
          if (needsFullResolve(get())) scheduleSolve(100);
        },

        setWeights: (patch) => {
          const now = Date.now();
          if (now - lastWeightUndoAt > 1500) {
            pushUndo();
          }
          lastWeightUndoAt = now;
          const s = get();
          const prevIdx = s.currentIdx;
          const viewingId = s.results[prevIdx]?.id;
          const nextWeights = { ...s.weights, ...patch };
          const reranked = rerankSchedules(s.results, 'weights', nextWeights, s.priority);
          const newIdx = viewingId ? reranked.findIndex((r) => r.id === viewingId) : 0;
          const resolvedIdx = newIdx >= 0 ? newIdx : 0;
          set({
            sortMode: 'weights',
            // Keep activePresetId as the base preset hint for "Tùy chỉnh (từ ...)"
            weights: nextWeights,
            results: reranked,
            currentIdx: resolvedIdx,
          });
          if (newIdx > 0 && newIdx !== prevIdx) {
            get().showToast(`Phương án bạn đang xem giờ đứng thứ ${newIdx + 1}`, false, {
              label: 'Xem phương án đứng đầu',
              onClick: () => get().setCurrentIdx(0),
            });
          }
          if (needsFullResolve(get())) scheduleSolve(180);
        },

        setPriority: (priority) => {
          const nextWeights = fillMissingWeights();
          nextWeights[priority[0]] = 100;
          nextWeights[priority[1]] = 65;
          nextWeights[priority[2]] = 30;
          get().setWeights(nextWeights);
        },

        saveCustomPreset: (label) => {
          const idx = get().customPresets.length + 1;
          const np: SortPreset = {
            id: `custom-${Date.now()}`,
            label: label?.trim() || `Mẫu của tôi ${idx}`,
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

        deleteCustomPreset: (id) => {
          const target = get().customPresets.find((p) => p.id === id);
          if (!target) return;
          pushUndo();
          set((s) => ({
            customPresets: s.customPresets.filter((p) => p.id !== id),
            activePresetId: s.activePresetId === id ? null : s.activePresetId,
          }));
          get().showToast(`Đã xóa mẫu "${target.label}".`, true);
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
            schoolMeta: getDatasetSchoolMeta(s.dataset),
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
            let nextIdx = 0;
            if (pendingSelectScheduleId) {
              const found = output.results.findIndex((r) => r.id === pendingSelectScheduleId);
              if (found >= 0) {
                nextIdx = found;
                pendingSelectScheduleId = null;
                pendingFallbackUnits = null;
              } else if (pendingFallbackUnits && pendingFallbackUnits.length > 0) {
                // Guarantee exact timetable by pinning all classes of the proposed schedule once.
                const fallbackUnits = pendingFallbackUnits;
                pendingFallbackUnits = null;
                const nextPins: Record<string, string> = {};
                for (const u of fallbackUnits) {
                  nextPins[u.isLabTrack ? `${u.courseCode}:TN` : u.courseCode] = u.primaryClassId;
                }
                set({ pinnedClasses: nextPins });
                scheduleSolve(10);
                return;
              } else {
                pendingSelectScheduleId = null;
              }
            }
            const summaryMsgId = pendingChatSummaryMsgId;
            pendingChatSummaryMsgId = null;
            set((st) => ({
              solving: false,
              progress: null,
              results: output.results,
              totalFound: output.totalFound,
              capped: output.capped,
              pruned: output.pruned,
              elapsedMs: output.elapsedMs,
              conflict: output.conflict,
              courseCandidateCounts: output.courseCandidateCounts || {},
              currentIdx: nextIdx,
              chatMessages:
                summaryMsgId !== null
                  ? st.chatMessages.map((m) => {
                      if (m.id !== summaryMsgId) return m;
                      if (output.results.length === 0) {
                        return {
                          ...m,
                          text: 'Đã cập nhật bộ lọc nhưng còn 0 lịch hợp lệ. Bạn có thể bấm × trên chip hoặc chọn gợi ý bên dưới:',
                          conflictSuggestions: output.conflict?.suggestions ?? [],
                        };
                      }
                      const top = output.results[0];
                      const avoidedCells = (m.chips ?? [])
                        .flatMap((c) => (!c.removed && c.op.kind === 'matrix' && c.op.value === -1 ? c.op.cells : []));
                      const stillHitsAvoid = avoidedCells.length > 0 && top.metrics.matrixHits.avoid > 0;
                      const baseText = `Đã cập nhật bộ lọc. Còn ${output.totalFound.toLocaleString('vi-VN')}${output.capped || output.pruned ? '+' : ''} lịch, phương án đầu ${top.score} điểm.`;
                      return {
                        ...m,
                        text: stillHitsAvoid
                          ? `${baseText} Lưu ý: phương án đầu vẫn còn ${top.metrics.matrixHits.avoid} ca rơi vào ô Né vì các lịch khác thấp điểm hơn hoặc bị trùng.`
                          : baseText,
                        clarify: stillHitsAvoid
                          ? {
                              question: 'Muốn bỏ hẳn các ca ở ô Né này?',
                              options: [
                                {
                                  label: 'Chặn cứng luôn',
                                  ops: [{ kind: 'matrix', cells: avoidedCells, value: 'block' }],
                                },
                              ],
                            }
                          : m.clarify,
                      };
                    })
                  : st.chatMessages,
            }));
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

        setPreview: (proposal) => {
          set({ preview: proposal ? { proposal } : null });
        },

        applyProposal: (proposal) => {
          const s = get();
          pushUndo();
          const applyOps = (ops: StoreOp[]) => {
            const nextPinned = { ...s.pinnedClasses };
            let nextExcluded = [...s.excludedClasses];
            let nextConstraints: HardConstraints = {
              ...s.constraints,
              timeMatrix: { ...s.constraints.timeMatrix },
              blockedTimeRanges: s.constraints.blockedTimeRanges.map((r) => ({ ...r })),
              exceptClassIds: [...s.constraints.exceptClassIds],
            };
            let nextWeights: SortWeights = { ...s.weights };

            for (const op of ops) {
              switch (op.kind) {
                case 'pin':
                  nextPinned[op.courseCode] = op.classId;
                  nextExcluded = nextExcluded.filter((id) => id !== op.classId);
                  break;
                case 'unpin':
                  delete nextPinned[op.courseCode];
                  break;
                case 'exclude':
                  if (!nextExcluded.includes(op.classId)) nextExcluded.push(op.classId);
                  for (const [k, v] of Object.entries(nextPinned)) {
                    if (v === op.classId) delete nextPinned[k];
                  }
                  break;
                case 'except':
                  if (!nextConstraints.exceptClassIds.includes(op.classId)) {
                    nextConstraints.exceptClassIds.push(op.classId);
                  }
                  break;
                case 'updateConstraints':
                  nextConstraints = { ...nextConstraints, ...op.patch };
                  break;
                case 'setWeight':
                  nextWeights[op.key] = op.value;
                  break;
                case 'setMatrix':
                  for (const k of op.cells) {
                    if (op.value === 0) delete nextConstraints.timeMatrix[k];
                    else nextConstraints.timeMatrix[k] = op.value;
                  }
                  break;
              }
            }
            return { nextPinned, nextExcluded, nextConstraints, nextWeights };
          };

          const { nextPinned, nextExcluded, nextConstraints, nextWeights } = applyOps(proposal.apply);
          pendingSelectScheduleId = proposal.schedule.id;
          pendingFallbackUnits = proposal.schedule.units;
          set({
            pinnedClasses: nextPinned,
            excludedClasses: nextExcluded,
            constraints: nextConstraints,
            weights: nextWeights,
            preview: null,
          });
          get().showToast(`Đã áp dụng ${proposal.title}.`, true);
          scheduleSolve(10);
        },

        runFixIssue: async (issue) => {
          const s = get();
          if (!s.dataset) return;
          const userMsg: ChatMessage = {
            id: chatSeq++,
            role: 'user',
            text: `Tìm cách sửa: ${issue.title}`,
            tags: [],
          };
          const loadingId = chatSeq++;
          const loadingMsg: ChatMessage = {
            id: loadingId,
            role: 'bot',
            text: 'Đang tìm cách sửa…',
            tags: [],
            loading: true,
          };
          set((st) => ({ chatMessages: [...st.chatMessages, userMsg, loadingMsg] }));

          const cur = s.results[s.currentIdx] || null;
          const result = await fixIssue(issue, {
            dataset: s.dataset,
            selectedCourses: s.selectedCourses,
            includeLabCourses: s.includeLabCourses,
            pinnedClasses: s.pinnedClasses,
            excludedClasses: s.excludedClasses,
            constraints: s.constraints,
            weights: s.weights,
            currentSchedule: cur,
            existingResults: s.results,
          });

          set((st) => ({
            dialogueContext: {
              ...st.dialogueContext,
              lastProposals: result.proposals,
              focusedProposalIdx: result.proposals.length > 0 ? 0 : null,
              lastMentionedCourses: result.mentionedCourses ?? st.dialogueContext.lastMentionedCourses,
              lastMentionedDays: result.mentionedDays ?? st.dialogueContext.lastMentionedDays,
            },
            chatMessages: st.chatMessages.map((m) =>
              m.id === loadingId
                ? {
                    ...m,
                    text: result.summary,
                    loading: false,
                    proposals: result.proposals,
                    conflictSuggestions: result.conflictSuggestions,
                  }
                : m
            ),
          }));
        },

        resetChat: () => {
          set({
            preview: null,
            dialogueContext: emptyDialogueContext(),
            chatMessages: [
              {
                id: chatSeq++,
                role: 'bot',
                text: 'Mô tả lịch bạn muốn bằng lời, mình sẽ chỉnh bộ lọc hoặc tìm cách sửa lịch. Mình không bịa mã lớp, mọi đề xuất đều là lịch có thật.',
                tags: [],
              },
            ],
          });
        },

        applyChatChoice: (choice) => {
          if (choice.ops.length === 0) return;
          const s = get();
          let pushedUndo = false;
          for (const op of choice.ops) {
            if (op.kind === 'tool') {
              if (!s.dataset) continue;
              const loadingId = chatSeq++;
              set((st) => ({
                chatMessages: [
                  ...st.chatMessages,
                  { id: loadingId, role: 'bot', text: 'Đang tìm phương án…', tags: [], loading: true },
                ],
              }));
              const toolCtx = {
                dataset: s.dataset,
                selectedCourses: s.selectedCourses,
                includeLabCourses: s.includeLabCourses,
                pinnedClasses: s.pinnedClasses,
                excludedClasses: s.excludedClasses,
                constraints: s.constraints,
                weights: s.weights,
                currentSchedule: s.results[s.currentIdx] || null,
              };
              const run = async () => {
                if (op.tool === 'swapCourse' && op.args?.courseCode) {
                  return swapCourse(op.args.courseCode, op.args.want ?? {}, toolCtx);
                }
                if (op.tool === 'refineProposal') {
                  const idx = op.args?.proposalIdx ?? s.dialogueContext.focusedProposalIdx ?? 0;
                  const prop = s.dialogueContext.lastProposals[idx];
                  if (prop) {
                    return refineProposal(prop, op.args?.keepCourses ?? [], { swap: op.args?.swap }, toolCtx);
                  }
                }
                return null;
              };
              void run().then((result) => {
                if (!result) {
                  set((st) => ({
                    chatMessages: st.chatMessages.map((m) =>
                      m.id === loadingId ? { ...m, text: 'Không thực hiện được lựa chọn này.', loading: false } : m
                    ),
                  }));
                  return;
                }
                set((st) => ({
                  dialogueContext: {
                    ...st.dialogueContext,
                    lastProposals: result.proposals,
                    focusedProposalIdx: result.proposals.length > 0 ? 0 : null,
                    lastMentionedCourses: result.mentionedCourses ?? st.dialogueContext.lastMentionedCourses,
                    lastMentionedDays: result.mentionedDays ?? st.dialogueContext.lastMentionedDays,
                  },
                  chatMessages: st.chatMessages.map((m) =>
                    m.id === loadingId
                      ? {
                          ...m,
                          text: result.summary,
                          loading: false,
                          proposals: result.proposals,
                          conflictSuggestions: result.conflictSuggestions,
                        }
                      : m
                  ),
                }));
              });
            } else {
              if (!pushedUndo) {
                pushUndo();
                pushedUndo = true;
              }
              if (op.kind === 'matrix') {
                const nextMat: TimeMatrix = { ...get().constraints.timeMatrix };
                for (const k of op.cells) {
                  if (op.value === 0) delete nextMat[k];
                  else nextMat[k] = op.value;
                }
                get().updateConstraints({ timeMatrix: nextMat });
              } else if (op.kind === 'constraint') {
                get().updateConstraints(op.patch);
              } else if (op.kind === 'weight') {
                get().setWeights({ [op.key]: op.level });
              } else if (op.kind === 'preset') {
                get().applyPreset(op.id);
              }
            }
          }
          if (pushedUndo) {
            get().showToast(`Đã áp dụng: ${choice.label}`, true);
          }
        },

        removeChatChip: (msgId, chipIdx) => {
          const s = get();
          const msg = s.chatMessages.find((m) => m.id === msgId);
          const chip = msg?.chips?.[chipIdx];
          if (!chip || chip.removed) return;

          pushUndo();
          const op = chip.op;
          if (op.kind === 'matrix') {
            const nextMat: TimeMatrix = { ...get().constraints.timeMatrix };
            for (const k of op.cells) delete nextMat[k];
            get().updateConstraints({ timeMatrix: nextMat });
          } else if (op.kind === 'constraint') {
            const resetPatch: Partial<HardConstraints> = {};
            if (op.patch.maxDays !== undefined) resetPatch.maxDays = 6;
            if (op.patch.minDays !== undefined) resetPatch.minDays = 1;
            if (op.patch.maxEndMin !== undefined) resetPatch.maxEndMin = 1440;
            if (op.patch.minStartMin !== undefined) resetPatch.minStartMin = 0;
            if (op.patch.maxPeriodsPerDay !== undefined) resetPatch.maxPeriodsPerDay = 12;
            if (op.patch.requireLunchBreak !== undefined) resetPatch.requireLunchBreak = false;
            if (op.patch.onlyOpenSlots !== undefined) resetPatch.onlyOpenSlots = false;
            if (op.patch.noOrphanDay !== undefined) resetPatch.noOrphanDay = false;
            if (op.patch.blockedTimeRanges !== undefined) {
              const toRemove = new Set(op.patch.blockedTimeRanges.map((r) => `${r.day}-${r.startMin}-${r.endMin}`));
              resetPatch.blockedTimeRanges = get().constraints.blockedTimeRanges.filter(
                (r) => !toRemove.has(`${r.day}-${r.startMin}-${r.endMin}`)
              );
            }
            if (op.patch.excludeTerms !== undefined) {
              const toRemove = new Set(op.patch.excludeTerms);
              resetPatch.excludeTerms = get().constraints.excludeTerms.filter((t) => !toRemove.has(t));
            }
            if (op.patch.friendClassIds !== undefined) {
              const toRemove = new Set(op.patch.friendClassIds);
              resetPatch.friendClassIds = get().constraints.friendClassIds.filter((id) => !toRemove.has(id));
            }
            get().updateConstraints(resetPatch);
          } else if (op.kind === 'except') {
            get().removeExceptClassId(op.classId);
          } else if (op.kind === 'exclude') {
            get().restoreClass(op.classId);
          } else if (op.kind === 'pin') {
            for (const [k, v] of Object.entries(get().pinnedClasses)) {
              if (v === op.classId) get().unpinClass(k);
            }
          }

          set((st) => ({
            chatMessages: st.chatMessages.map((m) =>
              m.id === msgId && m.chips
                ? {
                    ...m,
                    chips: m.chips.map((c, idx) => (idx === chipIdx ? { ...c, removed: true } : c)),
                  }
                : m
            ),
          }));
          get().showToast(`Đã bỏ: ${chip.label}`, true);
        },

        sendChatCommand: (text) => {
          const clean = text.trim();
          if (!clean) return;
          const s = get();
          if (!s.dataset) return;

          const userMsg: ChatMessage = { id: chatSeq++, role: 'user', text: clean, tags: [] };
          const loadingId = chatSeq++;
          const loadingMsg: ChatMessage = {
            id: loadingId,
            role: 'bot',
            text: 'Đang phân tích…',
            tags: [],
            loading: true,
          };
          set((st) => ({ chatMessages: [...st.chatMessages, userMsg, loadingMsg] }));

          const currentSchedule = s.results[s.currentIdx] || null;
          void runAssistantCommand({
            text: clean,
            dataset: s.dataset,
            selectedCourses: s.selectedCourses,
            includeLabCourses: s.includeLabCourses,
            pinnedClasses: s.pinnedClasses,
            excludedClasses: s.excludedClasses,
            constraints: s.constraints,
            weights: s.weights,
            currentSchedule,
            existingResults: s.results,
            totalFound: s.totalFound,
            context: s.dialogueContext,
          }).then((res) => {
            const directOps = res.directOps;
            if (directOps.length > 0 && !(directOps.length === 1 && directOps[0].kind === 'undo')) {
              pushUndo();
            }

            // Apply direct ops immediately
            let matrixPatch: TimeMatrix | null = null;
            let constraintPatch: Partial<HardConstraints> = {};
            let hasConstraintPatch = false;
            let triggeredSolve = false;
            let hasOnlyRerank = false;
            let isUndoOnly = directOps.length === 1 && directOps[0].kind === 'undo';

            for (const op of directOps) {
              if (op.kind === 'undo') {
                get().undo();
              } else if (op.kind === 'matrix') {
                matrixPatch = matrixPatch ?? { ...get().constraints.timeMatrix };
                for (const k of op.cells) {
                  if (op.value === 0) delete matrixPatch[k];
                  else matrixPatch[k] = op.value;
                }
              } else if (op.kind === 'constraint') {
                hasConstraintPatch = true;
                if (op.patch.blockedTimeRanges) {
                  const existing = constraintPatch.blockedTimeRanges ?? get().constraints.blockedTimeRanges;
                  constraintPatch = {
                    ...constraintPatch,
                    blockedTimeRanges: [...existing, ...op.patch.blockedTimeRanges],
                  };
                } else if (op.patch.excludeTerms) {
                  const existing = constraintPatch.excludeTerms ?? get().constraints.excludeTerms;
                  constraintPatch = {
                    ...constraintPatch,
                    excludeTerms: Array.from(new Set([...existing, ...op.patch.excludeTerms])),
                  };
                } else if (op.patch.friendClassIds) {
                  const existing = constraintPatch.friendClassIds ?? get().constraints.friendClassIds;
                  constraintPatch = {
                    ...constraintPatch,
                    friendClassIds: Array.from(new Set([...existing, ...op.patch.friendClassIds])),
                  };
                } else {
                  constraintPatch = { ...constraintPatch, ...op.patch };
                }
              } else if (op.kind === 'except') {
                const cur = constraintPatch.exceptClassIds ?? get().constraints.exceptClassIds;
                if (!cur.includes(op.classId)) {
                  hasConstraintPatch = true;
                  constraintPatch = { ...constraintPatch, exceptClassIds: [...cur, op.classId] };
                }
              } else if (op.kind === 'weight') {
                get().setWeights({ [op.key]: op.level });
                hasOnlyRerank = true;
              } else if (op.kind === 'preset') {
                get().applyPreset(op.id);
                hasOnlyRerank = true;
              } else if (op.kind === 'exclude') {
                get().excludeClass(op.classId);
                triggeredSolve = true;
              } else if (op.kind === 'pin') {
                const ds = get().dataset;
                if (ds) {
                  for (const code of get().selectedCourses) {
                    const info = ds.courses[code];
                    if (!info) continue;
                    const match = [...info.mainUnits, ...info.labUnits].find((u) => u.classIds.includes(op.classId));
                    if (match) {
                      get().pinClass(match.isLabTrack ? `${code}:TN` : code, match.primaryClassId);
                      triggeredSolve = true;
                      break;
                    }
                  }
                }
              }
            }

            if (matrixPatch || hasConstraintPatch) {
              triggeredSolve = true;
              if (!res.toolResult && directOps.length > 0 && !isUndoOnly) {
                pendingChatSummaryMsgId = loadingId;
              }
              const autoBoostTimeMatrix =
                matrixPatch !== null && hasSoftMatrixCells(matrixPatch) && (get().weights.timeMatrix ?? 0) === 0;
              if (autoBoostTimeMatrix) {
                set((st) => ({ weights: { ...st.weights, timeMatrix: 100 } }));
              }
              get().updateConstraints({
                ...(matrixPatch ? { timeMatrix: matrixPatch } : {}),
                ...constraintPatch,
              });
            }

            let replyText = res.reply;
            if (!res.toolResult && directOps.length > 0 && !isUndoOnly) {
              if (triggeredSolve) {
                pendingChatSummaryMsgId = loadingId;
              } else if (hasOnlyRerank) {
                const stAfter = get();
                replyText =
                  stAfter.results.length > 0
                    ? `Đã xếp hạng lại. Còn ${stAfter.totalFound.toLocaleString('vi-VN')}${stAfter.capped || stAfter.pruned ? '+' : ''} lịch, phương án đầu ${stAfter.results[0].score} điểm.`
                    : 'Đã cập nhật tiêu chí ưu tiên.';
              }
            }

            const chips: ChatMessageChip[] = res.parse.chips
              .filter((c) => res.parse.ops[c.opIndex] && res.parse.ops[c.opIndex].kind !== 'undo')
              .map((c) => ({
                label: c.label,
                op: res.parse.ops[c.opIndex],
              }));

            set((st) => ({
              dialogueContext: res.nextContextPatch
                ? { ...st.dialogueContext, ...res.nextContextPatch }
                : st.dialogueContext,
              chatMessages: st.chatMessages.map((m) =>
                m.id === loadingId
                  ? {
                      ...m,
                      text: replyText,
                      loading: false,
                      tags: chips.map((c) => c.label),
                      chips,
                      note: res.parse.note,
                      clarify: res.parse.clarify,
                      proposals: res.toolResult?.proposals,
                      conflictSuggestions: res.toolResult?.conflictSuggestions,
                      tradeoffs: res.toolResult?.tradeoffs,
                    }
                  : m
              ),
            }));
          });
        },
      };
    },
    {
      name: 'smart-tkb-hust-v2',
      version: 5,
      migrate: migratePersistedState,
      partialize: (s) => ({
        selectedCourses: s.selectedCourses,
        pinnedClasses: s.pinnedClasses,
        excludedClasses: s.excludedClasses,
        includeLabCourses: s.includeLabCourses,
        labAutoDefaultApplied: s.labAutoDefaultApplied,
        constraints: s.constraints,
        sortMode: s.sortMode,
        activePresetId: s.activePresetId,
        weights: s.weights,
        priority: s.priority,
        customPresets: s.customPresets,
        bookmarks: s.bookmarks,
        theme: s.theme,
        searchLimit: s.searchLimit,
        activeDatasetId: s.activeDatasetId,
      }),
    }
  )
);
