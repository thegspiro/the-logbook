import React, { useLayoutEffect, useRef } from 'react';
import { Wifi } from 'lucide-react';
import { CAPTIVE_PORTAL_CHECK_URL } from '../../../constants/config';

/** What a network's sign-in page needs. Never allow-top-navigation, nor escaping the sandbox. */
const PORTAL_SANDBOX = 'allow-forms allow-modals allow-popups allow-same-origin allow-scripts';

/**
 * Opens the sign-in page of a Wi-Fi network that has one, as many guest
 * networks do. A station has no address bar to reach it with, nor a Back or
 * close button to return with.
 *
 * So it opens over this page rather than in place of it. The page underneath
 * keeps checking for the connection, takes this button away when it returns,
 * and that closes the network's page. A plain http address on purpose: a
 * portal can only answer in place of an unencrypted page.
 *
 * It is opened from a sandboxed frame. A page this one opens could otherwise
 * send the station to a copy of its sign-in code, and cutting the link between
 * the two (`noopener`) would also take away the right to close it. The sandbox
 * follows the page it opens, and lets it move nothing but itself.
 */
export const ConnectToWifiButton: React.FC = () => {
  const frame = useRef<HTMLIFrameElement>(null);
  const portal = useRef<Window | null>(null);

  // A layout effect: once the frame has left the page, closing is refused.
  useLayoutEffect(() => () => portal.current?.close(), []);

  const openPortal = () => {
    portal.current?.close();
    portal.current = frame.current?.contentWindow?.open(CAPTIVE_PORTAL_CHECK_URL, '_blank') ?? null;
  };

  return (
    <>
      <iframe ref={frame} sandbox={PORTAL_SANDBOX} title="Wi-Fi sign-in opener" className="hidden" />
      <button
        type="button"
        onClick={openPortal}
        className="btn-secondary inline-flex min-h-14 items-center justify-center gap-2 px-6 text-lg font-semibold"
      >
        <Wifi className="h-5 w-5" aria-hidden="true" />
        Connect to Wi-Fi
      </button>
    </>
  );
};
