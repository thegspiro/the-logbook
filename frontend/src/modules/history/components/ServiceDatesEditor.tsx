/**
 * When somebody joined and left: one row of dates per spell with the
 * department, several when they left and came back. The positions they held
 * are edited on their own (PersonPositions) and go back unchanged here.
 */
import React, { useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import toast from 'react-hot-toast';
import { useConfirm } from '../../../contexts/ConfirmContext';
import { useDiscardGuard } from '../../../hooks/useDiscardGuard';
import { getErrorMessage } from '../../../utils/errorHandling';
import { historyService } from '../services/api';
import type { EditKind, HistoricalMemberFullView } from '../types';
import { blankPeriod, periodDrafts, type PeriodDraft } from '../utils/servicePeriods';
import { useMarkUnsaved } from '../utils/unsavedForms';
import { EditKindChoice } from './EditKindChoice';
import { PartialDateInput } from './PartialDateInput';

interface ServiceDatesEditorProps {
  person: HistoricalMemberFullView;
  onSaved: () => void;
  onCancel: () => void;
}

interface Row {
  key: number;
  period: PeriodDraft;
}

export const ServiceDatesEditor: React.FC<ServiceDatesEditorProps> = ({ person, onSaved, onCancel }) => {
  const { confirm } = useConfirm();
  const [rows, setRows] = useState<Row[]>(() => {
    const drafts = periodDrafts(person.service_periods);
    // Nobody opens this to look at an empty form: the first row is theirs.
    return (drafts.length > 0 ? drafts : [blankPeriod()]).map((period, key) => ({ key, period }));
  });
  const [initial] = useState(rows);
  // The revision these dates were copied from, even if the page reloads the
  // record while the form is open.
  const [openedRevision] = useState(person.revision_number);
  const [editKind, setEditKind] = useState<EditKind>('substantial');
  const [editNote, setEditNote] = useState('');
  const [saving, setSaving] = useState(false);
  const cancel = useDiscardGuard({ isDirty: rows !== initial, onClose: onCancel });
  useMarkUnsaved(rows !== initial);

  const update = (key: number, change: Partial<PeriodDraft>) =>
    setRows((current) => current.map((r) => (r.key === key ? { ...r, period: { ...r.period, ...change } } : r)));

  const add = () =>
    setRows((current) => [...current, { key: Math.max(-1, ...current.map((r) => r.key)) + 1, period: blankPeriod() }]);

  const remove = async (row: Row) => {
    const held = row.period.titles.length;
    if (held > 0) {
      const ok = await confirm({
        title: 'Remove these dates',
        message: `${held === 1 ? 'A position is' : `${held} positions are`} recorded in this period of service and will be removed with it. Nothing changes until you save.`,
        confirmLabel: 'Remove dates',
        cancelLabel: 'Keep them',
        variant: 'warning',
      });
      if (!ok) return;
    }
    setRows((current) => current.filter((r) => r.key !== row.key));
  };

  const save = async (event: React.FormEvent) => {
    event.preventDefault();
    setSaving(true);
    try {
      await historyService.replacePeriods(
        person.id,
        rows.map(({ period }) => ({ ...period, notes: period.notes?.trim() || null })),
        openedRevision,
        editKind,
        editNote.trim() || undefined
      );
      toast.success('Dates of service saved');
      onSaved();
    } catch (err: unknown) {
      toast.error(getErrorMessage(err, 'Could not save the dates of service'));
    } finally {
      setSaving(false);
    }
  };

  return (
    // A form, so a half-typed date stops the save and says why.
    <form className="space-y-4" aria-label="Dates of service" onSubmit={(e) => void save(e)}>
      {rows.map(({ key, period }, index) => (
        <fieldset key={key} className="card-secondary space-y-3 rounded-md p-3">
          <legend className="legend-inside text-theme-text-primary font-medium">
            {rows.length === 1 ? 'With the department' : `Time ${index + 1} with the department`}
          </legend>
          <div className="grid gap-3 md:grid-cols-2">
            <PartialDateInput
              label="Joined"
              value={period.start_date}
              precision={period.start_precision}
              circa={period.start_circa}
              onChange={(next) =>
                update(key, { start_date: next.value, start_precision: next.precision, start_circa: next.circa })
              }
            />
            <div>
              <PartialDateInput
                key={period.is_ongoing ? 'serving' : 'left'}
                label="Left"
                value={period.end_date}
                precision={period.end_precision}
                circa={period.end_circa}
                disabled={period.is_ongoing}
                onChange={(next) =>
                  update(key, { end_date: next.value, end_precision: next.precision, end_circa: next.circa })
                }
              />
              <label className="mt-2 flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  className="form-checkbox"
                  checked={period.is_ongoing}
                  onChange={(e) => update(key, { is_ongoing: e.target.checked, end_date: null })}
                />
                <span className="text-theme-text-primary">Still serving</span>
              </label>
            </div>
          </div>
          <label className="block">
            <span className="form-label">Notes</span>
            <textarea
              value={period.notes ?? ''}
              onChange={(e) => update(key, { notes: e.target.value })}
              rows={2}
              className="form-input"
            />
          </label>
          <button
            type="button"
            className="btn-secondary btn-sm inline-flex items-center gap-1 rounded-md"
            onClick={() => void remove({ key, period })}
          >
            <Trash2 className="h-4 w-4" aria-hidden="true" />
            Remove these dates
          </button>
        </fieldset>
      ))}
      <button type="button" className="btn-secondary btn-sm inline-flex items-center gap-1 rounded-md" onClick={add}>
        <Plus className="h-4 w-4" aria-hidden="true" />
        {rows.length === 0 ? 'Add dates of service' : 'They left and came back'}
      </button>
      <EditKindChoice
        kind={editKind}
        note={editNote}
        onKindChange={setEditKind}
        onNoteChange={setEditNote}
        isPublic={person.publication_level === 'public'}
        changesWaiting={person.public_changes_pending}
        minorGoesLive
      />
      <div className="flex flex-wrap gap-2">
        <button type="submit" className="btn-primary rounded-md px-4 py-2" disabled={saving}>
          Save dates
        </button>
        <button type="button" className="btn-secondary rounded-md px-4 py-2" onClick={cancel}>
          Cancel
        </button>
      </div>
    </form>
  );
};
