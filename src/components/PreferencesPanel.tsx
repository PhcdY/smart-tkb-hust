import { useMemo, useState } from 'react';
import { Check, ChevronDown, X } from 'lucide-react';
import { useSchedulerStore } from '../store/useSchedulerStore';
import {
  SORT_PRESETS,
  WEIGHT_LEVELS,
  getSortCriteria,
  levelOf,
  type SortCriterionDef,
} from '../core/scoring/scoreEngine';
import { getDatasetSchoolMeta } from '../core/schoolMeta';
import { hasSoftMatrixCells } from '../core/timeSlots';
import type { SortCriterionKey } from '../core/types';

function weightsMatch(
  criteria: SortCriterionDef[],
  a: Record<SortCriterionKey, number>,
  b: Record<SortCriterionKey, number>
): boolean {
  return criteria.every((c) => levelOf(a[c.key] ?? 0) === levelOf(b[c.key] ?? 0));
}

export function PreferencesPanelBody() {
  const dataset = useSchedulerStore((s) => s.dataset);
  const results = useSchedulerStore((s) => s.results);
  const currentIdx = useSchedulerStore((s) => s.currentIdx);
  const constraints = useSchedulerStore((s) => s.constraints);
  const weights = useSchedulerStore((s) => s.weights);
  const activePresetId = useSchedulerStore((s) => s.activePresetId);
  const customPresets = useSchedulerStore((s) => s.customPresets);
  const applyPreset = useSchedulerStore((s) => s.applyPreset);
  const setWeights = useSchedulerStore((s) => s.setWeights);
  const deleteCustomPreset = useSchedulerStore((s) => s.deleteCustomPreset);
  const setStep = useSchedulerStore((s) => s.setStep);

  const sortCriteria = useMemo(() => getSortCriteria(getDatasetSchoolMeta(dataset)), [dataset]);
  const currentSchedule = results[currentIdx] || null;
  const allPresets = [...SORT_PRESETS, ...customPresets];
  const exactPreset = allPresets.find((p) => weightsMatch(sortCriteria, weights, p.weights)) || null;
  const basePreset = activePresetId ? allPresets.find((p) => p.id === activePresetId) : null;

  const hasFriends = constraints.friendClassIds.length > 0;
  const hasSoftMatrix = hasSoftMatrixCells(constraints.timeMatrix);

  const otherCriteria = sortCriteria.filter((c) => c.group === 'other' && (c.key !== 'friendMatch' || hasFriends));
  const otherHasImportant = otherCriteria.some((c) => levelOf(weights[c.key] ?? 0) >= 65);
  const [otherOpen, setOtherOpen] = useState(otherHasImportant);

  const timeCriteria = sortCriteria.filter((c) => c.group === 'time');
  const healthCriteria = sortCriteria.filter((c) => c.group === 'health');

  const renderRow = (c: SortCriterionDef) => {
    const currentLevel = levelOf(weights[c.key] ?? 0);
    const measureText = currentSchedule ? c.measure(currentSchedule.metrics, constraints) : '';

    return (
      <div key={c.key} className="py-3 border-b border-[var(--border)] last:border-b-0 space-y-2">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <div className="text-sm font-semibold leading-snug">{c.label}</div>
            <div className="text-xs text-[var(--muted-foreground)] leading-snug">{c.desc}</div>
          </div>
          {currentSchedule && (
            <div className="text-right shrink-0 max-w-[160px]">
              <span className="text-xs text-[var(--muted-foreground)] block leading-snug">
                {measureText}
              </span>
              {c.key === 'timeMatrix' && !hasSoftMatrix && (
                <button
                  type="button"
                  onClick={() => setStep(1)}
                  className="text-xs text-[var(--link)] hover:underline cursor-pointer font-medium"
                >
                  Tô ở Bước 1
                </button>
              )}
            </div>
          )}
        </div>
        <div role="group" aria-label={`Mức độ cho ${c.label}`} className="segmented">
          {WEIGHT_LEVELS.map((lvl) => (
            <button
              key={lvl.value}
              type="button"
              aria-pressed={currentLevel === lvl.value}
              onClick={() => setWeights({ [c.key]: lvl.value })}
              className="text-[12px] h-8 px-1"
            >
              {lvl.label}
            </button>
          ))}
        </div>
      </div>
    );
  };

  return (
    <div className="space-y-5">
      {/* Quick presets */}
      <div>
        <div className="flex items-baseline justify-between gap-2 mb-2">
          <span className="text-xs font-semibold uppercase tracking-wide text-[var(--muted-foreground)]">
            Bắt đầu nhanh
          </span>
          {!exactPreset && (
            <span className="text-xs text-[var(--muted-foreground)]">
              {basePreset ? `Tùy chỉnh (từ ${basePreset.label})` : 'Tùy chỉnh'}
            </span>
          )}
        </div>
        <div className="flex flex-wrap gap-1.5">
          {allPresets.map((p) => {
            const isActive = exactPreset?.id === p.id;
            return (
              <div
                key={p.id}
                className={`inline-flex items-center rounded-full border transition ${
                  isActive
                    ? 'border-[var(--primary)] bg-[var(--primary-soft)] text-[var(--primary)] font-semibold'
                    : 'border-[var(--border-strong)] bg-[var(--card)] hover:bg-[var(--secondary)]'
                }`}
              >
                <button
                  type="button"
                  onClick={() => applyPreset(p.id)}
                  aria-pressed={isActive}
                  className={`h-8 pl-3 ${p.isCustom ? 'pr-1.5' : 'pr-3'} text-[13px] flex items-center gap-1 cursor-pointer whitespace-nowrap`}
                >
                  {isActive && <Check size={13} strokeWidth={2.5} aria-hidden="true" />}
                  {p.label}
                </button>
                {p.isCustom && (
                  <button
                    type="button"
                    onClick={() => deleteCustomPreset(p.id)}
                    aria-label={`Xóa mẫu ${p.label}`}
                    title={`Xóa mẫu ${p.label}`}
                    className="w-6 h-6 mr-1 rounded-full grid place-items-center text-[var(--muted-foreground)] hover:bg-black/10 cursor-pointer"
                  >
                    <X size={12} />
                  </button>
                )}
              </div>
            );
          })}
        </div>
      </div>

      {/* Group 1: Time */}
      <section>
        <h3 className="m-0 mb-1 text-xs font-semibold uppercase tracking-wide text-[var(--muted-foreground)]">
          Giờ giấc
        </h3>
        <div>{timeCriteria.map(renderRow)}</div>
      </section>

      {/* Group 2: Health & Commute */}
      <section>
        <h3 className="m-0 mb-1 text-xs font-semibold uppercase tracking-wide text-[var(--muted-foreground)]">
          Sức khỏe · Đi lại
        </h3>
        <div>{healthCriteria.map(renderRow)}</div>
      </section>

      {/* Group 3: Other (collapsed by default unless >= Quan trọng) */}
      <section className="border-t border-[var(--border)] pt-3">
        <button
          type="button"
          onClick={() => setOtherOpen((v) => !v)}
          aria-expanded={otherOpen}
          className="w-full flex items-center justify-between gap-2 text-left text-xs font-semibold uppercase tracking-wide text-[var(--muted-foreground)] hover:text-[var(--foreground)] cursor-pointer py-1"
        >
          <span>Tiêu chí khác ({otherCriteria.length})</span>
          <ChevronDown size={16} className={`transition-transform ${otherOpen ? 'rotate-180' : ''}`} />
        </button>
        {otherOpen && <div className="mt-1">{otherCriteria.map(renderRow)}</div>}
      </section>
    </div>
  );
}

export function PreferencesPanelFooter() {
  const results = useSchedulerStore((s) => s.results);
  const customPresets = useSchedulerStore((s) => s.customPresets);
  const saveCustomPreset = useSchedulerStore((s) => s.saveCustomPreset);
  const resetWeights = useSchedulerStore((s) => s.resetWeights);

  const [saving, setSaving] = useState(false);
  const [nameDraft, setNameDraft] = useState('');
  const best = results[0];

  const handleSave = () => {
    const label = nameDraft.trim() || `Mẫu của tôi ${customPresets.length + 1}`;
    saveCustomPreset(label);
    setSaving(false);
    setNameDraft('');
  };

  return (
    <div className="space-y-2.5 text-sm">
      {best && (
        <div className="text-[13px] text-[var(--muted-foreground)] tabular-nums">
          Đứng đầu: <b className="text-[var(--foreground)]">Phương án 1</b> · {best.score} điểm
        </div>
      )}
      {saving ? (
        <div className="flex gap-2">
          <input
            type="text"
            value={nameDraft}
            onChange={(e) => setNameDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') handleSave();
              if (e.key === 'Escape') setSaving(false);
            }}
            placeholder={`Mẫu của tôi ${customPresets.length + 1}`}
            autoFocus
            className="field flex-1 min-w-0 h-9"
          />
          <button type="button" onClick={handleSave} className="btn btn-primary h-9 px-3">
            Lưu
          </button>
          <button type="button" onClick={() => setSaving(false)} className="btn btn-ghost h-9 px-2">
            Hủy
          </button>
        </div>
      ) : (
        <div className="flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => {
              setNameDraft(`Mẫu của tôi ${customPresets.length + 1}`);
              setSaving(true);
            }}
            className="btn btn-secondary h-9 flex-1"
          >
            Lưu thành mẫu của tôi
          </button>
          <button type="button" onClick={resetWeights} className="btn btn-ghost h-9">
            Đặt lại
          </button>
        </div>
      )}
    </div>
  );
}
