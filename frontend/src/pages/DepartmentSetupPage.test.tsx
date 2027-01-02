/**
 * Department Setup (workflow review W06).
 *
 * W06-5: every review step's button read only "Mark as reviewed", so a
 * screen reader listing the page's buttons heard the same words twice with no
 * clue which step each confirmed.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithRouter } from '../test/utils';
import { organizationService } from '../services/api';
import type { SetupChecklistItem } from '../services/api';
import DepartmentSetupPage from './DepartmentSetupPage';

vi.mock('../services/api', () => ({
  organizationService: {
    getSetupChecklist: vi.fn(),
    acknowledgeSetupChecklistItem: vi.fn(),
  },
}));

const reviewItem = (key: string, title: string, is_complete: boolean): SetupChecklistItem => ({
  key,
  title,
  description: `${title} description`,
  path: '/settings',
  category: 'essential',
  is_complete,
  count: 0,
  required: true,
  kind: 'review',
});

beforeEach(() => {
  vi.mocked(organizationService.getSetupChecklist).mockReset();
  vi.mocked(organizationService.getSetupChecklist).mockResolvedValue({
    items: [
      reviewItem('organization_settings', 'Review Organization Settings', false),
      reviewItem('modules', 'Review Enabled Modules', true),
    ],
    completed_count: 1,
    total_count: 2,
  } as never);
});

describe('DepartmentSetupPage', () => {
  it('names each review button after its step', async () => {
    renderWithRouter(<DepartmentSetupPage />);

    expect(
      await screen.findByRole('button', { name: 'Mark Review Organization Settings as reviewed' })
    ).toHaveTextContent('Mark as reviewed');
    expect(screen.getByRole('button', { name: 'Mark Review Enabled Modules as not reviewed' })).toHaveTextContent(
      'Mark as not reviewed'
    );
  });

  it('says the checklist could not be loaded instead of showing no steps', async () => {
    vi.mocked(organizationService.getSetupChecklist).mockReset();
    vi.mocked(organizationService.getSetupChecklist).mockRejectedValue(new Error('down'));
    renderWithRouter(<DepartmentSetupPage />);

    expect(await screen.findByRole('alert')).toHaveTextContent('The setup checklist could not be loaded.');
    expect(screen.queryByText('Setup Progress')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument();
  });

  it('keeps the steps on screen while one is being marked', async () => {
    vi.mocked(organizationService.acknowledgeSetupChecklistItem).mockResolvedValue(undefined as never);
    const user = userEvent.setup();
    renderWithRouter(<DepartmentSetupPage />);
    const mark = await screen.findByRole('button', { name: 'Mark Review Organization Settings as reviewed' });
    vi.mocked(organizationService.getSetupChecklist).mockReturnValue(new Promise(() => {}));

    await user.click(mark);

    await waitFor(() => expect(organizationService.getSetupChecklist).toHaveBeenCalledTimes(2));
    expect(screen.getByText('Review Enabled Modules')).toBeInTheDocument();
  });

  it('links to the paper checklist', async () => {
    renderWithRouter(<DepartmentSetupPage />);

    expect(await screen.findByRole('link', { name: 'Paper checklist (PDF)' })).toHaveAttribute(
      'href',
      '/department-setup-checklist.pdf'
    );
  });
});
