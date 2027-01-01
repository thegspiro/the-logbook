/**
 * Shift Settings Panel
 *
 * Body of one department-wide scheduling settings section. The nav that selects
 * between sections, and the section's title, belong to the Scheduling
 * Administration header; the URL to SchedulingSettingsPage — this holds the settings state the sections share and
 * delegates rendering to focused card components.
 */

import React, { useState, useMemo, useEffect, useRef } from 'react';
import { Link } from 'react-router';
import toast from 'react-hot-toast';
import { Truck, Users } from 'lucide-react';
import type { ShiftTemplateRecord, SchedulingFeatureSettings, PositionSlot } from '../services/api';
import { schedulingService } from '../services/api';
import { useSchedulingStore } from '../store/schedulingStore';
import type { ShiftSettings } from '../types/shiftSettings';
import { BUILTIN_POSITIONS } from '../types/shiftSettings';
import { getCachedShiftSettings, loadShiftSettings, shiftSettingsService } from '../services/shiftSettingsApi';
import type { SettingsTab } from './schedulingSettingsSections';
import { LOCALLY_SAVED_SECTIONS } from './schedulingSettingsSections';
import { getErrorMessage } from '../../../utils/errorHandling';
import { useConfirm } from '../../../contexts/ConfirmContext';
import { SchedulingNotificationsPanel } from './SchedulingNotificationsPanel';
import { TemplatesOverviewCard } from './TemplatesOverviewCard';
import { ApparatusTypeDefaultsCard } from './ApparatusTypeDefaultsCard';
import { ResourceTypeDefaultsCard } from './ResourceTypeDefaultsCard';
import { DepartmentDefaultsCard } from './DepartmentDefaultsCard';
import { PositionNamesCard } from './PositionNamesCard';
import { MedicalClearanceCard } from './MedicalClearanceCard';
import { SeatTrainersCard } from './SeatTrainersCard';
import { CallTypesCard } from './CallTypesCard';
import { OutreachCreditCard } from './OutreachCreditCard';
import { EligibilitySettingsCard } from './EligibilitySettingsCard';
import { ShiftReportsSettingsPanel } from './ShiftReportsSettingsPanel';
import { PlatoonRosterPanel } from './PlatoonRosterPanel';
import { OutsideApparatusSettings } from './OutsideApparatusSettings';
import { positionLabel } from '../utils/positionLabels';
import { useFirstLoadHold } from '../../../hooks/useFirstLoadHold';
import { FIELD_ERROR_CLASS, FormField } from '../../../components/ux/FormField';
import { placeApiError, useFieldErrors, type FieldErrors, type FieldSpecs } from '../../../hooks/useFieldErrors';
import { saveExceptRefused } from '../../../utils/saveExceptRefused';

/**
 * The three ways a department can record call volume.
 *
 * A radio group rather than the pair of toggles this replaced: the modes are
 * mutually exclusive, and two switches would admit a fourth state
 * ("log individual calls" AND "don't track calls") that means nothing and
 * that the backend would reject.
 *
 * `off` was a valid, documented mode with backend readers from the day call
 * tracking shipped, but the old two-state toggle could only reach `detailed`
 * and `count_only` — so a department that runs no calls, or records them in an
 * RMS, had no way to say so and carried a call log it never used.
 *
 * Each summary states what the mode does to *both* surfaces it governs, the
 * close-out question and the shift panel's call log, because changing this
 * silently adds or removes a section an officer uses every tour.
 */
const CALL_TRACKING_MODE_OPTIONS = [
  {
    value: 'detailed',
    label: 'Log individual calls',
    summary:
      'Officers record each call on the shift panel — type, incident number, times, who responded. The shift’s call count is the number of those records.',
  },
  {
    value: 'count_only',
    label: 'Record a call count at close-out',
    summary:
      'The officer is asked how many calls the apparatus ran, with an optional breakdown by type. No incident detail is collected, and the shift panel carries no call log.',
  },
  {
    value: 'off',
    label: 'Don’t track calls',
    summary:
      'No call log and no close-out question. For a department that records calls in an RMS, or does not run them.',
  },
] as const;

// ─── Component ──────────────────────────────────────────────────────────────

interface ShiftSettingsPanelProps {
  templates: ShiftTemplateRecord[];
  apparatusList: Array<{
    id: string;
    name: string;
    unit_number: string;
    apparatus_type: string;
    positions?: PositionSlot[] | undefined;
  }>;
  onNavigateToTemplates: () => void;
  /** Section to render. Owned by the page so it can mirror it into the URL. */
  activeTab: SettingsTab;
  onTabChange: (tab: SettingsTab) => void;
}

// The typed-number settings, saved from their own card. SchedulingFeatureSettings
// is snake_case, so a 422 names them as written.
type FeatureNumberField = 'max_hours_per_window' | 'hours_window_days' | 'auto_generate_weeks';
const FEATURE_NUMBER_FIELDS: FieldSpecs<FeatureNumberField> = {
  max_hours_per_window: { id: 'overtime-hours-limit', label: 'Hours limit' },
  hours_window_days: { id: 'overtime-window-days', label: 'Window (days)' },
  auto_generate_weeks: { id: 'auto-generate-weeks', label: 'Weeks ahead' },
};

/**
 * A whole number within the bounds SchedulingFeatureSettings enforces
 * (schemas/scheduling.py), or the reason it is not. A blank box is refused:
 * read as Number('') it became 0, which for the hours limit quietly switched
 * the overtime advisory off.
 */
function wholeNumberIn(value: string, min: number, max: number): { value: number } | { error: string } {
  const trimmed = value.trim();
  const n = Number(trimmed);
  if (trimmed === '' || !Number.isInteger(n) || n < min || n > max) {
    return { error: `Enter a whole number from ${min} to ${max}.` };
  }
  return { value: n };
}

export const ShiftSettingsPanel: React.FC<ShiftSettingsPanelProps> = ({
  templates,
  apparatusList,
  onNavigateToTemplates,
  activeTab,
  onTabChange,
}) => {
  const platoonsEnabled = useSchedulingStore((s) => s.platoonsEnabled);
  const loadSettings = useSchedulingStore((s) => s.loadSettings);
  const setPlatoonsEnabled = useSchedulingStore((s) => s.setPlatoonsEnabled);
  const [savingPlatoonToggle, setSavingPlatoonToggle] = useState(false);

  useEffect(() => {
    void loadSettings();
  }, [loadSettings]);

  const handleTogglePlatoons = async (enabled: boolean) => {
    setSavingPlatoonToggle(true);
    try {
      await schedulingService.updateFeatureSettings({ platoons_enabled: enabled });
      setPlatoonsEnabled(enabled);
      toast.success(`Platoon scheduling ${enabled ? 'enabled' : 'disabled'}`);
      if (!enabled && activeTab === 'platoons') onTabChange('general');
    } catch (err) {
      toast.error(getErrorMessage(err, 'Failed to update platoon setting'));
    } finally {
      setSavingPlatoonToggle(false);
    }
  };

  // Department feature settings (overtime advisory + auto-generation).
  const [feature, setFeature] = useState<SchedulingFeatureSettings | null>(null);
  const [savingFeature, setSavingFeature] = useState(false);
  // `!== false`: the feature ships on, so a response that predates the field
  // (an older backend mid-deploy) reads as on, matching what the server does.
  const preShiftWorkEnabled = feature?.pre_shift_work_enabled !== false;
  // Four of the General cards are drawn only once these arrive, above the
  // template and defaults cards, so those wait for the answer rather than
  // being pushed down by it (see useFirstLoadHold).
  const [featureSettled, setFeatureSettled] = useState(false);
  const [featureAttempt, setFeatureAttempt] = useState(0);
  const holdGeneral = useFirstLoadHold(!featureSettled);
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const fs = await schedulingService.getFeatureSettings();
        if (!cancelled) setFeature(fs);
      } catch {
        // The panel still renders the local template settings, and says below
        // which cards are missing.
      } finally {
        if (!cancelled) setFeatureSettled(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [featureAttempt]);
  const featureLoadFailed = featureSettled && !feature && (
    <div className="alert-danger flex flex-wrap items-center justify-between gap-3" role="alert">
      <p>
        {activeTab === 'eligibility'
          ? 'The signup window could not be loaded.'
          : 'The overtime, automatic generation, close-out and call type settings could not be loaded.'}
      </p>
      <button type="button" className="btn-secondary btn-sm" onClick={() => setFeatureAttempt((n) => n + 1)}>
        Try again
      </button>
    </div>
  );

  /** Send a patch and mirror the answer into the store; throws on a refusal. */
  const applyFeature = async (patch: Partial<SchedulingFeatureSettings>) => {
    const updated = await schedulingService.updateFeatureSettings(patch);
    setFeature(updated);
    // Mirror into the store the rest of the app reads. `loadSettings` is a
    // once-per-session cache, so without this an admin who switched call
    // tracking on kept seeing the old close-out — which never asks for a
    // count — while the backend had already moved to count-only and would
    // finalize the shift with none recorded.
    useSchedulingStore.setState({
      platoonsEnabled: updated.platoons_enabled,
      autoGenerateWeeks: updated.auto_generate_enabled ? updated.auto_generate_weeks : null,
      requireEndOfShiftChecks: updated.require_end_of_shift_checks,
      callTrackingMode: updated.call_tracking?.mode || 'detailed',
      // Without this a rename shows the old label everywhere else in the
      // session — loadSettings is a once-per-session cache and will not
      // fetch again.
      callTypeLabels: Object.fromEntries((updated.call_tracking?.call_types ?? []).map((t) => [t.slug, t.label])),
      // The ordered list the call-type pickers offer; without it an added or
      // retired type was missing from, or still offered by, every picker.
      callTypes: updated.call_tracking?.call_types ?? [],
      // `??`, not `||`: 0 means "closes exactly at the start", which `||`
      // would silently replace with the default.
      signupClosesMinutesBefore: updated.signup_closes_minutes_before ?? 0,
      lateSignupGraceMinutes: updated.late_signup_grace_minutes ?? 60,
      settingsLoaded: true,
    });
    return updated;
  };

  const saveFeature = async (patch: Partial<SchedulingFeatureSettings>) => {
    setSavingFeature(true);
    try {
      await applyFeature(patch);
      toast.success('Settings saved');
    } catch (err) {
      // `PUT /scheduling/settings` refuses a call-type list for reasons only it
      // can see — a type a filed shift report still names, or a list over the
      // cap — and names which one. The editor hides delete for a locked type,
      // but from a `call_type_locked` snapshot the browser may have held for an
      // hour, which is the whole reason the server re-checks. Replacing that
      // sentence with "Failed to save settings" left the chief with a refusal
      // and no way to tell which type was blocking it.
      toast.error(getErrorMessage(err, 'Failed to save settings'));
    } finally {
      setSavingFeature(false);
    }
  };

  // The two typed-number cards hold what was typed as text, so a cleared box
  // can be named rather than read as 0. Seeded from the settings when they load.
  const numberErrors = useFieldErrors(FEATURE_NUMBER_FIELDS);
  const [numbers, setNumbers] = useState<Record<FeatureNumberField, string>>({
    max_hours_per_window: '',
    hours_window_days: '',
    auto_generate_weeks: '',
  });
  /** Which card a refusal no field answers for belongs to, and what it said. */
  const [cardError, setCardError] = useState<{ card: 'overtime' | 'generation'; message: string } | null>(null);
  // Seeded once, when the settings first arrive: a save's answer must not
  // overwrite a refused value the officer is still fixing.
  const numbersSeeded = useRef(false);
  useEffect(() => {
    if (!feature || numbersSeeded.current) return;
    numbersSeeded.current = true;
    setNumbers({
      max_hours_per_window: String(feature.max_hours_per_window ?? 0),
      hours_window_days: String(feature.hours_window_days),
      auto_generate_weeks: String(feature.auto_generate_weeks),
    });
  }, [feature]);

  const typeNumber = (field: FeatureNumberField, value: string) => {
    setNumbers((prev) => ({ ...prev, [field]: value }));
    numberErrors.setError(field, null);
  };

  /**
   * Save one card's numbers. Each is checked before anything is sent and named
   * on its box (forms review F-3). A setting is saved on its own key, so the
   * card's other number still saves when one is refused (owner rule,
   * 2026-11-05); a 422 on one is resent without it.
   */
  const saveNumbers = async (card: 'overtime' | 'generation', fields: readonly FeatureNumberField[]) => {
    const bounds: Record<FeatureNumberField, [number, number]> = {
      max_hours_per_window: [0, 336],
      hours_window_days: [1, 31],
      auto_generate_weeks: [1, 52],
    };
    const payload: Record<string, unknown> = {};
    const refused: FieldErrors<FeatureNumberField> = {};
    for (const field of fields) {
      const [min, max] = bounds[field];
      const checked = wholeNumberIn(numbers[field], min, max);
      if ('error' in checked) refused[field] = checked.error;
      else payload[field] = checked.value;
    }
    setCardError(null);
    numberErrors.setErrors(refused);
    if (Object.keys(payload).length === 0) {
      numberErrors.focusFirst(refused);
      return;
    }
    setSavingFeature(true);
    try {
      const { refused: held } = await saveExceptRefused<FeatureNumberField, SchedulingFeatureSettings>({
        payload,
        refused,
        send: (body) => applyFeature(body),
        place: (err) => placeApiError(FEATURE_NUMBER_FIELDS, err),
      });
      numberErrors.setErrors(held);
      if (Object.keys(held).length > 0) {
        numberErrors.focusFirst(held);
        setCardError({ card, message: 'Saved, except the flagged setting, which keeps its stored value.' });
      } else {
        toast.success('Settings saved');
      }
    } catch (err) {
      // Said in the card that sent it, not in a toast that leaves.
      setCardError({ card, message: getErrorMessage(err, 'Could not save these settings. Try again.') });
    } finally {
      setSavingFeature(false);
    }
  };

  // Paint immediately from the cached/mirrored value, then replace with the
  // department-wide copy from the backend. migrateLocal: this panel requires
  // scheduling.manage, so if the backend has never stored settings but this
  // browser has a mirror explicitly scoped to the current organization, that
  // copy is pushed up once. Untagged legacy copies are ignored.
  const [settings, setSettings] = useState<ShiftSettings>(() => getCachedShiftSettings());
  const [saved, setSaved] = useState(false);
  const [saving, setSaving] = useState(false);
  // Save writes the whole object, so it waits for the department's copy: a
  // failed load showed the built-in defaults as theirs, and Save wrote them
  // over the stored settings.
  const [settingsLoad, setSettingsLoad] = useState<'loading' | 'loaded' | 'failed'>('loading');
  const [settingsLoadAttempt, setSettingsLoadAttempt] = useState(0);
  const { confirm } = useConfirm();

  useEffect(() => {
    let cancelled = false;
    setSettingsLoad('loading');
    void (async () => {
      try {
        const loaded = await loadShiftSettings({ migrateLocal: true, failClosed: true });
        if (cancelled) return;
        setSettings(loaded);
        setSettingsLoad('loaded');
      } catch {
        if (!cancelled) setSettingsLoad('failed');
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [settingsLoadAttempt]);

  // Normalize apparatus positions to flat strings for child components
  const normalizedApparatusList = useMemo(
    () =>
      apparatusList.map((a) => ({
        ...a,
        positions: a.positions?.map((p) => p.position),
      })),
    [apparatusList]
  );

  // All position options (built-in + custom)
  const allPositionOptions = useMemo(() => {
    const builtIn = BUILTIN_POSITIONS.map((p) => ({ ...p }));
    const custom = settings.customPositions.filter((cp) => !builtIn.some((bp) => bp.value === cp.value));
    return [...builtIn, ...custom];
  }, [settings.customPositions]);

  const handleSave = async () => {
    setSaving(true);
    try {
      const persisted = await shiftSettingsService.saveShiftSettings(settings);
      setSettings(persisted);
      setSaved(true);
      setTimeout(() => setSaved(false), 2000);
    } catch (err) {
      toast.error(getErrorMessage(err, 'Failed to save settings'));
    } finally {
      setSaving(false);
    }
  };

  const handleReset = async () => {
    // Department-wide, for every member at once.
    const agreed = await confirm({
      title: 'Reset shift settings?',
      message:
        "This replaces the department's custom positions, default shift length and staffing, seat trainer cards, medical clearance rules, and apparatus and resource defaults with the built-in ones, for everyone.",
      confirmLabel: 'Reset settings',
      cancelLabel: 'Keep settings',
    });
    if (!agreed) return;
    setSaving(true);
    try {
      const defaults = await shiftSettingsService.resetShiftSettings();
      setSettings(defaults);
    } catch (err) {
      toast.error(getErrorMessage(err, 'Failed to reset settings'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* ─── General Tab ─── */}
      {activeTab === 'general' && (
        // While held, everything after the platoon card — its first child — is invisible.
        <div
          data-testid="general-settings"
          className={`space-y-6 ${holdGeneral ? '[&>*:not(:first-child)]:invisible' : ''}`}
        >
          <div className="card-secondary p-4 sm:p-5">
            <div className="flex items-center justify-between gap-4">
              <div>
                <h3 className="text-theme-text-primary flex items-center gap-2 text-base font-semibold">
                  <Users className="h-4 w-4" /> Platoon Scheduling
                </h3>
                <p className="text-theme-text-muted mt-1 text-sm">
                  Enable platoon (A/B/C) rotations: assign members to platoons, build shifts per platoon, and show
                  platoon rosters on shifts.
                </p>
              </div>
              {/* `!!` on every aria-checked in this panel, and it is load-bearing.
                  These flags are typed `boolean`, but the type is an assertion
                  about a wire format, not a check of one: a response that omits
                  the field leaves `undefined`, and React drops an attribute set
                  to undefined entirely. A `role="switch"` with no `aria-checked`
                  is not announced as off — it is announced with no state at all,
                  while the track beside it paints a confident "off" from the same
                  undefined. Coercing makes what a screen reader hears and what
                  the pixels say come from one truthiness test. */}
              <button
                type="button"
                role="switch"
                aria-label="Platoon scheduling"
                aria-checked={!!platoonsEnabled}
                disabled={savingPlatoonToggle}
                onClick={() => {
                  void handleTogglePlatoons(!platoonsEnabled);
                }}
                className={`toggle-track-sm ${platoonsEnabled ? 'bg-theme-accent-red' : 'bg-theme-surface-border'}`}
              >
                <span className={`toggle-knob-sm ${platoonsEnabled ? 'translate-x-6' : 'translate-x-1'}`} />
              </button>
            </div>
          </div>

          {featureLoadFailed}

          {feature && (
            <div className="card-secondary p-4 sm:p-5">
              <h3 className="text-theme-text-primary text-base font-semibold">Overtime advisory</h3>
              <p className="text-theme-text-muted mt-1 text-sm">
                Warn, without blocking, when you assign a member whose scheduled hours within the window exceed the
                limit. Set the limit to 0 to turn this off.
              </p>
              <form
                noValidate
                onSubmit={(e) => {
                  e.preventDefault();
                  void saveNumbers('overtime', ['max_hours_per_window', 'hours_window_days']);
                }}
                className="mt-3 flex flex-wrap items-start gap-4"
              >
                <FormField
                  id={FEATURE_NUMBER_FIELDS.max_hours_per_window.id}
                  label="Hours limit"
                  labelClassName="text-theme-text-secondary mb-1 block text-xs font-medium"
                  error={numberErrors.errors.max_hours_per_window}
                  className="w-40"
                >
                  {(field) => (
                    <input
                      {...field}
                      type="number"
                      inputMode="numeric"
                      min="0"
                      max="336"
                      step="1"
                      value={numbers.max_hours_per_window}
                      onChange={(e) => typeNumber('max_hours_per_window', e.target.value)}
                      className="form-input w-28"
                    />
                  )}
                </FormField>
                <FormField
                  id={FEATURE_NUMBER_FIELDS.hours_window_days.id}
                  label="Window (days)"
                  labelClassName="text-theme-text-secondary mb-1 block text-xs font-medium"
                  error={numberErrors.errors.hours_window_days}
                  className="w-40"
                >
                  {(field) => (
                    <input
                      {...field}
                      type="number"
                      inputMode="numeric"
                      min="1"
                      max="31"
                      step="1"
                      value={numbers.hours_window_days}
                      onChange={(e) => typeNumber('hours_window_days', e.target.value)}
                      className="form-input w-28"
                    />
                  )}
                </FormField>
                <button
                  type="submit"
                  disabled={savingFeature}
                  className="btn-primary mt-5 px-4 py-2 text-sm disabled:opacity-50"
                >
                  Save
                </button>
              </form>
              {cardError?.card === 'overtime' && (
                <p role="alert" className={`mt-2 text-sm ${FIELD_ERROR_CLASS}`}>
                  {cardError.message}
                </p>
              )}
            </div>
          )}

          {feature && (
            <div className="card-secondary p-4 sm:p-5">
              <div className="flex items-center justify-between gap-4">
                <div>
                  <h3 className="text-theme-text-primary text-base font-semibold">Automatic shift generation</h3>
                  <p className="text-theme-text-muted mt-1 text-sm">
                    Keep active patterns generating shifts ahead automatically, so upcoming shifts appear without
                    pressing “generate”.
                  </p>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-label="Automatic shift generation"
                  aria-checked={!!feature.auto_generate_enabled}
                  disabled={savingFeature}
                  onClick={() => {
                    void saveFeature({ auto_generate_enabled: !feature.auto_generate_enabled });
                  }}
                  className={`toggle-track-sm ${
                    feature.auto_generate_enabled ? 'bg-theme-accent-red' : 'bg-theme-surface-border'
                  }`}
                >
                  <span
                    className={`toggle-knob-sm ${feature.auto_generate_enabled ? 'translate-x-6' : 'translate-x-1'}`}
                  />
                </button>
              </div>
              {feature.auto_generate_enabled && (
                <>
                  <form
                    noValidate
                    onSubmit={(e) => {
                      e.preventDefault();
                      void saveNumbers('generation', ['auto_generate_weeks']);
                    }}
                    className="mt-3 flex flex-wrap items-start gap-4"
                  >
                    <FormField
                      id={FEATURE_NUMBER_FIELDS.auto_generate_weeks.id}
                      label="Weeks ahead"
                      labelClassName="text-theme-text-secondary mb-1 block text-xs font-medium"
                      error={numberErrors.errors.auto_generate_weeks}
                      className="w-40"
                    >
                      {(field) => (
                        <input
                          {...field}
                          type="number"
                          inputMode="numeric"
                          min="1"
                          max="52"
                          step="1"
                          value={numbers.auto_generate_weeks}
                          onChange={(e) => typeNumber('auto_generate_weeks', e.target.value)}
                          className="form-input w-28"
                        />
                      )}
                    </FormField>
                    <button
                      type="submit"
                      disabled={savingFeature}
                      className="btn-primary mt-5 px-4 py-2 text-sm disabled:opacity-50"
                    >
                      Save
                    </button>
                  </form>
                  {cardError?.card === 'generation' && (
                    <p role="alert" className={`mt-2 text-sm ${FIELD_ERROR_CLASS}`}>
                      {cardError.message}
                    </p>
                  )}
                </>
              )}
            </div>
          )}

          {feature && (
            <div className="card-secondary space-y-4 p-4 sm:p-5">
              <h3 className="text-theme-text-primary text-base font-semibold">Shift close-out rules</h3>
              {!feature.require_end_of_shift_checks && (
                <div className="text-theme-text-secondary rounded-lg border border-sky-500/20 bg-sky-500/5 p-3 text-sm">
                  <p className="font-medium text-sky-700 dark:text-sky-300">
                    Tip: require end-of-shift checks before finalizing
                  </p>
                  <p className="mt-0.5">
                    It&apos;s off by default. Turn it on so every apparatus is checked ready at the end of each shift
                    and your equipment records stay complete.
                  </p>
                </div>
              )}
              <div className="flex items-center justify-between gap-4">
                <div>
                  {/* Wraps so the badge drops under the label on a phone rather than
                      squeezing it to one word per line. */}
                  <p className="text-theme-text-primary flex flex-wrap items-center gap-x-2 gap-y-1 text-sm font-medium">
                    Require end-of-shift equipment checks
                    <span className="rounded-full bg-sky-500/10 px-1.5 py-0.5 text-[10px] font-semibold tracking-wide text-sky-700 uppercase dark:text-sky-300">
                      Recommended
                    </span>
                  </p>
                  <p className="text-theme-text-muted mt-0.5 text-sm">
                    Block finalizing a shift while any end-of-shift check is outstanding. Officers can still override
                    with a logged reason.
                  </p>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-label="Require end-of-shift equipment checks"
                  aria-checked={!!feature.require_end_of_shift_checks}
                  disabled={savingFeature}
                  onClick={() => {
                    void saveFeature({ require_end_of_shift_checks: !feature.require_end_of_shift_checks });
                  }}
                  className={`toggle-track-sm ${
                    feature.require_end_of_shift_checks ? 'bg-theme-accent-red' : 'bg-theme-surface-border'
                  }`}
                >
                  <span
                    className={`toggle-knob-sm ${
                      feature.require_end_of_shift_checks ? 'translate-x-6' : 'translate-x-1'
                    }`}
                  />
                </button>
              </div>
              <div className="border-theme-surface-border/60 border-t pt-4">
                <p className="text-theme-text-primary text-sm font-medium">How calls are recorded</p>
                <p className="text-theme-text-muted mt-0.5 text-sm">
                  Sets what officers are asked at close-out, and whether the shift panel has a call log. Switching never
                  deletes anything: calls already recorded stay visible and can still be removed.
                </p>
                <div role="radiogroup" aria-label="How calls are recorded" className="mt-3 space-y-2">
                  {CALL_TRACKING_MODE_OPTIONS.map((option) => {
                    // A missing setting reads as `detailed`, never `off` — the
                    // absence of a stored mode means "what this department has
                    // always done", not "stop tracking" (CLAUDE.md pitfall #19).
                    const selected = (feature.call_tracking?.mode ?? 'detailed') === option.value;
                    return (
                      <label
                        key={option.value}
                        className={`flex cursor-pointer items-start gap-3 rounded-lg border p-3 transition-colors ${
                          selected
                            ? 'border-theme-accent-red bg-theme-accent-red-muted'
                            : 'border-theme-surface-border hover:bg-theme-surface-hover'
                        }`}
                      >
                        <input
                          type="radio"
                          name="call-tracking-mode"
                          value={option.value}
                          checked={selected}
                          // Named by the option alone, described by the
                          // summary. Wrapping both in the <label> — the shape
                          // this card pattern is usually written in — makes the
                          // control's accessible name the label *and* the whole
                          // explanatory paragraph, so a screen reader reads a
                          // sentence where it should read "Log individual
                          // calls, radio button, 1 of 3".
                          aria-labelledby={`call-mode-${option.value}-label`}
                          aria-describedby={`call-mode-${option.value}-summary`}
                          disabled={savingFeature}
                          onChange={() => {
                            // Send the existing type list back untouched: the
                            // payload replaces the whole call_tracking object,
                            // so omitting it would wipe the department's own
                            // call types — including under `off`, where they
                            // are inert rather than gone and come back intact
                            // the moment count-only is selected again.
                            void saveFeature({
                              call_tracking: {
                                mode: option.value,
                                call_types: feature.call_tracking?.call_types ?? [],
                              },
                            });
                          }}
                          className="mt-0.5 shrink-0"
                        />
                        <span className="min-w-0">
                          <span
                            id={`call-mode-${option.value}-label`}
                            className="text-theme-text-primary block text-sm font-medium"
                          >
                            {option.label}
                          </span>
                          <span
                            id={`call-mode-${option.value}-summary`}
                            className="text-theme-text-secondary block text-xs"
                          >
                            {option.summary}
                          </span>
                        </span>
                      </label>
                    );
                  })}
                </div>
              </div>
              <div className="border-theme-surface-border/60 flex items-center justify-between gap-4 border-t pt-4">
                <div>
                  <p className="text-theme-text-primary text-sm font-medium">
                    Enforce EVOC for drivers
                    {/* emerald-800, not the -700 this started at: axe measured
                        the -700 against the tinted pill behind it at under
                        4.5:1, and at 10px there is no large-text exemption to
                        fall back on. -800 with -400 in dark is the pairing the
                        rest of the app's status badges already use. */}
                    <span className="ml-2 rounded bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-800 dark:text-emerald-400">
                      Safety
                    </span>
                  </p>
                  <p className="text-theme-text-muted mt-0.5 text-sm">
                    Block assigning or signing up a driver who lacks the EVOC level their apparatus requires. A chief
                    can approve a time-boxed exception for parades and special events. Turning this off downgrades the
                    check to an advisory warning.
                  </p>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-label="Enforce EVOC for drivers"
                  aria-checked={!!feature.enforce_evoc}
                  disabled={savingFeature}
                  onClick={() => {
                    void saveFeature({ enforce_evoc: !feature.enforce_evoc });
                  }}
                  className={`toggle-track-sm ${feature.enforce_evoc ? 'bg-theme-accent-red' : 'bg-theme-surface-border'}`}
                >
                  <span className={`toggle-knob-sm ${feature.enforce_evoc ? 'translate-x-6' : 'translate-x-1'}`} />
                </button>
              </div>
              <div className="border-theme-surface-border/60 flex items-center justify-between gap-4 border-t pt-4">
                <div>
                  <p className="text-theme-text-primary text-sm font-medium">
                    Require approval for outside-department shifts
                  </p>
                  <p className="text-theme-text-muted mt-0.5 text-sm">
                    A shift a member logs with another department waits for a scheduling officer to approve it before
                    its hours count toward totals and compliance. Officers are emailed when one is waiting. Off, an
                    entry counts as soon as it is logged and officers can still reject it.
                  </p>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-label="Require approval for outside-department shifts"
                  aria-checked={!!feature.external_shifts_require_approval}
                  disabled={savingFeature}
                  onClick={() => {
                    void saveFeature({ external_shifts_require_approval: !feature.external_shifts_require_approval });
                  }}
                  className={`toggle-track-sm ${
                    feature.external_shifts_require_approval ? 'bg-theme-accent-red' : 'bg-theme-surface-border'
                  }`}
                >
                  <span
                    className={`toggle-knob-sm ${
                      feature.external_shifts_require_approval ? 'translate-x-6' : 'translate-x-1'
                    }`}
                  />
                </button>
              </div>
              <div className="border-theme-surface-border/60 flex items-center justify-between gap-4 border-t pt-4">
                <div>
                  <p className="text-theme-text-primary text-sm font-medium">Restrict check-in to assigned members</p>
                  <p className="text-theme-text-muted mt-0.5 text-sm">
                    Only members rostered on a shift can check in (open shifts are exempt), so attendance matches the
                    crew.
                  </p>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-label="Restrict check-in to assigned members"
                  aria-checked={!!feature.restrict_checkin_to_assigned}
                  disabled={savingFeature}
                  onClick={() => {
                    void saveFeature({ restrict_checkin_to_assigned: !feature.restrict_checkin_to_assigned });
                  }}
                  className={`toggle-track-sm ${
                    feature.restrict_checkin_to_assigned ? 'bg-theme-accent-red' : 'bg-theme-surface-border'
                  }`}
                >
                  <span
                    className={`toggle-knob-sm ${
                      feature.restrict_checkin_to_assigned ? 'translate-x-6' : 'translate-x-1'
                    }`}
                  />
                </button>
              </div>
              <div className="border-theme-surface-border/60 flex items-center justify-between gap-4 border-t pt-4">
                <div>
                  <p className="text-theme-text-primary text-sm font-medium">Allow pre-shift work</p>
                  <p className="text-theme-text-muted mt-0.5 text-sm">
                    A member who scans the vehicle before check-in opens can time prep work, like an early equipment
                    check, against an upcoming shift. An officer approves the time before it counts toward hours.
                  </p>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-label="Allow pre-shift work"
                  aria-checked={preShiftWorkEnabled}
                  disabled={savingFeature}
                  onClick={() => {
                    void saveFeature({ pre_shift_work_enabled: !preShiftWorkEnabled });
                  }}
                  className={`toggle-track-sm ${preShiftWorkEnabled ? 'bg-theme-accent-red' : 'bg-theme-surface-border'}`}
                >
                  <span className={`toggle-knob-sm ${preShiftWorkEnabled ? 'translate-x-6' : 'translate-x-1'}`} />
                </button>
              </div>
            </div>
          )}
          {feature && (
            <CallTypesCard
              types={feature.call_tracking?.call_types ?? []}
              usage={feature.call_type_usage ?? {}}
              locked={feature.call_type_locked ?? []}
              mode={feature.call_tracking?.mode ?? 'detailed'}
              saving={savingFeature}
              onSave={(call_types) =>
                saveFeature({
                  call_tracking: { mode: feature.call_tracking?.mode ?? 'detailed', call_types },
                })
              }
            />
          )}
          <TemplatesOverviewCard templates={templates} onNavigateToTemplates={onNavigateToTemplates} />
          <DepartmentDefaultsCard settings={settings} onSettingsChange={setSettings} />
          <PositionNamesCard
            settings={settings}
            onSettingsChange={setSettings}
            allPositionOptions={allPositionOptions}
          />
          <SeatTrainersCard settings={settings} onSettingsChange={setSettings} />
          <MedicalClearanceCard settings={settings} onSettingsChange={setSettings} />

          <OutreachCreditCard />
        </div>
      )}

      {/* ─── Apparatus Tab ─── */}
      {activeTab === 'apparatus' && (
        <div className="space-y-6">
          <ApparatusTypeDefaultsCard
            settings={settings}
            onSettingsChange={setSettings}
            allPositionOptions={allPositionOptions}
            apparatusList={normalizedApparatusList}
          />
          <ResourceTypeDefaultsCard
            settings={settings}
            onSettingsChange={setSettings}
            allPositionOptions={allPositionOptions}
          />

          {/* Apparatus Inventory */}
          <div className="card-secondary p-4 sm:p-5">
            <h3 className="text-theme-text-primary mb-3 text-base font-semibold">Apparatus Inventory</h3>
            {normalizedApparatusList.length === 0 ? (
              <p className="text-theme-text-muted text-sm">
                No apparatus set up yet. You can still create shifts without one.
              </p>
            ) : (
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                {normalizedApparatusList.map((a) => (
                  <div key={a.id} className="bg-theme-surface-hover/50 flex items-center gap-3 rounded-lg p-3">
                    <Truck className="h-4 w-4 shrink-0 text-red-500" />
                    <div className="min-w-0">
                      <p className="text-theme-text-primary truncate text-sm font-medium">
                        {a.unit_number} — {a.name}
                      </p>
                      <p className="text-theme-text-muted text-xs capitalize">{a.apparatus_type}</p>
                      {a.positions && a.positions.length > 0 && (
                        <div className="mt-1 flex flex-wrap gap-1">
                          {a.positions.map((pos, i) => (
                            <span
                              key={i}
                              className="rounded-sm bg-red-500/10 px-1.5 py-0.5 text-[10px] text-red-700 dark:text-red-400"
                            >
                              {positionLabel(pos)}
                            </span>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* ─── Platoons Tab ─── */}
      {activeTab === 'platoons' && (
        <div className="space-y-6">
          <div className="flex justify-end">
            <Link
              to="/scheduling/admin/platoons"
              className="border-theme-surface-border text-theme-text-secondary hover:bg-theme-surface-hover mobile-touch-target gap-1.5 rounded-lg border px-3 text-sm"
            >
              <Users className="h-4 w-4" /> Department platoon overview
            </Link>
          </div>
          <PlatoonRosterPanel />
        </div>
      )}

      {/* ─── Eligibility Tab ─── */}
      {activeTab === 'eligibility' && (
        <div className="space-y-6">
          <EligibilitySettingsCard />
          {featureLoadFailed}
          {feature && (
            <div className="card space-y-4 p-5">
              <div>
                <h3 className="text-theme-text-primary text-base font-semibold">Signup window</h3>
                <p className="text-theme-text-muted mt-0.5 text-sm">
                  When a shift stops taking signups. A scheduling admin can always add someone, whatever these are set
                  to, and any officer can reopen signup on a single shift.
                </p>
              </div>

              {/* Selects rather than number inputs on purpose: 0 is a
                  meaningful value here — it means "closes exactly at the
                  start" — so an admin who cleared a number field would
                  silently impose the tightest possible setting. */}
              <div className="border-theme-surface-border/60 flex flex-wrap items-center justify-between gap-4 border-t pt-4">
                <div>
                  <p className="text-theme-text-primary text-sm font-medium">Members can sign up until</p>
                  <p className="text-theme-text-muted mt-0.5 text-sm">
                    After this, members can no longer sign themselves up.
                  </p>
                </div>
                <select
                  aria-label="Members can sign up until"
                  disabled={savingFeature}
                  value={String(feature.signup_closes_minutes_before ?? 0)}
                  onChange={(e) => {
                    void saveFeature({ signup_closes_minutes_before: Number(e.target.value) });
                  }}
                  className="form-input w-56"
                >
                  <option value="0">The shift starts</option>
                  <option value="15">15 minutes before it starts</option>
                  <option value="30">30 minutes before it starts</option>
                  <option value="60">1 hour before it starts</option>
                  <option value="120">2 hours before it starts</option>
                  <option value="1440">1 day before it starts</option>
                </select>
              </div>

              <div className="border-theme-surface-border/60 flex flex-wrap items-center justify-between gap-4 border-t pt-4">
                <div>
                  <p className="text-theme-text-primary text-sm font-medium">Officers can add members until</p>
                  <p className="text-theme-text-muted mt-0.5 text-sm">
                    How long after the start an officer can still add someone who turned up. After that, only a
                    scheduling admin can.
                  </p>
                </div>
                <select
                  aria-label="Officers can add members until"
                  disabled={savingFeature}
                  value={String(feature.late_signup_grace_minutes ?? 60)}
                  onChange={(e) => {
                    void saveFeature({ late_signup_grace_minutes: Number(e.target.value) });
                  }}
                  className="form-input w-56"
                >
                  <option value="0">The shift starts</option>
                  <option value="15">15 minutes after it starts</option>
                  <option value="30">30 minutes after it starts</option>
                  <option value="60">1 hour after it starts</option>
                  <option value="240">4 hours after it starts</option>
                  <option value="1440">1 day after it starts</option>
                </select>
              </div>
            </div>
          )}
        </div>
      )}

      {/* ─── Notifications Tab ─── */}
      {activeTab === 'notifications' && (
        <div className="space-y-6">
          <SchedulingNotificationsPanel />
        </div>
      )}

      {/* ─── Shift Reports Tab ─── */}
      {activeTab === 'shift-reports' && (
        <div className="space-y-6">
          <ShiftReportsSettingsPanel />
        </div>
      )}

      {/* ─── Outside Apparatus Tab ─── */}
      {activeTab === 'outside-apparatus' && <OutsideApparatusSettings />}

      {/* Save Actions — only on the sections this button actually writes. */}
      {LOCALLY_SAVED_SECTIONS.includes(activeTab) && settingsLoad === 'failed' && (
        <div className="alert-danger flex flex-wrap items-center justify-between gap-3" role="alert">
          <p>
            The department&apos;s shift settings could not be loaded, so what is shown may not be theirs. Saving is off
            until they load.
          </p>
          <button type="button" className="btn-secondary btn-sm" onClick={() => setSettingsLoadAttempt((n) => n + 1)}>
            Try again
          </button>
        </div>
      )}
      {LOCALLY_SAVED_SECTIONS.includes(activeTab) && (
        <div className="border-theme-surface-border flex items-center justify-between border-t pt-4">
          <button
            onClick={() => {
              void handleReset();
            }}
            disabled={saving || settingsLoad !== 'loaded'}
            className="text-theme-text-muted hover:text-theme-text-primary mobile-touch-target text-sm transition-colors disabled:opacity-50"
          >
            Reset to defaults
          </button>
          <div className="flex items-center gap-3">
            {saved && (
              <span className="text-sm text-green-700 dark:text-green-400" role="status" aria-live="polite">
                Settings saved
              </span>
            )}
            <button
              onClick={() => {
                void handleSave();
              }}
              disabled={saving || settingsLoad !== 'loaded'}
              className="btn-primary px-6 py-2 text-sm disabled:opacity-50"
            >
              Save Settings
            </button>
          </div>
        </div>
      )}
    </div>
  );
};

export default ShiftSettingsPanel;
