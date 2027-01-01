import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router';

const mockListPeople = vi.fn();
const mockListServing = vi.fn();
const mockCreateFromMember = vi.fn();
const mockCan = vi.fn();

vi.mock('../services/api', () => ({
  historyService: {
    listPeople: (...args: unknown[]) => mockListPeople(...args) as unknown,
    listServingMembers: (...args: unknown[]) => mockListServing(...args) as unknown,
    createFromMember: (...args: unknown[]) => mockCreateFromMember(...args) as unknown,
    listTitles: vi.fn(() => Promise.resolve([])),
  },
}));
vi.mock('../../../stores/authStore', () => ({
  useAuthStore: () => ({ checkPermission: (permission: string) => mockCan(permission) as boolean }),
}));
vi.mock('react-hot-toast', () => ({ default: { success: vi.fn(), error: vi.fn() } }));

import HistoryPeoplePage from './HistoryPeoplePage';

const renderAt = (address: string) =>
  render(
    <MemoryRouter initialEntries={[address]}>
      <Routes>
        <Route path="/history/people" element={<HistoryPeoplePage />} />
        <Route path="/history/people/:id" element={<p>The new record</p>} />
      </Routes>
    </MemoryRouter>
  );

describe('who is listed on the member records page', () => {
  beforeEach(() => {
    mockListPeople.mockReset();
    mockListPeople.mockResolvedValue({ items: [], total: 0 });
    mockListServing.mockReset();
    mockListServing.mockResolvedValue({
      items: [
        {
          user_id: 'u1',
          name: 'Rosa Whitfield',
          positions: ['Fire Chief'],
          person_id: 'p1',
          publication_level: 'draft',
          service_years: '2001–',
        },
        {
          user_id: 'u2',
          name: 'Miles Okafor',
          positions: [],
          person_id: null,
          publication_level: null,
          service_years: null,
        },
      ],
      total: 2,
    });
    mockCreateFromMember.mockReset();
    mockCreateFromMember.mockResolvedValue({ id: 'p2' });
    mockCan.mockReset();
    mockCan.mockImplementation((permission: string) => permission === 'history.manage');
  });

  it('starts a record for a serving member and opens it', async () => {
    renderAt('/history/people?show=serving');
    expect(await screen.findByRole('link', { name: 'Rosa Whitfield' })).toHaveAttribute('href', '/history/people/p1');
    expect(screen.queryByRole('button', { name: 'Start record for Rosa Whitfield' })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Start record for Miles Okafor' }));
    expect(mockCreateFromMember).toHaveBeenCalledWith('u2');
    expect(await screen.findByText('The new record')).toBeInTheDocument();
    expect(mockListPeople).not.toHaveBeenCalled();
  });

  it('leaves serving members out of Past members', async () => {
    renderAt('/history/people?show=past');
    await waitFor(() => expect(mockListPeople).toHaveBeenCalledWith(expect.objectContaining({ serving: false })));
  });

  it("offers the roster only to the archive's keepers", async () => {
    mockCan.mockReturnValue(false);
    renderAt('/history/people?show=serving');
    await waitFor(() => expect(mockListPeople).toHaveBeenCalled());
    expect(screen.queryByRole('navigation', { name: 'Which members' })).not.toBeInTheDocument();
    expect(mockListServing).not.toHaveBeenCalled();
  });
});
