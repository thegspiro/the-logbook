/**
 * A member's voting waiting period, and the secretary's override of it.
 *
 * Election Settings sets a waiting period per member type ("administrative
 * members may vote a year after becoming administrative"). The wait counts
 * from when the member became that type, which the app has recorded only
 * since this release — older dates are a best guess — so a secretary can
 * correct the date the wait counts from, or waive the wait for this member.
 *
 * A waiver never lifts a type the department made ineligible, nor an
 * attendance requirement. Shown with elections.manage only, matching the
 * endpoint.
 */

import React, { useRef, useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router';
import { Loader2 } from 'lucide-react';
import toast from 'react-hot-toast';
import { electionService } from '../../services/api';
import type { MemberVotingEligibility, MemberVotingEligibilityUpdate } from '../../types/election';
import { MEETING_KIND_LABELS } from '../../modules/elections/eligibilityRules';
import { formatCalendarDate, getTodayLocalDate } from '../../utils/dateFormatting';
import { useTimezone } from '../../hooks/useTimezone';
import { getErrorMessage } from '../../utils/errorHandling';
import { useConfirm } from '../../contexts/ConfirmContext';

interface VotingEligibilitySectionProps {
  userId: string;
  memberName: string;
  /** Changes with anything a waiting period counts from: class, standing, service dates. */
  refreshKey?: string | undefined;
  /** Called after an override is saved or removed, so a page showing the
   *  member's eligibility elsewhere can read it again. */
  onSaved?: (() => void) | undefined;
}

type WaitOutcome = MemberVotingEligibility['outcomes'][number];

const BADGE_TONE = {
  success: 'bg-theme-alert-success-bg text-theme-alert-success-text border-theme-alert-success-border',
  warning: 'bg-theme-alert-warning-bg text-theme-alert-warning-text border-theme-alert-warning-border',
  danger: 'bg-theme-alert-danger-bg text-theme-alert-danger-text border-theme-alert-danger-border',
} as const;

// The labels speak of the wait, never "Can vote": attendance is judged at each
// election, so a finished wait does not promise a ballot.
const outcomeBadge = (outcome: WaitOutcome): { label: string; tone: keyof typeof BADGE_TONE } => {
  switch (outcome.state) {
    case 'never':
      return { label: 'Cannot vote', tone: 'danger' };
    case 'waiting':
      return { label: 'Waiting', tone: 'warning' };
    case 'waived':
      return { label: 'Wait waived', tone: 'success' };
    case 'eligible':
      return { label: 'Wait over', tone: 'success' };
    default:
      return { label: 'No wait', tone: 'success' };
  }
};

/** Why, in the server's own words where it gives them: the ballot check says the same. */
const outcomeDetail = (outcome: WaitOutcome): string => {
  if (outcome.reason) return outcome.reason;
  switch (outcome.state) {
    case 'never':
      return 'Not eligible to vote';
    case 'waived':
      return 'Waiting period waived';
    case 'waiting':
      return `May vote from ${formatCalendarDate(outcome.eligible_from)}`;
    case 'eligible':
      return outcome.eligible_from
        ? `Waiting period over since ${formatCalendarDate(outcome.eligible_from)}`
        : 'Waiting period does not hold them back';
    default:
      return 'No waiting period';
  }
};

const MeetingBox: React.FC<{ outcome: WaitOutcome }> = ({ outcome }) => {
  const badge = outcomeBadge(outcome);
  return (
    <li className="card-secondary p-4" data-testid={`wait-outcome-${outcome.meeting_kind}`}>
      <div className="flex items-start justify-between gap-2">
        <h3 className="text-theme-text-primary min-w-0 text-sm font-semibold">
          {MEETING_KIND_LABELS[outcome.meeting_kind]}
        </h3>
        <span className={`badge shrink-0 border whitespace-nowrap ${BADGE_TONE[badge.tone]}`}>{badge.label}</span>
      </div>
      <p className="text-theme-text-secondary mt-2 text-sm">{outcomeDetail(outcome)}</p>
    </li>
  );
};

export const VotingEligibilitySection: React.FC<VotingEligibilitySectionProps> = ({
  userId,
  memberName,
  refreshKey,
  onSaved,
}) => {
  const [data, setData] = useState<MemberVotingEligibility | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [startDate, setStartDate] = useState('');
  const [waived, setWaived] = useState(false);
  const [reason, setReason] = useState('');
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const { confirm } = useConfirm();
  const tz = useTimezone();
  // The date says when the member became their type, so it cannot be ahead
  // of the department's today; the server refuses one too.
  const today = getTodayLocalDate(tz);

  const shown = useRef<MemberVotingEligibility | null>(null);

  const adopt = (next: MemberVotingEligibility, keepDraft = false) => {
    const before = shown.current;
    shown.current = next;
    setData(next);
    // A refresh leaves edits in progress alone unless the stored override
    // itself changed: a new class or standing clears its date, and saving the
    // one shown before would put it back.
    if (
      keepDraft &&
      before?.user_id === next.user_id &&
      before.voting_wait_from === next.voting_wait_from &&
      before.voting_wait_waived === next.voting_wait_waived &&
      before.voting_wait_override_reason === next.voting_wait_override_reason
    )
      return;
    setStartDate(next.voting_wait_from ?? '');
    setWaived(next.voting_wait_waived);
    setReason(next.voting_wait_override_reason ?? '');
    setFormError(null);
  };

  const load = useCallback(async () => {
    try {
      adopt(await electionService.getMemberVotingEligibility(userId), true);
      setLoadError(null);
    } catch (err: unknown) {
      setLoadError(getErrorMessage(err, 'Failed to load voting eligibility'));
    }
  }, [userId]);

  useEffect(() => {
    void load();
  }, [load, refreshKey]);

  if (loadError) {
    return (
      <section className="card p-6" aria-labelledby="voting-eligibility-heading">
        <h2 id="voting-eligibility-heading" className="text-theme-text-primary text-lg font-semibold">
          Voting eligibility
        </h2>
        <p role="alert" className="mt-2 text-sm text-red-700 dark:text-red-400">
          {loadError}
        </p>
      </section>
    );
  }
  if (!data) {
    return (
      <section className="card flex justify-center p-6" aria-label="Voting eligibility" aria-busy="true">
        <Loader2 className="text-theme-text-muted h-6 w-6 animate-spin" aria-hidden="true" />
      </section>
    );
  }

  const storedDate = data.voting_wait_from ?? '';
  const dirty =
    startDate !== storedDate ||
    waived !== data.voting_wait_waived ||
    reason.trim() !== (data.voting_wait_override_reason ?? '');
  const hasOverride = data.voting_wait_from !== null && data.voting_wait_from !== undefined;
  const overridden = hasOverride || data.voting_wait_waived;

  const save = async (payload: MemberVotingEligibilityUpdate, success: string) => {
    try {
      setSaving(true);
      adopt(await electionService.updateMemberVotingEligibility(userId, payload));
      toast.success(success);
      onSaved?.();
    } catch (err: unknown) {
      setFormError(getErrorMessage(err, 'Failed to save the override'));
    } finally {
      setSaving(false);
    }
  };

  const handleSave = () => {
    const settingOverride = startDate !== '' || waived;
    if (settingOverride && !reason.trim()) {
      setFormError('Give a reason for the override.');
      return;
    }
    // ISO dates compare correctly as strings.
    if (startDate && startDate > today) {
      setFormError('The date the wait counts from cannot be after today.');
      return;
    }
    // Every field the form owns, so a cleared date is a clear (pitfall #1).
    void save(
      {
        voting_wait_from: startDate || null,
        voting_wait_waived: waived,
        reason: reason.trim() || undefined,
      },
      'Voting eligibility saved'
    );
  };

  const handleClear = async () => {
    const ok = await confirm({
      title: 'Remove the override?',
      message: `${memberName}'s waiting period will count from when they became ${(
        data.member_type_label ?? 'their type'
      ).toLowerCase()} again, and the recorded reason is removed.`,
      confirmLabel: 'Remove override',
      cancelLabel: 'Keep it',
      variant: 'warning',
    });
    if (ok) void save({ voting_wait_from: null, voting_wait_waived: false }, 'Override removed');
  };

  return (
    <section className="card @container p-6" aria-labelledby="voting-eligibility-heading">
      <h2 id="voting-eligibility-heading" className="text-theme-text-primary text-lg font-semibold">
        Voting eligibility
      </h2>
      <p className="text-theme-text-secondary mt-1 text-sm">
        {data.member_type_label ? `Member type: ${data.member_type_label}` : 'Not a voting member type'}
        {/* A tier the department added can have no built-in type and still a
            wait of its own, counted from this date. */}
        {data.type_since
          ? data.member_type_label
            ? `, since ${formatCalendarDate(data.type_since)}`
            : ` (membership status recorded since ${formatCalendarDate(data.type_since)})`
          : data.member_type_label && ' (start date not recorded)'}
      </p>
      {/* Laid out by the card's own width, never the viewport's: this card is
          wide on Edit Member and sits in a narrow sidebar on the profile. */}
      <div className="mt-4 grid gap-5 @[52rem]:grid-cols-[minmax(0,1.7fr)_minmax(0,1fr)]">
        <div className="min-w-0">
          <ul
            aria-label="Voting by kind of meeting"
            data-testid="voting-eligibility-fields"
            className="grid gap-3 @[34rem]:grid-cols-2"
          >
            {data.outcomes.map((outcome) => (
              <MeetingBox key={outcome.meeting_kind} outcome={outcome} />
            ))}
          </ul>
          <p className="text-theme-text-muted mt-3 text-xs">
            Under the voter rules in{' '}
            {/* A new tab, so checking the rules does not discard an override
                typed below and not saved yet. */}
            <Link
              to="/elections/settings?tab=eligibility"
              target="_blank"
              rel="noopener noreferrer"
              className="text-theme-text-primary underline hover:no-underline"
            >
              Election Settings (opens in a new tab)
            </Link>
            . Meeting attendance is judged separately, at each election.
          </p>
        </div>

        <fieldset className="card-secondary min-w-0 space-y-3 self-start p-4" disabled={saving}>
          <legend className="legend-inside text-theme-text-primary text-sm font-semibold">
            Override for this member
          </legend>
          <div>
            <label htmlFor="voting-wait-from" className="form-label">
              Count the wait from
            </label>
            <input
              id="voting-wait-from"
              type="date"
              className="form-input"
              value={startDate}
              max={today}
              onChange={(e) => setStartDate(e.target.value)}
              aria-describedby="voting-wait-from-help"
            />
            <p id="voting-wait-from-help" className="text-theme-text-muted mt-1 text-xs">
              Use when the member became their type earlier than the app recorded. Leave empty to use the recorded date.
            </p>
          </div>
          <label className="text-theme-text-primary flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              className="form-checkbox"
              checked={waived}
              onChange={(e) => setWaived(e.target.checked)}
            />
            Waive the waiting period
          </label>
          <p className="text-theme-text-muted text-xs">
            A waiver does not make a type that may never vote eligible, and does not lift an attendance requirement.
          </p>
          <div>
            <label htmlFor="voting-wait-reason" className="form-label">
              Reason
            </label>
            <input
              id="voting-wait-reason"
              type="text"
              className="form-input"
              maxLength={500}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="e.g., Made regular in March 2019"
            />
          </div>
          {formError && (
            <p role="alert" className="text-sm text-red-700 dark:text-red-400">
              {formError}
            </p>
          )}
          <div className="flex flex-wrap gap-3">
            <button
              type="button"
              className="btn-primary flex items-center gap-2"
              disabled={!dirty || saving}
              onClick={handleSave}
            >
              {saving && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
              Save override
            </button>
            {overridden && (
              <button type="button" className="btn-secondary" disabled={saving} onClick={() => void handleClear()}>
                Remove override
              </button>
            )}
          </div>
        </fieldset>
      </div>
    </section>
  );
};

export default VotingEligibilitySection;
