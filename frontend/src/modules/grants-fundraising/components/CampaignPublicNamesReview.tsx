/**
 * The donor names a campaign offers for the public website, each to be
 * approved or declined.
 *
 * Owner decision, 2026-12-05: a name shows on the website only after somebody
 * with `fundraising.manage` approves it. A donor's name is free text, so it
 * can be a prank or something the donor never meant to be published. The
 * server keeps a decision against the exact text reviewed: a name edited
 * later comes back here as waiting.
 *
 * A decision is saved as it is made, not with the dialog's Save, so it is
 * never lost with an abandoned form.
 */

import React, { useCallback, useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import { useTimezone } from '@/hooks/useTimezone';
import { formatDate } from '@/utils/dateFormatting';
import { getErrorMessage } from '@/utils/errorHandling';
import { fundraisingService } from '../services/api';
import { PublicNameStatus } from '../types';
import type { CampaignPublicName } from '../types';

interface CampaignPublicNamesReviewProps {
  campaignId: string;
}

const STATUS_LABEL: Record<PublicNameStatus, string> = {
  [PublicNameStatus.PENDING]: 'Waiting for review',
  [PublicNameStatus.APPROVED]: 'Approved',
  [PublicNameStatus.DECLINED]: 'Declined',
};

const STATUS_CLASS: Record<PublicNameStatus, string> = {
  [PublicNameStatus.PENDING]: 'bg-amber-100 text-amber-900 dark:bg-amber-500/20 dark:text-amber-200',
  [PublicNameStatus.APPROVED]: 'bg-green-100 text-green-900 dark:bg-green-500/20 dark:text-green-200',
  [PublicNameStatus.DECLINED]: 'bg-slate-200 text-slate-900 dark:bg-slate-500/30 dark:text-slate-100',
};

export const CampaignPublicNamesReview: React.FC<CampaignPublicNamesReviewProps> = ({ campaignId }) => {
  const tz = useTimezone();
  const [names, setNames] = useState<CampaignPublicName[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [deciding, setDeciding] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoadError(null);
    try {
      setNames(await fundraisingService.listCampaignPublicNames(campaignId));
    } catch (err: unknown) {
      setLoadError(getErrorMessage(err, 'Could not load the names'));
    }
  }, [campaignId]);

  useEffect(() => {
    void load();
  }, [load]);

  const decide = async (entry: CampaignPublicName, decision: 'approved' | 'declined') => {
    setDeciding(entry.donationId);
    try {
      const decided = await fundraisingService.decideCampaignPublicName(
        campaignId,
        entry.donationId,
        entry.name,
        decision
      );
      setNames((prev) => (prev ?? []).map((row) => (row.donationId === decided.donationId ? decided : row)));
    } catch (err: unknown) {
      toast.error(getErrorMessage(err, 'Could not save the decision'));
      // A refusal usually means the name changed since the list was loaded.
      await load();
    } finally {
      setDeciding(null);
    }
  };

  const waiting = (names ?? []).filter((row) => row.status === PublicNameStatus.PENDING).length;

  return (
    <section aria-labelledby={`campaign-${campaignId}-names-heading`} className="space-y-2">
      <h3 id={`campaign-${campaignId}-names-heading`} className="text-theme-text-primary text-sm font-semibold">
        Names to review
      </h3>
      <p className="text-theme-text-secondary text-sm">
        Only approved names are shown, in alphabetical order and without amounts. Gifts marked anonymous are never
        listed here. A decision is saved as soon as you make it.
      </p>
      {loadError && (
        <div role="alert" className="alert-danger text-sm">
          {loadError}{' '}
          <button type="button" className="touch:min-h-11 font-medium underline" onClick={() => void load()}>
            Try again
          </button>
        </div>
      )}
      {names === null && !loadError && (
        <p role="status" className="text-theme-text-secondary text-sm">
          Loading names…
        </p>
      )}
      {names !== null && names.length === 0 && (
        <p className="text-theme-text-secondary text-sm">
          No completed gift to this campaign carries a name that can be shown.
        </p>
      )}
      {names !== null && names.length > 0 && (
        <>
          <p role="status" className="text-theme-text-primary text-sm">
            {waiting === 0
              ? 'Every name has been reviewed.'
              : `${waiting} ${waiting === 1 ? 'name is' : 'names are'} waiting for review.`}
          </p>
          <ul className="divide-theme-surface-border border-theme-surface-border divide-y rounded-md border">
            {names.map((entry) => (
              <li key={entry.donationId} className="flex flex-wrap items-center justify-between gap-2 p-3">
                <div className="min-w-0">
                  <p className="text-theme-text-primary text-sm font-medium break-words">{entry.name}</p>
                  <p className="text-theme-text-secondary text-sm">
                    Gift of {formatDate(entry.donationDate, tz)}{' '}
                    <span className={`badge ${STATUS_CLASS[entry.status]}`}>{STATUS_LABEL[entry.status]}</span>
                  </p>
                </div>
                <div className="flex flex-wrap gap-2">
                  {entry.status !== PublicNameStatus.APPROVED && (
                    <button
                      type="button"
                      className="btn-secondary"
                      disabled={deciding !== null}
                      aria-label={`Approve ${entry.name}`}
                      onClick={() => void decide(entry, 'approved')}
                    >
                      Approve
                    </button>
                  )}
                  {entry.status !== PublicNameStatus.DECLINED && (
                    <button
                      type="button"
                      className="btn-secondary"
                      disabled={deciding !== null}
                      aria-label={`${entry.status === PublicNameStatus.APPROVED ? 'Stop showing' : 'Decline'} ${entry.name}`}
                      onClick={() => void decide(entry, 'declined')}
                    >
                      {entry.status === PublicNameStatus.APPROVED ? 'Stop showing' : 'Decline'}
                    </button>
                  )}
                </div>
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
};

export default CampaignPublicNamesReview;
