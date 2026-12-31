/**
 * Cohort Detail
 *
 * The management surface for a running course: the class timeline with live
 * attendance counts, and the roster with each member's pipeline progress.
 *
 * Recruit schools change — instructors call out, weather moves an evolution,
 * a make-up class gets added. Every one of those is an action here rather than
 * fifteen manual edits in the events UI: reschedule one class, cancel one,
 * add an ad-hoc class, or slide everything still to come by N days.
 *
 * A member on the roster opens the same URL from My Training and gets the
 * class timeline only. The server decides who may read the cohort — it answers
 * a member who is not on the roster with 404, and sends a roster member
 * `members: []` with no attendance counts — so the route is not gated on
 * `training.manage`. This page decides only which half to draw, from that same
 * grant: without it there is nothing on the roster to show and no action the
 * API would accept.
 */

import React, { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import toast from 'react-hot-toast';
import {
  AlertTriangle,
  GraduationCap,
  CalendarClock,
  CalendarRange,
  CheckCircle2,
  ExternalLink,
  RefreshCw,
  Trash2,
  UserPlus,
  Users,
  XCircle,
} from 'lucide-react';
import { courseCohortService } from '../../services/api';
import { MAX_COHORT_SHIFT_DAYS, MEMBER_SEARCH_MIN_CHARS } from '../../constants/config';
import { shiftDaysError } from '../../utils/cohortShift';
import { SkeletonPage } from '../../components/ux/Skeleton';
import { TrainingPageHeader } from '../../components/training/TrainingPageHeader';
import { EmptyState } from '../../components/ux/EmptyState';
import { ConfirmDialog } from '../../components/ux/ConfirmDialog';
import { Modal } from '../../components/Modal';
import { CohortMissedClassesModal } from '../../components/training/CohortMissedClassesModal';
import DateTimeQuarterHour from '../../components/ux/DateTimeQuarterHour';
import { useTimezone } from '../../hooks/useTimezone';
import { useMemberSearch } from '../../hooks/useMemberSearch';
import { formatDate, formatForDateTimeInput, formatShortDateTime, localToUTC } from '../../utils/dateFormatting';
import { COHORT_CLASS_STATUS_COLORS, COHORT_MEMBER_STATUS_COLORS, COHORT_STATUS_COLORS } from '../../constants/cohort';
import {
  COHORT_CLASS_STATUS_LABELS,
  COHORT_MEMBER_STATUS_LABELS,
  COHORT_STATUS_LABELS,
  CohortClassStatus,
  CohortMemberStatus,
} from '../../constants/enums';
import { getErrorMessage, toAppError } from '../../utils/errorHandling';
import { useAuthStore } from '../../stores/authStore';
import { displayNameOf } from '../../utils/memberName';
import type { CourseCohortClass, CourseCohortDetail } from '../../types/training';

type TabId = 'classes' | 'roster';

const CohortMemberPicker: React.FC<{
  onClose: () => void;
  onSelect: (member: { userId: string; memberName: string }) => void;
}> = ({ onClose, onSelect }) => {
  const [query, setQuery] = useState('');
  const { results, loading, error, tooShort } = useMemberSearch(query);

  return (
    <Modal isOpen onClose={onClose} title="Add a member to this cohort">
      <input
        type="search"
        className="form-input"
        placeholder="Search members by name"
        aria-label="Search members by name"
        value={query}
        onChange={(event) => setQuery(event.target.value)}
      />
      {tooShort ? (
        <p className="text-theme-text-muted mt-2 text-sm">Enter at least {MEMBER_SEARCH_MIN_CHARS} characters.</p>
      ) : loading ? (
        <p className="text-theme-text-muted mt-2 text-sm" role="status">
          Searching…
        </p>
      ) : error ? (
        <p className="alert-danger mt-2 text-sm" role="alert">
          {error}
        </p>
      ) : results.length === 0 ? (
        <p className="text-theme-text-muted mt-2 text-sm" role="status">
          No members match your search.
        </p>
      ) : (
        <ul className="divide-theme-surface-border mt-2 divide-y">
          {results.map(({ id, name, member_reference }) => (
            <li key={id}>
              <button
                type="button"
                className="hover:bg-theme-surface-hover touch:min-h-11 w-full p-2 text-left text-sm"
                onClick={() => onSelect({ userId: id, memberName: name })}
              >
                {name}
                {member_reference && <span className="text-theme-text-muted ml-2">{member_reference}</span>}
              </button>
            </li>
          ))}
        </ul>
      )}
    </Modal>
  );
};

export const CohortDetailPage: React.FC = () => {
  const { cohortId } = useParams<{ cohortId: string }>();
  const navigate = useNavigate();
  const tz = useTimezone();
  // The server refuses these changes at a shared station (station_areas.py).
  const canManage = useAuthStore((state) => state.checkPermission('training.manage') && !state.user?.station);

  const [cohort, setCohort] = useState<CourseCohortDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [selectedTab, setTab] = useState<TabId>('classes');
  // A member has no roster tab to be on.
  const tab: TabId = canManage ? selectedTab : 'classes';
  const [busy, setBusy] = useState(false);

  const [reschedulingId, setReschedulingId] = useState<string | null>(null);
  const [rescheduleValue, setRescheduleValue] = useState('');
  const [cancelTarget, setCancelTarget] = useState<CourseCohortClass | null>(null);
  const [showShift, setShowShift] = useState(false);
  const [shiftDays, setShiftDays] = useState('7');
  const [removeTarget, setRemoveTarget] = useState<{
    userId: string;
    name: string;
  } | null>(null);
  const [pickingMember, setPickingMember] = useState(false);
  const [missedFor, setMissedFor] = useState<{ userId: string; name: string } | null>(null);

  const load = useCallback(async () => {
    if (!cohortId) return;
    setLoading(true);
    try {
      setCohort(await courseCohortService.getCohort(cohortId));
    } catch (err: unknown) {
      // 404 is the server's answer to a member who is not on the roster as
      // well as to a removed cohort; the not-found state below says so, and a
      // toast on top of it would read as a fault.
      if (toAppError(err).status !== 404) {
        toast.error(getErrorMessage(err, 'Failed to load the cohort'));
      }
      setCohort(null);
    } finally {
      setLoading(false);
    }
  }, [cohortId]);

  useEffect(() => {
    void load();
  }, [load]);

  // Re-reads the cohort without the page skeleton, so an open dialog — the
  // missed-classes decision panel — stays mounted while the roster updates.
  const refresh = useCallback(async () => {
    if (!cohortId) return;
    try {
      setCohort(await courseCohortService.getCohort(cohortId));
    } catch (err: unknown) {
      toast.error(getErrorMessage(err, 'Failed to refresh the cohort'));
    }
  }, [cohortId]);

  const withBusy = async (action: () => Promise<void>) => {
    setBusy(true);
    try {
      await action();
    } finally {
      setBusy(false);
    }
  };

  const handleReschedule = (item: CourseCohortClass) =>
    withBusy(async () => {
      if (!cohortId || !rescheduleValue) return;
      try {
        const utcStart = localToUTC(rescheduleValue, tz);
        const durationMs = new Date(item.scheduled_end).getTime() - new Date(item.scheduled_start).getTime();
        await courseCohortService.rescheduleClass(cohortId, item.id, {
          scheduled_start: utcStart,
          scheduled_end: new Date(new Date(utcStart).getTime() + durationMs).toISOString(),
        });
        toast.success('Class moved. The calendar event moved with it');
        setReschedulingId(null);
        await load();
      } catch (err: unknown) {
        toast.error(getErrorMessage(err, 'Could not move the class'));
      }
    });

  const handleCancelClass = () =>
    withBusy(async () => {
      if (!cohortId || !cancelTarget) return;
      try {
        await courseCohortService.cancelClass(cohortId, cancelTarget.id, 'Cancelled by the training officer');
        toast.success('Class cancelled — attendees will see the cancellation');
        setCancelTarget(null);
        await load();
      } catch (err: unknown) {
        toast.error(getErrorMessage(err, 'Could not cancel the class'));
      }
    });

  const handleShift = () =>
    withBusy(async () => {
      if (!cohortId) return;
      const shiftError = shiftDaysError(shiftDays);
      if (shiftError) {
        toast.error(shiftError);
        return;
      }
      const days = Number(shiftDays);
      try {
        const result = await courseCohortService.shiftClasses(cohortId, {
          days,
        });
        toast.success(`Moved ${result.success_count} upcoming class${result.success_count === 1 ? '' : 'es'}`);
        setShowShift(false);
        await load();
      } catch (err: unknown) {
        toast.error(getErrorMessage(err, 'Could not shift the schedule'));
      }
    });

  const handleRegenerate = () =>
    withBusy(async () => {
      if (!cohortId) return;
      try {
        const result = await courseCohortService.regenerate(cohortId);
        if (result.success_count > 0) {
          toast.success(`Created ${result.success_count} missing event${result.success_count === 1 ? '' : 's'}`);
        } else if (result.warnings.length === 0) {
          toast.success('Every class already has an event');
        }
        result.warnings.forEach((w) => toast.error(w));
        await load();
      } catch (err: unknown) {
        toast.error(getErrorMessage(err, 'Could not regenerate events'));
      }
    });

  // A late joiner is RSVP'd to the classes still to come only. When they also
  // missed classes, the decision panel opens at once rather than leaving the
  // officer to notice the badge.
  const handleAddMember = (member: { userId: string; memberName: string }) =>
    withBusy(async () => {
      if (!cohortId) return;
      setPickingMember(false);
      try {
        const result = await courseCohortService.addMembers(cohortId, { user_ids: [member.userId] });
        result.warnings.forEach((w) => toast.error(w));
        if (result.success_count === 0) {
          // A refusal names its reason in the warnings above.
          if (result.warnings.length === 0) toast.success(`${member.memberName} is already on the roster`);
          return;
        }
        toast.success(`${member.memberName} added — they are on every class still to come`);
        const refreshed = await courseCohortService.getCohort(cohortId);
        setCohort(refreshed);
        const added = refreshed.members.find((m) => m.user_id === member.userId);
        if ((added?.missed_classes_pending ?? 0) > 0) {
          setMissedFor({ userId: member.userId, name: member.memberName });
        }
      } catch (err: unknown) {
        toast.error(getErrorMessage(err, 'Could not add the member'));
      }
    });

  const handleRemoveMember = () =>
    withBusy(async () => {
      if (!cohortId || !removeTarget) return;
      try {
        await courseCohortService.removeMember(cohortId, removeTarget.userId);
        toast.success('Member withdrawn from the cohort');
        setRemoveTarget(null);
        await load();
      } catch (err: unknown) {
        toast.error(getErrorMessage(err, 'Could not remove the member'));
      }
    });

  // One trail for every state, the not-found one most of all, since a removed
  // cohort is exactly where a member arrives from a stale link. An officer's
  // runs through the hub and the cohort list (named as that list names
  // itself); a member's starts from My Training, since that list is
  // officer-only.
  const trail = canManage
    ? { underHub: '/training/admin', parentCrumbs: [{ label: 'Course Cohorts', path: '/training/cohorts' }] }
    : { section: '/training/my-training' };
  const placeholderHeader = <TrainingPageHeader icon={GraduationCap} title="Cohort" {...trail} />;

  if (loading) {
    return (
      <div className="mx-auto max-w-7xl px-4 py-8 sm:px-6 lg:px-8">
        {placeholderHeader}
        <SkeletonPage />
      </div>
    );
  }

  if (!cohort) {
    return (
      <div className="mx-auto max-w-7xl px-4 py-8 sm:px-6 lg:px-8">
        {placeholderHeader}
        <EmptyState
          icon={AlertTriangle}
          title="Cohort not found"
          description="It may have been removed, or you may not have access to it."
          actions={[
            canManage
              ? {
                  label: 'Back to cohorts',
                  onClick: () => {
                    void navigate('/training/cohorts');
                  },
                }
              : {
                  label: 'Back to My Training',
                  onClick: () => {
                    void navigate('/training/my-training');
                  },
                },
          ]}
        />
      </div>
    );
  }

  const onRoster = cohort.members.filter((m) => m.status !== CohortMemberStatus.WITHDRAWN).length;
  const missingEvents = cohort.classes.filter((c) => !c.event_id && c.status !== CohortClassStatus.CANCELLED).length;

  return (
    <div className="mx-auto max-w-7xl px-4 py-8 sm:px-6 lg:px-8">
      <TrainingPageHeader
        icon={GraduationCap}
        title={cohort.name}
        subtitle={
          <>
            {/* Beside the line, not in the heading the route announcer reads
                aloud as the page's name. */}
            <span className={`badge mr-2 ${COHORT_STATUS_COLORS[cohort.status] ?? ''}`}>
              {COHORT_STATUS_LABELS[cohort.status] ?? cohort.status}
            </span>
            {cohort.course_name} · starts {formatDate(cohort.start_date, tz)}
            {cohort.program_name ? ` · ${cohort.program_name}` : ''}
          </>
        }
        {...trail}
        actions={
          canManage && (
            <>
              <button
                type="button"
                onClick={() => setShowShift((s) => !s)}
                disabled={busy}
                className="btn-icon border-theme-surface-border flex items-center gap-2 border px-3 text-sm"
              >
                <CalendarClock className="h-4 w-4" />
                <span>Shift remaining</span>
              </button>
              {missingEvents > 0 && (
                <button
                  type="button"
                  onClick={() => void handleRegenerate()}
                  disabled={busy}
                  className="btn-icon flex items-center gap-2 border border-amber-500/40 px-3 text-sm text-amber-700 dark:text-amber-400"
                >
                  <RefreshCw className="h-4 w-4" />
                  <span>
                    Create {missingEvents} missing event
                    {missingEvents === 1 ? '' : 's'}
                  </span>
                </button>
              )}
            </>
          )
        }
      />

      {(cohort.description || (canManage && cohort.notes)) && (
        <div className="card-secondary mb-6 space-y-2 p-4 text-sm">
          {cohort.description && <p className="text-theme-text-secondary whitespace-pre-line">{cohort.description}</p>}
          {/* Notes are the training officers' own; a member sees the description only. */}
          {canManage && cohort.notes && (
            <p className="text-theme-text-muted whitespace-pre-line">
              <span className="text-theme-text-primary font-medium">Notes: </span>
              {cohort.notes}
            </p>
          )}
        </div>
      )}

      {canManage && showShift && (
        <div className="card-secondary mb-6 flex flex-wrap items-end gap-3 p-4">
          <div>
            <label className="form-label" htmlFor="shift-days">
              Move upcoming classes by
            </label>
            <input
              id="shift-days"
              type="number"
              min={-MAX_COHORT_SHIFT_DAYS}
              max={MAX_COHORT_SHIFT_DAYS}
              step={1}
              value={shiftDays}
              onChange={(e) => setShiftDays(e.target.value)}
              className="form-input md:max-w-[10rem]"
            />
            <p className="text-theme-text-muted mt-1 text-xs">
              Days, up to {MAX_COHORT_SHIFT_DAYS} either way. Negative pulls the schedule forward. Classes that already
              happened are left alone.
            </p>
          </div>
          <button type="button" onClick={() => void handleShift()} disabled={busy} className="btn-primary">
            Apply
          </button>
        </div>
      )}

      {canManage ? (
        <div className="tab-scroll mb-4">
          {[
            { id: 'classes' as const, label: `Classes (${cohort.classes.length})` },
            { id: 'roster' as const, label: `Roster (${onRoster})` },
          ].map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id)}
              aria-current={tab === t.id ? 'page' : undefined}
              className={`mobile-touch-target px-4 text-sm whitespace-nowrap ${
                tab === t.id ? 'text-theme-text-primary border-b-2 border-red-500 font-medium' : 'text-theme-text-muted'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
      ) : (
        <h2 className="text-theme-text-primary mb-4 text-lg font-semibold">Class schedule</h2>
      )}

      {tab === 'classes' && (
        <ol className="space-y-2">
          {cohort.classes.map((item) => {
            const cancelled = item.status === CohortClassStatus.CANCELLED;
            return (
              <li key={item.id} className={`card-secondary p-4 ${cancelled ? 'opacity-60' : ''}`}>
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="bg-theme-surface flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-xs font-semibold">
                        {item.sequence}
                      </span>
                      <span className="text-theme-text-primary font-medium">{item.title}</span>
                      <span className={`badge ${COHORT_CLASS_STATUS_COLORS[item.status] ?? ''}`}>
                        {COHORT_CLASS_STATUS_LABELS[item.status] ?? item.status}
                      </span>
                      {canManage && !item.event_id && !cancelled && (
                        <span className="badge bg-amber-500/20 text-amber-800 dark:text-amber-400">No event</span>
                      )}
                    </div>

                    <p className="text-theme-text-secondary mt-1 text-sm">
                      {formatShortDateTime(item.scheduled_start, tz)}
                    </p>

                    <div className="text-theme-text-muted mt-1 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs">
                      {item.credit_hours != null && (
                        <span>
                          {item.credit_hours} credit{item.credit_hours === 1 ? '' : 's'}
                        </span>
                      )}
                      {item.instructor && <span>{item.instructor}</span>}
                      {item.rsvp_count != null && (
                        <span className="flex items-center gap-1">
                          <Users className="h-3 w-3" />
                          {item.rsvp_count} signed up
                        </span>
                      )}
                      {item.checked_in_count != null && item.checked_in_count > 0 && (
                        <span className="flex items-center gap-1 text-green-700 dark:text-green-400">
                          <CheckCircle2 className="h-3 w-3" />
                          {item.checked_in_count} attended
                        </span>
                      )}
                      {item.event_id && (
                        <Link
                          to={`/events/${item.event_id}`}
                          className="flex items-center gap-1 text-red-700 hover:underline dark:text-red-400"
                        >
                          <ExternalLink className="h-3 w-3" />
                          Event
                        </Link>
                      )}
                    </div>

                    {cancelled && item.cancellation_reason && (
                      <p className="text-theme-text-muted mt-1 text-xs">{item.cancellation_reason}</p>
                    )}
                  </div>

                  {canManage && !cancelled && (
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => {
                          setReschedulingId(item.id);
                          setRescheduleValue(formatForDateTimeInput(item.scheduled_start, tz));
                        }}
                        className="btn-icon"
                        aria-label={`Reschedule ${item.title}`}
                        title="Reschedule"
                      >
                        <CalendarClock className="h-4 w-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setCancelTarget(item)}
                        className="btn-icon hover:text-red-700 dark:hover:text-red-400"
                        aria-label={`Cancel ${item.title}`}
                        title="Cancel class"
                      >
                        <XCircle className="h-4 w-4" />
                      </button>
                    </div>
                  )}
                </div>

                {canManage && reschedulingId === item.id && (
                  <div className="border-theme-surface-border mt-3 flex flex-wrap items-end gap-2 border-t pt-3">
                    <DateTimeQuarterHour
                      value={rescheduleValue}
                      onChange={(value: string) => setRescheduleValue(value)}
                    />
                    <button
                      type="button"
                      onClick={() => void handleReschedule(item)}
                      disabled={busy}
                      className="btn-primary"
                    >
                      Move class
                    </button>
                    <button type="button" onClick={() => setReschedulingId(null)} className="btn-icon px-3">
                      Cancel
                    </button>
                  </div>
                )}
              </li>
            );
          })}

          {cohort.classes.length === 0 && (
            <EmptyState
              icon={CalendarRange}
              title="No classes on this cohort"
              description={
                canManage ? 'Generation may not have run yet.' : 'Your training officer has not scheduled any yet.'
              }
            />
          )}
        </ol>
      )}

      {tab === 'roster' && (
        <div className="space-y-2">
          <div className="flex justify-end">
            <button
              type="button"
              onClick={() => setPickingMember(true)}
              disabled={busy}
              className="btn-primary flex items-center gap-1 text-sm"
            >
              <UserPlus className="h-4 w-4" aria-hidden="true" />
              Add member
            </button>
          </div>
          {cohort.members.length === 0 ? (
            <EmptyState
              icon={UserPlus}
              title="Nobody on the roster yet"
              description="Add members so they see the classes on their calendar and earn credit as they attend."
            />
          ) : (
            <ul className="space-y-2">
              {cohort.members.map((member) => (
                <li key={member.id} className="card-secondary flex flex-wrap items-center justify-between gap-3 p-4">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-theme-text-primary font-medium">{displayNameOf(member) || 'Member'}</span>
                      <span className={`badge ${COHORT_MEMBER_STATUS_COLORS[member.status] ?? ''}`}>
                        {COHORT_MEMBER_STATUS_LABELS[member.status] ?? member.status}
                      </span>
                    </div>
                    {member.email && <p className="text-theme-text-muted text-xs break-all">{member.email}</p>}
                    {(member.missed_classes_pending ?? 0) > 0 && (
                      <button
                        type="button"
                        onClick={() =>
                          setMissedFor({ userId: member.user_id, name: displayNameOf(member) || 'this member' })
                        }
                        className="mt-1 text-xs font-medium text-amber-800 hover:underline dark:text-amber-300"
                      >
                        {member.missed_classes_pending} class
                        {member.missed_classes_pending === 1 ? '' : 'es'} held before they joined — decide
                      </button>
                    )}
                  </div>

                  <div className="flex items-center gap-3">
                    {member.progress_percentage != null && (
                      <div className="w-32">
                        <div className="text-theme-text-muted mb-1 flex justify-between text-xs">
                          <span>Progress</span>
                          <span>{Math.round(member.progress_percentage)}%</span>
                        </div>
                        <div className="bg-theme-surface h-1.5 w-full rounded-full">
                          <div
                            className="h-1.5 rounded-full bg-red-800"
                            style={{
                              width: `${Math.min(100, member.progress_percentage)}%`,
                            }}
                          />
                        </div>
                      </div>
                    )}
                    {member.enrollment_id && (
                      <Link
                        to={`/training/my-progress/${member.enrollment_id}`}
                        className="text-xs text-red-700 hover:underline dark:text-red-400"
                      >
                        View progress
                      </Link>
                    )}
                    {member.status === CohortMemberStatus.WITHDRAWN ? (
                      <button
                        type="button"
                        onClick={() =>
                          void handleAddMember({
                            userId: member.user_id,
                            memberName: displayNameOf(member) || 'This member',
                          })
                        }
                        disabled={busy}
                        className="btn-icon px-3 text-sm"
                        aria-label={`Add ${displayNameOf(member) || 'member'} back`}
                      >
                        Add back
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() =>
                          setRemoveTarget({
                            userId: member.user_id,
                            name: displayNameOf(member) || 'this member',
                          })
                        }
                        className="btn-icon hover:text-red-700 dark:hover:text-red-400"
                        aria-label={`Remove ${displayNameOf(member) || 'member'}`}
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {canManage && (
        <>
          <ConfirmDialog
            isOpen={cancelTarget !== null}
            title="Cancel this class?"
            message={`“${cancelTarget?.title ?? 'This class'}” will be marked cancelled and its calendar event cancelled too, so anyone signed up sees the change. The class stays on the cohort for the record.`}
            confirmLabel="Cancel class"
            variant="danger"
            loading={busy}
            onConfirm={() => void handleCancelClass()}
            onClose={() => setCancelTarget(null)}
          />

          {pickingMember && (
            <CohortMemberPicker
              onClose={() => setPickingMember(false)}
              onSelect={(member) => void handleAddMember(member)}
            />
          )}

          {cohortId && missedFor && (
            <CohortMissedClassesModal
              isOpen
              cohortId={cohortId}
              userId={missedFor.userId}
              memberName={missedFor.name}
              onClose={() => setMissedFor(null)}
              onChanged={() => void refresh()}
            />
          )}

          <ConfirmDialog
            isOpen={removeTarget !== null}
            title="Remove from this cohort?"
            message={`${removeTarget?.name ?? 'This member'} will be withdrawn from the roster and taken off the classes still to come. Their pipeline enrollment, training records, and any class they already attended are kept.`}
            confirmLabel="Remove"
            variant="warning"
            loading={busy}
            onConfirm={() => void handleRemoveMember()}
            onClose={() => setRemoveTarget(null)}
          />
        </>
      )}
    </div>
  );
};

export default CohortDetailPage;
