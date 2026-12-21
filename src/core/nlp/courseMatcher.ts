import type { CourseInfo } from '../types';
import { normalizeVi } from '../parser/weekTimeParser';

const ROMAN_TO_ARABIC: Record<string, string> = {
  i: '1',
  ii: '2',
  iii: '3',
  iv: '4',
  v: '5',
};
const ARABIC_TO_ROMAN: Record<string, string> = {
  '1': 'i',
  '2': 'ii',
  '3': 'iii',
  '4': 'iv',
  '5': 'v',
};

function convertNumTokens(tokens: string[], table: Record<string, string>): string[] {
  return tokens.map((t) => table[t] ?? t);
}

export interface CourseMatchResult {
  matches: CourseInfo[];
  score: number;
  ambiguous: boolean;
}

/**
 * Generates normalized search aliases for one course (code, full name, roman/arabic swaps,
 * initials like "gt1"/"gti", name without trailing number like "giai tich").
 */
export function buildCourseAliases(course: CourseInfo): string[] {
  const aliases = new Set<string>();
  const code = course.code.toLowerCase();
  aliases.add(code);

  const nameNorm = normalizeVi(course.name)
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!nameNorm) return Array.from(aliases);

  const tokens = nameNorm.split(' ').filter(Boolean);
  aliases.add(nameNorm);
  aliases.add(convertNumTokens(tokens, ROMAN_TO_ARABIC).join(' '));
  aliases.add(convertNumTokens(tokens, ARABIC_TO_ROMAN).join(' '));

  // Initials (e.g., "giai tich ii" -> "gtii", "gt2")
  if (tokens.length >= 2) {
    const last = tokens[tokens.length - 1];
    const isNum = Boolean(ROMAN_TO_ARABIC[last] || ARABIC_TO_ROMAN[last]);
    if (isNum) {
      const baseTokens = tokens.slice(0, -1);
      const baseInit = baseTokens.map((t) => t[0]).join('');
      const baseName = baseTokens.join(' ');
      aliases.add(baseName);
      aliases.add(`${baseInit}${last}`);
      if (ROMAN_TO_ARABIC[last]) aliases.add(`${baseInit}${ROMAN_TO_ARABIC[last]}`);
      if (ARABIC_TO_ROMAN[last]) aliases.add(`${baseInit}${ARABIC_TO_ROMAN[last]}`);
    } else {
      aliases.add(tokens.map((t) => t[0]).join(''));
    }
  }

  return Array.from(aliases).filter((a) => a.length >= 2);
}

/**
 * Matches a normalized clause against ONLY the user's selected courses.
 * Zero external dependencies: uses exact phrase & token-overlap scoring.
 */
export function matchCoursesInText(normText: string, courses: CourseInfo[]): CourseMatchResult {
  if (!normText || courses.length === 0) return { matches: [], score: 0, ambiguous: false };

  const paddedText = ` ${normText.replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim()} `;
  const scored: Array<{ course: CourseInfo; score: number }> = [];

  for (const c of courses) {
    const aliases = buildCourseAliases(c);
    let best = 0;

    // Direct course code hit is strongest
    if (paddedText.includes(` ${c.code.toLowerCase()} `)) {
      best = 100;
    } else {
      for (const alias of aliases) {
        if (alias.length < 3 && alias !== c.code.toLowerCase()) continue;
        if (paddedText.includes(` ${alias} `)) {
          // Prefer more specific (longer) alias matches
          const s = 50 + Math.min(45, alias.length * 2);
          if (s > best) best = s;
        }
      }
      // Fallback: token overlap on name words
      if (best === 0) {
        const nameTokens = normalizeVi(c.name)
          .replace(/[^a-z0-9\s]/g, ' ')
          .split(/\s+/)
          .filter((t) => t.length >= 2);
        if (nameTokens.length > 0) {
          let hit = 0;
          for (const t of nameTokens) {
            if (paddedText.includes(` ${t} `)) hit++;
          }
          if (hit >= 2 || (nameTokens.length === 1 && hit === 1)) {
            best = Math.round((hit / nameTokens.length) * 45);
          }
        }
      }
    }

    if (best > 0) scored.push({ course: c, score: best });
  }

  if (scored.length === 0) return { matches: [], score: 0, ambiguous: false };
  scored.sort((a, b) => b.score - a.score);
  const topScore = scored[0].score;
  const tied = scored.filter((s) => s.score === topScore).map((s) => s.course);
  return {
    matches: tied,
    score: topScore,
    ambiguous: tied.length > 1,
  };
}
