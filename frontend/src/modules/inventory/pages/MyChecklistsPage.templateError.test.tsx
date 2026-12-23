/**
 * A checklist list that failed to load read "No checklists are set up yet." and
 * offered to create one.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithRouter } from '../../../test/utils';
import { MyChecklistsPage } from './MyChecklistsPage';

const mockGetTemplates = vi.fn();

vi.mock('@/modules/inventory/services/equipmentCheckApi', () => ({
  equipmentCheckService: {
    getMyChecklists: vi.fn().mockResolvedValue([]),
    getMyChecklistHistory: vi.fn().mockResolvedValue([]),
    getEquipmentCheckTemplate: vi.fn(),
    getEquipmentCheckTemplates: (...a: unknown[]) => mockGetTemplates(...a) as unknown,
    getEquipmentCheck: vi.fn(),
  },
}));
vi.mock('../../../hooks/useTimezone', () => ({ useTimezone: () => 'UTC' }));
vi.mock('react-hot-toast', () => ({ default: { success: vi.fn(), error: vi.fn() } }));

describe('MyChecklistsPage checklist picker', () => {
  beforeEach(() => {
    mockGetTemplates.mockReset();
    mockGetTemplates.mockResolvedValue([]);
  });

  it('says the checklists did not load, and tries again', async () => {
    mockGetTemplates.mockRejectedValueOnce(new Error('Network Error'));
    const user = userEvent.setup();
    renderWithRouter(<MyChecklistsPage />);
    await user.click(await screen.findByRole('button', { name: /Unscheduled checklist/i }));

    expect(await screen.findByRole('alert')).toHaveTextContent('Network Error');
    expect(screen.queryByText('No checklists are set up yet.')).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /Try again|Retry/i }));
    expect(await screen.findByText('No checklists are set up yet.')).toBeInTheDocument();
  });
});
