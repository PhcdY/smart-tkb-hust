import type { Clause, ClauseRelation } from './types';
import { DAY_WORD_MAP } from './lexicon';

type TargetKind = 'day' | 'slot' | 'shift' | 'course';

function detectTargetKinds(normClause: string): Set<TargetKind> {
  const kinds = new Set<TargetKind>();
  for (const d of DAY_WORD_MAP) {
    d.regex.lastIndex = 0;
    if (d.regex.test(normClause)) {
      kinds.add('day');
      break;
    }
  }
  if (/\b(?:kip|ca|slot)\s*[1-5]\b|\bk[1-5]\b/.test(normClause)) kinds.add('slot');
  if (/\b(?:sang|chieu|toi)\b/.test(normClause)) kinds.add('shift');
  if (/\b(?:mon|lop|[a-z]{2,4}\d{4})\b/.test(normClause)) kinds.add('course');
  return kinds;
}

function hasSharedKind(a: Set<TargetKind>, b: Set<TargetKind>): boolean {
  for (const k of a) if (b.has(k)) return true;
  // A shift/slot override in Vietnamese often narrows a previous shift/day clause
  if ((a.has('day') || a.has('shift') || a.has('slot')) && (b.has('day') || b.has('shift') || b.has('slot'))) {
    return true;
  }
  return false;
}

// Match longest connectors first; never split on "voi" or inside "lam them" / "hoc them".
const CONNECTOR_REGEX =
  /\s*(?:,\s*|;\s*|\b(tru\s+khi|ngoai\s+tru\s+lop|ngoai\s+tru\s+mon|ngoai\s+tru|tru|rieng|nhung|ma|va|(?<!\b(?:lam|hoc)\s+)them)\b)\s*/g;

/**
 * Splits a normalized utterance into sentences and ordered clauses with relation tags:
 * FIRST, ADD, OVERRIDE, EXCEPTION.
 *
 * Crucially, "nhung"/"ma" only becomes OVERRIDE when the following clause shares a target kind
 * (day/slot/shift/course) with the preceding clause — otherwise it stays ADD
 * (e.g. "lich nay ok nma co 1 buoi bi le" -> ADD).
 */
export function splitClauses(normText: string): Clause[] {
  const sentences = normText
    .split(/[.?!\n]+/)
    .map((s) => s.trim())
    .filter(Boolean);

  const allClauses: Clause[] = [];

  for (const sentence of sentences) {
    const rawParts: Array<{ text: string; connector: string }> = [];
    CONNECTOR_REGEX.lastIndex = 0;
    let lastIdx = 0;
    let pendingConnector = '';
    let match: RegExpExecArray | null;

    while ((match = CONNECTOR_REGEX.exec(sentence)) !== null) {
      const before = sentence.slice(lastIdx, match.index).trim();
      if (before) {
        rawParts.push({ text: before, connector: pendingConnector });
      }
      pendingConnector = (match[1] || match[0]).trim();
      lastIdx = CONNECTOR_REGEX.lastIndex;
    }
    const tail = sentence.slice(lastIdx).trim();
    if (tail) {
      rawParts.push({ text: tail, connector: pendingConnector });
    }

    for (let i = 0; i < rawParts.length; i++) {
      const part = rawParts[i];
      const conn = part.connector;
      let relation: ClauseRelation = 'FIRST';

      if (i > 0 || allClauses.length > 0) {
        if (!conn || conn === ',' || conn === ';' || conn === 'va' || conn === 'them') {
          relation = 'ADD';
        } else if (
          conn === 'tru khi' ||
          conn === 'ngoai tru lop' ||
          conn === 'ngoai tru mon' ||
          conn === 'ngoai tru'
        ) {
          relation = 'EXCEPTION';
        } else if (conn === 'tru' || conn === 'rieng') {
          relation = 'OVERRIDE';
        } else if (conn === 'nhung' || conn === 'ma') {
          const prevText = i > 0 ? rawParts[i - 1].text : allClauses[allClauses.length - 1].norm;
          const prevKinds = detectTargetKinds(prevText);
          const curKinds = detectTargetKinds(part.text);
          // Also check if current clause starts with negation/time-filter action (e.g. "nhung khong hoc kip 1")
          const isTimeOverride = hasSharedKind(prevKinds, curKinds) && prevKinds.size > 0 && curKinds.size > 0;
          const isPureDiagnostic = /\b(?:buoi\s+le|cach\s+nao|xu\s+ly|ok|duoc|dep)\b/.test(prevText) &&
            !/\b(?:nghi|ban|hoc|sang|chieu|toi|kip)\b/.test(prevText.replace(/\b(?:buoi\s+le)\b/g, ''));
          relation = isTimeOverride && !isPureDiagnostic ? 'OVERRIDE' : 'ADD';
        } else {
          relation = 'ADD';
        }
      }

      allClauses.push({
        raw: part.text,
        norm: part.text,
        relation,
        connector: conn,
      });
    }
  }

  return allClauses;
}
