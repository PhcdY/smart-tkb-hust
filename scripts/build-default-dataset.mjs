import fs from 'node:fs';
import path from 'node:path';
import * as XLSX from 'xlsx';

const inputPath = path.resolve('..', 'soan-tkb-hust', 'static', 'TKB.xlsx');
const outDir = path.resolve('public', 'data');
const outPath = path.join(outDir, 'hust-20242.json');

function cleanCell(v) {
  if (v === null || v === undefined) return '';
  const s = String(v).replace(/\u00a0/g, ' ').trim();
  if (!s || s.toUpperCase() === 'NULL') return '';
  return s;
}

function normalizeVi(input) {
  return input
    .toLowerCase()
    .replace(/đ/g, 'd')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim();
}

function parseWeeksToBitmask(raw) {
  const s = cleanCell(raw);
  if (!s) return { maskHex: '0', label: '' };
  let mask = 0n;
  const setWeek = (w) => {
    if (Number.isInteger(w) && w >= 1 && w <= 62) mask |= 1n << BigInt(w);
  };
  if (/^\d+\.\d+$/.test(s)) {
    const [aStr, bStr] = Number(s).toFixed(2).split('.');
    const a = Number(aStr), b = Number(bStr);
    if (a >= 1 && a <= 62 && b >= 1 && b <= 62) {
      setWeek(a); setWeek(b);
      return { maskHex: mask.toString(16), label: a === b ? String(a) : `${a},${b}` };
    }
  }
  const parts = s.replace(/[–—]/g, '-').replace(/;/g, ',').replace(/\s+/g, '').split(',').filter(Boolean);
  for (const part of parts) {
    if (/^\d+\.\d+$/.test(part)) {
      const [aStr, bStr] = Number(part).toFixed(2).split('.');
      setWeek(Number(aStr)); setWeek(Number(bStr));
      continue;
    }
    const rm = part.match(/^(\d+)-(\d+)$/);
    if (rm) {
      const lo = Math.min(Number(rm[1]), Number(rm[2]));
      const hi = Math.max(Number(rm[1]), Number(rm[2]));
      for (let w = lo; w <= hi; w++) setWeek(w);
      continue;
    }
    if (/^\d+$/.test(part)) setWeek(Number(part));
  }
  return { maskHex: mask.toString(16), label: s };
}

const M_START = { 1: 405, 2: 455, 3: 510, 4: 560, 5: 615, 6: 665 };
const M_END = { 1: 450, 2: 500, 3: 550, 4: 605, 5: 655, 6: 705 };
const A_START = { 1: 750, 2: 795, 3: 850, 4: 905, 5: 955, 6: 1005 };
const A_END = { 1: 795, 2: 840, 3: 895, 4: 950, 5: 1000, 6: 1050 };

function inferShift(startMin, rawShift) {
  const s = normalizeVi(rawShift || '');
  if (s.includes('toi') || startMin >= 1050) return 'evening';
  if (s.includes('chieu') || startMin >= 720) return 'afternoon';
  return 'morning';
}

function parseTimeRange(rawTime, spRaw, epRaw, shiftRaw) {
  const timeStr = cleanCell(rawTime).replace(/[–—]/g, '-').replace(/\s+/g, '');
  const shiftClean = cleanCell(shiftRaw);
  const spNum = Number(cleanCell(spRaw));
  const epNum = Number(cleanCell(epRaw));
  const startPeriod = Number.isFinite(spNum) && spNum > 0 ? Math.trunc(spNum) : null;
  const endPeriod = Number.isFinite(epNum) && epNum > 0 ? Math.trunc(epNum) : null;

  const compact = timeStr.match(/^(\d{2})(\d{2})-(\d{2})(\d{2})$/);
  if (compact) {
    const startMin = Number(compact[1]) * 60 + Number(compact[2]);
    const endMin = Number(compact[3]) * 60 + Number(compact[4]);
    if (endMin > startMin) return { startMin, endMin, startPeriod, endPeriod, shift: inferShift(startMin, shiftClean) };
  }
  if (startPeriod !== null && endPeriod !== null) {
    const sh = normalizeVi(shiftClean);
    if (sh.includes('chieu')) {
      const s = A_START[startPeriod] ?? (750 + (startPeriod - 1) * 50);
      const e = A_END[endPeriod] ?? (s + 50);
      if (e > s) return { startMin: s, endMin: e, startPeriod, endPeriod, shift: 'afternoon' };
    } else if (sh.includes('toi')) {
      const s = 1065 + (startPeriod - 1) * 50;
      const e = 1065 + endPeriod * 50;
      if (e > s) return { startMin: s, endMin: e, startPeriod, endPeriod, shift: 'evening' };
    } else {
      const s = M_START[startPeriod] ?? (405 + (startPeriod - 1) * 50);
      const e = M_END[endPeriod] ?? (s + 50);
      if (e > s) return { startMin: s, endMin: e, startPeriod, endPeriod, shift: inferShift(s, shiftClean) };
    }
  }
  return null;
}

function extractBuilding(roomRaw) {
  const room = cleanCell(roomRaw);
  if (!room) return null;
  const upper = room.toUpperCase().replace(/[‐‑–—]/g, '-');
  if (upper.includes('ONLINE') || upper.includes('ZOOM') || upper.includes('TEAM')) return null;
  const d35 = upper.match(/\b(D3-5)\b/);
  if (d35) return 'D3-5';
  const idx = upper.indexOf('-');
  if (idx > 0) return upper.slice(0, idx).replace(/\s+/g, '');
  return upper.split(/\s+/)[0] || null;
}

function parseCredits(raw) {
  const m = cleanCell(raw).match(/^(\d+(?:\.\d+)?)/);
  return m ? Number(m[1]) : 0;
}

function parseDay(raw) {
  const s = normalizeVi(cleanCell(raw));
  if (!s) return null;
  if (s === 'cn' || s.includes('chu nhat') || s === '8') return 8;
  const m = s.match(/(\d)/);
  if (!m) return null;
  const d = Number(m[1]);
  return d >= 2 && d <= 8 ? d : null;
}

const buf = fs.readFileSync(inputPath);
const wb = XLSX.read(buf, { type: 'buffer' });
const rows = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { header: 1, raw: true, defval: '' });
const headerIdx = 2; // Row 3 (0-indexed 2)
const header = rows[headerIdx].map((c) => normalizeVi(cleanCell(c)));
const colIdx = (name) => header.findIndex((h) => h === normalizeVi(name));

const idx = {
  classId: colIdx('Mã_lớp'),
  linkedClassId: colIdx('Mã_lớp_kèm'),
  courseCode: colIdx('Mã_HP'),
  courseName: colIdx('Tên_HP'),
  credits: colIdx('Khối_lượng'),
  note: colIdx('Ghi_chú'),
  day: colIdx('Thứ'),
  timeRange: colIdx('Thời_gian'),
  startPeriod: colIdx('BĐ'),
  endPeriod: colIdx('KT'),
  shift: colIdx('Kíp'),
  weeks: colIdx('Tuần'),
  room: colIdx('Phòng'),
  enrolled: colIdx('SLĐK'),
  maxEnroll: colIdx('SL_Max'),
  status: colIdx('Trạng_thái'),
  classType: colIdx('Loại_lớp'),
  wave: colIdx('Đợt_mở'),
  program: colIdx('Mã_QL'),
  teachingType: colIdx('TeachingType'),
};

const classMap = new Map();
const programSet = new Set();
const waveSet = new Set();
let cohortMax = 0;

for (let i = headerIdx + 1; i < rows.length; i++) {
  const row = rows[i];
  if (!Array.isArray(row) || row.length === 0) continue;
  const status = normalizeVi(cleanCell(row[idx.status]));
  if (status.includes('huy')) continue;

  const classId = cleanCell(row[idx.classId]);
  const courseCode = cleanCell(row[idx.courseCode]).toUpperCase();
  if (!classId || !courseCode) continue;

  const note = cleanCell(row[idx.note]);
  for (const km of note.matchAll(/\bK(\d{2})\b/gi)) {
    const n = Number(km[1]);
    if (n >= 50 && n <= 99 && n > cohortMax) cohortMax = n;
  }

  const program = cleanCell(row[idx.program]) || 'CHUNG';
  const wave = cleanCell(row[idx.wave]) || 'AB';
  const classType = cleanCell(row[idx.classType]) || 'LT+BT';
  const linkedClassId = cleanCell(row[idx.linkedClassId]) || classId;

  programSet.add(program);
  waveSet.add(wave);

  let cls = classMap.get(classId);
  if (!cls) {
    cls = {
      classId,
      linkedClassId,
      courseCode,
      courseName: cleanCell(row[idx.courseName]) || courseCode,
      credits: parseCredits(row[idx.credits]),
      classType,
      program,
      wave,
      note,
      lecturer: '',
      teachingType: cleanCell(row[idx.teachingType]),
      enrolled: Number(cleanCell(row[idx.enrolled])) || 0,
      maxEnroll: Number(cleanCell(row[idx.maxEnroll])) || 0,
      sessions: [],
    };
    classMap.set(classId, cls);
  }

  const day = parseDay(row[idx.day]);
  const ti = parseTimeRange(row[idx.timeRange], row[idx.startPeriod], row[idx.endPeriod], row[idx.shift]);
  if (day && ti) {
    const wk = parseWeeksToBitmask(row[idx.weeks]);
    const room = cleanCell(row[idx.room]);
    const session = {
      day,
      startMin: ti.startMin,
      endMin: ti.endMin,
      startPeriod: ti.startPeriod,
      endPeriod: ti.endPeriod,
      shift: ti.shift,
      weeksMask: wk.maskHex,
      weeksLabel: wk.label,
      room,
      building: extractBuilding(room),
      sessionType: classType,
    };
    const dup = cls.sessions.some(
      (s) => s.day === session.day && s.startMin === session.startMin && s.endMin === session.endMin && s.weeksMask === session.weeksMask && s.room === session.room
    );
    if (!dup) cls.sessions.push(session);
  }
}

const freshmanRe = cohortMax ? new RegExp(`\\bK${cohortMax}(?:[A-Za-z0-9]|\\b)`, 'i') : null;
const isFresh = (note) => (freshmanRe ? freshmanRe.test(note) : false);

const ltWithChildren = new Set();
for (const cls of classMap.values()) {
  if (cls.linkedClassId && cls.linkedClassId !== cls.classId) {
    const parent = classMap.get(cls.linkedClassId);
    if (parent && parent.courseCode === cls.courseCode && parent.classType.toUpperCase() === 'LT') {
      ltWithChildren.add(parent.classId);
    }
  }
}

const coursesAcc = new Map();
const ensure = (cls) => {
  if (!coursesAcc.has(cls.courseCode)) {
    coursesAcc.set(cls.courseCode, { code: cls.courseCode, name: cls.courseName, credits: cls.credits, main: [], lab: [], other: [], hasLinked: false });
  }
  return coursesAcc.get(cls.courseCode);
};

for (const cls of classMap.values()) {
  if (ltWithChildren.has(cls.classId)) continue;
  const typeUpper = cls.classType.toUpperCase();
  const isLab = typeUpper === 'TN' || typeUpper === 'TH';
  const isOther = ['ĐA', 'ĐATN', 'KLTN', 'TT', 'TTTN'].includes(typeUpper);
  const entry = ensure(cls);

  if (cls.linkedClassId && cls.linkedClassId !== cls.classId) {
    const parent = classMap.get(cls.linkedClassId);
    if (parent && parent.courseCode === cls.courseCode && parent.classType.toUpperCase() === 'LT') {
      const merged = [...parent.sessions, ...cls.sessions];
      if (!merged.length) continue;
      entry.hasLinked = true;
      entry.main.push({
        unitId: `${cls.classId}+${parent.classId}`,
        courseCode: cls.courseCode,
        courseName: cls.courseName,
        credits: cls.credits || parent.credits,
        classIds: [cls.classId, parent.classId],
        primaryClassId: cls.classId,
        linkedClassId: parent.classId,
        primaryType: 'BT + LT kèm',
        isLabTrack: false,
        program: cls.program || parent.program,
        wave: cls.wave || parent.wave,
        note: [cls.note, parent.note].filter(Boolean).join(' · '),
        lecturer: '',
        teachingType: cls.teachingType || parent.teachingType,
        enrolled: cls.enrolled,
        maxEnroll: cls.maxEnroll,
        isFreshman: isFresh(cls.note) || isFresh(parent.note),
        sessions: merged,
      });
      continue;
    }
  }
  if (!cls.sessions.length) continue;
  const unit = {
    unitId: cls.classId,
    courseCode: cls.courseCode,
    courseName: cls.courseName,
    credits: cls.credits,
    classIds: [cls.classId],
    primaryClassId: cls.classId,
    linkedClassId: null,
    primaryType: cls.classType,
    isLabTrack: isLab,
    program: cls.program,
    wave: cls.wave,
    note: cls.note,
    lecturer: '',
    teachingType: cls.teachingType,
    enrolled: cls.enrolled,
    maxEnroll: cls.maxEnroll,
    isFreshman: isFresh(cls.note),
    sessions: cls.sessions,
  };
  if (isLab) entry.lab.push(unit);
  else if (isOther) entry.other.push(unit);
  else entry.main.push(unit);
}

const courses = {};
const courseList = [];
for (const entry of coursesAcc.values()) {
  let mainUnits = entry.main;
  let labUnits = entry.lab;
  if (mainUnits.length === 0 && labUnits.length > 0) {
    mainUnits = labUnits.map((u) => ({ ...u, isLabTrack: false }));
    labUnits = [];
  } else if (mainUnits.length === 0 && entry.other.length > 0) {
    mainUnits = entry.other;
  }
  if (!mainUnits.length && !labUnits.length) continue;
  courses[entry.code] = {
    code: entry.code,
    name: entry.name,
    credits: entry.credits,
    mainUnits,
    labUnits,
    hasLinkedClasses: entry.hasLinked,
    hasLabTrack: labUnits.length > 0,
  };
  courseList.push({
    code: entry.code,
    name: entry.name,
    nameNorm: normalizeVi(`${entry.code} ${entry.name}`),
    credits: entry.credits,
    mainCount: mainUnits.length,
    labCount: labUnits.length,
    hasLabTrack: labUnits.length > 0,
  });
}
courseList.sort((a, b) => a.code.localeCompare(b.code));

const dataset = {
  schoolId: 'hust',
  title: cleanCell(rows[0]?.[0]) || 'Thời khóa biểu HUST 20242',
  semester: '20242',
  cohortMax: cohortMax || null,
  programs: Array.from(programSet).sort(),
  waves: Array.from(waveSet).sort(),
  courses,
  courseList,
};

fs.mkdirSync(outDir, { recursive: true });
fs.writeFileSync(outPath, JSON.stringify(dataset), 'utf8');
console.log(`Built ${outPath}: ${courseList.length} courses, cohortMax=K${cohortMax}, size=${(fs.statSync(outPath).size / 1024).toFixed(1)} KB`);
