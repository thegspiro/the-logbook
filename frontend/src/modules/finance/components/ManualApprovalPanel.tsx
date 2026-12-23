/**
 * Manual Approval Panel
 *
 * Approve or deny a finance request that no approval chain applies to, or
 * one held for a second approver.
 *
 * Submitting a request when no chain matches (or the matching chain has no
 * steps) leaves it waiting for approval with no approval steps — and every
 * step-based action needs a step. This is the only way such a request moves.
 * The same goes for a request the department's dual-approval threshold holds
 * after its first approval (`awaitingSecondApproval`, the backend's reading):
 * its chain, if it had one, has nothing left. Likewise an expense report held
 * until an approver confirms its late lines (`awaitingLateAcknowledgement`).
 * Renders nothing unless the request is in one of those states and the viewer
 * holds `finance.approve`. Approving a report with late lines asks the
 * approver to confirm them first; the API refuses without that. A request
 * whose cover line owner has not yet agreed to cover a grant overrun
 * (`coverPending`) offers no approval, which the API refuses until they have
 * (`manual_approve`); it can still be denied.
 */

import React, { useState } from 'react';
import { CheckCircle, Info, XCircle } from 'lucide-react';
import toast from 'react-hot-toast';
import { PromptDialog } from '@/components/ux/PromptDialog';
import { useAuthStore } from '@/stores/authStore';
import { useConfirm } from '@/contexts/ConfirmContext';
import { getErrorMessage } from '@/utils/errorHandling';
import { approvalService } from '../services/api';
import type { ApprovalEntityType } from '../types';
import { lateLinesConfirmation } from './lateLinesConfirmation';

const PENDING_APPROVAL = 'pending_approval';

interface ManualApprovalPanelProps {
  entityType: ApprovalEntityType;
  entityId: string;
  status: string;
  approvalStepCount: number;
  /** Held for a second, different approver after its first approval. */
  awaitingSecondApproval?: boolean | undefined;
  /** Who gave the first approval, when one was given outside a chain. */
  firstApprovedBy?: string | null | undefined;
  /** Expense reports: lines submitted after the substantiation deadline. */
  lateLineCount?: number | undefined;
  /** Held until an approver confirms the late lines. */
  awaitingLateAcknowledgement?: boolean | undefined;
  /** The cover line's owner has yet to decide (`coverApproval.status` is pending). */
  coverPending?: boolean | undefined;
  /** The cover line's name, for saying whom the request waits on. */
  coverBudgetName?: string | null | undefined;
  /**
   * The detail response's `approveRefusal`: why approving would refuse the
   * viewer on separation of duties (their own request, or a cash advance they
   * raised for a member), in the backend's words. Deny stays open to them.
   */
  approveRefusal?: string | null | undefined;
  /** Called after a decision is recorded, to reload the request. */
  onDecided: () => void;
}

export const ManualApprovalPanel: React.FC<ManualApprovalPanelProps> = ({
  entityType,
  entityId,
  status,
  approvalStepCount,
  awaitingSecondApproval = false,
  firstApprovedBy,
  lateLineCount = 0,
  awaitingLateAcknowledgement = false,
  coverPending = false,
  coverBudgetName,
  approveRefusal,
  onDecided,
}) => {
  const checkPermission = useAuthStore((s) => s.checkPermission);
  const { confirm } = useConfirm();
  const userId = useAuthStore((s) => s.user?.id);
  const [dialog, setDialog] = useState<'approve' | 'deny' | null>(null);
  const [saving, setSaving] = useState(false);

  if (
    status !== PENDING_APPROVAL ||
    (approvalStepCount > 0 && !awaitingSecondApproval && !awaitingLateAcknowledgement) ||
    !checkPermission('finance.approve')
  ) {
    return null;
  }

  const refused = Boolean(approveRefusal);
  // Covers a first approval given here; one given through a chain step is
  // refused by the backend in the same words.
  const approvedAlready = Boolean(userId) && userId === firstApprovedBy;

  const decide = async (action: 'approve' | 'deny', value: string) => {
    const acknowledgeLate = action === 'approve' && lateLineCount > 0;
    if (acknowledgeLate && !(await confirm(lateLinesConfirmation(lateLineCount)))) return;
    setSaving(true);
    try {
      if (action === 'approve') {
        if (acknowledgeLate) {
          await approvalService.manualApprove(entityType, entityId, value || undefined, true);
        } else {
          await approvalService.manualApprove(entityType, entityId, value || undefined);
        }
        // Under the dual-approval threshold this may be the first of two; the
        // reloaded request says which.
        toast.success('Approval recorded');
      } else {
        await approvalService.manualDeny(entityType, entityId, value);
        toast.success('Request denied');
      }
      setDialog(null);
      onDecided();
    } catch (err: unknown) {
      toast.error(
        getErrorMessage(err, action === 'approve' ? 'Could not approve the request' : 'Could not deny the request')
      );
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="card p-6">
      <div className="split-row gap-4 sm:items-center">
        <div className="split-row-main flex items-start gap-3">
          <Info className="text-theme-text-secondary mt-0.5 h-5 w-5 shrink-0" aria-hidden="true" />
          <div>
            <p className="text-theme-text-primary text-sm font-medium">
              {coverPending
                ? `This request is waiting for the owner of ${coverBudgetName || 'its cover line'} to approve covering what its grant line cannot pay. It can be approved once they have.`
                : awaitingLateAcknowledgement
                  ? 'This report has expenses submitted after the deadline. An approver has to confirm them before it is approved.'
                  : awaitingSecondApproval
                    ? 'This request needs a second approval from someone who has not approved it yet.'
                    : 'No approval chain applies to this request. Approve or deny it here.'}
            </p>
            {approvedAlready && !coverPending && (
              <p className="text-theme-text-secondary mt-1 text-sm">
                You gave the first approval, so someone else has to give the second. You can still deny it.
              </p>
            )}
            {refused && !approvedAlready && !coverPending && (
              <p className="text-theme-text-secondary mt-1 text-sm">{approveRefusal} You can still deny it.</p>
            )}
          </div>
        </div>
        <div className="split-row-aside flex flex-wrap items-center gap-2">
          {!refused && !approvedAlready && !coverPending && (
            <button
              type="button"
              disabled={saving}
              onClick={() => setDialog('approve')}
              className="btn-success btn-sm inline-flex items-center gap-1.5"
            >
              <CheckCircle className="h-3.5 w-3.5" aria-hidden="true" />
              Approve
            </button>
          )}
          <button
            type="button"
            disabled={saving}
            onClick={() => setDialog('deny')}
            className="btn-secondary btn-sm inline-flex items-center gap-1.5 text-red-700 dark:text-red-400"
          >
            <XCircle className="h-3.5 w-3.5" aria-hidden="true" />
            Deny
          </button>
        </div>
      </div>

      <PromptDialog
        isOpen={dialog === 'approve'}
        onClose={() => setDialog(null)}
        onSubmit={(notes) => void decide('approve', notes)}
        title="Approve request"
        message={
          awaitingSecondApproval
            ? 'The request will be marked approved.'
            : 'Your approval is recorded. If the request needs a second approver, it waits for them; otherwise it is approved.'
        }
        label="Note"
        required={false}
        multiline
        hint="Saved in the audit log."
        confirmLabel="Approve"
        loading={saving}
      />
      <PromptDialog
        isOpen={dialog === 'deny'}
        onClose={() => setDialog(null)}
        onSubmit={(reason) => void decide('deny', reason)}
        title="Deny request"
        message="The request will be marked denied."
        label="Reason"
        required
        multiline
        hint="The requester sees this reason."
        confirmLabel="Deny"
        confirmVariant="warning"
        loading={saving}
      />
    </div>
  );
};

export default ManualApprovalPanel;
