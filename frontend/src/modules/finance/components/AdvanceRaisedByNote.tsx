/**
 * "Raised by … for …" on a cash advance a finance officer raised on a
 * member's behalf: the member holds it, and the officer may neither approve
 * nor issue it. The check request's page shows it until the check is issued,
 * and the advance's panel after.
 */

import React from 'react';

interface AdvanceRaisedByNoteProps {
  raisedByName?: string | null | undefined;
  holderName?: string | null | undefined;
}

export const AdvanceRaisedByNote: React.FC<AdvanceRaisedByNoteProps> = ({ raisedByName, holderName }) => (
  <p className="text-theme-text-secondary text-sm">
    Raised by {raisedByName || 'the finance office'} for {holderName || 'the member'}, who holds the advance.
  </p>
);
