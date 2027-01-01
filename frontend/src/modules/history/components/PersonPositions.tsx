/**
 * The positions somebody held, each with its own dates, apart from the dates
 * they joined and left. The archive's keepers add, correct and remove them.
 * What a member still serving holds today is shown apart and cannot be changed
 * here: it is the membership's to say.
 */
import React from 'react';
import { Edit2, Plus, Trash2 } from 'lucide-react';
import toast from 'react-hot-toast';
import { useConfirm } from '../../../contexts/ConfirmContext';
import { getErrorMessage } from '../../../utils/errorHandling';
import { historyService } from '../services/api';
import type { HistoricalMemberView, HistoryTitle, PositionHeldNow } from '../types';
import { formatPartialDate } from '../utils/historyFormat';
import { formatHeldDates, heldPositions, periodDrafts, withTitles, type HeldPosition } from '../utils/servicePeriods';
import { PositionForm } from './PositionForm';

/** What the form is open on: a new position, or the one being corrected. */
export type PositionBeingEdited = HeldPosition | 'new' | null;

interface PersonPositionsProps {
  person: HistoricalMemberView;
  titles: HistoryTitle[];
  onTitleAdded: (title: HistoryTitle) => void;
  editing: PositionBeingEdited;
  onEdit: (position: PositionBeingEdited) => void;
  /** The dates of service are open: both forms save the same list. */
  datesOpen: boolean;
  onChanged: () => void;
}

export const PersonPositions: React.FC<PersonPositionsProps> = ({
  person,
  titles,
  onTitleAdded,
  editing,
  onEdit,
  datesOpen,
  onChanged,
}) => {
  const { confirm } = useConfirm();
  const editable = person.view === 'full' && person.can_edit ? person : null;
  const heldNow = person.view === 'full' ? person.held_now : null;
  const positions = heldPositions(person.service_periods);
  if (positions.length === 0 && !heldNow?.length && !editable) return null;
  const locked = datesOpen || editing !== null;

  const remove = async (position: HeldPosition) => {
    if (!editable) return;
    const dates = formatHeldDates(position.title);
    const ok = await confirm({
      title: 'Remove position',
      message: `Remove ${position.title.name}${dates ? ` (${dates})` : ''} from this record? Their dates of service stay as they are.`,
      confirmLabel: 'Remove position',
      cancelLabel: 'Keep it',
      variant: 'warning',
    });
    if (!ok) return;
    try {
      await historyService.replacePeriods(
        editable.id,
        periodDrafts(editable.service_periods).map((period, index) =>
          index === position.periodIndex
            ? withTitles(
                period,
                period.titles.filter((_, i) => i !== position.titleIndex)
              )
            : period
        ),
        editable.revision_number,
        'substantial'
      );
      toast.success('Position removed');
      onChanged();
    } catch (err: unknown) {
      toast.error(getErrorMessage(err, 'Could not remove this position'));
    }
  };

  const form = editable && editing && (
    <PositionForm
      person={editable}
      position={editing === 'new' ? undefined : editing}
      titles={titles}
      onTitleAdded={onTitleAdded}
      onSaved={onChanged}
      onCancel={() => onEdit(null)}
    />
  );

  return (
    <div className="space-y-6">
      {heldNow && <HoldsNow positions={heldNow} />}
      <section aria-labelledby="positions-heading" className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 id="positions-heading" className="text-theme-text-primary text-lg font-semibold">
            {heldNow ? 'Held before' : 'Positions held'}
          </h2>
          {editable && (
            <button
              type="button"
              className="btn-secondary btn-sm inline-flex items-center gap-1 rounded-md"
              disabled={locked}
              onClick={() => onEdit('new')}
            >
              <Plus className="h-4 w-4" aria-hidden="true" />
              {heldNow ? 'Add a past position' : 'Add a position'}
            </button>
          )}
        </div>
        {editable && datesOpen && (
          <p role="status" className="text-theme-text-secondary text-sm">
            Save or cancel the dates of service on the Overview tab before changing positions.
          </p>
        )}
        {editing === 'new' && form}
        {positions.length === 0 ? (
          <p className="text-theme-text-secondary text-sm">
            {heldNow ? 'No earlier positions recorded yet.' : 'No positions recorded yet.'}
          </p>
        ) : (
          <ul className="divide-theme-surface-border divide-y">
            {positions.map((position) => {
              const key = `${position.periodIndex}:${position.titleIndex}`;
              const open =
                editing !== null &&
                editing !== 'new' &&
                editing.periodIndex === position.periodIndex &&
                editing.titleIndex === position.titleIndex;
              if (open) {
                return (
                  <li key={key} className="py-2">
                    {form}
                  </li>
                );
              }
              const dates = formatHeldDates(position.title);
              const name = dates ? `${position.title.name}, ${dates}` : position.title.name;
              return (
                <li key={key} className="flex items-center gap-2 py-2">
                  <div className="min-w-0 flex-1">
                    <p className="text-theme-text-primary font-medium">{position.title.name}</p>
                    <p className="text-theme-text-secondary text-sm">{dates || 'Dates not known'}</p>
                  </div>
                  {editable && (
                    <>
                      <button
                        type="button"
                        className="btn-icon"
                        aria-label={`Edit ${name}`}
                        disabled={locked}
                        onClick={() => onEdit(position)}
                      >
                        <Edit2 className="h-4 w-4" aria-hidden="true" />
                      </button>
                      <button
                        type="button"
                        className="btn-icon"
                        aria-label={`Remove ${name}`}
                        disabled={locked}
                        onClick={() => void remove(position)}
                      >
                        <Trash2 className="h-4 w-4" aria-hidden="true" />
                      </button>
                    </>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </div>
  );
};

const HoldsNow: React.FC<{ positions: PositionHeldNow[] }> = ({ positions }) => (
  <section aria-labelledby="holds-now-heading" className="space-y-2">
    <h2 id="holds-now-heading" className="text-theme-text-primary text-lg font-semibold">
      Holds now
    </h2>
    <p className="text-theme-text-secondary text-sm">
      From the membership record. This can&apos;t be edited in History.
    </p>
    {positions.length === 0 ? (
      <p className="text-theme-text-secondary text-sm">No rank, office or committee at the moment.</p>
    ) : (
      <ul className="divide-theme-surface-border divide-y">
        {positions.map((position) => {
          const since = formatPartialDate(position.since, position.since_precision, position.since_circa);
          return (
            <li key={position.name} className="py-2">
              <p className="text-theme-text-primary font-medium">{position.name}</p>
              <p className="text-theme-text-secondary text-sm">{since ? `Since ${since}` : 'Start date not known'}</p>
            </li>
          );
        })}
      </ul>
    )}
  </section>
);
