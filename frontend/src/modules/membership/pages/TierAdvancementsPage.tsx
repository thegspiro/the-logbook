/**
 * Tier Confirmations — members with the years for a tier an officer confirms.
 *
 * Owner decision 2026-12-26 ("Choose per tier, Life confirmed"): the monthly
 * job never moves anyone onto such a tier. They wait here until an officer
 * confirms the date it was granted, or sets them aside with "Not now".
 */

import React, { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router';
import toast from 'react-hot-toast';
import { Award } from 'lucide-react';
import AdminPageHeader from '../../../components/admin/AdminPageHeader';
import { Modal } from '../../../components/Modal';
import { EmptyState, FormField, SkeletonCard } from '../../../components/ux';
import { useDiscardGuard } from '../../../hooks/useDiscardGuard';
import { useTimezone } from '../../../hooks/useTimezone';
import { memberStatusService } from '../../../services/api';
import { useAuthStore } from '../../../stores/authStore';
import type { TierAdvancement, TierAdvancements } from '../../../types/user';
import { formatCalendarDate, formatDate } from '../../../utils/dateFormatting';
import { getErrorMessage } from '../../../utils/errorHandling';

const NOTE_MAX = 500;

type DialogKind = 'confirm' | 'defer';

interface TierDialogProps {
  kind: DialogKind;
  member: TierAdvancement;
  today: string;
  onClose: () => void;
  onDone: () => void;
}

const TierDialog: React.FC<TierDialogProps> = ({ kind, member, today, onClose, onDone }) => {
  const [grantedOn, setGrantedOn] = useState(today);
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const confirming = kind === 'confirm';
  const runsElections = useAuthStore((state) => state.checkPermission)('elections.manage');

  const dateError = (): string | null => {
    if (!confirming) return null;
    if (!grantedOn) return 'Enter the date the tier was granted.';
    if (grantedOn > today) return 'The date granted cannot be in the future.';
    if (member.hire_date && grantedOn < member.hire_date) {
      return `The date granted cannot be before their hire date, ${formatCalendarDate(member.hire_date)}.`;
    }
    return null;
  };
  const dateProblem = dateError();
  const close = useDiscardGuard({ isDirty: note.trim() !== '' || grantedOn !== today, onClose });

  const submit = async () => {
    if (dateProblem) return;
    setSaving(true);
    setError(null);
    const trimmed = note.trim() || undefined;
    try {
      if (confirming) {
        await memberStatusService.confirmTierAdvancement(member.user_id, {
          tier_id: member.tier_id,
          granted_on: grantedOn,
          note: trimmed,
        });
        toast.success(`${member.name} is now ${member.tier_name}.`);
      } else {
        await memberStatusService.deferTierAdvancement(member.user_id, { tier_id: member.tier_id, note: trimmed });
        toast.success(`${member.name} is set aside.`);
      }
      onDone();
    } catch (err: unknown) {
      setError(getErrorMessage(err, 'That could not be saved.'));
      setSaving(false);
    }
  };

  return (
    <Modal
      isOpen
      onClose={close}
      title={confirming ? `Confirm ${member.tier_name} for ${member.name}` : `Set ${member.name} aside`}
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
      footer={
        <>
          <button
            type="submit"
            className="btn-primary mobile-touch-target px-4 text-sm font-medium"
            disabled={saving || dateProblem !== null}
          >
            {confirming ? `Confirm ${member.tier_name}` : 'Set aside'}
          </button>
          <button
            type="button"
            className="btn-secondary mobile-touch-target px-4 text-sm font-medium"
            disabled={saving}
            onClick={close}
          >
            Cancel
          </button>
        </>
      }
    >
      <div className="space-y-4">
        {error && (
          <p className="alert-danger text-sm" role="alert">
            {error}
          </p>
        )}
        <p className="text-theme-text-secondary text-sm">
          {confirming
            ? `They move from ${member.current_tier} to ${member.tier_name}, and that tier's rights apply right away.`
            : `They stay ${member.current_tier} and leave the waiting list until someone puts them back.`}
        </p>
        {confirming && (
          <FormField
            label="Date granted"
            required
            error={dateProblem}
            hint={
              grantedOn < today && !runsElections
                ? 'The date is kept on record. Any voting wait for this tier counts from today, unless someone who manages elections changes it on their profile.'
                : 'Use the date of the vote or decision if it was earlier than today.'
            }
          >
            {(field) => (
              <input
                {...field}
                type="date"
                className="form-input"
                min={member.hire_date ?? undefined}
                max={today}
                value={grantedOn}
                onChange={(e) => setGrantedOn(e.target.value)}
              />
            )}
          </FormField>
        )}
        <FormField
          label={confirming ? 'Note' : 'Reason'}
          optional
          hint={confirming ? "Kept in the member's audit history." : 'Shown with their name under Set aside.'}
          maxLength={NOTE_MAX}
          count={note.length}
        >
          {(field) => (
            <textarea
              {...field}
              rows={3}
              className="form-input"
              value={note}
              onChange={(e) => setNote(e.target.value)}
            />
          )}
        </FormField>
      </div>
    </Modal>
  );
};

const MemberSummary: React.FC<{ member: TierAdvancement }> = ({ member }) => (
  <div className="min-w-[14rem] flex-1">
    <Link
      to={`/members/${member.user_id}`}
      className="text-theme-text-primary touch:min-h-11 inline-flex items-center font-medium break-words hover:underline"
    >
      {member.name}
    </Link>
    <p className="text-theme-text-secondary text-sm">
      {member.current_tier} now, eligible for {member.tier_name}
    </p>
    <p className="text-theme-text-muted text-xs">
      {member.credited_years} credited years ({member.tier_name} takes {member.years_required})
      {member.membership_number ? ` · #${member.membership_number}` : ''}
    </p>
  </div>
);

const TierAdvancementsPage: React.FC = () => {
  const tz = useTimezone();
  const [data, setData] = useState<TierAdvancements | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [dialog, setDialog] = useState<{ kind: DialogKind; member: TierAdvancement } | null>(null);
  const [resuming, setResuming] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoadError(null);
    try {
      setData(await memberStatusService.getTierAdvancements());
    } catch (err: unknown) {
      setLoadError(getErrorMessage(err, 'The members waiting for a tier could not be loaded.'));
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const resume = async (member: TierAdvancement) => {
    setResuming(member.user_id);
    try {
      await memberStatusService.resumeTierAdvancement(member.user_id, member.tier_id);
      toast.success(`${member.name} is back on the waiting list.`);
      await load();
    } catch (err: unknown) {
      toast.error(getErrorMessage(err, 'They could not be put back on the list.'));
    } finally {
      setResuming(null);
    }
  };

  const renderBody = () => {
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
    if (!data) {
      return (
        <div className="space-y-3" aria-busy="true">
          <SkeletonCard />
          <SkeletonCard />
        </div>
      );
    }
    const waiting = data.members.filter((m) => !m.deferral);
    const aside = data.members.filter((m) => m.deferral);
    return (
      <>
        <section className="card p-4 sm:p-6" aria-labelledby="waiting-heading">
          <h2 id="waiting-heading" className="text-theme-text-primary text-lg font-semibold">
            Waiting for confirmation
          </h2>
          {waiting.length === 0 ? (
            <EmptyState
              icon={Award}
              title={data.has_confirmed_tier ? 'Nobody is waiting' : 'No tier needs confirming'}
              description={
                data.has_confirmed_tier
                  ? 'A member appears here once their credited years reach a tier an officer confirms.'
                  : 'To confirm members yourself, open Membership Tiers in Members Settings, show a tier’s rights and choose An officer confirms each member.'
              }
            />
          ) : (
            <ul className="divide-theme-surface-border mt-2 divide-y">
              {waiting.map((member) => (
                <li key={member.user_id} className="flex flex-wrap items-center gap-3 py-3">
                  <MemberSummary member={member} />
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      className="btn-primary mobile-touch-target px-3 text-sm"
                      aria-label={`Confirm ${member.tier_name} for ${member.name}`}
                      onClick={() => setDialog({ kind: 'confirm', member })}
                    >
                      Confirm
                    </button>
                    <button
                      type="button"
                      className="btn-secondary mobile-touch-target px-3 text-sm"
                      aria-label={`Not now for ${member.name}`}
                      onClick={() => setDialog({ kind: 'defer', member })}
                    >
                      Not now
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>

        {aside.length > 0 && (
          <section className="card p-4 sm:p-6" aria-labelledby="aside-heading">
            <h2 id="aside-heading" className="text-theme-text-primary text-lg font-semibold">
              Set aside
            </h2>
            <ul className="divide-theme-surface-border mt-2 divide-y">
              {aside.map((member) => (
                <li key={member.user_id} className="flex flex-wrap items-center gap-3 py-3">
                  <div className="min-w-[14rem] flex-1">
                    <MemberSummary member={member} />
                    <p className="text-theme-text-secondary mt-1 text-sm break-words">
                      Not now{member.deferral?.by_name ? `, by ${member.deferral.by_name}` : ''} on{' '}
                      {formatDate(member.deferral?.deferred_at, tz)}
                      {member.deferral?.note ? `: ${member.deferral.note}` : ''}
                    </p>
                  </div>
                  <button
                    type="button"
                    className="btn-secondary mobile-touch-target px-3 text-sm"
                    aria-label={`Put back ${member.name}`}
                    disabled={resuming !== null}
                    onClick={() => void resume(member)}
                  >
                    Put back
                  </button>
                </li>
              ))}
            </ul>
          </section>
        )}
      </>
    );
  };

  return (
    <div className="mx-auto max-w-5xl space-y-6 p-4 sm:p-6">
      <AdminPageHeader
        title="Tier Confirmations"
        description="Members with the years of service for a tier that an officer confirms, such as Life."
      />
      {renderBody()}
      {dialog && data && (
        <TierDialog
          kind={dialog.kind}
          member={dialog.member}
          today={data.as_of}
          onClose={() => setDialog(null)}
          onDone={() => {
            setDialog(null);
            void load();
          }}
        />
      )}
    </div>
  );
};

export default TierAdvancementsPage;
