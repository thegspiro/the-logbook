/**
 * On a purchase or check request's detail page, for a reader who sees it only
 * as the owner of the budget line asked to cover its grant overrun. The
 * backend sends them no amounts (`amountsWithheld`, owner decision of
 * 2026-12-28): their line shows the cover share once the split is fixed, and
 * the request's amount less that share is what the grant line had left.
 */

import React from 'react';
import { formatCurrency } from '@/utils/currencyFormatting';
import type { MonetaryAmount } from '../types';

export const AmountsWithheldNotice: React.FC<{ withheld?: boolean | undefined }> = ({ withheld }) =>
  withheld ? (
    <div className="alert-info mb-4" role="note">
      <p className="text-theme-alert-info-text text-sm">
        You are reading this request as the owner of the budget line asked to cover what its grant line cannot pay. Its
        amounts are not shown here. Your line shows its share once the request is approved.
      </p>
    </div>
  ) : null;

/** An amount, or "Not shown" where the backend withheld it. */
export const AmountOrWithheld: React.FC<{
  amount: MonetaryAmount | null | undefined;
  withheld: boolean | undefined;
}> = ({ amount, withheld }) => <>{withheld ? 'Not shown' : formatCurrency(amount)}</>;
