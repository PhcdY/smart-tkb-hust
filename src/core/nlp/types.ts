import type { CourseInfo, HardConstraints, MatrixCell, SchoolScheduleMeta, SortCriterionKey, TimeMatrix } from '../types';
import type { ActionProposal, SwapWant } from '../assistant/tools';

export type ChatOp =
  | { kind: 'matrix'; cells: string[]; value: MatrixCell | 0 }
  | { kind: 'constraint'; patch: Partial<HardConstraints> }
  | { kind: 'weight'; key: SortCriterionKey; level: 0 | 30 | 65 | 100 }
  | { kind: 'preset'; id: string }
  | { kind: 'pin' | 'exclude' | 'except'; classId: string }
  | { kind: 'unpin'; courseCode: string }
  | {
      kind: 'tool';
      tool: 'fixIssue' | 'swapCourse' | 'simulatePlan' | 'refineProposal' | 'explainZero';
      args?: {
        issueKind?: string;
        days?: number[];
        courseCode?: string;
        want?: SwapWant;
        proposalIdx?: number;
        keepCourses?: string[];
        swap?: { courseCode: string; want: SwapWant };
      };
    }
  | { kind: 'undo' };

export interface ParsedChip {
  label: string;
  opIndex: number;
}

export interface ClarifyChoice {
  label: string;
  ops: ChatOp[];
}

export interface ParseResult {
  ops: ChatOp[];
  chips: ParsedChip[];
  confidence: number;
  unmatched: string[];
  note?: string;
  alreadyApplied?: boolean;
  clarify?: { question: string; options: ClarifyChoice[] };
}

export type ClauseRelation = 'FIRST' | 'ADD' | 'OVERRIDE' | 'EXCEPTION';

export interface Clause {
  raw: string;
  norm: string;
  relation: ClauseRelation;
  connector: string;
}

export interface DialogueContext {
  lastProposals: ActionProposal[];
  focusedProposalIdx: number | null;
  lastMentionedCourses: string[];
  lastMentionedDays: number[];
  lastAppliedOps: ChatOp[];
}

export interface ParseOptions {
  courses: CourseInfo[];
  constraints: HardConstraints;
  context: DialogueContext;
  hasZeroResults?: boolean;
  timeMatrixDraft?: TimeMatrix;
  schoolMeta?: SchoolScheduleMeta;
}
