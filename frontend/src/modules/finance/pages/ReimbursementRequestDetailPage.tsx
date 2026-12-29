/**
 * Reimbursement Request Detail Page
 *
 * One request: what it asks for, the files attached to it, the eligibility
 * gates as they stand, its approval timeline, and the member's other requests
 * in the same budget year, so a reviewer does not have to go looking for them
 * (owner decision, 2026-12-16).
 *
 * What the viewer may do is the server's answer (`canEdit`, `canSubmit`,
 * `canCancel`, `canAttach`, each file's `canRemove`, each step's `canAct`),
 * not a rule worked out here (CLAUDE.md
 * pitfall #29). The gate results and missing documents shown on a draft are
 * the checks submission runs, so a Submit the page offers is not then refused
 * for a reason the page did not show.
 */

import React, { useCallback, useEffect, useId, useState } from 'react';
import { Link, useParams } from 'react-router';
import {
  AlertTriangle,
  Ban,
  CheckCircle,
  Clock,
  Download,
  GraduationCap,
  Paperclip,
  Pencil,
  Send,
  Trash2,
  XCircle,
} from 'lucide-react';
import toast from 'react-hot-toast';
import { reimbursementRequestService } from '../services/reimbursementApi';
import { useFinanceRequestAccess } from '../hooks/useFinanceRequestAccess';
import { ManualApprovalPanel } from '../components/ManualApprovalPanel';
import { ApprovalRoutePreview } from '../components/ApprovalRoutePreview';
import { ApprovalStepActions } from '../components/ApprovalStepActions';
import { ReimbursementCompletionPanel } from '../components/ReimbursementCompletionPanel';
import { ReimbursementPayoutsPanel } from '../components/ReimbursementPayoutsPanel';
import { ReimbursementRepaymentPanel } from '../components/ReimbursementRepaymentPanel';
import { CommitmentAgreed, CommitmentAgreement } from '../components/ReimbursementCommitmentPanel';
import { Skeleton } from '@/components/ux/Skeleton';
import { EmptyState } from '@/components/ux/EmptyState';
import { Breadcrumbs } from '@/components/ux/Breadcrumbs';
import { useConfirm } from '@/contexts/ConfirmContext';
import { useSubmitGuard } from '@/hooks/useSubmitGuard';
import { useTimezone } from '@/hooks/useTimezone';
import { useAuthStore } from '@/stores/authStore';
import { formatCalendarDate, formatDateTime } from '@/utils/dateFormatting';
import { formatCurrency } from '@/utils/currencyFormatting';
import { getErrorMessage } from '@/utils/errorHandling';
import { saveFile } from '@/utils/fileDownload';
import {
  APPROVAL_STEP_STATUS_COLORS,
  ApprovalEntityType,
  REIMBURSEMENT_REQUEST_STATUS_COLORS,
  REIMBURSEMENT_REQUEST_STATUS_LABELS,
  ReimbursementGateMode,
  ReimbursementRequestStatus,
  type ReimbursementRequestRecord,
} from '../types';

const ATTACH_ACCEPT = 'application/pdf,image/jpeg,image/png,image/gif,image/webp,image/heic,image/heif,.heic,.heif';
const OTHER_DOCUMENT = '__other__';
const NEUTRAL_BADGE = 'bg-gray-100 text-gray-900 dark:bg-gray-500/20 dark:text-gray-300';

const APPROVAL_STEP_LABELS: Record<string, string> = {
  pending: 'Pending',
  approved: 'Approved',
  denied: 'Denied',
  skipped: 'Skipped',
  auto_approved: 'Auto-Approved',
  // A notification step: it emails no one and nobody acts on it.
  sent: 'For information',
};

const Detail: React.FC<{ label: string; children: React.ReactNode }> = ({ label, children }) => (
  <div>
    <p className="text-theme-text-secondary text-xs">{label}</p>
    <div className="text-theme-text-primary text-sm wrap-break-word">{children}</div>
  </div>
);

/**
 * The training the request starts (`reimbursement_request_training.py`):
 * before approval, the course approval will put the member on; after, the
 * scheduled record it started, which the training officer completes. Only the
 * member is sent to their own training page.
 */
const TrainingLinkText: React.FC<{ request: ReimbursementRequestRecord }> = ({ request }) => {
  const viewerId = useAuthStore((s) => s.user?.id);
  const course = request.trainingCourseName ?? '';
  if (!request.trainingRecordId) {
    return <>Approval adds {course} to the member&apos;s training as scheduled.</>;
  }
  return (
    <>
      {course}, scheduled on the member&apos;s training record.{' '}
      {viewerId === request.requestedBy && (
        <Link to="/training/my-training" className="text-theme-text-primary font-medium underline">
          See my training
        </Link>
      )}
    </>
  );
};

/**
 * Where an approved request stands on its line, as the server reports it
 * (`budgetHold`, reimbursement_request_budget.py): held in an active or
 * closing year, planned while its draft year has yet to start. The amount
 * held is the server's too: paid stages have released theirs.
 */
const budgetHoldText = (r: ReimbursementRequestRecord): string =>
  r.budgetHold === 'held'
    ? `${formatCurrency(r.budgetAmountHeld ?? r.totalAmount)} is held on this line.`
    : `Planned for ${r.fiscalYearName ?? 'its budget year'}: held on this line when that year starts.`;

const ReimbursementRequestDetailPage: React.FC = () => {
  const tz = useTimezone();
  const { id } = useParams<{ id: string }>();
  const access = useFinanceRequestAccess();
  const { confirm } = useConfirm();
  const { busy, run } = useSubmitGuard();
  const uploadId = useId();

  const [request, setRequest] = useState<ReimbursementRequestRecord | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [docLabel, setDocLabel] = useState('');
  const [otherLabel, setOtherLabel] = useState('');
  const [uploading, setUploading] = useState(false);
  // The commitment words ticked, not a bare flag: if a reload brings new
  // words, the tick no longer counts for them.
  const [agreedTo, setAgreedTo] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!id) return;
    setError(null);
    try {
      setRequest(await reimbursementRequestService.get(id));
    } catch (err: unknown) {
      setError(getErrorMessage(err, 'Could not load the reimbursement request'));
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => {
    void load();
  }, [load]);

  const loadRoute = useCallback(
    () => (id ? reimbursementRequestService.routePreview(id) : Promise.reject(new Error('No request'))),
    [id]
  );

  if (loading && !request) {
    return (
      <div className="space-y-6">
        <Breadcrumbs />
        <div className="card space-y-4 p-6" role="status" aria-live="polite">
          <span className="sr-only">Loading...</span>
          <Skeleton className="h-6 w-64" />
          <Skeleton className="h-4 w-32" />
          <Skeleton className="h-24 w-full" />
        </div>
      </div>
    );
  }

  if (!request) {
    return (
      <div className="space-y-6">
        <Breadcrumbs />
        {error ? (
          <div className="alert-danger flex flex-wrap items-center justify-between gap-3" role="alert">
            <span>{error}</span>
            <button type="button" onClick={() => void load()} className="btn-secondary">
              Retry
            </button>
          </div>
        ) : (
          <EmptyState
            icon={GraduationCap}
            title="Reimbursement request not found"
            description="The request you are looking for does not exist or has been removed."
          />
        )}
      </div>
    );
  }

  const r = request;
  const isDraft = r.status === ReimbursementRequestStatus.DRAFT;
  // After approval a file is proof for the completion claim, so the labels
  // offered are the questions still wanting proof.
  const labelChoices = r.status === ReimbursementRequestStatus.APPROVED ? r.missingProof : r.missingDocuments;
  const blocking = r.gateResults.filter((g) => g.mode === ReimbursementGateMode.BLOCK);
  const warnings = isDraft ? r.gateResults.filter((g) => g.mode === ReimbursementGateMode.WARN) : r.gateWarnings;
  const terms = isDraft ? r.serviceCommitment : null;
  const mustAgree = Boolean(terms) && r.canSubmit;
  const agreed = terms != null && agreedTo === terms.text;
  const submitBlocked =
    (mustAgree && !agreed) ||
    r.missingDocuments.length > 0 ||
    r.missingCostLines.length > 0 ||
    r.retiredCostLines.length > 0 ||
    blocking.length > 0;
  const subject = `${r.title} (${r.requestNumber})`;

  const handleSubmit = () =>
    run(async () => {
      try {
        setRequest(
          await (mustAgree && terms
            ? reimbursementRequestService.submit(r.id, terms.text)
            : reimbursementRequestService.submit(r.id))
        );
        toast.success('Request submitted for approval');
      } catch (err: unknown) {
        toast.error(getErrorMessage(err, 'Could not submit the request'));
        void load();
      }
    });

  const handleCancel = () =>
    run(async () => {
      const ok = await confirm({
        title: isDraft ? 'Withdraw this request?' : 'Cancel this request?',
        message: isDraft
          ? `${r.requestNumber} is closed and nobody is asked to approve it. It cannot be reopened.`
          : `${r.requestNumber} is closed for good: any approval still outstanding is withdrawn and emailed approval links stop working. File a new request to ask again.`,
        confirmLabel: isDraft ? 'Withdraw request' : 'Cancel request',
        cancelLabel: 'Keep it',
        variant: 'danger',
      });
      if (!ok) return;
      try {
        setRequest(await reimbursementRequestService.cancel(r.id));
        toast.success(isDraft ? 'Request withdrawn' : 'Request cancelled');
      } catch (err: unknown) {
        toast.error(getErrorMessage(err, 'Could not cancel the request'));
      }
    });

  const handleFile = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    const label = docLabel === OTHER_DOCUMENT ? otherLabel.trim() : docLabel;
    setUploading(true);
    try {
      setRequest(await reimbursementRequestService.attach(r.id, file, label || undefined));
      setDocLabel('');
      setOtherLabel('');
      toast.success('File attached');
    } catch (err: unknown) {
      toast.error(getErrorMessage(err, 'Could not attach the file'));
    } finally {
      setUploading(false);
    }
  };

  const handleRemove = (attachmentId: string, name: string) =>
    run(async () => {
      const ok = await confirm({
        title: 'Remove this file?',
        message: `${name} is taken off this request. You can attach it again.`,
        confirmLabel: 'Remove file',
        cancelLabel: 'Keep it',
        variant: 'danger',
      });
      if (!ok) return;
      try {
        await reimbursementRequestService.removeAttachment(r.id, attachmentId);
        await load();
        toast.success('File removed');
      } catch (err: unknown) {
        toast.error(getErrorMessage(err, 'Could not remove the file'));
      }
    });

  const handleDownload = async (attachmentId: string) => {
    try {
      saveFile(await reimbursementRequestService.downloadAttachment(r.id, attachmentId));
    } catch (err: unknown) {
      toast.error(getErrorMessage(err, 'Could not download the file'));
    }
  };

  return (
    <div className="space-y-6">
      <Breadcrumbs />

      {error && (
        <div role="alert" className="alert-danger flex items-center gap-3 text-sm">
          <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
          <p>{error}</p>
        </div>
      )}

      <div className="card p-6">
        <div className="page-header mb-4 gap-3 sm:items-center">
          <div className="page-header-title">
            <div className="flex flex-wrap items-center gap-3">
              <h1 className="text-theme-text-primary text-xl font-bold wrap-break-word">{r.title}</h1>
              <span
                className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-medium ${REIMBURSEMENT_REQUEST_STATUS_COLORS[r.status] ?? NEUTRAL_BADGE}`}
              >
                {REIMBURSEMENT_REQUEST_STATUS_LABELS[r.status] ?? r.status}
              </span>
            </div>
            <p className="text-theme-text-secondary mt-1 text-sm">
              {r.requestNumber}
              {r.requestTypeName ? ` · ${r.requestTypeName}` : ''}
            </p>
          </div>
          <div className="page-header-actions flex flex-wrap items-center gap-2">
            {r.canEdit && (
              <Link
                to={`/finance/reimbursement-requests/${r.id}/edit`}
                className="btn-secondary inline-flex items-center gap-1.5 text-sm"
              >
                <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                Edit
              </Link>
            )}
            {r.canSubmit && (
              <button
                type="button"
                disabled={busy || submitBlocked}
                aria-describedby={submitBlocked ? 'rr-submit-blocked' : undefined}
                onClick={() => void handleSubmit()}
                className="btn-primary inline-flex items-center gap-1.5 text-sm disabled:cursor-not-allowed"
              >
                <Send className="h-3.5 w-3.5" aria-hidden="true" />
                Submit for Approval
              </button>
            )}
            {r.canCancel && (
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleCancel()}
                className="btn-secondary inline-flex items-center gap-1.5 text-sm"
              >
                <XCircle className="h-3.5 w-3.5" aria-hidden="true" />
                {isDraft ? 'Withdraw Request' : 'Cancel Request'}
              </button>
            )}
          </div>
        </div>

        <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4">
          <Detail label="Total">
            <span className="font-semibold">{formatCurrency(r.totalAmount)}</span>
          </Detail>
          <Detail label="Budget year">{r.fiscalYearName ?? '--'}</Detail>
          {r.budgetName && (
            <Detail label="Budget line">
              {r.budgetName}
              {r.budgetHold && <p className="text-theme-text-secondary text-xs">{budgetHoldText(r)}</p>}
            </Detail>
          )}
          <Detail label="Requested by">{r.requesterName ?? '--'}</Detail>
          {r.vendor && (
            <Detail label="Vendor or school">
              {r.vendor}
              {r.vendorIsPreferred && (
                <span className="badge ml-2 bg-green-100 text-green-900 dark:bg-green-500/20 dark:text-green-300">
                  Preferred
                </span>
              )}
            </Detail>
          )}
          {r.startDate && <Detail label="Starts">{formatCalendarDate(r.startDate)}</Detail>}
          {r.endDate && <Detail label="Ends">{formatCalendarDate(r.endDate)}</Detail>}
          {r.trainingCourseName && (
            <Detail label="Training">
              <TrainingLinkText request={r} />
            </Detail>
          )}
          {r.submittedAt && <Detail label="Submitted">{formatDateTime(r.submittedAt, tz)}</Detail>}
          {r.approvedAt && <Detail label="Approved">{formatDateTime(r.approvedAt, tz)}</Detail>}
        </div>

        <div className="border-theme-surface-border mt-4 border-t pt-4">
          <h2 className="text-theme-text-secondary text-xs font-medium">Costs</h2>
          <ul className="mt-2 space-y-1">
            {r.costLines.map((line) => (
              <li key={line.label} className="text-theme-text-primary flex justify-between gap-4 text-sm">
                <span className="min-w-0 wrap-break-word">{line.label}</span>
                <span className="shrink-0">{formatCurrency(line.amount)}</span>
              </li>
            ))}
          </ul>
        </div>

        {r.description && (
          <div className="border-theme-surface-border mt-4 border-t pt-4">
            <h2 className="text-theme-text-secondary text-xs font-medium">Why it is needed</h2>
            <p className="text-theme-text-primary mt-1 text-sm whitespace-pre-line">{r.description}</p>
          </div>
        )}

        {terms && (
          <CommitmentAgreement
            terms={terms}
            canAgree={r.canSubmit}
            requesterName={r.requesterName}
            agreed={agreed}
            onAgreedChange={(checked) => setAgreedTo(checked ? terms.text : null)}
          />
        )}
        {!isDraft && r.commitment && (
          <CommitmentAgreed
            terms={r.commitment}
            acceptedAt={r.commitmentAcceptedAt}
            startsOn={r.commitmentStartsOn}
            endsOn={r.commitmentEndsOn}
            leftOn={r.memberLeftOn}
            tz={tz}
          />
        )}

        {r.denialReason && (
          <div className="alert-danger mt-4">
            <p className="text-theme-alert-danger-title text-xs font-medium">Denial Reason</p>
            <p className="text-theme-alert-danger-text mt-0.5 text-sm">{r.denialReason}</p>
          </div>
        )}

        {isDraft && submitBlocked && (
          <div id="rr-submit-blocked" className="alert-warning mt-4 text-sm">
            <p className="font-medium">Before this can be submitted:</p>
            <ul className="mt-1 list-disc pl-5">
              {mustAgree && !agreed && <li>Read the service commitment and tick that you agree to it.</li>}
              {r.missingDocuments.map((label) => (
                <li key={`doc-${label}`}>Attach {label}.</li>
              ))}
              {r.missingCostLines.map((label) => (
                <li key={`need-${label}`}>Edit the request to enter an amount for {label}.</li>
              ))}
              {r.retiredCostLines.map((label) => (
                <li key={`line-${label}`}>Edit the request to remove {label}: this request type no longer lists it.</li>
              ))}
              {blocking.map((gate) => (
                <li key={gate.gate}>{gate.message}</li>
              ))}
            </ul>
          </div>
        )}

        {warnings.length > 0 && (
          <div className="alert-warning mt-4 text-sm">
            <p className="font-medium">
              {isDraft ? 'Its approvers will be told:' : 'When it was submitted, its approvers were told:'}
            </p>
            <ul className="mt-1 list-disc pl-5">
              {warnings.map((gate) => (
                <li key={gate.gate}>{gate.message}</li>
              ))}
            </ul>
          </div>
        )}
      </div>

      <section className="card p-6" aria-labelledby="rr-files-heading">
        <h2 id="rr-files-heading" className="text-theme-text-primary text-lg font-semibold">
          Files
        </h2>
        {r.attachments.length === 0 ? (
          <p className="text-theme-text-secondary mt-2 text-sm">No files attached.</p>
        ) : (
          <ul className="mt-2 space-y-2">
            {r.attachments.map((file) => {
              const name = file.label || file.fileName || 'File';
              return (
                <li key={file.id} className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-theme-text-primary min-w-0 text-sm wrap-break-word">
                    {name}
                    {file.label && file.fileName && (
                      <span className="text-theme-text-secondary"> · {file.fileName}</span>
                    )}
                    {file.forCompletion && <span className={`badge ml-2 ${NEUTRAL_BADGE}`}>Completion proof</span>}
                  </span>
                  <span className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => void handleDownload(file.id)}
                      className="btn-icon text-theme-text-secondary hover:text-theme-text-primary"
                      aria-label={`Download ${name}`}
                    >
                      <Download className="h-4 w-4" aria-hidden="true" />
                    </button>
                    {file.canRemove && (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleRemove(file.id, name)}
                        className="btn-icon text-theme-text-secondary hover:text-theme-text-primary"
                        aria-label={`Remove ${name}`}
                      >
                        <Trash2 className="h-4 w-4" aria-hidden="true" />
                      </button>
                    )}
                  </span>
                </li>
              );
            })}
          </ul>
        )}

        {r.canAttach && (
          <div className="border-theme-surface-border mt-4 flex flex-wrap items-end gap-3 border-t pt-4">
            <div className="min-w-0 flex-1 basis-56">
              <label htmlFor={`${uploadId}-label`} className="form-label">
                What it is
              </label>
              <select
                id={`${uploadId}-label`}
                value={docLabel}
                onChange={(e) => setDocLabel(e.target.value)}
                className="form-input"
              >
                <option value="">Choose</option>
                {labelChoices.map((label) => (
                  <option key={label} value={label}>
                    {label}
                  </option>
                ))}
                <option value={OTHER_DOCUMENT}>Something else</option>
              </select>
            </div>
            {docLabel === OTHER_DOCUMENT && (
              <div className="min-w-0 flex-1 basis-56">
                <label htmlFor={`${uploadId}-other`} className="form-label">
                  Name it
                </label>
                <input
                  id={`${uploadId}-other`}
                  type="text"
                  maxLength={200}
                  value={otherLabel}
                  onChange={(e) => setOtherLabel(e.target.value)}
                  className="form-input"
                />
              </div>
            )}
            <label
              htmlFor={`${uploadId}-file`}
              aria-disabled={!docLabel || uploading}
              className={`btn-secondary inline-flex items-center gap-1.5 text-sm ${
                !docLabel || uploading ? 'pointer-events-none opacity-60' : 'cursor-pointer'
              }`}
            >
              <Paperclip className="h-4 w-4" aria-hidden="true" />
              {uploading ? 'Attaching...' : 'Attach a file'}
            </label>
            <input
              id={`${uploadId}-file`}
              type="file"
              accept={ATTACH_ACCEPT}
              disabled={!docLabel || uploading}
              onChange={(e) => void handleFile(e)}
              className="sr-only"
            />
          </div>
        )}
      </section>

      <ReimbursementCompletionPanel key={`${r.id}-${r.updatedAt}`} request={r} onChanged={setRequest} />

      <ReimbursementPayoutsPanel request={r} />

      <ReimbursementRepaymentPanel key={`${r.id}-repayment-${r.updatedAt}`} request={r} onChanged={setRequest} />

      {r.otherRequestsThisYear.length > 0 && (
        <section className="card p-6" aria-labelledby="rr-others-heading">
          <h2 id="rr-others-heading" className="text-theme-text-primary text-lg font-semibold">
            {r.requesterName ? `${r.requesterName}'s other requests` : 'Other requests'} in{' '}
            {r.fiscalYearName ?? 'this budget year'}
          </h2>
          <ul className="mt-2 space-y-2">
            {r.otherRequestsThisYear.map((other) => (
              <li key={other.id} className="flex flex-wrap items-center justify-between gap-2 text-sm">
                <span className="min-w-0 wrap-break-word">
                  <Link
                    to={`/finance/reimbursement-requests/${other.id}`}
                    className="text-theme-text-primary font-medium hover:underline"
                  >
                    {other.title}
                  </Link>
                  <span className="text-theme-text-secondary">
                    {' '}
                    · {other.requestNumber}
                    {other.requestTypeName ? ` · ${other.requestTypeName}` : ''}
                  </span>
                </span>
                <span className="flex items-center gap-2">
                  <span className="text-theme-text-primary font-semibold">{formatCurrency(other.totalAmount)}</span>
                  <span
                    className={`inline-flex rounded-full px-2 py-0.5 text-xs font-medium ${REIMBURSEMENT_REQUEST_STATUS_COLORS[other.status] ?? NEUTRAL_BADGE}`}
                  >
                    {REIMBURSEMENT_REQUEST_STATUS_LABELS[other.status] ?? other.status}
                  </span>
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}

      <ManualApprovalPanel
        entityType={ApprovalEntityType.REIMBURSEMENT_REQUEST}
        entityId={r.id}
        status={r.status}
        approvalStepCount={r.approvalSteps.length}
        awaitingSecondApproval={r.awaitingSecondApproval}
        firstApprovedBy={r.firstApprovedBy}
        approveRefusal={r.approveRefusal}
        onDecided={() => void load()}
      />

      {isDraft && !access.readOnly && (
        <div className="card p-6">
          <ApprovalRoutePreview
            entityType={ApprovalEntityType.REIMBURSEMENT_REQUEST}
            amount={Number(r.totalAmount)}
            load={loadRoute}
          />
        </div>
      )}

      {r.approvalSteps.length > 0 && (
        <div className="card p-6">
          <h2 className="text-theme-text-primary mb-4 text-lg font-semibold">Approval Timeline</h2>
          <ApprovalStepActions
            isPendingApproval={r.status === ReimbursementRequestStatus.PENDING_APPROVAL}
            steps={r.approvalSteps}
            subject={subject}
            onDecided={() => void load()}
          />
          <ol className="space-y-0">
            {[...r.approvalSteps]
              .sort((a, b) => (a.stepOrder ?? 0) - (b.stepOrder ?? 0))
              .map((step, idx, arr) => {
                const isLast = idx === arr.length - 1;
                const done = step.status === 'approved' || step.status === 'auto_approved';
                const iconColor = done
                  ? 'bg-green-100 text-green-700 dark:bg-green-500/20 dark:text-green-400'
                  : step.status === 'denied'
                    ? 'bg-red-100 text-red-600 dark:bg-red-500/20 dark:text-red-400'
                    : step.status === 'pending'
                      ? 'bg-yellow-100 text-yellow-700 dark:bg-yellow-500/20 dark:text-yellow-400'
                      : 'bg-gray-100 text-gray-600 dark:bg-gray-500/20 dark:text-gray-400';
                return (
                  <li key={step.id} className="relative flex gap-4 pb-6">
                    {!isLast && <div className="bg-theme-surface-border absolute top-8 left-4 h-full w-0.5" />}
                    <div className={`z-10 flex h-8 w-8 shrink-0 items-center justify-center rounded-full ${iconColor}`}>
                      {done ? (
                        <CheckCircle className="h-4 w-4" aria-hidden="true" />
                      ) : step.status === 'denied' ? (
                        <XCircle className="h-4 w-4" aria-hidden="true" />
                      ) : step.status === 'pending' ? (
                        <Clock className="h-4 w-4" aria-hidden="true" />
                      ) : (
                        <Ban className="h-4 w-4" aria-hidden="true" />
                      )}
                    </div>
                    <div className="flex-1 pt-0.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-theme-text-primary text-sm font-medium">
                          {step.stepName ?? `Step ${String(step.stepOrder ?? idx + 1)}`}
                        </span>
                        <span
                          className={`inline-flex rounded-full px-2 py-0.5 text-xs font-medium ${APPROVAL_STEP_STATUS_COLORS[step.status] ?? NEUTRAL_BADGE}`}
                        >
                          {APPROVAL_STEP_LABELS[step.status] ?? step.status}
                        </span>
                      </div>
                      {step.assigneeLabel && step.status === 'pending' && (
                        <p className="text-theme-text-secondary mt-0.5 text-xs">Waiting on {step.assigneeLabel}</p>
                      )}
                      {step.actedAt && (
                        <p className="text-theme-text-secondary mt-0.5 text-xs">{formatDateTime(step.actedAt, tz)}</p>
                      )}
                      {step.notes && <p className="text-theme-text-secondary mt-1 text-sm">{step.notes}</p>}
                    </div>
                  </li>
                );
              })}
          </ol>
        </div>
      )}
    </div>
  );
};

export default ReimbursementRequestDetailPage;
