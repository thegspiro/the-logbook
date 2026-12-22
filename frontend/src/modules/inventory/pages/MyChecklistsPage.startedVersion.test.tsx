/**
 * Owner decision EC2-24: a check already begun reopens on the checklist
 * version it began on, whatever an officer has edited since.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithRouter } from '../../../test/utils';

const { getTemplate, getHistory, getCheck, draftRevision, authState } = vi.hoisted(() => ({
  getTemplate: vi.fn(),
  getHistory: vi.fn(),
  getCheck: vi.fn(),
  draftRevision: vi.fn(),
  authState: { user: { id: 'user-1', organization_id: 'org-1' }, checkPermission: () => true },
}));

vi.mock('@/modules/inventory/services/equipmentCheckApi', () => ({
  equipmentCheckService: {
    getMyChecklists: vi.fn().mockResolvedValue([]),
    getMyChecklistHistory: getHistory,
    getEquipmentCheckTemplate: getTemplate,
    getEquipmentCheckTemplates: vi.fn().mockResolvedValue([]),
    getEquipmentCheck: getCheck,
  },
}));
vi.mock('../../../utils/equipmentCheckDrafts', () => ({ startedDraftRevision: draftRevision }));
vi.mock('../../../stores/authStore', () => ({ useAuthStore: () => authState }));
vi.mock('../../../hooks/useTimezone', () => ({ useTimezone: () => 'America/Chicago' }));
vi.mock('./EquipmentCheckForm', () => ({ default: () => <p>The check form</p> }));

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
    draftRevision.mockReset();
    draftRevision.mockResolvedValue(undefined);
  });

  it('asks for the version it was saved on', async () => {
    await resume();
    await waitFor(() => expect(getTemplate).toHaveBeenCalledWith('tmpl-1', 3));
  });

  it('prefers the version of unsaved answers on this device', async () => {
    draftRevision.mockResolvedValue(2);
    await resume();
    expect(getTemplate).toHaveBeenCalledWith('tmpl-1', 2);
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
    expect(getTemplate).toHaveBeenCalledWith('tmpl-1', undefined);
  });
});
