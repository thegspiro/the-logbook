/**
 * On a payment's detail page, until it is approved: how far it would take its
 * restricted fund past what the fund has left (the backend's `fundShortfall`).
 * A viewer who may not read the fund's figures is sent no amount, only
 * `fundOverspent`, and is told it is over without the figure (owner decision
 * of 2026-12-28).
 */

import React from 'react';
import { formatCurrency } from '@/utils/currencyFormatting';
import type { MonetaryAmount } from '../types';

interface FundShortfallNoticeProps {
  shortfall?: MonetaryAmount | null | undefined;
  overspent?: boolean | undefined;
}

export const FundShortfallNotice: React.FC<FundShortfallNoticeProps> = ({ shortfall, overspent }) => {
  const amount = shortfall && Number(shortfall) > 0 ? shortfall : null;
  if (!amount && !overspent) return null;
  return (
    <div className="alert-warning mt-4">
      <p className="text-theme-alert-warning-title text-sm font-medium">
        {amount
          ? `This is ${formatCurrency(amount)} more than its restricted fund has left.`
          : 'This is more than its restricted fund has left.'}
      </p>
      <p className="text-theme-alert-warning-text mt-0.5 text-sm">
        Donors gave that money for a stated purpose and no more than they gave can be spent on it. Depending on the
        department&apos;s rule, approving this either overspends the fund or is refused.
      </p>
    </div>
  );
};

/** The fund a payment is charged to, as one item of a detail grid. */
export const FundNameItem: React.FC<{ name?: string | null | undefined }> = ({ name }) =>
  name ? (
    <div>
      <p className="text-theme-text-secondary text-xs">Restricted fund</p>
      <p className="text-theme-text-primary text-sm">{name}</p>
    </div>
  ) : null;
