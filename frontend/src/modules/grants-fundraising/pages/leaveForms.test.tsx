/**
 * Nothing drafts the three full-page grants forms, so leaving one by its own
 * Cancel or back control asks before discarding what was entered, and an
 * untouched form closes at once.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router';

vi.mock('@/hooks/useTimezone', () => ({ useTimezone: () => 'UTC' }));
vi.mock('../../../hooks/useTimezone', () => ({ useTimezone: () => 'UTC' }));
vi.mock('react-hot-toast', () => ({ default: { error: vi.fn(), success: vi.fn() } }));
vi.mock('@/services/api', () => ({ userService: { getUsers: () => Promise.resolve([]) } }));

const mockGetApplication = vi.fn();
const mockUpdateApplication = vi.fn();
vi.mock('../services/api', () => ({
  grantsService: {
    listOpportunities: () => Promise.resolve([]),
    getApplication: (...args: unknown[]) => mockGetApplication(...args) as unknown,
    updateApplication: (...args: unknown[]) => mockUpdateApplication(...args) as unknown,
  },
  fundraisingService: {
    listDonors: () => Promise.resolve([]),
    listCampaigns: () => Promise.resolve([]),
    listPledges: () => Promise.resolve([]),
  },
}));

import { ConfirmProvider } from '../../../contexts/ConfirmContext';
import DonationFormPage from './DonationFormPage';
import GrantApplicationFormPage from './GrantApplicationFormPage';
import GrantOpportunityFormPage from './GrantOpportunityFormPage';

const renderAt = (path: string) =>
  render(
    <MemoryRouter initialEntries={[path]}>
      <ConfirmProvider>
        <Routes>
          <Route path="/grants/donations/new" element={<DonationFormPage />} />
          <Route path="/grants/opportunities/new" element={<GrantOpportunityFormPage />} />
          <Route path="/grants/applications/new" element={<GrantApplicationFormPage />} />
          <Route path="/grants/applications/:id/edit" element={<GrantApplicationFormPage />} />
          <Route path="*" element={<div>the list</div>} />
        </Routes>
      </ConfirmProvider>
    </MemoryRouter>
  );

describe.each([
  ['a donation', '/grants/donations/new', /^Amount/, '25'],
  ['an opportunity', '/grants/opportunities/new', /^Program name/, 'AFG'],
  ['an application', '/grants/applications/new', /^Grant Program Name/, 'AFG'],
])('leaving %s form', (_name, path, label, typed) => {
  it('asks once something was entered, and keeps it on "Keep editing"', async () => {
    const user = userEvent.setup();
    renderAt(path);
    const field = await screen.findByLabelText(label);
    await user.type(field, typed);

    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    const dialog = await screen.findByRole('dialog', { name: 'Discard your changes?' });
    await user.click(within(dialog).getByRole('button', { name: 'Keep editing' }));
    expect(screen.getByLabelText(label)).toBe(field);

    await user.click(screen.getByRole('button', { name: /^Back to/ }));
    await user.click(await screen.findByRole('button', { name: 'Discard changes' }));
    expect(await screen.findByText('the list')).toBeInTheDocument();
  });

  it('asks before the Home crumb discards what was entered', async () => {
    const user = userEvent.setup();
    renderAt(path);
    const field = await screen.findByLabelText(label);
    await user.type(field, typed);

    await user.click(screen.getByRole('link', { name: 'Home' }));
    const dialog = await screen.findByRole('dialog', { name: 'Discard unsaved changes?' });
    await user.click(within(dialog).getByRole('button', { name: 'Stay here' }));
    expect(screen.getByLabelText(label)).toBe(field);

    await user.click(screen.getByRole('link', { name: 'Home' }));
    await user.click(await screen.findByRole('button', { name: 'Discard changes' }));
    expect(await screen.findByText('the list')).toBeInTheDocument();
  });

  it('closes an untouched form at once', async () => {
    const user = userEvent.setup();
    renderAt(path);
    await screen.findByLabelText(label);

    await user.click(screen.getByRole('button', { name: 'Cancel' }));

    expect(await screen.findByText('the list')).toBeInTheDocument();
  });
});

describe('an application saved except for one field', () => {
  beforeEach(() => {
    mockGetApplication.mockReset();
    mockUpdateApplication.mockReset();
    mockGetApplication.mockResolvedValue({
      id: 'app-1',
      grantProgramName: 'AFG',
      grantAgency: 'FEMA',
      opportunityId: null,
      applicationStatus: 'preparing',
      allowedNextStatuses: ['internal_review'],
      priority: 'medium',
      matchSource: 'County',
      budgetSummary: null,
      keyContacts: null,
    });
  });

  it('offers the statuses the grant can move to from its new one', async () => {
    mockUpdateApplication.mockRejectedValueOnce({
      response: { status: 422, data: { detail: [{ field: 'matchSource', message: 'Value is too long.' }] } },
    });
    mockUpdateApplication.mockResolvedValueOnce({
      id: 'app-1',
      applicationStatus: 'internal_review',
      allowedNextStatuses: ['submitted'],
    });
    const user = userEvent.setup();
    renderAt('/grants/applications/app-1/edit');
    const status = await screen.findByLabelText('Application Status');
    await user.selectOptions(status, 'internal_review');
    await user.click(screen.getByRole('button', { name: 'Save Changes' }));

    await waitFor(() => expect(mockUpdateApplication).toHaveBeenCalledTimes(2));
    await waitFor(() =>
      expect(Array.from((status as HTMLSelectElement).options, (o) => o.value)).toEqual([
        'internal_review',
        'submitted',
      ])
    );
  });
});
