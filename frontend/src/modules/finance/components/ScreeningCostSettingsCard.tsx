/**
 * The budget category medical screening costs are charged to
 *
 * Owner decision, 2026-12-16: the department chooses it in settings. The
 * screening-cost report (Finance reports → Screening costs) sets that
 * category's budget beside what screenings are expected to cost.
 *
 * The value shown is the server's reading
 * (`GET /finance/settings/screening-costs`), the one the report uses
 * (pitfall #29). Saving needs `finance.manage`: bookkeeping, so the finance
 * office sets it.
 */

import React, { useCallback, useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import { useAuthStore } from '@/stores/authStore';
import { FIELD_ERROR_CLASS, FormField } from '@/components/ux/FormField';
import { getErrorMessage } from '@/utils/errorHandling';
import { screeningCostSettingsService } from '../services/api';
import type { BudgetCategory, ScreeningCostSettings } from '../types';

interface ScreeningCostSettingsCardProps {
  /** The department's categories; only open ones can be chosen. */
  categories: BudgetCategory[];
}

const SELECT_ID = 'screening-cost-category';

export const ScreeningCostSettingsCard: React.FC<ScreeningCostSettingsCardProps> = ({ categories }) => {
  const canEdit = useAuthStore((s) => s.checkPermission('finance.manage'));
  const [current, setCurrent] = useState<ScreeningCostSettings | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [choice, setChoice] = useState('');
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const next = await screeningCostSettingsService.get();
      setCurrent(next);
      setChoice(next.budgetCategoryId ?? '');
      setLoadError(null);
    } catch (err: unknown) {
      setLoadError(getErrorMessage(err, 'Could not load the screening cost category'));
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    setSaving(true);
    try {
      const saved = await screeningCostSettingsService.update(choice || null);
      setCurrent(saved);
      setChoice(saved.budgetCategoryId ?? '');
      toast.success('Screening cost category saved');
    } catch (err: unknown) {
      const message = getErrorMessage(err, 'Could not save the screening cost category');
      setFormError(message);
      toast.error(message);
    } finally {
      setSaving(false);
    }
  };

  // A category is closed when it or a category above it is inactive
  // (`inactiveThrough`), the rule the server refuses a save by.
  const active = categories.filter((c) => c.isActive && !c.inactiveThrough);
  // A saved category that has closed since stays in the list, disabled, so
  // the select shows what is stored and moving to None is a real change.
  const savedClosed =
    current?.budgetCategoryId && !active.some((c) => c.id === current.budgetCategoryId)
      ? current.budgetCategoryId
      : null;

  return (
    <section className="card p-6" aria-labelledby="screening-cost-settings-title">
      <h2 id="screening-cost-settings-title" className="text-theme-text-primary text-lg font-semibold">
        Medical screening costs
      </h2>
      {loadError ? (
        <p role="alert" className={`mt-2 text-sm ${FIELD_ERROR_CLASS}`}>
          {loadError}
        </p>
      ) : current === null ? (
        <p className="text-theme-text-secondary mt-2 text-sm">Loading…</p>
      ) : (
        <p className="text-theme-text-primary mt-2 text-sm">
          {!current.budgetCategoryName
            ? 'No budget category is chosen for physicals and other screenings yet.'
            : savedClosed
              ? `Physicals and other screenings are set to ${current.budgetCategoryName}, but ${current.budgetCategoryName} is closed. Choose another category, or None.`
              : `Physicals and other screenings are charged to ${current.budgetCategoryName}.`}
        </p>
      )}

      {canEdit && current !== null && (
        <form onSubmit={(e) => void submit(e)} className="mt-4 space-y-3" noValidate>
          <FormField
            id={SELECT_ID}
            label="Budget category"
            hint="The screening costs report shows this category's budget beside what screenings are expected to cost."
          >
            {(field) => (
              <select
                {...field}
                className="form-input max-w-xs"
                value={choice}
                onChange={(e) => {
                  setChoice(e.target.value);
                  setFormError(null);
                }}
              >
                <option value="">None</option>
                {savedClosed && (
                  <option value={savedClosed} disabled>
                    {current.budgetCategoryName ?? 'Current category'} (closed)
                  </option>
                )}
                {active.map((category) => (
                  <option key={category.id} value={category.id}>
                    {category.name}
                  </option>
                ))}
              </select>
            )}
          </FormField>
          <button type="submit" className="btn-primary" disabled={saving}>
            Save
          </button>
          {formError && (
            <p role="alert" className={`text-sm ${FIELD_ERROR_CLASS}`}>
              {formError}
            </p>
          )}
        </form>
      )}
    </section>
  );
};

export default ScreeningCostSettingsCard;
