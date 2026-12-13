/**
 * A compliance task added by mistake can be deleted from the grant's
 * Compliance tab, behind a confirmation. The endpoint existed with no button.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router';
import { ConfirmProvider } from '@/contexts/ConfirmContext';

vi.mock('../../../hooks/useTimezone', () => ({ useTimezone: () => 'America/Los_Angeles' }));
vi.mock('../../../stores/authStore', () => ({
  useAuthStore: (selector: (s: { checkPermission: (p: string) => boolean }) => unknown) =>
    selector({ checkPermission: () => true }),
}));

const updateComplianceTask = vi.fn();
const deleteComplianceTask = vi.fn();
vi.mock('../store/grantsStore', () => ({
  useGrantsStore: () => ({
    currentApplication: {
      id: 'app-1',
      grantProgramName: 'AFG',
      grantAgency: 'FEMA',
      applicationStatus: 'active',
      amountRequested: '1000',
      amountAwarded: '1000',
      matchAmount: null,
      priority: 'medium',
      budgetItems: [],
      expenditures: [],
      complianceTasks: [
        {
          id: 'task-1',
          applicationId: 'app-1',
          taskType: 'progress_update',
          title: 'Quarterly report',
          description: null,
          dueDate: '2026-04-01',
          completedDate: null,
          status: 'pending',
          priority: 'medium',
          assignedTo: null,
        },
      ],
      grantNotes: [],
    },
    isLoading: false,
    error: null,
    fetchApplication: () => Promise.resolve(),
    addBudgetItem: vi.fn(),
    addExpenditure: vi.fn(),
    addComplianceTask: vi.fn(),
    updateComplianceTask,
    deleteComplianceTask,
    addGrantNote: vi.fn(),
  }),
}));

import GrantDetailPage from './GrantDetailPage';

function renderPage() {
  render(
    <ConfirmProvider>
      <MemoryRouter initialEntries={['/grants/applications/app-1']}>
        <Routes>
          <Route path="/grants/applications/:id" element={<GrantDetailPage />} />
        </Routes>
      </MemoryRouter>
    </ConfirmProvider>
  );
}

describe('GrantDetailPage delete compliance task', () => {
  beforeEach(() => {
    deleteComplianceTask.mockReset();
    deleteComplianceTask.mockResolvedValue(undefined);
    updateComplianceTask.mockReset();
  });

  it('deletes the task once the officer confirms', async () => {
    const user = userEvent.setup();
    renderPage();

    await user.click(screen.getByRole('button', { name: /Compliance & Follow-Up/ }));
    await user.click(screen.getByRole('button', { name: 'Delete compliance task Quarterly report' }));
    await user.click(await screen.findByRole('button', { name: 'Delete task' }));

    await waitFor(() => expect(deleteComplianceTask).toHaveBeenCalledWith('app-1', 'task-1'));
  });

  it('keeps the task when the officer backs out', async () => {
    const user = userEvent.setup();
    renderPage();

    await user.click(screen.getByRole('button', { name: /Compliance & Follow-Up/ }));
    await user.click(screen.getByRole('button', { name: 'Delete compliance task Quarterly report' }));
    await user.click(await screen.findByRole('button', { name: 'Keep it' }));

    expect(deleteComplianceTask).not.toHaveBeenCalled();
  });
});
