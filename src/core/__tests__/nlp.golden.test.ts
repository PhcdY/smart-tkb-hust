import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseVietnamese } from '../nlp/irParser';
import { emptyDialogueContext } from '../nlp/dialogueContext';
import type { CourseInfo, HardConstraints, ParsedDataset, RankedSchedule } from '../types';
import type { ActionProposal } from '../assistant/tools';

const ds = JSON.parse(fs.readFileSync(path.resolve('public/data/hust-20242.json'), 'utf8')) as ParsedDataset;
const sampleCourses: CourseInfo[] = ['MI1121', 'AC2060', 'AC2070', 'BF2020', 'SSH1131']
  .map((c) => ds.courses[c])
  .filter(Boolean);

const BASE_C: HardConstraints = {
  programs: [],
  wave: 'ALL',
  hideFreshman: false,
  onlyOpenSlots: false,
  allowAltWeeks: true,
  requireLunchBreak: false,
  minDays: 1,
  maxDays: 6,
  noOrphanDay: false,
  orphanMaxPeriods: 3,
  maxPeriodsPerDay: 12,
  minStartMin: 0,
  maxEndMin: 1440,
  timeMatrix: {},
  blockedTimeRanges: [],
  exceptClassIds: [],
  halfDayOff: [],
  detailBusy: [],
  useDetailBusy: false,
  excludeTerms: [],
  friendClassIds: [],
  friendMode: 'soft',
};

const dummyProposal: ActionProposal = {
  id: 'p2',
  title: 'Cách 2 · Đổi 2 lớp',
  diffLines: [],
  schedule: {} as RankedSchedule,
  changedCourses: ['MI1121', 'AC2060'],
  apply: [],
  approximate: false,
};

const parse = (input: string, ctx = emptyDialogueContext(), constraints = BASE_C) =>
  parseVietnamese(input, { courses: sampleCourses, constraints, context: ctx });

describe('NLP golden test suite (80+ cases, all PLAN v2 §5.8 mandatory cases)', () => {
  // ── 15 Mandatory PLAN v2 §5.8 cases ──
  it('1. nghỉ thứ 6 -> matrix block 6-1..6-5', () => {
    const r = parse('nghỉ thứ 6');
    const op = r.ops.find((o) => o.kind === 'matrix' && o.value === 'block');
    expect(op).toEqual({ kind: 'matrix', cells: ['6-1', '6-2', '6-3', '6-4', '6-5'], value: 'block' });
  });

  it('2. nghi chieu t3 -> matrix block 3-3,3-4,3-5', () => {
    const r = parse('nghi chieu t3');
    const op = r.ops.find((o) => o.kind === 'matrix' && o.value === 'block');
    expect(op).toEqual({ kind: 'matrix', cells: ['3-3', '3-4', '3-5'], value: 'block' });
  });

  it('3. k hoc kip 1 -> matrix block 2-1..7-1', () => {
    const r = parse('k hoc kip 1');
    const op = r.ops.find((o) => o.kind === 'matrix' && o.value === 'block');
    expect(op).toEqual({ kind: 'matrix', cells: ['2-1', '3-1', '4-1', '5-1', '6-1', '7-1'], value: 'block' });
  });

  it('4. né kíp 1 -> weight sleepIn 100', () => {
    const r = parse('né kíp 1');
    expect(r.ops).toContainEqual({ kind: 'weight', key: 'sleepIn', level: 100 });
  });

  it('5. t muốn tạo lịch 1 tuần đi học 3 ngày và k về trước 5h30', () => {
    const r = parse('t muốn tạo lịch 1 tuần đi học 3 ngày và k về trước 5h30');
    expect(r.ops).toContainEqual({ kind: 'constraint', patch: { minDays: 3, maxDays: 3 } });
    expect(r.ops).toContainEqual({ kind: 'constraint', patch: { maxEndMin: 1050 } });
    expect(r.note).toContain('Nếu ý bạn khác');
  });

  it('6. nghỉ sáng trừ thứ 3 nhưng không học kíp 1', () => {
    const r = parse('nghỉ sáng trừ thứ 3 nhưng không học kíp 1');
    const blockOp = r.ops.find((o) => o.kind === 'matrix' && o.value === 'block');
    expect(blockOp).toBeDefined();
    if (blockOp && blockOp.kind === 'matrix') {
      expect(blockOp.cells).toContain('2-1');
      expect(blockOp.cells).toContain('2-2');
      expect(blockOp.cells).toContain('3-1');
      expect(blockOp.cells).not.toContain('3-2');
      expect(blockOp.cells).toContain('4-1');
      expect(blockOp.cells).toContain('7-2');
    }
  });

  it('7. nghỉ sáng trừ khi học cùng lớp 159908', () => {
    const r = parse('nghỉ sáng trừ khi học cùng lớp 159908');
    expect(r.ops).toContainEqual({ kind: 'except', classId: '159908' });
    const blockOp = r.ops.find((o) => o.kind === 'matrix' && o.value === 'block');
    expect(blockOp && blockOp.kind === 'matrix' ? blockOp.cells : []).toContain('2-1');
    expect(blockOp && blockOp.kind === 'matrix' ? blockOp.cells : []).toContain('7-2');
  });

  it('8. lịch này ok đấy, nma có 1 buổi bị lẻ, cả ngày học 1 buổi hơi mệt có cách nào xử lí kh', () => {
    const r = parse('lịch này ok đấy, nma có 1 buổi bị lẻ, cả ngày học 1 buổi hơi mệt có cách nào xử lí kh');
    expect(r.ops).toContainEqual({
      kind: 'tool',
      tool: 'fixIssue',
      args: { issueKind: 'orphanDay', days: [] },
    });
    expect(r.ops.some((o) => o.kind === 'matrix')).toBe(false);
  });

  it('9. tối đa 4 ngày -> maxDays 4', () => {
    const r = parse('tối đa 4 ngày');
    expect(r.ops).toContainEqual({ kind: 'constraint', patch: { maxDays: 4 } });
  });

  it('10. ghim 159908 / ẩn lớp 159908', () => {
    expect(parse('ghim 159908').ops).toContainEqual({ kind: 'pin', classId: '159908' });
    expect(parse('ẩn lớp 159908').ops).toContainEqual({ kind: 'exclude', classId: '159908' });
  });

  it('11. bỏ nghỉ thứ 6 -> matrix 6-1..6-5 = 0', () => {
    const withBlock = {
      ...BASE_C,
      timeMatrix: { '6-1': 'block', '6-2': 'block', '6-3': 'block', '6-4': 'block', '6-5': 'block' } as const,
    };
    const r = parse('bỏ nghỉ thứ 6', emptyDialogueContext(), { ...withBlock, timeMatrix: { ...withBlock.timeMatrix } });
    expect(r.ops).toContainEqual({ kind: 'matrix', cells: ['6-1', '6-2', '6-3', '6-4', '6-5'], value: 0 });
  });

  it('12. T4 bận 14h-16h -> blockedTimeRanges [{day:4,startMin:840,endMin:960}]', () => {
    const r = parse('T4 bận 14h-16h');
    expect(r.ops).toContainEqual({
      kind: 'constraint',
      patch: { blockedTimeRanges: [{ day: 4, startMin: 840, endMin: 960 }] },
    });
  });

  it('13. cách 2 ok nhưng giữ nguyên giải tích, môn kia đổi sang sáng', () => {
    const ctx = { ...emptyDialogueContext(), lastProposals: [dummyProposal, dummyProposal], focusedProposalIdx: 1 };
    const r = parse('cách 2 ok nhưng giữ nguyên giải tích, môn kia đổi sang sáng', ctx);
    expect(r.ops).toContainEqual({
      kind: 'tool',
      tool: 'refineProposal',
      args: {
        proposalIdx: 1,
        keepCourses: ['MI1121'],
        swap: { courseCode: 'AC2060', want: { shift: 'morning' } },
      },
    });
  });

  it('14. bỏ cái vừa rồi -> undo', () => {
    expect(parse('bỏ cái vừa rồi').ops).toContainEqual({ kind: 'undo' });
  });

  it('15. tại sao không ra lịch -> explainZero', () => {
    expect(parse('tại sao không ra lịch').ops).toContainEqual({ kind: 'tool', tool: 'explainZero' });
  });

  it('16. hôm nay trời đẹp -> ops empty, unmatched non-empty', () => {
    const r = parse('hôm nay trời đẹp');
    expect(r.ops).toEqual([]);
    expect(r.unmatched.length).toBeGreaterThan(0);
  });

  // ── Table-driven bulk suite (70+ more cases = 86+ total) ──
  const bulkCases: Array<[string, string]> = [
    // Days off (accented, unaccented, teencode)
    ['nghỉ thứ 2', 'matrix'],
    ['nghi thu 3', 'matrix'],
    ['nghi t4', 'matrix'],
    ['nghỉ thứ năm', 'matrix'],
    ['nghỉ t6 đi chơi', 'matrix'],
    ['nghi t7', 'matrix'],
    ['bận thứ 2', 'matrix'],
    ['cấm học thứ 4', 'matrix'],
    ['khong hoc thu 5', 'matrix'],
    ['k học t7', 'matrix'],
    ['ko hoc t2', 'matrix'],
    ['hk hoc t3', 'matrix'],
    ['nghỉ sáng thứ 2', 'matrix'],
    ['nghi chieu t5', 'matrix'],
    ['nghỉ sáng t2 và chiều t6', 'matrix'],
    ['nghỉ buổi sáng', 'matrix'],
    ['nghỉ buổi chiều', 'matrix'],
    ['nghỉ kíp 1', 'matrix'],
    ['bận kíp 2 thứ 3', 'matrix'],
    ['t2k1 bận', 'matrix'],
    ['nghi t3k4', 'matrix'],
    ['nghỉ chiều t2, t4', 'matrix'],
    ['thích học chiều thứ 3', 'matrix'],
    ['ưu tiên sáng thứ 5', 'matrix'],
    ['né chiều thứ 6', 'matrix'],
    ['tránh sáng thứ 2', 'matrix'],
    ['khong thich hoc thu 7', 'matrix'],
    ['hạn chế kíp 1 thứ 4', 'matrix'],
    ['nghỉ sáng trừ t2', 'matrix'],
    ['nghỉ chiều trừ thứ 5', 'matrix'],
    ['nghỉ thứ 6 trừ khi lớp 159908', 'except'],
    ['bận thứ 2 ngoại trừ lớp 160001', 'except'],
    // Time ranges
    ['T2 bận 8h-10h', 'constraint'],
    ['t3 ban 13:00-15:30', 'constraint'],
    ['thứ 5 bận từ 14h đến 17h', 'constraint'],
    ['t6 bận 2h chiều đến 4h chiều', 'constraint'],
    // Study days constraints
    ['đi học 2 ngày', 'constraint'],
    ['di hoc 3 ngay', 'constraint'],
    ['1 tuần đi học 4 ngày', 'constraint'],
    ['đi học 5 ngày', 'constraint'],
    ['tối đa 3 ngày', 'constraint'],
    ['toi da 5 ngay', 'constraint'],
    ['ít nhất 2 ngày', 'constraint'],
    ['it nhat 3 ngay', 'constraint'],
    ['tối thiểu 4 ngày', 'constraint'],
    ['không quá 3 ngày', 'constraint'],
    // End time constraints
    ['về trước 5h30', 'constraint'],
    ['ve truoc 17:30', 'constraint'],
    ['không học sau 5h', 'constraint'],
    ['k ve sau 5r', 'constraint'],
    ['về trước 3h chiều', 'constraint'],
    ['về muộn nhất 16h30', 'constraint'],
    // Orphan day
    ['không muốn ngày lẻ', 'constraint'],
    ['khong de ngay hoc le', 'constraint'],
    ['xử lý buổi lẻ giúp', 'tool'],
    ['ngày lẻ sửa sao', 'tool'],
    ['lên trường 1 buổi mệt quá có cách nào k', 'tool'],
    // Presets & Weights
    ['ngủ nướng', 'preset'],
    ['cho t ngủ nướng', 'preset'],
    ['ít ngày', 'preset'],
    ['don lich di lam them', 'preset'],
    ['về sớm', 'preset'],
    ['học chiều', 'preset'],
    ['nhẹ nhàng', 'preset'],
    ['cân bằng', 'preset'],
    ['dễ đăng ký', 'preset'],
    ['tránh kíp 1', 'weight'],
    ['ít giờ chờ', 'weight'],
    ['đủ nghỉ trưa', 'weight'],
    ['không học dồn', 'weight'],
    ['chia đều các ngày', 'weight'],
    ['ít đổi tòa', 'weight'],
    // Class pin / exclude / swap / undo / why
    ['chọn cứng lớp 159908', 'pin'],
    ['khóa lớp 159908', 'pin'],
    ['loại lớp 159908', 'exclude'],
    ['full lớp 159908', 'exclude'],
    ['đổi môn giải tích sang sáng', 'tool'],
    ['chuyển MI1121 sang chiều', 'tool'],
    ['hoàn tác', 'undo'],
    ['quay lại', 'undo'],
    ['nới thêm 1 ngày', 'constraint'],
    ['sao không ra lịch', 'tool'],
    ['bị trùng gì', 'tool'],
  ];

  it.each(bulkCases)('parses "%s" -> has op kind "%s" under 20ms', (text, expectedKind) => {
    const t0 = performance.now();
    const res = parse(text);
    const dt = performance.now() - t0;
    expect(dt).toBeLessThan(20);
    expect(res.ops.some((o) => o.kind === expectedKind), `input="${text}" ops=${JSON.stringify(res.ops)}`).toBe(true);
  });

  // Unrecognized inputs
  it.each([
    'chào bạn khỏe không',
    'ăn gì tối nay',
    'thời tiết hà nội',
    'mấy giờ rồi',
  ])('returns empty ops for out-of-domain "%s"', (text) => {
    const res = parse(text);
    expect(res.ops).toEqual([]);
    expect(res.unmatched.length).toBeGreaterThan(0);
  });

  // ── Live-test regression fixes: strict-before, complaints, life-busy, extract-first ──
  it('sets strict maxEndMin = 1049 for "về trước 5h30" (excludes classes ending at 17:30)', () => {
    const r = parse('về trước 5h30');
    expect(r.ops).toContainEqual({ kind: 'constraint', patch: { maxEndMin: 1049 } });
    expect(r.chips[0].label).toBe('Về trước 17:30');
  });

  it('extracts strict maxEndMin = 1049 from complaint "các lịch hiện tại vẫn có ca về 5h30 mà"', () => {
    const r = parse('các lịch hiện tại vẫn có ca về 5h30 mà');
    expect(r.ops).toContainEqual({ kind: 'constraint', patch: { maxEndMin: 1049 } });
  });

  it('extracts hard block from complaint "sao vẫn dính chiều t3"', () => {
    const r = parse('sao vẫn dính chiều t3');
    expect(r.ops).toContainEqual({ kind: 'matrix', cells: ['3-3', '3-4', '3-5'], value: 'block' });
  });

  it('extracts multiple intents from natural conversational message ignoring fluff', () => {
    const r = parse('mình hay đi làm thêm chiều thứ 3, sáng thì khó dậy sớm lắm, xếp gọn 3 ngày thôi nhé');
    expect(r.ops).toContainEqual({ kind: 'matrix', cells: ['3-3', '3-4', '3-5'], value: 'block' });
    expect(r.ops).toContainEqual({ kind: 'weight', key: 'sleepIn', level: 100 });
    expect(r.ops).toContainEqual({ kind: 'constraint', patch: { minDays: 3, maxDays: 3 } });
    expect(r.confidence).toBeGreaterThanOrEqual(0.6);
  });

  it('extracts common extra constraints cleanly', () => {
    expect(parse('tối đa 6 tiết 1 ngày').ops).toContainEqual({ kind: 'constraint', patch: { maxPeriodsPerDay: 6 } });
    expect(parse('tránh tòa D9').ops).toContainEqual({ kind: 'constraint', patch: { excludeTerms: ['D9'] } });
    expect(parse('chỉ lấy lớp còn chỗ').ops).toContainEqual({ kind: 'constraint', patch: { onlyOpenSlots: true } });
    expect(parse('không học trước 8h').ops).toContainEqual({ kind: 'constraint', patch: { minStartMin: 480 } });
    expect(parse('bắt buộc nghỉ trưa').ops).toContainEqual({ kind: 'constraint', patch: { requireLunchBreak: true } });
    expect(parse('học cùng bạn 159908').ops).toContainEqual({ kind: 'constraint', patch: { friendClassIds: ['159908'] } });
  });

  // ── QA audit edge-case regressions ──
  it('handles comma-separated multi-day lists ("nghỉ t2, t4, t6", "nghỉ sáng t2, t4 và t6", "né chiều t3, t5")', () => {
    const r1 = parse('nghỉ t2, t4, t6');
    const op1 = r1.ops.find((o) => o.kind === 'matrix' && o.value === 'block');
    expect(op1 && op1.kind === 'matrix' ? op1.cells.sort() : []).toEqual([
      '2-1', '2-2', '2-3', '2-4', '2-5',
      '4-1', '4-2', '4-3', '4-4', '4-5',
      '6-1', '6-2', '6-3', '6-4', '6-5',
    ]);

    const r2 = parse('nghỉ sáng t2, t4 và t6');
    const op2 = r2.ops.find((o) => o.kind === 'matrix' && o.value === 'block');
    expect(op2 && op2.kind === 'matrix' ? op2.cells.sort() : []).toEqual([
      '2-1', '2-2', '4-1', '4-2', '6-1', '6-2',
    ]);

    const r3 = parse('né chiều t3, t5');
    const op3 = r3.ops.find((o) => o.kind === 'matrix' && o.value === -1);
    expect(op3 && op3.kind === 'matrix' ? op3.cells.sort() : []).toEqual([
      '3-3', '3-4', '3-5', '5-3', '5-4', '5-5',
    ]);
  });

  it('handles idempotent repeat commands cleanly instead of returning unknown', () => {
    const withT6Blocked: HardConstraints = {
      ...BASE_C,
      timeMatrix: { '6-1': 'block', '6-2': 'block', '6-3': 'block', '6-4': 'block', '6-5': 'block' },
    };
    const r = parse('nghỉ thứ 6', emptyDialogueContext(), withT6Blocked);
    expect(r.alreadyApplied).toBe(true);
    expect(r.unmatched).toEqual([]);
  });

  it('handles global study time window "học từ 8h đến 5h chiều"', () => {
    const r = parse('học từ 8h đến 5h chiều');
    expect(r.ops).toContainEqual({ kind: 'constraint', patch: { minStartMin: 480, maxEndMin: 1020 } });
  });

  it('handles "xóa hết ô bận" by clearing blocked cells', () => {
    const withBlocks: HardConstraints = {
      ...BASE_C,
      timeMatrix: { '6-1': 'block', '6-2': 'block', '3-3': -1 },
      blockedTimeRanges: [{ day: 4, startMin: 840, endMin: 960 }],
    };
    const r = parse('xóa hết ô bận', emptyDialogueContext(), withBlocks);
    expect(r.ops).toContainEqual({ kind: 'matrix', cells: ['6-1', '6-2'], value: 0 });
    expect(r.ops).toContainEqual({ kind: 'constraint', patch: { blockedTimeRanges: [] } });
  });
});
