/**
 * A list that failed to load, said where the list would be.
 *
 * Rendered in place of a list's empty state, never beside it: an empty state
 * after a failure ("No vendors yet", "All stocked up", "Nothing has been
 * issued to you yet") is a claim the page has no basis for, and its
 * create-first button invites somebody to re-enter what is already on file.
 */

import React from 'react';
import { AlertTriangle } from 'lucide-react';

interface LoadErrorAlertProps {
  message: string;
  onRetry: () => void;
  className?: string | undefined;
}

export const LoadErrorAlert: React.FC<LoadErrorAlertProps> = ({ message, onRetry, className }) => (
  <div className={`alert-danger flex flex-wrap items-center gap-2 ${className ?? ''}`} role="alert">
    <AlertTriangle className="text-theme-alert-danger-icon h-4 w-4 shrink-0" aria-hidden="true" />
    <p className="text-theme-alert-danger-text flex-1 text-sm">{message}</p>
    <button type="button" className="btn-secondary btn-sm" onClick={onRetry}>
      Try again
    </button>
  </div>
);
