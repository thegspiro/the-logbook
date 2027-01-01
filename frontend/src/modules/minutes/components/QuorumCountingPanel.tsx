/**
 * How many members a meeting needs, and who the department counts toward it.
 *
 * Bylaws differ on a member who arrived after the call to order, one who left
 * before the vote, a Life member who retired, and proxies, so the department
 * chooses. A member marked present always counts and a guest never does. The server applies these when
 * it calculates quorum (`QuorumService`); this screen only records the choice
 * and shows what the server read back.
 */

import React, { useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import { organizationService } from '../../../services/api';
import { getErrorMessage } from '../../../utils/errorHandling';
import type { MinutesSettingsPanelProps, QuorumRuleType } from '../types/minutes';
import { quorumFigureProblem } from '../utils/quorumRule';
import { QuorumFigureField } from './QuorumFigureField';
import { SettingsSaveBar } from './SettingsSaveBar';

interface Choice {
  quorum_counts_late: boolean;
  quorum_counts_left_early: boolean;
  quorum_counts_retired: boolean;
  proxy_attendance: boolean;
}

const OPTIONS: { key: keyof Choice; label: string; help: string }[] = [
  {
    key: 'quorum_counts_late',
    label: 'Members who arrived late count',
    help: 'A member marked Late on the roll call is counted toward quorum.',
  },
  {
    key: 'quorum_counts_left_early',
    label: 'Members who left early count',
    help: 'A member marked Left early is counted toward quorum. Turn this off if your bylaws need members in the room for the vote.',
  },
  {
    key: 'quorum_counts_retired',
    label: 'Retired Life members count',
    help: 'Off, a Life member marked Retired is left out of the membership total and the head-count, even when present. Turn this on if your bylaws count every Life member. Whether they may vote is set in the voting rules.',
  },
  {
    key: 'proxy_attendance',
    label: 'Use proxies',
    help: 'The roll call offers “Represented by proxy” for a member who sent a proxy, and that member counts toward quorum. A proxy does not vote in a roll-call vote and is not counted as a member present.',
  },
];

type RuleChoice = 'none' | QuorumRuleType;

export const QuorumCountingPanel: React.FC<MinutesSettingsPanelProps> = ({ settings, canEdit, onSaved }) => {
  const fromServer: Choice = {
    quorum_counts_late: settings.quorum_counts_late,
    quorum_counts_left_early: settings.quorum_counts_left_early,
    quorum_counts_retired: settings.quorum_counts_retired,
    proxy_attendance: settings.proxy_attendance,
  };
  const [value, setValue] = useState<Choice>(fromServer);
  const savedRule: RuleChoice = settings.quorum_type ?? 'none';
  const savedFigure = settings.quorum_threshold?.toString() ?? '';
  const [rule, setRule] = useState<RuleChoice>(savedRule);
  const [figure, setFigure] = useState(savedFigure);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setRule(savedRule);
    setFigure(savedFigure);
  }, [savedRule, savedFigure]);

  useEffect(() => {
    setValue({
      quorum_counts_late: settings.quorum_counts_late,
      quorum_counts_left_early: settings.quorum_counts_left_early,
      quorum_counts_retired: settings.quorum_counts_retired,
      proxy_attendance: settings.proxy_attendance,
    });
  }, [
    settings.quorum_counts_late,
    settings.quorum_counts_left_early,
    settings.quorum_counts_retired,
    settings.proxy_attendance,
  ]);

  const valid = rule === 'none' || quorumFigureProblem(rule, figure) === null;
  const ruleChanged = rule !== savedRule || (rule !== 'none' && figure.trim() !== savedFigure);
  const dirty = ruleChanged || OPTIONS.some(({ key }) => value[key] !== fromServer[key]);

  const save = async () => {
    setSaving(true);
    try {
      // Everything this panel owns is sent, so what is saved is what is shown.
      await organizationService.updateSettings({
        minutes: { ...value },
        quorum_config: rule === 'none' ? { enabled: false } : { enabled: true, type: rule, threshold: Number(figure) },
      });
      await onSaved();
      toast.success('Quorum setting saved');
    } catch (err: unknown) {
      toast.error(getErrorMessage(err, 'Failed to save the quorum setting'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      <fieldset className="mb-6 space-y-4" disabled={!canEdit || saving}>
        <legend className="text-theme-text-primary mb-2 text-sm font-semibold">How many members a meeting needs</legend>
        <div>
          <label htmlFor="quorum-rule" className="form-label">
            Quorum
          </label>
          <select
            id="quorum-rule"
            className="form-input max-w-md"
            value={rule}
            onChange={(e) => {
              const next = e.target.value as RuleChoice;
              setRule(next);
              // A percentage is not a number of members, so the figure goes.
              setFigure(next === savedRule ? savedFigure : '');
            }}
          >
            <option value="none">No quorum: it is not calculated</option>
            <option value="percentage">A percentage of current members</option>
            <option value="count">A number of members</option>
          </select>
          <p className="text-theme-text-secondary mt-1 text-xs">
            Used for every meeting. An officer can give one meeting its own number on that meeting’s minutes.
          </p>
        </div>
        {rule !== 'none' && (
          <QuorumFigureField type={rule} value={figure} onChange={setFigure} membership={settings.quorum_membership} />
        )}
      </fieldset>
      <fieldset className="space-y-3" disabled={!canEdit || saving}>
        <legend className="text-theme-text-primary mb-2 text-sm font-semibold">Who counts</legend>
        <p className="text-theme-text-secondary text-sm">
          A current member marked present always counts toward quorum and a guest never does. Minutes already adopted
          keep the quorum they were adopted with; a draft is counted again when its quorum is next checked.
          {!canEdit && ' This is changed by a settings administrator.'}
        </p>
        {OPTIONS.map(({ key, label, help }) => (
          <label key={key} className="flex items-start gap-3">
            <input
              type="checkbox"
              className="form-checkbox mt-0.5"
              checked={value[key]}
              onChange={(e) => setValue((current) => ({ ...current, [key]: e.target.checked }))}
            />
            <span>
              <span className="text-theme-text-primary block text-sm font-medium">{label}</span>
              <span className="text-theme-text-secondary block text-xs">{help}</span>
            </span>
          </label>
        ))}
      </fieldset>
      <SettingsSaveBar canEdit={canEdit} dirty={dirty} saving={saving} valid={valid} />
    </form>
  );
};

export default QuorumCountingPanel;
