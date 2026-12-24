import React from 'react';

interface LoadFailedProps {
  message: string;
  onRetry: () => void;
}

/**
 * What a store screen shows when its list could not be loaded. A toast alone
 * left the empty-list text on screen, which told staff there was nothing to do.
 */
export const LoadFailed: React.FC<LoadFailedProps> = ({ message, onRetry }) => (
  <div className="space-y-3">
    <p className="alert-danger" role="alert">
      {message}
    </p>
    <button type="button" className="btn-secondary btn-md" onClick={onRetry}>
      Try again
    </button>
  </div>
);
