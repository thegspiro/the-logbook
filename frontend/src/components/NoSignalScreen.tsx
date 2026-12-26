/**
 * Shown when the app opens and the sign-in check gets no answer: no signal, or
 * a server that is down. The member stays signed in, and the page they asked
 * for opens by itself once a check gets through.
 */

import React, { useEffect } from 'react';
import { CloudOff } from 'lucide-react';
import { useAuthStore } from '../stores/authStore';
import type { SessionCheckBlock } from '../stores/authStore';
import { SESSION_CHECK_RETRY_MS } from '../constants/config';

const COPY: Record<SessionCheckBlock, { title: string; body: string }> = {
  'no-signal': {
    title: 'No signal',
    body: 'The Logbook needs a connection to open. You are still signed in, and it will open by itself when your signal returns.',
  },
  server: {
    title: 'The Logbook is not responding',
    body: 'You are still signed in, and it will open by itself when the server is back.',
  },
};

export const NoSignalScreen: React.FC<{ reason: SessionCheckBlock }> = ({ reason }) => {
  const isLoading = useAuthStore((s) => s.isLoading);
  const { title, body } = COPY[reason];

  useEffect(() => {
    const retry = () => {
      if (document.visibilityState === 'hidden') return;
      const { isLoading: checking, loadUser } = useAuthStore.getState();
      if (!checking) void loadUser();
    };
    // The browser's `online` event only reports that a network is attached: a
    // phone in a dead spot can stay "online" throughout, so the timer is what
    // finds the signal coming back. A phone also freezes timers while the app
    // is in the background, hence the check on return.
    const timer = window.setInterval(retry, SESSION_CHECK_RETRY_MS);
    window.addEventListener('online', retry);
    document.addEventListener('visibilitychange', retry);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('online', retry);
      document.removeEventListener('visibilitychange', retry);
    };
  }, []);

  return (
    <main id="main-content" tabIndex={-1} className="flex min-h-screen items-center justify-center p-4">
      <div className="card w-full max-w-md p-8 text-center">
        <CloudOff className="text-theme-text-secondary mx-auto mb-4 h-12 w-12" aria-hidden="true" />
        <h1 className="text-theme-text-primary mb-3 text-2xl font-bold">{title}</h1>
        <p role="status" className="text-theme-text-secondary mb-6">
          {body}
        </p>
        {/* aria-disabled rather than disabled: the timer's own checks would
            otherwise take focus off the button every few seconds. */}
        <button
          type="button"
          aria-disabled={isLoading}
          onClick={() => {
            if (!isLoading) void useAuthStore.getState().loadUser();
          }}
          className="btn-primary"
        >
          {isLoading ? 'Checking…' : 'Try again'}
        </button>
      </div>
    </main>
  );
};
