/**
 * Shown where a staffing panel's figures would be when the server could not be
 * read. A toast alone left the panel saying it was still working, or showing
 * another list's rows under the one just chosen.
 */

import React from 'react';

interface ReadFailedProps {
  what: string;
  onRetry: () => void;
}

export const ReadFailed: React.FC<ReadFailedProps> = ({ what, onRetry }) => (
  <div role="alert" className="alert-danger flex flex-wrap items-center justify-between gap-2 text-sm">
    <span>{what} could not be read.</span>
    <button type="button" className="btn-secondary" onClick={onRetry}>
      Try again
    </button>
  </div>
);
