/**
 * Shown when Sign Out could not be confirmed by the server (FE3-34-2).
 *
 * The auth cookies are httpOnly, so only a successful `POST /auth/logout` can
 * clear them. If that never succeeded, the previous member's session is still
 * live in this browser, and a login screen would tell the next person at a
 * shared station computer the opposite. This covers the whole app instead,
 * with no way to dismiss it: the member either gets the sign-out confirmed or
 * closes the browser, which ends the cookies' life in it.
 *
 * A shared station has no window to close and nobody waiting at it, so there it
 * tries again by itself until the server answers.
 */

import React, { useCallback, useEffect, useState } from 'react';
import { ShieldAlert } from 'lucide-react';
import { useAuthStore } from '../stores/authStore';
import { loadPage } from '../utils/browserNavigation';
import { isStationDevice, signedOutPath } from '../utils/stationDevice';
import { ConnectToWifiButton } from '../modules/stations/components/ConnectToWifiButton';

/** How often a shared station tries again by itself. */
const STATION_RETRY_MS = 15_000;

export const SignOutUnconfirmedNotice: React.FC = () => {
  const signOutUnconfirmed = useAuthStore((s) => s.signOutUnconfirmed);
  const retrySignOut = useAuthStore((s) => s.retrySignOut);
  const [retrying, setRetrying] = useState(false);

  const atStation = isStationDevice();

  const handleRetry = useCallback(async () => {
    setRetrying(true);
    try {
      await retrySignOut();
      // The page load every confirmed sign-out ends with, put off until now.
      if (!useAuthStore.getState().signOutUnconfirmed) loadPage(signedOutPath());
    } finally {
      setRetrying(false);
    }
  }, [retrySignOut]);

  useEffect(() => {
    if (!signOutUnconfirmed || !atStation || retrying) return undefined;
    const timer = setTimeout(() => void handleRetry(), STATION_RETRY_MS);
    return () => clearTimeout(timer);
  }, [signOutUnconfirmed, atStation, retrying, handleRetry]);

  if (!signOutUnconfirmed) return null;

  return (
    <div className="surface-opaque fixed inset-0 z-[100] flex items-center justify-center overflow-y-auto p-4">
      <div
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="sign-out-unconfirmed-title"
        aria-describedby="sign-out-unconfirmed-body"
        className="modal-panel modal-panel-scroll max-w-md p-6 text-center"
      >
        <ShieldAlert className="mx-auto mb-3 h-10 w-10 text-red-700 dark:text-red-400" aria-hidden="true" />
        <h1 id="sign-out-unconfirmed-title" className="text-theme-text-primary mb-2 text-lg font-semibold">
          Sign-out could not be confirmed
        </h1>
        <div id="sign-out-unconfirmed-body" className="text-theme-text-secondary space-y-2 text-sm">
          {atStation ? (
            <p>
              This station lost its connection before The Logbook could confirm you were signed out. It keeps trying by
              itself, and nothing can be opened here until it succeeds. You can also end this session from your phone.
            </p>
          ) : (
            <>
              <p>
                The server did not confirm that your session ended, so it may still be usable from this browser. Close
                every window of this browser now, especially on a shared computer.
              </p>
              <p>If the connection is back, try signing out again.</p>
            </>
          )}
        </div>
        <button
          type="button"
          onClick={() => void handleRetry()}
          disabled={retrying}
          className="btn-primary mt-5 w-full"
        >
          {retrying ? 'Trying…' : 'Try signing out again'}
        </button>
        {atStation && (
          <div className="mt-3">
            <ConnectToWifiButton />
          </div>
        )}
      </div>
    </div>
  );
};

export default SignOutUnconfirmedNotice;
