/**
 * A setup session that expires, then a refused station save, must not cost the
 * owner the draft (PR #4984 review, Devin 4818954434).
 *
 * The 401 recovery restarted the session through `clearSession`, which also
 * deleted the whole persisted draft. A successful save rewrote it at once, so
 * nothing showed; but a save the server then refused (409) returned before
 * writing anything, leaving the browser with no draft at all -- every step's
 * progress, not only this one's -- for the next reload to find.
 *
 * Driven through the real API client, with only `fetch` stubbed.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';

vi.hoisted(() => {
  // The client reads its session when the module loads.
  sessionStorage.setItem('onboarding_session_id', 'session-old');
  sessionStorage.setItem('onboarding_csrf_token', 'csrf-old');
});

const navigate = vi.fn();
vi.mock('react-router', async (importOriginal) => ({
  ...(await importOriginal<typeof import('react-router')>()),
  useNavigate: () => navigate,
}));
vi.mock('react-hot-toast', () => ({ default: { success: vi.fn(), error: vi.fn() } }));

import StationSetup from './StationSetup';
import { useOnboardingStore } from '../store';
import { ThemeProvider } from '../../../contexts/ThemeContext';

const refusal =
  '"North" was changed elsewhere: "North" (station number 2), saved earlier in setup, shares its name or station number but not its other details.';

const north = {
  id: 'row-1',
  name: 'North',
  stationNumber: '2',
  address: '40 Oak St',
  city: '',
  state: '',
  zipCode: '',
  phone: '',
  email: '',
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

const persistedDraft = () =>
  JSON.parse(localStorage.getItem('onboarding-storage') ?? '{}') as {
    state?: { departmentName?: string; systemOwnerFirstName?: string; stations?: unknown[] };
  };

describe('Stations — a refused save after the session renewed', () => {
  beforeEach(() => {
    navigate.mockReset();
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValueOnce(json({ detail: 'Session expired' }, 401))
        .mockResolvedValueOnce(
          json({ session_id: 'session-new', expires_at: '2099-01-01T00:00:00Z', csrf_token: 'csrf-new' })
        )
        .mockResolvedValueOnce(json({ detail: refusal }, 409))
    );
    useOnboardingStore.setState({
      departmentName: 'Falls Church VFD',
      systemOwnerFirstName: 'Riley',
      stations: [north],
    });
  });

  it('shows the refusal and keeps the whole draft in the browser', async () => {
    const user = userEvent.setup();
    render(
      <ThemeProvider>
        <MemoryRouter>
          <StationSetup />
        </MemoryRouter>
      </ThemeProvider>
    );

    await user.click(screen.getByRole('button', { name: 'Continue' }));

    expect(await screen.findByText(refusal)).toBeInTheDocument();
    expect(navigate).not.toHaveBeenCalled();
    const { state } = persistedDraft();
    expect(state?.departmentName).toBe('Falls Church VFD');
    expect(state?.systemOwnerFirstName).toBe('Riley');
    expect(state?.stations).toEqual([north]);
    expect(sessionStorage.getItem('onboarding_session_id')).toBe('session-new');
  });
});
