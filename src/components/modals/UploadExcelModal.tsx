import { useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Check,
  ChevronDown,
  Download,
  FileSpreadsheet,
  SlidersHorizontal,
  Trash2,
  Upload,
} from 'lucide-react';
import { useSchedulerStore } from '../../store/useSchedulerStore';
import {
  guessColumnMapping,
  inspectWorkbook,
  parseMultipleSheetsToDataset,
  parseRowsWithDiagnostics,
  type WorkbookInspection,
} from '../../core/parser/excelParser';
import {
  BUILT_IN_SCHOOL_PROFILES,
  buildStandardPeriodSchedule,
  computeHeaderFingerprint,
  deriveSlotLabelsFromSchedule,
  exportProfileJson,
  getAllSchoolProfiles,
  getSchoolProfileById,
  importProfileJson,
  saveCustomProfile,
  type SchoolProfile,
} from '../../core/parser/schoolProfiles';
import { extractHeadersWithMultiRow } from '../../core/parser/sheetPreprocessor';
import { downloadStandardTemplateXlsx } from '../../core/parser/templateGenerator';
import { formatMinutes } from '../../core/parser/weekTimeParser';
import { getSchoolTheme, THEME_SWATCHES } from '../../core/theme/schoolThemes';
import type { ColumnMapping, PeriodScheduleConfig, PeriodSystem } from '../../core/types';
import { dayShort } from '../uiHelpers';
import { useEscapeKey } from '../useEscapeKey';

interface UploadExcelModalProps {
  open: boolean;
  onClose: () => void;
}

interface MappingFieldDef {
  key: keyof ColumnMapping;
  label: string;
  hint?: string;
}

const REQUIRED_FIELDS: MappingFieldDef[] = [
  { key: 'courseCode', label: 'Mã học phần', hint: 'Mã_HP / Mã MH' },
  { key: 'classId', label: 'Mã lớp / LHP', hint: 'Mã_lớp / Lớp tín chỉ' },
  { key: 'group', label: 'Hoặc Nhóm (Edusoft)', hint: 'NMH / Nhóm' },
  { key: 'day', label: 'Thứ trong tuần', hint: 'Thứ / Day' },
  { key: 'timeRange', label: 'Khung giờ / Tiết / Ca', hint: '07:00-09:30 / 1-3 / Ca 1' },
  { key: 'startPeriod', label: 'Hoặc Tiết BĐ', hint: 'BĐ / Tiết BĐ' },
  { key: 'endPeriod', label: 'Tiết KT', hint: 'KT / Tiết KT' },
  { key: 'scheduleText', label: 'Hoặc Lịch học gộp', hint: 'T2(1-3) A101; ...' },
];

const OPTIONAL_FIELDS: MappingFieldDef[] = [
  { key: 'courseName', label: 'Tên học phần' },
  { key: 'subGroup', label: 'Tổ thực hành', hint: 'TTH / Tổ TH' },
  { key: 'linkedClassId', label: 'Mã lớp kèm (LT/BT)' },
  { key: 'periodCount', label: 'Số tiết', hint: 'ST / Số tiết' },
  { key: 'classType', label: 'Loại lớp (LT/BT/TH/TN)' },
  { key: 'shift', label: 'Buổi / Kíp / Ca' },
  { key: 'room', label: 'Phòng / Giảng đường' },
  { key: 'building', label: 'Tòa nhà / GĐ (cột riêng)', hint: 'GĐ / Nhà' },
  { key: 'targetAudience', label: 'Đối tượng học', hint: 'Đối tượng / Khóa QH' },
  { key: 'weeks', label: 'Tuần học' },
  { key: 'startDate', label: 'Ngày bắt đầu' },
  { key: 'endDate', label: 'Ngày kết thúc' },
  { key: 'weekStep', label: 'Cách tuần' },
  { key: 'credits', label: 'Tín chỉ / Khối lượng' },
  { key: 'lecturer', label: 'Giảng viên' },
  { key: 'program', label: 'Hệ / CTĐT' },
  { key: 'enrolled', label: 'Sĩ số đã ĐK' },
  { key: 'maxEnroll', label: 'Sĩ số tối đa' },
  { key: 'status', label: 'Trạng thái lớp' },
  { key: 'note', label: 'Ghi chú' },
];

function parseHHMMToMin(hhmm: string, fallback: number): number {
  const m = hhmm.match(/^(\d{1,2}):(\d{2})$/);
  if (!m) return fallback;
  return Number(m[1]) * 60 + Number(m[2]);
}

function minToHHMM(min: number): string {
  const clamped = Math.max(0, Math.min(1439, Math.round(min)));
  return `${String(Math.floor(clamped / 60)).padStart(2, '0')}:${String(clamped % 60).padStart(2, '0')}`;
}

export function UploadExcelModal({ open, onClose }: UploadExcelModalProps) {
  const dataset = useSchedulerStore((s) => s.dataset);
  const activeDatasetId = useSchedulerStore((s) => s.activeDatasetId);
  const savedDatasets = useSchedulerStore((s) => s.savedDatasets);
  const setCustomDataset = useSchedulerStore((s) => s.setCustomDataset);
  const switchSavedDataset = useSchedulerStore((s) => s.switchSavedDataset);
  const removeSavedDataset = useSchedulerStore((s) => s.removeSavedDataset);
  const updateDatasetThemeColor = useSchedulerStore((s) => s.updateDatasetThemeColor);
  const showToast = useSchedulerStore((s) => s.showToast);

  const [mode, setMode] = useState<'home' | 'confirm' | 'wizard'>('home');
  const [error, setError] = useState('');
  const [fileName, setFileName] = useState('');
  const [inspection, setInspection] = useState<WorkbookInspection | null>(null);

  const [selectedSheetIdx, setSelectedSheetIdx] = useState(0);
  const [mergeAllSheets, setMergeAllSheets] = useState(false);
  const [headerRowOverride, setHeaderRowOverride] = useState<number | null>(null);
  const [showRowPicker, setShowRowPicker] = useState(false);

  const [profileId, setProfileId] = useState('hust');
  const [customSchoolName, setCustomSchoolName] = useState('');
  const [customShortName, setCustomShortName] = useState('');
  const [themeColor, setThemeColor] = useState<string>('#c8102e');
  const [mapping, setMapping] = useState<ColumnMapping | null>(null);
  const [optionalOpen, setOptionalOpen] = useState(false);
  const [periodEditorOpen, setPeriodEditorOpen] = useState(false);
  const [showSampleErrors, setShowSampleErrors] = useState(false);
  const [saveProfileChecked, setSaveProfileChecked] = useState(false);

  // Quick period generator state
  const [periodSchedule, setPeriodSchedule] = useState<PeriodScheduleConfig | null>(null);
  const [morningStart, setMorningStart] = useState('07:00');
  const [afternoonStart, setAfternoonStart] = useState('13:00');
  const [periodMin, setPeriodMin] = useState(50);

  const [profilesRefresh, setProfilesRefresh] = useState(0);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const profileInputRef = useRef<HTMLInputElement>(null);

  useEscapeKey(open, onClose);

  const allProfiles = useMemo(() => {
    void profilesRefresh;
    return getAllSchoolProfiles();
  }, [profilesRefresh]);

  const activeSheet = useMemo(() => {
    if (!inspection || !inspection.sheets.length) return null;
    return inspection.sheets[selectedSheetIdx] || inspection.sheets[0];
  }, [inspection, selectedSheetIdx]);

  const effectiveHeaderInfo = useMemo(() => {
    if (!activeSheet) return { headerRowIndex: 0, dataStartRow: 1, headers: [] as string[] };
    if (headerRowOverride === null) {
      return {
        headerRowIndex: activeSheet.headerRowIndex,
        dataStartRow: activeSheet.dataStartRow,
        headers: activeSheet.headers,
      };
    }
    const { headers, dataStartRow } = extractHeadersWithMultiRow(
      activeSheet.rows,
      headerRowOverride,
      activeSheet.merges
    );
    return { headerRowIndex: headerRowOverride, dataStartRow, headers };
  }, [activeSheet, headerRowOverride]);

  const availableHeaders = useMemo(
    () => effectiveHeaderInfo.headers.filter(Boolean),
    [effectiveHeaderInfo.headers]
  );

  const selectedProfile = useMemo(() => {
    void profilesRefresh;
    return getSchoolProfileById(profileId);
  }, [profileId, profilesRefresh]);

  const sampleValues = useMemo(() => {
    if (!activeSheet) return {} as Record<string, string[]>;
    const map: Record<string, string[]> = {};
    const limit = Math.min(activeSheet.rows.length, effectiveHeaderInfo.dataStartRow + 15);
    effectiveHeaderInfo.headers.forEach((h, colIdx) => {
      if (!h) return;
      const seen = new Set<string>();
      const vals: string[] = [];
      for (let r = effectiveHeaderInfo.dataStartRow; r < limit && vals.length < 2; r++) {
        const raw = activeSheet.rows[r]?.[colIdx];
        const s = raw === null || raw === undefined ? '' : String(raw).replace(/\u00a0/g, ' ').trim();
        if (s && s.toUpperCase() !== 'NULL' && !seen.has(s)) {
          seen.add(s);
          vals.push(s.length > 22 ? `${s.slice(0, 22)}…` : s);
        }
      }
      map[h] = vals;
    });
    return map;
  }, [activeSheet, effectiveHeaderInfo]);

  // Live parse preview
  const liveParse = useMemo(() => {
    if (!inspection || !activeSheet || !mapping) return null;
    const baseTitle = fileName.replace(/\.(xlsx|xls|csv)$/i, '') || activeSheet.name;
    const effectiveSchedule = periodSchedule || selectedProfile.periodSchedule;
    const effectiveName = customSchoolName.trim() || selectedProfile.name;
    const effectiveShort = customShortName.trim() || selectedProfile.shortName;
    const slotLabels = deriveSlotLabelsFromSchedule(effectiveSchedule);
    const enrichedProfile: SchoolProfile = {
      ...selectedProfile,
      name: effectiveName,
      shortName: effectiveShort,
      themeColor,
      periodSchedule: effectiveSchedule,
      slotLabels: selectedProfile.id === profileId && !periodSchedule ? selectedProfile.slotLabels : slotLabels,
    };

    try {
      if (mergeAllSheets && inspection.sheets.length > 1) {
        const usable = inspection.sheets.filter((s) => s.score >= 3 && s.rows.length > s.dataStartRow);
        return parseMultipleSheetsToDataset(usable.length > 0 ? usable : [activeSheet], {
          schoolId: selectedProfile.id,
          schoolName: effectiveName,
          schoolShortName: effectiveShort,
          themeColor,
          sourceFileName: fileName,
          title: baseTitle,
          mapping,
          profile: enrichedProfile,
          periodSchedule: effectiveSchedule,
        });
      }
      return parseRowsWithDiagnostics(activeSheet.rows, {
        schoolId: selectedProfile.id,
        schoolName: effectiveName,
        schoolShortName: effectiveShort,
        themeColor,
        sourceFileName: fileName,
        title: baseTitle,
        mapping,
        headerRowIndex: effectiveHeaderInfo.headerRowIndex,
        dataStartRow: effectiveHeaderInfo.dataStartRow,
        headers: effectiveHeaderInfo.headers,
        profile: enrichedProfile,
        periodSchedule: effectiveSchedule,
      });
    } catch {
      return null;
    }
  }, [
    inspection,
    activeSheet,
    mapping,
    fileName,
    periodSchedule,
    selectedProfile,
    customSchoolName,
    customShortName,
    themeColor,
    profileId,
    mergeAllSheets,
    effectiveHeaderInfo,
  ]);

  if (!open) return null;

  const resetToHome = () => {
    setMode('home');
    setInspection(null);
    setError('');
    setMapping(null);
    setHeaderRowOverride(null);
    setShowRowPicker(false);
    setShowSampleErrors(false);
    setMergeAllSheets(false);
  };

  const applyProfileSelection = (nextId: string) => {
    const prof = getSchoolProfileById(nextId);
    setProfileId(nextId);
    setPeriodSchedule(null);
    setThemeColor(prof.themeColor || getSchoolTheme(prof.id).swatchHex);
    setCustomSchoolName(prof.id === 'custom' ? '' : prof.name);
    setCustomShortName(prof.id === 'custom' ? '' : prof.shortName);
    const p1 = prof.periodSchedule.periods[1]?.[0] ?? 420;
    const p7 = prof.periodSchedule.afternoonPeriods?.[1]?.[0] ?? prof.periodSchedule.periods[7]?.[0] ?? prof.periodSchedule.periods[6]?.[0] ?? 780;
    setMorningStart(minToHHMM(p1));
    setAfternoonStart(minToHHMM(p7 >= 720 ? p7 : 780));
    setPeriodMin(prof.periodSchedule.slotDurationMin || 50);

    // Re-apply mapping defaults if headers match
    if (availableHeaders.length > 0) {
      const guessed = guessColumnMapping(availableHeaders);
      if (prof.defaultMapping) {
        for (const [k, v] of Object.entries(prof.defaultMapping)) {
          if (typeof v === 'string' && v && availableHeaders.includes(v)) {
            guessed[k as keyof ColumnMapping] = v;
          }
        }
      }
      setMapping(guessed);
    }
  };

  const regenerateSchedule = (nextSys: PeriodSystem, mStr: string, aStr: string, pMin: number) => {
    const mStart = parseHHMMToMin(mStr, 420);
    const aStart = parseHHMMToMin(aStr, 780);
    if (nextSys === 'slot') {
      const dur = Math.max(45, pMin);
      const slots: Record<number, [number, number]> = {
        1: [mStart, mStart + dur],
        2: [mStart + dur + 10, mStart + dur * 2 + 10],
        3: [aStart, aStart + dur],
        4: [aStart + dur + 10, aStart + dur * 2 + 10],
        5: [Math.max(aStart + dur * 2 + 30, 1080), Math.max(aStart + dur * 2 + 30, 1080) + dur],
      };
      setPeriodSchedule({ system: 'slot', periods: {}, slots, eveningStartMin: slots[5][0], slotDurationMin: dur });
      return;
    }
    setPeriodSchedule(
      buildStandardPeriodSchedule({
        system: nextSys,
        morningStartMin: mStart,
        afternoonStartMin: aStart,
        periodMin: Math.max(35, Math.min(180, pMin)),
        breakMin: 0,
        morningCount: nextSys === 'shift-split' ? 6 : 6,
        totalPeriods: 12,
      })
    );
  };

  const handleFile = async (file: File) => {
    setError('');
    try {
      const buf = await file.arrayBuffer();
      const insp = inspectWorkbook(buf, file.name);
      if (insp.sheets.length === 0) {
        setError('File không có sheet dữ liệu nào.');
        return;
      }

      const bestSheet = insp.sheets[insp.bestSheetIndex];
      const prof = getSchoolProfileById(insp.suggestedProfileId);
      setFileName(file.name);
      setInspection(insp);
      setSelectedSheetIdx(insp.bestSheetIndex);
      setHeaderRowOverride(null);
      setProfileId(prof.id);
      setCustomSchoolName(prof.id === 'custom' ? '' : prof.name);
      setCustomShortName(prof.id === 'custom' ? '' : prof.shortName);
      setThemeColor(prof.themeColor || getSchoolTheme(prof.id).swatchHex);
      setPeriodSchedule(null);
      setMapping(insp.suggestedMapping);

      const p1 = prof.periodSchedule.periods[1]?.[0] ?? 420;
      const pAft = prof.periodSchedule.afternoonPeriods?.[1]?.[0] ?? prof.periodSchedule.periods[7]?.[0] ?? 780;
      setMorningStart(minToHHMM(p1));
      setAfternoonStart(minToHHMM(pAft >= 720 ? pAft : 780));
      setPeriodMin(prof.periodSchedule.slotDurationMin || 50);

      // Auto-suggest merge for multi-cohort workbooks (e.g. AJC K43/K44/K45),
      // but NOT when one sheet is clearly an official version superseding drafts (e.g. FTU "chính thức").
      const hasOfficialSheet = insp.sheets.some((s) => /chinh\s*thuc/i.test(s.name.normalize('NFD').replace(/[\u0300-\u036f]/g, '')));
      const goodSheetCount = insp.sheets.filter((s) => s.score >= 6).length;
      setMergeAllSheets(goodSheetCount > 1 && !hasOfficialSheet);

      // Quick preview test
      if (insp.confidence === 'high' && bestSheet) {
        const test = parseRowsWithDiagnostics(bestSheet.rows, {
          schoolId: prof.id,
          mapping: insp.suggestedMapping,
          headerRowIndex: bestSheet.headerRowIndex,
          dataStartRow: bestSheet.dataStartRow,
          headers: bestSheet.headers,
          profile: prof,
        });
        if (test.dataset.courseList.length > 0) {
          setMode('confirm');
          return;
        }
      }

      setMode('wizard');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không đọc được file Excel.');
    }
  };

  const handleImportProfileJson = async (file: File) => {
    setError('');
    try {
      const text = await file.text();
      const imported = importProfileJson(text);
      saveCustomProfile(imported);
      setProfilesRefresh((n) => n + 1);
      showToast(`Đã nhập cấu hình trường "${imported.name}".`);
      if (inspection) {
        applyProfileSelection(imported.id);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không đọc được file cấu hình JSON.');
    }
  };

  const handleExportProfileJson = () => {
    if (!mapping) return;
    const effSchedule = periodSchedule || selectedProfile.periodSchedule;
    const profToExport: SchoolProfile = {
      ...selectedProfile,
      id: profileId === 'custom' ? `custom-${Date.now()}` : profileId,
      name: customSchoolName.trim() || selectedProfile.name,
      shortName: customShortName.trim() || selectedProfile.shortName,
      themeColor,
      periodSchedule: effSchedule,
      slotLabels: deriveSlotLabelsFromSchedule(effSchedule),
      defaultMapping: mapping,
      headerFingerprint: computeHeaderFingerprint(availableHeaders),
      isCustom: true,
    };
    const blob = new Blob([exportProfileJson(profToExport)], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `cau-hinh-tkb-${profToExport.shortName.toLowerCase().replace(/[^a-z0-9]+/g, '-')}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    showToast('Đã xuất file cấu hình trường (.json).');
  };

  const handleCommitImport = () => {
    if (!liveParse || liveParse.dataset.courseList.length === 0) {
      setError('Chưa trích xuất được lớp học nào. Hãy kiểm tra lại cột Mã học phần, Mã lớp/Nhóm, Thứ và Giờ/Tiết học.');
      return;
    }

    if (saveProfileChecked && mapping) {
      const effSchedule = periodSchedule || selectedProfile.periodSchedule;
      const newProfId = selectedProfile.isCustom
        ? selectedProfile.id
        : `custom-${(customShortName.trim() || selectedProfile.shortName).toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${Date.now()}`;
      saveCustomProfile({
        id: newProfId,
        name: customSchoolName.trim() || selectedProfile.name,
        shortName: customShortName.trim() || selectedProfile.shortName,
        description: `Tự lưu từ ${fileName}`,
        periodSchedule: effSchedule,
        slotLabels: deriveSlotLabelsFromSchedule(effSchedule),
        defaultMapping: mapping,
        classIdStrategy: selectedProfile.classIdStrategy,
        linkingStrategy: selectedProfile.linkingStrategy,
        headerSignatureKeywords: [],
        themeColor,
        headerFingerprint: computeHeaderFingerprint(availableHeaders),
        isCustom: true,
      });
      setProfilesRefresh((n) => n + 1);
    }

    setCustomDataset(liveParse.dataset);
    resetToHome();
    onClose();
  };

  const handleClose = () => {
    resetToHome();
    onClose();
  };

  const renderMappingRow = (f: MappingFieldDef) => {
    if (!mapping) return null;
    const chosen = mapping[f.key] || '';
    const samples = chosen ? sampleValues[chosen] || [] : [];
    return (
      <div key={f.key} className="p-2.5 rounded-lg border border-[var(--border)] bg-[var(--background)] space-y-1">
        <div className="flex items-center justify-between gap-2">
          <div className="min-w-0">
            <span className="text-xs font-medium text-[var(--foreground)] block truncate">{f.label}</span>
            {f.hint && <span className="text-[11px] text-[var(--muted-foreground)] block truncate">{f.hint}</span>}
          </div>
          <select
            value={chosen}
            onChange={(e) => setMapping({ ...mapping, [f.key]: e.target.value })}
            className="max-w-[155px] px-2 py-1 rounded-md border border-[var(--border-strong)] bg-[var(--card)] text-xs text-[var(--foreground)] shrink-0"
          >
            <option value="">(Không có)</option>
            {availableHeaders.map((h) => (
              <option key={h} value={h}>
                {h}
              </option>
            ))}
          </select>
        </div>
        {samples.length > 0 && (
          <div className="text-[11px] text-[var(--muted-foreground)] truncate tabular-nums">
            Mẫu: <span className="text-[var(--foreground)]/80">{samples.join(' · ')}</span>
          </div>
        )}
      </div>
    );
  };

  const previewCourses = liveParse ? liveParse.dataset.courseList.slice(0, 4) : [];
  const activeColorHex = themeColor || getSchoolTheme(profileId).swatchHex;

  return (
    <div
      role="dialog"
      aria-modal="true"
      className="fixed inset-0 z-50 modal-backdrop flex items-center justify-center p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) handleClose();
      }}
    >
      <div
        className={`w-full ${mode === 'wizard' ? 'max-w-3xl' : 'max-w-xl'} rounded-2xl border border-[var(--border)] bg-[var(--card)] shadow-2xl overflow-hidden flex flex-col max-h-[90vh] transition-[max-width] duration-200`}
      >
        {/* Header */}
        <div className="px-5 py-3.5 border-b border-[var(--border)] flex items-center justify-between gap-3">
          <div className="flex items-center gap-2 min-w-0">
            {mode !== 'home' && (
              <button
                type="button"
                onClick={resetToHome}
                aria-label="Quay lại"
                className="w-7 h-7 rounded-lg flex items-center justify-center hover:bg-[var(--secondary)] text-[var(--muted-foreground)] cursor-pointer"
              >
                <ArrowLeft size={16} />
              </button>
            )}
            <h2 className="text-sm font-semibold m-0 truncate">
              {mode === 'home'
                ? 'Chọn trường / Tải file Excel thời khóa biểu'
                : mode === 'confirm'
                  ? 'Xác nhận nhận diện tự động'
                  : `Cấu hình đọc file · ${fileName}`}
            </h2>
          </div>
          <button
            type="button"
            onClick={handleClose}
            className="text-xs text-[var(--muted-foreground)] hover:text-[var(--foreground)] cursor-pointer shrink-0"
          >
            Đóng
          </button>
        </div>

        {/* Body */}
        <div className="p-5 overflow-y-auto space-y-4 text-xs flex-1">
          {mode === 'home' && (
            <>
              {/* Saved & Built-in datasets */}
              <div className="space-y-2">
                <div className="text-[11px] font-semibold uppercase tracking-wide text-[var(--muted-foreground)]">
                  Bộ thời khóa biểu đã có
                </div>

                {/* Built-in HUST */}
                <div
                  className={`p-3 rounded-xl border flex items-center justify-between gap-3 ${
                    activeDatasetId === 'hust-default'
                      ? 'border-[var(--brand)] bg-[var(--primary-soft)]/70'
                      : 'border-[var(--border)] bg-[var(--background)]'
                  }`}
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <span
                      className="w-8 h-8 rounded-lg text-white text-[10px] font-extrabold flex items-center justify-center shrink-0"
                      style={{ backgroundColor: getSchoolTheme('hust').swatchHex }}
                    >
                      HUST
                    </span>
                    <div className="min-w-0">
                      <div className="font-semibold text-[var(--foreground)] truncate">
                        ĐH Bách khoa Hà Nội · Kỳ 20242 (Có sẵn)
                      </div>
                      <div className="text-[11px] text-[var(--muted-foreground)] tabular-nums">
                        Dữ liệu gốc TKB.xlsx · {activeDatasetId === 'hust-default' && dataset ? `${dataset.courseList.length} học phần` : 'Sẵn sàng dùng lại'}
                      </div>
                    </div>
                  </div>
                  {activeDatasetId === 'hust-default' ? (
                    <span className="chip chip-primary shrink-0">Đang dùng</span>
                  ) : (
                    <button
                      type="button"
                      onClick={() => {
                        void switchSavedDataset('hust-default');
                        handleClose();
                      }}
                      className="btn btn-secondary h-8 px-3 text-xs shrink-0"
                    >
                      Chọn
                    </button>
                  )}
                </div>

                {/* User saved datasets from IndexedDB */}
                {savedDatasets.map((item) => {
                  const st = getSchoolTheme(item.schoolId, item.themeColor);
                  const isActive = activeDatasetId === item.id;
                  return (
                    <div
                      key={item.id}
                      className={`p-3 rounded-xl border flex items-center justify-between gap-3 ${
                        isActive
                          ? 'border-[var(--brand)] bg-[var(--primary-soft)]/70'
                          : 'border-[var(--border)] bg-[var(--background)]'
                      }`}
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <span
                          className="w-8 h-8 rounded-lg text-white text-[10px] font-extrabold flex items-center justify-center shrink-0"
                          style={{ backgroundColor: st.swatchHex }}
                        >
                          {item.schoolShortName.slice(0, 4).toUpperCase()}
                        </span>
                        <div className="min-w-0">
                          <div className="font-semibold text-[var(--foreground)] truncate">
                            {item.schoolName} · {item.semester || item.title}
                          </div>
                          <div className="text-[11px] text-[var(--muted-foreground)] tabular-nums">
                            {item.courseCount} học phần · đã lưu trên máy
                          </div>
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        {isActive ? (
                          <span className="chip chip-primary">Đang dùng</span>
                        ) : (
                          <button
                            type="button"
                            onClick={() => {
                              void switchSavedDataset(item.id);
                              handleClose();
                            }}
                            className="btn btn-secondary h-8 px-3 text-xs"
                          >
                            Chọn
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => void removeSavedDataset(item.id)}
                          aria-label={`Xóa ${item.title}`}
                          title="Xóa bộ dữ liệu này"
                          className="w-8 h-8 rounded-lg flex items-center justify-center text-[var(--muted-foreground)] hover:text-[var(--error)] hover:bg-[var(--error-soft)] cursor-pointer"
                        >
                          <Trash2 size={14} />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Active dataset quick theme color switcher */}
              {dataset && (
                <div className="p-3 rounded-xl border border-[var(--border)] bg-[var(--background)] flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[11px] font-medium text-[var(--muted-foreground)]">
                    Màu giao diện đang dùng ({dataset.schoolShortName || getSchoolTheme(dataset.schoolId).shortName}):
                  </span>
                  <div className="flex items-center gap-1.5">
                    {THEME_SWATCHES.map((hex) => {
                      const currentHex = dataset.themeColor || getSchoolTheme(dataset.schoolId).swatchHex;
                      const picked = currentHex.toLowerCase() === hex.toLowerCase();
                      return (
                        <button
                          key={hex}
                          type="button"
                          aria-label={`Đổi màu giao diện ${hex}`}
                          onClick={() => updateDatasetThemeColor(hex)}
                          className={`w-5 h-5 rounded-full cursor-pointer transition-transform ${picked ? 'ring-2 ring-offset-2 ring-[var(--foreground)] scale-110' : 'hover:scale-110'}`}
                          style={{ backgroundColor: hex }}
                        />
                      );
                    })}
                    <input
                      type="color"
                      aria-label="Chọn màu tùy ý"
                      value={dataset.themeColor || getSchoolTheme(dataset.schoolId).swatchHex}
                      onChange={(e) => updateDatasetThemeColor(e.target.value)}
                      className="w-6 h-5 rounded border border-[var(--border)] bg-transparent cursor-pointer"
                    />
                  </div>
                </div>
              )}

              {/* Dropzone */}
              <div
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => {
                  e.preventDefault();
                  const f = e.dataTransfer.files?.[0];
                  if (f) void handleFile(f);
                }}
                className="p-6 rounded-xl border-2 border-dashed border-[var(--border-strong)] bg-[var(--background)] text-center space-y-2.5"
              >
                <div className="w-10 h-10 rounded-xl bg-[var(--primary-soft)] text-[var(--primary)] mx-auto flex items-center justify-center">
                  <Upload size={20} />
                </div>
                <p className="font-semibold text-sm text-[var(--foreground)] m-0">
                  Tải lên file Excel / CSV thời khóa biểu trường bạn
                </p>
                <p className="text-[var(--muted-foreground)] m-0">
                  Tự nhận diện cột, gộp ô merged, đổi màu cả web theo trường. Hỗ trợ .xlsx, .xls, .csv
                </p>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".xlsx,.xls,.csv"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) void handleFile(f);
                    e.target.value = '';
                  }}
                />
                <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="btn btn-primary h-9 px-4 text-xs"
                  >
                    <FileSpreadsheet size={15} />
                    Chọn file từ máy
                  </button>
                  <button
                    type="button"
                    onClick={() => downloadStandardTemplateXlsx()}
                    className="btn btn-secondary h-9 px-3 text-xs"
                  >
                    <Download size={14} />
                    Tải file mẫu (.xlsx)
                  </button>
                  <input
                    ref={profileInputRef}
                    type="file"
                    accept=".json"
                    className="hidden"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (f) void handleImportProfileJson(f);
                      e.target.value = '';
                    }}
                  />
                  <button
                    type="button"
                    onClick={() => profileInputRef.current?.click()}
                    className="btn btn-ghost h-9 px-3 text-xs"
                  >
                    Nhập cấu hình (.json)
                  </button>
                </div>
              </div>

              {error && (
                <div className="p-3 rounded-lg bg-[var(--error-soft)] text-[var(--error)] flex items-start gap-2">
                  <AlertTriangle size={15} className="shrink-0 mt-0.5" />
                  <span>{error}</span>
                </div>
              )}

              {/* Supported schools strip */}
              <div className="pt-2 border-t border-[var(--border)] space-y-2">
                <div className="text-[11px] font-medium text-[var(--muted-foreground)]">
                  Tích hợp sẵn khung giờ &amp; màu giao diện cho nhiều trường:
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {BUILT_IN_SCHOOL_PROFILES.map((p) => {
                    const hex = p.themeColor || getSchoolTheme(p.id).swatchHex;
                    return (
                      <span
                        key={p.id}
                        title={p.description}
                        className="inline-flex items-center gap-1.5 px-2 py-1 rounded-full border border-[var(--border)] bg-[var(--background)] text-[11px] font-medium text-[var(--foreground)]"
                      >
                        <span className="w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: hex }} />
                        {p.id === 'custom' ? '+ Trường khác' : p.shortName}
                      </span>
                    );
                  })}
                </div>
              </div>
            </>
          )}

          {mode === 'confirm' && liveParse && (
            <div className="space-y-4">
              <div
                className="p-4 rounded-xl border text-white space-y-1.5"
                style={{
                  background: `linear-gradient(135deg, ${activeColorHex}, color-mix(in srgb, ${activeColorHex} 78%, #1e293b))`,
                  borderColor: activeColorHex,
                }}
              >
                <div className="flex items-center gap-2 text-[11px] uppercase tracking-wide opacity-90 font-semibold">
                  <Check size={14} strokeWidth={2.5} />
                  Nhận diện tự động
                </div>
                <div className="text-base font-bold">{customSchoolName || selectedProfile.name}</div>
                <div className="text-xs opacity-90 tabular-nums">
                  {fileName} · {liveParse.diagnostics.parsedCourses} học phần · {liveParse.diagnostics.parsedUnits} lớp · {liveParse.diagnostics.parsedSessions} buổi học
                </div>
              </div>

              {/* Color customization */}
              <div className="flex flex-wrap items-center justify-between gap-2 p-3 rounded-xl border border-[var(--border)] bg-[var(--background)]">
                <span className="font-medium text-[var(--foreground)]">Màu giao diện cho trường này:</span>
                <div className="flex items-center gap-1.5">
                  {THEME_SWATCHES.map((hex) => (
                    <button
                      key={hex}
                      type="button"
                      onClick={() => setThemeColor(hex)}
                      className={`w-6 h-6 rounded-full cursor-pointer transition-transform ${themeColor.toLowerCase() === hex.toLowerCase() ? 'ring-2 ring-offset-2 ring-[var(--foreground)] scale-110' : 'hover:scale-110'}`}
                      style={{ backgroundColor: hex }}
                    />
                  ))}
                  <input
                    type="color"
                    value={activeColorHex}
                    onChange={(e) => setThemeColor(e.target.value)}
                    className="w-7 h-6 rounded border border-[var(--border)] bg-transparent cursor-pointer"
                  />
                </div>
              </div>

              {inspection && inspection.sheets.length > 1 && (
                <label className="p-3 rounded-xl border border-[var(--border)] bg-[var(--background)] flex items-center justify-between gap-2 cursor-pointer">
                  <span>Gộp tất cả {inspection.sheets.filter((s) => s.score >= 3).length} sheet có dữ liệu TKB</span>
                  <input
                    type="checkbox"
                    checked={mergeAllSheets}
                    onChange={(e) => setMergeAllSheets(e.target.checked)}
                    className="accent-[var(--primary)] w-4 h-4"
                  />
                </label>
              )}

              {/* Sample parsed courses */}
              <div className="rounded-xl border border-[var(--border)] overflow-hidden">
                <div className="px-3.5 py-2 bg-[var(--secondary)] text-[11px] font-semibold text-[var(--muted-foreground)]">
                  Xem trước dữ liệu đã đọc
                </div>
                <div className="divide-y divide-[var(--border)]">
                  {previewCourses.map((c) => {
                    const firstUnit = liveParse.dataset.courses[c.code]?.mainUnits[0];
                    const firstSession = firstUnit?.sessions[0];
                    return (
                      <div key={c.code} className="px-3.5 py-2.5 flex items-center justify-between gap-3">
                        <div className="min-w-0">
                          <div className="font-semibold text-[var(--foreground)] truncate">
                            {c.code} · {c.name}
                          </div>
                          {firstSession && (
                            <div className="text-[11px] text-[var(--muted-foreground)] tabular-nums truncate">
                              {dayShort(firstSession.day)} {formatMinutes(firstSession.startMin)}–{formatMinutes(firstSession.endMin)}
                              {firstSession.room ? ` · ${firstSession.room}` : ''}
                              {firstSession.weeksLabel ? ` · Tuần ${firstSession.weeksLabel}` : ''}
                            </div>
                          )}
                        </div>
                        <span className="chip chip-neutral tabular-nums shrink-0">{c.mainCount} lớp</span>
                      </div>
                    );
                  })}
                </div>
              </div>

              {error && <p className="text-[var(--error)] m-0">{error}</p>}
            </div>
          )}

          {mode === 'wizard' && inspection && activeSheet && mapping && (
            <div className="space-y-5">
              {/* Section 1: Sheet & header row */}
              <section className="space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-semibold text-[var(--foreground)]">1. Sheet &amp; dòng tiêu đề</span>
                  {inspection.sheets.length > 1 && (
                    <label className="flex items-center gap-1.5 text-[11px] text-[var(--muted-foreground)] cursor-pointer">
                      <input
                        type="checkbox"
                        checked={mergeAllSheets}
                        onChange={(e) => setMergeAllSheets(e.target.checked)}
                        className="accent-[var(--primary)]"
                      />
                      Gộp các sheet TKB
                    </label>
                  )}
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <select
                    value={selectedSheetIdx}
                    onChange={(e) => {
                      const idx = Number(e.target.value);
                      setSelectedSheetIdx(idx);
                      setHeaderRowOverride(null);
                      const sh = inspection.sheets[idx];
                      if (sh) setMapping(guessColumnMapping(sh.headers));
                    }}
                    className="field h-9 flex-1 min-w-[180px] text-xs"
                  >
                    {inspection.sheets.map((s, i) => (
                      <option key={s.name} value={i}>
                        {s.name} ({s.rowCount} dòng)
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    onClick={() => setShowRowPicker((v) => !v)}
                    className="btn btn-secondary h-9 px-3 text-xs"
                  >
                    Dòng tiêu đề: #{effectiveHeaderInfo.headerRowIndex + 1}
                    <ChevronDown size={14} className={`transition-transform ${showRowPicker ? 'rotate-180' : ''}`} />
                  </button>
                </div>

                {showRowPicker && (
                  <div className="rounded-lg border border-[var(--border)] overflow-x-auto max-h-48 overflow-y-auto">
                    <table className="w-full text-[11px] border-collapse">
                      <tbody>
                        {activeSheet.rows.slice(0, 8).map((row, rIdx) => {
                          const isHeader = rIdx === effectiveHeaderInfo.headerRowIndex;
                          return (
                            <tr
                              key={rIdx}
                              onClick={() => {
                                setHeaderRowOverride(rIdx);
                                const { headers } = extractHeadersWithMultiRow(activeSheet.rows, rIdx, activeSheet.merges);
                                setMapping(guessColumnMapping(headers));
                              }}
                              className={`cursor-pointer border-b border-[var(--border)] last:border-b-0 ${isHeader ? 'bg-[var(--primary-soft)] font-semibold' : 'hover:bg-[var(--secondary)]'}`}
                            >
                              <td className="px-2 py-1.5 text-[var(--muted-foreground)] tabular-nums border-r border-[var(--border)] whitespace-nowrap">
                                #{rIdx + 1}
                              </td>
                              {(row || []).slice(0, 7).map((cell, cIdx) => (
                                <td key={cIdx} className="px-2 py-1.5 whitespace-nowrap max-w-[120px] truncate">
                                  {String(cell ?? '')}
                                </td>
                              ))}
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>

              {/* Section 2: School profile & Theme color & Period schedule */}
              <section className="space-y-2.5 pt-3 border-t border-[var(--border)]">
                <div className="font-semibold text-[var(--foreground)]">2. Mẫu trường, màu giao diện &amp; khung giờ tiết</div>
                <div className="grid sm:grid-cols-2 gap-2.5">
                  <select
                    value={profileId}
                    onChange={(e) => applyProfileSelection(e.target.value)}
                    className="field h-9 text-xs"
                  >
                    {allProfiles.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.isCustom ? '★ ' : ''}{p.shortName} – {p.name}
                      </option>
                    ))}
                  </select>
                  <div className="flex items-center gap-1.5 px-2.5 h-9 rounded-lg border border-[var(--border-strong)] bg-[var(--background)]">
                    <span className="text-[11px] text-[var(--muted-foreground)] shrink-0">Màu web:</span>
                    {THEME_SWATCHES.slice(0, 6).map((hex) => (
                      <button
                        key={hex}
                        type="button"
                        onClick={() => setThemeColor(hex)}
                        className={`w-4 h-4 rounded-full cursor-pointer shrink-0 ${themeColor.toLowerCase() === hex.toLowerCase() ? 'ring-2 ring-offset-1 ring-[var(--foreground)]' : ''}`}
                        style={{ backgroundColor: hex }}
                      />
                    ))}
                    <input
                      type="color"
                      value={activeColorHex}
                      onChange={(e) => setThemeColor(e.target.value)}
                      className="w-6 h-5 ml-auto rounded border border-[var(--border)] bg-transparent cursor-pointer"
                    />
                  </div>
                </div>

                {profileId === 'custom' && (
                  <div className="grid sm:grid-cols-2 gap-2.5">
                    <input
                      type="text"
                      value={customSchoolName}
                      onChange={(e) => setCustomSchoolName(e.target.value)}
                      placeholder="Tên trường (VD: ĐH Kinh tế Quốc dân)"
                      className="field h-9 text-xs"
                    />
                    <input
                      type="text"
                      value={customShortName}
                      onChange={(e) => setCustomShortName(e.target.value.slice(0, 6).toUpperCase())}
                      placeholder="Viết tắt (VD: NEU, FTU, TMU)"
                      className="field h-9 text-xs uppercase"
                    />
                  </div>
                )}

                <button
                  type="button"
                  onClick={() => setPeriodEditorOpen((v) => !v)}
                  className="text-[11px] font-medium text-[var(--link)] hover:underline inline-flex items-center gap-1 cursor-pointer"
                >
                  <SlidersHorizontal size={12} />
                  Chỉnh khung giờ tiết học ({(periodSchedule || selectedProfile.periodSchedule).system === 'shift-split' ? 'theo kíp Sáng/Chiều' : (periodSchedule || selectedProfile.periodSchedule).system === 'slot' ? 'theo Slot' : 'tiết liên tục'})
                </button>

                {periodEditorOpen && (
                  <div className="p-3 rounded-xl border border-[var(--border)] bg-[var(--background)] grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                    <label className="space-y-1">
                      <span className="text-[11px] text-[var(--muted-foreground)] block">Kiểu đánh tiết</span>
                      <select
                        value={(periodSchedule || selectedProfile.periodSchedule).system}
                        onChange={(e) => regenerateSchedule(e.target.value as PeriodSystem, morningStart, afternoonStart, periodMin)}
                        className="field h-8 text-xs px-2"
                      >
                        <option value="continuous">Liên tục (1–12)</option>
                        <option value="shift-split">Theo buổi (1–6)</option>
                        <option value="slot">Theo Ca / Slot</option>
                      </select>
                    </label>
                    <label className="space-y-1">
                      <span className="text-[11px] text-[var(--muted-foreground)] block">Bắt đầu sáng</span>
                      <input
                        type="time"
                        value={morningStart}
                        onChange={(e) => {
                          setMorningStart(e.target.value);
                          regenerateSchedule((periodSchedule || selectedProfile.periodSchedule).system, e.target.value, afternoonStart, periodMin);
                        }}
                        className="field h-8 text-xs px-2"
                      />
                    </label>
                    <label className="space-y-1">
                      <span className="text-[11px] text-[var(--muted-foreground)] block">Bắt đầu chiều</span>
                      <input
                        type="time"
                        value={afternoonStart}
                        onChange={(e) => {
                          setAfternoonStart(e.target.value);
                          regenerateSchedule((periodSchedule || selectedProfile.periodSchedule).system, morningStart, e.target.value, periodMin);
                        }}
                        className="field h-8 text-xs px-2"
                      />
                    </label>
                    <label className="space-y-1">
                      <span className="text-[11px] text-[var(--muted-foreground)] block">Phút / tiết</span>
                      <input
                        type="number"
                        min={35}
                        max={180}
                        value={periodMin}
                        onChange={(e) => {
                          const v = Number(e.target.value) || 50;
                          setPeriodMin(v);
                          regenerateSchedule((periodSchedule || selectedProfile.periodSchedule).system, morningStart, afternoonStart, v);
                        }}
                        className="field h-8 text-xs px-2 tabular-nums"
                      />
                    </label>
                  </div>
                )}
              </section>

              {/* Section 3: Column Mapping */}
              <section className="space-y-2.5 pt-3 border-t border-[var(--border)]">
                <div className="font-semibold text-[var(--foreground)]">3. Ánh xạ cột (bắt buộc)</div>
                <div className="grid sm:grid-cols-2 gap-2">{REQUIRED_FIELDS.map(renderMappingRow)}</div>

                <button
                  type="button"
                  onClick={() => setOptionalOpen((v) => !v)}
                  className="inline-flex items-center gap-1.5 text-[11px] font-medium text-[var(--muted-foreground)] hover:text-[var(--foreground)] cursor-pointer pt-1"
                >
                  <span>Cột tùy chọn (Phòng, Tuần, Ngày BĐ/KT, Tổ TH, Giảng viên…)</span>
                  <ChevronDown size={13} className={`transition-transform ${optionalOpen ? 'rotate-180' : ''}`} />
                </button>
                {optionalOpen && (
                  <div className="grid sm:grid-cols-2 gap-2">{OPTIONAL_FIELDS.map(renderMappingRow)}</div>
                )}
              </section>

              {/* Section 4: Live preview & diagnostics */}
              <section className="space-y-2.5 pt-3 border-t border-[var(--border)]">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-semibold text-[var(--foreground)]">4. Xem trước &amp; chẩn đoán trực tiếp</span>
                  {liveParse && (
                    <div className="flex flex-wrap items-center gap-1.5 tabular-nums">
                      <span className={`chip ${liveParse.diagnostics.parsedCourses > 0 ? 'chip-success' : 'chip-error'}`}>
                        {liveParse.diagnostics.parsedCourses} môn
                      </span>
                      <span className="chip chip-neutral">{liveParse.diagnostics.parsedUnits} lớp</span>
                      <span className="chip chip-neutral">{liveParse.diagnostics.parsedSessions} buổi</span>
                      {liveParse.diagnostics.skippedBadTime > 0 && (
                        <button
                          type="button"
                          onClick={() => setShowSampleErrors((v) => !v)}
                          className="chip chip-warning cursor-pointer"
                        >
                          {liveParse.diagnostics.skippedBadTime} lỗi giờ
                        </button>
                      )}
                    </div>
                  )}
                </div>

                {showSampleErrors && liveParse && liveParse.diagnostics.sampleErrors.length > 0 && (
                  <div className="p-2.5 rounded-lg border border-[var(--warning)]/40 bg-[var(--warning-soft)] text-[11px] space-y-1">
                    {liveParse.diagnostics.sampleErrors.map((err, i) => (
                      <div key={i} className="truncate tabular-nums">
                        <b>Dòng {err.row}</b> ({err.reason}): {err.preview}
                      </div>
                    ))}
                  </div>
                )}

                {previewCourses.length > 0 ? (
                  <div className="rounded-lg border border-[var(--border)] divide-y divide-[var(--border)] overflow-hidden">
                    {previewCourses.map((c) => {
                      const u = liveParse?.dataset.courses[c.code]?.mainUnits[0];
                      const s = u?.sessions[0];
                      return (
                        <div key={c.code} className="px-3 py-2 flex items-center justify-between gap-2 bg-[var(--background)]">
                          <div className="min-w-0 truncate">
                            <b className="text-[var(--foreground)]">{c.code}</b> {c.name}
                            {s && (
                              <span className="text-[var(--muted-foreground)] tabular-nums">
                                {' '}· {dayShort(s.day)} {formatMinutes(s.startMin)}–{formatMinutes(s.endMin)}
                                {s.room ? ` (${s.room})` : ''}
                              </span>
                            )}
                          </div>
                          <span className="text-[11px] text-[var(--muted-foreground)] shrink-0 tabular-nums">{c.mainCount} lớp</span>
                        </div>
                      );
                    })}
                  </div>
                ) : (
                  <div className="p-3 rounded-lg bg-[var(--error-soft)] text-[var(--error)]">
                    Chưa đọc được lớp học nào. Hãy kiểm tra lại cột Mã học phần, Mã lớp/Nhóm, Thứ và Khung giờ/Tiết học.
                  </div>
                )}

                <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                  <label className="flex items-center gap-2 text-[11px] text-[var(--muted-foreground)] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={saveProfileChecked}
                      onChange={(e) => setSaveProfileChecked(e.target.checked)}
                      className="accent-[var(--primary)]"
                    />
                    Lưu cấu hình cho trường này (lần sau tự nhận diện)
                  </label>
                  <button
                    type="button"
                    onClick={handleExportProfileJson}
                    className="text-[11px] font-medium text-[var(--link)] hover:underline cursor-pointer"
                  >
                    Xuất cấu hình (.json)
                  </button>
                </div>
              </section>

              {error && <p className="text-[var(--error)] m-0">{error}</p>}
            </div>
          )}
        </div>

        {/* Sticky footer for confirm & wizard */}
        {(mode === 'confirm' || mode === 'wizard') && (
          <div className="px-5 py-3 border-t border-[var(--border)] bg-[var(--background)]/70 flex flex-wrap items-center justify-between gap-2">
            {mode === 'confirm' ? (
              <button
                type="button"
                onClick={() => setMode('wizard')}
                className="btn btn-secondary h-9 px-3 text-xs"
              >
                <SlidersHorizontal size={14} />
                Chỉnh cột / Khung giờ
              </button>
            ) : (
              <button type="button" onClick={resetToHome} className="btn btn-ghost h-9 px-3 text-xs">
                Hủy
              </button>
            )}
            <button
              type="button"
              disabled={!liveParse || liveParse.dataset.courseList.length === 0}
              onClick={handleCommitImport}
              className="btn btn-primary h-9 px-4 text-xs ml-auto"
              style={{ backgroundColor: activeColorHex }}
            >
              {mode === 'confirm'
                ? 'Nạp ngay'
                : `Nạp thời khóa biểu (${liveParse?.dataset.courseList.length ?? 0} môn)`}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
