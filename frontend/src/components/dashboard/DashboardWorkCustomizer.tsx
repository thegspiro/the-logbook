import { useState } from 'react';
import { ChevronDown, ChevronUp } from 'lucide-react';
import type { WorkAreaId, WorkAreaPreference } from '../../services/communicationsServices';
import { WORK_AREAS } from './workAreas';

interface DashboardWorkCustomizerProps {
  areas: WorkAreaPreference[];
  /** Whether the member has a saved choice to give up. */
  personal: boolean;
  isSaving: boolean;
  onSave: (areas: WorkAreaPreference[]) => void;
  onReset: () => void;
  onClose: () => void;
}

/**
 * Show, hide and reorder the areas of "Your work".
 *
 * Edits a draft and writes nothing until Save. Only areas the member may have
 * are listed, and hiding one is a preference: it takes away no access.
 */
export default function DashboardWorkCustomizer({
  areas,
  personal,
  isSaving,
  onSave,
  onReset,
  onClose,
}: DashboardWorkCustomizerProps) {
  const [draft, setDraft] = useState(areas);

  const move = (index: number, direction: -1 | 1) =>
    setDraft((current) => {
      const moving = current[index];
      const neighbour = current[index + direction];
      if (!moving || !neighbour) return current;
      const next = [...current];
      next[index] = neighbour;
      next[index + direction] = moving;
      return next;
    });

  const toggle = (id: WorkAreaId) =>
    setDraft((current) => current.map((area) => (area.id === id ? { ...area, visible: !area.visible } : area)));

  return (
    <div
      id="work-customizer"
      role="group"
      aria-labelledby="work-customize-title"
      className="border-theme-surface-border space-y-3 border-b p-4 sm:px-5"
    >
      <div>
        <h3 id="work-customize-title" className="text-theme-text-primary text-sm font-semibold">
          Choose what you see first
        </h3>
        <p className="text-theme-text-secondary mt-1 text-sm">
          Only you see this choice. Urgent items always come first.
        </p>
      </div>
      <ul className="divide-theme-surface-border divide-y">
        {draft.map((area, index) => {
          const { label, icon: Icon, tint } = WORK_AREAS[area.id];
          return (
            <li key={area.id} className="flex items-center gap-2 py-1.5">
              <label className="flex min-h-11 min-w-0 flex-1 items-center gap-3">
                <input
                  type="checkbox"
                  className="form-checkbox"
                  checked={area.visible}
                  onChange={() => toggle(area.id)}
                  aria-label={`Show ${label}`}
                />
                <span className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg ${tint}`}>
                  <Icon className="h-4 w-4" aria-hidden="true" />
                </span>
                <span className="text-theme-text-primary text-sm">{label}</span>
              </label>
              <button
                type="button"
                className="btn-icon"
                onClick={() => move(index, -1)}
                disabled={index === 0}
                aria-label={`Move ${label} up`}
              >
                <ChevronUp className="h-4 w-4" aria-hidden="true" />
              </button>
              <button
                type="button"
                className="btn-icon"
                onClick={() => move(index, 1)}
                disabled={index === draft.length - 1}
                aria-label={`Move ${label} down`}
              >
                <ChevronDown className="h-4 w-4" aria-hidden="true" />
              </button>
            </li>
          );
        })}
      </ul>
      <div className="flex flex-wrap gap-2">
        <button type="button" className="btn-primary btn-md" disabled={isSaving} onClick={() => onSave(draft)}>
          Save
        </button>
        {personal && (
          <button type="button" className="btn-secondary btn-md" disabled={isSaving} onClick={onReset}>
            Use the order for my positions
          </button>
        )}
        <button type="button" className="btn-secondary btn-md" onClick={onClose}>
          Close
        </button>
      </div>
    </div>
  );
}
