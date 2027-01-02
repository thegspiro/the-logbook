/** What a reading of the sign-ups left out, and why. */

import React from 'react';
import type { SignupsPullCounts } from '../../../modules/integrations/types/outsideDatabase';
import { signupLines } from './signupsMapping';

export const SignupCounts: React.FC<{ counts: SignupsPullCounts }> = ({ counts }) => {
  const lines = signupLines(counts);
  const unnamed = counts.unknown_member_count - counts.unknown_members.length;
  return (
    <>
      {lines.length > 0 && (
        <ul className="text-theme-text-secondary list-disc pl-5 text-sm">
          {lines.map((line) => (
            <li key={line} className="wrap-anywhere">
              {line}
            </li>
          ))}
        </ul>
      )}
      {counts.unknown_members.length > 0 && (
        <p className="alert-warning wrap-anywhere">
          Not recognized as members here, so their sign-ups stay behind: {counts.unknown_members.join(', ')}
          {unnamed > 0 && ` and ${unnamed} more`}. They come over at the next pull once their membership number, email
          or name matches.
        </p>
      )}
    </>
  );
};
