/**
 * Which lapses count against a member's clearance, how early they are warned
 * and how long they have to fix it.
 *
 * Every lapse starts off, so a department that changes nothing has nobody
 * proposed. A lapse read from a module that is switched off is left out here
 * and ignored by the daily check; its stored choices are still sent back.
 *
 * `PATCH /organization/settings/clearance-lapses` replaces the whole section,
 * so every save sends all of it.
 */

import React, { useEffect, useRef, useState } from 'react';
import { SettingsToggle as Toggle } from '../../../../components/settings/SettingsToggle';
import { FormField } from '../../../../components/ux/FormField';
import { ClearanceLapseKind } from '../../../../constants/clearance';
import { useEnabledModules } from '../../../../hooks/useEnabledModules';
import { staffingClearanceService } from '../../../../services/staffingClearanceService';
import { trainingService } from '../../../../services/api';
import { useAuthStore } from '../../../../stores/authStore';
import type { ClearanceLapseSettings } from '../../../../types/staffingClearance';
import type { RequirementType, TrainingRequirement } from '../../../../types/training';

const MAX_DAYS = 365;

type PickedKind =
  typeof ClearanceLapseKind.CERTIFICATION | typeof ClearanceLapseKind.TRAINING | typeof ClearanceLapseKind.ACTIVITY;

/** Counted from work on shifts; mirrors `_ACTIVITY_TYPES` in clearance_lapses.py. */
const ACTIVITY_TYPES: ReadonlySet<RequirementType> = new Set([
  'shifts',
  'calls',
  'evaluated_shifts',
  'evaluated_calls',
  'transports',
  'refusals',
]);

const kindOf = (requirement: TrainingRequirement): PickedKind => {
  if (requirement.requirement_type === 'certification') return ClearanceLapseKind.CERTIFICATION;
  return ACTIVITY_TYPES.has(requirement.requirement_type) ? ClearanceLapseKind.ACTIVITY : ClearanceLapseKind.TRAINING;
};

const isPicked = (kind: ClearanceLapseKind): kind is PickedKind =>
  kind === ClearanceLapseKind.CERTIFICATION ||
  kind === ClearanceLapseKind.TRAINING ||
  kind === ClearanceLapseKind.ACTIVITY;

const LAPSES: { kind: ClearanceLapseKind; module: string; label: string; description: string }[] = [
  {
    kind: ClearanceLapseKind.CERTIFICATION,
    module: 'training',
    label: 'A certification expires',
    description: 'Such as CPR, EMT or a driving certification. Choose which below.',
  },
  {
    kind: ClearanceLapseKind.PHYSICAL,
    module: 'medical_screening',
    label: 'A physical or screening is overdue',
    description:
      'Only screenings marked Required for duty. How long after the due date is set on each one in Medical Screening.',
  },
  {
    kind: ClearanceLapseKind.TRAINING,
    module: 'training',
    label: 'Training is behind',
    description: 'Hours, courses, skills or tests not finished in time. Choose which below.',
  },
  {
    kind: ClearanceLapseKind.ACTIVITY,
    module: 'training',
    label: 'Too few shifts or calls',
    description: 'Shift, call, transport and refusal requirements. Choose which below.',
  },
  {
    kind: ClearanceLapseKind.MEETINGS,
    module: 'minutes',
    label: 'Meeting attendance is too low',
    description: 'They are warned when they are within 10 points of the limit.',
  },
  {
    kind: ClearanceLapseKind.DUES,
    module: 'finance',
    label: 'Dues are unpaid',
    description: 'Counted from the due date of the oldest unpaid bill.',
  },
];

interface NumberFieldProps {
  label: string;
  value: number;
  min: number;
  max: number;
  unit: string;
  hint?: string | undefined;
  onChange: (value: number) => void;
}

/**
 * Keeps what is typed until it is a number the server accepts. Clamping on
 * every keystroke turns "21" into "121" on the way past an empty box.
 */
const NumberField: React.FC<NumberFieldProps> = ({ label, value, min, max, unit, hint, onChange }) => {
  const [text, setText] = useState(String(value));
  const parsed = /^\d+$/.test(text.trim()) ? Number(text) : NaN;
  const valid = parsed >= min && parsed <= max;
  return (
    <FormField
      label={label}
      hint={hint}
      error={valid ? null : `Enter a whole number from ${min} to ${max}. Still ${value} until you do.`}
    >
      {(field) => (
        <div className="flex items-center gap-2">
          <input
            {...field}
            type="number"
            inputMode="numeric"
            min={min}
            max={max}
            className="form-input w-24"
            value={text}
            onChange={(event) => {
              const next = event.target.value;
              setText(next);
              const number = /^\d+$/.test(next.trim()) ? Number(next) : NaN;
              if (number >= min && number <= max) onChange(number);
            }}
          />
          <span className="text-theme-text-secondary text-sm">{unit}</span>
        </div>
      )}
    </FormField>
  );
};

interface Props {
  /** The page's autosave; see ContactVisibilitySection for why it is not our own. */
  save: (saver: () => Promise<unknown>) => void;
  saveDebounced: (key: string, saver: () => Promise<unknown>) => void;
}

const ClearanceLapsesSettings: React.FC<Props> = ({ save, saveDebounced }) => {
  const { isModuleOn } = useEnabledModules();
  const mayConfirm = useAuthStore((state) => state.checkPermission('members.confirm_clearance'));
  const [settings, setSettings] = useState<ClearanceLapseSettings | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  // Null while unknown. The picked ids are then sent back as they were stored.
  const [requirements, setRequirements] = useState<TrainingRequirement[] | null>(null);
  const [requirementsFailed, setRequirementsFailed] = useState(false);
  const ref = useRef<ClearanceLapseSettings | null>(null);
  const requirementsRef = useRef<TrainingRequirement[] | null>(null);

  useEffect(() => {
    let cancelled = false;
    setFailed(false);
    setRequirementsFailed(false);
    staffingClearanceService
      .getLapseSettings()
      .then((loaded) => {
        if (cancelled) return;
        ref.current = loaded;
        setSettings(loaded);
      })
      .catch(() => {
        if (!cancelled) setFailed(true);
      });
    trainingService
      // Switched-off ones too, so one that is only paused is not dropped.
      .getRequirements({ active_only: false })
      .then((loaded) => {
        if (cancelled) return;
        requirementsRef.current = loaded;
        setRequirements(loaded);
      })
      .catch(() => {
        if (!cancelled) setRequirementsFailed(true);
      });
    return () => {
      cancelled = true;
    };
  }, [attempt]);

  // Read when it runs, so a delayed or retried write sends the latest choices.
  const write = () => {
    const current = ref.current;
    if (!current) return Promise.resolve();
    const known = requirementsRef.current;
    // The server refuses a requirement that has been deleted since it was
    // picked, which would block every later change on this screen.
    const kept = (kind: PickedKind) => ({
      ...current[kind],
      requirement_ids: known
        ? current[kind].requirement_ids.filter((id) => known.some((r) => r.id === id && kindOf(r) === kind))
        : current[kind].requirement_ids,
    });
    return staffingClearanceService.updateLapseSettings({
      ...current,
      certification: kept('certification'),
      training: kept('training'),
      activity: kept('activity'),
    });
  };

  const update = (next: ClearanceLapseSettings, typed = false) => {
    ref.current = next;
    setSettings(next);
    if (typed) saveDebounced('clearance-lapses', write);
    else save(write);
  };

  /** Change some of one lapse's values, from the latest rather than the drawn ones. */
  const change = (kind: ClearanceLapseKind, patch: Record<string, unknown>, typed = false) => {
    const current = ref.current;
    if (current) update({ ...current, [kind]: { ...current[kind], ...patch } }, typed);
  };

  const togglePick = (kind: PickedKind, id: string) => {
    const ids = ref.current?.[kind].requirement_ids ?? [];
    change(kind, { requirement_ids: ids.includes(id) ? ids.filter((other) => other !== id) : [...ids, id] });
  };

  const renderPicker = (kind: PickedKind, picked: string[]) => {
    if (requirementsFailed) {
      return (
        <p role="alert" className="text-theme-text-secondary text-sm">
          The training requirements did not load, so they cannot be chosen now. Reload the page to try again.
        </p>
      );
    }
    if (requirements === null) return <p className="text-theme-text-muted text-sm">Loading requirements…</p>;
    const choices = requirements.filter((r) => kindOf(r) === kind && (r.active || picked.includes(r.id)));
    if (choices.length === 0) {
      return (
        <p className="text-theme-text-secondary text-sm">
          Your department has no training requirement of this kind. Add one under Training Administration first.
        </p>
      );
    }
    return (
      <fieldset>
        <legend className="form-label">Requirements that count</legend>
        <div className="grid gap-x-4 sm:grid-cols-2">
          {choices.map((requirement) => (
            <label
              key={requirement.id}
              className="text-theme-text-primary touch:min-h-11 flex min-w-0 items-center gap-2 py-1 text-sm"
            >
              <input
                type="checkbox"
                className="form-checkbox"
                checked={picked.includes(requirement.id)}
                onChange={() => togglePick(kind, requirement.id)}
              />
              <span className="min-w-0 break-words">
                {requirement.name}
                {!requirement.active && ' (switched off)'}
              </span>
            </label>
          ))}
        </div>
        {!choices.some((r) => picked.includes(r.id)) && (
          <p className="mt-1 text-sm font-medium text-amber-800 dark:text-amber-400">
            Choose at least one. Until you do, nobody is warned about this.
          </p>
        )}
      </fieldset>
    );
  };

  const renderDetails = (kind: ClearanceLapseKind, loaded: ClearanceLapseSettings) => {
    const rule = loaded[kind];
    return (
      <div className="mt-3 space-y-4">
        {isPicked(kind) && renderPicker(kind, loaded[kind].requirement_ids)}
        <div className="flex flex-wrap gap-x-8 gap-y-4">
          {kind === ClearanceLapseKind.MEETINGS && (
            <>
              <NumberField
                label="Lowest attendance allowed"
                value={loaded.meetings.min_pct}
                min={1}
                max={100}
                unit="percent"
                onChange={(min_pct) => change(kind, { min_pct }, true)}
              />
              <NumberField
                label="Counted over the last"
                value={loaded.meetings.months}
                min={1}
                max={36}
                unit="months"
                onChange={(months) => change(kind, { months }, true)}
              />
            </>
          )}
          {'warn_days' in rule && (
            <NumberField
              label="Warn the member"
              value={rule.warn_days}
              min={0}
              max={MAX_DAYS}
              unit="days before"
              onChange={(warn_days) => change(kind, { warn_days }, true)}
            />
          )}
          {'grace_days' in rule && (
            <NumberField
              label="Grace period"
              value={rule.grace_days}
              min={0}
              max={MAX_DAYS}
              unit="days after"
              onChange={(grace_days) => change(kind, { grace_days }, true)}
            />
          )}
        </div>
      </div>
    );
  };

  if (failed) {
    return (
      <div className="alert-warning flex flex-wrap items-center gap-2 text-sm" role="alert">
        <span className="min-w-0 flex-1">What counts against clearance did not load. Retry to see it.</span>
        <button
          type="button"
          className="mobile-touch-target px-2 font-semibold underline"
          onClick={() => setAttempt((n) => n + 1)}
        >
          Retry
        </button>
      </div>
    );
  }
  if (settings === null) {
    return (
      <p role="status" className="text-theme-text-muted text-sm">
        Loading…
      </p>
    );
  }

  // Mirrors the server: with nobody confirming returns, a looser rule here
  // would clear a member by itself.
  const locked = !mayConfirm && settings.automatic_return;

  return (
    <div>
      <fieldset disabled={locked} className="min-w-0">
        <legend className="sr-only">What counts against clearance</legend>
        {LAPSES.filter(({ module }) => isModuleOn(module)).map(({ kind, label, description }) => (
          <section
            key={kind}
            aria-label={label}
            className="border-theme-surface-border border-b py-4 first:pt-0 last:border-b-0"
          >
            <div className="flex items-center justify-between gap-4">
              <div className="min-w-0">
                <p className="text-theme-text-primary text-sm font-medium">{label}</p>
                <p className="text-theme-text-muted text-xs">{description}</p>
              </div>
              <Toggle
                label={label}
                checked={settings[kind].enabled}
                onChange={() => change(kind, { enabled: !ref.current?.[kind].enabled })}
              />
            </div>
            {settings[kind].enabled && renderDetails(kind, settings)}
          </section>
        ))}
      </fieldset>

      <section aria-label="Before and after" className="border-theme-surface-border space-y-4 border-t pt-4">
        <fieldset disabled={locked} className="min-w-0">
          <legend className="sr-only">Notice</legend>
          <NumberField
            label="Shortest notice anyone gets"
            value={settings.minimum_notice_days}
            min={1}
            max={MAX_DAYS}
            unit="days"
            hint="Nobody is put forward sooner than this after they were told, even when the lapse is already past its grace period."
            onChange={(minimum_notice_days) => {
              if (ref.current) update({ ...ref.current, minimum_notice_days }, true);
            }}
          />
        </fieldset>
        <div className="flex items-center justify-between gap-4">
          <div className="min-w-0">
            <p className="text-theme-text-primary text-sm font-medium">Clear a member as soon as everything is fixed</p>
            <p className="text-theme-text-muted text-xs">
              Off, an officer who confirms clearance is told it is fixed and confirms the return. A reason an officer
              wrote themselves always needs an officer.
            </p>
            {!mayConfirm && (
              <p className="text-theme-text-muted text-xs">
                {locked
                  ? 'While this is on, only someone who confirms clearance can change the settings above. You can turn it off.'
                  : 'Only someone who confirms clearance can turn this on.'}
              </p>
            )}
          </div>
          <Toggle
            label="Clear a member as soon as everything is fixed"
            checked={settings.automatic_return}
            disabled={!mayConfirm && !settings.automatic_return}
            onChange={() => {
              if (ref.current) update({ ...ref.current, automatic_return: !ref.current.automatic_return });
            }}
          />
        </div>
      </section>
    </div>
  );
};

export default ClearanceLapsesSettings;
