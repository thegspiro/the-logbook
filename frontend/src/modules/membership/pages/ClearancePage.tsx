/**
 * Clearance to Staff: the members a clearance decision is waiting on.
 *
 * The daily check only ever proposes. A member becomes not cleared, or is
 * cleared again, when an officer holding `members.confirm_clearance` says so
 * here or on their profile (owner decision 2026-12-27). Everything shown is
 * what the server recorded; this page grades nothing itself (CLAUDE.md
 * pitfall #29).
 */

import React, { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router';
import { BadgeCheck } from 'lucide-react';
import toast from 'react-hot-toast';
import AdminPageHeader from '../../../components/admin/AdminPageHeader';
import { EmptyState, SkeletonCard } from '../../../components/ux';
import {
  ConfirmLapseDialog,
  DismissLapseDialog,
  EndHoldDialog,
} from '../../../components/member-profile/ClearanceDialogs';
import { ClearanceLapseDates } from '../../../components/member-profile/ClearanceLapseDates';
import { CLEARANCE_REASON_LABELS } from '../../../constants/clearance';
import { useConfirm } from '../../../contexts/ConfirmContext';
import { useTimezone } from '../../../hooks/useTimezone';
import { staffingClearanceService } from '../../../services/staffingClearanceService';
import { useAuthStore } from '../../../stores/authStore';
import type { ClearanceChange, ClearanceWaitingItem, ClearanceWaitingMember } from '../../../types/staffingClearance';
import { formatDateCustom } from '../../../utils/dateFormatting';
import { getErrorMessage } from '../../../utils/errorHandling';
import { MEMBERS_SETTINGS_CLEARANCE_GATE } from '../routes';

/** The same style as the calendar days beside them. */
const DAY = { month: 'short', day: 'numeric', year: 'numeric' } as const;

type Action = 'confirm' | 'dismiss' | 'end';

interface Pending {
  action: Action;
  member: ClearanceWaitingMember;
  item: ClearanceWaitingItem;
}

const labelOf = (item: ClearanceWaitingItem): string => item.label ?? CLEARANCE_REASON_LABELS[item.reason];

/** Something only an officer can move on: decide it, confirm a fix, or tell the member. */
const needsOfficer = (member: ClearanceWaitingMember): boolean =>
  member.ready ||
  member.items.some((item) => item.state === 'proposed' || (item.state === 'warned' && !item.warned_at));

const isHeld = (member: ClearanceWaitingMember): boolean => member.items.some((item) => item.state === 'in_effect');

const GROUPS: {
  key: string;
  title: string;
  description: string;
  holds: (member: ClearanceWaitingMember) => boolean;
}[] = [
  {
    key: 'decide',
    title: 'Waiting for an officer',
    description: 'Their time to fix something ran out, they fixed what held them, or no warning reached them by email.',
    holds: needsOfficer,
  },
  {
    key: 'held',
    title: 'Not cleared',
    description: 'They cannot take a crew seat until what is listed is fixed and an officer confirms it.',
    holds: (member) => !needsOfficer(member) && isHeld(member),
  },
  {
    key: 'warned',
    title: 'Warned',
    description: 'Still cleared to staff, and told what to fix and by when.',
    holds: (member) => !needsOfficer(member) && !isHeld(member),
  },
];

const ClearancePage: React.FC = () => {
  const tz = useTimezone();
  const { confirm } = useConfirm();
  const checkPermission = useAuthStore((state) => state.checkPermission);
  const [members, setMembers] = useState<ClearanceWaitingMember[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [pending, setPending] = useState<Pending | null>(null);
  const [telling, setTelling] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoadError(null);
    try {
      setMembers(await staffingClearanceService.waiting());
    } catch (err: unknown) {
      setLoadError(getErrorMessage(err, 'The list could not be loaded.'));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const changed = (name: string, change: ClearanceChange, done: string) => {
    setPending(null);
    if (change.email_sent) toast.success(`${done} ${name} was emailed.`);
    // Never silent: the officer has to pass it on when the email could not.
    else toast.error(`${done} The email to ${name} did not go out, so please tell them yourself.`);
    void load();
  };

  const told = async (member: ClearanceWaitingMember, item: ClearanceWaitingItem) => {
    const agreed = await confirm({
      title: `Did you tell ${member.member_name}?`,
      message: `Confirm that you told them about this yourself: ${labelOf(item)}. Their time to fix it starts today.`,
      confirmLabel: 'Yes, I told them',
      cancelLabel: 'Not yet',
    });
    if (!agreed) return;
    setTelling(item.hold_id);
    try {
      await staffingClearanceService.toldInPerson(member.user_id, item.hold_id);
      toast.success(`Recorded that you told ${member.member_name}.`);
      await load();
    } catch (err: unknown) {
      toast.error(getErrorMessage(err, 'That was not recorded.'));
    } finally {
      setTelling(null);
    }
  };

  const renderActions = (member: ClearanceWaitingMember, item: ClearanceWaitingItem) => {
    const act = (action: Action) => () => setPending({ action, member, item });
    const about = `${labelOf(item)}, ${member.member_name}`;
    if (item.state === 'in_effect') {
      return (
        <button
          type="button"
          className={`${item.fixed_at ? 'btn-primary' : 'btn-secondary'} text-sm`}
          aria-label={`This is resolved: ${about}`}
          onClick={act('end')}
        >
          This is resolved
        </button>
      );
    }
    return (
      <>
        {item.state === 'proposed' && (
          <button
            type="button"
            className="btn-primary text-sm"
            aria-label={`Mark not cleared: ${about}`}
            onClick={act('confirm')}
          >
            Mark not cleared
          </button>
        )}
        {item.state === 'warned' && !item.grace_ends_on && (
          <button
            type="button"
            className="btn-secondary text-sm"
            aria-label={`I told them myself: ${about}`}
            disabled={telling === item.hold_id}
            onClick={() => void told(member, item)}
          >
            I told them myself
          </button>
        )}
        <button
          type="button"
          className="btn-secondary text-sm"
          aria-label={`Keep them cleared: ${about}`}
          onClick={act('dismiss')}
        >
          Keep them cleared
        </button>
      </>
    );
  };

  const renderMember = (member: ClearanceWaitingMember) => (
    <li key={member.user_id} className="card p-4 sm:p-5">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <h3 className="min-w-0 font-semibold">
          <Link
            to={`/members/${member.user_id}`}
            className="text-theme-text-primary touch:min-h-11 inline-flex items-center break-words hover:underline"
          >
            {member.member_name}
          </Link>
        </h3>
        {member.future_shifts > 0 && (
          <p className="text-theme-text-secondary text-sm">
            On {member.future_shifts} coming {member.future_shifts === 1 ? 'shift' : 'shifts'}
          </p>
        )}
      </div>
      <ul className="divide-theme-surface-border mt-2 divide-y">
        {member.items.map((item) => (
          <li key={item.hold_id} className="flex flex-wrap items-start justify-between gap-3 py-3 last:pb-0">
            <div className="min-w-0 flex-[1_1_16rem]">
              <p className="text-theme-text-primary text-sm font-medium break-words">{labelOf(item)}</p>
              {item.state === 'in_effect' ? (
                <div className="text-theme-text-secondary mt-1 space-y-0.5 text-sm">
                  {item.effective_at && <p>Not cleared since {formatDateCustom(item.effective_at, DAY, tz)}.</p>}
                  {item.fixed_at && (
                    <p>Fixed on {formatDateCustom(item.fixed_at, DAY, tz)}. Confirm it to clear this reason.</p>
                  )}
                </div>
              ) : (
                <ClearanceLapseDates lapse={item} tz={tz} />
              )}
            </div>
            {member.can_decide && <div className="flex flex-wrap gap-2">{renderActions(member, item)}</div>}
          </li>
        ))}
      </ul>
      {!member.can_decide && (
        <p className="text-theme-text-muted mt-2 text-sm">This is you, so another officer has to decide it.</p>
      )}
    </li>
  );

  const renderBody = () => {
    if (loading) {
      return (
        <div className="space-y-3" aria-busy="true">
          <SkeletonCard />
          <SkeletonCard />
        </div>
      );
    }
    if (loadError) {
      return (
        <div className="alert-danger flex flex-wrap items-center gap-2" role="alert">
          <span className="min-w-0 flex-1 text-sm">{loadError}</span>
          <button type="button" className="btn-secondary mobile-touch-target px-3 text-sm" onClick={() => void load()}>
            Try again
          </button>
        </div>
      );
    }
    if (members.length === 0) {
      return (
        <div className="card p-4 sm:p-6">
          <EmptyState
            icon={BadgeCheck}
            title="Nobody is waiting"
            description="Members appear here when they are warned that something is about to lapse, when their time to fix it runs out, and while they are not cleared."
          />
        </div>
      );
    }
    return GROUPS.map(({ key, title, description, holds }) => {
      const rows = members.filter(holds);
      if (rows.length === 0) return null;
      return (
        <section key={key} aria-labelledby={`clearance-${key}`}>
          <h2 id={`clearance-${key}`} className="text-theme-text-primary text-lg font-semibold">
            {title} ({rows.length})
          </h2>
          <p className="text-theme-text-secondary mt-0.5 mb-3 text-sm">{description}</p>
          <ul className="space-y-3">{rows.map(renderMember)}</ul>
        </section>
      );
    });
  };

  const canSet = MEMBERS_SETTINGS_CLEARANCE_GATE.some(checkPermission);
  const dialog = pending && {
    userId: pending.member.user_id,
    memberName: pending.member.member_name,
    onClose: () => setPending(null),
  };
  const lapse = pending && { hold_id: pending.item.hold_id, label: labelOf(pending.item) };

  return (
    <div className="mx-auto max-w-5xl space-y-6 p-4 sm:p-6">
      <AdminPageHeader
        title="Clearance to Staff"
        description={
          <>
            Decide who may take a crew seat. Nobody is marked not cleared until an officer confirms it.
            {canSet && (
              <>
                {' '}
                Choose what counts and how long members have in{' '}
                <Link
                  to="/members/admin/settings/clearance"
                  className="font-medium text-blue-700 hover:underline dark:text-blue-300"
                >
                  Members Settings
                </Link>
                .
              </>
            )}
          </>
        }
      />
      <div className="space-y-8">{renderBody()}</div>

      {pending?.action === 'end' && dialog && (
        <EndHoldDialog
          {...dialog}
          hold={{ id: pending.item.hold_id, reason: pending.item.reason, label: pending.item.label }}
          onDone={(change) =>
            changed(
              dialog.memberName,
              change,
              change.clearance.cleared ? 'Cleared to staff.' : 'Reason resolved, but something else still holds them.'
            )
          }
        />
      )}
      {pending?.action === 'confirm' && dialog && lapse && (
        <ConfirmLapseDialog
          {...dialog}
          lapse={lapse}
          futureShifts={pending.member.future_shifts}
          onDone={(change) => changed(dialog.memberName, change, 'Marked not cleared.')}
        />
      )}
      {pending?.action === 'dismiss' && dialog && lapse && (
        <DismissLapseDialog
          {...dialog}
          lapse={lapse}
          onDone={() => {
            setPending(null);
            toast.success(`${dialog.memberName} stays cleared to staff.`);
            void load();
          }}
        />
      )}
    </div>
  );
};

export default ClearancePage;
