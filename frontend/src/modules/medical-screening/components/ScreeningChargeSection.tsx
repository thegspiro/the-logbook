/**
 * Visit cost on a screening record (owner decisions 2026-12-16 to 2026-12-18).
 *
 * Shown on a saved record that says a visit took place. The visit's price was
 * taken from its requirement when the visit was recorded; the screening
 * officer can set a different figure for this one visit and say whether the
 * department or the member paid the clinic. Saved on its own, apart from the
 * record: a cost is not part of the medical record, and finance reads it.
 */

import React, { useEffect, useState } from 'react';
import { FormField } from '../../../components/ux/FormField';
import { formatCurrency } from '../../../utils/currencyFormatting';
import { getErrorMessage } from '../../../utils/errorHandling';
import { medicalScreeningService } from '../services/api';
import { CHARGE_PAYER_LABELS, ScreeningChargePayer, type ScreeningCharge } from '../types';
import { parseCost } from '../utils/screeningCost';

interface ScreeningChargeSectionProps {
  recordId: string;
  /** Told whether the cost or payer differs from what is saved. */
  onDirtyChange?: ((dirty: boolean) => void) | undefined;
}

const PAYERS: ScreeningChargePayer[] = [ScreeningChargePayer.DEPARTMENT, ScreeningChargePayer.MEMBER];

export const ScreeningChargeSection: React.FC<ScreeningChargeSectionProps> = ({ recordId, onDirtyChange }) => {
  const [charge, setCharge] = useState<ScreeningCharge | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [override, setOverride] = useState('');
  const [paidBy, setPaidBy] = useState<ScreeningChargePayer>(ScreeningChargePayer.DEPARTMENT);
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [isSaving, setIsSaving] = useState(false);

  const show = (next: ScreeningCharge | null) => {
    setCharge(next);
    setOverride(next?.cost_override ?? '');
    setPaidBy(next?.paid_by ?? ScreeningChargePayer.DEPARTMENT);
  };

  useEffect(() => {
    let cancelled = false;
    medicalScreeningService
      .getRecordCharge(recordId)
      .then((loadedCharge) => {
        if (cancelled) return;
        show(loadedCharge);
        setLoaded(true);
      })
      .catch((err: unknown) => {
        if (!cancelled) setLoadError(getErrorMessage(err, "Could not load this visit's cost"));
      });
    return () => {
      cancelled = true;
    };
  }, [recordId]);

  const dirty =
    loaded &&
    (override.trim() !== (charge?.cost_override ?? '') ||
      paidBy !== (charge?.paid_by ?? ScreeningChargePayer.DEPARTMENT));
  useEffect(() => {
    onDirtyChange?.(dirty);
  }, [dirty, onDirtyChange]);

  const save = async () => {
    const parsed = parseCost(override, "This visit's cost");
    if ('error' in parsed) {
      setFieldError(parsed.error);
      return;
    }
    setFieldError(null);
    setSaveError(null);
    setSaved(false);
    setIsSaving(true);
    try {
      // Both fields every time: a blank box is an explicit null, which returns
      // the visit to its price (CLAUDE.md pitfall #1, update half).
      show(
        await medicalScreeningService.updateRecordCharge(recordId, { cost_override: parsed.value, paid_by: paidBy })
      );
      setSaved(true);
    } catch (err: unknown) {
      setSaveError(getErrorMessage(err, "Could not save this visit's cost"));
    } finally {
      setIsSaving(false);
    }
  };

  if (loadError) {
    return (
      <p role="alert" className="text-sm text-red-800 dark:text-red-300">
        {loadError}
      </p>
    );
  }
  if (!loaded) return <p className="text-theme-text-muted text-sm">Loading this visit&apos;s cost…</p>;

  const price = charge?.standard_cost;
  return (
    <fieldset className="border-theme-surface-border space-y-3 rounded-lg border p-4">
      <legend className="text-theme-text-primary px-1 text-sm font-semibold">Visit cost</legend>
      <p className="text-theme-text-secondary text-sm">
        {charge
          ? price != null
            ? `Priced at ${formatCurrency(price)} when the visit was recorded.`
            : 'Nothing priced this visit when it was recorded.'
          : 'Not recorded yet. Saving takes the price from the linked requirement.'}{' '}
        Finance counts this cost in its screening forecast. It never sees the result.
      </p>
      <FormField
        label="This visit's cost"
        optional
        hint="Leave blank to use the price."
        error={fieldError}
        id="rec-charge-override"
      >
        {(field) => (
          <input
            {...field}
            type="text"
            inputMode="decimal"
            autoComplete="off"
            // Held while a save is in flight: its answer replaces both fields.
            disabled={isSaving}
            value={override}
            onChange={(e) => {
              setOverride(e.target.value);
              setFieldError(null);
              setSaved(false);
            }}
            onKeyDown={(e) => {
              // The section sits inside the record's form; Enter here saves
              // the cost, not the record.
              if (e.key === 'Enter') {
                e.preventDefault();
                void save();
              }
            }}
            placeholder={price != null ? formatCurrency(price) : 'e.g., 125.00'}
            className="form-input"
          />
        )}
      </FormField>
      <FormField label="Who paid the clinic" id="rec-charge-payer">
        {(field) => (
          <select
            {...field}
            value={paidBy}
            disabled={isSaving}
            onChange={(e) => {
              setPaidBy(e.target.value as ScreeningChargePayer);
              setSaved(false);
            }}
            className="form-input"
          >
            {PAYERS.map((payer) => (
              <option key={payer} value={payer}>
                {CHARGE_PAYER_LABELS[payer]}
              </option>
            ))}
          </select>
        )}
      </FormField>
      {saveError && (
        <p role="alert" className="text-sm text-red-800 dark:text-red-300">
          {saveError}
        </p>
      )}
      <div className="flex items-center justify-end gap-3">
        {saved && (
          <p role="status" className="text-theme-text-secondary text-sm">
            Cost saved{charge?.cost != null ? `: ${formatCurrency(charge.cost)}` : ''}.
          </p>
        )}
        <button
          type="button"
          onClick={() => void save()}
          disabled={isSaving}
          className="btn-secondary text-sm font-medium"
        >
          {isSaving ? 'Saving…' : 'Save cost'}
        </button>
      </div>
    </fieldset>
  );
};
