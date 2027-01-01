/**
 * The events somebody took part in and what they did there. The archive's
 * keepers add the person to an event from here, so it need not be done from
 * the event's own form; nobody else on the event is touched.
 */
import React, { useEffect, useState } from 'react';
import { Link } from 'react-router';
import { Edit2, Plus, Trash2 } from 'lucide-react';
import toast from 'react-hot-toast';
import { useConfirm } from '../../../contexts/ConfirmContext';
import { useDiscardGuard } from '../../../hooks/useDiscardGuard';
import { getErrorMessage } from '../../../utils/errorHandling';
import { historyEventService } from '../services/api';
import type { EventSummary, PersonEvent } from '../types';
import { formatDateSpan } from '../utils/historyFormat';
import { keepEnterFromSaving, useArchiveSearch } from '../utils/useArchiveSearch';
import { useMarkUnsaved } from '../utils/unsavedForms';
import { PublicationBadge } from './PublicationBadge';
import { SearchOutcome } from './SearchOutcome';

interface PersonEventsProps {
  personId: string;
  displayName: string;
  canEdit: boolean;
  /** An event changed, so what else is drawn from it is out of date. */
  onChanged: () => void;
}

interface FormProps {
  personId: string;
  /** The event whose role is being changed; none when one is being added. */
  event?: PersonEvent | undefined;
  alreadyOn: string[];
  onSaved: (events: PersonEvent[]) => void;
  onCancel: () => void;
}

const OFFERED = 10;
const PAGE = 50;

/**
 * Matching events, read on until there are enough to offer. Those the person
 * is already on are not offered, and the first matches may all be theirs.
 */
const findEvents = async (search: string, alreadyOn: string[]): Promise<EventSummary[]> => {
  const found: EventSummary[] = [];
  let more = true;
  while (more) {
    const page = await historyEventService.listEvents({ search, limit: PAGE, offset: found.length });
    found.push(...page.items);
    more =
      page.items.length > 0 &&
      found.length < page.total &&
      found.filter((e) => !alreadyOn.includes(e.id)).length < OFFERED;
  }
  return found;
};

const PersonEventForm: React.FC<FormProps> = ({ personId, event, alreadyOn, onSaved, onCancel }) => {
  const [query, setQuery] = useState('');
  const [chosen, setChosen] = useState<EventSummary | null>(event ?? null);
  const [role, setRole] = useState(event?.role ?? '');
  const [saving, setSaving] = useState(false);
  const { results, status } = useArchiveSearch(chosen ? '' : query, (search) => findEvents(search, alreadyOn));
  const offered = results.filter((e) => !alreadyOn.includes(e.id)).slice(0, OFFERED);
  const cancel = useDiscardGuard({
    isDirty: role !== (event?.role ?? '') || (!event && (chosen !== null || query !== '')),
    onClose: onCancel,
  });
  // A search alone is not counted: "Create it" is the way on from one that
  // found nothing.
  useMarkUnsaved(role !== (event?.role ?? '') || (!event && chosen !== null));

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!chosen) {
      toast.error('Find the event and choose it');
      return;
    }
    setSaving(true);
    try {
      onSaved(await historyEventService.setPersonEvent(personId, chosen.id, role.trim() || null));
      toast.success(event ? 'Saved' : `Added to “${chosen.title}”`);
    } catch (err: unknown) {
      toast.error(getErrorMessage(err, 'Could not save this event'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <form
      className="card-secondary space-y-3 rounded-md p-3"
      aria-label={event ? `Edit ${event.title}` : 'Add to an event'}
      onSubmit={(e) => void save(e)}
    >
      {chosen ? (
        <div className="flex flex-wrap items-center gap-2">
          <p className="text-theme-text-primary min-w-0 font-medium">
            {chosen.title} <span className="text-theme-text-secondary font-normal">({formatDateSpan(chosen)})</span>
          </p>
          {!event && (
            <button type="button" className="btn-secondary btn-sm rounded-md" onClick={() => setChosen(null)}>
              Choose another
            </button>
          )}
        </div>
      ) : (
        <>
          <label className="block">
            <span className="form-label">Find the event</span>
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={keepEnterFromSaving}
              placeholder="Title, place or description"
              className="form-input"
            />
          </label>
          <SearchOutcome status={status} found={results.length} offered={offered.length} />
          {offered.length > 0 && (
            <ul className="flex flex-wrap gap-2" aria-label="Matching events">
              {offered.map((found) => (
                <li key={found.id}>
                  <button type="button" className="btn-secondary btn-sm rounded-md" onClick={() => setChosen(found)}>
                    {found.title} ({formatDateSpan(found)})
                  </button>
                </li>
              ))}
            </ul>
          )}
          <p className="text-theme-text-secondary text-sm">
            Event not listed?{' '}
            <Link
              to={`/history/events/new?person=${personId}`}
              className="touch-target-phone link-underline text-theme-text-primary inline-flex items-center font-medium"
            >
              Create it
            </Link>
          </p>
        </>
      )}
      <label className="block">
        <span className="form-label">What they did there (optional)</span>
        <input
          value={role}
          maxLength={100}
          onChange={(e) => setRole(e.target.value)}
          placeholder="Commanded, drove the engine, was injured…"
          className="form-input"
        />
      </label>
      {chosen?.publication_level === 'public' && (
        <p className="text-theme-text-secondary text-sm">
          This event is public. The public keeps the last cleared version until this change is cleared.
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <button type="submit" className="btn-primary rounded-md px-4 py-2" disabled={saving}>
          {event ? 'Save' : 'Add to event'}
        </button>
        <button type="button" className="btn-secondary rounded-md px-4 py-2" onClick={cancel}>
          Cancel
        </button>
      </div>
    </form>
  );
};

export const PersonEvents: React.FC<PersonEventsProps> = ({ personId, displayName, canEdit, onChanged }) => {
  const { confirm } = useConfirm();
  // Nothing may be added until it is known what they are already on: an event
  // offered twice would lose the role it was given.
  const [loaded, setLoaded] = useState<PersonEvent[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    historyEventService
      .personEvents(personId)
      .then((list) => {
        if (cancelled) return;
        setLoaded(list);
        setError(null);
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(getErrorMessage(err, 'The events could not be loaded.'));
      });
    return () => {
      cancelled = true;
    };
  }, [personId]);

  const events = loaded ?? [];
  if (events.length === 0 && !canEdit && !error) return null;

  const saved = (list: PersonEvent[]) => {
    setLoaded(list);
    setEditing(null);
    onChanged();
  };

  const remove = async (event: PersonEvent) => {
    const ok = await confirm({
      title: 'Take off this event',
      message: `Take ${displayName} off “${event.title}”? The event and everyone else on it stay.`,
      confirmLabel: 'Take off',
      cancelLabel: 'Keep them on it',
      variant: 'warning',
    });
    if (!ok) return;
    try {
      saved(await historyEventService.removePersonEvent(personId, event.id));
    } catch (err: unknown) {
      toast.error(getErrorMessage(err, 'Could not take them off this event'));
    }
  };

  const alreadyOn = events.map((e) => e.id);
  return (
    <section aria-labelledby="person-events-heading" className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="person-events-heading" className="text-theme-text-primary text-lg font-semibold">
          Events
        </h2>
        {canEdit && (
          <button
            type="button"
            className="btn-secondary btn-sm inline-flex items-center gap-1 rounded-md"
            disabled={editing !== null || loaded === null}
            onClick={() => setEditing('new')}
          >
            <Plus className="h-4 w-4" aria-hidden="true" />
            Add to an event
          </button>
        )}
      </div>
      {error && (
        <p role="alert" className="alert-warning rounded-md p-3 text-sm">
          {error}
        </p>
      )}
      {editing === 'new' && (
        <PersonEventForm personId={personId} alreadyOn={alreadyOn} onSaved={saved} onCancel={() => setEditing(null)} />
      )}
      {loaded === null && !error && <p className="text-theme-text-secondary text-sm">Loading events…</p>}
      {loaded?.length === 0 && (
        <p className="text-theme-text-secondary text-sm">Not on any event in the archive yet.</p>
      )}
      <ul className="divide-theme-surface-border divide-y">
        {events.map((event) =>
          editing === event.id ? (
            <li key={event.id} className="py-2">
              <PersonEventForm
                personId={personId}
                event={event}
                alreadyOn={alreadyOn}
                onSaved={saved}
                onCancel={() => setEditing(null)}
              />
            </li>
          ) : (
            <li key={event.id} className="flex items-center gap-2 py-2">
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <Link
                    to={`/history/events/${event.id}`}
                    className="touch-target-phone link-underline text-theme-text-primary inline-flex items-center font-medium"
                  >
                    {event.title}
                  </Link>
                  <span className="text-theme-text-secondary text-sm">{formatDateSpan(event)}</span>
                  {event.publication_level === 'draft' && <PublicationBadge level="draft" />}
                </div>
                {event.role && <p className="text-theme-text-secondary text-sm">{event.role}</p>}
              </div>
              {canEdit && (
                <>
                  <button
                    type="button"
                    className="btn-icon"
                    aria-label={`Edit what they did at ${event.title}`}
                    disabled={editing !== null}
                    onClick={() => setEditing(event.id)}
                  >
                    <Edit2 className="h-4 w-4" aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    className="btn-icon"
                    aria-label={`Take off ${event.title}`}
                    disabled={editing !== null}
                    onClick={() => void remove(event)}
                  >
                    <Trash2 className="h-4 w-4" aria-hidden="true" />
                  </button>
                </>
              )}
            </li>
          )
        )}
      </ul>
    </section>
  );
};
