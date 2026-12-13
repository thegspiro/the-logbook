/**
 * The Ranks & Positions step reads the signed-in System Owner: the rank editor
 * offers its reorder arrows only with `settings.manage`, the "Your rank" picker
 * edits the owner's own profile, and the tier ladder notes which stage the
 * owner sits on. Only the account step loaded that account, so reopening this
 * step in a new tab or after a reload left the store empty and all three
 * silently disappeared.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router';

vi.mock('../services/api-client', () => ({
  apiClient: { savePositionsConfig: vi.fn() },
}));

vi.mock('../components', async () => {
  const actual = await vi.importActual<typeof import('../components')>('../components');
  return { ...actual, RankLadderSection: () => null, MembershipLadderSection: () => null };
});

import RoleSetup from './RoleSetup';
import { useAuthStore } from '../../../stores/authStore';
import { ThemeProvider } from '../../../contexts/ThemeContext';

const loadUser = vi.fn();

const renderStep = () =>
  render(
    <ThemeProvider>
      <MemoryRouter>
        <RoleSetup />
      </MemoryRouter>
    </ThemeProvider>
  );

describe('RoleSetup and the signed-in owner', () => {
  beforeEach(() => {
    loadUser.mockReset();
    loadUser.mockResolvedValue(undefined);
  });

  it('loads the owner when the step opens without one in the store', async () => {
    useAuthStore.setState({ user: null, loadUser });
    renderStep();
    await waitFor(() => expect(loadUser).toHaveBeenCalledTimes(1));
  });

  it('does not reload an owner the store already holds', () => {
    useAuthStore.setState({ user: { id: 'u1' } as never, loadUser });
    renderStep();
    expect(loadUser).not.toHaveBeenCalled();
  });
});
