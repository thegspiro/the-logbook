/**
 * One meeting's own quorum figure, for a meeting the bylaws treat differently,
 * such as a vote to amend them. Saving counts the roll again, so it is also
 * how a draft picks up a figure the department changed.
 */

import React, { useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import { Modal } from '../../../components/Modal';
import { getErrorMessage } from '../../../utils/errorHandling';
import { minutesService } from '../services/api';
import type { MeetingMinutes, MinutesReminderSettings, QuorumRuleType } from '../types/minutes';
import { describeQuorumRule, quorumFigureProblem } from '../utils/quorumRule';
import { QuorumFigureField } from './QuorumFigureField';

interface MeetingQuorumDialogProps {
  minutes: MeetingMinutes;
  onClose: () => void;
  onChanged: () => Promise<void>;
}

type Choice = 'department' | QuorumRuleType;

export const MeetingQuorumDialog: React.FC<MeetingQuorumDialogProps> = ({ minutes, onClose, onChanged }) => {
  const [choice, setChoice] = useState<Choice>(minutes.quorum_type ?? 'department');
  const [figure, setFigure] = useState(minutes.quorum_threshold?.toString() ?? '');
  const [department, setDepartment] = useState<MinutesReminderSettings | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let open = true;
    // Only names the department's figure on its option, so a failure leaves
    // the option without one rather than closing the dialog.
    minutesService
      .getReminderSettings()
      .then((settings) => {
        if (open) setDepartment(settings);
      })
      .catch(() => undefined);
    return () => {
      open = false;
    };
  }, []);

  const valid = choice === 'department' || quorumFigureProblem(choice, figure) === null;

  const save = async () => {
    setSaving(true);
    try {
      if (choice === 'department') await minutesService.clearMeetingQuorum(minutes.id);
      else await minutesService.setMeetingQuorum(minutes.id, choice, Number(figure));
      toast.success('Quorum for this meeting saved');
      await onChanged();
      onClose();
    } catch (err: unknown) {
      toast.error(getErrorMessage(err, 'The quorum for this meeting could not be saved'));
      setSaving(false);
    }
  };

  const options: { value: Choice; label: string }[] = [
    {
      value: 'department',
      label: department
        ? `The department’s: ${describeQuorumRule(department.quorum_type, department.quorum_threshold)}`
        : 'The department’s',
    },
    { value: 'percentage', label: 'A percentage of current members' },
    { value: 'count', label: 'A number of members' },
  ];

  return (
    <Modal
      isOpen
      onClose={onClose}
      title="Quorum for this meeting"
      size="md"
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        if (valid && !saving) void save();
      }}
      footer={
        <>
          <button type="submit" disabled={!valid || saving} className="btn-primary">
            {saving ? 'Saving…' : 'Save and count again'}
          </button>
          <button type="button" onClick={onClose} disabled={saving} className="btn-secondary">
            Cancel
          </button>
        </>
      }
    >
      <fieldset disabled={saving} className="space-y-3">
        <legend className="text-theme-text-secondary mb-3 text-sm">
          Only this meeting changes. The roll is counted again when you save.
          {minutes.quorum_override_reason && ' The result set by hand stays until you go back to the calculated one.'}
        </legend>
        {options.map(({ value, label }) => (
          <label key={value} className="touch:min-h-11 flex items-center gap-3">
            <input
              type="radio"
              name="meeting-quorum"
              className="form-checkbox"
              checked={choice === value}
              onChange={() => {
                setChoice(value);
                setFigure(value === minutes.quorum_type ? (minutes.quorum_threshold?.toString() ?? '') : '');
              }}
            />
            <span className="text-theme-text-primary text-sm">{label}</span>
          </label>
        ))}
        {choice !== 'department' && (
          <QuorumFigureField
            type={choice}
            value={figure}
            onChange={setFigure}
            membership={department?.quorum_membership ?? null}
          />
        )}
      </fieldset>
    </Modal>
  );
};
