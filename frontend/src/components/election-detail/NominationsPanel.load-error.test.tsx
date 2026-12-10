/**
 * ELEC2-46 — a failed load of the nominations panel read "No nominations
 * yet." under a form whose nominee list held only "Myself": a member could not
 * tell a failure from an empty slate, and could nominate no one else.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

const mockGetCandidates = vi.fn();
const mockGetUsers = vi.fn();
vi.mock('../../services/api', () => ({
  electionService: {
    getCandidates: (...a: unknown[]) => mockGetCandidates(...a) as unknown,
    createNomination: vi.fn(),
    declineNomination: vi.fn(),
    acceptNomination: vi.fn(),
  },
  userService: {
    getUsers: (...a: unknown[]) => mockGetUsers(...a) as unknown,
  },
}));

vi.mock('../../contexts/ConfirmContext', () => ({
  useConfirm: () => ({ confirm: vi.fn() }),
}));

vi.mock('../../hooks/useTimezone', () => ({ useTimezone: () => 'UTC' }));

vi.mock('react-hot-toast', () => ({
  default: { success: vi.fn(), error: vi.fn() },
}));

import NominationsPanel from './NominationsPanel';
import type { Election } from '../../types/election';

const election = {
  id: 'el1',
  title: 'Annual Officer Election',
  status: 'nominations',
  positions: ['Chief'],
} as unknown as Election;

const renderPanel = () =>
  render(<NominationsPanel electionId="el1" election={election} currentUserId="user-me" nominationsOpen />);

describe('NominationsPanel load failure', () => {
  beforeEach(() => {
    mockGetCandidates.mockReset();
    mockGetUsers.mockReset();
    mockGetUsers.mockResolvedValue([]);
  });

  it('says the load failed instead of showing an empty slate', async () => {
    mockGetCandidates.mockRejectedValue(new Error('Network Error'));

    renderPanel();

    expect(await screen.findByRole('alert')).toHaveTextContent(/couldn.t load the nominations/i);
    expect(screen.queryByText('No nominations yet.')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Nominate' })).not.toBeInTheDocument();
  });

  it('loads the panel when Try again succeeds', async () => {
    mockGetCandidates.mockRejectedValueOnce(new Error('Network Error')).mockResolvedValue([]);

    renderPanel();
    await userEvent.click(await screen.findByRole('button', { name: 'Try again' }));

    expect(await screen.findByText('No nominations yet.')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Nominate' })).toBeInTheDocument();
  });

  it('shows an empty slate when the load succeeds with no nominations', async () => {
    mockGetCandidates.mockResolvedValue([]);

    renderPanel();

    expect(await screen.findByText('No nominations yet.')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });
});
