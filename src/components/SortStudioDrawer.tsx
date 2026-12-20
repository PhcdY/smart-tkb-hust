import { useState } from 'react';
import { useSchedulerStore } from '../store/useSchedulerStore';
import { SORT_CRITERIA, SORT_PRESETS } from '../core/scoring/scoreEngine';
import type { SortCriterionKey } from '../core/types';

interface SortStudioDrawerProps {
  initialTab?: 'presets' | 'priority' | 'weights';
  onApplied?: () => void;
}

export function SortStudioDrawer({ initialTab = 'presets', onApplied }: SortStudioDrawerProps) {
  const sortMode = useSchedulerStore((s) => s.sortMode);
  const activePresetId = useSchedulerStore((s) => s.activePresetId);
  const weights = useSchedulerStore((s) => s.weights);
  const priority = useSchedulerStore((s) => s.priority);
  const customPresets = useSchedulerStore((s) => s.customPresets);
  const applyPreset = useSchedulerStore((s) => s.applyPreset);
  const setWeights = useSchedulerStore((s) => s.setWeights);
  const setPriority = useSchedulerStore((s) => s.setPriority);
  const saveCustomPreset = useSchedulerStore((s) => s.saveCustomPreset);
  const resetWeights = useSchedulerStore((s) => s.resetWeights);

  const [tab, setTab] = useState<'presets' | 'priority' | 'weights'>(initialTab);
  const [prioDraft, setPrioDraft] = useState<[SortCriterionKey, SortCriterionKey, SortCriterionKey]>(priority);

  const allPresets = [...SORT_PRESETS, ...customPresets];

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-3 p-1 rounded-lg border border-[var(--border)] bg-[var(--background)] gap-1">
        {([
          ['presets', 'Mẫu sẵn'],
          ['priority', 'Ưu tiên 1-2-3'],
          ['weights', 'Trọng số'],
        ] as const).map(([key, label]) => (
          <button
            key={key}
            type="button"
            onClick={() => setTab(key)}
            className={`py-1.5 rounded-md cursor-pointer ${
              tab === key ? 'bg-[var(--card)] font-medium shadow-sm' : 'text-[var(--muted-foreground)]'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {tab === 'presets' && (
        <div className="grid grid-cols-1 gap-1.5">
          {allPresets.map((p) => {
            const active = sortMode === 'presets' && activePresetId === p.id;
            return (
              <button
                key={p.id}
                type="button"
                onClick={() => applyPreset(p.id)}
                className={`text-left px-3 py-2.5 rounded-lg border cursor-pointer transition font-medium ${
                  active
                    ? 'border-[var(--primary)] bg-[var(--secondary)] text-[var(--foreground)]'
                    : 'border-[var(--border)] bg-[var(--background)] hover:bg-[var(--secondary)]/60'
                }`}
              >
                {p.label}
              </button>
            );
          })}
        </div>
      )}

      {tab === 'priority' && (
        <div className="space-y-3">
          {[0, 1, 2].map((i) => (
            <label key={i} className="block space-y-1">
              <span className="font-medium">#{i + 1}</span>
              <select
                value={prioDraft[i]}
                onChange={(e) => {
                  const next: [SortCriterionKey, SortCriterionKey, SortCriterionKey] = [...prioDraft];
                  next[i] = e.target.value as SortCriterionKey;
                  setPrioDraft(next);
                }}
                className="field"
              >
                {SORT_CRITERIA.map((c) => (
                  <option key={c.key} value={c.key}>
                    {c.label}
                  </option>
                ))}
              </select>
            </label>
          ))}
          <button
            type="button"
            onClick={() => {
              setPriority(prioDraft);
              onApplied?.();
            }}
            className="btn btn-primary w-full mt-2"
          >
            Áp dụng
          </button>
        </div>
      )}

      {tab === 'weights' && (
        <div className="space-y-3">
          <div className="space-y-3">
            {SORT_CRITERIA.map((c) => (
              <label key={c.key} className="block space-y-1">
                <div className="flex justify-between gap-2">
                  <span>{c.label}</span>
                  <span className="font-mono text-[var(--muted-foreground)] tabular-nums">{weights[c.key]}%</span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={100}
                  value={weights[c.key]}
                  onChange={(e) => setWeights({ [c.key]: Number(e.target.value) })}
                  className="w-full accent-[var(--primary)]"
                />
              </label>
            ))}
          </div>
          <div className="flex gap-2 pt-2">
            <button
              type="button"
              onClick={resetWeights}
              className="btn btn-secondary flex-1"
            >
              Đặt lại
            </button>
            <button
              type="button"
              onClick={() => {
                saveCustomPreset();
                setTab('presets');
              }}
              className="btn btn-primary flex-1"
            >
              Lưu mẫu
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
