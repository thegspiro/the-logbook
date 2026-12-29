import React, { useEffect, useRef } from 'react';
import { Wifi } from 'lucide-react';
import { CAPTIVE_PORTAL_CHECK_URL } from '../../../constants/config';

/**
 * Opens the sign-in page of a Wi-Fi network that has one, as many guest
 * networks do. A station has no address bar to reach it with, nor a Back or
 * close button to return with.
 *
 * So it opens over this page rather than in place of it. The page underneath
 * keeps checking for the connection, takes this button away when it returns,
 * and that closes the network's page. A plain http address on purpose: a
 * portal can only answer in place of an unencrypted page.
 */
export const ConnectToWifiButton: React.FC = () => {
  const portal = useRef<Window | null>(null);

  useEffect(() => () => portal.current?.close(), []);

  const openPortal = () => {
    portal.current?.close();
    // No `noopener`: without the handle nothing could close it again.
    portal.current = window.open(CAPTIVE_PORTAL_CHECK_URL, '_blank');
  };

  return (
    <button
      type="button"
      onClick={openPortal}
      className="btn-secondary inline-flex min-h-14 items-center justify-center gap-2 px-6 text-lg font-semibold"
    >
      <Wifi className="h-5 w-5" aria-hidden="true" />
      Connect to Wi-Fi
    </button>
  );
};
