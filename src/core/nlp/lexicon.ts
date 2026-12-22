import type { ParsedDataset, SortCriterionKey } from '../types';
import { getDatasetSchoolMeta } from '../schoolMeta';
import { formatMinutes } from '../parser/weekTimeParser';

/** Token-level teencode / abbreviation expansion (after normalizeVi). */
export const TEENCODE_MAP: Record<string, string> = {
  k: 'khong',
  ko: 'khong',
  kh: 'khong',
  hk: 'khong',
  hok: 'khong',
  khum: 'khong',
  kg: 'khong',
  nma: 'nhung',
  nhma: 'nhung',
  dc: 'duoc',
  dk: 'duoc',
  j: 'gi',
  t: 'toi',
  tui: 'toi',
  mik: 'toi',
  mk: 'toi',
  minh: 'toi',
  trc: 'truoc',
  ntn: 'nhu the nao',
  bnh: 'bao nhieu',
  vs: 'voi',
  cx: 'cung',
  bt: 'binh thuong',
  ok: 'ok',
  oke: 'ok',
  okela: 'ok',
  sv: 'sinh vien',
  tkb: 'thoi khoa bieu',
  xl: 'xu ly',
  ns: 'noi',
  mng: 'moi nguoi',
  mn: 'moi nguoi',
  lm: 'lam',
  nhieu: 'nhieu',
  ngay: 'ngay',
  h: 'h',
  kp: 'kip',
};

/** Multi-word slang replacements (applied after token normalization). */
export const PHRASE_REPLACEMENTS: Array<[RegExp, string]> = [
  [/\bnhung\s+ma\b/g, 'nhung'],
  [/\blam\s+sao\b/g, 'cach nao'],
  [/\bnhu\s+the\s+nao\b/g, 'cach nao'],
  [/\bthe\s+nao\b/g, 'cach nao'],
  [/\bco\s+cach\s+nao\b/g, 'cach nao'],
  [/\bxu\s+li\b/g, 'xu ly'],
  [/\bbuoi\s+sang\b/g, 'sang'],
  [/\bbuoi\s+chieu\b/g, 'chieu'],
  [/\bbuoi\s+toi\b/g, 'toi'],
  [/\b1\s*buoi\b/g, 'mot buoi'],
  [/\bca\s+ngay\s+hoc\s+mot\s+buoi\b/g, 'buoi le'],
  [/\blen\s+truong\s+(?:co\s+)?mot\s+buoi\b/g, 'buoi le'],
  [/\ble\s+loi\b/g, 'buoi le'],
  [/\bngay\s+hoc\s+le\b/g, 'buoi le'],
  [/\bngay\s+le\b/g, 'buoi le'],
  [/\bbuoi\s+bi\s+le\b/g, 'buoi le'],
  [/\b1\s+buoi\s+bi\s+le\b/g, 'buoi le'],
  [/\bmot\s+buoi\s+bi\s+le\b/g, 'buoi le'],
];

export const DAY_WORD_MAP: Array<{ regex: RegExp; day: number }> = [
  { regex: /\b(?:thu\s*(?:2|hai)|t2)\b/g, day: 2 },
  { regex: /\b(?:thu\s*(?:3|ba)|t3)\b/g, day: 3 },
  { regex: /\b(?:thu\s*(?:4|tu|bon)|t4)\b/g, day: 4 },
  { regex: /\b(?:thu\s*(?:5|nam)|t5)\b/g, day: 5 },
  { regex: /\b(?:thu\s*(?:6|sau)|t6)\b/g, day: 6 },
  { regex: /\b(?:thu\s*(?:7|bay)|t7)\b/g, day: 7 },
];

export const SHIFT_SLOTS: Record<'sang' | 'chieu' | 'toi', number[]> = {
  sang: [1, 2],
  chieu: [3, 4, 5],
  toi: [5],
};

export const ALL_DAYS = [2, 3, 4, 5, 6, 7];

export const VERB_GROUPS = {
  UNBLOCK: /\b(?:bo\s+nghi|bo\s+chan|mo\s+lai|hoc\s+lai|van\s+hoc\s+duoc|hoc\s+duoc|bo\s+ban|het\s+ban)\b/,
  BLOCK: /\b(?:nghi|ban|cam|khoi|khong\s+hoc|khong\s+muon\s+hoc|dung\s+hoc|khong\s+xep|chan|di\s+lam|lam\s+them|hoc\s+them|di\s+tap|ve\s+que|di\s+choi|ket|khong\s+ranh|khong\s+di\s+duoc)\b/,
  AVOID: /\b(?:ne|tranh|han\s+che|ngai|giam|bot|khong\s+thich|it\s+hoc)\b/,
  COMPLAINT: /\b(?:van\s+co|van\s+con|van\s+dinh|van\s+bi|sao\s+van|dang\s+co|con\s+ca|bo\s+ca|bo\s+may\s+ca|loai\s+ca|dinh\s+ca)\b/,
  PREFER: /\b(?:thich|uu\s+tien|muon\s+hoc|cho\s+hoc|muon\s+xep)\b/,
  KEEP: /\b(?:giu\s+nguyen|giu\s+lai|giu|ghim|khoa|chon\s+cung)\b/,
  EXCLUDE: /\b(?:an|loai|full|bo\s+lop|khong\s+lay)\b/,
  SWAP: /\b(?:doi|chuyen|sang)\b/,
  FIX: /\b(?:xu\s+ly|sua|cach\s+nao|khac\s+phuc|giai\s+quyet|giup)\b/,
  WHY: /\b(?:tai\s+sao|vi\s+sao|sao\s+khong\s+ra|khong\s+ra\s+lich|sao\s+lai|bi\s+gi|bi\s+trung)\b/,
  UNDO: /\b(?:hoan\s+tac|undo|quay\s+lai|bo\s+cai\s+vua\s+roi|huy\s+cai\s+vua\s+roi|lui\s+lai|tro\s+lai)\b/,
};

export const PRESET_KEYWORDS: Array<{ id: string; label: string; regex: RegExp }> = [
  { id: 'sleepin', label: 'Ngủ nướng', regex: /\b(?:ngu\s+nuong|day\s+muon|vao\s+muon|khong\s+hoc\s+som)\b/ },
  { id: 'fewdays', label: 'Ít ngày', regex: /\b(?:it\s+ngay|gom\s+ngay|don\s+lich|lam\s+them)\b/ },
  { id: 'early', label: 'Về sớm', regex: /\b(?:ve\s+som|hoc\s+sang|ranh\s+chieu)\b/ },
  { id: 'afternoon', label: 'Học chiều', regex: /\b(?:hoc\s+chieu|ranh\s+sang)\b/ },
  { id: 'gentle', label: 'Nhẹ nhàng', regex: /\b(?:nhe\s+nhang|deu\s+ngay|can\s+bang\s+cac\s+ngay)\b/ },
  { id: 'easyreg', label: 'Dễ đăng ký', regex: /\b(?:de\s+dang\s+ky|de\s+dk|nhieu\s+slot|con\s+nhieu\s+cho)\b/ },
  { id: 'friend', label: 'Học cùng bạn', regex: /\b(?:trung\s+ban|hoc\s+cung\s+ban|chung\s+lop\s+ban)\b/ },
  { id: 'balanced', label: 'Cân bằng', regex: /\b(?:can\s+bang)\b/ },
];

export const WEIGHT_KEYWORDS: Array<{ key: SortCriterionKey; label: string; regex: RegExp }> = [
  { key: 'sleepIn', label: 'Né kíp 1', regex: /\b(?:kip\s*1|ca\s*1|slot\s*1|sang\s*1|ca\s+dau|tiet\s+dau|tiet\s*1|06:45|6h45|07:00|7h00|07:30|7h30|day\s+som|hoc\s+som|kho\s+day\s+som|ngai\s+day\s+som|khong\s+day\s+som)\b/ },
  { key: 'minGaps', label: 'Ít giờ chờ', regex: /\b(?:trong\s+giua\s+ca|cho\s+lau|gio\s+cho|gap|lien\s+mach|khong\s+trong)\b/ },
  { key: 'lunchBreak', label: 'Đủ nghỉ trưa', regex: /\b(?:nghi\s+trua|an\s+trua|kep\s+trua|sat\s+trua)\b/ },
  { key: 'noMarathon', label: 'Không học dồn', regex: /\b(?:hoc\s+don|hoc\s+lien|qua\s+tai\s+buoi|met)\b/ },
  { key: 'balancedDays', label: 'Chia đều các ngày', regex: /\b(?:chia\s+deu|deu\s+cac\s+ngay|deu\s+ngay)\b/ },
  { key: 'minBuildingSwitch', label: 'Ít đổi tòa', regex: /\b(?:doi\s+toa|chay\s+toa|cung\s+toa)\b/ },
  { key: 'easyRegister', label: 'Lớp dễ đăng ký', regex: /\b(?:de\s+dang\s+ky|nhieu\s+cho|de\s+dk)\b/ },
];

export const SUGGESTED_SAMPLES: Array<{ group: string; items: string[] }> = [
  {
    group: 'Giờ bận',
    items: ['nghỉ thứ 6', 'nghỉ sáng trừ thứ 3 nhưng không học kíp 1', 'T4 bận 14h-16h', 'nghỉ sáng trừ khi học cùng lớp 159908'],
  },
  {
    group: 'Số ngày & giờ về',
    items: ['đi học 3 ngày và về trước 5h30', 'tối đa 4 ngày', 'ít nhất 3 ngày', 'không muốn ngày lẻ'],
  },
  {
    group: 'Sửa lịch',
    items: ['có 1 buổi bị lẻ xử lý sao', 'né kíp 1', 'đổi môn giải tích sang sáng', 'tại sao không ra lịch'],
  },
  {
    group: 'Nối tiếp',
    items: ['cách 2 ok nhưng giữ nguyên giải tích, môn kia đổi sang sáng', 'bỏ cái vừa rồi', 'nới thêm 1 ngày'],
  },
];

export function getSuggestedSamples(dataset?: ParsedDataset | null): Array<{ group: string; items: string[] }> {
  if (!dataset || dataset.schoolId === 'hust') return SUGGESTED_SAMPLES;
  const meta = getDatasetSchoolMeta(dataset);
  const earlyLabel = meta.earlySlotLabel;
  const endTime = formatMinutes(meta.afternoonEndMin);
  const firstCourse = dataset.courseList[0];
  const sampleCourseName = firstCourse ? firstCourse.name.split(/\s+/).slice(0, 3).join(' ').toLowerCase() : 'môn đầu tiên';
  let sampleClassId = '';
  for (const c of Object.values(dataset.courses)) {
    const u = c.mainUnits[0];
    if (u?.primaryClassId) {
      sampleClassId = u.primaryClassId;
      break;
    }
  }
  return [
    {
      group: 'Giờ bận',
      items: [
        'nghỉ thứ 6',
        `nghỉ sáng trừ thứ 3 nhưng không học ${earlyLabel}`,
        'T4 bận 14h-16h',
        sampleClassId ? `nghỉ sáng trừ khi học cùng lớp ${sampleClassId}` : 'nghỉ sáng thứ 2, thứ 4',
      ],
    },
    {
      group: 'Số ngày & giờ về',
      items: [`đi học 3 ngày và về trước ${endTime}`, 'tối đa 4 ngày', 'ít nhất 3 ngày', 'không muốn ngày lẻ'],
    },
    {
      group: 'Sửa lịch',
      items: ['có 1 buổi bị lẻ xử lý sao', `né ${earlyLabel}`, `đổi môn ${sampleCourseName} sang sáng`, 'tại sao không ra lịch'],
    },
    {
      group: 'Nối tiếp',
      items: [`cách 2 ok nhưng giữ nguyên ${sampleCourseName}, môn kia đổi sang sáng`, 'bỏ cái vừa rồi', 'nới thêm 1 ngày'],
    },
  ];
}
