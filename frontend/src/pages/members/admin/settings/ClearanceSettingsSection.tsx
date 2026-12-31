/**
 * Clearance to Staff: what counts against it, and what each reason for being
 * not cleared stops.
 *
 * A crew seat is not a switch. Every reason except leave stops one, because
 * that is what "not cleared to staff" means, and an officer cannot assign a
 * member during a leave whatever is chosen here (owner decision 2026-12-27).
 * Rows for a module the department has switched off are left out; their stored
 * choices are still sent back unchanged.
 *
 * Writes its own endpoint (`PATCH /organization/settings/clearance`) with every
 * switch below every time. The training choices share that endpoint and are
 * saved by their own component.
 */

import React, { useEffect, useRef, useState } from 'react';
import { organizationService } from '../../../../services/userServices';
import { staffingClearanceService } from '../../../../services/staffingClearanceService';
import type { ClearanceSettings, ClearanceStops } from '../../../../types/user';
import { ClearanceActivity } from '../../../../constants/clearance';
import { CLEARANCE_REASON_LABELS, ClearanceReason } from '../../../../constants/enums';
import { useEnabledModules } from '../../../../hooks/useEnabledModules';
import ClearanceLapsesSettings from './ClearanceLapsesSettings';
import ClearanceTrainingSettings from './ClearanceTrainingSettings';
import { SettingsPanelHead } from '../../../../components/settings/SettingsPanelHead';
import { SettingsToggle as Toggle } from '../../../../components/settings/SettingsToggle';

interface Choice {
  activity: ClearanceActivity;
  label: string;
  description: string;
  /** The module the row is about; it is hidden while that module is off. */
  module?: string;
}

const TRAINING_SEATS: Choice = {
  activity: ClearanceActivity.TRAINING_SEATS,
  label: 'Stop training seats',
  description: 'They cannot ride as a trainee, by signing up or by being assigned.',
  module: 'scheduling',
};

const LEAVE_SIGNUP: Choice = {
  activity: ClearanceActivity.SHIFT_SIGNUP,
  label: 'Stop shift sign-up during the leave',
  description:
    'They cannot sign themselves up for a shift inside the leave dates. Before and after the leave they always can.',
  module: 'scheduling',
};

const EVERY_REASON: Choice[] = [
  {
    activity: ClearanceActivity.EVENTS,
    label: 'Stop events',
    description:
      'They cannot RSVP or check themselves in to events, or sign up for community outreach. Training is never stopped, and an officer can still add them.',
  },
  {
    activity: ClearanceActivity.REIMBURSEMENTS,
    label: 'Stop reimbursement requests',
    description: 'They cannot start or submit a request. Requests already submitted carry on.',
    module: 'finance',
  },
  {
    activity: ClearanceActivity.STORE_ORDERS,
    label: 'Stop department store orders',
    description: 'They cannot place an order. Orders already placed carry on.',
    module: 'storefront',
  },
];

const REASONS: { reason: ClearanceReason; fixed: string; choices: Choice[] }[] = [
  {
    reason: ClearanceReason.IN_TRAINING,
    fixed: 'Crew seats are always stopped.',
    choices: [TRAINING_SEATS, ...EVERY_REASON],
  },
  {
    reason: ClearanceReason.OUT_OF_COMPLIANCE,
    fixed: 'Crew seats are always stopped.',
    choices: [TRAINING_SEATS, ...EVERY_REASON],
  },
  {
    reason: ClearanceReason.OFFICER_DECISION,
    fixed: 'Crew seats are always stopped.',
    choices: [TRAINING_SEATS, ...EVERY_REASON],
  },
  {
    reason: ClearanceReason.ON_LEAVE,
    fixed: 'An officer can never assign them to a shift during the leave.',
    choices: [LEAVE_SIGNUP, ...EVERY_REASON],
  },
];

interface Props {
  /** The page's autosave; see ContactVisibilitySection for why it is not our own. */
  save: (saver: () => Promise<unknown>) => void;
  saveDebounced: (key: string, saver: () => Promise<unknown>) => void;
}

const ClearanceSettingsSection: React.FC<Props> = ({ save, saveDebounced }) => {
  const { isModuleOn } = useEnabledModules();
  // Null until the choices land. The switches do not all start off, so there
  // is no honest value to draw before then.
  const [stops, setStops] = useState<ClearanceStops | null>(null);
  const [training, setTraining] = useState<Omit<ClearanceSettings, 'stops'> | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const ref = useRef<ClearanceStops>({});

  useEffect(() => {
    let cancelled = false;
    setFailed(false);
    void (async () => {
      try {
        const section = (await organizationService.getSettings()).clearance;
        const loaded = section?.stops;
        if (cancelled) return;
        // The server always sends every choice, defaults included.
        if (!loaded) {
          setFailed(true);
          return;
        }
        ref.current = loaded;
        setStops(loaded);
        setTraining({
          new_members_start_not_cleared: section.new_members_start_not_cleared,
          clearing_program_ids: section.clearing_program_ids,
        });
      } catch {
        if (!cancelled) setFailed(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [attempt]);

  const toggle = (reason: ClearanceReason, activity: ClearanceActivity) => {
    const chosen = ref.current[reason] ?? {};
    const next = { ...ref.current, [reason]: { ...chosen, [activity]: !chosen[activity] } };
    ref.current = next;
    setStops(next);
    // `ref.current`, not `next`: the page's retry re-runs every failed saver,
    // and one holding this click's values would undo any later change.
    save(() => staffingClearanceService.updateClearanceSettings({ stops: ref.current }));
  };

  return (
    <div>
      <SettingsPanelHead
        title="Clearance to Staff"
        description="What counts against a member's clearance to staff an apparatus, and what they cannot do while they are not cleared. They can always sign in and sign up for training."
      />
      <h3 className="text-theme-text-primary text-base font-semibold">What counts against clearance</h3>
      <p className="text-theme-text-secondary mt-1 mb-4 text-sm">
        The member is emailed first. If it is still not fixed when their time runs out, the officers who confirm
        clearance are asked to decide. Nobody becomes not cleared until one of them does. Turning one off withdraws its
        warnings, but not a decision an officer has already made.
      </p>
      <ClearanceLapsesSettings save={save} saveDebounced={saveDebounced} />

      {training && (
        <>
          <h3 className="text-theme-text-primary mt-8 mb-4 text-base font-semibold">Members in training</h3>
          <ClearanceTrainingSettings initial={training} save={save} />
        </>
      )}

      <h3 className="text-theme-text-primary mt-8 text-base font-semibold">
        What a member who is not cleared cannot do
      </h3>
      <p className="text-theme-text-secondary mt-1 mb-4 text-sm">
        Set for each reason. When more than one applies, anything either one stops is stopped. A change applies from now
        on: seats, RSVPs and orders members already have are kept.
      </p>
      {failed ? (
        <div className="alert-warning flex flex-wrap items-center gap-2 text-sm" role="alert">
          <span className="min-w-0 flex-1">
            These settings did not load. Retry to see what your department has chosen.
          </span>
          <button
            type="button"
            className="mobile-touch-target px-2 font-semibold underline"
            onClick={() => setAttempt((n) => n + 1)}
          >
            Retry
          </button>
        </div>
      ) : stops === null ? (
        <p role="status" className="text-theme-text-muted text-sm">
          Loading…
        </p>
      ) : (
        <div className="space-y-6">
          {REASONS.map(({ reason, fixed, choices }) => (
            <section key={reason} aria-labelledby={`clearance-${reason}`}>
              <h4 id={`clearance-${reason}`} className="text-theme-text-primary text-sm font-semibold">
                {CLEARANCE_REASON_LABELS[reason]}
              </h4>
              <p className="text-theme-text-muted mt-0.5 text-xs">{fixed}</p>
              {choices
                .filter((choice) => !choice.module || isModuleOn(choice.module))
                .map((choice) => (
                  <div
                    key={choice.activity}
                    className="border-theme-surface-border flex items-center justify-between gap-4 border-b py-3 last:border-b-0"
                  >
                    <div className="min-w-0">
                      <p className="text-theme-text-primary text-sm font-medium">{choice.label}</p>
                      <p className="text-theme-text-muted text-xs">{choice.description}</p>
                    </div>
                    <Toggle
                      label={`${CLEARANCE_REASON_LABELS[reason]}: ${choice.label}`}
                      checked={stops[reason]?.[choice.activity] ?? false}
                      onChange={() => toggle(reason, choice.activity)}
                    />
                  </div>
                ))}
            </section>
          ))}
        </div>
      )}
    </div>
  );
};

export default ClearanceSettingsSection;
