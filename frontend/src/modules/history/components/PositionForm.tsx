/**
 * One position somebody held and when they held it. The same position can be
 * added again for another spell in it.
 */
import React, { useMemo, useState } from 'react';
import toast from 'react-hot-toast';
import { useDiscardGuard } from '../../../hooks/useDiscardGuard';
import { getErrorMessage } from '../../../utils/errorHandling';
import { historyService } from '../services/api';
import type { EditKind, HeldTitleWrite, HistoricalMemberFullView, HistoryTitle } from '../types';
import { formatPeriod } from '../utils/historyFormat';
import { useMarkUnsaved } from '../utils/unsavedForms';
import {
  blankPeriod,
  periodDrafts,
  periodForPosition,
  withTitles,
  type HeldPosition,
  type PeriodDraft,
} from '../utils/servicePeriods';
import { EditKindChoice } from './EditKindChoice';
import { PartialDateInput } from './PartialDateInput';
import { TitlePicker } from './TitlePicker';

interface PositionFormProps {
  person: HistoricalMemberFullView;
  /** The position being corrected; none when one is being added. */
  position?: HeldPosition | undefined;
  titles: HistoryTitle[];
  onTitleAdded: (title: HistoryTitle) => void;
  onSaved: () => void;
  onCancel: () => void;
}

const BLANK: HeldTitleWrite = {
  title_id: '',
  held_from_date: null,
  held_from_precision: 'year',
  held_from_circa: false,
  held_to_date: null,
  held_to_precision: 'year',
  held_to_circa: false,
};

export const PositionForm: React.FC<PositionFormProps> = ({
  person,
  position,
  titles,
  onTitleAdded,
  onSaved,
  onCancel,
}) => {
  const [periods] = useState<PeriodDraft[]>(() => periodDrafts(person.service_periods));
  const [held, setHeld] = useState<HeldTitleWrite>(
    () => (position && periods[position.periodIndex]?.titles[position.titleIndex]) || BLANK
  );
  const [chosenPeriod, setChosenPeriod] = useState<number | null>(position?.periodIndex ?? null);
  const [initial] = useState({ held, chosenPeriod });
  // The revision this was copied from, even if the page reloads the record
  // while the form is open.
  const [openedRevision] = useState(person.revision_number);
  const [editKind, setEditKind] = useState<EditKind>('substantial');
  const [editNote, setEditNote] = useState('');
  const [saving, setSaving] = useState(false);
  const isDirty = held !== initial.held || chosenPeriod !== initial.chosenPeriod;
  const cancel = useDiscardGuard({ isDirty, onClose: onCancel });
  useMarkUnsaved(isDirty);

  // The list may have failed to load, or the title been retired since, but
  // the record names what it holds.
  const known = useMemo(() => {
    const current = position?.title;
    if (!current || titles.some((t) => t.id === current.id)) return titles;
    const kept: HistoryTitle = {
      id: current.id,
      name: current.name,
      source: 'custom',
      sort_order: 0,
      is_retired: true,
      usage_count: 0,
    };
    return [...titles, kept];
  }, [titles, position]);

  const settled = periodForPosition(periods, held);
  // Asked only when the dates do not say which spell this belongs to.
  const asks = periods.length > 1 && settled === null;
  const periodIndex = settled ?? chosenPeriod;

  // What a member holds now comes from the membership record, so only a
  // position they have left is written here.
  const serving = Boolean(person.held_now);

  const save = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!held.title_id) {
      toast.error('Choose the position');
      return;
    }
    if (serving && !held.held_to_date) {
      toast.error('Enter when they left this position. A year is enough.');
      return;
    }
    const kept = periods.map((period, index) =>
      position?.periodIndex === index
        ? withTitles(
            period,
            period.titles.filter((_, i) => i !== position.titleIndex)
          )
        : period
    );
    // Somebody known only by an office still needs a period to hold it.
    const all = kept.length > 0 ? kept : [blankPeriod()];
    const target = kept.length > 0 ? periodIndex : 0;
    if (target === null) {
      toast.error('Choose which time with the department this was');
      return;
    }
    setSaving(true);
    try {
      await historyService.replacePeriods(
        person.id,
        all.map((period, index) => (index === target ? withTitles(period, [...period.titles, held]) : period)),
        openedRevision,
        editKind,
        editNote.trim() || undefined
      );
      toast.success(position ? 'Position saved' : 'Position added');
      onSaved();
    } catch (err: unknown) {
      toast.error(getErrorMessage(err, 'Could not save this position'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <form
      className="card-secondary space-y-4 rounded-md p-3"
      aria-label={position ? `Edit ${position.title.name}` : serving ? 'Add a past position' : 'Add a position'}
      onSubmit={(e) => void save(e)}
    >
      <TitlePicker
        label="Position"
        titles={known}
        selectedIds={held.title_id ? [held.title_id] : []}
        // One position at a time: choosing another replaces it.
        onChange={(ids) => setHeld((current) => ({ ...current, title_id: ids[ids.length - 1] ?? '' }))}
        onTitleAdded={onTitleAdded}
      />
      <div className="grid gap-3 md:grid-cols-2">
        <PartialDateInput
          label="Held from"
          value={held.held_from_date}
          precision={held.held_from_precision}
          circa={held.held_from_circa}
          onChange={(next) =>
            setHeld((current) => ({
              ...current,
              held_from_date: next.value,
              held_from_precision: next.precision,
              held_from_circa: next.circa,
            }))
          }
        />
        <PartialDateInput
          label="Held to"
          value={held.held_to_date}
          precision={held.held_to_precision}
          circa={held.held_to_circa}
          onChange={(next) =>
            setHeld((current) => ({
              ...current,
              held_to_date: next.value,
              held_to_precision: next.precision,
              held_to_circa: next.circa,
            }))
          }
        />
      </div>
      <p className="text-theme-text-secondary text-sm">
        {serving
          ? 'Enter when they left this position; a year is enough. Leave the start blank if you do not know it.'
          : 'Leave a date blank if you do not know it.'}{' '}
        A position appears on the department timeline only with the date it began.
      </p>
      {asks && (
        <label className="block">
          <span className="form-label">Which time with the department was this?</span>
          <select
            required
            value={chosenPeriod ?? ''}
            onChange={(e) => setChosenPeriod(e.target.value === '' ? null : Number(e.target.value))}
            className="form-input"
          >
            <option value="">Choose one</option>
            {periods.map((period, index) => (
              <option key={index} value={index}>
                {formatPeriod(period)}
              </option>
            ))}
          </select>
        </label>
      )}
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
          Save position
        </button>
        <button type="button" className="btn-secondary rounded-md px-4 py-2" onClick={cancel}>
          Cancel
        </button>
      </div>
    </form>
  );
};
