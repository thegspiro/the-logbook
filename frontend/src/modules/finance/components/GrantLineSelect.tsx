/**
 * "Paid from grant": charges a payment to one budget line of an open grant
 * (`GET /finance/grant-lines`). The member picks the grant, then the line;
 * the value is the line alone, and no line means "not paid from a grant".
 *
 * Names only: a requester holds no grant permission, so the server sends no
 * amounts, and overspend is reported to the approver and the treasurer
 * instead (`grantWarnings`). A grant line is the document's only charge —
 * the forms hide the budget line and restricted fund while one is chosen.
 *
 * Hidden while the department has no open grant and none is chosen.
 *
 * The grant picked before any of its lines is held by the host form
 * (`pendingGrant`), not here: a grant with no line is a charge the member
 * meant and did not finish, and the form must refuse to save it
 * (`grantLineMissing`) rather than send nothing and let the grant's spending
 * go unrecorded.
 */

import React from 'react';
import { FormField } from '@/components/ux/FormField';
import { BUDGET_ITEM_CATEGORY_LABELS, type BudgetItemCategory } from '@/modules/grants-fundraising/types';
import type { GrantChargeLineOption, GrantChargeOption } from '../types';
import { grantLineFieldId } from '../utils/grantLinePick';

/** The grant select's value for a saved line no open grant offers any more. */
const CLOSED_GRANT = '__closed__';

interface GrantLineSelectProps {
  id: string;
  /** The chosen grant budget line's id; '' for none. */
  value: string;
  onChange: (lineId: string) => void;
  /** The grant picked while no line is; '' for none. Held by the host form. */
  pendingGrant: string;
  onPendingGrantChange: (grantId: string) => void;
  options: GrantChargeOption[];
  /** A refusal of the line, from a server 422. */
  error?: string | undefined;
  /** A refusal shown on the line select, such as `GRANT_LINE_REQUIRED`. */
  lineError?: string | undefined;
  /** The open grants could not be read; `options` is empty, not "no grants". */
  loadFailed: boolean;
  onRetry: () => void;
}

/** A line named for its category ("Equipment") is not labelled with it twice. */
const lineLabel = (line: GrantChargeLineOption): string => {
  const category = BUDGET_ITEM_CATEGORY_LABELS[line.category as BudgetItemCategory] ?? line.category;
  return category && category.toLowerCase() !== line.name.toLowerCase() ? `${line.name} (${category})` : line.name;
};

export const GrantLineSelect: React.FC<GrantLineSelectProps> = ({
  id,
  value,
  onChange,
  pendingGrant,
  onPendingGrantChange,
  options,
  error,
  lineError,
  loadFailed,
  onRetry,
}) => {
  const failure = loadFailed && (
    <div role="alert" className="alert-warning flex flex-wrap items-center gap-3 text-sm">
      <span>The open grants could not be loaded, so this cannot be charged to a grant right now.</span>
      <button type="button" className="btn-secondary" onClick={onRetry}>
        Try again
      </button>
    </div>
  );

  if (options.length === 0 && !value && !pendingGrant) return failure || null;

  const owner = value ? options.find((grant) => grant.lines.some((line) => line.id === value)) : undefined;
  const grantValue = value ? (owner?.grantId ?? CLOSED_GRANT) : pendingGrant;
  const lines = options.find((grant) => grant.grantId === grantValue)?.lines ?? [];

  const chooseGrant = (grantId: string) => {
    onPendingGrantChange(grantId === CLOSED_GRANT ? '' : grantId);
    // A line belongs to one grant, so changing the grant clears it.
    if (grantId !== grantValue && value) onChange('');
  };

  const chooseLine = (lineId: string) => {
    // Setting the line back to "Choose a line" keeps its grant picked, so the
    // form still knows a grant was meant.
    if (!lineId && grantValue !== CLOSED_GRANT) onPendingGrantChange(grantValue);
    onChange(lineId);
  };

  return (
    <div className="space-y-4">
      {failure}
      <FormField id={id} label="Paid from grant" error={error}>
        {(field) => (
          <select {...field} className="form-input" value={grantValue} onChange={(e) => chooseGrant(e.target.value)}>
            <option value="">Not paid from a grant</option>
            {options.map((grant) => (
              <option key={grant.grantId} value={grant.grantId}>
                {grant.grantTitle}
              </option>
            ))}
            {grantValue === CLOSED_GRANT && (
              <option value={CLOSED_GRANT}>
                {loadFailed ? 'The grant already chosen' : 'A grant that is no longer open'}
              </option>
            )}
          </select>
        )}
      </FormField>
      {grantValue && (
        <FormField id={grantLineFieldId(id)} label="Grant budget line" error={lineError}>
          {(field) => (
            <select {...field} className="form-input" value={value} onChange={(e) => chooseLine(e.target.value)}>
              <option value="">Choose a line</option>
              {lines.map((line) => (
                <option key={line.id} value={line.id}>
                  {lineLabel(line)}
                </option>
              ))}
              {grantValue === CLOSED_GRANT && (
                <option value={value}>
                  {loadFailed ? 'The line already chosen' : 'A grant line that is no longer open'}
                </option>
              )}
            </select>
          )}
        </FormField>
      )}
    </div>
  );
};

export default GrantLineSelect;
