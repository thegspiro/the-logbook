/**
 * The server's grant overspend warnings for a document (`grantWarnings`): how
 * far approving or paying it would take a grant, or one of its budget lines,
 * past what it has. Advice for the approver and the treasurer only — a grant
 * overspend never blocks (GF-7), so this says so. The wording is the server's
 * (`charge_warnings` in app/utils/grant_spending.py), never re-derived here.
 */

import React from 'react';

interface GrantWarningsNoticeProps {
  warnings: string[] | undefined;
}

export const GrantWarningsNotice: React.FC<GrantWarningsNoticeProps> = ({ warnings }) => {
  if (!warnings || warnings.length === 0) return null;
  return (
    <div className="alert-warning text-left">
      <p className="text-theme-alert-warning-title text-sm font-medium">
        Over a grant&apos;s budget. It can still be approved and paid.
      </p>
      <ul className="text-theme-alert-warning-text mt-0.5 list-disc space-y-0.5 pl-5 text-sm">
        {warnings.map((warning) => (
          <li key={warning}>{warning}</li>
        ))}
      </ul>
    </div>
  );
};

/** The grant line a payment is charged to, as one item of a detail grid. */
export const GrantLineItem: React.FC<{ title?: string | null | undefined; line?: string | null | undefined }> = ({
  title,
  line,
}) =>
  title || line ? (
    <div>
      <p className="text-theme-text-secondary text-xs">Paid from grant</p>
      <p className="text-theme-text-primary text-sm">{[title, line].filter(Boolean).join(' — ')}</p>
    </div>
  ) : null;
