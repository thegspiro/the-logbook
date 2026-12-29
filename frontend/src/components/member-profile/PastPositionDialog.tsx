import React, { useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import { PositionKind } from '../../constants/enums';
import { PartialDateInput } from '../../modules/history/components/PartialDateInput';
import type { DatePrecision } from '../../modules/history/types';
import { memberPastPositionService } from '../../services/api';
import type { PastPosition, PastPositionOption, PastPositionWrite } from '../../types/role';
import { getErrorMessage } from '../../utils/errorHandling';
import { Modal } from '../Modal';
import { FIELD_ERROR_CLASS, FormField } from '../ux/FormField';

interface PastPositionDialogProps {
  userId: string;
  /** Null to add one. */
  position: PastPosition | null;
  onClose: () => void;
  onSaved: (positions: PastPosition[]) => void;
}

interface PartialDate {
  value: string | null;
  precision: DatePrecision;
  circa: boolean;
}

/** The list's last choice: a title the department no longer has. */
const OTHER = 'other';

const NO_DATE: PartialDate = { value: null, precision: 'year', circa: false };

export const PastPositionDialog: React.FC<PastPositionDialogProps> = ({ userId, position, onClose, onSaved }) => {
  const [options, setOptions] = useState<PastPositionOption[]>([]);
  const [optionsFailed, setOptionsFailed] = useState(false);
  const [choice, setChoice] = useState(position ? (position.position_id ?? OTHER) : '');
  const [name, setName] = useState(position && !position.position_id ? position.name : '');
  const [kind, setKind] = useState<'office' | 'committee'>(
    position?.kind === PositionKind.COMMITTEE ? PositionKind.COMMITTEE : PositionKind.OFFICE
  );
  const [start, setStart] = useState<PartialDate>(
    position
      ? { value: position.started_on, precision: position.started_precision, circa: position.started_circa }
      : NO_DATE
  );
  const [end, setEnd] = useState<PartialDate>(
    position ? { value: position.ended_on, precision: position.ended_precision, circa: position.ended_circa } : NO_DATE
  );
  const [touched, setTouched] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    memberPastPositionService
      .options(userId)
      .then((offered) => {
        if (!cancelled) setOptions(offered);
      })
      .catch(() => {
        if (!cancelled) setOptionsFailed(true);
      });
    return () => {
      cancelled = true;
    };
  }, [userId]);

  // The position being corrected is offered even when the list did not load.
  const offered =
    position?.position_id && !options.some((option) => option.id === position.position_id)
      ? [{ id: position.position_id, name: position.name, kind: position.kind ?? PositionKind.OFFICE }, ...options]
      : options;

  const change = <T,>(set: (value: T) => void) => {
    return (value: T) => {
      setTouched(true);
      setError(null);
      set(value);
    };
  };

  const save = async () => {
    if (saving) return;
    const typed = name.trim();
    if (!choice || (choice === OTHER && !typed)) {
      setError(choice ? 'Enter the title they held.' : 'Choose the position they held.');
      return;
    }
    if (!start.value || !end.value) {
      setError('Enter when they started and when they finished. A year is enough.');
      return;
    }
    const payload: PastPositionWrite = {
      position_id: choice === OTHER ? null : choice,
      name: choice === OTHER ? typed : null,
      kind: choice === OTHER ? kind : null,
      started_on: start.value,
      started_precision: start.precision,
      started_circa: start.circa,
      ended_on: end.value,
      ended_precision: end.precision,
      ended_circa: end.circa,
    };
    setSaving(true);
    setError(null);
    try {
      const saved = position
        ? await memberPastPositionService.update(userId, position.id, payload)
        : await memberPastPositionService.add(userId, payload);
      toast.success(position ? 'Earlier position saved' : 'Earlier position added');
      onSaved(saved);
    } catch (err: unknown) {
      setError(getErrorMessage(err, 'Unable to save the earlier position.'));
      setSaving(false);
    }
  };

  return (
    <Modal
      isOpen
      onClose={onClose}
      isDirty={touched && !saving}
      title={position ? 'Edit earlier position' : 'Add earlier position'}
      noValidate
      onSubmit={(e) => {
        // Portalled, but React still bubbles a submit to a form around it.
        e.preventDefault();
        e.stopPropagation();
        void save();
      }}
      footer={
        <>
          <button type="submit" className="btn-primary" disabled={saving}>
            {saving ? 'Saving...' : 'Save'}
          </button>
          <button type="button" className="btn-secondary" onClick={onClose} disabled={saving}>
            Cancel
          </button>
        </>
      }
    >
      <div className="space-y-4">
        <FormField
          label="Position"
          required
          hint={
            optionsFailed ? 'The department’s positions could not be loaded. You can still enter a title.' : undefined
          }
        >
          {(field) => (
            <select
              {...field}
              className="form-input"
              value={choice}
              onChange={(e) => change(setChoice)(e.target.value)}
            >
              <option value="">Choose a position</option>
              {offered.map((option) => (
                <option key={option.id} value={option.id}>
                  {option.name}
                  {option.kind === PositionKind.COMMITTEE ? ' (committee)' : ''}
                </option>
              ))}
              <option value={OTHER}>Another title, not on the list</option>
            </select>
          )}
        </FormField>
        {choice === OTHER && (
          <>
            <FormField label="Title" required maxLength={100} count={name.length}>
              {(field) => (
                <input
                  {...field}
                  className="form-input"
                  value={name}
                  onChange={(e) => change(setName)(e.target.value)}
                />
              )}
            </FormField>
            <FormField label="This was">
              {(field) => (
                <select
                  {...field}
                  className="form-input"
                  value={kind}
                  onChange={(e) => change(setKind)(e.target.value === 'committee' ? 'committee' : 'office')}
                >
                  <option value="office">An office</option>
                  <option value="committee">A committee seat</option>
                </select>
              )}
            </FormField>
          </>
        )}
        <PartialDateInput label="Started" required {...start} onChange={change(setStart)} />
        <PartialDateInput label="Finished" required {...end} onChange={change(setEnd)} />
        {error && (
          <p role="alert" className={`text-sm ${FIELD_ERROR_CLASS}`}>
            {error}
          </p>
        )}
      </div>
    </Modal>
  );
};
