import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

const retrySignOut = vi.fn();
const loadPage = vi.fn();
let signOutUnconfirmed = false;

vi.mock('../stores/authStore', () => ({
  useAuthStore: Object.assign(
    (selector: (state: { signOutUnconfirmed: boolean; retrySignOut: () => Promise<void> }) => unknown) =>
      selector({ signOutUnconfirmed, retrySignOut: () => retrySignOut() as Promise<void> }),
    { getState: () => ({ signOutUnconfirmed }) }
  ),
}));
vi.mock('../utils/browserNavigation', () => ({
  loadPage: (path: string) => loadPage(path) as unknown,
}));

import { SignOutUnconfirmedNotice } from './SignOutUnconfirmedNotice';

describe('SignOutUnconfirmedNotice', () => {
  beforeEach(() => {
    retrySignOut.mockReset();
    retrySignOut.mockResolvedValue(undefined);
    loadPage.mockReset();
    signOutUnconfirmed = false;
  });

  it('renders nothing after a confirmed sign-out', () => {
    const { container } = render(<SignOutUnconfirmedNotice />);
    expect(container).toBeEmptyDOMElement();
  });

  it('tells the member to close the browser, with no way to dismiss it', () => {
    signOutUnconfirmed = true;
    render(<SignOutUnconfirmedNotice />);

    expect(screen.getByRole('alertdialog', { name: 'Sign-out could not be confirmed' })).toBeInTheDocument();
    expect(screen.getByText(/Close every window of this browser now/)).toBeInTheDocument();
    expect(screen.getAllByRole('button')).toHaveLength(1);
  });

  it('asks the server again on Try signing out again', async () => {
    signOutUnconfirmed = true;
    render(<SignOutUnconfirmedNotice />);

    await userEvent.click(screen.getByRole('button', { name: 'Try signing out again' }));

    expect(retrySignOut).toHaveBeenCalledTimes(1);
    // Still unconfirmed, so the notice has to stay.
    expect(loadPage).not.toHaveBeenCalled();
  });

  it('loads the sign-in page afresh once the sign-out is confirmed', async () => {
    signOutUnconfirmed = true;
    retrySignOut.mockImplementation(() => {
      signOutUnconfirmed = false;
      return Promise.resolve();
    });
    render(<SignOutUnconfirmedNotice />);

    await userEvent.click(screen.getByRole('button', { name: 'Try signing out again' }));

    expect(loadPage).toHaveBeenCalledWith('/login');
  });

  it('tries again by itself at a shared station, and returns to its code', async () => {
    vi.useFakeTimers();
    localStorage.setItem('station_device', '1');
    try {
      signOutUnconfirmed = true;
      retrySignOut.mockImplementation(() => {
        signOutUnconfirmed = false;
        return Promise.resolve();
      });
      render(<SignOutUnconfirmedNotice />);
      expect(screen.getByRole('button', { name: 'Connect to Wi-Fi' })).toBeInTheDocument();
      await act(() => vi.advanceTimersByTimeAsync(15_000));
      expect(retrySignOut).toHaveBeenCalledTimes(1);
      expect(loadPage).toHaveBeenCalledWith('/station');
    } finally {
      localStorage.removeItem('station_device');
      vi.useRealTimers();
    }
  });
});
