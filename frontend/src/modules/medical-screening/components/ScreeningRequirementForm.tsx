/**
 * Screening Requirement Form
 *
 * Modal form for creating/editing screening requirements.
 */

import React, { useState } from 'react';
import { useDialog } from '../../../hooks/useDialog';
import { useDiscardGuard } from '../../../hooks/useDiscardGuard';
import { Plus, X } from 'lucide-react';
import {
  BILLING_CADENCE_LABELS,
  ScreeningBillingCadence,
  ScreeningDueBasis,
  ScreeningType,
  SCREENING_TYPE_LABELS,
} from '../types';
import type {
  ScreeningAppliesTo,
  ScreeningPositionCost,
  ScreeningRequirement,
  ScreeningRequirementCreate,
  ScreeningRequirementUpdate,
  ScreeningSaveOptions,
} from '../types';
import { blankToNull, numberOrNull } from '../../../utils/formValues';
import { getErrorMessage } from '../../../utils/errorHandling';
import { FormField } from '../../../components/ux/FormField';
import { mapServerFieldErrors, type ServerFieldSpec } from '../../../utils/serverFieldErrors';
import { useScreeningPositions } from '../hooks/useScreeningPositions';
import { MONTH_NAMES } from '../../../utils/eventCountRequirements';
import { daysInMonth } from '../utils/dueRule';
import { MAX_POSITION_COSTS, parseCost } from '../utils/screeningCost';

interface ScreeningRequirementFormProps {
  requirement: ScreeningRequirement | null;
  /** Rejects with a 422 for the form to put on its fields; reports other failures itself. */
  onSave: (
    data: ScreeningRequirementCreate | ScreeningRequirementUpdate,
    options?: ScreeningSaveOptions
  ) => Promise<void>;
  onClose: () => void;
}

const inputClass = 'form-input';

type RequirementField =
  | 'name'
  | 'screening_type'
  | 'description'
  | 'frequency_months'
  | 'due_basis'
  | 'applies_to_roles'
  | 'grace_period_days'
  | 'hard_limit_months'
  | 'required_for_duty'
  | 'standard_reference'
  | 'standard_cost'
  | 'billing_cadence'
  | 'position_costs'
  | 'is_active';

/** A position-price row; the cost is as typed and parsed on save. */
interface PositionCostRow {
  key: number;
  /** The chosen position's id; '' until one is chosen. */
  positionId: string;
  position: string;
  cost: string;
  /** The saved position no longer exists; see `position_removed`. */
  removed?: boolean | undefined;
}

/** The requirement schema is snake_case (no alias generator), so the keys are the API's names. */
const REQUIREMENT_FIELDS: Record<RequirementField, ServerFieldSpec> = {
  name: { label: 'Name', maxLength: 255 },
  screening_type: { label: 'Screening type' },
  description: { label: 'Description' },
  frequency_months: { label: 'Frequency' },
  // One rule in three columns: refused, or left out of a partial save, together.
  due_basis: { label: 'Due date', api: ['due_basis', 'due_month', 'due_day'] },
  applies_to_roles: { label: 'Applies to positions' },
  grace_period_days: { label: 'Grace period' },
  hard_limit_months: { label: 'Hard limit' },
  required_for_duty: { label: 'Required for duty' },
  standard_reference: { label: 'Standard', maxLength: 120 },
  standard_cost: { label: 'Cost per visit' },
  billing_cadence: { label: 'Billing' },
  position_costs: {
    label: 'Position prices',
    api: [
      'position_costs',
      ...Array.from({ length: MAX_POSITION_COSTS }, (_, i) => [
        `position_costs.${i}`,
        `position_costs.${i}.position`,
        `position_costs.${i}.cost`,
      ]).flat(),
    ],
  },
  is_active: { label: 'Active' },
};

/** In the order they appear, so the first failing one takes focus. */
const REQUIREMENT_FIELD_IDS: Record<RequirementField, string> = {
  name: 'req-name',
  screening_type: 'req-type',
  description: 'req-desc',
  frequency_months: 'req-frequency',
  due_basis: 'req-due-basis',
  applies_to_roles: 'req-roles',
  grace_period_days: 'req-grace',
  hard_limit_months: 'req-hard-limit',
  required_for_duty: 'req-duty',
  standard_reference: 'req-standard',
  standard_cost: 'req-cost',
  billing_cadence: 'req-billing',
  position_costs: 'req-position-costs',
  is_active: 'req-active',
};

// The API refuses more (MAX_FREQUENCY_MONTHS and MAX_GRACE_PERIOD_DAYS in
// backend/app/schemas/medical_screening.py).
const MAX_FREQUENCY_MONTHS = 1200;
const MAX_GRACE_PERIOD_DAYS = 3650;

let nextRowKey = 0;
const toRows = (costs: ScreeningPositionCost[] | undefined): PositionCostRow[] =>
  (costs ?? []).map((c) => ({
    key: nextRowKey++,
    positionId: c.position_id || '',
    position: c.position,
    cost: c.cost,
    removed: c.position_removed === true,
  }));

export const ScreeningRequirementForm: React.FC<ScreeningRequirementFormProps> = ({ requirement, onSave, onClose }) => {
  const [name, setName] = useState(requirement?.name ?? '');
  const [screeningType, setScreeningType] = useState<string>(
    requirement?.screening_type ?? ScreeningType.PHYSICAL_EXAM
  );
  const [description, setDescription] = useState(requirement?.description ?? '');
  const [frequencyMonths, setFrequencyMonths] = useState<string>(requirement?.frequency_months?.toString() ?? '12');
  // W71b-5 (owner decision 2026-11-06): a new requirement starts recurring,
  // matching the 12 already in the frequency field. Starting it one-time let
  // an annual physical added in a hurry never fall due. An existing
  // requirement opens as it was saved.
  const [isOneTime, setIsOneTime] = useState(requirement ? !requirement.frequency_months : false);
  const [dueBasis, setDueBasis] = useState<ScreeningDueBasis>(requirement?.due_basis ?? ScreeningDueBasis.AFTER_VISIT);
  const [dueMonth, setDueMonth] = useState(requirement?.due_month?.toString() ?? '');
  // '' is the last day of the month.
  const [dueDay, setDueDay] = useState(requirement?.due_day?.toString() ?? '');
  const [appliesTo, setAppliesTo] = useState<ScreeningAppliesTo[]>(requirement?.applies_to_positions ?? []);
  const { positions, loading: positionsLoading, error: positionsError } = useScreeningPositions();
  const [isActive, setIsActive] = useState(requirement?.is_active ?? true);
  const [requiredForDuty, setRequiredForDuty] = useState(requirement?.required_for_duty ?? false);
  const [standardReference, setStandardReference] = useState(requirement?.standard_reference ?? '');
  const [gracePeriodDays, setGracePeriodDays] = useState<string>(requirement?.grace_period_days?.toString() ?? '30');
  // '' is no limit.
  const [hardLimitMonths, setHardLimitMonths] = useState<string>(requirement?.hard_limit_months?.toString() ?? '');
  const [standardCost, setStandardCost] = useState(requirement?.standard_cost ?? '');
  const [billingCadence, setBillingCadence] = useState<ScreeningBillingCadence>(
    requirement?.billing_cadence ?? ScreeningBillingCadence.PER_VISIT
  );
  const [positionCosts, setPositionCosts] = useState<PositionCostRow[]>(() => toRows(requirement?.position_costs));
  const [isSaving, setIsSaving] = useState(false);
  const [errors, setErrors] = useState<Partial<Record<RequirementField, string>>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [savedExcept, setSavedExcept] = useState(false);
  const clearError = (field: RequirementField) => setErrors((prev) => ({ ...prev, [field]: undefined }));

  // Anything changed from what the dialog opened with is unsaved work, so
  // Escape, the X and Cancel ask first (forms review F-6).
  const snapshot = JSON.stringify([
    name,
    screeningType,
    description,
    frequencyMonths,
    isOneTime,
    dueBasis,
    dueMonth,
    dueDay,
    appliesTo.map((p) => p.slug),
    isActive,
    gracePeriodDays,
    hardLimitMonths,
    requiredForDuty,
    standardReference,
    standardCost,
    billingCadence,
    positionCosts.map((row) => [row.positionId, row.cost]),
  ]);
  const [initialSnapshot] = useState(snapshot);
  const requestClose = useDiscardGuard({ isDirty: snapshot !== initialSnapshot, onClose });
  const dialogRef = useDialog<HTMLDivElement>({ onClose: requestClose });

  const showErrors = (next: Partial<Record<RequirementField, string>>) => {
    setErrors(next);
    const first = (Object.keys(REQUIREMENT_FIELD_IDS) as RequirementField[]).find((field) => next[field]);
    if (first) window.setTimeout(() => document.getElementById(REQUIREMENT_FIELD_IDS[first])?.focus(), 0);
  };

  /** A one-time requirement never falls due again, so no yearly date applies. */
  const hasYearlyDate = !isOneTime && dueBasis !== ScreeningDueBasis.AFTER_VISIT;
  const dueRule = () => {
    const calendar = hasYearlyDate && dueBasis === ScreeningDueBasis.CALENDAR;
    return {
      due_basis: hasYearlyDate ? dueBasis : ScreeningDueBasis.AFTER_VISIT,
      due_month: calendar ? Number(dueMonth) : null,
      due_day: calendar && dueDay ? Number(dueDay) : null,
    };
  };

  const validate = (): Partial<Record<RequirementField, string>> => {
    const newErrors: Partial<Record<RequirementField, string>> = {};
    if (!name.trim()) newErrors.name = 'Name is required';
    if (!isOneTime && (!frequencyMonths || Number(frequencyMonths) < 1)) {
      newErrors.frequency_months = 'Frequency must be at least 1 month';
    } else if (!isOneTime && Number(frequencyMonths) > MAX_FREQUENCY_MONTHS) {
      newErrors.frequency_months = 'Frequency can be at most 1,200 months (100 years)';
    } else if (hasYearlyDate && Number(frequencyMonths) % 12 !== 0) {
      newErrors.frequency_months = 'A yearly due date needs a frequency in whole years, such as 12 or 24 months';
    }
    if (hasYearlyDate && dueBasis === ScreeningDueBasis.CALENDAR && !dueMonth) {
      newErrors.due_basis = 'Choose the month it is due';
    }
    // The column is NOT NULL, so a blank cannot be saved as "no grace period";
    // it used to be replaced with 30 behind the user's back. Ask instead.
    if (!gracePeriodDays.trim()) {
      newErrors.grace_period_days = 'Grace period is required (enter 0 for none)';
    } else if (!Number.isInteger(Number(gracePeriodDays)) || Number(gracePeriodDays) < 0) {
      newErrors.grace_period_days = 'Grace period must be a whole number of days, 0 or more';
    } else if (Number(gracePeriodDays) > MAX_GRACE_PERIOD_DAYS) {
      newErrors.grace_period_days = 'Grace period can be at most 3,650 days (10 years)';
    }
    if (hardLimitMonths.trim()) {
      const limit = Number(hardLimitMonths);
      if (!Number.isInteger(limit) || limit < 1) {
        newErrors.hard_limit_months = 'Hard limit must be a whole number of months, or blank for none';
      } else if (limit > MAX_FREQUENCY_MONTHS) {
        newErrors.hard_limit_months = 'Hard limit can be at most 1,200 months (100 years)';
      } else if (!isOneTime && limit < Number(frequencyMonths)) {
        newErrors.hard_limit_months = "The hard limit can't be shorter than the frequency";
      }
    }
    // A refused limit keeps its stored value, and the server checks the new
    // frequency against that: sending it alone would refuse the whole edit.
    const keptLimit = requirement?.hard_limit_months;
    if (newErrors.hard_limit_months && keptLimit && !isOneTime && Number(frequencyMonths) > keptLimit) {
      newErrors.frequency_months ??= `The frequency can't be longer than the hard limit (${keptLimit} months)`;
    }
    const cost = parseCost(standardCost, 'Cost per visit');
    if ('error' in cost) newErrors.standard_cost = cost.error;
    const gone = appliesTo.filter((p) => p.removed).map((p) => p.name);
    if (gone.length > 0) {
      newErrors.applies_to_roles = `No longer a position: ${gone.join(', ')}. Remove it, or choose the position that replaced it.`;
    }
    for (const row of positionCosts) {
      const rowCost = parseCost(row.cost, row.position ? `The price for ${row.position}` : 'A position price');
      if (!row.position) {
        newErrors.position_costs = 'Choose the position each price is for, or remove the row.';
      } else if (row.removed) {
        newErrors.position_costs = `${row.position} is no longer a position. Remove its price, or choose the position it is for.`;
      } else if ('error' in rowCost) {
        newErrors.position_costs = rowCost.error;
      } else if (rowCost.value === null) {
        newErrors.position_costs = `Enter the price for ${row.position}, or remove the row.`;
      }
      if (newErrors.position_costs) break;
    }
    return newErrors;
  };

  /** The rows as the API takes them; only called once `validate` passed them. */
  const positionCostPayload = (): ScreeningPositionCost[] =>
    positionCosts.map((row) => {
      const parsed = parseCost(row.cost);
      const cost = 'value' in parsed ? (parsed.value ?? '') : '';
      return { position_id: row.positionId, position: row.position, cost };
    });

  const standardCostValue = (): string | null => {
    const parsed = parseCost(standardCost);
    return 'value' in parsed ? parsed.value : null;
  };

  /**
   * Saves under the owner's rule of 2026-11-05. An edit is a single save: a
   * field this form or the server refuses is left out, so its stored value is
   * kept, the rest is written, and the dialog stays open with the field
   * flagged. A create puts each refusal on its field and creates nothing.
   */
  const save = async (
    data: ScreeningRequirementCreate | ScreeningRequirementUpdate,
    refusedHere: Partial<Record<RequirementField, string>>
  ) => {
    setFormError(null);
    setSavedExcept(false);
    let refused = refusedHere;
    let payload: Record<string, unknown> = { ...data };
    const omitRefused = () => {
      payload = { ...payload };
      for (const field of Object.keys(refused)) delete payload[field];
      if (refused.due_basis) {
        delete payload.due_month;
        delete payload.due_day;
      }
    };
    omitRefused();
    try {
      if (Object.keys(refused).length) await onSave(payload, { keepOpen: true });
      else await onSave(payload);
    } catch (err: unknown) {
      const mapped = mapServerFieldErrors(err, REQUIREMENT_FIELDS);
      if (!mapped) {
        showErrors(refused);
        setFormError(getErrorMessage(err, 'Failed to save requirement'));
        return;
      }
      refused = { ...refused, ...mapped.fieldErrors };
      showErrors(refused);
      setFormError(mapped.unmatched.length ? mapped.unmatched.join(' ') : null);
      if (!requirement || Object.keys(mapped.fieldErrors).length === 0 || mapped.unmatched.length > 0) return;
      omitRefused();
      try {
        await onSave(payload, { keepOpen: true });
      } catch (retryErr: unknown) {
        setFormError(getErrorMessage(retryErr, 'Failed to save requirement'));
        return;
      }
    }
    if (Object.keys(refused).length) {
      showErrors(refused);
      setSavedExcept(true);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const refused = validate();
    // A create writes nothing until every field is acceptable.
    if (!requirement && Object.keys(refused).length > 0) {
      showErrors(refused);
      return;
    }
    setErrors({});
    setIsSaving(true);
    const roles = appliesTo.map((p) => p.slug);

    if (requirement) {
      // Edit path sends an explicit null for a blanked/cleared field. The
      // backend dumps update payloads with exclude_unset, so `undefined`
      // here means "leave this alone" — unchecking "recurring" or clearing
      // the roles list would otherwise silently leave the old value in
      // place behind the "Requirement updated" toast (CLAUDE.md pitfall #1).
      const data: ScreeningRequirementUpdate = {
        name: name.trim(),
        screening_type: screeningType as ScreeningRequirementUpdate['screening_type'],
        description: blankToNull(description),
        frequency_months: isOneTime ? null : Number(frequencyMonths),
        ...dueRule(),
        applies_to_roles: roles.length > 0 ? roles : null,
        is_active: isActive,
        grace_period_days: Number(gracePeriodDays),
        hard_limit_months: numberOrNull(hardLimitMonths),
        required_for_duty: requiredForDuty,
        standard_reference: blankToNull(standardReference),
        standard_cost: standardCostValue(),
        position_costs: positionCosts.length > 0 ? positionCostPayload() : null,
        billing_cadence: billingCadence,
      };
      await save(data, refused);
    } else {
      const rule = dueRule();
      const data: ScreeningRequirementCreate = {
        name: name.trim(),
        screening_type: screeningType as ScreeningRequirementCreate['screening_type'],
        description: description.trim() || undefined,
        frequency_months: isOneTime ? undefined : Number(frequencyMonths),
        due_basis: rule.due_basis,
        due_month: rule.due_month ?? undefined,
        due_day: rule.due_day ?? undefined,
        applies_to_roles: roles.length > 0 ? roles : undefined,
        is_active: isActive,
        grace_period_days: Number(gracePeriodDays),
        hard_limit_months: numberOrNull(hardLimitMonths) ?? undefined,
        required_for_duty: requiredForDuty,
        standard_reference: standardReference.trim() || undefined,
        standard_cost: standardCostValue() || undefined,
        position_costs: positionCosts.length > 0 ? positionCostPayload() : undefined,
        billing_cadence: billingCadence,
      };
      await save(data, {});
    }
    setIsSaving(false);
  };

  return (
    <div
      className="modal-overlay z-50 flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="screening-requirement-dialog-title"
    >
      <div ref={dialogRef} className="modal-panel modal-body w-full max-w-lg">
        <div className="border-theme-surface-border flex items-center justify-between border-b p-6">
          <h2 id="screening-requirement-dialog-title" className="text-theme-text-primary text-lg font-bold">
            {requirement ? 'Edit Screening Requirement' : 'Add Screening Requirement'}
          </h2>
          <button
            type="button"
            onClick={requestClose}
            className="text-theme-text-muted hover:text-theme-text-primary"
            aria-label="Close"
          >
            <X className="h-5 w-5" />
          </button>
        </div>
        <form onSubmit={(e) => void handleSubmit(e)} noValidate className="space-y-4 p-6">
          {savedExcept && (
            <p role="status" className="alert-warning text-theme-text-primary text-sm">
              Saved, except the field flagged below, which keeps its stored value. Fix it and save again.
            </p>
          )}
          {formError && (
            <p role="alert" className="alert-danger text-theme-text-primary text-sm">
              {formError}
            </p>
          )}
          <FormField
            label="Name"
            required
            error={errors.name}
            id="req-name"
            maxLength={REQUIREMENT_FIELDS.name.maxLength}
            count={name.length}
          >
            {(field) => (
              <input
                {...field}
                type="text"
                autoComplete="off"
                value={name}
                onChange={(e) => {
                  setName(e.target.value);
                  clearError('name');
                }}
                placeholder="e.g., Annual Physical Exam"
                className={inputClass}
              />
            )}
          </FormField>

          <FormField label="Screening Type" error={errors.screening_type} id="req-type">
            {(field) => (
              <select
                {...field}
                value={screeningType}
                onChange={(e) => {
                  setScreeningType(e.target.value);
                  clearError('screening_type');
                }}
                className={inputClass}
              >
                {Object.entries(SCREENING_TYPE_LABELS).map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </select>
            )}
          </FormField>

          <FormField label="Description" error={errors.description} id="req-desc">
            {(field) => (
              <textarea
                {...field}
                value={description}
                onChange={(e) => {
                  setDescription(e.target.value);
                  clearError('description');
                }}
                placeholder="Describe the screening requirement..."
                rows={2}
                className={inputClass + ' resize-none'}
              />
            )}
          </FormField>

          <div>
            <label className="text-theme-text-secondary mb-2 flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={isOneTime}
                onChange={(e) => {
                  setIsOneTime(e.target.checked);
                  clearError('frequency_months');
                }}
                className="border-theme-surface-border bg-theme-surface-hover focus:ring-theme-focus-ring rounded-sm text-red-700 dark:text-red-500"
              />
              One-time requirement (not recurring)
            </label>
            {!isOneTime && (
              // W71-1: grading falls back to this when a record has no expiration
              // date of its own (backend screening_due_rule.next_due).
              <FormField
                label="Frequency (months)"
                error={errors.frequency_months}
                id="req-frequency"
                className="mt-2"
                hint={
                  hasYearlyDate
                    ? 'Use 12 for every year, or 24 for every other year.'
                    : 'Fills in the expiration date when a record for this requirement is added. A record saved without an expiration date falls due this many months after it was completed.'
                }
              >
                {(field) => (
                  <input
                    {...field}
                    type="number"
                    inputMode="numeric"
                    min={1}
                    value={frequencyMonths}
                    onChange={(e) => {
                      setFrequencyMonths(e.target.value);
                      clearError('frequency_months');
                    }}
                    className={inputClass + ' w-32'}
                  />
                )}
              </FormField>
            )}
          </div>

          {!isOneTime && (
            <div className="space-y-3">
              <FormField
                label="When it is due"
                error={errors.due_basis}
                id="req-due-basis"
                hint={
                  dueBasis === ScreeningDueBasis.AFTER_VISIT
                    ? 'Each person has their own due date, counted from their last visit.'
                    : 'A visit up to 6 months early still counts, and the next due date stays the same.'
                }
              >
                {(field) => (
                  <select
                    {...field}
                    value={dueBasis}
                    onChange={(e) => {
                      setDueBasis(e.target.value as ScreeningDueBasis);
                      clearError('due_basis');
                      clearError('frequency_months');
                    }}
                    className={inputClass}
                  >
                    <option value={ScreeningDueBasis.AFTER_VISIT}>Counted from the last visit</option>
                    <option value={ScreeningDueBasis.CALENDAR}>Same date or month for all</option>
                    <option value={ScreeningDueBasis.BIRTH_MONTH}>End of their birth month</option>
                  </select>
                )}
              </FormField>
              {dueBasis === ScreeningDueBasis.CALENDAR && (
                <div className="flex flex-wrap gap-3">
                  <label className="form-label min-w-0 flex-1">
                    Month
                    <select
                      value={dueMonth}
                      onChange={(e) => {
                        setDueMonth(e.target.value);
                        if (Number(dueDay) > daysInMonth(Number(e.target.value))) setDueDay('');
                        clearError('due_basis');
                      }}
                      className={inputClass + ' mt-1'}
                    >
                      <option value="">Choose a month…</option>
                      {MONTH_NAMES.map((month, index) => (
                        <option key={month} value={index + 1}>
                          {month}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="form-label min-w-0 flex-1">
                    Day
                    <select
                      value={dueDay}
                      onChange={(e) => {
                        setDueDay(e.target.value);
                        clearError('due_basis');
                      }}
                      className={inputClass + ' mt-1'}
                    >
                      <option value="">Last day</option>
                      {Array.from({ length: dueMonth ? daysInMonth(Number(dueMonth)) : 31 }, (_, i) => (
                        <option key={i + 1} value={i + 1}>
                          {i + 1}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>
              )}
              {dueBasis === ScreeningDueBasis.BIRTH_MONTH && (
                <p className="text-theme-text-muted text-xs">
                  Anyone without a birthday on file is listed under Compliance, where you can add it.
                </p>
              )}
            </div>
          )}

          {/* Chosen from the department's positions, never typed: a misspelled
              one matched nobody, and the members who owed the screening were
              never asked for it (owner request, 2026-12-22). Saved as slugs in
              `applies_to_roles`; renaming that column would be a breaking API
              and schema change for no gain. */}
          <FormField
            label="Applies to Positions"
            error={errors.applies_to_roles}
            id="req-roles"
            hint="Leave empty to apply to every member. Otherwise only members who hold one of these positions are screened for it. Applicants in the pipeline hold no positions and are always screened."
          >
            {(field) => (
              <select
                {...field}
                value=""
                disabled={positionsLoading || positionsError !== null}
                onChange={(e) => {
                  const chosen = positions.find((p) => p.slug === e.target.value);
                  if (!chosen) return;
                  setAppliesTo((prev) => [...prev, { slug: chosen.slug, name: chosen.name, removed: false }]);
                  clearError('applies_to_roles');
                }}
                className={inputClass}
              >
                <option value="">
                  {positionsLoading
                    ? 'Loading positions…'
                    : appliesTo.length > 0
                      ? 'Add another position…'
                      : 'Everyone. Choose a position to limit it…'}
                </option>
                {positions
                  .filter((p) => !appliesTo.some((chosen) => chosen.slug === p.slug))
                  .map((p) => (
                    <option key={p.id} value={p.slug}>
                      {p.name}
                    </option>
                  ))}
              </select>
            )}
          </FormField>
          {positionsError && (
            <p role="alert" className="text-xs text-red-700 dark:text-red-400">
              {positionsError} Positions can&apos;t be added until this form is reopened.
            </p>
          )}
          {appliesTo.length > 0 && (
            <ul className="flex flex-wrap gap-2" aria-label="Applies to Positions">
              {appliesTo.map((p) => (
                <li
                  key={p.slug}
                  className="bg-theme-surface-secondary text-theme-text-primary inline-flex items-center gap-1 rounded-full py-1 pr-1 pl-3 text-sm"
                >
                  <span className="min-w-0 break-words">{p.removed ? `${p.name} (no longer a position)` : p.name}</span>
                  <button
                    type="button"
                    className="btn-icon"
                    aria-label={`Remove ${p.name}`}
                    onClick={() => {
                      setAppliesTo((prev) => prev.filter((chosen) => chosen.slug !== p.slug));
                      clearError('applies_to_roles');
                    }}
                  >
                    <X className="h-4 w-4" aria-hidden="true" />
                  </button>
                </li>
              ))}
            </ul>
          )}

          {/* Grace Period: read by grading since 2026-11-04 (MS-16, owner
              decision 2026-11-01) — a member stays compliant this many days
              after a screening falls due, shown as past due meanwhile. */}
          <FormField
            label="Grace Period (days past expiration)"
            required
            error={errors.grace_period_days}
            id="req-grace"
            hint="Members stay compliant this many days after a screening falls due, shown as past due. Enter 0 to mark them non-compliant the day after."
          >
            {(field) => (
              <input
                {...field}
                type="number"
                inputMode="numeric"
                min={0}
                value={gracePeriodDays}
                onChange={(e) => {
                  setGracePeriodDays(e.target.value);
                  clearError('grace_period_days');
                }}
                className={inputClass + ' w-32'}
              />
            )}
          </FormField>

          {/* Owner decision 2026-12-30: some jurisdictions void a physical so
              long after the last clearance, whatever is still under way. */}
          <FormField
            label="Hard limit (months since last clearance)"
            optional
            error={errors.hard_limit_months}
            id="req-hard-limit"
            hint="Counted from the last physical that ended in clearance. After this many months a member is not compliant, even in the grace period or with a new visit waiting on the doctor. Leave blank for no limit."
          >
            {(field) => (
              <input
                {...field}
                type="number"
                inputMode="numeric"
                min={1}
                value={hardLimitMonths}
                onChange={(e) => {
                  setHardLimitMonths(e.target.value);
                  clearError('hard_limit_months');
                }}
                placeholder="e.g., 15"
                className={inputClass + ' w-32'}
              />
            )}
          </FormField>

          <FormField
            label="Standard"
            error={errors.standard_reference}
            id="req-standard"
            maxLength={REQUIREMENT_FIELDS.standard_reference.maxLength}
            count={standardReference.length}
            hint="Where this requirement comes from, such as NFPA 1582 or your state's code section. Shown beside the requirement."
          >
            {(field) => (
              <input
                {...field}
                type="text"
                autoComplete="off"
                value={standardReference}
                onChange={(e) => {
                  setStandardReference(e.target.value);
                  clearError('standard_reference');
                }}
                placeholder="e.g., NFPA 1582"
                className={inputClass}
              />
            )}
          </FormField>

          {/* Prices (owner decisions 2026-12-16 and 2026-12-17). Finance is
              told only that a screening cost something, never who had it or
              how it came out. */}
          <fieldset className="border-theme-surface-border space-y-3 rounded-lg border p-3">
            <legend className="text-theme-text-primary px-1 text-sm font-medium">Cost</legend>
            {/* Pitfall #19: says what reads these prices. No finance list of
                charges per member is planned (owner decision 2026-12-22). */}
            <p className="text-theme-text-muted text-xs">
              Each visit takes its price from here when it is recorded, and Finance uses the prices to forecast
              screening costs. No one is billed from them.
            </p>
            <FormField
              label="Cost per visit"
              error={errors.standard_cost}
              id="req-cost"
              hint="What one visit costs the department. Leave blank if you don't track this requirement's cost."
            >
              {(field) => (
                <input
                  {...field}
                  type="text"
                  inputMode="decimal"
                  autoComplete="off"
                  value={standardCost}
                  onChange={(e) => {
                    setStandardCost(e.target.value);
                    clearError('standard_cost');
                  }}
                  placeholder="e.g., 150.00"
                  className={inputClass + ' w-40'}
                />
              )}
            </FormField>

            <div>
              <p id="req-position-costs-label" className="form-label">
                Prices for particular positions
              </p>
              <p id="req-position-costs-hint" className="text-theme-text-muted mb-2 text-xs">
                For members whose physical costs more or less, such as interior firefighters. A member holding several
                of these positions will be priced at the highest; everyone else at the cost per visit above.
              </p>
              <div
                id="req-position-costs"
                tabIndex={-1}
                role="group"
                aria-labelledby="req-position-costs-label"
                aria-describedby={
                  errors.position_costs ? 'req-position-costs-hint req-position-costs-error' : 'req-position-costs-hint'
                }
                className="space-y-2"
              >
                {positionCosts.map((row, index) => (
                  <div key={row.key} className="flex flex-wrap items-center gap-2">
                    {row.removed && (
                      <p
                        id={`req-position-removed-${row.key}`}
                        className="w-full text-xs text-amber-800 dark:text-amber-300"
                      >
                        {row.position} is no longer a position. Remove this price, or choose the position it is for.
                      </p>
                    )}
                    <select
                      aria-label={`Position ${index + 1}`}
                      aria-describedby={row.removed ? `req-position-removed-${row.key}` : undefined}
                      value={row.removed ? '' : row.positionId}
                      disabled={positionsLoading || positionsError !== null}
                      onChange={(e) => {
                        const chosen = positions.find((p) => p.id === e.target.value);
                        if (!chosen) return;
                        setPositionCosts((rows) =>
                          rows.map((r) =>
                            r.key === row.key
                              ? { ...r, positionId: chosen.id, position: chosen.name, removed: false }
                              : r
                          )
                        );
                        clearError('position_costs');
                      }}
                      className={inputClass + ' min-w-0 basis-full sm:flex-1 sm:basis-0'}
                    >
                      <option value="">{row.removed ? `${row.position} (removed)` : 'Choose a position…'}</option>
                      {/* The saved one, until the list has loaded. */}
                      {!row.removed && row.positionId && !positions.some((p) => p.id === row.positionId) && (
                        <option value={row.positionId}>{row.position}</option>
                      )}
                      {positions
                        .filter((p) => !positionCosts.some((r) => r.key !== row.key && r.positionId === p.id))
                        .map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.name}
                          </option>
                        ))}
                    </select>
                    <input
                      type="text"
                      inputMode="decimal"
                      autoComplete="off"
                      aria-label={`Price for position ${index + 1}`}
                      value={row.cost}
                      onChange={(e) => {
                        const cost = e.target.value;
                        setPositionCosts((rows) => rows.map((r) => (r.key === row.key ? { ...r, cost } : r)));
                        clearError('position_costs');
                      }}
                      placeholder="0.00"
                      className={inputClass + ' w-28'}
                    />
                    <button
                      type="button"
                      onClick={() => {
                        setPositionCosts((rows) => rows.filter((r) => r.key !== row.key));
                        clearError('position_costs');
                      }}
                      aria-label={`Remove price for position ${index + 1}`}
                      className="btn-icon text-theme-text-muted hover:text-theme-text-primary"
                    >
                      <X className="h-4 w-4" />
                    </button>
                  </div>
                ))}
              </div>
              {errors.position_costs && (
                <p id="req-position-costs-error" role="alert" className="mt-1 text-xs text-red-700 dark:text-red-400">
                  {errors.position_costs}
                </p>
              )}
              {positionCosts.length < MAX_POSITION_COSTS && (
                <button
                  type="button"
                  onClick={() =>
                    setPositionCosts((rows) => [...rows, { key: nextRowKey++, positionId: '', position: '', cost: '' }])
                  }
                  className="text-theme-text-secondary hover:text-theme-text-primary touch:min-h-11 mt-2 inline-flex items-center gap-1 text-sm"
                >
                  <Plus className="h-4 w-4" aria-hidden="true" />
                  Add a position price
                </button>
              )}
            </div>

            <FormField
              label="Billing"
              error={errors.billing_cadence}
              id="req-billing"
              hint="How often the clinic bills the department for these visits."
            >
              {(field) => (
                <select
                  {...field}
                  value={billingCadence}
                  onChange={(e) => {
                    setBillingCadence(e.target.value as ScreeningBillingCadence);
                    clearError('billing_cadence');
                  }}
                  className={inputClass + ' w-40'}
                >
                  {Object.entries(BILLING_CADENCE_LABELS).map(([value, label]) => (
                    <option key={value} value={value}>
                      {label}
                    </option>
                  ))}
                </select>
              )}
            </FormField>
          </fieldset>

          {/* Only requirements marked here decide whether a member is
              cleared for duty (owner decision 2026-12-14). */}
          <div>
            <label className="text-theme-text-secondary flex items-center gap-2 text-sm">
              <input
                id="req-duty"
                type="checkbox"
                checked={requiredForDuty}
                onChange={(e) => {
                  setRequiredForDuty(e.target.checked);
                  clearError('required_for_duty');
                }}
                aria-describedby="req-duty-hint"
                className="border-theme-surface-border bg-theme-surface-hover focus:ring-theme-focus-ring rounded-sm text-red-700 dark:text-red-500"
              />
              Required for duty
            </label>
            <p id="req-duty-hint" className="text-theme-text-muted mt-1 text-xs">
              A member is cleared for duty only when every requirement marked this way, and that applies to their
              positions, is up to date.
            </p>
            {errors.required_for_duty && (
              <p role="alert" className="mt-1 text-xs text-red-700 dark:text-red-400">
                {errors.required_for_duty}
              </p>
            )}
          </div>

          <label className="text-theme-text-secondary flex items-center gap-2 text-sm">
            <input
              id="req-active"
              type="checkbox"
              checked={isActive}
              onChange={(e) => setIsActive(e.target.checked)}
              className="border-theme-surface-border bg-theme-surface-hover focus:ring-theme-focus-ring rounded-sm text-red-700 dark:text-red-500"
            />
            Active
          </label>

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
              disabled={isSaving}
              className="touch:min-h-11 rounded-lg bg-red-800 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-red-900 disabled:opacity-50"
            >
              {isSaving ? 'Saving...' : requirement ? 'Save Changes' : 'Add Requirement'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
