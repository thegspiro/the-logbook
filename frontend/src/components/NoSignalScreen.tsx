/**
 * Shown when the app opens and the sign-in check gets no answer: no signal, or
 * a server that is down. The member stays signed in, and the page they asked
 * for opens by itself once a check gets through.
 */

import React from 'react';
import { CloudOff } from 'lucide-react';
import { useAuthStore } from '../stores/authStore';
import type { SessionCheckBlock } from '../stores/authStore';
import { retrySessionCheck, useSessionCheckRetry } from '../hooks/useSessionCheckRetry';

const COPY: Record<SessionCheckBlock, { title: string; body: string }> = {
  'no-signal': {
    title: 'No signal',
    body: 'The Logbook needs a connection to open. You are still signed in, and it will open by itself when your signal returns. After a long wait you may need to sign in again.',
  },
  server: {
    title: 'The Logbook is not responding',
    body: 'You are still signed in, and it will open by itself when the server is back. After a long wait you may need to sign in again.',
  },
  busy: {
    title: 'The Logbook is busy',
    body: 'Too many devices on this network checked in at once. You are still signed in, and it will open by itself in about a minute.',
  },
};

export const NoSignalScreen: React.FC<{ reason: SessionCheckBlock }> = ({ reason }) => {
  const isLoading = useAuthStore((s) => s.isLoading);
  const { title, body } = COPY[reason];

  useSessionCheckRetry();

  return (
    <main id="main-content" tabIndex={-1} className="flex min-h-screen items-center justify-center p-4">
      <div className="card w-full max-w-md p-8 text-center">
        <CloudOff className="text-theme-text-secondary mx-auto mb-4 h-12 w-12" aria-hidden="true" />
        <h1 className="text-theme-text-primary mb-3 text-2xl font-bold">{title}</h1>
        <p role="status" className="text-theme-text-secondary mb-6">
          {body}
        </p>
        {/* No button while the server has asked for a wait: another request
            before then would only extend it.
            aria-disabled rather than disabled: the timer's own checks would
            otherwise take focus off the button every few seconds. */}
        {reason !== 'busy' && (
          <button type="button" aria-disabled={isLoading} onClick={() => retrySessionCheck()} className="btn-primary">
            {isLoading ? 'Checking…' : 'Try again'}
          </button>
        )}
      </div>
    </main>
  );
};
