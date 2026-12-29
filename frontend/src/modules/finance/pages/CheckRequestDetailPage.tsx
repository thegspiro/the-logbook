/**
 * Check Request Detail Page
 *
 * Displays detailed info for a single check request including
 * request info, approval timeline, and action buttons.
 */

import React, { useEffect, useState } from 'react';
import { useParams, Link } from 'react-router';
import { ArrowLeft, AlertTriangle, FileCheck, CheckCircle, Clock, XCircle, Ban, Send } from 'lucide-react';
import toast from 'react-hot-toast';
import { useFinanceStore } from '../store/financeStore';
import { useFinanceRequestAccess } from '../hooks/useFinanceRequestAccess';
import { checkRequestService, functionalClassService } from '../services/api';
import { FunctionalClassControl } from '../components/FunctionalClassControl';
import { FundNameItem, FundShortfallNotice } from '../components/FundShortfallNotice';
import { CoverLineItem } from '../components/CoverLineItem';
import { GrantLineItem, GrantWarningsNotice } from '../components/GrantWarningsNotice';
import { toastGrantWarnings } from '../utils/grantWarnings';
import { ManualApprovalPanel } from '../components/ManualApprovalPanel';
import { AdvancePanel } from '../components/AdvancePanel';
import { AdvanceRaisedByNote } from '../components/AdvanceRaisedByNote';
import { ApprovalRoutePreview } from '../components/ApprovalRoutePreview';
import { ReceiptControl } from '../components/ReceiptControl';
import { Skeleton } from '@/components/ux/Skeleton';
import { EmptyState } from '@/components/ux/EmptyState';
import { PromptDialog } from '@/components/ux/PromptDialog';
import { Breadcrumbs } from '@/components/ux/Breadcrumbs';
import { formatDateTime } from '@/utils/dateFormatting';
import { useTimezone } from '@/hooks/useTimezone';
import { useSubmitGuard } from '@/hooks/useSubmitGuard';
import { useConfirm } from '@/contexts/ConfirmContext';
import { getErrorMessage } from '@/utils/errorHandling';
import { formatCurrency } from '@/utils/currencyFormatting';
import { AmountOrWithheld, AmountsWithheldNotice } from '../components/AmountsWithheldNotice';
import {
  ApprovalEntityType,
  CheckRequestStatus,
  CHECK_REQUEST_STATUS_COLORS,
  APPROVAL_STEP_STATUS_COLORS,
  QuickBooksPaymentType,
  type CheckRequest,
} from '../types';
import { ApprovalStepActions } from '../components/ApprovalStepActions';
import { QuickBooksPostingNote } from '../components/QuickBooksPostingNote';

const STATUS_LABELS: Record<string, string> = {
  draft: 'Draft',
  submitted: 'Submitted',
  pending_approval: 'Pending Approval',
  approved: 'Approved',
  denied: 'Denied',
  issued: 'Issued',
  voided: 'Voided',
  cancelled: 'Cancelled',
};

const APPROVAL_STEP_LABELS: Record<string, string> = {
  pending: 'Pending',
  approved: 'Approved',
  denied: 'Denied',
  skipped: 'Skipped',
  auto_approved: 'Auto-Approved',
  // A notification step: it emails no one and nobody acts on it.
  sent: 'For information',
};

const DetailSkeleton: React.FC = () => (
  <div className="space-y-6" aria-label="Loading check request" role="status" aria-live="polite">
    <span className="sr-only">Loading...</span>
    <div className="card p-6">
      <div className="mb-4 flex items-center gap-3">
        <Skeleton className="h-10 w-10" rounded="lg" />
        <div className="space-y-2">
          <Skeleton className="h-5 w-64" />
          <Skeleton className="h-3 w-32" />
        </div>
      </div>
      <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
        {Array.from({ length: 4 }).map((_, i) => (
          <div key={`f-${String(i)}`} className="space-y-2">
            <Skeleton className="h-3 w-20" />
            <Skeleton className="h-5 w-28" />
          </div>
        ))}
      </div>
    </div>
  </div>
);

/** What voiding gives back, naming only what this check was charged to. */
const voidedCharge = (cr: CheckRequest): string => {
  if (cr.isAdvance) return '. The member no longer has to account for it';
  const charged = [
    cr.budgetId ? "the budget line's spending" : null,
    cr.fundCampaignId ? "the fund's spending" : null,
    cr.grantBudgetItemId ? 'the grant' : null,
    cr.coverPortion != null && Number(cr.coverPortion) > 0 ? "its cover line's spending" : null,
  ].filter((part) => part !== null);
  return charged.length > 0 ? ` and its amount taken off ${charged.join(' and ')}` : '';
};

const CheckRequestDetailPage: React.FC = () => {
  const tz = useTimezone();
  const { id } = useParams<{ id: string }>();
  const { busy, run } = useSubmitGuard();
  const { selectedCheckRequest: cr, isLoading, error, fetchCheckRequest, submitCheckRequest } = useFinanceStore();
  const access = useFinanceRequestAccess();
  const { confirm } = useConfirm();
  const [showIssueDialog, setShowIssueDialog] = useState(false);
  const [issuing, setIssuing] = useState(false);

  useEffect(() => {
    if (id) {
      void fetchCheckRequest(id);
    }
  }, [id, fetchCheckRequest]);

  const handleSubmit = () =>
    run(async () => {
      if (!id) return;
      try {
        await submitCheckRequest(id);
        toast.success('Check request submitted for approval');
      } catch {
        // Error handled by store
      }
    });

  /** Record the check number this request was paid with.
   *
   * Was a window.prompt, which a browser may suppress — and a suppressed
   * prompt returns null, the same value Cancel returns, so issuing a check
   * could silently do nothing on a page that gave no other feedback.
   */
  const handleIssue = async (checkNumber: string) => {
    if (!id || !cr) return;
    setIssuing(true);
    try {
      const issued = await checkRequestService.issue(id, checkNumber);
      toast.success('Check issued');
      toastGrantWarnings(issued.grantWarnings);
      setShowIssueDialog(false);
      void fetchCheckRequest(id);
    } catch (err: unknown) {
      // The server's reason, e.g. that whoever raised a check may not issue it.
      toast.error(getErrorMessage(err, 'Failed to issue check'));
    } finally {
      setIssuing(false);
    }
  };

  // A member withdraws only their own draft; the finance office cancels any
  // request not yet issued (FinanceService.cancel_check_request decides).
  // Guarded: a second tap sent the request twice and answered the success
  // toast with an error (app-review FIN6-F9).
  const handleCancel = () =>
    run(async () => {
      if (!id || !cr) return;
      const withdrawing = cr.status === CheckRequestStatus.DRAFT;
      const ok = await confirm({
        title: withdrawing ? 'Withdraw this request?' : 'Cancel this check request?',
        message: withdrawing
          ? `${cr.requestNumber} is closed and nobody is asked to approve it. It cannot be reopened.`
          : `${cr.requestNumber} is closed for good: any approval still outstanding is withdrawn and emailed approval links stop working. No check has been issued, so nothing is reversed.${
              cr.expenseReportId ? ' The expense report it would have paid stays approved, to be paid another way.' : ''
            }`,
        confirmLabel: withdrawing ? 'Withdraw request' : 'Cancel request',
        cancelLabel: 'Keep it',
        variant: 'danger',
      });
      if (!ok) return;
      try {
        await checkRequestService.cancel(id);
        toast.success(withdrawing ? 'Request withdrawn' : 'Check request cancelled');
        void fetchCheckRequest(id);
      } catch (err: unknown) {
        toast.error(getErrorMessage(err, 'Could not cancel the check request'));
      }
    });

  const handleVoid = () =>
    run(async () => {
      if (!id || !cr) return;
      // Voiding is final and takes the amount back off the budget line's
      // spending, so it is not left to a single stray tap.
      const ok = await confirm({
        title: 'Void this check?',
        // A reimbursement check charges no budget line itself: voiding it puts
        // its expense report back to approved, so another check can be cut.
        message: cr.expenseReportId
          ? `${cr.requestNumber}, ${formatCurrency(cr.amount)} to ${cr.payeeName}, will be marked as voided. Expense report ${cr.expenseReportNumber ?? ''} goes back to approved and unpaid, its spending is taken off its budget lines, and the finance office can pay it again. This cannot be undone.`
          : `${cr.requestNumber}, ${formatCurrency(cr.amount)} to ${cr.payeeName}, will be marked as voided${voidedCharge(cr)}. This cannot be undone.`,
        confirmLabel: 'Void check',
        cancelLabel: 'Keep it',
        variant: 'danger',
      });
      if (!ok) return;
      try {
        await checkRequestService.void(id);
        toast.success('Check request voided');
        void fetchCheckRequest(id);
      } catch (err: unknown) {
        toast.error(getErrorMessage(err, 'Failed to void check request'));
      }
    });

  if (isLoading && !cr) {
    return (
      <div className="space-y-6">
        <Breadcrumbs />
        <Link
          to="/finance/check-requests"
          className="touch:min-h-11 text-theme-text-secondary hover:text-theme-text-primary inline-flex items-center gap-2 text-sm"
        >
          <ArrowLeft className="h-4 w-4" />
          Back to Check Requests
        </Link>
        <DetailSkeleton />
      </div>
    );
  }

  if (!cr) {
    return (
      <div className="space-y-6">
        <Breadcrumbs />
        <Link
          to="/finance/check-requests"
          className="touch:min-h-11 text-theme-text-secondary hover:text-theme-text-primary inline-flex items-center gap-2 text-sm"
        >
          <ArrowLeft className="h-4 w-4" />
          Back to Check Requests
        </Link>
        {error ? (
          <div className="alert-danger flex flex-wrap items-center justify-between gap-3" role="alert">
            <span>{error}</span>
            <button
              type="button"
              onClick={() => {
                if (id) void fetchCheckRequest(id);
              }}
              className="btn-secondary"
            >
              Retry
            </button>
          </div>
        ) : (
          <EmptyState
            icon={FileCheck}
            title="Check request not found"
            description="The check request you are looking for does not exist or has been removed."
          />
        )}
      </div>
    );
  }

  // Submitting is the requester's action (or the finance office's); voiding is
  // finance.manage alone, and only an issued check can be voided
  // (FinanceService.void_check). Issuing is the backend's `canIssue`: it also
  // refuses the requester and the officer who raised an advance for a member.
  const canSubmit = cr.status === CheckRequestStatus.DRAFT && access.canActAsRequester(cr.requestedBy);
  const canIssue = cr.canIssue === true;
  // No check without the receipt or invoice on file, an advance's and a
  // reimbursement check's aside (owner decision 2026-11-01). Whether this one
  // needs one is the server's `receiptRequired`, the rule issue_check applies.
  const awaitingReceipt = canIssue && cr.receiptRequired !== false && !cr.receiptDocumentId;
  // Mirrors _CR_RECEIPT_CLOSED / _CR_RECEIPT_CLOSED_TO_REQUESTER in
  // backend/app/api/v1/endpoints/finance.py.
  const receiptClosed =
    cr.status === CheckRequestStatus.DENIED ||
    cr.status === CheckRequestStatus.CANCELLED ||
    cr.status === CheckRequestStatus.VOIDED ||
    (!access.canManage && cr.status === CheckRequestStatus.ISSUED);
  const canAttachReceipt = cr.receiptRequired !== false && access.canActAsRequester(cr.requestedBy) && !receiptClosed;
  const canVoid = access.canManage && cr.status === CheckRequestStatus.ISSUED;
  const canCancel = access.canManage
    ? (
        [
          CheckRequestStatus.DRAFT,
          CheckRequestStatus.SUBMITTED,
          CheckRequestStatus.PENDING_APPROVAL,
          CheckRequestStatus.APPROVED,
        ] as string[]
      ).includes(cr.status)
    : cr.status === CheckRequestStatus.DRAFT && access.canActAsRequester(cr.requestedBy);

  return (
    <div className="space-y-6">
      <Breadcrumbs />
      <Link
        to="/finance/check-requests"
        className="touch:min-h-11 text-theme-text-secondary hover:text-theme-text-primary inline-flex items-center gap-2 text-sm"
      >
        <ArrowLeft className="h-4 w-4" />
        Back to Check Requests
      </Link>

      {error && (
        <div className="flex items-center gap-3 rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-700 dark:border-red-500/30 dark:bg-red-500/10 dark:text-red-400">
          <AlertTriangle className="h-4 w-4 shrink-0" />
          <p>{error}</p>
        </div>
      )}

      <div className="card p-6">
        <div className="page-header mb-4 gap-3 sm:items-center">
          <div className="page-header-title">
            <div className="flex flex-wrap items-center gap-3">
              <h1 className="text-theme-text-primary text-xl font-bold">{cr.payeeName}</h1>
              <span
                className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-medium ${CHECK_REQUEST_STATUS_COLORS[cr.status] ?? 'bg-gray-100 text-gray-800 dark:bg-gray-500/20 dark:text-gray-400'}`}
              >
                {STATUS_LABELS[cr.status] ?? cr.status}
              </span>
              {cr.isAdvance && (
                <span className="badge bg-blue-100 text-blue-800 dark:bg-blue-500/20 dark:text-blue-300">
                  Cash advance
                </span>
              )}
            </div>
            <p className="text-theme-text-secondary mt-1 text-sm">{cr.requestNumber}</p>
            {/* Once issued, the advance's own panel below says it. */}
            {cr.isAdvance && cr.raisedBy && cr.status !== CheckRequestStatus.ISSUED && (
              <div className="mt-1">
                <AdvanceRaisedByNote raisedByName={cr.raisedByName} holderName={cr.advanceHolderName} />
              </div>
            )}
          </div>
          <div className="page-header-actions flex flex-wrap items-center gap-2">
            {canSubmit && (
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleSubmit()}
                className="btn-primary inline-flex items-center gap-1.5 text-sm disabled:cursor-not-allowed"
              >
                <Send className="h-3.5 w-3.5" />
                Submit for Approval
              </button>
            )}
            {canIssue && (
              <button
                type="button"
                disabled={awaitingReceipt}
                onClick={() => setShowIssueDialog(true)}
                aria-describedby={awaitingReceipt ? 'cr-receipt-needed' : undefined}
                className="btn-success inline-flex items-center gap-1.5 text-sm disabled:cursor-not-allowed"
              >
                <CheckCircle className="h-3.5 w-3.5" />
                Issue Check
              </button>
            )}
            {canVoid && (
              <button
                type="button"
                onClick={() => void handleVoid()}
                className="btn-secondary inline-flex items-center gap-1.5 text-sm"
              >
                <XCircle className="h-3.5 w-3.5" />
                Void Request
              </button>
            )}
            {canCancel && (
              <button
                type="button"
                onClick={() => void handleCancel()}
                className="btn-secondary inline-flex items-center gap-1.5 text-sm"
              >
                <XCircle className="h-3.5 w-3.5" />
                {cr.status === CheckRequestStatus.DRAFT ? 'Withdraw Request' : 'Cancel Request'}
              </button>
            )}
          </div>
        </div>

        <AmountsWithheldNotice withheld={cr.amountsWithheld} />

        <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4">
          <div>
            <p className="text-theme-text-secondary text-xs">Amount</p>
            <p className="text-theme-text-primary text-sm font-semibold">
              <AmountOrWithheld amount={cr.amount} withheld={cr.amountsWithheld} />
            </p>
          </div>
          <div>
            <p className="text-theme-text-secondary text-xs">Payee</p>
            <p className="text-theme-text-primary text-sm">{cr.payeeName}</p>
          </div>
          {cr.checkNumber && (
            <div>
              <p className="text-theme-text-secondary text-xs">Check Number</p>
              <p className="text-theme-text-primary text-sm">{cr.checkNumber}</p>
            </div>
          )}
          <div>
            <p className="text-theme-text-secondary text-xs">Created</p>
            <p className="text-theme-text-primary text-sm">{formatDateTime(cr.createdAt, tz)}</p>
          </div>
          {cr.approvedAt && (
            <div>
              <p className="text-theme-text-secondary text-xs">Approved</p>
              <p className="text-theme-text-primary text-sm">{formatDateTime(cr.approvedAt, tz)}</p>
            </div>
          )}
          {cr.checkDate && (
            <div>
              <p className="text-theme-text-secondary text-xs">Check Date</p>
              <p className="text-theme-text-primary text-sm">{formatDateTime(cr.checkDate, tz)}</p>
            </div>
          )}
          {cr.expenseReportId && (
            <div>
              <p className="text-theme-text-secondary text-xs">Reimburses</p>
              <p className="text-theme-text-primary text-sm">
                <Link
                  to={`/finance/expenses/${cr.expenseReportId}`}
                  className="font-medium text-red-700 hover:underline dark:text-red-400"
                >
                  {cr.expenseReportNumber ?? 'Expense report'}
                </Link>
              </p>
            </div>
          )}
          {/* An advance or a reimbursement charges no budget line or fund; the
              expense reports behind them are classified instead. */}
          {!cr.isAdvance && !cr.expenseReportId && (
            <FunctionalClassControl
              value={cr.functionalClass}
              effective={cr.effectiveFunctionalClass}
              subject={cr.requestNumber}
              onChange={async (next) => {
                await functionalClassService.setCheckRequest(cr.id, next);
                await fetchCheckRequest(cr.id);
              }}
            />
          )}
          <FundNameItem name={cr.fundName} />
          <GrantLineItem title={cr.grantTitle} line={cr.grantLineName} />
          <CoverLineItem request={cr} />
          {cr.qbExportedAt && (
            <div>
              <p className="text-theme-text-secondary text-xs">Sent to QuickBooks</p>
              <p className="text-theme-text-primary text-sm">{formatDateTime(cr.qbExportedAt, tz)}</p>
            </div>
          )}
          <QuickBooksPostingNote paymentType={QuickBooksPaymentType.CHECK_REQUEST} paymentId={cr.id} />
          {cr.voidedAt && (
            <div>
              <p className="text-theme-text-secondary text-xs">Voided</p>
              <p className="text-theme-text-primary text-sm">{formatDateTime(cr.voidedAt, tz)}</p>
            </div>
          )}
          {cr.qbVoidExportedAt && (
            <div>
              <p className="text-theme-text-secondary text-xs">Void sent to QuickBooks</p>
              <p className="text-theme-text-primary text-sm">{formatDateTime(cr.qbVoidExportedAt, tz)}</p>
            </div>
          )}
          {(canAttachReceipt || cr.receiptFileUrl) && (
            <div>
              <p className="text-theme-text-secondary text-xs">Receipt or invoice</p>
              <ReceiptControl
                subject={cr.payeeName}
                receiptFileUrl={cr.receiptFileUrl}
                canAttach={canAttachReceipt}
                onUpload={async (file) => {
                  await checkRequestService.uploadReceipt(cr.id, file);
                  await fetchCheckRequest(cr.id);
                }}
                onDownload={() => checkRequestService.downloadReceipt(cr.id)}
              />
            </div>
          )}
        </div>

        {awaitingReceipt && (
          <div id="cr-receipt-needed" className="alert-warning mt-4">
            <p className="text-theme-alert-warning-text text-sm">
              Attach the receipt or invoice before issuing this check. It is the record of what the department paid for.
            </p>
          </div>
        )}

        {cr.payeeAddress && (
          <div className="border-theme-surface-border mt-4 border-t pt-4">
            <p className="text-theme-text-secondary text-xs font-medium">Payee Address</p>
            <p className="text-theme-text-primary mt-1 text-sm wrap-break-word whitespace-pre-line">
              {cr.payeeAddress}
            </p>
          </div>
        )}

        {cr.purpose && (
          <div className="border-theme-surface-border mt-4 border-t pt-4">
            <p className="text-theme-text-secondary text-xs font-medium">Purpose</p>
            <p className="text-theme-text-primary mt-1 text-sm">{cr.purpose}</p>
          </div>
        )}

        {cr.memo && (
          <div className="border-theme-surface-border mt-4 border-t pt-4">
            <p className="text-theme-text-secondary text-xs font-medium">Memo</p>
            <p className="text-theme-text-primary mt-1 text-sm">{cr.memo}</p>
          </div>
        )}

        <FundShortfallNotice shortfall={cr.fundShortfall} overspent={cr.fundOverspent} />
        {(cr.grantWarnings ?? []).length > 0 && (
          <div className="mt-4">
            <GrantWarningsNotice warnings={cr.grantWarnings} />
          </div>
        )}

        {cr.denialReason && (
          <div className="alert-danger mt-4">
            <p className="text-theme-alert-danger-title text-xs font-medium">Denial Reason</p>
            <p className="text-theme-alert-danger-text mt-0.5 text-sm">{cr.denialReason}</p>
          </div>
        )}
      </div>

      {cr.isAdvance && cr.status === CheckRequestStatus.ISSUED && (
        <AdvancePanel advanceId={cr.id} canManage={access.canManage} />
      )}

      <ManualApprovalPanel
        entityType={ApprovalEntityType.CHECK_REQUEST}
        entityId={cr.id}
        status={cr.status}
        approvalStepCount={cr.approvalSteps.length}
        awaitingSecondApproval={cr.awaitingSecondApproval}
        firstApprovedBy={cr.firstApprovedBy}
        coverPending={cr.coverApproval?.status === 'pending'}
        coverBudgetName={cr.coverBudgetName}
        approveRefusal={cr.approveRefusal}
        onDecided={() => void fetchCheckRequest(cr.id)}
      />

      {cr.status === CheckRequestStatus.DRAFT && !access.readOnly && (
        <div className="card p-6">
          <ApprovalRoutePreview
            entityType={ApprovalEntityType.CHECK_REQUEST}
            amount={Number(cr.amount)}
            budgetId={cr.budgetId ?? undefined}
          />
        </div>
      )}

      {cr.approvalSteps.length > 0 && (
        <div className="card p-6">
          <h2 className="text-theme-text-primary mb-4 text-lg font-semibold">Approval Timeline</h2>
          <ApprovalStepActions
            isPendingApproval={cr.status === CheckRequestStatus.PENDING_APPROVAL}
            steps={cr.approvalSteps}
            subject={`Check to ${cr.payeeName} (${cr.requestNumber})`}
            onDecided={() => void fetchCheckRequest(cr.id)}
          />
          <div className="space-y-0">
            {[...cr.approvalSteps]
              .sort((a, b) => (a.stepOrder ?? 0) - (b.stepOrder ?? 0))
              .map((step, idx, arr) => {
                const isLast = idx === arr.length - 1;
                const iconColor =
                  step.status === 'approved' || step.status === 'auto_approved'
                    ? 'bg-green-100 text-green-700 dark:bg-green-500/20 dark:text-green-400'
                    : step.status === 'denied'
                      ? 'bg-red-100 text-red-600 dark:bg-red-500/20 dark:text-red-400'
                      : step.status === 'pending'
                        ? 'bg-yellow-100 text-yellow-700 dark:bg-yellow-500/20 dark:text-yellow-400'
                        : 'bg-gray-100 text-gray-600 dark:bg-gray-500/20 dark:text-gray-400';
                return (
                  <div key={step.id} className="relative flex gap-4 pb-6">
                    {!isLast && <div className="bg-theme-surface-border absolute top-8 left-4 h-full w-0.5" />}
                    <div className={`z-10 flex h-8 w-8 shrink-0 items-center justify-center rounded-full ${iconColor}`}>
                      {step.status === 'approved' || step.status === 'auto_approved' ? (
                        <CheckCircle className="h-4 w-4" />
                      ) : step.status === 'denied' ? (
                        <XCircle className="h-4 w-4" />
                      ) : step.status === 'pending' ? (
                        <Clock className="h-4 w-4" />
                      ) : (
                        <Ban className="h-4 w-4" />
                      )}
                    </div>
                    <div className="flex-1 pt-0.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-theme-text-primary text-sm font-medium">
                          {step.stepName ?? `Step ${String(step.stepOrder ?? idx + 1)}`}
                        </span>
                        <span
                          className={`inline-flex rounded-full px-2 py-0.5 text-xs font-medium ${APPROVAL_STEP_STATUS_COLORS[step.status] ?? 'bg-gray-100 text-gray-800 dark:bg-gray-500/20 dark:text-gray-400'}`}
                        >
                          {APPROVAL_STEP_LABELS[step.status] ?? step.status}
                        </span>
                      </div>
                      {step.actedAt && (
                        <p className="text-theme-text-secondary mt-0.5 text-xs">{formatDateTime(step.actedAt, tz)}</p>
                      )}
                      {step.notes && <p className="text-theme-text-secondary mt-1 text-sm">{step.notes}</p>}
                    </div>
                  </div>
                );
              })}
          </div>
        </div>
      )}

      <PromptDialog
        isOpen={showIssueDialog}
        onClose={() => setShowIssueDialog(false)}
        onSubmit={(checkNumber) => void handleIssue(checkNumber)}
        title="Issue check"
        message={
          <>
            Enter the number of the check paying {formatCurrency(cr.amount)} to{' '}
            <span className="text-theme-text-primary font-medium">{cr.payeeName}</span>
            {/* A payee such as "Valley Fuel Co." already ends the sentence. */}
            {cr.payeeName.trim().endsWith('.') ? '' : '.'} {cr.requestNumber} will be marked as issued.
            {(cr.grantWarnings ?? []).length > 0 && (
              <div className="mt-3">
                <GrantWarningsNotice warnings={cr.grantWarnings} />
              </div>
            )}
          </>
        }
        label="Check number"
        placeholder="e.g. 10428"
        confirmLabel="Issue check"
        loading={issuing}
      />
    </div>
  );
};

export default CheckRequestDetailPage;
