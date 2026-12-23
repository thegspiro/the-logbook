/**
 * useInventoryWebSocket
 *
 * Connects to the inventory WebSocket endpoint and triggers a callback
 * whenever an inventory change event is received.  Handles auto-reconnect
 * with exponential backoff, cookie-based auth, and graceful cleanup.
 *
 * Authentication: The browser sends httpOnly cookies during the WebSocket
 * handshake automatically. No tokens are placed in the URL.
 */

import { useEffect, useRef } from 'react';

export interface InventoryEvent {
  type: 'inventory_changed';
  action: string;
  data: Record<string, unknown>;
}

/** Failed first connections before giving up: about two minutes, longer than a restart. */
const MAX_FIRST_CONNECT_RETRIES = 8;

interface UseInventoryWebSocketOptions {
  /** Called when an inventory change event arrives */
  onEvent: (event: InventoryEvent) => void;
  /** Set to false to disable the connection (e.g. when the tab is hidden) */
  enabled?: boolean;
}

export function useInventoryWebSocket({ onEvent, enabled = true }: UseInventoryWebSocketOptions) {
  const onEventRef = useRef(onEvent);

  // Keep the latest callback without re-opening the connection
  useEffect(() => {
    onEventRef.current = onEvent;
  }, [onEvent]);

  useEffect(() => {
    if (!enabled) return undefined;

    // Everything below belongs to this run of the effect. A socket from an
    // earlier run closes asynchronously, after a re-enable has opened the next
    // one, so its handlers must not touch shared state.
    let disposed = false;
    let retries = 0;
    let everOpened = false;
    let socket: WebSocket | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const scheduleReconnect = () => {
      if (disposed) return;
      const delay = Math.min(1000 * 2 ** retries, 30000);
      retries += 1;
      timer = setTimeout(connect, delay);
    };

    function connect() {
      if (disposed) return;
      // Build WebSocket URL — httpOnly cookies are sent automatically
      // during the handshake (no token in the URL).
      const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const url = `${protocol}//${window.location.host}/api/v1/inventory/ws`;

      try {
        const ws = new WebSocket(url);
        socket = ws;

        ws.onopen = () => {
          everOpened = true;
          retries = 0; // Reset backoff on successful connection
        };

        ws.onmessage = (event) => {
          try {
            const data = JSON.parse(event.data as string) as InventoryEvent;
            if (data.type === 'inventory_changed') {
              onEventRef.current(data);
            }
          } catch {
            // Ignore malformed messages
          }
        };

        ws.onclose = (event) => {
          if (socket === ws) socket = null;
          if (disposed) return;
          // Don't reconnect if intentionally closed (code 1000) or auth failed.
          if (event.code === 1000 || event.code === 4001 || event.code === 4003) return;
          // 1006 before any open is either the server refusing the upgrade
          // (HTTP 403, for a disallowed origin) or a server that is still
          // starting, and the browser does not say which. So it is retried
          // for a while, not forever. Once a connection has opened, a drop
          // is always worth reconnecting.
          if (event.code === 1006 && !everOpened && retries >= MAX_FIRST_CONNECT_RETRIES) return;
          scheduleReconnect();
        };

        ws.onerror = () => {
          // onclose will fire after this — reconnect is handled there
        };
      } catch {
        scheduleReconnect();
      }
    }

    connect();

    return () => {
      disposed = true;
      clearTimeout(timer);
      socket?.close(1000);
      socket = null;
    };
  }, [enabled]);
}
