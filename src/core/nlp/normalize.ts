import { normalizeVi } from '../parser/weekTimeParser';
import { PHRASE_REPLACEMENTS, TEENCODE_MAP } from './lexicon';

/**
 * Normalizes a Vietnamese student utterance:
 * - lowercases & strips diacritics (via normalizeVi)
 * - separates glued tokens like "t2k1" -> "t2 k1", "thu6" -> "thu 6", "kip1" -> "kip 1"
 * - expands common teencode / abbreviations token-by-token
 * - normalizes common multi-word phrases
 */
export function normalizeForNlp(raw: string): string {
  let s = normalizeVi(raw);
  // Keep punctuation needed for sentence/clause splitting & time ranges, normalize dashes
  s = s.replace(/[–—]/g, '-');
  // Split glued tokens: t2k1 -> t2 k1, thu6 -> thu 6, kip1 -> kip 1, ca1 -> ca 1, slot1 -> slot 1
  s = s.replace(/\b(t[2-7])(k[1-5])\b/g, '$1 $2');
  s = s.replace(/\b(thu)(\d)\b/g, '$1 $2');
  s = s.replace(/\b(kip|ca|slot)([1-6])\b/g, '$1 $2');
  // Normalize "5 rưỡi" -> "5r"
  s = s.replace(/\b(\d{1,2})\s+ruoi\b/g, '$1r');
  // Token-level teencode replacement
  s = s
    .split(/(\s+|[,;:.?!()])/)
    .map((tok) => {
      if (!tok || /^[\s,;:.?!()]+$/.test(tok)) return tok;
      return TEENCODE_MAP[tok] ?? tok;
    })
    .join('');
  // Multi-word phrases
  for (const [regex, rep] of PHRASE_REPLACEMENTS) {
    s = s.replace(regex, rep);
  }
  s = s.replace(/[ \t]+/g, ' ').trim();
  return s;
}

/**
 * Parses a single time expression (normalized) into minutes from 00:00.
 * Handles: 5h30, 17h30, 17:30, 5r, 14h, 5h.
 * If hour <= 6 and afternoon/evening/leave context is true, adds 12 hours.
 */
export function parseTimeValue(expr: string, assumePm = false): number | null {
  const clean = expr.trim().toLowerCase();
  let h = -1;
  let m = 0;

  let match = clean.match(/^(\d{1,2}):(\d{2})$/);
  if (match) {
    h = Number(match[1]);
    m = Number(match[2]);
  } else if ((match = clean.match(/^(\d{1,2})h(\d{1,2})$/))) {
    h = Number(match[1]);
    m = Number(match[2]);
  } else if ((match = clean.match(/^(\d{1,2})r$/))) {
    h = Number(match[1]);
    m = 30;
  } else if ((match = clean.match(/^(\d{1,2})h$/))) {
    h = Number(match[1]);
    m = 0;
  } else {
    return null;
  }

  if (h < 0 || h > 23 || m < 0 || m > 59) return null;
  if (assumePm && h >= 1 && h <= 6) h += 12;
  return h * 60 + m;
}

const TIME_TOKEN_SRC = '(?:\\d{1,2}:\\d{2}|\\d{1,2}h\\d{1,2}|\\d{1,2}r|\\d{1,2}h)';

/**
 * Extracts a time range like "14h-16h", "tu 14h den 16h", "14:00 - 16:00", "2h chieu den 4h".
 */
export function extractTimeRange(normClause: string): { startMin: number; endMin: number; matched: string } | null {
  const rangeRegex = new RegExp(
    `(?:tu\\s+)?(${TIME_TOKEN_SRC})(?:\\s*(sang|chieu|toi))?\\s*(?:-|den|toi)\\s*(${TIME_TOKEN_SRC})(?:\\s*(sang|chieu|toi))?`
  );
  const m = normClause.match(rangeRegex);
  if (!m) return null;
  const ctxPm =
    m[2] === 'chieu' ||
    m[2] === 'toi' ||
    m[4] === 'chieu' ||
    m[4] === 'toi' ||
    /\b(?:chieu|toi|ve|tan|muon)\b/.test(normClause);
  const isAm1 = m[2] === 'sang';
  const isAm2 = m[4] === 'sang';
  const startMin = parseTimeValue(m[1], !isAm1 && ctxPm);
  const endMin = parseTimeValue(m[3], !isAm2 && (ctxPm || (startMin !== null && startMin >= 720)));
  if (startMin === null || endMin === null || endMin <= startMin) return null;
  return { startMin, endMin, matched: m[0] };
}

/**
 * Extracts a standalone time expression (e.g. "ve truoc 5h30", "khong hoc sau 17h30").
 */
export function extractSingleTime(
  normClause: string,
  assumePmDefault = false
): { minutes: number; matched: string } | null {
  const r = new RegExp(`(${TIME_TOKEN_SRC})(?:\\s*(sang|chieu|toi))?`);
  const m = normClause.match(r);
  if (!m) return null;
  const isAm = m[2] === 'sang';
  const isPm = m[2] === 'chieu' || m[2] === 'toi' || assumePmDefault;
  const minutes = parseTimeValue(m[1], !isAm && isPm);
  if (minutes === null) return null;
  return { minutes, matched: m[0] };
}
