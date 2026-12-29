/**
 * A member's own typical election eligibility, on their own profile.
 *
 * Everything here is what the server decided under the department's Election
 * Settings defaults — the verdict, the waiting period, the attendance numbers
 * and each position — so this card and a real ballot cannot disagree. It is
 * deliberately not about any one election: a specific election can carry its
 * own rules and overrides, which the standing note says.
 *
 * Takes no member id. The endpoint answers only for the signed-in member, so
 * the page renders this on the viewer's own profile and nowhere else.
 */

import React, { useEffect, useState } from 'react';
import { Check, Loader2, X } from 'lucide-react';
import { electionService } from '../../services/api';
import type { MyAttendanceCheck, MyElectionEligibility, MyMeetingKindEligibility } from '../../types/election';
import { MEETING_KIND_LABELS, meetingTypesPhrase } from '../../modules/elections/eligibilityRules';
import { formatCalendarDate } from '../../utils/dateFormatting';
import { getErrorMessage } from '../../utils/errorHandling';

const waitLine = (wait: MyMeetingKindEligibility['wait']): string | null => {
  switch (wait.state) {
    case 'never':
      return 'Your member type does not vote at this meeting.';
    case 'waiting':
      // The end of the wait, not a promise of a vote: attendance or the
      // member's type can still hold them back after it.
      return `Waiting period ends ${formatCalendarDate(wait.eligible_from)}`;
    case 'waived':
      return 'Waiting period: complete';
    case 'eligible':
      return wait.eligible_from ? 'Waiting period: complete' : null;
    default:
      return null;
  }
};

const attendanceLine = (check: MyAttendanceCheck): string => {
  // Named, because two rules with the same numbers differ only by which
  // meetings they count.
  const meetings = meetingTypesPhrase(check.meeting_types);
  if (check.mode === 'percent') {
    // Two decimals at most: a rule of two-thirds is stored as 66.6667.
    const minimum = Number((check.min_pct ?? 0).toFixed(2));
    const scope = check.meeting_types?.length ? ` of ${meetings}` : '';
    return `Attendance: ${(check.actual_pct ?? 0).toFixed(1)}%${scope} over the last ${check.period_months ?? 0} months. ${minimum}% is required.`;
  }
  const attended = check.attended ?? 0;
  const considered = check.considered ?? 0;
  const required = check.required ?? 0;
  const waived = check.waived ?? 0;
  const requirement = `${required} ${required === 1 ? 'is' : 'are'} required.`;
  // A waived meeting stays in the window and is not counted, so the window
  // is named beside the count, as the ballot's own refusal does.
  return waived > 0
    ? `Attendance: ${attended} of ${considered} ${meetings} counted (the last ${check.looked_back ?? considered + waived}, ${waived} waived). ${requirement}`
    : `Attendance: ${attended} of the last ${considered} ${meetings}. ${requirement}`;
};

const PositionRow: React.FC<{ name: string; mayVote: boolean }> = ({ name, mayVote }) => (
  <li className="flex min-w-0 items-start gap-1.5">
    {mayVote ? (
      <Check className="text-theme-accent-green mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
    ) : (
      <X className="text-theme-accent-red mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
    )}
    <span className={`min-w-0 break-words ${mayVote ? 'text-theme-text-primary' : 'text-theme-text-muted'}`}>
      {name}
    </span>
    <span className="sr-only">{mayVote ? 'can vote' : 'cannot vote'}</span>
  </li>
);

const KindSection: React.FC<{ kind: MyMeetingKindEligibility }> = ({ kind }) => {
  const headingId = `election-eligibility-${kind.meeting_kind}`;
  const neverVotes = kind.wait.state === 'never';
  const wait = waitLine(kind.wait);
  // The lines above already say why when it is the wait or attendance; the
  // server's sentence is shown only for a refusal they do not explain.
  const explained = neverVotes || kind.wait.state === 'waiting' || kind.attendance.some((check) => !check.met);

  return (
    <section aria-labelledby={headingId} className="border-theme-surface-border space-y-2 border-t pt-4">
      <div className="flex items-center justify-between gap-2">
        <h3 id={headingId} className="text-theme-text-primary text-sm font-semibold">
          {MEETING_KIND_LABELS[kind.meeting_kind]}
        </h3>
        {kind.eligible ? (
          <span className="badge bg-theme-alert-success-bg text-theme-alert-success-text border-theme-alert-success-border shrink-0 border">
            Eligible
          </span>
        ) : (
          <span className="badge bg-theme-alert-danger-bg text-theme-alert-danger-text border-theme-alert-danger-border shrink-0 border">
            Not eligible
          </span>
        )}
      </div>
      <div className="text-theme-text-muted space-y-0.5 text-sm">
        {wait && <p>{wait}</p>}
        {!neverVotes &&
          (kind.attendance.length > 0 ? (
            kind.attendance.map((check, index) => <p key={index}>{attendanceLine(check)}</p>)
          ) : (
            <p>Attendance: none required</p>
          ))}
        {kind.eligible && kind.requires_check_in && <p>You must check in at the meeting to vote.</p>}
      </div>
      {kind.eligible ? (
        <>
          <p className="text-theme-text-muted pt-1 text-xs font-semibold">Positions you can vote on</p>
          <ul className="grid grid-cols-2 gap-x-3 gap-y-1.5 text-sm">
            {kind.positions.map((position) => (
              <PositionRow key={position.name} name={position.name} mayVote={position.may_vote} />
            ))}
            <PositionRow name="All other items" mayVote={kind.other_items_may_vote} />
          </ul>
        </>
      ) : (
        <p className="text-theme-text-primary text-sm font-medium">
          {!explained && kind.reason ? kind.reason : 'You cannot vote on any position at this meeting.'}
        </p>
      )}
    </section>
  );
};

interface ElectionEligibilityCardProps {
  /** Change it to read the eligibility again: a secretary on their own
   *  profile can save a waiver in the card beside this one. */
  refreshKey?: number | undefined;
  /** Called with what is shown whenever it is read or changed, so a summary elsewhere on the page needs no request of its own. */
  onLoaded?: ((eligibility: MyElectionEligibility) => void) | undefined;
}

export const ElectionEligibilityCard: React.FC<ElectionEligibilityCardProps> = ({ refreshKey, onLoaded }) => {
  const [data, setData] = useState<MyElectionEligibility | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    electionService
      .getMyEligibility()
      .then((result) => {
        if (cancelled) return;
        // On every member's own profile, so an answer without the meeting
        // kinds (an older server mid-upgrade) costs this card, not the page.
        const kinds: unknown = (result as Partial<MyElectionEligibility> | null)?.kinds;
        if (Array.isArray(kinds)) {
          setData(result);
          // A read after an earlier failure (the page asked again) succeeded.
          setLoadError(null);
        } else {
          setLoadError('Failed to load election eligibility');
        }
      })
      .catch((err: unknown) => {
        if (!cancelled) setLoadError(getErrorMessage(err, 'Failed to load election eligibility'));
      });
    return () => {
      cancelled = true;
    };
  }, [refreshKey]);

  useEffect(() => {
    if (data) onLoaded?.(data);
  }, [data, onLoaded]);

  if (loadError) {
    return (
      <section className="card p-6" aria-labelledby="election-eligibility-heading">
        <h2 id="election-eligibility-heading" className="text-theme-text-primary text-lg font-semibold">
          Election eligibility
        </h2>
        <p role="alert" className="mt-2 text-sm text-red-700 dark:text-red-400">
          {loadError}
        </p>
      </section>
    );
  }
  if (!data) {
    return (
      <section className="card flex justify-center p-6" aria-label="Election eligibility" aria-busy="true">
        <Loader2 className="text-theme-text-muted h-6 w-6 animate-spin" aria-hidden="true" />
      </section>
    );
  }

  return (
    <section className="card space-y-4 p-6" aria-labelledby="election-eligibility-heading">
      <div>
        <h2 id="election-eligibility-heading" className="text-theme-text-primary text-lg font-semibold">
          Election eligibility
        </h2>
        <p className="text-theme-text-muted text-xs">As of {formatCalendarDate(data.as_of)}</p>
      </div>
      <dl className="grid grid-cols-2 gap-3 text-sm">
        <div>
          <dt className="text-theme-text-muted">Member type</dt>
          <dd className="text-theme-text-primary font-medium">
            {data.member_type_label ?? 'Not a voting member type'}
          </dd>
        </div>
        <div>
          <dt className="text-theme-text-muted">Since</dt>
          <dd className="text-theme-text-primary font-medium">
            {data.type_since ? formatCalendarDate(data.type_since) : 'Not recorded'}
          </dd>
        </div>
      </dl>
      {data.kinds.map((kind) => (
        <KindSection key={kind.meeting_kind} kind={kind} />
      ))}
      <div className="alert-info text-theme-alert-info-text space-y-1 text-sm">
        <p>
          This shows your typical eligibility under the rules the secretary has set. A specific election may have
          different rules or exceptions.
        </p>
        <p className="font-semibold">Questions? Reach out to the secretary.</p>
      </div>
    </section>
  );
};

export default ElectionEligibilityCard;
