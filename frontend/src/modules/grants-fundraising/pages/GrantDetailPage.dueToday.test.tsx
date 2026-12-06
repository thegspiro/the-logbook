/**
 * A compliance task's due date is a calendar date. The detail page read it
 * as UTC midnight against the clock, so west of UTC a task due today read
 * overdue all evening. It now counts whole days from the department's today.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router';
import { ConfirmProvider } from '@/contexts/ConfirmContext';

vi.mock('../../../hooks/useTimezone', () => ({ useTimezone: () => 'America/Los_Angeles' }));
vi.mock('../../../stores/authStore', () => ({
  useAuthStore: (selector: (s: { checkPermission: (p: string) => boolean }) => unknown) =>
    selector({ checkPermission: () => true }),
}));

const updateComplianceTask = vi.fn();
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
          dueDate: '2026-03-14',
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
    addGrantNote: vi.fn(),
  }),
}));

import GrantDetailPage from './GrantDetailPage';

describe('GrantDetailPage compliance due date', () => {
  beforeEach(() => {
    updateComplianceTask.mockReset();
    // 03:00 UTC on the 15th is still the 14th in Los Angeles: the task is due today.
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-03-15T03:00:00Z'));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('does not mark a task due today as overdue', async () => {
    const user = userEvent.setup();
    render(
      <ConfirmProvider>
        <MemoryRouter initialEntries={['/grants/applications/app-1']}>
          <Routes>
            <Route path="/grants/applications/:id" element={<GrantDetailPage />} />
          </Routes>
        </MemoryRouter>
      </ConfirmProvider>
    );

    await user.click(screen.getByRole('button', { name: /Compliance & Follow-Up/ }));

    const due = screen.getByText(/^Due: /);
    expect(due).not.toHaveClass('text-red-800');
    expect(due).toHaveClass('text-orange-800');
  });
});
