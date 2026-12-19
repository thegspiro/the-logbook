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
 *
 * Several names can be ticked and decided together. Each goes to the server
 * with the text shown here, so a batch cannot approve a name nobody read:
 * the server leaves a changed one alone and says which.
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
  /** Called after a decision is saved, so a count of names waiting elsewhere on the page can be read again. */
  onDecided?: (() => void) | undefined;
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

/** `deciding` holds a gift's id while one name is being saved, or this while a batch is. */
const BATCH = 'batch';

export const CampaignPublicNamesReview: React.FC<CampaignPublicNamesReviewProps> = ({ campaignId, onDecided }) => {
  const tz = useTimezone();
  const [names, setNames] = useState<CampaignPublicName[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [deciding, setDeciding] = useState<string | null>(null);
  // Gift id to the name that was ticked. A tick is consent to that text only.
  const [selected, setSelected] = useState<ReadonlyMap<string, string>>(new Map());

  const load = useCallback(async () => {
    setLoadError(null);
    try {
      const loaded = await fundraisingService.listCampaignPublicNames(campaignId);
      setNames(loaded);
      // A reload can bring a gift back under a different name. Its tick was
      // made against the old one, so it is dropped, not carried to the new.
      setSelected(
        (prev) =>
          new Map(
            loaded
              .filter((row) => prev.get(row.donationId) === row.name)
              .map((row) => [row.donationId, row.name] as const)
          )
      );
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
      onDecided?.();
    } catch (err: unknown) {
      toast.error(getErrorMessage(err, 'Could not save the decision'));
      // A refusal usually means the name changed since the list was loaded.
      await load();
    } finally {
      setDeciding(null);
    }
  };

  const toggle = (entry: CampaignPublicName) => {
    setSelected((prev) => {
      const next = new Map(prev);
      if (!next.delete(entry.donationId)) next.set(entry.donationId, entry.name);
      return next;
    });
  };

  const decideSelected = async (decision: 'approved' | 'declined') => {
    const chosen = (names ?? []).filter((row) => selected.get(row.donationId) === row.name);
    if (chosen.length === 0) return;
    setDeciding(BATCH);
    try {
      const { decided, skipped } = await fundraisingService.decideCampaignPublicNames(
        campaignId,
        chosen.map((row) => ({ donationId: row.donationId, name: row.name })),
        decision
      );
      const byId = new Map(decided.map((row) => [row.donationId, row]));
      setNames((prev) => (prev ?? []).map((row) => byId.get(row.donationId) ?? row));
      setSelected(new Map());
      if (decided.length > 0) {
        onDecided?.();
        toast.success(
          `${decided.length} ${decided.length === 1 ? 'name' : 'names'} ${decision === 'approved' ? 'approved' : 'declined'}`
        );
      }
      if (skipped.length > 0) {
        toast.error(
          `${skipped.length} ${skipped.length === 1 ? 'name was' : 'names were'} left as ${skipped.length === 1 ? 'it was' : 'they were'}: the gift changed after this list was loaded. The list has been reloaded.`
        );
        await load();
      }
    } catch (err: unknown) {
      toast.error(getErrorMessage(err, 'Could not save the decisions'));
      await load();
    } finally {
      setDeciding(null);
    }
  };

  const waitingRows = (names ?? []).filter((row) => row.status === PublicNameStatus.PENDING);
  const waiting = waitingRows.length;
  const allWaitingSelected = waiting > 0 && waitingRows.every((row) => selected.has(row.donationId));
  const selectWaiting = () => {
    setSelected((prev) => {
      const next = new Map(prev);
      for (const row of waitingRows) {
        if (allWaitingSelected) next.delete(row.donationId);
        else next.set(row.donationId, row.name);
      }
      return next;
    });
  };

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
          <div className="flex flex-wrap items-center gap-2">
            {waiting > 0 && (
              <label className="text-theme-text-primary touch:min-h-11 flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  className="form-checkbox"
                  checked={allWaitingSelected}
                  disabled={deciding !== null}
                  onChange={selectWaiting}
                />
                Select all waiting
              </label>
            )}
            {selected.size > 0 && (
              <>
                <span role="status" className="text-theme-text-secondary text-sm">
                  {selected.size} selected
                </span>
                <button
                  type="button"
                  className="btn-secondary"
                  disabled={deciding !== null}
                  onClick={() => void decideSelected('approved')}
                >
                  Approve selected
                </button>
                <button
                  type="button"
                  className="btn-secondary"
                  disabled={deciding !== null}
                  onClick={() => void decideSelected('declined')}
                >
                  Decline selected
                </button>
              </>
            )}
          </div>
          <ul className="divide-theme-surface-border border-theme-surface-border divide-y rounded-md border">
            {names.map((entry) => (
              <li key={entry.donationId} className="flex flex-wrap items-center gap-2 p-3">
                <label className="touch:min-h-11 touch:min-w-11 flex items-center justify-center">
                  <input
                    type="checkbox"
                    className="form-checkbox"
                    aria-label={`Select ${entry.name}`}
                    checked={selected.has(entry.donationId)}
                    disabled={deciding !== null}
                    onChange={() => toggle(entry)}
                  />
                </label>
                {/* A 10rem basis lets the buttons wrap under the name on a
                    phone; from a zero basis the row never wrapped and the name
                    was drawn a few letters to a line beside them. */}
                <div className="min-w-0 flex-1 basis-40">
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
