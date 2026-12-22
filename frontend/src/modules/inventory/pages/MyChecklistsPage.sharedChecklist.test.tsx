/**
 * EC2-49: a checklist several trucks share keeps counts, lots and dates for
 * each truck, so opening one has to say which truck it is for.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithRouter } from '../../../test/utils';
import { MyChecklistsPage } from './MyChecklistsPage';

const mockGetMyChecklists = vi.fn();
const mockGetTemplate = vi.fn();
const mockGetTemplates = vi.fn();
const mockGetTemplateApparatus = vi.fn();

vi.mock('@/modules/inventory/services/equipmentCheckApi', () => ({
  equipmentCheckService: {
    getMyChecklists: (...a: unknown[]) => mockGetMyChecklists(...a) as unknown,
    getMyChecklistHistory: vi.fn().mockResolvedValue([]),
    getEquipmentCheckTemplate: (...a: unknown[]) => mockGetTemplate(...a) as unknown,
    getEquipmentCheckTemplates: (...a: unknown[]) => mockGetTemplates(...a) as unknown,
    getTemplateApparatus: (...a: unknown[]) => mockGetTemplateApparatus(...a) as unknown,
    getEquipmentCheck: vi.fn(),
  },
}));
vi.mock('../../../hooks/useTimezone', () => ({ useTimezone: () => 'America/Chicago' }));
vi.mock('./EquipmentCheckForm', () => ({
  default: ({ apparatusId, shiftContext }: { apparatusId?: string; shiftContext?: { apparatusName?: string } }) => (
    <p>
      Checking {apparatusId ?? 'no truck'} as {shiftContext?.apparatusName ?? 'unnamed'}
    </p>
  ),
}));

const shared = {
  id: 'tmpl-1',
  name: 'Engine Daily Check',
  apparatusType: 'engine',
  checkTiming: 'start_of_shift',
  isActive: true,
  compartments: [],
};

describe('MyChecklistsPage opening a shared checklist', () => {
  beforeEach(() => {
    mockGetMyChecklists.mockReset();
    mockGetMyChecklists.mockResolvedValue([]);
    mockGetTemplate.mockReset();
    mockGetTemplate.mockResolvedValue(shared);
    mockGetTemplates.mockReset();
    mockGetTemplates.mockResolvedValue([shared]);
    mockGetTemplateApparatus.mockReset();
    mockGetTemplateApparatus.mockResolvedValue([
      { id: 'e1', name: 'E1' },
      { id: 'e2', name: 'E2' },
    ]);
  });

  const pick = async (user: ReturnType<typeof userEvent.setup>) => {
    renderWithRouter(<MyChecklistsPage />);
    await user.click(await screen.findByRole('button', { name: /Unscheduled checklist/ }));
    await user.click(await screen.findByRole('button', { name: /Engine Daily Check/ }));
  };

  it("opens a shift's checklist for the shift's truck", async () => {
    const user = userEvent.setup();
    mockGetMyChecklists.mockResolvedValue([
      {
        shiftId: 'shift-1',
        shiftDate: '2026-12-22',
        apparatusId: 'e2',
        apparatusName: 'E2',
        templateId: 'tmpl-1',
        templateName: 'Engine Daily Check',
        checkTiming: 'start_of_shift',
        status: 'not_started',
        isOverdue: false,
      },
    ]);
    renderWithRouter(<MyChecklistsPage />);
    await user.click(await screen.findByRole('button', { name: 'Open checklist' }));
    expect(await screen.findByText('Checking e2 as E2')).toBeInTheDocument();
    expect(mockGetTemplate).toHaveBeenCalledWith('tmpl-1', 'e2', undefined);
  });

  it('asks which truck a check outside a shift is for', async () => {
    const user = userEvent.setup();
    await pick(user);
    expect(await screen.findByRole('heading', { name: 'Which apparatus?' })).toBeInTheDocument();
    expect(mockGetTemplate).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'E2' }));
    expect(await screen.findByText('Checking e2 as E2')).toBeInTheDocument();
    expect(mockGetTemplate).toHaveBeenCalledWith('tmpl-1', 'e2', undefined);
  });

  it('can be filled in for no truck', async () => {
    const user = userEvent.setup();
    await pick(user);
    await user.click(await screen.findByRole('button', { name: 'Not on an apparatus' }));
    expect(await screen.findByText('Checking no truck as unnamed')).toBeInTheDocument();
  });

  it('opens a checklist written for one truck without asking', async () => {
    const user = userEvent.setup();
    mockGetTemplates.mockResolvedValue([{ ...shared, apparatusId: 'e1' }]);
    await pick(user);
    await waitFor(() => expect(mockGetTemplate).toHaveBeenCalled());
    expect(mockGetTemplateApparatus).not.toHaveBeenCalled();
    expect(screen.queryByRole('heading', { name: 'Which apparatus?' })).not.toBeInTheDocument();
  });
});
