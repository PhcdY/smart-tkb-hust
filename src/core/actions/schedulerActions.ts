import { normalizeVi } from '../parser/weekTimeParser';
import type { HardConstraints } from '../types';

export interface ParsedChatCommand {
  reply: string;
  tags: string[];
  presetId?: string;
  addHalfDayOff?: string[];
  removeHalfDayOff?: string[];
  pinClassId?: string;
  excludeClassId?: string;
  maxDays?: number;
}

const DAY_PATTERNS: Array<{ day: number; regex: RegExp }> = [
  { day: 2, regex: /\b(?:thu\s*2|t2)\b/ },
  { day: 3, regex: /\b(?:thu\s*3|t3)\b/ },
  { day: 4, regex: /\b(?:thu\s*4|t4)\b/ },
  { day: 5, regex: /\b(?:thu\s*5|t5)\b/ },
  { day: 6, regex: /\b(?:thu\s*6|t6)\b/ },
  { day: 7, regex: /\b(?:thu\s*7|t7)\b/ },
];

export function parseVietnameseCommand(rawText: string): ParsedChatCommand {
  const norm = normalizeVi(rawText);
  const cmd: ParsedChatCommand = { reply: '', tags: [] };

  // Sort presets
  if (/(ngu nuong|ne kip 1|vao muon|khong hoc som|day muon)/.test(norm)) {
    cmd.presetId = 'sleepin';
    cmd.tags.push('Ngủ nướng');
  } else if (/(it ngay|gom ngay|di lam|lam them|don lich)/.test(norm)) {
    cmd.presetId = 'fewdays';
    cmd.tags.push('Ít ngày');
  } else if (/(ve som|hoc sang|ranh chieu)/.test(norm)) {
    cmd.presetId = 'early';
    cmd.tags.push('Về sớm');
  } else if (/(hoc chieu|ranh sang)/.test(norm)) {
    cmd.presetId = 'afternoon';
    cmd.tags.push('Học chiều');
  } else if (/(nhe nhang|deu ngay|can bang cac ngay)/.test(norm)) {
    cmd.presetId = 'gentle';
    cmd.tags.push('Nhẹ nhàng đều ngày');
  } else if (/(de dang ky|de dk|nhieu slot)/.test(norm)) {
    cmd.presetId = 'easyreg';
    cmd.tags.push('Dễ đăng ký');
  } else if (/(trung ban|hoc cung ban|chung lop)/.test(norm)) {
    cmd.presetId = 'friend';
    cmd.tags.push('Trùng bạn bè');
  } else if (/(can bang)/.test(norm)) {
    cmd.presetId = 'balanced';
    cmd.tags.push('Cân bằng');
  }

  // Max days
  const maxDaysMatch = norm.match(/(?:toi da|di hoc|chi di)\s*([2-6])\s*ngay/);
  if (maxDaysMatch) {
    cmd.maxDays = Number(maxDaysMatch[1]);
    cmd.tags.push(`Tối đa ${cmd.maxDays} ngày`);
  }

  // Day off / un-block day
  const isUnblock = /(bo nghi|mo lai|bo chan|hoc lai)/.test(norm);
  const isBlock = /(nghi|chan|khong hoc|ban|tranh)/.test(norm);
  if (isUnblock || isBlock) {
    const matchedDays = DAY_PATTERNS.filter((p) => p.regex.test(norm)).map((p) => p.day);
    if (matchedDays.length > 0) {
      const wantAm = norm.includes('sang');
      const wantPm = norm.includes('chieu');
      const keys: string[] = [];
      for (const d of matchedDays) {
        if (wantAm && !wantPm) keys.push(`${d}-am`);
        else if (wantPm && !wantAm) keys.push(`${d}-pm`);
        else keys.push(`${d}-am`, `${d}-pm`);
      }
      if (isUnblock) {
        cmd.removeHalfDayOff = keys;
        cmd.tags.push(`Mở ${matchedDays.map((d) => `T${d}`).join(', ')}`);
      } else {
        cmd.addHalfDayOff = keys;
        cmd.tags.push(
          `Nghỉ ${wantAm && !wantPm ? 'sáng ' : wantPm && !wantAm ? 'chiều ' : ''}${matchedDays.map((d) => `T${d}`).join(', ')}`
        );
      }
    }
  }

  // Pin / Exclude class ID (6-digit HUST class codes)
  const pinMatch = norm.match(/(?:ghim|chon cung|khoa)\s*(?:lop\s*)?(\d{5,7})/);
  if (pinMatch) {
    cmd.pinClassId = pinMatch[1];
    cmd.tags.push(`Ghim ${pinMatch[1]}`);
  }
  const exMatch = norm.match(/(?:an|ne|loai|bo|full)\s*(?:lop\s*)?(\d{5,7})/);
  if (exMatch) {
    cmd.excludeClassId = exMatch[1];
    cmd.tags.push(`Ẩn ${exMatch[1]}`);
  }

  if (cmd.tags.length > 0) {
    cmd.reply = 'Đã cập nhật trực tiếp lên bộ lọc và xếp hạng lại các phương án.';
  } else {
    cmd.reply =
      'Chưa nhận diện được lệnh. Bạn có thể thử: "ngủ nướng", "ít ngày đi làm thêm", "về sớm", "học chiều", "nghỉ thứ 6", "nghỉ chiều thứ 3", "bỏ nghỉ thứ 6", hoặc "ghim 159908".';
  }

  return cmd;
}

export function mergeHalfDayOff(
  constraints: HardConstraints,
  add: string[] = [],
  remove: string[] = []
): string[] {
  const set = new Set(constraints.halfDayOff);
  for (const k of add) set.add(k);
  for (const k of remove) set.delete(k);
  return Array.from(set);
}
