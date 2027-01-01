/**
 * One person, a section to a tab. Members read the published view; the
 * archive's keepers also edit each section where it is shown, and get the
 * research fields, publication, clearance and the change history.
 */
import React, { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { Edit2, GitMerge, Landmark, Trash2 } from 'lucide-react';
import toast from 'react-hot-toast';
import { EventDetailTabs, type EventDetailTab } from '../../../components/event-detail/EventDetailTabs';
import { Breadcrumbs } from '../../../components/ux/Breadcrumbs';
import { EmptyState } from '../../../components/ux/EmptyState';
import { SkeletonPage } from '../../../components/ux/Skeleton';
import { useConfirm } from '../../../contexts/ConfirmContext';
import { useLeaveGuard } from '../../../hooks/useLeaveGuard';
import { useUnsavedChanges } from '../../../hooks/useUnsavedChanges';
import { useAuthStore } from '../../../stores/authStore';
import { getErrorMessage, toAppError } from '../../../utils/errorHandling';
import { historyService } from '../services/api';
import { ClearanceSteps } from '../components/ClearanceSteps';
import {
  PersonBiography,
  PersonFamily,
  PersonLineOfDuty,
  PersonMemorial,
  PersonService,
} from '../components/PersonDetails';
import { PersonDocumentsStrip } from '../components/PersonDocumentsStrip';
import { PersonEvents } from '../components/PersonEvents';
import { PersonMediaStrip } from '../components/PersonMediaStrip';
import { PersonPositions, type PositionBeingEdited } from '../components/PersonPositions';
import { PersonTimelineStrip } from '../components/PersonTimelineStrip';
import { RelatedArticles } from '../components/RelatedArticles';
import { PublicationBadge } from '../components/PublicationBadge';
import { RelationsEditor } from '../components/RelationsEditor';
import { RevisionList } from '../components/RevisionList';
import { ServiceDatesEditor } from '../components/ServiceDatesEditor';
import {
  FIELD_VISIBILITY_LABELS,
  type HistoricalMemberFullView,
  type HistoricalMemberView,
  type HistoryTitle,
} from '../types';
import { formatPartialDate } from '../utils/historyFormat';
import { UnsavedFormsContext } from '../utils/unsavedForms';

/**
 * Another record gets a page of its own: a family link must not carry an open
 * form, filled in for one person, over to the next.
 */
export const HistoryPersonPage: React.FC = () => {
  const { personId = '' } = useParams();
  return <PersonRecord key={personId} personId={personId} />;
};

const PersonRecord: React.FC<{ personId: string }> = ({ personId }) => {
  const navigate = useNavigate();
  const { confirm } = useConfirm();
  // The linked account's own record, its service dates included, belongs to
  // those who manage the membership. history.manage does not imply it (owner
  // decision, 2026-12-20), so only they get the link to it.
  const { checkPermission } = useAuthStore();
  const canManageMembers = checkPermission('members.manage');
  const [person, setPerson] = useState<HistoricalMemberView | null>(null);
  const [missing, setMissing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [titles, setTitles] = useState<HistoryTitle[]>([]);
  const [titlesError, setTitlesError] = useState<string | null>(null);
  const [editingDates, setEditingDates] = useState(false);
  const [editingPosition, setEditingPosition] = useState<PositionBeingEdited>(null);
  const [busy, setBusy] = useState(false);
  const [revisionKey, setRevisionKey] = useState(0);
  const [unsavedForms, setUnsavedForms] = useState(0);
  const guardLinks = useLeaveGuard(unsavedForms > 0);
  useUnsavedChanges({ hasChanges: unsavedForms > 0 });

  const loadTitles = useCallback(async () => {
    try {
      setTitles(await historyService.listTitles(true));
      setTitlesError(null);
    } catch (err: unknown) {
      setTitlesError(getErrorMessage(err, 'The title list could not be loaded.'));
    }
  }, []);

  const load = useCallback(async () => {
    try {
      const loaded = await historyService.getPerson(personId);
      if (loaded.redirected_from && loaded.id !== personId) {
        // A record merged into another: the server forwarded the old address,
        // so show the kept record under its own address.
        void navigate(`/history/people/${loaded.id}`, { replace: true });
        return;
      }
      setPerson(loaded);
      setRevisionKey((k) => k + 1);
      if (loaded.view === 'full') {
        await loadTitles();
      }
    } catch (err: unknown) {
      if (toAppError(err).status === 404) setMissing(true);
      else setError(getErrorMessage(err, 'Unable to load this person.'));
    }
  }, [personId, navigate, loadTitles]);

  useEffect(() => {
    void load();
  }, [load]);

  if (missing) {
    return (
      <div className="mx-auto max-w-3xl p-4 sm:p-6">
        <EmptyState
          icon={Landmark}
          title="Person not found"
          description="This record does not exist or has not been published."
          actions={[{ label: 'Back to member records', onClick: () => void navigate('/history/people') }]}
        />
      </div>
    );
  }
  if (!person) {
    return error ? (
      <div role="alert" className="alert-danger m-4 rounded-md p-3 text-sm">
        {error}
      </div>
    ) : (
      <SkeletonPage />
    );
  }

  const full: HistoricalMemberFullView | null = person.view === 'full' ? person : null;

  const run = async (action: () => Promise<unknown>, success: string, fallback: string) => {
    setBusy(true);
    try {
      await action();
      toast.success(success);
      await load();
    } catch (err: unknown) {
      toast.error(getErrorMessage(err, fallback));
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    if (!full) return;
    const ok = await confirm({
      title: 'Delete person',
      message: `Delete ${full.display_name} and their change history? This cannot be undone.`,
      confirmLabel: 'Delete',
      cancelLabel: 'Keep it',
      variant: 'danger',
    });
    if (!ok) return;
    try {
      await historyService.deletePerson(full.id);
      toast.success('Deleted');
      void navigate('/history/people');
    } catch (err: unknown) {
      toast.error(getErrorMessage(err, 'Could not delete this person'));
    }
  };

  const latest = full?.clearance ?? null;
  const pendingReview = latest?.status === 'pending';
  // The server decides whether the record may go public (pitfall #29).
  const clearedForPublic = full?.cleared_for_public ?? false;

  const editable = full?.can_edit ? full : null;
  const serviceSaved = () => {
    setEditingDates(false);
    setEditingPosition(null);
    void load();
  };

  // A section with nothing in it for this reader draws nothing, and the tab
  // bar leaves its tab out.
  const tabs: EventDetailTab[] = [
    {
      id: 'overview',
      label: 'Overview',
      content: (
        <>
          <PersonLineOfDuty person={person} />
          {editable && editingDates ? (
            <section aria-labelledby="edit-dates-heading">
              <h2 id="edit-dates-heading" className="text-theme-text-primary mb-2 text-lg font-semibold">
                Edit dates of service
              </h2>
              <ServiceDatesEditor person={editable} onSaved={serviceSaved} onCancel={() => setEditingDates(false)} />
            </section>
          ) : (
            <div>
              <PersonService
                person={person}
                action={
                  editable && (
                    <button
                      type="button"
                      className="btn-secondary btn-sm inline-flex items-center gap-1 rounded-md"
                      disabled={editingPosition !== null}
                      onClick={() => setEditingDates(true)}
                    >
                      <Edit2 className="h-4 w-4" aria-hidden="true" />
                      Edit dates
                    </button>
                  )
                }
              />
              {/* Both forms save the one list of service, so one at a time. */}
              {editingPosition !== null && (
                <p role="status" className="text-theme-text-secondary mt-2 text-sm">
                  Save or cancel the position on the Positions tab before changing dates.
                </p>
              )}
            </div>
          )}
          <PersonBiography person={person} />
          <PersonMemorial person={person} />
        </>
      ),
    },
    {
      id: 'positions',
      label: 'Positions',
      content: (
        <>
          {editable && titlesError && (
            <div role="alert" className="alert-warning rounded-md p-3 text-sm">
              <p>{titlesError} Positions cannot be added until it loads.</p>
              <button type="button" className="btn-secondary btn-sm mt-2 rounded-md" onClick={() => void loadTitles()}>
                Try again
              </button>
            </div>
          )}
          <PersonPositions
            person={person}
            titles={titles}
            onTitleAdded={(title) => setTitles((current) => [...current, title])}
            editing={editingPosition}
            onEdit={setEditingPosition}
            datesOpen={editingDates}
            onChanged={serviceSaved}
          />
        </>
      ),
    },
    {
      id: 'events',
      label: 'Events',
      content: (
        <PersonEvents
          key={person.id}
          personId={person.id}
          displayName={person.display_name}
          canEdit={Boolean(editable)}
          onChanged={() => setRevisionKey((k) => k + 1)}
        />
      ),
    },
    {
      id: 'family',
      label: 'Family',
      content: editable ? (
        <section aria-labelledby="edit-family-heading">
          <h2 id="edit-family-heading" className="text-theme-text-primary mb-2 text-lg font-semibold">
            Family links
          </h2>
          <RelationsEditor person={editable} onChanged={() => void load()} />
        </section>
      ) : (
        <PersonFamily person={person} />
      ),
    },
    {
      id: 'media',
      label: 'Photos and documents',
      content: (
        <>
          <PersonMediaStrip personId={person.id} />
          <PersonDocumentsStrip personId={person.id} />
          <RelatedArticles query={{ member_id: person.id }} headingId="person-articles-heading" className="" />
        </>
      ),
    },
    {
      id: 'timeline',
      label: 'Timeline',
      content: <PersonTimelineStrip personId={person.id} refreshKey={revisionKey} />,
    },
  ];

  return (
    <div className={`mx-auto p-4 sm:p-6 ${full ? 'max-w-6xl' : 'max-w-4xl'}`} onClickCapture={guardLinks}>
      <Breadcrumbs
        items={[
          { label: 'History', path: '/history' },
          { label: 'Member records', path: '/history/people' },
          { label: person.display_name },
        ]}
      />
      <div className="page-header mb-4 gap-3 sm:items-center">
        <div>
          <h1 className="page-header-title text-theme-text-primary text-2xl font-bold">{person.display_name}</h1>
          {full && (
            <div className="mt-1 flex flex-wrap items-center gap-2">
              {full.held_now && <span className="text-theme-text-secondary text-sm">Serving now</span>}
              <PublicationBadge level={full.publication_level} />
              {full.public_changes_pending && (
                <span className="text-theme-text-secondary text-sm">Changes awaiting public clearance</span>
              )}
            </div>
          )}
        </div>
        {full?.can_edit && (
          <div className="page-header-actions flex flex-wrap gap-2">
            <Link
              to={`/history/people/${full.id}/edit`}
              className="btn-secondary inline-flex items-center gap-2 rounded-md px-3 py-2 text-sm"
            >
              <Edit2 className="h-4 w-4" aria-hidden="true" />
              Edit name and biography
            </Link>
            <Link
              to={`/history/people/${full.id}/merge`}
              className="btn-secondary inline-flex items-center gap-2 rounded-md px-3 py-2 text-sm"
            >
              <GitMerge className="h-4 w-4" aria-hidden="true" />
              Merge with…
            </Link>
            {full.publication_level === 'draft' && (
              <button
                type="button"
                onClick={() => void remove()}
                className="btn-secondary inline-flex items-center gap-2 rounded-md px-3 py-2 text-sm"
              >
                <Trash2 className="h-4 w-4" aria-hidden="true" />
                Delete
              </button>
            )}
          </div>
        )}
      </div>

      {full?.added_on_departure && (
        <div className="alert-info mb-4 rounded-md p-3 text-sm">
          Started automatically when this member left the department, from their name, badge number, rank and dates of
          service. It stays a draft until someone publishes it.
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-[1fr_20rem]">
        <div className="card min-w-0 p-4">
          <UnsavedFormsContext.Provider value={setUnsavedForms}>
            <EventDetailTabs tabs={tabs} label="Record sections" idPrefix="person" />
          </UnsavedFormsContext.Provider>
        </div>

        {full && (
          <aside className="space-y-4">
            <section aria-labelledby="research-heading" className="card p-4">
              <h2 id="research-heading" className="text-theme-text-primary mb-2 font-semibold">
                Historian only
              </h2>
              <dl className="space-y-2 text-sm">
                <div>
                  <dt className="text-theme-text-secondary">Born</dt>
                  <dd className="text-theme-text-primary">
                    {formatPartialDate(full.birth_date, full.birth_date_precision, full.birth_date_circa) || '—'}
                  </dd>
                </div>
                {full.linked_member_name && (
                  <div>
                    <dt className="text-theme-text-secondary">Linked account</dt>
                    <dd className="text-theme-text-primary">
                      {canManageMembers && full.user_id ? (
                        <Link
                          to={`/members/${full.user_id}`}
                          className="touch-target-phone link-underline inline-flex items-center font-medium"
                        >
                          {full.linked_member_name}
                        </Link>
                      ) : (
                        full.linked_member_name
                      )}
                    </dd>
                  </div>
                )}
                {full.addresses && (
                  <div>
                    <dt className="text-theme-text-secondary">Addresses</dt>
                    <dd className="text-theme-text-primary whitespace-pre-wrap">{full.addresses}</dd>
                  </div>
                )}
                {full.verification_sources && (
                  <div>
                    <dt className="text-theme-text-secondary">Verified from</dt>
                    <dd className="text-theme-text-primary whitespace-pre-wrap">{full.verification_sources}</dd>
                  </div>
                )}
                {full.research_notes && (
                  <div>
                    <dt className="text-theme-text-secondary">Research notes</dt>
                    <dd className="text-theme-text-primary whitespace-pre-wrap">{full.research_notes}</dd>
                  </div>
                )}
                {full.is_memorial && (
                  <div>
                    <dt className="text-theme-text-secondary">Memorial details shown to</dt>
                    <dd className="text-theme-text-primary">
                      Date: {FIELD_VISIBILITY_LABELS[full.death_date_visibility]} · Circumstances:{' '}
                      {FIELD_VISIBILITY_LABELS[full.death_circumstances_visibility]} · Resting place:{' '}
                      {FIELD_VISIBILITY_LABELS[full.burial_location_visibility]}
                    </dd>
                  </div>
                )}
              </dl>
            </section>

            <section aria-labelledby="publish-heading" className="card space-y-3 p-4">
              <h2 id="publish-heading" className="text-theme-text-primary font-semibold">
                Publication
              </h2>
              {latest && <ClearanceSteps request={latest} />}
              {latest?.can_decide && (
                <Link to={`/history/clearance/${latest.id}`} className="btn-info btn-sm inline-block rounded-md">
                  Review this record
                </Link>
              )}
              {full.can_edit && full.clearance_required && !pendingReview && (
                <div className="flex flex-wrap gap-2">
                  {!clearedForPublic && (
                    <button
                      type="button"
                      disabled={busy}
                      className="btn-secondary btn-sm rounded-md"
                      onClick={() =>
                        void run(
                          () => historyService.submitForClearance(full.id, 'public'),
                          'Submitted for clearance',
                          'Could not submit this record'
                        )
                      }
                    >
                      Submit for public clearance
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={busy}
                    className="btn-secondary btn-sm rounded-md"
                    onClick={() =>
                      void run(
                        () => historyService.submitForClearance(full.id, 'review'),
                        'Sent for review',
                        'Could not submit this record'
                      )
                    }
                  >
                    Ask for a review
                  </button>
                </div>
              )}
              {full.can_publish && (
                <div className="flex flex-wrap gap-2">
                  {full.publication_level === 'draft' && (
                    <button
                      type="button"
                      disabled={busy}
                      className="btn-primary btn-sm rounded-md"
                      onClick={() =>
                        void run(
                          () => historyService.publish(full.id, 'members'),
                          'Published to members',
                          'Could not publish this record'
                        )
                      }
                    >
                      Publish to members
                    </button>
                  )}
                  {(full.publication_level !== 'public' || full.public_changes_pending) && (
                    <button
                      type="button"
                      disabled={busy || !clearedForPublic}
                      className="btn-primary btn-sm rounded-md"
                      title={clearedForPublic ? undefined : 'Clear this record through the clearance list first'}
                      onClick={() =>
                        void run(
                          () => historyService.publish(full.id, 'public'),
                          'Published to the public',
                          'Could not publish this record'
                        )
                      }
                    >
                      {full.public_changes_pending ? 'Publish changes to the public' : 'Publish to the public'}
                    </button>
                  )}
                  {full.publication_level === 'public' && (
                    <button
                      type="button"
                      disabled={busy}
                      className="btn-secondary btn-sm rounded-md"
                      onClick={() =>
                        void run(
                          () => historyService.unpublish(full.id, 'members'),
                          'Unpublished',
                          'Could not unpublish this record'
                        )
                      }
                    >
                      Members only
                    </button>
                  )}
                  {full.publication_level !== 'draft' && (
                    <button
                      type="button"
                      disabled={busy}
                      className="btn-secondary btn-sm rounded-md"
                      onClick={() =>
                        void run(
                          () => historyService.unpublish(full.id, 'draft'),
                          'Unpublished',
                          'Could not unpublish this record'
                        )
                      }
                    >
                      Return to draft
                    </button>
                  )}
                </div>
              )}
              <p className="text-theme-text-secondary text-xs">
                Public records appear on the department&rsquo;s own website when History → Titles, lists and clearance →
                Public website shows people.
              </p>
            </section>

            <section aria-labelledby="history-heading" className="card p-4">
              <h2 id="history-heading" className="text-theme-text-primary mb-2 font-semibold">
                Change history
              </h2>
              <RevisionList personId={full.id} refreshKey={revisionKey} />
            </section>
          </aside>
        )}
      </div>
    </div>
  );
};

export default HistoryPersonPage;
