/**
 * How a member in training starts and finishes: whether a new probationary
 * member starts not cleared to staff, and which training programs clear them
 * (owner decision 2026-12-27).
 *
 * The program list needs the Training module; with it off, only an officer can
 * clear a member, so the list is left out and its stored choice kept.
 */

import React, { useEffect, useRef, useState } from 'react';
import { staffingClearanceService } from '../../../../services/staffingClearanceService';
import { trainingProgramService } from '../../../../services/trainingServices';
import type { ClearanceSettings } from '../../../../types/user';
import { useAuthStore } from '../../../../stores/authStore';
import { useEnabledModules } from '../../../../hooks/useEnabledModules';
import { SettingsToggle as Toggle } from '../../../../components/settings/SettingsToggle';

type Choices = Pick<ClearanceSettings, 'new_members_start_not_cleared' | 'clearing_program_ids'>;

interface Program {
  id: string;
  name: string;
  active: boolean;
}

interface Props {
  initial: Choices;
  save: (saver: () => Promise<unknown>) => void;
}

const ClearanceTrainingSettings: React.FC<Props> = ({ initial, save }) => {
  const { isModuleOn } = useEnabledModules();
  const trainingOn = isModuleOn('training');
  const mayConfirm = useAuthStore((state) => state.checkPermission('members.confirm_clearance'));
  const [choices, setChoices] = useState<Choices>(initial);
  const ref = useRef<Choices>(initial);
  const [programs, setPrograms] = useState<Program[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!trainingOn) return undefined;
    let cancelled = false;
    setFailed(false);
    trainingProgramService
      .getPrograms({ is_template: false, include_inactive: true })
      .then((found) => {
        if (!cancelled) setPrograms(found.map(({ id, name, active }) => ({ id, name, active })));
      })
      .catch(() => {
        if (!cancelled) setFailed(true);
      });
    return () => {
      cancelled = true;
    };
  }, [trainingOn, attempt]);

  const change = (part: Partial<Choices>) => {
    ref.current = { ...ref.current, ...part };
    setChoices(ref.current);
    // `ref.current`, read when it runs: a retried save must not undo a later change.
    save(() => staffingClearanceService.updateClearanceSettings({ ...ref.current }));
  };

  const toggleProgram = (id: string) => {
    const chosen = ref.current.clearing_program_ids;
    change({ clearing_program_ids: chosen.includes(id) ? chosen.filter((other) => other !== id) : [...chosen, id] });
  };

  // A program chosen earlier stays listed after it is deactivated or deleted,
  // because the setting still holds it and this is the only place to take it
  // off. `initial` keeps its row until the page is left, so it can be put back.
  const wasChosen = (id: string) => initial.clearing_program_ids.includes(id);
  const listed = programs && [
    ...programs
      .filter((program) => program.active || wasChosen(program.id))
      .map(({ id, name, active }) => ({ id, label: active ? name : `${name} (inactive)` })),
    ...initial.clearing_program_ids
      .filter((id) => !programs.some((program) => program.id === id))
      .map((id) => ({ id, label: 'A program that no longer exists' })),
  ];

  return (
    <div>
      <div className="flex items-center justify-between gap-4">
        <div className="min-w-0">
          <p className="text-theme-text-primary text-sm font-medium">New probationary members start not cleared</p>
          <p className="text-theme-text-muted text-xs">
            Applies when you add an operational member or an applicant joins, and they are emailed. Members already on
            the roster, and members you import from a file, are not changed.
          </p>
        </div>
        <Toggle
          label="New probationary members start not cleared"
          checked={choices.new_members_start_not_cleared}
          onChange={() => change({ new_members_start_not_cleared: !ref.current.new_members_start_not_cleared })}
        />
      </div>

      {trainingOn && (
        <fieldset className="mt-4">
          <legend className="text-theme-text-primary text-sm font-medium">
            Training programs that clear a member in training
          </legend>
          <p className="text-theme-text-muted mb-2 text-xs">
            Completing any one of these ends &ldquo;Still in training&rdquo; by itself and emails the member. With none
            chosen, an officer clears each member by hand.
          </p>
          {!mayConfirm && (
            <p className="text-theme-text-muted mb-2 text-xs">
              Only someone who confirms clearance can add a program. You can take one off.
            </p>
          )}
          {failed ? (
            <div className="alert-warning flex flex-wrap items-center gap-2 text-sm" role="alert">
              <span className="min-w-0 flex-1">The training programs did not load.</span>
              <button
                type="button"
                className="mobile-touch-target px-2 font-semibold underline"
                onClick={() => setAttempt((n) => n + 1)}
              >
                Retry
              </button>
            </div>
          ) : listed === null ? (
            <p role="status" className="text-theme-text-muted text-sm">
              Loading…
            </p>
          ) : listed.length === 0 ? (
            <p className="text-theme-text-secondary text-sm">
              Your department has no training programs yet. Add one under Training, then choose it here.
            </p>
          ) : (
            listed.map((program) => (
              <label
                key={program.id}
                className="touch:min-h-11 text-theme-text-primary flex items-center gap-3 py-1 text-sm has-disabled:cursor-not-allowed"
              >
                <input
                  type="checkbox"
                  className="form-checkbox"
                  checked={choices.clearing_program_ids.includes(program.id)}
                  disabled={!mayConfirm && !choices.clearing_program_ids.includes(program.id)}
                  onChange={() => toggleProgram(program.id)}
                />
                <span className="min-w-0 break-words">{program.label}</span>
              </label>
            ))
          )}
        </fieldset>
      )}
    </div>
  );
};

export default ClearanceTrainingSettings;
