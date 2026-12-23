/** What a picker's search came to, when there is nothing to choose from. */
import React from 'react';
import type { SearchStatus } from '../utils/useArchiveSearch';

interface SearchOutcomeProps {
  status: SearchStatus;
  /** How many records the search found. */
  found: number;
  /** How many of those can still be chosen. */
  offered: number;
}

export const SearchOutcome: React.FC<SearchOutcomeProps> = ({ status, found, offered }) => {
  if (status === 'failed') {
    return (
      <p role="alert" className="text-theme-text-primary text-sm">
        The search did not work. Change the text to try again.
      </p>
    );
  }
  if (status !== 'done' || offered > 0) return null;
  return (
    <p role="status" className="text-theme-text-secondary text-sm">
      {found === 0 ? 'Nothing in the archive matches.' : 'Everything that matches is already chosen.'}
    </p>
  );
};
