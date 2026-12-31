/**
 * Zeffy
 *
 * Where a department decides what each Zeffy campaign feeds — a fundraising
 * campaign, a fundraising event or a dues schedule — and sees every payment
 * Zeffy reported and what became of it. Zeffy itself is connected on the
 * Integrations page; nothing here writes to Zeffy.
 *
 * `fundraising.view` reads the links and the payments. `fundraising.manage`
 * lists Zeffy's campaigns (a live call to Zeffy), links them and runs a sync;
 * linking to member dues also needs `finance.manage`, and so do confirming
 * whose dues a held membership payment pays (ADV2-11) and marking a payment
 * that needs review as handled.
 */

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router';
import toast from 'react-hot-toast';
import { ExternalLink, HandCoins, Link2, RefreshCw, Unlink } from 'lucide-react';
import { fundraisingService, zeffyService } from '../services/api';
import { ZeffyLinkTarget, ZeffyPaymentState } from '../types';
import type {
  FundraisingCampaign,
  FundraisingEvent,
  ZeffyCampaign,
  ZeffyDuesScheduleOption,
  ZeffyLink,
  ZeffyPayment,
  ZeffyStatus,
} from '../types';
import { ZeffyConfirmDuesDialog } from '../components/ZeffyConfirmDuesDialog';
import { ZeffyLinkDialog } from '../components/ZeffyLinkDialog';
import { ZeffyMarkHandledDialog } from '../components/ZeffyMarkHandledDialog';
import { ZEFFY_STATE_COLORS, ZEFFY_STATE_LABELS, ZEFFY_TARGET_LABELS, zeffyMoney as money } from '../utils/labels';
import { formatDate, formatDateTime } from '@/utils/dateFormatting';
import { getErrorMessage } from '@/utils/errorHandling';
import { isSafeExternalUrl } from '@/utils/safeUrl';
import { useTimezone } from '@/hooks/useTimezone';
import { useAuthStore } from '@/stores/authStore';
import { useConfirm } from '@/contexts/ConfirmContext';
import { EmptyState } from '@/components/ux/EmptyState';
import { Pagination } from '@/components/ux/Pagination';
import { SkeletonPage } from '@/components/ux/Skeleton';

const PAGE_SIZE = 50;

const STATE_FILTERS: { value: ZeffyPaymentState | ''; label: string }[] = [
  { value: '', label: 'All' },
  ...Object.values(ZeffyPaymentState).map((value) => ({ value, label: ZEFFY_STATE_LABELS[value] ?? value })),
];

const amountLabel = (payment: ZeffyPayment): string => {
  const refunded = Number(payment.refundedAmount);
  const gross = money(payment.amount, payment.currency);
  return refunded > 0 ? `${gross} (${money(refunded, payment.currency)} refunded)` : gross;
};

const ZeffyPage: React.FC = () => {
  const tz = useTimezone();
  const { confirm } = useConfirm();
  const canManage = useAuthStore((s) => s.checkPermission('fundraising.manage'));
  // finance.manage is what the backend checks to save a dues link;
  // finance.view is what reading the schedules to choose from needs, and
  // neither implies the other.
  const canLinkDues = useAuthStore((s) => s.checkPermission('finance.manage') && s.checkPermission('finance.view'));
  // What the backend checks to confirm a held membership payment, and to mark
  // one that needs review as handled.
  const canManageFinance = useAuthStore((s) => s.checkPermission('finance.manage'));

  const [status, setStatus] = useState<ZeffyStatus | null>(null);
  const [zeffyCampaigns, setZeffyCampaigns] = useState<ZeffyCampaign[]>([]);
  const [links, setLinks] = useState<ZeffyLink[]>([]);
  const [payments, setPayments] = useState<ZeffyPayment[]>([]);
  const [totalPayments, setTotalPayments] = useState(0);
  const [page, setPage] = useState(1);
  const [stateFilter, setStateFilter] = useState<ZeffyPaymentState | ''>('');
  const [campaigns, setCampaigns] = useState<FundraisingCampaign[]>([]);
  const [events, setEvents] = useState<FundraisingEvent[]>([]);
  const [duesSchedules, setDuesSchedules] = useState<ZeffyDuesScheduleOption[]>([]);
  const [campaignError, setCampaignError] = useState<string | null>(null);
  const [targetsError, setTargetsError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [editing, setEditing] = useState<ZeffyCampaign | null>(null);
  const [confirming, setConfirming] = useState<ZeffyPayment | null>(null);
  const [handling, setHandling] = useState<ZeffyPayment | null>(null);

  // The payments keep their own failure, apart from the connection's: the
  // connection loading after a failed payments load used to clear the shared
  // message and leave "No Zeffy payments". Only the newest request may set the
  // rows, so an earlier filter's or page's slower answer cannot replace a
  // later one, and a failure clears them rather than leaving the last
  // filter's rows under the new one.
  const [paymentsFailed, setPaymentsFailed] = useState(false);
  const paymentsRequest = useRef(0);
  const loadPayments = useCallback(async () => {
    const request = ++paymentsRequest.current;
    try {
      const result = await zeffyService.listPayments({
        state: stateFilter || undefined,
        limit: PAGE_SIZE,
        offset: (page - 1) * PAGE_SIZE,
      });
      if (request !== paymentsRequest.current) return;
      setPayments(result.items);
      setTotalPayments(result.total);
      setPaymentsFailed(false);
    } catch {
      if (request !== paymentsRequest.current) return;
      setPayments([]);
      setTotalPayments(0);
      setPaymentsFailed(true);
    }
  }, [stateFilter, page]);

  const loadOverview = useCallback(async () => {
    try {
      const [nextStatus, nextLinks] = await Promise.all([zeffyService.getStatus(), zeffyService.listLinks()]);
      setStatus(nextStatus);
      setLinks(nextLinks);
      setError(null);
      if (canManage && nextStatus.connected) {
        try {
          setZeffyCampaigns(await zeffyService.listCampaigns());
          setCampaignError(null);
        } catch (err: unknown) {
          setCampaignError(getErrorMessage(err, 'Could not read campaigns from Zeffy.'));
        }
      }
    } catch (err: unknown) {
      setError(getErrorMessage(err, 'Could not load the Zeffy connection.'));
    } finally {
      setIsLoading(false);
    }
  }, [canManage]);

  useEffect(() => {
    void loadOverview();
  }, [loadOverview]);

  useEffect(() => {
    void loadPayments();
  }, [loadPayments]);

  // The records a campaign can be linked to. A failure is shown with a retry
  // rather than read as "there are none", which the link dialog could not
  // tell apart.
  const loadTargets = useCallback(async () => {
    try {
      const [nextCampaigns, nextEvents, nextSchedules] = await Promise.all([
        fundraisingService.listCampaigns(),
        fundraisingService.listFundraisingEvents(),
        canLinkDues ? zeffyService.listDuesSchedules() : Promise.resolve([]),
      ]);
      setCampaigns(nextCampaigns);
      setEvents(nextEvents);
      setDuesSchedules(nextSchedules);
      setTargetsError(null);
    } catch (err: unknown) {
      setTargetsError(getErrorMessage(err, 'Could not load the records campaigns can be linked to.'));
    }
  }, [canLinkDues]);

  useEffect(() => {
    if (canManage) void loadTargets();
  }, [canManage, loadTargets]);

  const handleSync = async () => {
    setSyncing(true);
    try {
      const result = await zeffyService.syncNow();
      if (result.rateLimited) {
        toast.success(`Read ${result.paymentsRead} payments; Zeffy's rate limit was reached and the rest will follow.`);
      } else {
        toast.success(`Read ${result.paymentsRead} payments from Zeffy`);
      }
      await Promise.all([loadOverview(), loadPayments()]);
    } catch (err: unknown) {
      toast.error(getErrorMessage(err, 'The sync did not complete.'));
    } finally {
      setSyncing(false);
    }
  };

  // The backend refuses a dues link's change or removal without
  // finance.manage, so the buttons are not offered rather than left to 403.
  const isLockedDuesLink = (campaign: ZeffyCampaign): boolean =>
    campaign.link?.targetType === ZeffyLinkTarget.DUES_SCHEDULE && !canLinkDues;

  const handleUnlink = async (campaign: ZeffyCampaign) => {
    const ok = await confirm({
      title: 'Unlink campaign',
      message:
        'New payments to this Zeffy campaign will be recorded but not applied anywhere. Payments already applied stay where they are.',
      confirmLabel: 'Unlink',
      cancelLabel: 'Keep the link',
      variant: 'warning',
    });
    if (!ok) return;
    try {
      await zeffyService.deleteLink(campaign.id);
      toast.success('Campaign unlinked');
      await loadOverview();
    } catch (err: unknown) {
      toast.error(getErrorMessage(err, 'Could not unlink the campaign.'));
    }
  };

  const header = (
    <div className="page-header gap-4 sm:items-center">
      <div className="page-header-title">
        <h1 className="text-theme-text-primary text-2xl font-bold">Zeffy</h1>
        <p className="text-theme-text-secondary mt-1 text-sm">
          Donations, tickets and memberships sold through Zeffy, and where each was recorded
        </p>
      </div>
      {canManage && status?.connected && (
        <button
          type="button"
          onClick={() => void handleSync()}
          disabled={syncing}
          className="btn-secondary inline-flex items-center gap-2"
        >
          <RefreshCw className={`h-4 w-4 ${syncing ? 'animate-spin' : ''}`} />
          {syncing ? 'Syncing…' : 'Sync now'}
        </button>
      )}
    </div>
  );

  if (isLoading) {
    return (
      <div className="space-y-6">
        {header}
        <SkeletonPage rows={4} showStats={false} />
      </div>
    );
  }

  const needsAttention =
    (status?.stateCounts[ZeffyPaymentState.NEEDS_REVIEW] ?? 0) +
    (status?.stateCounts[ZeffyPaymentState.UNMATCHED] ?? 0);

  return (
    <div className="space-y-6">
      {header}

      {error && (
        <p role="alert" className="alert-danger rounded-lg p-4 text-sm">
          {error}
        </p>
      )}

      {status && !status.connected && (
        <div className="alert-info rounded-lg p-4 text-sm">
          Zeffy is not connected.{' '}
          {canManage ? (
            <>
              An administrator connects it on the{' '}
              <Link to="/integrations" className="font-medium underline">
                Integrations page
              </Link>
              , then campaigns can be linked here.
            </>
          ) : (
            'Ask a fundraising manager to connect it.'
          )}
        </div>
      )}

      {status?.connected && (
        <section className="card p-4" aria-labelledby="zeffy-connection">
          <h2 id="zeffy-connection" className="text-theme-text-primary font-semibold">
            Connection
          </h2>
          <dl className="mt-2 grid grid-cols-1 gap-2 text-sm sm:grid-cols-3">
            <div>
              <dt className="text-theme-text-secondary text-xs">Instant updates</dt>
              <dd className="text-theme-text-primary">
                {status.webhookConfigured ? 'On — payments arrive within seconds' : 'Off — payments arrive hourly'}
              </dd>
            </div>
            <div>
              <dt className="text-theme-text-secondary text-xs">Last sync</dt>
              <dd className="text-theme-text-primary">
                {status.lastSyncAt ? formatDateTime(status.lastSyncAt, tz) : 'Not yet'}
              </dd>
            </div>
            <div>
              <dt className="text-theme-text-secondary text-xs">Needs attention</dt>
              <dd className="text-theme-text-primary">
                {needsAttention === 0 ? 'Nothing' : `${needsAttention} payment${needsAttention === 1 ? '' : 's'}`}
              </dd>
            </div>
          </dl>
        </section>
      )}

      {status?.connected && canManage && (
        <section className="space-y-3" aria-labelledby="zeffy-campaigns">
          <h2 id="zeffy-campaigns" className="text-theme-text-primary text-lg font-semibold">
            Campaigns
          </h2>
          {targetsError && (
            <div role="alert" className="alert-danger flex flex-wrap items-center gap-3 rounded-lg p-3 text-sm">
              <span>{targetsError}</span>
              <button type="button" onClick={() => void loadTargets()} className="btn-secondary">
                Retry
              </button>
            </div>
          )}
          {campaignError && (
            <p role="alert" className="alert-danger rounded-lg p-3 text-sm">
              {campaignError}
            </p>
          )}
          {zeffyCampaigns.length === 0 && !campaignError ? (
            <EmptyState
              icon={HandCoins}
              title="No Zeffy campaigns"
              description="Campaigns created in Zeffy appear here to be linked."
            />
          ) : (
            <ul className="card-grid">
              {zeffyCampaigns.map((campaign) => (
                <li key={campaign.id} className="card flex flex-col gap-3 p-4">
                  <div className="min-w-0">
                    <h3 className="text-theme-text-primary font-semibold">{campaign.title || campaign.id}</h3>
                    <p className="text-theme-text-secondary text-sm">
                      {[campaign.category, campaign.isArchived ? 'archived' : null].filter(Boolean).join(' · ')} ·
                      Raised {money(campaign.raised, campaign.currency)}
                    </p>
                  </div>
                  {campaign.link ? (
                    <p className="text-theme-text-secondary text-sm">
                      {ZEFFY_TARGET_LABELS[campaign.link.targetType]}:{' '}
                      <span className="text-theme-text-primary font-medium">
                        {campaign.link.targetName ?? 'deleted record'}
                      </span>
                      <br />
                      From {formatDate(campaign.link.applyFrom, tz)}
                    </p>
                  ) : (
                    <p className="text-theme-text-secondary text-sm">Not linked — payments are recorded only.</p>
                  )}
                  <div className="mt-auto flex flex-wrap justify-end gap-2">
                    {campaign.url && (
                      <a
                        href={campaign.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="btn-secondary inline-flex items-center gap-2"
                      >
                        <ExternalLink className="h-4 w-4" />
                        Open in Zeffy
                      </a>
                    )}
                    {isLockedDuesLink(campaign) && (
                      <p className="text-theme-text-secondary self-center text-xs">
                        Changing a member dues link needs finance access.
                      </p>
                    )}
                    {campaign.link && !isLockedDuesLink(campaign) && (
                      <button
                        type="button"
                        onClick={() => void handleUnlink(campaign)}
                        className="btn-secondary inline-flex items-center gap-2"
                        aria-label={`Unlink ${campaign.title || campaign.id}`}
                      >
                        <Unlink className="h-4 w-4" />
                        Unlink
                      </button>
                    )}
                    {!isLockedDuesLink(campaign) && (
                      <button
                        type="button"
                        onClick={() => setEditing(campaign)}
                        className="btn-primary inline-flex items-center gap-2"
                        aria-label={`${campaign.link ? 'Change link for' : 'Link'} ${campaign.title || campaign.id}`}
                      >
                        <Link2 className="h-4 w-4" />
                        {campaign.link ? 'Change' : 'Link'}
                      </button>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      {!canManage && links.length > 0 && (
        <section className="space-y-3" aria-labelledby="zeffy-links">
          <h2 id="zeffy-links" className="text-theme-text-primary text-lg font-semibold">
            Linked campaigns
          </h2>
          <ul className="card-grid">
            {links.map((link) => (
              <li key={link.id} className="card p-4 text-sm">
                <p className="text-theme-text-primary font-semibold">
                  {link.zeffyCampaignTitle || link.zeffyCampaignId}
                </p>
                <p className="text-theme-text-secondary">
                  {ZEFFY_TARGET_LABELS[link.targetType]}: {link.targetName ?? 'deleted record'} · from{' '}
                  {formatDate(link.applyFrom, tz)}
                </p>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="space-y-3" aria-labelledby="zeffy-payments">
        <h2 id="zeffy-payments" className="text-theme-text-primary text-lg font-semibold">
          Payments
        </h2>
        {/* Ten filters do not fit a phone's width: the strip scrolls sideways,
            and the marker declares that intentional to the mobile sweeps. */}
        <div
          className="segmented-group hscroll flex gap-1"
          data-mobile-scroll-region
          role="group"
          aria-label="Filter by status"
        >
          {STATE_FILTERS.map((filter) => (
            <button
              key={filter.value}
              type="button"
              onClick={() => {
                setStateFilter(filter.value);
                setPage(1);
              }}
              aria-pressed={stateFilter === filter.value}
              className={`touch-target-phone shrink-0 rounded-md px-3 py-1.5 text-sm font-medium transition-colors ${
                stateFilter === filter.value
                  ? 'bg-red-800 text-white'
                  : 'text-theme-text-secondary hover:text-theme-text-primary hover:bg-theme-surface-hover'
              }`}
            >
              {filter.label}
            </button>
          ))}
        </div>

        {paymentsFailed ? (
          <div className="alert-danger flex flex-wrap items-center justify-between gap-3" role="alert">
            <p>The Zeffy payments could not be loaded.</p>
            <button type="button" className="btn-secondary btn-sm" onClick={() => void loadPayments()}>
              Try again
            </button>
          </div>
        ) : payments.length === 0 ? (
          <EmptyState
            icon={HandCoins}
            title="No Zeffy payments"
            description={stateFilter ? 'No payments have this status.' : 'Payments appear here as Zeffy reports them.'}
          />
        ) : (
          <div className="card rwd-table-container overflow-hidden">
            {/* Needs about 462px at its narrowest, so cards under 32rem. The
                padding is tight below 1024px to keep it under that; with the
                wide padding a tablet with the menu open cut off both edges. */}
            <table className="rwd-table rwd-table-narrow w-full text-sm">
              <thead>
                <tr className="text-theme-text-secondary text-left text-xs">
                  <th scope="col" className="px-1 py-2 lg:px-4">
                    Date
                  </th>
                  <th scope="col" className="px-1 py-2 lg:px-4">
                    Payer
                  </th>
                  <th scope="col" className="px-1 py-2 lg:px-4">
                    Zeffy campaign
                  </th>
                  <th scope="col" className="px-1 py-2 lg:px-4">
                    Amount
                  </th>
                  <th scope="col" className="px-1 py-2 lg:px-4">
                    Status
                  </th>
                </tr>
              </thead>
              <tbody>
                {payments.map((payment) => (
                  <tr key={payment.id} className="border-theme-surface-border border-t">
                    <td data-label="Date" className="px-1 py-2 lg:px-4">
                      {payment.paidAt ? formatDateTime(payment.paidAt, tz) : '—'}
                    </td>
                    <td data-label="Payer" className="px-1 py-2 lg:px-4">
                      <div className="min-w-0">
                        {payment.payerHidden ? 'Anonymous' : (payment.payerName ?? '—')}
                        {!payment.payerHidden && payment.receiptUrl && isSafeExternalUrl(payment.receiptUrl) && (
                          <a
                            href={payment.receiptUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="text-theme-text-secondary touch-target-phone flex items-center gap-1 text-xs underline"
                          >
                            Receipt
                            <span className="sr-only"> (opens in a new tab)</span>
                            <ExternalLink className="h-3 w-3" aria-hidden="true" />
                          </a>
                        )}
                      </div>
                    </td>
                    <td data-label="Zeffy campaign" className="px-1 py-2 lg:px-4">
                      <div className="min-w-0">
                        {payment.campaignTitle ?? payment.zeffyCampaignId ?? '—'}
                        {payment.ticketCount > 0 && (
                          <span className="text-theme-text-secondary">
                            {' '}
                            · {payment.ticketCount} ticket{payment.ticketCount === 1 ? '' : 's'}
                          </span>
                        )}
                      </div>
                    </td>
                    <td data-label="Amount" className="px-1 py-2 lg:px-4">
                      {amountLabel(payment)}
                    </td>
                    <td data-label="Status" className="px-1 py-2 lg:px-4">
                      {/* One block: in card mode a cell is a flex row, and the badge,
                          its details and its button must stack (Pitfall #39). */}
                      <div className="min-w-0">
                        <span className={`badge ${ZEFFY_STATE_COLORS[payment.state] ?? ''}`}>
                          {ZEFFY_STATE_LABELS[payment.state] ?? payment.state}
                        </span>
                        {payment.appliedTargetType && payment.state === ZeffyPaymentState.APPLIED && (
                          <span className="text-theme-text-secondary block text-xs">
                            {ZEFFY_TARGET_LABELS[payment.appliedTargetType]}
                          </span>
                        )}
                        {payment.stateDetail && (
                          <span className="text-theme-text-secondary block text-xs">{payment.stateDetail}</span>
                        )}
                        {payment.awaitingDuesConfirmation && canManageFinance && (
                          <button
                            type="button"
                            onClick={() => setConfirming(payment)}
                            className="btn-secondary mt-1 mr-1 px-2 text-xs lg:px-4"
                            aria-label={`Confirm member dues for ${payment.payerName ?? 'this payment'}`}
                          >
                            Confirm member
                          </button>
                        )}
                        {payment.handledAt && (
                          <span className="text-theme-text-secondary block text-xs wrap-anywhere">
                            Handled{payment.handledByName ? ` by ${payment.handledByName}` : ''} on{' '}
                            {formatDate(payment.handledAt, tz)}
                            {payment.handledNote ? `: ${payment.handledNote}` : ''}
                          </span>
                        )}
                        {(payment.state === ZeffyPaymentState.NEEDS_REVIEW || payment.awaitingDuesConfirmation) &&
                          canManageFinance && (
                            <button
                              type="button"
                              onClick={() => setHandling(payment)}
                              className="btn-secondary mt-1 px-2 text-xs lg:px-4"
                              aria-label={`Mark as handled: payment from ${payment.payerName ?? 'this payer'}`}
                            >
                              Mark as handled
                            </button>
                          )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {(totalPayments > PAGE_SIZE || page > 1) && (
          <Pagination currentPage={page} totalItems={totalPayments} pageSize={PAGE_SIZE} onPageChange={setPage} />
        )}
      </section>

      {confirming && (
        <ZeffyConfirmDuesDialog
          payment={confirming}
          onClose={() => setConfirming(null)}
          onConfirmed={() => {
            setConfirming(null);
            void loadOverview();
            void loadPayments();
          }}
        />
      )}

      {handling && (
        <ZeffyMarkHandledDialog
          // The reloaded row when there is one, so a reason that changed while
          // the window was open is the one shown and sent.
          payment={payments.find((p) => p.id === handling.id) ?? handling}
          onClose={() => setHandling(null)}
          onHandled={() => {
            setHandling(null);
            void loadOverview();
            void loadPayments();
          }}
          onRefused={() => {
            void loadOverview();
            void loadPayments();
          }}
        />
      )}

      {editing && (
        <ZeffyLinkDialog
          campaign={editing}
          campaigns={campaigns}
          events={events}
          duesSchedules={duesSchedules}
          canLinkDues={canLinkDues}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            void loadOverview();
            void loadPayments();
          }}
        />
      )}
    </div>
  );
};

export default ZeffyPage;
