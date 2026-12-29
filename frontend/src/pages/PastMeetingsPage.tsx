/**
 * Elections › Past Meetings (secretary)
 *
 * Meetings held before The Logbook count toward voting only once someone has
 * compared their attendance with the minutes (owner decision, 2026-12-28).
 * This page is that list: open a meeting, paste or tick who was there, confirm,
 * and go on to the next. The address keeps the list and the meeting shown, so
 * the browser's Back button steps through them.
 */

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import toast from 'react-hot-toast';
import { ArrowLeft, CalendarCheck, Loader2, Plus } from 'lucide-react';
import { GovernancePageHeader } from '../components/governance/GovernancePageHeader';
import { EmptyState } from '../components/ux/EmptyState';
import { Pagination } from '../components/ux/Pagination';
import { ElectionsAreaNav } from '../modules/elections/components/ElectionsAreaNav';
import { AddPastMeetingDialog } from '../modules/elections/components/pastMeetings/AddPastMeetingDialog';
import { AttendanceEditor } from '../modules/elections/components/pastMeetings/AttendanceEditor';
import { PAST_MEETINGS_PATH, pastMeetingPath } from '../modules/elections/components/pastMeetings/paths';
import { SettledAttendance } from '../modules/elections/components/pastMeetings/SettledAttendance';
import { MEETING_TYPE_OPTIONS } from '../modules/minutes/utils/meetingTypes';
import { pastMeetingService } from '../services/pastMeetingService';
import type { PastMeetingConfirm, PastMeetingDetail, PastMeetingList, PastMeetingSummary } from '../types/pastMeeting';
import { PastMeetingState } from '../types/pastMeeting';
import { useTimezone } from '../hooks/useTimezone';
import { countOf } from '../utils/countOf';
import { formatCalendarDate, formatNumber, getTodayLocalDate } from '../utils/dateFormatting';
import { getErrorMessage } from '../utils/errorHandling';

const PAGE_SIZE = 50;

const STATES: { value: PastMeetingState; label: string }[] = [
  { value: PastMeetingState.PENDING, label: 'To confirm' },
  { value: PastMeetingState.CONFIRMED, label: 'Confirmed' },
  { value: PastMeetingState.DISMISSED, label: 'Not a meeting' },
];

const EMPTY: Record<PastMeetingState, { title: string; description: string }> = {
  pending: {
    title: 'Nothing to confirm',
    description:
      'Every past meeting on record has been checked. If the minutes show one that is missing, add it with Add a past meeting.',
  },
  confirmed: { title: 'No confirmed meetings yet', description: 'Meetings you confirm are listed here.' },
  dismissed: { title: 'Nothing here', description: 'Dates you mark as not a meeting are listed here.' },
};

const longDate = (date: string): string =>
  formatCalendarDate(date, { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' });

const typeLabel = (type: string): string => MEETING_TYPE_OPTIONS.find((o) => o.value === type)?.label ?? type;

/** The title, with the kind of meeting unless the title already is it. */
const titleOf = (meeting: PastMeetingSummary): string => {
  const kind = typeLabel(meeting.meeting_type);
  return meeting.title.toLowerCase() === kind.toLowerCase() ? meeting.title : `${meeting.title} · ${kind}`;
};

const summaryOf = (meeting: PastMeetingSummary): string => {
  if (meeting.recorded === 0) return 'No attendance yet';
  const present = `${formatNumber(meeting.present)} present`;
  return meeting.imported && meeting.state === PastMeetingState.PENDING
    ? `${present} in the imported records`
    : present;
};

/** The pending meeting to check after one held on `date`: the next older, else the newest left. */
const nextAfter = (meetings: PastMeetingSummary[], id: string, date: string): PastMeetingSummary | undefined => {
  const others = meetings.filter((m) => m.id !== id);
  return others.find((m) => m.meeting_date <= date) ?? others[0];
};

const Loading: React.FC<{ label: string }> = ({ label }) => (
  <div className="flex justify-center py-12" role="status" aria-live="polite">
    <Loader2 className="text-theme-text-muted h-8 w-8 animate-spin" aria-hidden="true" />
    <span className="sr-only">{label}</span>
  </div>
);

const PastMeetingsPage: React.FC = () => {
  const tz = useTimezone();
  const [params, setParams] = useSearchParams();
  const meetingId = params.get('meeting');
  const state = STATES.find((s) => s.value === params.get('show'))?.value ?? PastMeetingState.PENDING;

  const [page, setPage] = useState(1);
  const [list, setList] = useState<PastMeetingList | null>(null);
  const [meeting, setMeeting] = useState<PastMeetingDetail | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [adding, setAdding] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const request = useRef(0);

  const load = useCallback(async () => {
    const mine = ++request.current;
    setLoadError(null);
    setSaveError(null);
    try {
      if (meetingId) {
        setMeeting(null);
        const found = await pastMeetingService.get(meetingId);
        if (mine === request.current) setMeeting(found);
      } else {
        setMeeting(null);
        setList(null);
        const found = await pastMeetingService.list(state, (page - 1) * PAGE_SIZE, PAGE_SIZE);
        if (mine === request.current) setList(found);
      }
    } catch (err: unknown) {
      if (mine === request.current) {
        setLoadError(getErrorMessage(err, meetingId ? 'Could not load that meeting' : 'Could not load past meetings'));
      }
    }
  }, [meetingId, state, page]);

  useEffect(() => {
    void load();
    return () => {
      // An answer for the meeting just left must not replace the next one.
      request.current += 1;
    };
  }, [load]);

  // Another meeting replaces the page's body in place, so say so and start at
  // its top rather than leaving focus on a button that is gone.
  const shownId = meeting?.id;
  useEffect(() => {
    if (shownId) heading.current?.focus();
  }, [shownId]);

  // How many wait, and which comes next, while one meeting is open.
  const [pending, setPending] = useState<PastMeetingSummary[] | null>(null);
  const [pendingTotal, setPendingTotal] = useState(0);
  const readPending = useCallback(async (): Promise<PastMeetingSummary[]> => {
    const waiting = await pastMeetingService.list(PastMeetingState.PENDING, 0, 200);
    setPending(waiting.meetings);
    setPendingTotal(waiting.total);
    return waiting.meetings;
  }, []);
  useEffect(() => {
    if (!meetingId) return;
    // Only "Confirm and next" and the count depend on it; the meeting itself
    // can be confirmed without them.
    readPending().catch(() => setPending(null));
  }, [meetingId, readPending]);

  const showState = (next: PastMeetingState) => {
    setPage(1);
    setParams(next === PastMeetingState.PENDING ? {} : { show: next });
  };

  /** Run one change to the open meeting; its refusal is shown beside the buttons. */
  const change = async (work: () => Promise<void>, fallback: string): Promise<boolean> => {
    setBusy(true);
    setSaveError(null);
    try {
      await work();
      return true;
    } catch (err: unknown) {
      setSaveError(getErrorMessage(err, fallback));
      return false;
    } finally {
      setBusy(false);
    }
  };

  const goOn = async (from: PastMeetingDetail, next: boolean) => {
    if (next) {
      try {
        const following = nextAfter(await readPending(), from.id, from.meeting_date);
        if (following) {
          setParams({ meeting: following.id });
          return;
        }
      } catch {
        // Saved, but the next could not be found: the list shows what is left.
      }
    }
    setPage(1);
    setParams({});
  };

  const confirmRoll = async (from: PastMeetingDetail, roll: PastMeetingConfirm, next: boolean) => {
    if (!(await change(() => pastMeetingService.confirm(from.id, roll), 'Could not confirm the attendance'))) return;
    toast.success(`${formatCalendarDate(from.meeting_date)} confirmed`);
    await goOn(from, next);
  };

  const dismiss = async (from: PastMeetingDetail) => {
    if (!(await change(() => pastMeetingService.dismiss(from.id), 'Could not change that meeting'))) return;
    toast.success(`${formatCalendarDate(from.meeting_date)} marked as not a meeting. It can be restored.`);
    await goOn(from, true);
  };

  const putBack = async (work: () => Promise<void>, message: string) => {
    if (!(await change(work, 'Could not change that meeting'))) return;
    toast.success(message);
    await Promise.all([load(), readPending().catch(() => setPending(null))]);
  };

  const hasNext = meeting !== null && (pending ?? []).some((m) => m.id !== meeting.id);

  const body = () => {
    if (loadError) {
      return (
        <div role="alert" className="alert-danger space-y-3">
          <p>{loadError}</p>
          <button type="button" className="btn-secondary" onClick={() => void load()}>
            Try again
          </button>
        </div>
      );
    }

    if (meetingId) {
      if (!meeting) return <Loading label="Loading the meeting" />;
      const intro = (
        <div>
          <h2
            ref={heading}
            tabIndex={-1}
            className="text-theme-text-primary text-xl font-semibold focus:outline-hidden"
          >
            {longDate(meeting.meeting_date)}
          </h2>
          <p className="text-theme-text-secondary text-sm">
            {titleOf(meeting)}
            {meeting.state === PastMeetingState.PENDING &&
              pendingTotal > 0 &&
              ` · ${countOf(pendingTotal, 'meeting')} left to confirm`}
          </p>
        </div>
      );
      const back = (
        <Link
          to={
            meeting.state === PastMeetingState.PENDING
              ? PAST_MEETINGS_PATH
              : `${PAST_MEETINGS_PATH}?show=${meeting.state}`
          }
          className="text-theme-text-primary touch-target-phone inline-flex items-center gap-1 text-sm font-medium underline"
        >
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          All past meetings
        </Link>
      );
      if (meeting.state === PastMeetingState.PENDING) {
        return (
          <AttendanceEditor
            key={meeting.id}
            meeting={meeting}
            busy={busy}
            error={saveError}
            hasNext={hasNext}
            onConfirm={(roll, next) => void confirmRoll(meeting, roll, next)}
            onDismiss={() => void dismiss(meeting)}
          >
            {back}
            {intro}
          </AttendanceEditor>
        );
      }
      return (
        <div className="space-y-4">
          {back}
          {intro}
          {saveError && (
            <p role="alert" className="alert-danger text-sm">
              {saveError}
            </p>
          )}
          <SettledAttendance
            meeting={meeting}
            tz={tz}
            busy={busy}
            onReopen={(reason) =>
              void putBack(
                () => pastMeetingService.reopen(meeting.id, reason),
                'Reopened. Confirm it again when it is right.'
              )
            }
            onRestore={() => void putBack(() => pastMeetingService.restore(meeting.id), 'Restored to the list')}
          />
        </div>
      );
    }

    if (!list) return <Loading label="Loading past meetings" />;
    return (
      <>
        {state === PastMeetingState.PENDING && list.counts.pending > 0 && (
          <div className="alert-warning mb-4 text-sm">
            <p className="text-theme-text-primary">
              <strong>Finish this before the next election.</strong> These meetings do not count toward voting until you
              confirm who was there. Have the minutes ready: you can paste the names from them.
            </p>
          </div>
        )}
        <div role="group" aria-label="Show" className="mb-4 flex flex-wrap gap-2">
          {STATES.map((option) => (
            <button
              key={option.value}
              type="button"
              aria-pressed={state === option.value}
              onClick={() => showState(option.value)}
              className={`touch-target-phone rounded-md px-4 py-2 text-sm font-medium ${
                state === option.value
                  ? 'bg-red-800 text-white'
                  : 'bg-theme-surface text-theme-text-primary hover:bg-theme-surface-hover'
              }`}
            >
              {option.label} ({formatNumber(list.counts[option.value])})
            </button>
          ))}
        </div>
        {list.meetings.length === 0 ? (
          <EmptyState icon={CalendarCheck} {...EMPTY[state]} />
        ) : (
          <ul className="card divide-theme-surface-border divide-y" aria-label="Past meetings">
            {list.meetings.map((m) => (
              <li key={m.id} className="flex flex-wrap items-center justify-between gap-3 p-4">
                <div className="min-w-0">
                  <p className="text-theme-text-primary font-medium">{longDate(m.meeting_date)}</p>
                  <p className="text-theme-text-secondary text-sm break-words">
                    {m.title} · {summaryOf(m)}
                    {m.confirmed_by_name && ` · confirmed by ${m.confirmed_by_name}`}
                  </p>
                </div>
                <Link
                  to={pastMeetingPath(m.id)}
                  className="btn-secondary"
                  aria-label={`${state === PastMeetingState.PENDING ? 'Check attendance' : 'View'}, ${longDate(m.meeting_date)}`}
                >
                  {state === PastMeetingState.PENDING ? 'Check attendance' : 'View'}
                </Link>
              </li>
            ))}
          </ul>
        )}
        {list.total > PAGE_SIZE && (
          <Pagination
            className="mt-4"
            currentPage={page}
            totalItems={list.total}
            pageSize={PAGE_SIZE}
            onPageChange={setPage}
          />
        )}
      </>
    );
  };

  return (
    <div className="mx-auto max-w-7xl">
      <GovernancePageHeader
        icon={CalendarCheck}
        title="Past Meetings"
        breadcrumbLabel="Past Meetings"
        subtitle="Confirm who attended meetings held before The Logbook, so they count toward voting"
        actions={
          !meetingId && (
            <button
              type="button"
              className="btn-primary inline-flex items-center gap-2"
              onClick={() => setAdding(true)}
            >
              <Plus className="h-4 w-4" aria-hidden="true" />
              Add a past meeting
            </button>
          )
        }
      />
      <ElectionsAreaNav />
      {body()}
      <AddPastMeetingDialog
        isOpen={adding}
        today={getTodayLocalDate(tz)}
        onClose={() => setAdding(false)}
        onAdded={(added) => {
          setAdding(false);
          setParams({ meeting: added.id });
        }}
      />
    </div>
  );
};

export default PastMeetingsPage;
