/**
 * The inventory socket reconnects after a dropped connection, and an old
 * socket's late close cannot orphan the new one (app review B27, FE2-14).
 *
 * The hook reset its retry count on open, then read "1006 with no retries" as
 * a refused upgrade. A connection that opened and later dropped (a server
 * restart, a laptop waking, wi-fi changing) closes with 1006 too, so it was
 * never reconnected and the inventory screens stopped updating live until a
 * reload. Separately, every socket's onclose cleared the one shared
 * reference, so the old socket's close, which arrives after a re-enable has
 * opened a new one, dropped the new socket's reference and left it open after
 * unmount.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderHook } from '@testing-library/react';

import { useInventoryWebSocket } from './useInventoryWebSocket';

class FakeSocket {
  static all: FakeSocket[] = [];
  onopen: (() => void) | null = null;
  onclose: ((event: { code: number }) => void) | null = null;
  onmessage: ((event: { data: string }) => void) | null = null;
  onerror: (() => void) | null = null;
  closedWith: number | null = null;

  constructor(readonly url: string) {
    FakeSocket.all.push(this);
  }

  close(code: number) {
    this.closedWith = code;
  }

  open() {
    this.onopen?.();
  }

  drop(code: number) {
    this.onclose?.({ code });
  }
}

const sockets = () => FakeSocket.all;
const latest = (): FakeSocket => {
  const socket = FakeSocket.all[FakeSocket.all.length - 1];
  if (!socket) throw new Error('no socket opened');
  return socket;
};

describe('useInventoryWebSocket', () => {
  beforeEach(() => {
    FakeSocket.all = [];
    vi.useFakeTimers();
    vi.stubGlobal('WebSocket', FakeSocket);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('reconnects after an open connection drops with 1006', () => {
    renderHook(() => useInventoryWebSocket({ onEvent: vi.fn() }));
    latest().open();

    latest().drop(1006);
    vi.advanceTimersByTime(1000);

    expect(sockets()).toHaveLength(2);
  });

  it('retries a first connection made while the server is starting', () => {
    renderHook(() => useInventoryWebSocket({ onEvent: vi.fn() }));

    latest().drop(1006);
    vi.advanceTimersByTime(1000);

    expect(sockets()).toHaveLength(2);
  });

  it('gives up on a server that never accepts the connection', () => {
    renderHook(() => useInventoryWebSocket({ onEvent: vi.fn() }));

    for (let i = 0; i < 20; i += 1) {
      latest().drop(1006);
      vi.advanceTimersByTime(30_000);
    }

    expect(sockets()).toHaveLength(9);
  });

  it('does not reconnect after a deliberate close', () => {
    renderHook(() => useInventoryWebSocket({ onEvent: vi.fn() }));
    latest().open();

    latest().drop(1000);
    vi.advanceTimersByTime(60_000);

    expect(sockets()).toHaveLength(1);
  });

  it("closes the new socket on unmount even after the old one's late close", () => {
    const { rerender, unmount } = renderHook(
      ({ enabled }: { enabled: boolean }) => useInventoryWebSocket({ onEvent: vi.fn(), enabled }),
      { initialProps: { enabled: true } }
    );
    const first = latest();
    first.open();

    rerender({ enabled: false });
    rerender({ enabled: true });
    const second = latest();
    expect(second).not.toBe(first);
    second.open();

    // The browser delivers the first socket's close only now.
    first.drop(1000);
    unmount();

    expect(second.closedWith).toBe(1000);
  });

  it('delivers inventory events and ignores others', () => {
    const onEvent = vi.fn();
    renderHook(() => useInventoryWebSocket({ onEvent }));
    latest().open();

    latest().onmessage?.({ data: JSON.stringify({ type: 'inventory_changed', action: 'issued', data: {} }) });
    latest().onmessage?.({ data: JSON.stringify({ type: 'ping' }) });
    latest().onmessage?.({ data: 'not json' });

    expect(onEvent).toHaveBeenCalledTimes(1);
    expect(onEvent).toHaveBeenCalledWith({ type: 'inventory_changed', action: 'issued', data: {} });
  });
});
