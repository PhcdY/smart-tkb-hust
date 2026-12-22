export type Shift = 'morning' | 'afternoon' | 'evening';

export type PeriodSystem = 'shift-split' | 'continuous' | 'slot';

export interface SlotLabelDef {
  id: number;
  shortLabel: string;
  timeLabel: string;
  group: 'am' | 'pm' | 'ev';
}

export interface SchoolScheduleMeta {
  earlySlotLabel: string;
  earlyStartMin: number;
  earlyCutoffMin: number;
  secondMorningStartMin: number;
  afternoonStartMin: number;
  afternoonEndMin: number;
  lunchWindow: [number, number];
  lunchMinGapMin: number;
  lunchCrossBounds: [number, number, number, number];
  slotRanges: Record<number, [number, number]>;
  slotNames: Record<number, string>;
}

export interface PeriodScheduleConfig {
  system: PeriodSystem;
  periods: Record<number, [number, number]>;
  afternoonPeriods?: Record<number, [number, number]>;
  eveningStartMin?: number;
  slotDurationMin?: number;
  slots?: Record<number, [number, number]>;
}

export interface ParseDiagnostics {
  totalRows: number;
  parsedCourses: number;
  parsedUnits: number;
  parsedSessions: number;
  skippedCancelled: number;
  skippedNoSchedule: number;
  skippedMissingKey: number;
  skippedBadTime: number;
  sampleErrors: Array<{ row: number; reason: string; preview: string }>;
}

export interface Session {
  day: number; // 2 (Mon) .. 7 (Sat), 8 (Sun)
  startMin: number; // minutes from 00:00
  endMin: number;
  startPeriod: number | null;
  endPeriod: number | null;
  shift: Shift;
  weeksMask: string; // BigInt encoded as hex string for JSON/Worker safety
  weeksLabel: string;
  room: string;
  building: string | null;
  sessionType: string;
}

export interface ScheduleUnit {
  unitId: string;
  courseCode: string;
  courseName: string;
  credits: number;
  classIds: string[];
  primaryClassId: string;
  linkedClassId: string | null;
  primaryType: string;
  isLabTrack: boolean;
  program: string;
  wave: string;
  note: string;
  lecturer: string;
  teachingType: string;
  enrolled: number;
  maxEnroll: number;
  isFreshman: boolean;
  sessions: Session[];
}

export interface CourseInfo {
  code: string;
  name: string;
  credits: number;
  mainUnits: ScheduleUnit[];
  labUnits: ScheduleUnit[];
  hasLinkedClasses: boolean;
  hasLabTrack: boolean;
}

export interface CourseIndexItem {
  code: string;
  name: string;
  nameNorm: string;
  credits: number;
  mainCount: number;
  labCount: number;
  hasLabTrack: boolean;
}

export interface ParsedDataset {
  id?: string;
  schoolId: string;
  schoolName?: string;
  schoolShortName?: string;
  themeColor?: string;
  sourceFileName?: string;
  periodSystem?: PeriodSystem;
  slotLabels?: SlotLabelDef[];
  scheduleMeta?: SchoolScheduleMeta;
  title: string;
  semester: string;
  cohortMax: number | null;
  programs: string[];
  waves: string[];
  courses: Record<string, CourseInfo>;
  courseList: CourseIndexItem[];
}

export interface ColumnMapping {
  courseCode: string;
  courseName: string;
  classId: string;
  linkedClassId: string;
  group: string;
  subGroup: string;
  classType: string;
  day: string;
  timeRange: string;
  scheduleText: string;
  startPeriod: string;
  endPeriod: string;
  periodCount: string;
  shift: string;
  room: string;
  building: string;
  targetAudience: string;
  weeks: string;
  startDate: string;
  endDate: string;
  weekStep: string;
  lecturer: string;
  credits: string;
  enrolled: string;
  maxEnroll: string;
  program: string;
  wave: string;
  status: string;
  note: string;
  teachingType: string;
}

/** One cell in the availability matrix. 'block' = busy (hard). -1 = avoid if possible, 1 = prefer (soft). Missing = neutral (0). */
export type MatrixCell = 'block' | -1 | 1;
/** Key "day-slot": day 2..7, slot 1..5 (5 = evening). E.g. "3-1" = Tuesday K1. */
export type TimeMatrix = Record<string, MatrixCell>;

export interface BlockedTimeRange {
  day: number;
  startMin: number;
  endMin: number;
}

export interface HardConstraints {
  programs: string[]; // empty = all programs
  wave: 'ALL' | 'AB' | 'A' | 'B';
  hideFreshman: boolean;
  onlyOpenSlots: boolean;
  allowAltWeeks: boolean;
  requireLunchBreak: boolean;
  minDays: number; // 1..6, default 1
  maxDays: number; // 1..6
  noOrphanDay: boolean; // default false
  orphanMaxPeriods: number; // 2..4, default 3
  maxPeriodsPerDay: number; // 4..12
  minStartMin: number; // e.g. 405 = 06:45
  maxEndMin: number; // e.g. 1050 = 17:30, 1260 = 21:00
  timeMatrix: TimeMatrix; // single source of truth for busy/avoid/prefer
  blockedTimeRanges: BlockedTimeRange[]; // exact minute blocks per day
  exceptClassIds: string[]; // class IDs exempt from time-blocking rules
  /** @deprecated Kept only for reading legacy persisted data during migration. */
  halfDayOff: string[];
  /** @deprecated Kept only for reading legacy persisted data during migration. */
  detailBusy: string[];
  /** @deprecated Kept only for reading legacy persisted data during migration. */
  useDetailBusy: boolean;
  excludeTerms: string[];
  friendClassIds: string[];
  friendMode: 'soft' | 'hard';
}

export type SortCriterionKey =
  | 'fewDays'
  | 'sleepIn'
  | 'finishEarly'
  | 'preferAfternoon'
  | 'minGaps'
  | 'lunchBreak'
  | 'balancedDays'
  | 'friendMatch'
  | 'minBuildingSwitch'
  | 'easyRegister'
  | 'timeMatrix'
  | 'noOrphanDays'
  | 'noMarathon';

export type SortWeights = Record<SortCriterionKey, number>;
export type SortMode = 'presets' | 'priority' | 'weights';
export type ScoreBreakdown = Record<SortCriterionKey, number>;

export interface SortPreset {
  id: string;
  label: string;
  weights: SortWeights;
  isCustom?: boolean;
}

export interface ScheduleMetrics {
  days: number;
  activeDays: number[];
  kip1Count: number;
  latestEndMin: number;
  totalGapMin: number;
  hasLunchIssue: boolean;
  buildingSwitches: number;
  friendMatches: number;
  friendTotal: number;
  openSlotAvgPct: number;
  dailyPeriods: Record<number, number>;
  totalCredits: number;
  allClassIds: string[];
  orphanDays: number[];
  rareDays: number[];
  maxConsecutivePeriods: number;
  matrixHits: { avoid: number; prefer: number };
  totalSessions: number;
  afternoonCount: number;
}

export interface RankedSchedule {
  id: string;
  units: ScheduleUnit[];
  score: number;
  breakdown: ScoreBreakdown;
  metrics: ScheduleMetrics;
}

export interface BookmarkedSchedule {
  id: string;
  label: string;
  savedAt: number;
  schedule: RankedSchedule;
}

export type ConflictFix =
  | { type: 'clearMatrixBlock'; key: string }
  | { type: 'clearAllBlocks' }
  | { type: 'clearBlockedRanges' }
  | { type: 'relaxMinDays' }
  | { type: 'relaxNoOrphanDay' }
  | { type: 'relaxFriendMode' }
  | { type: 'clearPin'; courseCode: string }
  | { type: 'relaxPrograms' }
  | { type: 'relaxWave' }
  | { type: 'relaxFreshman' }
  | { type: 'relaxMaxDays' }
  | { type: 'relaxMaxPeriods' }
  | { type: 'relaxTimeBounds' }
  | { type: 'relaxLunch' }
  | { type: 'relaxOnlyOpen' }
  | { type: 'clearExcludeTerms' }
  | { type: 'clearExcluded' }
  | { type: 'removeCourse'; courseCode: string }
  | { type: 'relaxAllSoft' };

export interface ConflictSuggestion {
  id: string;
  title: string;
  detail: string;
  actionLabel: string;
  fix: ConflictFix;
}

export interface ConflictReport {
  suggestions: ConflictSuggestion[];
}

export interface SolverInput {
  courseInfos: CourseInfo[];
  includeLabCourses: string[];
  pinnedClasses: Record<string, string>;
  excludedClasses: string[];
  constraints: HardConstraints;
  sortMode: SortMode;
  weights: SortWeights;
  priority: [SortCriterionKey, SortCriterionKey, SortCriterionKey];
  /** How many of the best schedules to keep. The search itself always visits every combination. */
  topK?: number;
  /** Optional early stop, only used internally by the conflict explainer. */
  maxValid?: number;
  /** Optional early stop, only used internally by the conflict explainer. */
  timeLimitMs?: number;
  /** Optional per-school schedule metadata (defaults to HUST when omitted). */
  schoolMeta?: SchoolScheduleMeta;
}

export interface SolverProgress {
  /** Valid schedules found so far. */
  found: number;
  /** Share of the search tree already visited, 0..1. */
  fraction: number;
  elapsedMs: number;
  /** Best schedules so far (sent about once a second). */
  partial?: RankedSchedule[];
}

export interface SolverOutput {
  results: RankedSchedule[];
  /** Distinct timetables scored. A lower bound of all valid ones when `pruned` is true. */
  totalFound: number;
  /** The search was stopped early, so the result may not be the true best. */
  capped: boolean;
  /** Some branches were skipped because they could not reach the top K (the top K is still exact). */
  pruned: boolean;
  elapsedMs: number;
  conflict: ConflictReport | null;
  courseCandidateCounts: Record<string, number>;
}

export interface RawClass {
  classId: string;
  linkedClassId: string;
  courseCode: string;
  courseName: string;
  credits: number;
  classType: string;
  program: string;
  wave: string;
  note: string;
  lecturer: string;
  teachingType: string;
  enrolled: number;
  maxEnroll: number;
  sessions: Session[];
}
