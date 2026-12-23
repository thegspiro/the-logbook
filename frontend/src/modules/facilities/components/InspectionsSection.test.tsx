import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderWithRouter } from '../../../test/utils';

const getInspectionsPage = vi.fn();

vi.mock('../../../services/api', () => ({
  facilitiesService: {
    getInspectionsPage: (...args: unknown[]) => getInspectionsPage(...args) as unknown,
    createInspection: vi.fn(),
    updateInspection: vi.fn(),
    deleteInspection: vi.fn(),
  },
}));

vi.mock('react-hot-toast', () => ({ default: { success: vi.fn(), error: vi.fn() } }));

import InspectionsSection from './InspectionsSection';

const inspection = {
  id: 'insp-1',
  facilityId: 'facility-1',
  title: 'Annual sprinkler test',
  inspectionType: 'fire',
  inspectionDate: '2026-07-17',
  passed: true,
  createdAt: '2026-07-17T00:00:00Z',
  updatedAt: '2026-07-17T00:00:00Z',
};

// POST /facilities/inspections accepts facilities.create, .edit or .manage;
// PATCH accepts only .edit or .manage.
describe('InspectionsSection actions by grant', () => {
  beforeEach(() => {
    getInspectionsPage.mockReset();
    getInspectionsPage.mockResolvedValue({ items: [inspection], total: 1, skip: 0, limit: 50 });
  });

  it('lets a create-only role record an inspection, without offering Edit', async () => {
    const user = userEvent.setup();
    renderWithRouter(<InspectionsSection facilityId="facility-1" canCreate canEdit={false} canDelete={false} />);
    await screen.findByText('Annual sprinkler test');

    expect(screen.queryByRole('button', { name: 'Edit inspection' })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /New Inspection/ }));

    expect(await screen.findByRole('dialog')).toHaveTextContent('New Inspection');
  });

  it('offers neither to a view-only role', async () => {
    renderWithRouter(
      <InspectionsSection facilityId="facility-1" canCreate={false} canEdit={false} canDelete={false} />
    );
    await screen.findByText('Annual sprinkler test');

    expect(screen.queryByRole('button', { name: /New Inspection/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Edit inspection' })).not.toBeInTheDocument();
  });
});

describe('InspectionsSection list', () => {
  beforeEach(() => {
    getInspectionsPage.mockReset();
  });

  it('says a failed load in an alert with Try again, and retries', async () => {
    getInspectionsPage.mockRejectedValueOnce(new Error('Network Error'));
    getInspectionsPage.mockResolvedValue({ items: [inspection], total: 1, skip: 0, limit: 50 });
    const user = userEvent.setup();
    renderWithRouter(<InspectionsSection facilityId="facility-1" canCreate canEdit canDelete />);

    expect(await screen.findByRole('alert')).toHaveTextContent('Failed to load inspections');
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('Annual sprinkler test')).toBeInTheDocument();
  });

  it('marks the chosen result filter pressed, and sizes the row buttons for touch', async () => {
    getInspectionsPage.mockResolvedValue({ items: [inspection], total: 1, skip: 0, limit: 50 });
    const user = userEvent.setup();
    renderWithRouter(<InspectionsSection facilityId="facility-1" canCreate canEdit canDelete />);
    await screen.findByText('Annual sprinkler test');

    expect(screen.getByRole('button', { name: 'All' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: 'Edit inspection' })).toHaveClass('touch-target-phone');
    expect(screen.getByRole('button', { name: 'Delete inspection' })).toHaveClass('touch-target-phone');
    await user.click(screen.getByRole('button', { name: 'Failed' }));
    expect(screen.getByRole('button', { name: 'Failed' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: 'All' })).toHaveAttribute('aria-pressed', 'false');
  });

  it('says which next date is overdue and which a later inspection replaced', async () => {
    const dated = { ...inspection, nextInspectionDate: '2026-08-01' };
    getInspectionsPage.mockResolvedValue({
      items: [
        { ...dated, id: 'a', nextInspectionOverdue: true },
        { ...dated, id: 'b', nextInspectionSuperseded: true },
      ],
      total: 2,
      skip: 0,
      limit: 50,
    });
    renderWithRouter(<InspectionsSection facilityId="facility-1" canCreate canEdit canDelete />);

    expect(await screen.findByText('Next inspection overdue · due 8/1/2026')).toBeInTheDocument();
    expect(screen.getByText('Next: 8/1/2026 (replaced by a later inspection)')).toBeInTheDocument();
  });
});
