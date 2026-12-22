import type { CourseInfo, HardConstraints, MatrixCell, ParsedDataset, RankedSchedule, SortWeights } from '../types';
import { parseVietnamese } from '../nlp/irParser';
import type { ChatOp, DialogueContext, ParseResult } from '../nlp/types';
import { fixIssue, refineProposal, swapCourse, type ActionProposal, type ToolContext, type ToolResult } from './tools';
import { diagnose } from './diagnostics';
import { getDatasetSchoolMeta } from '../schoolMeta';
import { formatMinutes } from '../parser/weekTimeParser';

const MISSES_STORAGE_KEY = 'smart-tkb-nlp-misses';
const MAX_MISSES = 50;

export function loadNlpMisses(): string[] {
  try {
    const raw = localStorage.getItem(MISSES_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((x) => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

export function saveNlpMiss(text: string): void {
  try {
    const clean = text.trim();
    if (!clean) return;
    const list = loadNlpMisses().filter((x) => x !== clean);
    list.unshift(clean);
    localStorage.setItem(MISSES_STORAGE_KEY, JSON.stringify(list.slice(0, MAX_MISSES)));
  } catch {
    // Ignore storage quota errors
  }
}

export function clearNlpMisses(): void {
  try {
    localStorage.removeItem(MISSES_STORAGE_KEY);
  } catch {
    // Ignore
  }
}

export interface AssistantRunInput {
  text: string;
  dataset: ParsedDataset;
  selectedCourses: string[];
  includeLabCourses: string[];
  pinnedClasses: Record<string, string>;
  excludedClasses: string[];
  constraints: HardConstraints;
  weights: SortWeights;
  currentSchedule: RankedSchedule | null;
  existingResults?: RankedSchedule[];
  totalFound: number;
  context: DialogueContext;
}

export interface AssistantRunResult {
  parse: ParseResult;
  /** Non-tool ops to apply immediately to the store (matrix, constraint, weight, preset, pin, exclude, except, undo). */
  directOps: ChatOp[];
  /** Tool execution result (when a tool op was requested). */
  toolResult?: ToolResult;
  /** User-facing reply text. */
  reply: string;
  /** Updated dialogue context hints. */
  nextContextPatch?: Partial<DialogueContext>;
}

/**
 * Coordinates parseVietnamese() -> direct filter/preference ops OR async diagnostic/repair tools.
 */
export async function runAssistantCommand(input: AssistantRunInput): Promise<AssistantRunResult> {
  const courses: CourseInfo[] = input.selectedCourses
    .map((code) => input.dataset.courses[code])
    .filter((c): c is CourseInfo => Boolean(c));

  const schoolMeta = getDatasetSchoolMeta(input.dataset);
  const parse = parseVietnamese(input.text, {
    courses,
    constraints: input.constraints,
    context: input.context,
    hasZeroResults: input.totalFound === 0 && input.selectedCourses.length > 0,
    schoolMeta,
  });

  if (parse.clarify) {
    return {
      parse,
      directOps: [],
      reply: parse.clarify.question,
    };
  }

  if (parse.alreadyApplied) {
    return {
      parse,
      directOps: [],
      reply: parse.note || 'Các ô bạn yêu cầu đã ở đúng trạng thái này rồi.',
    };
  }

  if (parse.ops.length === 0) {
    saveNlpMiss(input.text);
    const missText = parse.unmatched.length > 0 ? `«${parse.unmatched.join(', ')}»` : `«${input.text}»`;
    return {
      parse,
      directOps: [],
      reply: `Mình chưa hiểu phần: ${missText}. Bạn thử gõ: "nghỉ thứ 6", "đi học 3 ngày và về trước ${formatMinutes(schoolMeta.afternoonEndMin)}", hoặc "có 1 buổi bị lẻ xử lý sao".`,
    };
  }

  const directOps = parse.ops.filter((op) => op.kind !== 'tool');
  const toolOps = parse.ops.filter((op): op is Extract<ChatOp, { kind: 'tool' }> => op.kind === 'tool');

  if (toolOps.length === 0) {
    const isUndo = directOps.some((o) => o.kind === 'undo');
    return {
      parse,
      directOps,
      reply: isUndo ? 'Đã hoàn tác thao tác trước.' : 'Đã cập nhật trực tiếp bộ lọc và xếp hạng lại.',
      nextContextPatch: { lastAppliedOps: directOps },
    };
  }

  const toolCtx: ToolContext = {
    dataset: input.dataset,
    selectedCourses: input.selectedCourses,
    includeLabCourses: input.includeLabCourses,
    pinnedClasses: input.pinnedClasses,
    excludedClasses: input.excludedClasses,
    constraints: input.constraints,
    weights: input.weights,
    currentSchedule: input.currentSchedule,
    existingResults: input.existingResults,
  };

  const firstTool = toolOps[0];
  let toolResult: ToolResult | undefined;

  if (firstTool.tool === 'explainZero') {
    return {
      parse,
      directOps,
      reply:
        input.totalFound === 0
          ? 'Lịch hiện tại chưa có tổ hợp hợp lệ. Bạn xem các gợi ý nới điều kiện ngay trên màn hình chính nhé.'
          : `Hiện vẫn tìm được ${input.totalFound.toLocaleString('vi-VN')} lịch hợp lệ.`,
    };
  } else if (firstTool.tool === 'fixIssue') {
    const issues = diagnose(input.currentSchedule, input.constraints, input.weights, schoolMeta);
    const targetKind = firstTool.args?.issueKind || 'orphanDay';
    const matched = issues.find((i) => i.kind === targetKind);
    if (!matched) {
      toolResult = {
        proposals: [],
        summary:
          targetKind === 'orphanDay'
            ? 'Lịch bạn đang xem không có ngày học lẻ nào.'
            : 'Không phát hiện vấn đề này ở lịch đang xem.',
      };
    } else {
      toolResult = await fixIssue(matched, toolCtx);
    }
  } else if (firstTool.tool === 'swapCourse' && firstTool.args?.courseCode) {
    toolResult = await swapCourse(firstTool.args.courseCode, firstTool.args.want ?? {}, toolCtx);
  } else if (firstTool.tool === 'refineProposal') {
    const idx = firstTool.args?.proposalIdx ?? input.context.focusedProposalIdx ?? 0;
    const baseProposal: ActionProposal | undefined = input.context.lastProposals[idx];
    if (!baseProposal) {
      toolResult = { proposals: [], summary: 'Chưa có phương án đề xuất nào trước đó để tinh chỉnh.' };
    } else {
      toolResult = await refineProposal(
        baseProposal,
        firstTool.args?.keepCourses ?? [],
        { swap: firstTool.args?.swap },
        toolCtx
      );
    }
  }

  return {
    parse,
    directOps,
    toolResult,
    reply: toolResult?.summary || 'Đã xử lý yêu cầu của bạn.',
    nextContextPatch: toolResult
      ? {
          lastProposals: toolResult.proposals,
          focusedProposalIdx: toolResult.proposals.length > 0 ? 0 : null,
          lastMentionedCourses: toolResult.mentionedCourses ?? input.context.lastMentionedCourses,
          lastMentionedDays: toolResult.mentionedDays ?? input.context.lastMentionedDays,
          lastAppliedOps: directOps.length > 0 ? directOps : input.context.lastAppliedOps,
        }
      : undefined,
  };
}

export function buildMatrixUndoValue(prevValue: MatrixCell | undefined): MatrixCell | 0 {
  return prevValue ?? 0;
}
