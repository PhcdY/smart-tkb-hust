import type { ActionProposal } from '../assistant/tools';
import type { DialogueContext } from './types';

export function emptyDialogueContext(): DialogueContext {
  return {
    lastProposals: [],
    focusedProposalIdx: null,
    lastMentionedCourses: [],
    lastMentionedDays: [],
    lastAppliedOps: [],
  };
}

const ORDINAL_MAP: Record<string, number> = {
  '1': 0,
  nhat: 0,
  mot: 0,
  dau: 0,
  '2': 1,
  hai: 1,
  '3': 2,
  ba: 2,
};

/**
 * Detects references like "cach 2", "phuong an 1", "cai thu hai" against DialogueContext.lastProposals.
 */
export function resolveProposalIndex(normText: string, ctx: DialogueContext): number | null {
  if (ctx.lastProposals.length === 0) return null;
  const m = normText.match(/\b(?:cach|phuong\s+an|pa|cai\s+thu|option|lua\s+chon)\s*(1|2|3|nhat|mot|dau|hai|ba)\b/);
  if (!m) return null;
  const idx = ORDINAL_MAP[m[1]];
  if (idx === undefined || idx >= ctx.lastProposals.length) return null;
  return idx;
}

/**
 * Detects references like "mon kia", "mon con lai" using set subtraction against the focused proposal's changedCourses.
 */
export function resolveOtherCourse(
  normText: string,
  mentionedCourseCodes: string[],
  proposal: ActionProposal | null
): { resolved: string | null; ambiguous: boolean; candidates: string[] } {
  const hasRef = /\b(?:mon\s+kia|mon\s+con\s+lai|lop\s+kia|lop\s+con\s+lai|cai\s+kia)\b/.test(normText);
  if (!hasRef || !proposal) return { resolved: null, ambiguous: false, candidates: [] };

  const excluded = new Set(mentionedCourseCodes);
  const remaining = proposal.changedCourses.filter((c) => !excluded.has(c));
  if (remaining.length === 1) {
    return { resolved: remaining[0], ambiguous: false, candidates: remaining };
  }
  return { resolved: null, ambiguous: true, candidates: remaining };
}

/**
 * Detects references like "ngay do", "buoi le do", "hom do" against DialogueContext.lastMentionedDays.
 */
export function resolveMentionedDays(normText: string, ctx: DialogueContext): number[] {
  if (/\b(?:ngay\s+do|buoi\s+le\s+do|hom\s+do|ngay\s+nay|buoi\s+do)\b/.test(normText)) {
    return ctx.lastMentionedDays;
  }
  return [];
}
