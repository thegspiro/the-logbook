/**
 * Beside a password box that asks for proof, for a member who signed in through
 * a provider: they may never have had this password, and their Google one is the
 * natural wrong guess. Plain links in a new tab, because the prompt can sit
 * above the router and what the member was doing stays where it is.
 */

import React, { useLayoutEffect } from 'react';
import { useAuthStore } from '../stores/authStore';

export const StepUpPasswordHelp: React.FC<{ id: string }> = ({ id }) => {
  // The text sends the member to another tab to add a second factor. Once they
  // have one the server refuses the password, so ask again on their return. A
  // layout effect, so the listener is in place as soon as the text is shown.
  useLayoutEffect(() => {
    const refresh = () => {
      if (document.visibilityState === 'visible') void useAuthStore.getState().loadUser({ background: true });
    };
    document.addEventListener('visibilitychange', refresh);
    return () => document.removeEventListener('visibilitychange', refresh);
  }, []);

  return (
    <p id={id} className="text-theme-text-secondary mt-2 text-sm">
      This is your Logbook password, not the one for the account you signed in with. If you don&apos;t have one, open My
      Account to{' '}
      <a href="/account?tab=security" target="_blank" rel="noopener noreferrer" className="underline">
        set up a passkey or authenticator app
      </a>{' '}
      or{' '}
      <a href="/account?tab=password" target="_blank" rel="noopener noreferrer" className="underline">
        get a link to set a password
      </a>
      .
    </p>
  );
};
