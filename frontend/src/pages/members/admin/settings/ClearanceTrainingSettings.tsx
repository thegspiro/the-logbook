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
import { useEnabledModules } from '../../../../hooks/useEnabledModules';
import { SettingsToggle as Toggle } from '../../../../components/settings/SettingsToggle';

type Choices = Pick<ClearanceSettings, 'new_members_start_not_cleared' | 'clearing_program_ids'>;

interface Program {
  id: string;
  name: string;
}

interface Props {
  initial: Choices;
  save: (saver: () => Promise<unknown>) => void;
}

const ClearanceTrainingSettings: React.FC<Props> = ({ initial, save }) => {
  const { isModuleOn } = useEnabledModules();
  const trainingOn = isModuleOn('training');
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
      .getPrograms({ is_template: false })
      .then((found) => {
        if (!cancelled) setPrograms(found.map(({ id, name }) => ({ id, name })));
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
          ) : programs === null ? (
            <p role="status" className="text-theme-text-muted text-sm">
              Loading…
            </p>
          ) : programs.length === 0 ? (
            <p className="text-theme-text-secondary text-sm">
              Your department has no training programs yet. Add one under Training, then choose it here.
            </p>
          ) : (
            programs.map((program) => (
              <label
                key={program.id}
                className="touch:min-h-11 text-theme-text-primary flex items-center gap-3 py-1 text-sm"
              >
                <input
                  type="checkbox"
                  className="form-checkbox"
                  checked={choices.clearing_program_ids.includes(program.id)}
                  onChange={() => toggleProgram(program.id)}
                />
                <span className="min-w-0 break-words">{program.name}</span>
              </label>
            ))
          )}
        </fieldset>
      )}
    </div>
  );
};

export default ClearanceTrainingSettings;
