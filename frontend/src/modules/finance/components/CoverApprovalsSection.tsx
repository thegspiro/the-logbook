/**
 * Cover approvals waiting on the viewer: a request charged to a short grant
 * line names a department budget line to cover the difference, and that
 * line's owner decides first. Who may decide, and whether an override reason
 * is needed, is the server's call (`GET /finance/cover-approvals/pending`);
 * this section only asks for a reason when the server says one is missing.
 */

import React, { useCallback, useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import { Link } from 'react-router';
import { CheckCircle, XCircle } from 'lucide-react';
import { grantCoverService } from '../services/api';
import { getErrorDetail, getErrorMessage } from '@/utils/errorHandling';
import { PromptDialog } from '@/components/ux/PromptDialog';
import type { CoverApproval } from '../types';
import { APPROVAL_ENTITY_LABELS, approvalEntityPath } from './approvalEntities';

type Pending = { approval: CoverApproval; action: 'approve' | 'deny' };

// The server's refusal of an approvals administrator who gave no reason
// (FinanceService._authorize_cover_actor); it is the only signal there is.
const needsReason = (err: unknown): boolean => (getErrorDetail(err) ?? '').includes('by giving a reason');

export const CoverApprovalsSection: React.FC = () => {
  const [rows, setRows] = useState<CoverApproval[]>([]);
  const [prompt, setPrompt] = useState<Pending | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      setRows(await grantCoverService.pendingCovers());
    } catch (err: unknown) {
      toast.error(getErrorMessage(err, 'Could not load the cover approvals'));
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const approve = async (approval: CoverApproval, reason?: string) => {
    setBusy(true);
    try {
      await grantCoverService.approveCover(approval.id, reason);
      toast.success('Covered. The request goes on to approval.');
      setPrompt(null);
      await load();
    } catch (err: unknown) {
      if (!reason && needsReason(err)) {
        setPrompt({ approval, action: 'approve' });
      } else {
        toast.error(getErrorMessage(err, 'Could not approve the cover'));
      }
    } finally {
      setBusy(false);
    }
  };

  const deny = async (approval: CoverApproval, reason: string) => {
    setBusy(true);
    try {
      await grantCoverService.denyCover(approval.id, reason);
      toast.success('Cover refused. The request is denied.');
      setPrompt(null);
      await load();
    } catch (err: unknown) {
      toast.error(getErrorMessage(err, 'Could not deny the cover'));
    } finally {
      setBusy(false);
    }
  };

  if (rows.length === 0 && !prompt) return null;

  return (
    <section className="space-y-3" aria-labelledby="cover-approvals-title">
      <div>
        <h2 id="cover-approvals-title" className="text-theme-text-primary text-lg font-semibold">
          Cover approvals
        </h2>
        <p className="text-theme-text-secondary mt-1 text-sm">
          These requests are more than their grant line has left and name a budget line you own to cover the difference.
          Approving sends the request on to its normal approval; denying denies the request.
        </p>
      </div>
      <ul className="card-grid">
        {rows.map((approval) => {
          const label = APPROVAL_ENTITY_LABELS[approval.entityType];
          return (
            <li key={approval.id} className="card flex flex-col gap-3 p-4">
              <Link
                to={approvalEntityPath(approval.entityType, approval.entityId)}
                className="touch:inline-flex touch:min-h-11 touch:items-center text-sm font-medium text-red-800 hover:underline dark:text-red-300"
              >
                {label} awaiting cover
              </Link>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void approve(approval)}
                  aria-label={`Approve cover for ${label.toLowerCase()}`}
                  className="btn-success inline-flex items-center gap-1.5 px-3 py-1.5 text-sm font-medium"
                >
                  <CheckCircle className="h-4 w-4" aria-hidden="true" />
                  Approve
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => setPrompt({ approval, action: 'deny' })}
                  aria-label={`Deny cover for ${label.toLowerCase()}`}
                  className="btn-secondary inline-flex items-center gap-1.5 px-3 py-1.5 text-sm font-medium text-red-800 dark:text-red-300"
                >
                  <XCircle className="h-4 w-4" aria-hidden="true" />
                  Deny
                </button>
              </div>
            </li>
          );
        })}
      </ul>
      <PromptDialog
        isOpen={prompt !== null}
        onClose={() => setPrompt(null)}
        onSubmit={(reason) => {
          if (!prompt) return;
          void (prompt.action === 'deny' ? deny(prompt.approval, reason) : approve(prompt.approval, reason));
        }}
        title={prompt?.action === 'deny' ? 'Deny the cover' : 'Approve as an approvals administrator'}
        message={
          prompt?.action === 'deny'
            ? 'The request is denied, and the requester sees your reason.'
            : 'You are deciding for the line’s owner. Your reason is recorded.'
        }
        label="Reason"
        multiline
        confirmLabel={prompt?.action === 'deny' ? 'Deny' : 'Approve'}
        confirmVariant={prompt?.action === 'deny' ? 'warning' : 'primary'}
        loading={busy}
      />
    </section>
  );
};
