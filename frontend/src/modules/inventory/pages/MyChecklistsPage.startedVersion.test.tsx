/**
 * Owner decision EC2-24: a check already begun reopens on the checklist
 * version it began on, whatever an officer has edited since.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithRouter } from '../../../test/utils';

const { getTemplate, getHistory, getCheck, getMine, draftRevision, startedDrafts, authState } = vi.hoisted(() => ({
  getTemplate: vi.fn(),
  getHistory: vi.fn(),
  getCheck: vi.fn(),
  getMine: vi.fn(),
  draftRevision: vi.fn(),
  startedDrafts: vi.fn(),
  authState: { user: { id: 'user-1', organization_id: 'org-1' }, checkPermission: () => true },
}));

vi.mock('@/modules/inventory/services/equipmentCheckApi', () => ({
  equipmentCheckService: {
    getMyChecklists: getMine,
    getMyChecklistHistory: getHistory,
    getEquipmentCheckTemplate: getTemplate,
    getEquipmentCheckTemplates: vi.fn().mockResolvedValue([]),
    getEquipmentCheck: getCheck,
  },
}));
vi.mock('../../../utils/equipmentCheckDrafts', () => ({
  startedDraftRevision: draftRevision,
  listStartedDrafts: startedDrafts,
}));
vi.mock('../../../stores/authStore', () => ({ useAuthStore: () => authState }));
vi.mock('../../../hooks/useTimezone', () => ({ useTimezone: () => 'America/Chicago' }));
vi.mock('./EquipmentCheckForm', () => ({
  default: ({ shiftId, apparatusId }: { shiftId?: string; apparatusId?: string }) => (
    <p data-shift={shiftId} data-truck={apparatusId}>
      The check form
    </p>
  ),
}));

import { MyChecklistsPage } from './MyChecklistsPage';

const saved = {
  id: 'chk-1',
  shiftId: 'shift-1',
  templateId: 'tmpl-1',
  templateRevision: 3,
  checkTiming: 'start_of_shift',
  checkedBy: 'user-1',
  checkedAt: '2026-11-20T14:00:00Z',
  overallStatus: 'incomplete',
  totalItems: 4,
  completedItems: 2,
  failedItems: 0,
  items: [],
};

const resume = async () => {
  const user = userEvent.setup();
  renderWithRouter(<MyChecklistsPage />);
  await user.click(await screen.findByRole('button', { name: /Completed checklists/ }));
  await user.click(await screen.findByRole('button', { name: /Start of shift|Equipment check/i }));
  await user.click(await screen.findByRole('button', { name: /Resume|Continue/i }));
  expect(await screen.findByText('The check form')).toBeInTheDocument();
};

describe('MyChecklistsPage reopening a check', () => {
  beforeEach(() => {
    getTemplate.mockReset();
    getTemplate.mockResolvedValue({ id: 'tmpl-1', name: 'Engine Daily', compartments: [] });
    getHistory.mockReset();
    getHistory.mockResolvedValue([saved]);
    getCheck.mockReset();
    getCheck.mockResolvedValue(saved);
    getMine.mockReset();
    getMine.mockResolvedValue([]);
    startedDrafts.mockReset();
    startedDrafts.mockResolvedValue([]);
    draftRevision.mockReset();
    draftRevision.mockResolvedValue(undefined);
  });

  it('asks for the version it was saved on', async () => {
    await resume();
    await waitFor(() => expect(getTemplate).toHaveBeenCalledWith('tmpl-1', undefined, 3));
  });

  it('prefers the version of unsaved answers on this device', async () => {
    draftRevision.mockResolvedValue(2);
    await resume();
    expect(getTemplate).toHaveBeenCalledWith('tmpl-1', undefined, 2);
    expect(draftRevision).toHaveBeenCalledWith({
      organizationId: 'org-1',
      userId: 'user-1',
      shiftId: 'shift-1',
      templateId: 'tmpl-1',
    });
  });

  it('opens the current version when neither is known', async () => {
    getCheck.mockResolvedValue({ ...saved, templateRevision: null });
    await resume();
    expect(getTemplate).toHaveBeenCalledWith('tmpl-1', undefined, undefined);
  });

  describe('begun on this device and no longer listed', () => {
    const draft = { shiftId: 'shift-1', templateId: 'tmpl-1', updatedAt: Date.UTC(2026, 10, 20, 14) };

    it('offers a way back in on the version it began on', async () => {
      const user = userEvent.setup();
      startedDrafts.mockResolvedValue([draft]);
      draftRevision.mockResolvedValue(2);
      renderWithRouter(<MyChecklistsPage />);

      expect(await screen.findByRole('heading', { name: 'Unfinished on this device' })).toBeInTheDocument();
      expect(screen.getByText('Engine Daily')).toBeInTheDocument();
      await user.click(screen.getByRole('button', { name: 'Continue checklist' }));

      expect(await screen.findByText('The check form')).toHaveAttribute('data-shift', 'shift-1');
      expect(getTemplate).toHaveBeenCalledWith('tmpl-1', undefined, 2);
      expect(startedDrafts).toHaveBeenCalledWith({ organizationId: 'org-1', userId: 'user-1' });
    });

    it('goes back to the truck a shared checklist was begun for', async () => {
      const user = userEvent.setup();
      startedDrafts.mockResolvedValue([{ ...draft, shiftId: null, apparatusId: 'app-7', apparatusName: 'Engine 7' }]);
      draftRevision.mockResolvedValue(2);
      renderWithRouter(<MyChecklistsPage />);

      expect(await screen.findByText(/Engine 7/)).toBeInTheDocument();
      await user.click(screen.getByRole('button', { name: 'Continue checklist' }));

      expect(await screen.findByText('The check form')).toHaveAttribute('data-truck', 'app-7');
      expect(getTemplate).toHaveBeenCalledWith('tmpl-1', 'app-7', 2);
      expect(draftRevision).toHaveBeenCalledWith(expect.objectContaining({ shiftId: 'standalone:app-7' }));
    });

    it('is not repeated for a checklist that is listed', async () => {
      startedDrafts.mockResolvedValue([draft]);
      getMine.mockResolvedValue([
        {
          shiftId: 'shift-1',
          templateId: 'tmpl-1',
          templateName: 'Engine Daily',
          apparatusName: 'Engine 1',
          shiftDate: '2026-11-20',
          checkTiming: 'start_of_shift',
          status: 'not_started',
        },
      ]);
      renderWithRouter(<MyChecklistsPage />);

      expect(await screen.findByText('Engine 1')).toBeInTheDocument();
      await waitFor(() => expect(startedDrafts).toHaveBeenCalled());
      expect(screen.queryByText('Unfinished on this device')).not.toBeInTheDocument();
    });

    it('is left out when the checklist cannot be opened', async () => {
      startedDrafts.mockResolvedValue([draft]);
      getTemplate.mockRejectedValue(new Error('Template not found'));
      renderWithRouter(<MyChecklistsPage />);

      await waitFor(() => expect(getTemplate).toHaveBeenCalled());
      expect(screen.queryByText('Unfinished on this device')).not.toBeInTheDocument();
    });
  });
});
