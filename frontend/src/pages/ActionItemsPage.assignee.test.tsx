/**
 * W52-7: a member assigned an action item (by assignee_id) may change its
 * status and completion notes from the Action Items page; nothing else, and
 * only on their own minutes items.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithRouter } from '../test/utils';
import type { ActionItemPage, ActionItemSummary } from '../services/api';

const ME = 'user-me';

const mockGetActionItems = vi.fn();
const mockUpdateActionItem = vi.fn();
const authState = { user: { id: ME }, checkPermission: () => false };

vi.mock('../services/api', () => ({
  // Read by the Governance section strip in the page header.
  organizationService: {
    getEnabledModules: vi.fn().mockResolvedValue({ configured: false, enabled_modules: [] }),
  },
  dashboardService: {
    getActionItems: (...args: unknown[]) => mockGetActionItems(...args) as unknown,
  },
}));
vi.mock('../modules/minutes/services/api', () => ({
  minutesService: {
    updateActionItem: (...args: unknown[]) => mockUpdateActionItem(...args) as unknown,
  },
}));
vi.mock('../stores/authStore', () => ({
  useAuthStore: (selector?: (s: typeof authState) => unknown) => (selector ? selector(authState) : authState),
}));
vi.mock('../hooks/useTimezone', () => ({ useTimezone: () => 'UTC' }));

import ActionItemsPage from './ActionItemsPage';

const pageOf = (items: ActionItemSummary[]): ActionItemPage => ({
  items,
  total: items.length,
  open_total: items.length,
  overdue_total: 0,
  limit: 25,
  offset: 0,
});

const item = (overrides: Partial<ActionItemSummary>): ActionItemSummary => ({
  id: 'a1',
  source: 'minutes',
  source_id: 'm1',
  description: 'Inspect hose bed',
  status: 'pending',
  created_at: '2026-09-01T00:00:00Z',
  ...overrides,
});

describe('ActionItemsPage — an assignee updates their own item (W52-7)', () => {
  beforeEach(() => {
    mockGetActionItems.mockReset();
    mockUpdateActionItem.mockReset();
    mockGetActionItems.mockResolvedValue(
      pageOf([
        item({ id: 'mine', assignee_id: ME, description: 'Order hose' }),
        item({ id: 'theirs', assignee_id: 'someone-else', description: 'Fix door' }),
        item({ id: 'by-name', assignee_name: 'Me, typed', description: 'Sweep bay' }),
        item({ id: 'meeting', source: 'meeting', assignee_id: ME, description: 'Radio check' }),
      ])
    );
    mockUpdateActionItem.mockResolvedValue({});
  });

  it('offers the update only on minutes items assigned to the viewer by member', async () => {
    renderWithRouter(<ActionItemsPage />);

    expect(await screen.findByRole('button', { name: 'Update status of Order hose' })).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: /Update status of/ })).toHaveLength(1);
  });

  it('shows an overdue item as overdue in its editor', async () => {
    mockGetActionItems.mockResolvedValue(
      pageOf([item({ id: 'mine', assignee_id: ME, description: 'Order hose', status: 'overdue' })])
    );
    const user = userEvent.setup();
    renderWithRouter(<ActionItemsPage />);

    await user.click(await screen.findByRole('button', { name: 'Update status of Order hose' }));
    expect(screen.getByLabelText('Status')).toHaveDisplayValue('Overdue');
  });

  it('sends only the status and completion notes', async () => {
    const user = userEvent.setup();
    renderWithRouter(<ActionItemsPage />);

    await user.click(await screen.findByRole('button', { name: 'Update status of Order hose' }));
    await user.selectOptions(screen.getByLabelText('Status'), 'completed');
    await user.type(screen.getByLabelText('Completion notes'), 'Ordered two lengths');
    await user.click(screen.getByRole('button', { name: 'Save' }));

    expect(mockUpdateActionItem).toHaveBeenCalledWith('m1', 'mine', {
      status: 'completed',
      completion_notes: 'Ordered two lengths',
    });
  });

  it('clears the notes with an explicit null', async () => {
    mockGetActionItems.mockResolvedValue(
      pageOf([item({ id: 'mine', assignee_id: ME, description: 'Order hose', completion_notes: 'old note' })])
    );
    const user = userEvent.setup();
    renderWithRouter(<ActionItemsPage />);

    await user.click(await screen.findByRole('button', { name: 'Update status of Order hose' }));
    await user.clear(screen.getByLabelText('Completion notes'));
    await user.click(screen.getByRole('button', { name: 'Save' }));

    expect(mockUpdateActionItem).toHaveBeenCalledWith('m1', 'mine', {
      status: 'pending',
      completion_notes: null,
    });
  });
});

describe('ActionItemsPage — the update dialog (forms review batch 16)', () => {
  beforeEach(() => {
    mockGetActionItems.mockReset();
    mockUpdateActionItem.mockReset();
    mockGetActionItems.mockResolvedValue(
      pageOf([item({ id: 'mine', assignee_id: ME, description: 'Order hose', completion_notes: 'old note' })])
    );
    mockUpdateActionItem.mockResolvedValue({});
  });

  it('saves the status and flags the notes the server refused, on the field', async () => {
    mockUpdateActionItem.mockRejectedValueOnce({
      response: { status: 422, data: { detail: [{ field: 'completion_notes', message: 'Value is too long.' }] } },
    });
    const user = userEvent.setup();
    renderWithRouter(<ActionItemsPage />);

    await user.click(await screen.findByRole('button', { name: 'Update status of Order hose' }));
    await user.selectOptions(screen.getByLabelText('Status'), 'completed');
    await user.type(screen.getByLabelText('Completion notes'), ' more');
    await user.click(screen.getByRole('button', { name: 'Save' }));

    const notes = await screen.findByLabelText('Completion notes');
    await waitFor(() => expect(notes).toHaveAccessibleDescription('Completion notes is too long.'));
    expect(notes).toHaveAttribute('aria-invalid', 'true');
    expect(notes).toHaveValue('old note more');
    expect(mockUpdateActionItem).toHaveBeenLastCalledWith('m1', 'mine', { status: 'completed' });
    expect(screen.queryByText(/completion_notes/)).not.toBeInTheDocument();
  });

  it('asks before Cancel discards a changed status', async () => {
    const user = userEvent.setup();
    renderWithRouter(<ActionItemsPage />);

    await user.click(await screen.findByRole('button', { name: 'Update status of Order hose' }));
    await user.selectOptions(screen.getByLabelText('Status'), 'completed');
    await user.click(screen.getByRole('button', { name: 'Cancel' }));

    await user.click(await screen.findByRole('button', { name: 'Keep editing' }));
    expect(screen.getByLabelText('Status')).toHaveValue('completed');
  });
});
