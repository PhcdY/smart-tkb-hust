import type { MatrixCell, SchoolScheduleMeta, TimeMatrix } from '../types';
import { formatMinutes } from '../parser/weekTimeParser';
import {
  ALL_DAYS,
  DAY_WORD_MAP,
  PRESET_KEYWORDS,
  SHIFT_SLOTS,
  VERB_GROUPS,
  WEIGHT_KEYWORDS,
} from './lexicon';
import { extractSingleTime, extractTimeRange, normalizeForNlp } from './normalize';
import { splitClauses } from './clauseSplitter';
import { matchCoursesInText } from './courseMatcher';
import { resolveMentionedDays, resolveOtherCourse, resolveProposalIndex } from './dialogueContext';
import type { ChatOp, ParseOptions, ParseResult, ParsedChip } from './types';
import type { SwapWant } from '../assistant/tools';

function extractDays(normClause: string): number[] {
  const days = new Set<number>();
  for (const d of DAY_WORD_MAP) {
    d.regex.lastIndex = 0;
    if (d.regex.test(normClause)) days.add(d.day);
  }
  return Array.from(days).sort((a, b) => a - b);
}

function extractSlots(normClause: string): number[] {
  const slots = new Set<number>();
  const kipMatches = normClause.matchAll(/\b(?:kip|k|ca|slot)\s*([1-5])\b/g);
  for (const m of kipMatches) slots.add(Number(m[1]));
  if (/\bsang\s*1\b/.test(normClause)) slots.add(1);
  if (/\bsang\s*2\b/.test(normClause)) slots.add(2);
  if (/\bchieu\s*1\b/.test(normClause)) slots.add(3);
  if (/\bchieu\s*2\b/.test(normClause)) slots.add(4);

  if (/\bsang\b/.test(normClause) && !/\bsang\s*[12]\b/.test(normClause)) {
    for (const s of SHIFT_SLOTS.sang) slots.add(s);
  }
  if (/\bchieu\b/.test(normClause) && !/\bchieu\s*[12]\b/.test(normClause)) {
    for (const s of SHIFT_SLOTS.chieu) slots.add(s);
  }
  if (/\b(?:buoi\s+toi|ca\s+toi|gio\s+toi|hoc\s+toi|nghi\s+toi|ban\s+toi|ranh\s+toi|ne\s+toi|tranh\s+toi|chieu\s+toi|toi\s+(?:t[2-7]|thu\s*[2-7]))\b/.test(normClause)) {
    for (const s of SHIFT_SLOTS.toi) slots.add(s);
  }
  return Array.from(slots).sort((a, b) => a - b);
}

function fmtDaysShort(days: number[]): string {
  if (days.length === 6) return 'T2–T7';
  return days.map((d) => `T${d}`).join(', ');
}

function fmtSlotsShort(slots: number[], schoolMeta?: SchoolScheduleMeta): string {
  if (slots.length === 5) return 'cả ngày';
  if (slots.length === 2 && slots[0] === 1 && slots[1] === 2) return 'sáng';
  if (slots.length === 3 && slots[0] === 3 && slots[1] === 4 && slots[2] === 5) return 'chiều';
  if (slots.length === 1 && slots[0] === 5) return schoolMeta?.slotNames[5] || 'tối';
  return slots
    .map((s) => (schoolMeta?.slotNames[s] ? schoolMeta.slotNames[s] : s === 5 ? 'Tối' : `K${s}`))
    .join(', ');
}

function extractClassId(normClause: string): string | null {
  const m = normClause.match(/\b(\d{5,7})\b/);
  return m ? m[1] : null;
}

function detectAction(normClause: string): MatrixCell | 0 | null {
  if (VERB_GROUPS.UNBLOCK.test(normClause)) return 0;
  if (VERB_GROUPS.BLOCK.test(normClause)) return 'block';
  if (VERB_GROUPS.AVOID.test(normClause)) return -1;
  if (VERB_GROUPS.PREFER.test(normClause)) return 1;
  return null;
}

function detectSwapWant(normClause: string): SwapWant {
  const want: SwapWant = {};
  if (/\bsang\b/.test(normClause)) want.shift = 'morning';
  else if (/\bchieu\b/.test(normClause)) want.shift = 'afternoon';
  if (/\b(?:kip\s*1|k\s*1|ca\s*1|slot\s*1|sang\s*1|ca\s+dau|sang\s+som)\b/.test(normClause) && VERB_GROUPS.AVOID.test(normClause)) {
    want.avoidKip1 = true;
  }
  if (VERB_GROUPS.AVOID.test(normClause) || VERB_GROUPS.BLOCK.test(normClause)) {
    const days = extractDays(normClause);
    if (days.length > 0) want.avoidDays = days;
  }
  return want;
}

/**
 * Deterministic, dependency-free Vietnamese timetable parser.
 * Transforms natural student text + DialogueContext into structured ChatOps.
 */
export function parseVietnamese(rawText: string, opts: ParseOptions): ParseResult {
  const normFull = normalizeForNlp(rawText);
  if (!normFull) {
    return { ops: [], chips: [], confidence: 0, unmatched: [] };
  }

  const ops: ChatOp[] = [];
  const chips: ParsedChip[] = [];
  const unmatched: string[] = [];
  let note: string | undefined;
  let clarify: ParseResult['clarify'] | undefined;

  const pushOp = (op: ChatOp, label: string) => {
    const idx = ops.length;
    ops.push(op);
    chips.push({ label, opIndex: idx });
  };

  // Global fast checks: UNDO
  if (VERB_GROUPS.UNDO.test(normFull) && !/\b(?:ghim|nghi|ban|doi|ngay|cach|phuong\s+an)\b/.test(normFull)) {
    pushOp({ kind: 'undo' }, 'Hoàn tác');
    return { ops, chips, confidence: 1, unmatched: [] };
  }

  // Global check: "noi them N ngay" / "tang them N ngay"
  const expandDaysMatch = normFull.match(/\b(?:noi|tang)\s+(?:them\s+)?(\d)\s*ngay\b/);
  if (expandDaysMatch) {
    const delta = Number(expandDaysMatch[1]);
    const nextMax = Math.min(6, (opts.constraints.maxDays || 6) + delta);
    pushOp({ kind: 'constraint', patch: { maxDays: nextMax } }, `Tối đa ${nextMax} ngày`);
    return { ops, chips, confidence: 0.95, unmatched: [] };
  }

  // Global check: WHY / explainZero
  const hasWhy = VERB_GROUPS.WHY.test(normFull);
  if (hasWhy && !/\b(?:nghi|ban|doi|tao|di\s+hoc)\b/.test(normFull)) {
    pushOp({ kind: 'tool', tool: 'explainZero' }, 'Kiểm tra nguyên nhân 0 lịch');
    return { ops, chips, confidence: 0.95, unmatched: [] };
  }

  // Global check: Multi-turn refineProposal (e.g. "cach 2 ok nhung giu nguyen giai tich, mon kia doi sang sang")
  const proposalIdx = resolveProposalIndex(normFull, opts.context);
  if (proposalIdx !== null) {
    const proposal = opts.context.lastProposals[proposalIdx];
    const clauses = splitClauses(normFull);
    const keepCourses: string[] = [];
    let swap: { courseCode: string; want: SwapWant } | undefined;
    const allMentioned: string[] = [];

    for (const cl of clauses) {
      const courseMatch = matchCoursesInText(cl.norm, opts.courses);
      const isKeep = VERB_GROUPS.KEEP.test(cl.norm);
      const isSwap = VERB_GROUPS.SWAP.test(cl.norm) || /\b(?:sang|chieu)\b/.test(cl.norm);

      if (courseMatch.ambiguous && (isKeep || isSwap)) {
        clarify = {
          question: 'Ý bạn là môn nào?',
          options: courseMatch.matches.map((c) => ({
            label: `${c.code} · ${c.name}`,
            ops: [],
          })),
        };
        return { ops: [], chips: [], confidence: 0.5, unmatched: [], clarify };
      }

      if (courseMatch.matches.length === 1) {
        const code = courseMatch.matches[0].code;
        allMentioned.push(code);
        if (isKeep) {
          if (!keepCourses.includes(code)) keepCourses.push(code);
        } else if (isSwap) {
          swap = { courseCode: code, want: detectSwapWant(cl.norm) };
        }
      }

      const other = resolveOtherCourse(cl.norm, allMentioned, proposal);
      if (other.ambiguous && isSwap) {
        return {
          ops: [],
          chips: [],
          confidence: 0.5,
          unmatched: [],
          clarify: {
            question: 'Mình chưa rõ "môn kia" là môn nào trong các môn đã đổi:',
            options: other.candidates.map((c) => ({
              label: c,
              ops: [
                {
                  kind: 'tool',
                  tool: 'refineProposal',
                  args: { proposalIdx, keepCourses, swap: { courseCode: c, want: detectSwapWant(cl.norm) } },
                },
              ],
            })),
          },
        };
      }
      if (other.resolved && isSwap) {
        swap = { courseCode: other.resolved, want: detectSwapWant(cl.norm) };
      } else if (other.resolved && isKeep) {
        if (!keepCourses.includes(other.resolved)) keepCourses.push(other.resolved);
      }
    }

    if (keepCourses.length > 0 || swap) {
      pushOp(
        {
          kind: 'tool',
          tool: 'refineProposal',
          args: { proposalIdx, keepCourses, swap },
        },
        `Tinh chỉnh cách ${proposalIdx + 1}`
      );
      return { ops, chips, confidence: 0.95, unmatched: [] };
    }
  }

  // Global check: "xóa hết ô bận" / "bỏ hết lịch nghỉ" / "xóa lịch nghỉ"
  if (/\b(?:xoa|bo)\s+(?:het\s+|tat\s+ca\s+|toan\s+bo\s+)?(?:o\s+ban|lich\s+nghi|gio\s+ban|buoi\s+nghi|ngay\s+nghi)\b/.test(normFull)) {
    const blockedKeys = Object.entries(opts.constraints.timeMatrix || {})
      .filter(([, v]) => v === 'block')
      .map(([k]) => k);
    const hasRanges = (opts.constraints.blockedTimeRanges?.length ?? 0) > 0;
    if (blockedKeys.length === 0 && !hasRanges) {
      return {
        ops: [],
        chips: [],
        confidence: 1,
        unmatched: [],
        alreadyApplied: true,
        note: 'Hiện chưa có ô bận hoặc khung giờ bận nào.',
      };
    }
    if (blockedKeys.length > 0) {
      pushOp({ kind: 'matrix', cells: blockedKeys, value: 0 }, `Xóa ${blockedKeys.length} ô bận`);
    }
    if (hasRanges) {
      pushOp({ kind: 'constraint', patch: { blockedTimeRanges: [] } }, 'Xóa khung giờ bận');
    }
    return { ops, chips, confidence: 1, unmatched: [] };
  }

  // Split sentence(s) into ordered clauses
  const clauses = splitClauses(normFull);
  const fullHasFix = VERB_GROUPS.FIX.test(normFull);
  const fullHasOrphan = /\bbuoi\s+le\b/.test(normFull);

  // Draft matrix tracks layered ADD / OVERRIDE mutations across clauses
  const initialMatrix: TimeMatrix = { ...(opts.timeMatrixDraft ?? opts.constraints.timeMatrix) };
  const draftMatrix: TimeMatrix = { ...initialMatrix };
  let matrixTouched = false;
  let lastScopeDays: number[] = ALL_DAYS;
  let lastScopeSlots: number[] = [1, 2, 3, 4, 5];
  let lastMatrixAction: MatrixCell | 0 = 'block';
  let lastOverrideDays: number[] | null = null;
  let addedOrphanTool = false;
  let matchedClauses = 0;
  let matrixAlreadyApplied = false;

  for (const cl of clauses) {
    const t = cl.norm;
    let clauseMatched = false;

    // 1. EXCEPTION clause ("tru khi hoc cung lop 159908" / "tru khi mon ...")
    if (cl.relation === 'EXCEPTION') {
      const cid = extractClassId(t);
      if (cid) {
        pushOp({ kind: 'except', classId: cid }, `Miễn luật giờ lớp ${cid}`);
        clauseMatched = true;
      } else {
        const cm = matchCoursesInText(t, opts.courses);
        if (cm.matches.length === 1 && matrixTouched) {
          // Downgrade blocked cells to soft avoid (-1) for awareness
          for (const [k, v] of Object.entries(draftMatrix)) {
            if (v === 'block' && initialMatrix[k] !== 'block') draftMatrix[k] = -1;
          }
          pushOp({ kind: 'weight', key: 'timeMatrix', level: 100 }, `Hạ thành tránh cho ${cm.matches[0].code}`);
          clauseMatched = true;
        }
      }
      if (clauseMatched) matchedClauses++;
      else unmatched.push(cl.raw);
      continue;
    }

    // 2. Pin / Exclude / Friend class by ID (5..7 digits)
    const classId = extractClassId(t);
    if (classId) {
      if (/\b(?:hoc\s+cung\s+ban|chung\s+ban|xep\s+chung\s+ban|cung\s+ban|ban\s+be)\b/.test(t)) {
        pushOp({ kind: 'constraint', patch: { friendClassIds: [classId] } }, `Học cùng bạn lớp ${classId}`);
        clauseMatched = true;
      } else if (VERB_GROUPS.KEEP.test(t) || /\bchon\s+lop\b/.test(t)) {
        pushOp({ kind: 'pin', classId }, `Ghim lớp ${classId}`);
        clauseMatched = true;
      } else if (VERB_GROUPS.EXCLUDE.test(t) || /\bbo\b/.test(t)) {
        pushOp({ kind: 'exclude', classId }, `Ẩn lớp ${classId}`);
        clauseMatched = true;
      }
    }

    // 2b. Common student constraints: start time, max periods/day, lunch break, open slots, exclude building
    const maxPeriodsMatch = t.match(/\b(?:toi\s+da|khong\s+qua|duoi|<=)\s*(\d{1,2})\s*tiet\b/);
    if (maxPeriodsMatch) {
      const n = Math.max(4, Math.min(12, Number(maxPeriodsMatch[1])));
      pushOp({ kind: 'constraint', patch: { maxPeriodsPerDay: n } }, `Tối đa ${n} tiết/ngày`);
      clauseMatched = true;
    }

    if (/\b(?:bat\s+buoc\s+nghi\s+trua|khong\s+kep\s+trua|can\s+nghi\s+trua|phai\s+nghi\s+trua|du\s+gio\s+trua)\b/.test(t) ||
        (VERB_GROUPS.COMPLAINT.test(t) && /\b(?:trua|nghi\s+trua|kep\s+trua)\b/.test(t))) {
      pushOp({ kind: 'constraint', patch: { requireLunchBreak: true } }, 'Bắt buộc nghỉ trưa');
      clauseMatched = true;
    }

    if (/\b(?:chi\s+lop\s+con\s+cho|chi\s+lay\s+lop\s+con\s+(?:cho|slot)|con\s+cho\s+thoi|con\s+slot\s+thoi|khong\s+lay\s+lop\s+day)\b/.test(t)) {
      pushOp({ kind: 'constraint', patch: { onlyOpenSlots: true } }, 'Chỉ lấy lớp còn chỗ');
      clauseMatched = true;
    }

    const bldgMatch = t.match(/\b(?:tranh|ne|khong\s+hoc|bo|loai)\s+(?:toa|nha|phong)\s+([a-z0-9-]{1,6})\b/);
    if (bldgMatch) {
      const term = bldgMatch[1].toUpperCase();
      pushOp({ kind: 'constraint', patch: { excludeTerms: [term] } }, `Tránh tòa ${term}`);
      clauseMatched = true;
    }

    const startTimeMatch = t.match(/\b(?:vao\s+lop\s+sau|bat\s+dau\s+(?:tu|sau)|khong\s+hoc\s+truoc|hoc\s+tu)\s+(.+)/);
    if (startTimeMatch && !extractTimeRange(t)) {
      const parsedStart = extractSingleTime(startTimeMatch[1], false);
      if (parsedStart) {
        pushOp(
          { kind: 'constraint', patch: { minStartMin: parsedStart.minutes } },
          `Bắt đầu từ ${formatMinutes(parsedStart.minutes)}`
        );
        clauseMatched = true;
      }
    }

    // 3. Exact minute blocked time range (e.g. "T4 ban 14h-16h") OR global window ("hoc tu 8h den 5h chieu")
    const range = extractTimeRange(t);
    if (range) {
      const days = extractDays(t);
      const targetDays = days.length > 0 ? days : resolveMentionedDays(t, opts.context);
      const isNegativeRange = VERB_GROUPS.BLOCK.test(t) || VERB_GROUPS.AVOID.test(t);
      if (targetDays.length > 0) {
        const newRanges = targetDays.map((day) => ({ day, startMin: range.startMin, endMin: range.endMin }));
        pushOp(
          { kind: 'constraint', patch: { blockedTimeRanges: newRanges } },
          `${fmtDaysShort(targetDays)} bận ${formatMinutes(range.startMin)}–${formatMinutes(range.endMin)}`
        );
        clauseMatched = true;
      } else if (!isNegativeRange && /\b(?:hoc|chi\s+hoc|xep|tu)\b/.test(t)) {
        pushOp(
          { kind: 'constraint', patch: { minStartMin: range.startMin, maxEndMin: range.endMin } },
          `Học ${formatMinutes(range.startMin)}–${formatMinutes(range.endMin)}`
        );
        clauseMatched = true;
      }
    }

    // 4. Orphan day ("buoi le")
    if (/\bbuoi\s+le\b/.test(t)) {
      if (fullHasFix || /\b(?:met|hoi\s+met|chan|ngai)\b/.test(normFull)) {
        if (!addedOrphanTool) {
          const days = extractDays(t);
          const ctxDays = days.length > 0 ? days : resolveMentionedDays(normFull, opts.context);
          pushOp(
            { kind: 'tool', tool: 'fixIssue', args: { issueKind: 'orphanDay', days: ctxDays } },
            'Tìm cách sửa ngày học lẻ'
          );
          addedOrphanTool = true;
        }
      } else {
        pushOp({ kind: 'constraint', patch: { noOrphanDay: true } }, 'Không để ngày học lẻ');
      }
      clauseMatched = true;
    }

    // 5. Study days count ("di hoc 3 ngay", "xep gon 3 ngay", "3 ngay thoi", "toi da 4 ngay", "it nhat 3 ngay")
    const exactDaysMatch =
      t.match(/\b(?:xep\s+gon|gon|di\s+hoc|hoc|dung|chi\s+di|tuan\s+di(?:\s+hoc)?|mot\s+tuan)\s*([1-6])\s*ngay\b/) ||
      t.match(/\b([1-6])\s*ngay\s+(?:thoi|mot\s+tuan|1\s+tuan)\b/);
    const maxDaysMatch = t.match(/\b(?:toi\s+da|khong\s+qua|duoi|<=)\s*([1-6])\s*ngay\b/);
    const minDaysMatch = t.match(/\b(?:it\s+nhat|toi\s+thieu|>=)\s*([1-6])\s*ngay\b/);
    if (maxDaysMatch) {
      const n = Number(maxDaysMatch[1]);
      pushOp({ kind: 'constraint', patch: { maxDays: n } }, `Tối đa ${n} ngày`);
      clauseMatched = true;
    } else if (minDaysMatch) {
      const n = Number(minDaysMatch[1]);
      pushOp({ kind: 'constraint', patch: { minDays: n } }, `Ít nhất ${n} ngày`);
      clauseMatched = true;
    } else if (exactDaysMatch) {
      const n = Number(exactDaysMatch[1]);
      pushOp({ kind: 'constraint', patch: { minDays: n, maxDays: n } }, `Đi học ${n} ngày/tuần`);
      clauseMatched = true;
    }

    // 6. Leave-before / end-time cutoff (distinguish strict-before vs inclusive)
    // - Strict before ("về trước 5h30", "tan trước 5h30", complaint "vẫn có ca về 5h30") -> maxEndMin = minutes - 1
    // - Inclusive ("không học sau 5h30", "về muộn nhất 5h30", and explicit "k về trước 5h30") -> maxEndMin = minutes
    const hasEndBeforeFalseNeg = /\bkhong\s+ve\s+truoc\b/.test(t);
    const strictBeforeMatch = !hasEndBeforeFalseNeg
      ? t.match(/\b(?:ve\s+truoc|tan\s+truoc|xong\s+truoc|bo\s+ca\s+(?:ve\s+)?|loai\s+ca\s+(?:ve\s+)?)\s*(.+)/)
      : null;
    const complaintEndMatch =
      !hasEndBeforeFalseNeg && VERB_GROUPS.COMPLAINT.test(t) && !range
        ? t.match(/\b(?:ve|tan|muon|sau|ca|den|luc)\s*(.+)/)
        : null;
    const inclusiveEndMatch = t.match(/\b(?:khong\s+hoc\s+sau|khong\s+ve\s+sau|khong\s+ve\s+truoc|ve\s+muon\s+nhat|hoc\s+den|tan\s+muon\s+nhat)\s+(.+)/);

    if (strictBeforeMatch) {
      const parsedTime = extractSingleTime(strictBeforeMatch[1], true);
      if (parsedTime) {
        const cutoff = Math.max(0, parsedTime.minutes - 1);
        pushOp(
          { kind: 'constraint', patch: { maxEndMin: cutoff } },
          `Về trước ${formatMinutes(parsedTime.minutes)}`
        );
        clauseMatched = true;
      }
    } else if (inclusiveEndMatch) {
      const parsedTime = extractSingleTime(inclusiveEndMatch[1], true);
      if (parsedTime) {
        pushOp(
          { kind: 'constraint', patch: { maxEndMin: parsedTime.minutes } },
          `Không học sau ${formatMinutes(parsedTime.minutes)}`
        );
        if (hasEndBeforeFalseNeg) {
          note = 'Nếu ý bạn khác, bấm × để bỏ.';
        }
        clauseMatched = true;
      }
    } else if (complaintEndMatch && !extractDays(t).length) {
      const parsedTime = extractSingleTime(complaintEndMatch[1], true);
      if (parsedTime && parsedTime.minutes >= 840) {
        const cutoff = Math.max(0, parsedTime.minutes - 1);
        pushOp(
          { kind: 'constraint', patch: { maxEndMin: cutoff } },
          `Về trước ${formatMinutes(parsedTime.minutes)}`
        );
        clauseMatched = true;
      }
    }

    // 7. Course swap ("doi mon giai tich sang sang")
    if (!clauseMatched && VERB_GROUPS.SWAP.test(t)) {
      const cm = matchCoursesInText(t, opts.courses);
      if (cm.ambiguous) {
        clarify = {
          question: 'Ý bạn là muốn đổi môn nào?',
          options: cm.matches.map((c) => ({
            label: `${c.code} · ${c.name}`,
            ops: [{ kind: 'tool', tool: 'swapCourse', args: { courseCode: c.code, want: detectSwapWant(t) } }],
          })),
        };
        return { ops: [], chips: [], confidence: 0.5, unmatched: [], clarify };
      }
      if (cm.matches.length === 1) {
        const want = detectSwapWant(t);
        if (want.shift || want.avoidKip1 || (want.avoidDays && want.avoidDays.length > 0)) {
          pushOp(
            { kind: 'tool', tool: 'swapCourse', args: { courseCode: cm.matches[0].code, want } },
            `Đổi lớp ${cm.matches[0].code}`
          );
          clauseMatched = true;
        }
      }
    }

    // 8. Soft avoid / prefer criterion ("ne kip 1", "kho day som", "it cho", "du nghi trua", "khong hoc don")
    // When a specific day is mentioned with kíp 1 (e.g. "han che kip 1 thu 4"), let Step 9 handle the exact matrix cell.
    const hasHardBlock = VERB_GROUPS.BLOCK.test(t);
    const hasAvoid = VERB_GROUPS.AVOID.test(t);
    const hasComplaint = VERB_GROUPS.COMPLAINT.test(t);
    const hasSpecificDay = extractDays(t).length > 0;
    if (!clauseMatched && !hasSpecificDay && ((hasAvoid && !hasHardBlock) || /\b(?:kho\s+day\s+som|ngai\s+day\s+som|khong\s+day\s+som)\b/.test(t))) {
      for (const wk of WEIGHT_KEYWORDS) {
        if (wk.regex.test(t)) {
          const label = wk.key === 'sleepIn' && opts.schoolMeta ? `Né ${opts.schoolMeta.earlySlotLabel}` : wk.label;
          pushOp({ kind: 'weight', key: wk.key, level: 100 }, label);
          clauseMatched = true;
          break;
        }
      }
    }

    // 9. Matrix cell operations (supports layered ADD & OVERRIDE like "nghi sang tru thu 3 nhung khong hoc kip 1")
    // Also treats conversational complaints like "sao van dinh chieu t3" as hard 'block'.
    if (!clauseMatched && !range && !/\b(?:buoi\s+le|ve\s+truoc|ve\s+sau|ve\s+muon|ngay\s+nghi)\b/.test(t)) {
      const days = extractDays(t);
      const slots = extractSlots(t);
      let explicitAction = detectAction(t);
      if (explicitAction === null && hasComplaint && (days.length > 0 || slots.length > 0)) {
        explicitAction = 'block';
      }
      const hasTimeTarget = days.length > 0 || slots.length > 0;

      // Skip "hoc sang"/"hoc chieu" preset phrase if no specific days and it's not a hard block
      const isShiftPreset =
        days.length === 0 &&
        slots.length > 0 &&
        explicitAction === null &&
        /\b(?:hoc\s+chieu|ranh\s+sang|ve\s+som|hoc\s+sang|ranh\s+chieu)\b/.test(t);

      // Skip soft "ne kip 1" / "ne ca 1" / "ne slot 1" / "ne sang 1" already handled above
      const isSoftSkip =
        explicitAction === -1 && days.length === 0 && /\b(?:kip\s*1|ca\s*1|slot\s*1|sang\s*1|ca\s+dau)\b/.test(t);

      if (hasTimeTarget && !isShiftPreset && !isSoftSkip) {
        let action: MatrixCell | 0 | null = explicitAction;
        let targetDays: number[] = days;
        let targetSlots: number[] = slots;

        if (cl.relation === 'OVERRIDE') {
          if (action === null) {
            // Bare exception like "tru thu 3" inverts the previous action
            action = lastMatrixAction === 'block' || lastMatrixAction === -1 ? 0 : 'block';
          }
          if (targetDays.length === 0) {
            targetDays = lastOverrideDays ?? lastScopeDays;
          } else {
            lastOverrideDays = targetDays;
          }
          if (targetSlots.length === 0) {
            targetSlots = lastScopeSlots;
          }
        } else if (
          cl.relation === 'ADD' &&
          (cl.connector === ',' || cl.connector === 'va') &&
          action === null &&
          matrixTouched
        ) {
          // Inherit action & slots for comma-separated day lists ("nghỉ t2, t4, t6", "né chiều t3, t5")
          action = lastMatrixAction;
          if (targetDays.length === 0) {
            targetDays = lastScopeDays;
          }
          if (targetSlots.length === 0) {
            targetSlots = lastScopeSlots;
          }
        } else {
          if (targetDays.length === 0) {
            const ctxDays = resolveMentionedDays(t, opts.context);
            targetDays = ctxDays.length > 0 ? ctxDays : ALL_DAYS;
          }
          if (targetSlots.length === 0) targetSlots = [1, 2, 3, 4, 5];
        }

        if (action !== null) {
          for (const d of targetDays) {
            for (const s of targetSlots) {
              const k = `${d}-${s}`;
              if (action === 0) delete draftMatrix[k];
              else draftMatrix[k] = action;
            }
          }
          matrixTouched = true;
          if (cl.relation !== 'OVERRIDE') {
            lastScopeDays = targetDays;
            lastScopeSlots = targetSlots;
            lastMatrixAction = action;
            lastOverrideDays = null;
          }
          clauseMatched = true;
        }
      }
    }

    // 10. Sort presets (when no matrix/constraint already took the phrase)
    if (!clauseMatched) {
      for (const pk of PRESET_KEYWORDS) {
        if (pk.regex.test(t)) {
          pushOp({ kind: 'preset', id: pk.id }, pk.label);
          clauseMatched = true;
          break;
        }
      }
    }

    // 11. Other weight keywords (e.g. "du nghi trua", "chia deu")
    if (!clauseMatched) {
      for (const wk of WEIGHT_KEYWORDS) {
        if (wk.regex.test(t)) {
          const label = wk.key === 'sleepIn' && opts.schoolMeta ? `Né ${opts.schoolMeta.earlySlotLabel}` : wk.label;
          pushOp({ kind: 'weight', key: wk.key, level: 100 }, label);
          clauseMatched = true;
          break;
        }
      }
    }

    // 12. Pure greeting / commentary inside a multi-clause diagnostic sentence ("lich nay ok day")
    const isFiller =
      /^(?:lich\s+nay\s+ok(?:\s+day)?|ok(?:\s+day)?|toi\s+muon\s+tao\s+lich|cho\s+toi|toi\s+muon|cach\s+nao\s+xu\s+ly\s+khong|xu\s+ly\s+sao|co\s+cach\s+nao\s+khong|hoi\s+met|co\s+buoi\s+le)$/.test(
        t
      );

    if (clauseMatched) {
      matchedClauses++;
    } else if (!isFiller && !(fullHasOrphan && fullHasFix)) {
      unmatched.push(cl.raw);
    }
  }

  // Emit consolidated matrix diff ops (grouped by resulting cell value)
  if (matrixTouched) {
    const addedBlocks: string[] = [];
    const addedAvoid: string[] = [];
    const addedPrefer: string[] = [];
    const cleared: string[] = [];

    const allKeys = new Set([...Object.keys(initialMatrix), ...Object.keys(draftMatrix)]);
    for (const k of allKeys) {
      const before = initialMatrix[k];
      const after = draftMatrix[k];
      if (before === after) continue;
      if (after === 'block') addedBlocks.push(k);
      else if (after === -1) addedAvoid.push(k);
      else if (after === 1) addedPrefer.push(k);
      else if (!after && before) cleared.push(k);
    }

    // Sort keys consistently
    const sortKeys = (arr: string[]) => arr.sort();
    const describeCells = (prefix: string, keys: string[]) => {
      const byDay = new Map<number, number[]>();
      for (const k of keys) {
        const [d, s] = k.split('-').map(Number);
        (byDay.get(d) ?? byDay.set(d, []).get(d)!).push(s);
      }
      const groups: string[] = [];
      for (const [d, sl] of Array.from(byDay.entries()).sort((a, b) => a[0] - b[0])) {
        groups.push(`T${d} (${fmtSlotsShort(sl.sort((a, b) => a - b), opts.schoolMeta)})`);
      }
      if (groups.length === 6) {
        const firstSlots = Array.from(byDay.values())[0].sort((a, b) => a - b);
        const allSame = Array.from(byDay.values()).every(
          (sl) => sl.length === firstSlots.length && sl.sort((a, b) => a - b).every((v, i) => v === firstSlots[i])
        );
        if (allSame) return `${prefix} ${fmtSlotsShort(firstSlots, opts.schoolMeta)} T2–T7`;
      }
      return `${prefix} ${groups.slice(0, 3).join(', ')}${groups.length > 3 ? ` +${groups.length - 3}` : ''}`;
    };

    if (addedBlocks.length > 0) {
      const sorted = sortKeys(addedBlocks);
      pushOp({ kind: 'matrix', cells: sorted, value: 'block' }, describeCells('Nghỉ', sorted));
    }
    if (addedAvoid.length > 0) {
      const sorted = sortKeys(addedAvoid);
      pushOp({ kind: 'matrix', cells: sorted, value: -1 }, describeCells('Né', sorted));
    }
    if (addedPrefer.length > 0) {
      const sorted = sortKeys(addedPrefer);
      pushOp({ kind: 'matrix', cells: sorted, value: 1 }, describeCells('Thích', sorted));
    }
    if (cleared.length > 0) {
      const sorted = sortKeys(cleared);
      pushOp({ kind: 'matrix', cells: sorted, value: 0 }, describeCells('Mở lại', sorted));
    }
    if (addedBlocks.length === 0 && addedAvoid.length === 0 && addedPrefer.length === 0 && cleared.length === 0) {
      matrixAlreadyApplied = true;
    }
  }

  // Compute confidence (extract-first: if at least 1 op was extracted, don't throw it away for conversational fluff)
  let confidence = 0;
  if (ops.length > 0 || matrixAlreadyApplied) {
    const totalMeaningful = matchedClauses + unmatched.length;
    confidence = totalMeaningful > 0 ? Math.max(0.6, Math.min(1, matchedClauses / totalMeaningful)) : 0.85;
    if (matrixTouched && unmatched.length === 0) confidence = 1;
    if (addedOrphanTool) confidence = Math.max(confidence, 0.9);
  }

  return {
    ops,
    chips,
    confidence,
    unmatched: ops.length === 0 && !matrixAlreadyApplied && unmatched.length === 0 ? [normFull] : unmatched,
    note: matrixAlreadyApplied ? 'Các ô bạn yêu cầu đã ở đúng trạng thái này rồi.' : note,
    alreadyApplied: matrixAlreadyApplied && ops.length === 0 ? true : undefined,
    clarify,
  };
}
