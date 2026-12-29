/**
 * App review B14 pass 8: an application linked to a retired opportunity. The
 * picker lists active opportunities only, so it showed "-- None --" while the
 * form kept the link and saved it back; and since "-- None --" already read
 * as chosen, picking it changed nothing and the link could not be taken off.
 * The linked opportunity is now fetched and listed, marked retired.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router';
import type { GrantOpportunity } from '../types';

const { getApplication, updateApplication, listOpportunities, getOpportunity } = vi.hoisted(() => ({
  getApplication: vi.fn(),
  updateApplication: vi.fn(),
  listOpportunities: vi.fn(),
  getOpportunity: vi.fn(),
}));

vi.mock('../services/api', () => ({
  grantsService: {
    listOpportunities: (...a: unknown[]) => listOpportunities(...a) as unknown,
    getOpportunity: (...a: unknown[]) => getOpportunity(...a) as unknown,
    getApplication: (...a: unknown[]) => getApplication(...a) as unknown,
    updateApplication: (...a: unknown[]) => updateApplication(...a) as unknown,
    createApplication: vi.fn(),
  },
}));
vi.mock('react-hot-toast', () => ({ default: { error: vi.fn(), success: vi.fn() } }));
// The Assigned To picker loads the roster; these tests are not about it.
vi.mock('@/services/api', () => ({ userService: { getUsers: () => Promise.resolve([]) } }));

import { ConfirmProvider } from '../../../contexts/ConfirmContext';
import GrantApplicationFormPage from './GrantApplicationFormPage';

const opportunity = (id: string, name: string, isActive: boolean): GrantOpportunity =>
  ({ id, name, agency: 'FEMA', isActive }) as unknown as GrantOpportunity;

describe('GrantApplicationFormPage — a retired linked opportunity', () => {
  beforeEach(() => {
    for (const fn of [getApplication, updateApplication, listOpportunities, getOpportunity]) fn.mockReset();
    getApplication.mockResolvedValue({
      id: 'app-1',
      grantProgramName: 'AFG',
      grantAgency: 'FEMA',
      opportunityId: 'opp-old',
      applicationStatus: 'preparing',
      allowedNextStatuses: [],
      priority: 'medium',
    });
    listOpportunities.mockResolvedValue([opportunity('opp-new', 'SAFER', true)]);
    getOpportunity.mockResolvedValue(opportunity('opp-old', 'Old Hose Fund', false));
    updateApplication.mockResolvedValue({ id: 'app-1' });
  });

  const renderEdit = () =>
    render(
      <MemoryRouter initialEntries={['/grants/applications/app-1/edit']}>
        <ConfirmProvider>
          <Routes>
            <Route path="/grants/applications/:id/edit" element={<GrantApplicationFormPage />} />
            <Route path="/grants/applications/:id" element={<p>Detail</p>} />
          </Routes>
        </ConfirmProvider>
      </MemoryRouter>
    );

  it('lists the linked opportunity, marked retired', async () => {
    renderEdit();

    const select = await screen.findByLabelText(/grant opportunity/i);
    await waitFor(() => expect(select).toHaveDisplayValue('Old Hose Fund (FEMA) — retired'));
    expect(select).toHaveValue('opp-old');
    expect(getOpportunity).toHaveBeenCalledWith('opp-old');
  });

  it('can take the link off', async () => {
    const user = userEvent.setup();
    renderEdit();

    const select = await screen.findByLabelText(/grant opportunity/i);
    await waitFor(() => expect(select).toHaveValue('opp-old'));
    await user.selectOptions(select, '');
    await user.click(screen.getByRole('button', { name: 'Save Changes' }));

    await waitFor(() => expect(updateApplication).toHaveBeenCalledTimes(1));
    expect(updateApplication.mock.calls[0]?.[1]).toMatchObject({ opportunityId: null });
  });
});
