/**
 * What a list or settings screen shows in place of its content when the load
 * behind it failed.
 *
 * A failed read must not fall through to the empty state: "Nothing waiting on
 * you" or "No skills defined yet" reads as a fact about the department, when
 * all that is known is that the server did not answer. This says what failed
 * and offers the same load again.
 */

import React from 'react';
import { AlertTriangle, RefreshCw } from 'lucide-react';

interface LoadFailedNoticeProps {
  message: string;
  onRetry: () => void;
  className?: string;
}

export const LoadFailedNotice: React.FC<LoadFailedNoticeProps> = ({ message, onRetry, className = '' }) => (
  <div role="alert" className={`alert-danger flex flex-wrap items-center justify-between gap-3 ${className}`}>
    <p className="flex min-w-0 items-start gap-2 text-sm">
      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
      <span className="min-w-0 break-words">{message}</span>
    </p>
    <button
      type="button"
      onClick={onRetry}
      className="border-theme-surface-border text-theme-text-primary hover:bg-theme-surface-hover mobile-touch-target inline-flex shrink-0 items-center gap-2 rounded-lg border px-3 py-2 text-sm font-medium"
    >
      <RefreshCw className="h-4 w-4" aria-hidden="true" />
      Try again
    </button>
  </div>
);

export default LoadFailedNotice;
