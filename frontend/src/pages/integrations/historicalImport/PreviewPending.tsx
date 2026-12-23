/**
 * What an import step shows between being opened and having its preview: that
 * the file is being read or, when reading it failed, that it failed and a way
 * to try again.
 */

import React from 'react';

interface PreviewPendingProps {
  failed: boolean;
  onRetry: () => void;
  /** Said while reading, e.g. "Reading the file…". */
  reading?: string;
}

const PreviewPending: React.FC<PreviewPendingProps> = ({ failed, onRetry, reading = 'Reading the file…' }) =>
  failed ? (
    <div role="alert" className="alert-warning flex flex-wrap items-center gap-3 text-sm">
      <span>This step could not be loaded.</span>
      <button type="button" className="btn-secondary" onClick={onRetry}>
        Try again
      </button>
    </div>
  ) : (
    <p className="text-theme-text-secondary text-sm">{reading}</p>
  );

export default PreviewPending;
