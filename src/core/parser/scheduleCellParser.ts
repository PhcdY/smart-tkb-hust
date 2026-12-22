import type { PeriodScheduleConfig, Shift } from '../types';
import { cleanCell, parseDay, parseTimeRange } from './weekTimeParser';

export interface SplitSessionInput {
  dayRaw: unknown;
  timeRangeRaw: unknown;
  startPeriodRaw: unknown;
  endPeriodRaw: unknown;
  periodCountRaw: unknown;
  shiftRaw: unknown;
  roomRaw: unknown;
  weeksRaw: unknown;
  startDateRaw: unknown;
  endDateRaw: unknown;
  weekStepRaw: unknown;
  scheduleTextRaw: unknown;
}

export interface ParsedCombinedSession {
  day: number;
  startMin: number;
  endMin: number;
  startPeriod: number | null;
  endPeriod: number | null;
  shift: Shift;
  room: string;
  weeksRaw: string;
}

function splitLines(val: unknown): string[] {
  const s = cleanCell(val);
  if (!s) return [];
  return s
    .split(/\r?\n/)
    .map((x) => x.trim())
    .filter(Boolean);
}

/**
 * Zips multi-line cells (e.g. Edusoft/PTIT/HCMUT/AJC rows where Day = "2\n5",
 * Period = "1-3\n7-9", Room = "A101\nB202") into individual session inputs.
 * Single-line columns are broadcast across every session line.
 */
export function splitMultiLineSessions(input: SplitSessionInput): SplitSessionInput[] {
  const dayLines = splitLines(input.dayRaw);
  const timeLines = splitLines(input.timeRangeRaw);
  const spLines = splitLines(input.startPeriodRaw);
  const epLines = splitLines(input.endPeriodRaw);
  const pcLines = splitLines(input.periodCountRaw);
  const shiftLines = splitLines(input.shiftRaw);
  const roomLines = splitLines(input.roomRaw);
  const weeksLines = splitLines(input.weeksRaw);
  const sdLines = splitLines(input.startDateRaw);
  const edLines = splitLines(input.endDateRaw);
  const wsLines = splitLines(input.weekStepRaw);
  const schedLines = splitLines(input.scheduleTextRaw);

  const count = Math.max(
    1,
    dayLines.length,
    timeLines.length,
    spLines.length,
    epLines.length,
    roomLines.length,
    weeksLines.length
  );

  // If scheduleText has lines and day/time are empty, return one per schedule line
  if (count === 1 && schedLines.length > 1) {
    return schedLines.map((line) => ({ ...input, scheduleTextRaw: line }));
  }

  if (count === 1) return [input];

  const pick = (arr: string[], i: number, fallback: unknown): unknown => {
    if (arr.length === 0) return fallback;
    if (arr.length === 1) return arr[0];
    return arr[i] ?? arr[arr.length - 1];
  };

  const out: SplitSessionInput[] = [];
  for (let i = 0; i < count; i++) {
    out.push({
      dayRaw: pick(dayLines, i, input.dayRaw),
      timeRangeRaw: pick(timeLines, i, input.timeRangeRaw),
      startPeriodRaw: pick(spLines, i, input.startPeriodRaw),
      endPeriodRaw: pick(epLines, i, input.endPeriodRaw),
      periodCountRaw: pick(pcLines, i, input.periodCountRaw),
      shiftRaw: pick(shiftLines, i, input.shiftRaw),
      roomRaw: pick(roomLines, i, input.roomRaw),
      weeksRaw: pick(weeksLines, i, input.weeksRaw),
      startDateRaw: pick(sdLines, i, input.startDateRaw),
      endDateRaw: pick(edLines, i, input.endDateRaw),
      weekStepRaw: pick(wsLines, i, input.weekStepRaw),
      scheduleTextRaw: pick(schedLines, i, input.scheduleTextRaw),
    });
  }
  return out;
}

/**
 * Parses a single combined schedule column containing one or more sessions, e.g.:
 * - "Thứ 2 (Tiết 1-3) - A101; Thứ 5 (Tiết 4-6) - B202"
 * - "T2(1-3) P.301-G2\nT5(7-9) P.204-GĐ2"
 * - "Thứ 3, Ca 2, Phòng B302, Tuần 1-15"
 * - "T4 07:00-09:30 D3-201"
 */
export function parseCombinedScheduleText(
  rawText: unknown,
  schedule?: PeriodScheduleConfig
): ParsedCombinedSession[] {
  const full = cleanCell(rawText);
  if (!full) return [];

  const segments = full
    .split(/[\r\n;]+/)
    .map((s) => s.trim())
    .filter(Boolean);

  const results: ParsedCombinedSession[] = [];

  for (const seg of segments) {
    // 1. Extract day
    const dayMatch = seg.match(
      /\b(Thứ\s*(?:[2-7]|hai|ba|tư|tu|bốn|bon|năm|nam|sáu|sau|bảy|bay)|Chủ\s*nhật|CN|T[2-7]|Mon|Tue|Wed|Thu|Fri|Sat|Sun)\b/i
    );
    const day = dayMatch ? parseDay(dayMatch[1]) : null;
    if (!day) continue;

    // 2. Extract optional weeks
    let weeksRaw = '';
    let rest = seg.replace(dayMatch![0], ' ');
    const weeksMatch = rest.match(/\b(?:Tuần|Tuan|W)\s*[:.]?\s*([0-9,\-–—\s;]+)\b/i);
    if (weeksMatch) {
      weeksRaw = weeksMatch[1].trim().replace(/[,;\s]+$/, '');
      rest = rest.replace(weeksMatch[0], ' ');
    }

    // 3. Extract time/period/slot
    let timeToken = '';
    const explicitClock = rest.match(/(\d{1,2}[:h]\d{2}\s*[-–—]\s*\d{1,2}[:h]\d{2}|\d{4}\s*[-–—]\s*\d{4})/i);
    const explicitSlot = rest.match(/\b(Ca|Slot|Kíp|Kip)\s*([1-8])\b/i);
    const explicitPeriodParen = rest.match(/\(\s*(?:Tiết|Tiet|T)?\s*([0-9]+(?:\s*(?:[-–—>,]|->)\s*[0-9]+)*)\s*\)/i);
    const explicitPeriodWord = rest.match(/\b(?:Tiết|Tiet)\s*[:.]?\s*([0-9]+(?:\s*(?:[-–—>,]|->)\s*[0-9]+)*)/i);

    if (explicitClock) {
      timeToken = explicitClock[1];
      rest = rest.replace(explicitClock[0], ' ');
    } else if (explicitSlot) {
      timeToken = `${explicitSlot[1]} ${explicitSlot[2]}`;
      rest = rest.replace(explicitSlot[0], ' ');
    } else if (explicitPeriodParen) {
      timeToken = explicitPeriodParen[1];
      rest = rest.replace(explicitPeriodParen[0], ' ');
    } else if (explicitPeriodWord) {
      timeToken = explicitPeriodWord[1];
      rest = rest.replace(explicitPeriodWord[0], ' ');
    }

    const timeInfo = parseTimeRange(timeToken, undefined, undefined, undefined, { schedule });
    if (!timeInfo) continue;

    // 4. Extract room from remaining text
    let room = rest
      .replace(/^[\s,.\-–—:()]+|[\s,.\-–—:()]+$/g, '')
      .replace(/^(?:Phòng|Phong|Giảng\s*đường|Giang\s*duong|P\.)\s*[:.]?\s*/i, '')
      .replace(/\s+/g, ' ')
      .trim();

    const explicitRoom = rest.match(/\b(?:Phòng|Phong|Giảng\s*đường|P\.)\s*[:.]?\s*([A-Za-zÀ-ỹ0-9.\-/_]+)/i);
    if (explicitRoom) {
      room = explicitRoom[1].trim();
    }

    results.push({
      day,
      startMin: timeInfo.startMin,
      endMin: timeInfo.endMin,
      startPeriod: timeInfo.startPeriod,
      endPeriod: timeInfo.endPeriod,
      shift: timeInfo.shift,
      room,
      weeksRaw,
    });
  }

  return results;
}
