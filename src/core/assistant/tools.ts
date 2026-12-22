import type {
  ConflictSuggestion,
  CourseInfo,
  HardConstraints,
  MatrixCell,
  ParsedDataset,
  RankedSchedule,
  ScheduleUnit,
  SchoolScheduleMeta,
  SortCriterionKey,
  SortWeights,
  TimeMatrix,
} from '../types';
import { formatMinutes } from '../parser/weekTimeParser';
import { findReplacements, solveSchedules } from '../solver/solverEngine';
import { runSimulation } from '../solver/simulationClient';
import { diagnose, type Issue } from './diagnostics';
import { sessionSlots } from '../timeSlots';
import { HUST_SCHEDULE_META, getDatasetSchoolMeta } from '../schoolMeta';

export type StoreOp =
  | { kind: 'pin'; courseCode: string; classId: string }
  | { kind: 'unpin'; courseCode: string }
  | { kind: 'exclude'; classId: string }
  | { kind: 'except'; classId: string }
  | { kind: 'updateConstraints'; patch: Partial<HardConstraints> }
  | { kind: 'setWeight'; key: SortCriterionKey; value: number }
  | { kind: 'setMatrix'; cells: string[]; value: MatrixCell | 0 };

export interface ActionProposal {
  id: string;
  title: string;
  diffLines: string[];
  schedule: RankedSchedule;
  changedCourses: string[];
  apply: StoreOp[];
  approximate: boolean;
}

export interface TradeoffOption {
  label: string;
  foundCount: number;
  removeOpIndex: number;
}

export interface ToolResult {
  proposals: ActionProposal[];
  summary: string;
  conflictSuggestions?: ConflictSuggestion[];
  tradeoffs?: TradeoffOption[];
  mentionedDays?: number[];
  mentionedCourses?: string[];
}

export interface ToolContext {
  dataset: ParsedDataset;
  selectedCourses: string[];
  includeLabCourses: string[];
  pinnedClasses: Record<string, string>;
  excludedClasses: string[];
  constraints: HardConstraints;
  weights: SortWeights;
  currentSchedule: RankedSchedule | null;
  existingResults?: RankedSchedule[];
}

export interface SwapWant {
  shift?: 'morning' | 'afternoon';
  avoidDays?: number[];
  avoidKip1?: boolean;
  preferDays?: number[];
}

const fmtDays = (days: number[]) => days.map((d) => (d === 8 ? 'CN' : `T${d}`)).join(', ');

function pinKey(u: ScheduleUnit): string {
  return u.isLabTrack ? `${u.courseCode}:TN` : u.courseCode;
}

function getCourseInfos(ctx: ToolContext): CourseInfo[] {
  return ctx.selectedCourses
    .map((c) => ctx.dataset.courses[c])
    .filter((c): c is CourseInfo => Boolean(c));
}

function getChangedUnits(base: RankedSchedule, next: RankedSchedule): Array<{ from: ScheduleUnit; to: ScheduleUnit }> {
  const baseByKey = new Map<string, ScheduleUnit>();
  for (const u of base.units) baseByKey.set(pinKey(u), u);
  const changed: Array<{ from: ScheduleUnit; to: ScheduleUnit }> = [];
  for (const u of next.units) {
    const prev = baseByKey.get(pinKey(u));
    if (!prev || prev.unitId !== u.unitId) {
      if (prev) changed.push({ from: prev, to: u });
    }
  }
  return changed;
}

export function buildDiffLines(
  base: RankedSchedule,
  next: RankedSchedule,
  changed: Array<{ from: ScheduleUnit; to: ScheduleUnit }>,
  issueKind?: Issue['kind'],
  schoolMeta: SchoolScheduleMeta = HUST_SCHEDULE_META
): string[] {
  const lines: string[] = [];
  const bm = base.metrics;
  const nm = next.metrics;

  if (issueKind === 'orphanDay' && bm.orphanDays.length > 0) {
    if (nm.orphanDays.length === 0) {
      lines.push(`Hết ngày học lẻ (${fmtDays(bm.orphanDays)})`);
    } else if (nm.orphanDays.length < bm.orphanDays.length) {
      lines.push(`Giảm ngày lẻ: ${bm.orphanDays.length} → ${nm.orphanDays.length}`);
    }
  }
  if (issueKind === 'kip1' && nm.kip1Count < bm.kip1Count) {
    lines.push(
      nm.kip1Count === 0
        ? `Bỏ hết buổi ${schoolMeta.earlySlotLabel}`
        : `Giảm ${schoolMeta.earlySlotLabel}: ${bm.kip1Count} → ${nm.kip1Count} buổi`
    );
  }
  if (issueKind === 'tightLunch' && bm.hasLunchIssue && !nm.hasLunchIssue) {
    lines.push(`Đã đủ nghỉ trưa (≥ ${schoolMeta.lunchMinGapMin} phút)`);
  }
  if (issueKind === 'lateEnd' && nm.latestEndMin < bm.latestEndMin) {
    lines.push(`Về sớm hơn: ${formatMinutes(bm.latestEndMin)} → ${formatMinutes(nm.latestEndMin)}`);
  }
  if (issueKind === 'longGap' && nm.totalGapMin < bm.totalGapMin) {
    const bH = (bm.totalGapMin / 60).toFixed(1).replace('.', ',');
    const nH = (nm.totalGapMin / 60).toFixed(1).replace('.', ',');
    lines.push(`Giảm giờ chờ: ${bH} → ${nH} giờ/tuần`);
  }
  if (issueKind === 'marathon' && nm.maxConsecutivePeriods < bm.maxConsecutivePeriods) {
    lines.push(`Giảm học liền: ${bm.maxConsecutivePeriods} → ${nm.maxConsecutivePeriods} tiết`);
  }
  if (issueKind === 'matrixAvoid' && nm.matrixHits.avoid < bm.matrixHits.avoid) {
    lines.push(`Giảm ô Né: ${bm.matrixHits.avoid} → ${nm.matrixHits.avoid} ca`);
  }

  if (bm.days !== nm.days) {
    lines.push(`${bm.days} ngày → ${nm.days} ngày`);
  }
  if (base.score !== next.score) {
    const diff = next.score - base.score;
    lines.push(`${base.score} → ${next.score} điểm (${diff > 0 ? `+${diff}` : diff})`);
  } else {
    lines.push(`Giữ nguyên ${next.score} điểm`);
  }

  for (const ch of changed.slice(0, 3)) {
    lines.push(`Đổi lớp ${ch.to.courseCode}: ${ch.from.primaryClassId} → ${ch.to.primaryClassId}`);
  }
  if (changed.length > 3) {
    lines.push(`và ${changed.length - 3} môn khác`);
  }
  return lines;
}

function issueResolved(
  kind: Issue['kind'],
  base: RankedSchedule,
  candidate: RankedSchedule,
  schoolMeta: SchoolScheduleMeta = HUST_SCHEDULE_META
): boolean {
  const bm = base.metrics;
  const cm = candidate.metrics;
  switch (kind) {
    case 'orphanDay':
      return cm.orphanDays.length < bm.orphanDays.length;
    case 'kip1':
      return cm.kip1Count < bm.kip1Count;
    case 'tightLunch':
      return !cm.hasLunchIssue;
    case 'lateEnd':
      return cm.latestEndMin < bm.latestEndMin && cm.latestEndMin <= schoolMeta.afternoonEndMin;
    case 'longGap':
      return cm.totalGapMin < bm.totalGapMin;
    case 'marathon':
      return cm.maxConsecutivePeriods < bm.maxConsecutivePeriods;
    case 'matrixAvoid':
      return cm.matrixHits.avoid < bm.matrixHits.avoid;
  }
}

function unitsContributingToIssue(
  base: RankedSchedule,
  issue: Issue,
  schoolMeta: SchoolScheduleMeta = HUST_SCHEDULE_META
): ScheduleUnit[] {
  switch (issue.kind) {
    case 'orphanDay': {
      const daySet = new Set(issue.days);
      return base.units.filter((u) => u.sessions.some((s) => daySet.has(s.day)));
    }
    case 'kip1':
      return base.units.filter((u) => u.sessions.some((s) => s.startMin <= schoolMeta.earlyCutoffMin));
    case 'lateEnd':
      return base.units.filter((u) => u.sessions.some((s) => s.endMin > schoolMeta.afternoonEndMin));
    default:
      return base.units.slice();
  }
}

function makeProposal(
  base: RankedSchedule,
  next: RankedSchedule,
  indexLabel: string,
  issueKind?: Issue['kind'],
  approximate = false,
  extraOps: StoreOp[] = [],
  schoolMeta: SchoolScheduleMeta = HUST_SCHEDULE_META
): ActionProposal {
  const changed = getChangedUnits(base, next);
  const changedCourses = Array.from(new Set(changed.map((c) => c.to.courseCode)));
  const title =
    changed.length === 0
      ? indexLabel
      : `${indexLabel} · Đổi ${changed.length} lớp`;
  const apply: StoreOp[] = [
    ...extraOps,
    ...changed.map((c) => ({
      kind: 'pin' as const,
      courseCode: pinKey(c.to),
      classId: c.to.primaryClassId,
    })),
  ];
  return {
    id: `${next.id}-${indexLabel}`,
    title,
    diffLines: buildDiffLines(base, next, changed, issueKind, schoolMeta),
    schedule: next,
    changedCourses,
    apply,
    approximate,
  };
}

function blockMatrixCells(base: TimeMatrix, keys: string[]): TimeMatrix {
  const next = { ...base };
  for (const k of keys) next[k] = 'block';
  return next;
}

/**
 * Fix a detected issue using two strategies:
 * 1) Minimal swap: change only 1 course via findReplacements keeping all other classes fixed.
 * 2) Global re-solve: run a bounded simulation with the matching constraint enabled.
 */
export async function fixIssue(issue: Issue, ctx: ToolContext): Promise<ToolResult> {
  const base = ctx.currentSchedule;
  if (!base) {
    return { proposals: [], summary: 'Chưa có lịch nào đang mở để sửa.' };
  }

  const meta = getDatasetSchoolMeta(ctx.dataset);
  const proposals: ActionProposal[] = [];
  const seenIds = new Set<string>([base.id]);
  const courseInfos = getCourseInfos(ctx);

  // Strategy 1: minimal 1-course swap
  const candidates = unitsContributingToIssue(base, issue, meta);
  const swapMatches: RankedSchedule[] = [];
  for (const targetUnit of candidates) {
    const info = ctx.dataset.courses[targetUnit.courseCode];
    if (!info) continue;
    const keptUnits = base.units.filter((u) => u.unitId !== targetUnit.unitId);
    const options = findReplacements({
      courseInfo: info,
      isLab: targetUnit.isLabTrack,
      fullUnit: targetUnit,
      keptUnits,
      complete: true,
      excludedClasses: ctx.excludedClasses,
      constraints: ctx.constraints,
      sortMode: 'weights',
      weights: ctx.weights,
      priority: ['fewDays', 'sleepIn', 'minGaps'],
      schoolMeta: meta,
    });
    for (const o of options) {
      if (!o.fits || !o.schedule) continue;
      if (seenIds.has(o.schedule.id)) continue;
      if (issueResolved(issue.kind, base, o.schedule, meta)) {
        swapMatches.push(o.schedule);
        seenIds.add(o.schedule.id);
      }
    }
  }
  swapMatches.sort((a, b) => b.score - a.score);
  for (const s of swapMatches.slice(0, 2)) {
    proposals.push(makeProposal(base, s, `Cách ${proposals.length + 1}`, issue.kind, false, [], meta));
  }

  // Strategy 1.5: instant scan of the existing Top-K pool
  if (ctx.existingResults && ctx.existingResults.length > 0) {
    const poolMatches: RankedSchedule[] = [];
    for (const cand of ctx.existingResults) {
      if (seenIds.has(cand.id)) continue;
      if (issueResolved(issue.kind, base, cand, meta)) {
        poolMatches.push(cand);
        seenIds.add(cand.id);
      }
    }
    poolMatches.sort(
      (a, b) => getChangedUnits(base, a).length - getChangedUnits(base, b).length || b.score - a.score
    );
    for (const cand of poolMatches.slice(0, 3)) {
      proposals.push(makeProposal(base, cand, `Cách ${proposals.length + 1}`, issue.kind, false, [], meta));
    }
  }

  // Strategy 2: global re-solve with targeted constraint
  let nextConstraints: HardConstraints = {
    ...ctx.constraints,
    timeMatrix: { ...ctx.constraints.timeMatrix },
    blockedTimeRanges: ctx.constraints.blockedTimeRanges.map((r) => ({ ...r })),
    exceptClassIds: [...ctx.constraints.exceptClassIds],
  };
  let nextWeights: SortWeights = { ...ctx.weights };
  const extraOps: StoreOp[] = [];

  if (issue.kind === 'orphanDay') {
    nextConstraints.noOrphanDay = true;
    extraOps.push({ kind: 'updateConstraints', patch: { noOrphanDay: true } });
  } else if (issue.kind === 'kip1') {
    // Only exclude this school's first early slot classes, not later morning classes.
    const nextMinStart = Math.max(nextConstraints.minStartMin || 0, meta.earlyCutoffMin + 1);
    nextConstraints.minStartMin = nextMinStart;
    extraOps.push({ kind: 'updateConstraints', patch: { minStartMin: nextMinStart } });
  } else if (issue.kind === 'lateEnd') {
    nextConstraints.maxEndMin = meta.afternoonEndMin;
    extraOps.push({ kind: 'updateConstraints', patch: { maxEndMin: meta.afternoonEndMin } });
  } else if (issue.kind === 'tightLunch') {
    nextConstraints.requireLunchBreak = true;
    extraOps.push({ kind: 'updateConstraints', patch: { requireLunchBreak: true } });
  } else if (issue.kind === 'matrixAvoid') {
    const avoidKeys = Object.entries(nextConstraints.timeMatrix)
      .filter(([, v]) => v === -1)
      .map(([k]) => k);
    nextConstraints.timeMatrix = blockMatrixCells(nextConstraints.timeMatrix, avoidKeys);
    extraOps.push({ kind: 'setMatrix', cells: avoidKeys, value: 'block' });
  } else if (issue.kind === 'longGap') {
    nextWeights.minGaps = 100;
  } else if (issue.kind === 'marathon') {
    nextWeights.noMarathon = 100;
  }

  // Clear pins ONLY inside the simulation so the solver can rearrange freely
  const simOut = await runSimulation({
    courseInfos,
    includeLabCourses: ctx.includeLabCourses,
    pinnedClasses: {},
    excludedClasses: ctx.excludedClasses,
    constraints: nextConstraints,
    sortMode: 'weights',
    weights: nextWeights,
    priority: ['fewDays', 'sleepIn', 'minGaps'],
    topK: 10,
    timeLimitMs: 1500,
    schoolMeta: meta,
  });

  if (simOut.results.length > 0) {
    for (const cand of simOut.results) {
      if (seenIds.has(cand.id)) continue;
      if (!issueResolved(issue.kind, base, cand, meta)) continue;
      seenIds.add(cand.id);
      const changedCount = getChangedUnits(base, cand).length;
      const keepOnly = changedCount > 0;
      proposals.push(
        makeProposal(
          base,
          cand,
          `Cách ${proposals.length + 1}`,
          issue.kind,
          simOut.capped,
          keepOnly ? [] : extraOps,
          meta
        )
      );
      if (proposals.length >= 4) break;
    }
  }

  // Deduplicate & sort by (fewest changed courses asc, score desc), keep up to 3
  proposals.sort((a, b) => a.changedCourses.length - b.changedCourses.length || b.schedule.score - a.schedule.score);
  const top = proposals.slice(0, 3).map((p, idx) => ({
    ...p,
    title: `Cách ${idx + 1} · ${p.changedCourses.length === 0 ? 'Xếp lại gọn' : `Đổi ${p.changedCourses.length} lớp`}`,
  }));

  if (top.length > 0) {
    return {
      proposals: top,
      summary: `Mình tìm được ${top.length} cách sửa cho “${issue.title}”. Bạn bấm Xem thử để so trước trên lịch nhé.`,
      mentionedDays: issue.days,
      mentionedCourses: Array.from(new Set(top.flatMap((p) => p.changedCourses))),
    };
  }

  // Fallback: explain why no valid schedule resolved the issue
  const diag = solveSchedules({
    courseInfos,
    includeLabCourses: ctx.includeLabCourses,
    pinnedClasses: {},
    excludedClasses: ctx.excludedClasses,
    constraints: nextConstraints,
    sortMode: 'weights',
    weights: nextWeights,
    priority: ['fewDays', 'sleepIn', 'minGaps'],
    topK: 1,
    maxValid: 1,
    timeLimitMs: 600,
    schoolMeta: meta,
  });

  const hasOriginalBlock = Object.values(ctx.constraints.timeMatrix || {}).some((v) => v === 'block');
  const filteredSuggestions = (diag.conflict?.suggestions ?? []).filter((sg) => {
    if (
      sg.fix.type === 'relaxTimeBounds' &&
      ctx.constraints.minStartMin === 0 &&
      ctx.constraints.maxEndMin === 1440
    ) {
      return false;
    }
    if (sg.fix.type === 'clearAllBlocks' && !hasOriginalBlock) return false;
    if (sg.fix.type === 'relaxNoOrphanDay' && !ctx.constraints.noOrphanDay) return false;
    if (sg.fix.type === 'relaxLunch' && !ctx.constraints.requireLunchBreak) return false;
    return true;
  });

  return {
    proposals: [],
    summary: `Không tìm được lịch nào sửa được “${issue.title}” với các điều kiện hiện tại.`,
    conflictSuggestions: filteredSuggestions,
    mentionedDays: issue.days,
  };
}

/**
 * Swap a single course according to `want`, keeping all other classes in currentSchedule fixed.
 */
export async function swapCourse(courseCode: string, want: SwapWant, ctx: ToolContext): Promise<ToolResult> {
  const base = ctx.currentSchedule;
  if (!base) {
    return { proposals: [], summary: 'Chưa có lịch nào đang mở để đổi lớp.' };
  }
  const target = base.units.find((u) => u.courseCode === courseCode && !u.isLabTrack) ||
    base.units.find((u) => u.courseCode === courseCode);
  if (!target) {
    return { proposals: [], summary: `Không tìm thấy môn ${courseCode} trong lịch hiện tại.` };
  }
  const info = ctx.dataset.courses[courseCode];
  if (!info) {
    return { proposals: [], summary: `Không tìm thấy dữ liệu của môn ${courseCode}.` };
  }

  const tempMatrix: TimeMatrix = { ...ctx.constraints.timeMatrix };
  if (want.shift === 'morning') {
    for (let d = 2; d <= 7; d++) {
      tempMatrix[`${d}-3`] = 'block';
      tempMatrix[`${d}-4`] = 'block';
      tempMatrix[`${d}-5`] = 'block';
    }
  } else if (want.shift === 'afternoon') {
    for (let d = 2; d <= 7; d++) {
      tempMatrix[`${d}-1`] = 'block';
      tempMatrix[`${d}-2`] = 'block';
    }
  }
  if (want.avoidKip1) {
    for (let d = 2; d <= 7; d++) tempMatrix[`${d}-1`] = 'block';
  }
  if (want.avoidDays) {
    for (const d of want.avoidDays) {
      for (let k = 1; k <= 5; k++) tempMatrix[`${d}-${k}`] = 'block';
    }
  }

  const meta = getDatasetSchoolMeta(ctx.dataset);
  const keptUnits = base.units.filter((u) => u.unitId !== target.unitId);
  const options = findReplacements({
    courseInfo: info,
    isLab: target.isLabTrack,
    fullUnit: target,
    keptUnits,
    complete: true,
    excludedClasses: ctx.excludedClasses,
    constraints: { ...ctx.constraints, timeMatrix: tempMatrix },
    sortMode: 'weights',
    weights: ctx.weights,
    priority: ['fewDays', 'sleepIn', 'minGaps'],
    schoolMeta: meta,
  });

  const matching = options.filter((o) => {
    if (!o.fits || !o.schedule) return false;
    if (want.preferDays && want.preferDays.length > 0) {
      return o.unit.sessions.every((s) => want.preferDays!.includes(s.day));
    }
    return true;
  });

  if (matching.length === 0) {
    // Check if relaxing kept classes helps
    const anyForCourse = info.mainUnits.some((u) => {
      if (u.unitId === target.unitId) return false;
      return u.sessions.every((s) =>
        sessionSlots(s, meta.slotRanges).every((k) => tempMatrix[`${s.day}-${k}`] !== 'block')
      );
    });
    return {
      proposals: [],
      summary: anyForCourse
        ? `Có lớp ${courseCode} hợp khung giờ bạn muốn nhưng đang trùng giờ với các môn khác đang giữ. Bạn thử bỏ ghim hoặc xếp lại toàn bộ nhé.`
        : `Môn ${courseCode} không có lớp nào hợp khung giờ bạn yêu cầu.`,
      mentionedCourses: [courseCode],
    };
  }

  const proposals = matching.slice(0, 3).map((o, idx) =>
    makeProposal(base, o.schedule!, `Cách ${idx + 1} · Đổi ${courseCode}`, undefined, false, [], meta)
  );

  return {
    proposals,
    summary: `Tìm được ${matching.length} lớp ${courseCode} thay thế phù hợp (giữ nguyên các môn khác). Đây là ${proposals.length} phương án điểm cao nhất:`,
    mentionedCourses: [courseCode],
  };
}

function applyStoreOpsToState(
  constraints: HardConstraints,
  weights: SortWeights,
  ops: StoreOp[]
): { constraints: HardConstraints; weights: SortWeights } {
  const c: HardConstraints = {
    ...constraints,
    timeMatrix: { ...constraints.timeMatrix },
    blockedTimeRanges: constraints.blockedTimeRanges.map((r) => ({ ...r })),
    exceptClassIds: [...constraints.exceptClassIds],
  };
  const w: SortWeights = { ...weights };
  for (const op of ops) {
    if (op.kind === 'updateConstraints') {
      Object.assign(c, op.patch);
      if (op.patch.timeMatrix) c.timeMatrix = { ...op.patch.timeMatrix };
      if (op.patch.blockedTimeRanges) c.blockedTimeRanges = op.patch.blockedTimeRanges.map((r) => ({ ...r }));
      if (op.patch.exceptClassIds) c.exceptClassIds = [...op.patch.exceptClassIds];
    } else if (op.kind === 'setMatrix') {
      for (const k of op.cells) {
        if (op.value === 0) delete c.timeMatrix[k];
        else c.timeMatrix[k] = op.value;
      }
    } else if (op.kind === 'setWeight') {
      w[op.key] = op.value;
    } else if (op.kind === 'except') {
      if (!c.exceptClassIds.includes(op.classId)) c.exceptClassIds.push(op.classId);
    }
  }
  return { constraints: c, weights: w };
}

function describeStoreOp(op: StoreOp): string {
  switch (op.kind) {
    case 'updateConstraints': {
      const p = op.patch;
      if (p.maxEndMin !== undefined && p.maxEndMin < 1440) return `về trước ${formatMinutes(p.maxEndMin)}`;
      if (p.minStartMin !== undefined && p.minStartMin > 0) return `bắt đầu sau ${formatMinutes(p.minStartMin)}`;
      if (p.minDays !== undefined && p.maxDays !== undefined && p.minDays === p.maxDays) return `đúng ${p.maxDays} ngày`;
      if (p.maxDays !== undefined) return `tối đa ${p.maxDays} ngày`;
      if (p.minDays !== undefined) return `ít nhất ${p.minDays} ngày`;
      if (p.noOrphanDay) return 'không có ngày học lẻ';
      if (p.requireLunchBreak) return 'bắt buộc nghỉ trưa';
      return 'điều kiện lọc';
    }
    case 'setMatrix':
      return op.value === 'block' ? `ô bận (${op.cells.length} ô)` : 'sở thích giờ học';
    case 'except':
      return `ngoại lệ lớp ${op.classId}`;
    case 'pin':
      return `ghim lớp ${op.classId}`;
    case 'exclude':
      return `ẩn lớp ${op.classId}`;
    default:
      return 'điều kiện';
  }
}

/**
 * Dry-run a plan of StoreOps. If 0 schedules exist, tries dropping each op one by one to show tradeoffs.
 */
export async function simulatePlan(ops: StoreOp[], ctx: ToolContext): Promise<ToolResult> {
  const meta = getDatasetSchoolMeta(ctx.dataset);
  const courseInfos = getCourseInfos(ctx);
  const { constraints, weights } = applyStoreOpsToState(ctx.constraints, ctx.weights, ops);

  const out = await runSimulation({
    courseInfos,
    includeLabCourses: ctx.includeLabCourses,
    pinnedClasses: ctx.pinnedClasses,
    excludedClasses: ctx.excludedClasses,
    constraints,
    sortMode: 'weights',
    weights,
    priority: ['fewDays', 'sleepIn', 'minGaps'],
    topK: 5,
    timeLimitMs: 1500,
    schoolMeta: meta,
  });

  if (out.results.length > 0) {
    const base = ctx.currentSchedule;
    const proposals = base
      ? out.results.slice(0, 3).map((s, i) => makeProposal(base, s, `Phương án ${i + 1}`, undefined, out.capped, ops, meta))
      : [];
    return {
      proposals,
      summary: `Tìm được ${out.totalFound}${out.capped || out.pruned ? '+' : ''} lịch hợp điều kiện. Tốt nhất ${out.results[0].score} điểm.`,
    };
  }

  // Try dropping each op individually to suggest tradeoffs
  const tradeoffs: TradeoffOption[] = [];
  for (let i = 0; i < ops.length; i++) {
    const reduced = ops.filter((_, idx) => idx !== i);
    const { constraints: rc, weights: rw } = applyStoreOpsToState(ctx.constraints, ctx.weights, reduced);
    const testOut = solveSchedules({
      courseInfos,
      includeLabCourses: ctx.includeLabCourses,
      pinnedClasses: ctx.pinnedClasses,
      excludedClasses: ctx.excludedClasses,
      constraints: rc,
      sortMode: 'weights',
      weights: rw,
      priority: ['fewDays', 'sleepIn', 'minGaps'],
      topK: 5,
      maxValid: 50,
      timeLimitMs: 300,
      schoolMeta: meta,
    });
    if (testOut.totalFound > 0) {
      tradeoffs.push({
        label: `Bỏ điều kiện "${describeStoreOp(ops[i])}" → có ${testOut.totalFound}${testOut.capped ? '+' : ''} lịch`,
        foundCount: testOut.totalFound,
        removeOpIndex: i,
      });
    }
    if (tradeoffs.length >= 3) break;
  }

  return {
    proposals: [],
    summary: tradeoffs.length > 0
      ? 'Không có lịch nào thỏa mãn tất cả điều kiện cùng lúc. Bạn có thể nới 1 điều kiện:'
      : 'Không tìm được lịch nào phù hợp với các điều kiện này.',
    tradeoffs,
    conflictSuggestions: out.conflict?.suggestions ?? [],
  };
}

/**
 * Refine an existing proposal: pin `keepCourses` from `proposal.schedule`, apply `changes`, and re-solve.
 */
export async function refineProposal(
  proposal: ActionProposal,
  keepCourses: string[],
  changes: { swap?: { courseCode: string; want: SwapWant }; ops?: StoreOp[] },
  ctx: ToolContext
): Promise<ToolResult> {
  const courseInfos = getCourseInfos(ctx);
  const pinned: Record<string, string> = {};
  for (const u of proposal.schedule.units) {
    if (keepCourses.includes(u.courseCode)) {
      pinned[pinKey(u)] = u.primaryClassId;
    }
  }

  let nextConstraints: HardConstraints = {
    ...ctx.constraints,
    timeMatrix: { ...ctx.constraints.timeMatrix },
    blockedTimeRanges: ctx.constraints.blockedTimeRanges.map((r) => ({ ...r })),
    exceptClassIds: [...ctx.constraints.exceptClassIds],
  };
  let nextWeights: SortWeights = { ...ctx.weights };

  if (changes.ops && changes.ops.length > 0) {
    const applied = applyStoreOpsToState(nextConstraints, nextWeights, changes.ops);
    nextConstraints = applied.constraints;
    nextWeights = applied.weights;
  }

  if (changes.swap) {
    const baseForSwap: ToolContext = {
      ...ctx,
      currentSchedule: proposal.schedule,
      pinnedClasses: pinned,
      constraints: nextConstraints,
      weights: nextWeights,
    };
    const swapCourseCode = changes.swap.courseCode;
    const swapWant = changes.swap.want;
    const info = ctx.dataset.courses[swapCourseCode];
    const targetUnit = proposal.schedule.units.find((u) => u.courseCode === swapCourseCode);
    if (info && targetUnit) {
      const tempMat: TimeMatrix = { ...nextConstraints.timeMatrix };
      if (swapWant.shift === 'morning') {
        for (let d = 2; d <= 7; d++) {
          tempMat[`${d}-3`] = 'block';
          tempMat[`${d}-4`] = 'block';
          tempMat[`${d}-5`] = 'block';
        }
      } else if (swapWant.shift === 'afternoon') {
        for (let d = 2; d <= 7; d++) {
          tempMat[`${d}-1`] = 'block';
          tempMat[`${d}-2`] = 'block';
        }
      }
      if (swapWant.avoidKip1) {
        for (let d = 2; d <= 7; d++) tempMat[`${d}-1`] = 'block';
      }
      if (swapWant.avoidDays) {
        for (const d of swapWant.avoidDays) {
          for (let k = 1; k <= 5; k++) tempMat[`${d}-${k}`] = 'block';
        }
      }

      const meta = getDatasetSchoolMeta(ctx.dataset);
      // First try exact replacement on proposal keeping everything else
      const keptOther = proposal.schedule.units.filter((u) => u.unitId !== targetUnit.unitId);
      const reps = findReplacements({
        courseInfo: info,
        isLab: targetUnit.isLabTrack,
        fullUnit: targetUnit,
        keptUnits: keptOther,
        complete: true,
        excludedClasses: ctx.excludedClasses,
        constraints: { ...nextConstraints, timeMatrix: tempMat },
        sortMode: 'weights',
        weights: nextWeights,
        priority: ['fewDays', 'sleepIn', 'minGaps'],
        schoolMeta: meta,
      }).filter((o) => o.fits && o.schedule);

      if (reps.length > 0) {
        const base = ctx.currentSchedule || proposal.schedule;
        const proposals = reps.slice(0, 3).map((o, idx) =>
          makeProposal(base, o.schedule!, `Cách ${idx + 1}`, undefined, false, [], meta)
        );
        return {
          proposals,
          summary: `Giữ nguyên ${keepCourses.join(', ')} và đổi ${swapCourseCode}: tìm được ${reps.length} phương án.`,
          mentionedCourses: [...keepCourses, swapCourseCode],
        };
      }

      // Fallback: re-solve keeping only `keepCourses` pinned and restricting swapCourseCode via simulation
      const simOut = await runSimulation({
        courseInfos,
        includeLabCourses: ctx.includeLabCourses,
        pinnedClasses: pinned,
        excludedClasses: ctx.excludedClasses,
        constraints: { ...nextConstraints, timeMatrix: nextConstraints.timeMatrix },
        sortMode: 'weights',
        weights: nextWeights,
        priority: ['fewDays', 'sleepIn', 'minGaps'],
        topK: 20,
        timeLimitMs: 1500,
        schoolMeta: meta,
      });
      const filtered = simOut.results.filter((sched) => {
        const u = sched.units.find((x) => x.courseCode === swapCourseCode);
        if (!u) return false;
        return u.sessions.every((s) => sessionSlots(s, meta.slotRanges).every((k) => tempMat[`${s.day}-${k}`] !== 'block'));
      });
      if (filtered.length > 0) {
        const base = ctx.currentSchedule || proposal.schedule;
        const proposals = filtered.slice(0, 3).map((s, idx) =>
          makeProposal(base, s, `Cách ${idx + 1}`, undefined, simOut.capped, [], meta)
        );
        return {
          proposals,
          summary: `Giữ nguyên ${keepCourses.join(', ')} và đổi ${swapCourseCode}: tìm được ${filtered.length} lịch hợp lệ.`,
          mentionedCourses: [...keepCourses, swapCourseCode],
        };
      }
      return swapCourse(swapCourseCode, swapWant, baseForSwap);
    }
  }

  const meta = getDatasetSchoolMeta(ctx.dataset);
  const out = await runSimulation({
    courseInfos,
    includeLabCourses: ctx.includeLabCourses,
    pinnedClasses: pinned,
    excludedClasses: ctx.excludedClasses,
    constraints: nextConstraints,
    sortMode: 'weights',
    weights: nextWeights,
    priority: ['fewDays', 'sleepIn', 'minGaps'],
    topK: 5,
    timeLimitMs: 1500,
    schoolMeta: meta,
  });

  if (out.results.length === 0) {
    return {
      proposals: [],
      summary: 'Không tìm được lịch nào vừa giữ các môn bạn chọn vừa thỏa điều kiện mới.',
      conflictSuggestions: out.conflict?.suggestions ?? [],
    };
  }

  const base = ctx.currentSchedule || proposal.schedule;
  const proposals = out.results.slice(0, 3).map((s, idx) =>
    makeProposal(base, s, `Cách ${idx + 1}`, undefined, out.capped, [], meta)
  );
  return {
    proposals,
    summary: `Tìm được ${proposals.length} phương án mới dựa trên đề xuất bạn chọn.`,
    mentionedCourses: keepCourses,
  };
}

export { diagnose };
