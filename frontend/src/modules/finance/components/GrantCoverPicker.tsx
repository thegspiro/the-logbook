/**
 * "Cover the difference from": the department budget line a request names
 * when its grant line has less left than the amount. Nothing shows until a
 * grant line is chosen and the amount is above zero; the server answers only
 * "short or not" (a requester holds no grant permission, so no figure), and a
 * line that turns out to cover the amount clears the choice so a stale cover
 * is never sent. A failed check shows nothing and keeps the choice: the
 * server re-checks on save. A check refused because the member has used the
 * day's checks on this line (429, owner decision of 2026-12-21: repeated
 * yes/no answers would reveal the line's balance) is a failed check too, and
 * the server's message says so in one muted line.
 */

import React, { useEffect, useRef, useState } from 'react';
import { FormField } from '@/components/ux/FormField';
import { GRANT_SHORTFALL_DEBOUNCE_MS } from '@/constants/config';
import { toAppError } from '@/utils/errorHandling';
import type { CoverLineOption } from '../types';
import { grantCoverService } from '../services/api';

export const GRANT_COVER_COPY =
  'This request is more than this grant line has left. Add a second account to cover the difference.';

interface GrantCoverPickerProps {
  id: string;
  /** The request's fiscal year; the cover line comes from that year's budget. */
  fiscalYearId: string;
  grantLineId: string;
  /** The amount as the form holds it. */
  amount: string;
  /** The chosen cover budget line's id; '' for none. */
  value: string;
  onChange: (budgetId: string) => void;
  error?: string | undefined;
}

const coverLabel = (line: CoverLineOption): string =>
  line.categoryName && line.categoryName.toLowerCase() !== line.name.toLowerCase()
    ? `${line.name} (${line.categoryName})`
    : line.name;

export const GrantCoverPicker: React.FC<GrantCoverPickerProps> = ({
  id,
  fiscalYearId,
  grantLineId,
  amount,
  value,
  onChange,
  error,
}) => {
  const [result, setResult] = useState<{ lineId: string; short: boolean } | null>(null);
  const [lines, setLines] = useState<CoverLineOption[]>([]);
  const [linesFailed, setLinesFailed] = useState(false);
  const [limitNote, setLimitNote] = useState<{ lineId: string; message: string } | null>(null);

  // The latest callback, read when a check lands, so a re-render that only
  // swaps the handler does not restart the check.
  const onChangeRef = useRef(onChange);
  useEffect(() => {
    onChangeRef.current = onChange;
  }, [onChange]);

  const parsed = Number(amount);
  const amountValue = Number.isFinite(parsed) ? parsed : 0;

  useEffect(() => {
    if (!grantLineId || amountValue <= 0) return;
    let current = true;
    const timer = setTimeout(() => {
      grantCoverService
        .isShort(grantLineId, amountValue)
        .then((short) => {
          if (!current) return;
          setLimitNote(null);
          setResult({ lineId: grantLineId, short });
          if (!short) onChangeRef.current('');
        })
        .catch((err: unknown) => {
          if (!current) return;
          setResult(null);
          const appError = toAppError(err);
          setLimitNote(appError.status === 429 ? { lineId: grantLineId, message: appError.message } : null);
        });
    }, GRANT_SHORTFALL_DEBOUNCE_MS);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [grantLineId, amountValue]);

  const short = Boolean(grantLineId) && amountValue > 0 && result?.lineId === grantLineId && result.short;

  useEffect(() => {
    if (!short || !fiscalYearId) return;
    let current = true;
    grantCoverService
      .coverLines(fiscalYearId)
      .then((next) => {
        if (!current) return;
        setLines(next);
        setLinesFailed(false);
      })
      .catch(() => {
        if (current) setLinesFailed(true);
      });
    return () => {
      current = false;
    };
  }, [short, fiscalYearId]);

  if (!short) {
    // The note belongs to the line it was refused on; another line has its own allowance.
    return limitNote && limitNote.lineId === grantLineId ? (
      <p className="text-theme-text-muted text-sm">{limitNote.message}</p>
    ) : null;
  }

  return (
    <div className="space-y-3">
      <p role="status" className="alert-warning text-sm">
        {GRANT_COVER_COPY}
      </p>
      {linesFailed && (
        <p role="alert" className="alert-warning text-sm">
          The budget lines that could cover it could not be loaded.
        </p>
      )}
      <FormField id={id} label="Cover the difference from" error={error}>
        {(field) => (
          <select {...field} className="form-input" value={value} onChange={(e) => onChange(e.target.value)}>
            <option value="">Choose a budget line</option>
            {lines.map((line) => (
              <option key={line.id} value={line.id}>
                {coverLabel(line)}
              </option>
            ))}
            {value && !lines.some((line) => line.id === value) && (
              <option value={value}>The line already chosen</option>
            )}
          </select>
        )}
      </FormField>
    </div>
  );
};

export default GrantCoverPicker;
