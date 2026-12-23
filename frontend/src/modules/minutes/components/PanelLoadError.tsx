import React from 'react';

interface PanelLoadErrorProps {
  /** What the panel lists, as it reads mid-sentence: "attachments". */
  what: string;
  /** An earlier load is still on screen, so only the refresh failed. */
  stale?: boolean;
  onRetry: () => Promise<void> | void;
}

/** Shown in place of a minutes panel whose list could not be read, so it is not taken for an empty one. */
export const PanelLoadError: React.FC<PanelLoadErrorProps> = ({ what, stale = false, onRetry }) => (
  <div className="alert-danger my-2 flex flex-wrap items-center justify-between gap-2 text-sm" role="alert">
    <p>
      {stale ? `The ${what} could not be refreshed, so this may be out of date.` : `The ${what} could not be loaded.`}
    </p>
    <button type="button" onClick={() => void onRetry()} className="btn-secondary touch:min-h-11 text-sm">
      Try again
    </button>
  </div>
);

export default PanelLoadError;
