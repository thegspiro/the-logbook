/**
 * Waiver Management says why training waivers are missing (owner decision,
 * 2026-11-30). The page needs members.manage and the training waiver list
 * needs training.manage, so an officer with only the first saw an empty list
 * that read as "nobody is excused". A department that does not run Training
 * still gets the empty list with no note.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { screen } from '@testing-library/react';
import { renderWithRouter } from '../test/utils';
import { useAuthStore } from '../stores/authStore';
import type { CurrentUser } from '../types/auth';

const mockListLeaves = vi.fn();
const mockListWaivers = vi.fn();
const mockGetUsers = vi.fn();
const mockGetRequirements = vi.fn();

vi.mock('../services/api', () => ({
  memberStatusService: {
    listLeavesOfAbsence: (...args: unknown[]) => mockListLeaves(...args) as unknown,
    listTrainingWaivers: (...args: unknown[]) => mockListWaivers(...args) as unknown,
    createLeaveOfAbsence: vi.fn(),
    createTrainingWaiver: vi.fn(),
    deleteLeaveOfAbsence: vi.fn(),
    updateLeaveOfAbsence: vi.fn(),
    deleteTrainingWaiver: vi.fn(),
  },
  userService: {
    getUsers: (...args: unknown[]) => mockGetUsers(...args) as unknown,
  },
  trainingService: {
    getRequirements: (...args: unknown[]) => mockGetRequirements(...args) as unknown,
  },
}));

vi.mock('../hooks/useRanks', () => ({
  useRanks: () => ({ formatRank: (code: string | null | undefined) => code ?? '' }),
}));

vi.mock('react-hot-toast', () => ({ default: { error: vi.fn(), success: vi.fn() } }));

import { WaiverManagementPage } from './WaiverManagementPage';

const officer = (permissions: string[]): CurrentUser => ({
  id: 'u1',
  username: 'cmorgan',
  email: 'cmorgan@example.test',
  organization_id: 'org-1',
  timezone: 'UTC',
  roles: [],
  positions: [],
  rank: null,
  membership_type: null,
  permissions,
  is_active: true,
  email_verified: true,
  mfa_enabled: false,
  password_expired: false,
  must_change_password: false,
});

const httpError = (status: number, detail: string, code?: string) =>
  Object.assign(new Error(detail), { isAxiosError: true, response: { status, data: { detail, code } } });

describe('WaiverManagementPage when training waivers cannot be listed', () => {
  beforeEach(() => {
    for (const m of [mockListLeaves, mockListWaivers, mockGetUsers, mockGetRequirements]) {
      m.mockReset();
    }
    mockListLeaves.mockResolvedValue([]);
    mockListWaivers.mockResolvedValue([]);
    mockGetUsers.mockResolvedValue([]);
    mockGetRequirements.mockResolvedValue([]);
  });

  afterEach(() => {
    useAuthStore.setState({ user: null });
  });

  it('says why, and does not ask, when the officer lacks training.manage', async () => {
    useAuthStore.setState({ user: officer(['members.manage']) });
    renderWithRouter(<WaiverManagementPage />);

    expect(await screen.findByRole('status')).toHaveTextContent(
      'Training waivers are not listed: viewing them needs the Manage training permission.'
    );
    expect(screen.queryByText('No active waivers.')).not.toBeInTheDocument();
    expect(mockListWaivers).not.toHaveBeenCalled();
  });

  it('says nothing when the department does not run Training', async () => {
    useAuthStore.setState({ user: officer(['members.manage', 'training.*']) });
    mockListWaivers.mockRejectedValue(httpError(403, 'Training is switched off here.', 'LB-ORG-002'));
    renderWithRouter(<WaiverManagementPage />);

    await vi.waitFor(() => expect(mockListWaivers).toHaveBeenCalled());
    await vi.waitFor(() => expect(screen.queryByText('Loading waiver data...')).not.toBeInTheDocument());
    expect(screen.queryByText(/Training waivers (are not listed|could not be loaded)/)).not.toBeInTheDocument();
  });

  it('says the list could not be loaded on any other failure', async () => {
    useAuthStore.setState({ user: officer(['training.manage']) });
    mockListWaivers.mockRejectedValue(httpError(500, 'Server error'));
    renderWithRouter(<WaiverManagementPage />);

    expect(
      await screen.findByText('Training waivers could not be loaded. Refresh the page to try again.')
    ).toBeVisible();
  });
});
