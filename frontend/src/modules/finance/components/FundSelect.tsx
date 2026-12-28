/**
 * Charges a payment to a restricted fund — a fundraising campaign whose donors
 * gave for a stated purpose. The requester picks it, since they know what the
 * money is for. Warns, under the department's rule, when this form charges the
 * fund more than it has left; the server makes the decision on approval
 * (app/services/restricted_funds.py).
 *
 * What a fund has left is shown only to a viewer of the fund's figures; the
 * server sends anyone else none (owner decision of 2026-12-28). For them the
 * form asks the server whether the amount is short, a bare yes or no, and the
 * warning names no amount. A failed check shows nothing, as the server checks
 * again on approval; a check refused because the member has used the day's
 * checks on this fund (429) shows the server's message in one muted line.
 *
 * Hidden while the department has no restricted funds and none is chosen.
 */

import React, { useEffect, useState } from 'react';
import { FormField } from '@/components/ux/FormField';
import { FUND_SHORTFALL_DEBOUNCE_MS } from '@/constants/config';
import { formatCurrency } from '@/utils/currencyFormatting';
import { toAppError } from '@/utils/errorHandling';
import { fundService } from '../services/api';
import { FundOverspendMode, type FundOption } from '../types';
import { fundOverspendWarning, fundOverspendWarningWithoutFigure } from '../utils/funds';

interface FundSelectProps {
  id: string;
  value: string;
  onChange: (fundId: string) => void;
  /** What this form charges the chosen fund, in total. */
  amount: number;
  funds: FundOption[];
  mode: FundOverspendMode;
  /** A refusal of the fund, from the form's validation or a server 422. */
  error?: string | undefined;
}

// Pickers asking the same question at once share one request. An expense
// report hands every line charging a fund the same combined total, so each of
// them would otherwise spend one of the member's ten daily checks on it.
const checksInFlight = new Map<string, Promise<boolean>>();

const askIsShort = (fundId: string, amount: number): Promise<boolean> => {
  const key = `${fundId}:${amount.toFixed(2)}`;
  const pending = checksInFlight.get(key);
  if (pending) return pending;
  const check = fundService.isShort(fundId, amount).finally(() => checksInFlight.delete(key));
  checksInFlight.set(key, check);
  return check;
};

interface CheckResult {
  fundId: string;
  amount: number;
  short: boolean;
}

export const FundSelect: React.FC<FundSelectProps> = ({ id, value, onChange, amount, funds, mode, error }) => {
  const chosen = funds.find((f) => f.campaignId === value);
  const chosenId = chosen?.campaignId ?? '';
  const knowsBalance = chosen !== undefined && chosen.available !== null;
  const asks = chosenId !== '' && !knowsBalance && mode !== FundOverspendMode.OFF && amount > 0;

  const [result, setResult] = useState<CheckResult | null>(null);
  const [limitNote, setLimitNote] = useState<{ fundId: string; message: string } | null>(null);

  useEffect(() => {
    if (!asks) return;
    let current = true;
    const timer = setTimeout(() => {
      askIsShort(chosenId, amount)
        .then((short) => {
          if (!current) return;
          setLimitNote(null);
          setResult({ fundId: chosenId, amount, short });
        })
        .catch((err: unknown) => {
          if (!current) return;
          setResult(null);
          const appError = toAppError(err);
          setLimitNote(appError.status === 429 ? { fundId: chosenId, message: appError.message } : null);
        });
    }, FUND_SHORTFALL_DEBOUNCE_MS);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [asks, chosenId, amount]);

  if (funds.length === 0 && !value) return null;

  let warning: string | null = null;
  if (chosen && chosen.available !== null) {
    warning = fundOverspendWarning(mode, amount - Number(chosen.available));
  } else if (asks && result?.fundId === chosenId && result.amount === amount) {
    warning = fundOverspendWarningWithoutFigure(mode, result.short);
  }
  const note = asks && !warning && limitNote?.fundId === chosenId ? limitNote.message : null;
  const hintId = `${id}-hint`;

  return (
    <div>
      <FormField id={id} label="Restricted fund" error={error}>
        {(field) => (
          <select
            {...field}
            className="form-input"
            value={value}
            onChange={(e) => onChange(e.target.value)}
            aria-describedby={
              [field['aria-describedby'], chosen ? hintId : null].filter(Boolean).join(' ') || undefined
            }
          >
            <option value="">Not paid from a restricted fund</option>
            {funds.map((f) => (
              <option key={f.campaignId} value={f.campaignId}>
                {f.available === null ? f.name : `${f.name} — ${formatCurrency(f.available)} left`}
              </option>
            ))}
            {value && !chosen && <option value={value}>A fund that is no longer open</option>}
          </select>
        )}
      </FormField>
      {chosen && (
        <div id={hintId}>
          {chosen.purpose && (
            <p className="text-theme-text-secondary mt-1 text-xs">Donors gave this for: {chosen.purpose}</p>
          )}
          {warning && (
            <p className="mt-1 text-xs text-amber-800 dark:text-amber-300" role="status">
              {warning}
            </p>
          )}
          {note && <p className="text-theme-text-muted mt-1 text-xs">{note}</p>}
        </div>
      )}
    </div>
  );
};

export default FundSelect;
