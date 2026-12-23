/**
 * Adopt requirements from a standard (owner decision 2026-12-14).
 *
 * NFPA 1582 ships as the base library and each department chooses the
 * components it uses, and which of them decide whether a member is cleared
 * for duty. Each chosen component becomes an ordinary requirement the
 * department can then edit. A component already adopted is shown as such and
 * cannot be chosen again; the server skips it anyway.
 */

import React, { useEffect, useMemo, useState } from 'react';
import { Loader2, X } from 'lucide-react';
import toast from 'react-hot-toast';
import { useDialog } from '../../../hooks/useDialog';
import { useDiscardGuard } from '../../../hooks/useDiscardGuard';
import { getErrorMessage } from '../../../utils/errorHandling';
import { medicalScreeningService } from '../services/api';
import { SCREENING_TYPE_LABELS } from '../types';
import type { ScreeningStandard } from '../types';

interface AdoptStandardDialogProps {
  onAdopted: () => void;
  onClose: () => void;
}

interface Choice {
  chosen: boolean;
  requiredForDuty: boolean;
}

const checkboxClass =
  'border-theme-surface-border bg-theme-surface-hover focus:ring-theme-focus-ring rounded-sm text-red-700 dark:text-red-500';

export const AdoptStandardDialog: React.FC<AdoptStandardDialogProps> = ({ onAdopted, onClose }) => {
  const [standards, setStandards] = useState<ScreeningStandard[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [standardKey, setStandardKey] = useState('');
  const [choices, setChoices] = useState<Record<string, Choice>>({});
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  const isDirty = Object.values(choices).some((c) => c.chosen);
  const requestClose = useDiscardGuard({ isDirty: isDirty && !saving, onClose });
  const dialogRef = useDialog<HTMLDivElement>({ onClose: requestClose });

  useEffect(() => {
    let cancelled = false;
    medicalScreeningService
      .listStandards()
      .then((list) => {
        if (cancelled) return;
        setStandards(list);
        setStandardKey(list[0]?.key ?? '');
      })
      .catch((err: unknown) => {
        if (!cancelled) setLoadError(getErrorMessage(err, 'Could not load the standards'));
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const standard = useMemo(() => standards?.find((s) => s.key === standardKey) ?? null, [standards, standardKey]);
  const available = standard?.components.filter((c) => !c.adopted_requirement_id) ?? [];
  const chosenKeys = available.filter((c) => choices[c.key]?.chosen).map((c) => c.key);

  const update = (key: string, patch: Partial<Choice>) =>
    setChoices((prev) => {
      const current = prev[key] ?? { chosen: false, requiredForDuty: false };
      return { ...prev, [key]: { ...current, ...patch } };
    });

  const chooseAll = (chosen: boolean) =>
    setChoices((prev) => {
      const next = { ...prev };
      for (const component of available) {
        next[component.key] = { requiredForDuty: prev[component.key]?.requiredForDuty ?? false, chosen };
      }
      return next;
    });

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!standard || chosenKeys.length === 0 || saving) return;
    setSaving(true);
    setSaveError(null);
    try {
      const result = await medicalScreeningService.adoptStandard(standard.key, {
        components: chosenKeys.map((key) => ({
          key,
          required_for_duty: choices[key]?.requiredForDuty ?? false,
        })),
      });
      const added = result.created.length;
      toast.success(`Added ${added} requirement${added === 1 ? '' : 's'} from ${standard.reference}`);
      onAdopted();
      onClose();
    } catch (err: unknown) {
      setSaveError(getErrorMessage(err, 'Could not add the requirements'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="modal-overlay z-50 flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="adopt-standard-title"
    >
      <div ref={dialogRef} className="modal-panel modal-body w-full max-w-2xl">
        <div className="border-theme-surface-border flex items-center justify-between border-b p-6">
          <h2 id="adopt-standard-title" className="text-theme-text-primary text-lg font-bold">
            Start from a standard
          </h2>
          <button
            type="button"
            onClick={requestClose}
            className="text-theme-text-muted hover:text-theme-text-primary touch-target-phone"
            aria-label="Close"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {loadError ? (
          <p role="alert" className="alert-danger text-theme-text-primary m-6 text-sm">
            {loadError}
          </p>
        ) : !standards ? (
          <div className="flex justify-center p-10" role="status" aria-live="polite">
            <Loader2 className="text-theme-text-muted h-6 w-6 animate-spin" aria-label="Loading standards" />
          </div>
        ) : !standard ? (
          <p className="text-theme-text-muted p-6 text-sm">No standards are available.</p>
        ) : (
          <form onSubmit={(e) => void handleSubmit(e)} noValidate className="space-y-4 p-6">
            {standards.length > 1 && (
              <div>
                <label htmlFor="adopt-standard-select" className="form-label">
                  Standard
                </label>
                <select
                  id="adopt-standard-select"
                  value={standardKey}
                  onChange={(e) => {
                    setStandardKey(e.target.value);
                    setChoices({});
                  }}
                  className="form-input"
                >
                  {standards.map((s) => (
                    <option key={s.key} value={s.key}>
                      {s.name}
                    </option>
                  ))}
                </select>
              </div>
            )}

            <div>
              <p className="text-theme-text-primary text-sm font-medium">{standard.name}</p>
              <p className="text-theme-text-muted mt-1 text-xs">{standard.note}</p>
              <p className="text-theme-text-muted mt-1 text-xs">
                Each component you choose becomes a requirement you can edit afterwards. A state standard with more
                requirements is added with Add Requirement, naming the state code in its Standard field.
              </p>
            </div>

            {available.length > 0 && (
              <div className="flex flex-wrap gap-2">
                <button type="button" className="btn-secondary text-sm" onClick={() => chooseAll(true)}>
                  Choose all
                </button>
                <button type="button" className="btn-secondary text-sm" onClick={() => chooseAll(false)}>
                  Clear
                </button>
              </div>
            )}

            <fieldset>
              <legend className="sr-only">Components of {standard.name}</legend>
              <ul className="divide-theme-surface-border border-theme-surface-border divide-y rounded-lg border">
                {standard.components.map((component) => {
                  const adopted = Boolean(component.adopted_requirement_id);
                  const choice = choices[component.key];
                  const pickId = `adopt-${component.key}`;
                  const dutyId = `adopt-duty-${component.key}`;
                  return (
                    <li key={component.key} className="flex flex-wrap items-start justify-between gap-3 p-3">
                      <label htmlFor={pickId} className="flex min-w-0 flex-1 basis-60 items-start gap-3">
                        <input
                          id={pickId}
                          type="checkbox"
                          disabled={adopted}
                          checked={adopted || Boolean(choice?.chosen)}
                          onChange={(e) => update(component.key, { chosen: e.target.checked })}
                          className={`${checkboxClass} mt-0.5`}
                        />
                        <span className="min-w-0">
                          <span className="text-theme-text-primary block text-sm">{component.name}</span>
                          <span className="text-theme-text-muted block text-xs">
                            {SCREENING_TYPE_LABELS[component.screening_type] ?? component.screening_type}
                            {component.frequency_months
                              ? ` — every ${component.frequency_months} month${component.frequency_months === 1 ? '' : 's'}`
                              : ''}
                            {adopted ? ' — already added' : ''}
                          </span>
                          {component.description && (
                            <span className="text-theme-text-muted block text-xs">{component.description}</span>
                          )}
                        </span>
                      </label>
                      {!adopted && (
                        <label
                          htmlFor={dutyId}
                          className="text-theme-text-secondary flex items-center gap-2 pl-7 text-xs sm:pl-0"
                        >
                          <input
                            id={dutyId}
                            type="checkbox"
                            disabled={!choice?.chosen}
                            checked={Boolean(choice?.chosen && choice.requiredForDuty)}
                            onChange={(e) => update(component.key, { requiredForDuty: e.target.checked })}
                            aria-label={`Required for duty: ${component.name}`}
                            className={checkboxClass}
                          />
                          Required for duty
                        </label>
                      )}
                    </li>
                  );
                })}
              </ul>
            </fieldset>

            {available.length === 0 && (
              <p className="text-theme-text-muted text-sm">Every component of this standard is already added.</p>
            )}

            {saveError && (
              <p role="alert" className="alert-danger text-theme-text-primary text-sm">
                {saveError}
              </p>
            )}

            <div className="border-theme-surface-border flex justify-end gap-3 border-t pt-4">
              <button
                type="button"
                onClick={requestClose}
                className="text-theme-text-secondary hover:text-theme-text-primary touch:min-h-11 rounded-lg px-4 py-2 text-sm transition-colors"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving || chosenKeys.length === 0}
                className="btn-primary text-sm font-medium disabled:opacity-50"
              >
                {saving ? 'Adding...' : `Add ${chosenKeys.length} requirement${chosenKeys.length === 1 ? '' : 's'}`}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
};
