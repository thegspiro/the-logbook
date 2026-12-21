/**
 * The department budget line named to cover a short grant line, as one item of
 * a detail grid, with the owner's decision on it. The portions are the server's
 * split, fixed at final approval, and arrive only for viewers who may see grant
 * figures, so they are shown only when present.
 */

import React from 'react';
import { formatCurrency } from '@/utils/currencyFormatting';
import type { GrantCoverFields } from '../types';

const STATUS_TEXT: Record<string, string> = {
  pending: "Waiting on the line's owner",
  approved: 'Approved by the line’s owner',
  denied: 'Refused by the line’s owner',
  // The request was withdrawn before the owner decided.
  cancelled: 'Closed when the request was cancelled',
};

export const CoverLineItem: React.FC<{ request: GrantCoverFields }> = ({ request }) => {
  if (!request.coverBudgetId) return null;
  const approval = request.coverApproval;
  const showSplit = request.grantPortion != null && request.coverPortion != null;
  return (
    <div>
      <p className="text-theme-text-secondary text-xs">Covered by</p>
      <p className="text-theme-text-primary text-sm">{request.coverBudgetName || 'A department budget line'}</p>
      {approval && (
        <p className="text-theme-text-secondary text-xs">
          {STATUS_TEXT[approval.status] ?? approval.status}
          {approval.status === 'denied' && approval.reason ? `: ${approval.reason}` : ''}
        </p>
      )}
      {showSplit && (
        <p className="text-theme-text-secondary text-xs">
          Grant {formatCurrency(request.grantPortion ?? 0)} · Cover line {formatCurrency(request.coverPortion ?? 0)}
        </p>
      )}
    </div>
  );
};
