/**
 * The standalone check's submission key outlives the form.
 *
 * A standalone submit whose request reached the server but whose answer was
 * lost leaves the draft in place, and the crew retries later — often after
 * leaving the check and opening it again. The key lived only in the mounted
 * form, so the reopened check sent the restored answers under a new key, the
 * server's replay guard (EC2-17) did not match, and the check was filed twice.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithRouter } from '../../../test/utils';

const { drafts, saveDraft, loadDraft, deleteDraft, submitStandaloneCheck, authState } = vi.hoisted(() => {
  const store = new Map<string, { updatedAt: number; contents: unknown }>();
  return {
    drafts: store,
    saveDraft: vi.fn(),
    loadDraft: vi.fn(),
    deleteDraft: vi.fn(),
    submitStandaloneCheck: vi.fn(),
    // Stable, as real zustand is: a fresh object per call re-runs the draft
    // effect on every render (see EquipmentCheckFormResumeDraft.test.tsx).
    authState: { user: { id: 'user-1', organization_id: 'org-1' }, checkPermission: () => true },
  };
});

vi.mock('@/modules/inventory/services/equipmentCheckApi', () => ({
  equipmentCheckService: {
    getLastCheckResults: vi.fn().mockResolvedValue({}),
    getLastCheckSeals: vi.fn().mockResolvedValue({}),
    getEquipmentCheck: vi.fn(),
    submitStandaloneCheck,
  },
}));
vi.mock('../../../services/inventoryService', () => ({ inventoryService: { getItemLots: vi.fn() } }));
vi.mock('../../../hooks/useTimezone', () => ({ useTimezone: () => 'UTC' }));
vi.mock('../../../hooks/useOnlineStatus', () => ({ useOnlineStatus: () => true }));
vi.mock('../../../utils/offlineQueue', () => ({
  listOwnPendingChecks: vi.fn().mockResolvedValue([]),
  pendingCount: vi.fn().mockResolvedValue(0),
  CHECK_QUEUE_MAX_RETRIES: 5,
}));
vi.mock('../../../utils/equipmentCheckDrafts', () => ({
  loadEquipmentCheckDraft: loadDraft,
  saveEquipmentCheckDraft: saveDraft,
  deleteEquipmentCheckDraft: deleteDraft,
}));
vi.mock('../../../stores/authStore', () => ({ useAuthStore: () => authState }));
vi.mock('react-hot-toast', () => ({ default: { success: vi.fn(), error: vi.fn() } }));

import EquipmentCheckForm from './EquipmentCheckForm';

const template = {
  id: 'tmpl-1',
  organizationId: 'org-1',
  name: 'Engine 1 Daily',
  checkTiming: 'start_of_shift',
  apparatusId: 'app-1',
  isActive: true,
  sortOrder: 0,
  contentRevision: 1,
  compartments: [
    {
      id: 'c-1',
      templateId: 'tmpl-1',
      name: 'Front Bumper',
      sortOrder: 0,
      items: [
        {
          id: 'ti-1',
          compartmentId: 'c-1',
          name: '4x4 Gauze',
          sortOrder: 0,
          checkType: 'count',
          isRequired: true,
          requiredQuantity: 4,
          expectedQuantity: 4,
          quantityOnTruck: 4,
          hasExpiration: false,
          expirationWarningDays: 30,
        },
      ],
    },
  ],
};

const DRAFT_KEY = 'tmpl-1';
const keyOf = (call: number) =>
  (submitStandaloneCheck.mock.calls[call]?.[0] as { client_submission_id?: string } | undefined)?.client_submission_id;

describe('standalone check submission key across a reopen', () => {
  beforeEach(() => {
    localStorage.clear();
    localStorage.setItem('has_session', '1');
    drafts.clear();
    saveDraft.mockReset();
    loadDraft.mockReset();
    deleteDraft.mockReset();
    submitStandaloneCheck.mockReset();
    saveDraft.mockImplementation((_identity: unknown, contents: unknown) => {
      drafts.set(DRAFT_KEY, { updatedAt: Date.now(), contents });
      return Promise.resolve();
    });
    loadDraft.mockImplementation(() => Promise.resolve(drafts.get(DRAFT_KEY) ?? null));
    deleteDraft.mockImplementation(() => {
      drafts.delete(DRAFT_KEY);
      return Promise.resolve();
    });
  });

  it('retries the restored check under the key the lost submit used', async () => {
    submitStandaloneCheck
      .mockRejectedValueOnce({ code: 'ERR_NETWORK', message: 'Network Error' })
      .mockResolvedValue({ id: 'check-1', items: [] });
    const user = userEvent.setup();
    const view = renderWithRouter(<EquipmentCheckForm template={template as never} />);

    await user.click(await screen.findByDisplayValue('4'));
    await user.click(screen.getByRole('button', { name: 'Submit Report' }));
    expect(await screen.findByText('Could not submit the check. Try again.')).toBeInTheDocument();
    view.unmount();

    renderWithRouter(<EquipmentCheckForm template={template as never} />);
    expect(await screen.findByText('1/1')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Submit Report' }));

    await waitFor(() => expect(submitStandaloneCheck).toHaveBeenCalledTimes(2));
    expect(keyOf(0)).toEqual(expect.any(String));
    expect(keyOf(1)).toBe(keyOf(0));
    // EC2-24: filed against the version of the checklist it was shown.
    expect(submitStandaloneCheck.mock.calls[0]?.[0]).toMatchObject({ content_revision: 1 });
    // Confirmed: the draft, and the key stored with it, are gone.
    await waitFor(() => expect(drafts.has(DRAFT_KEY)).toBe(false));
  });

  it('restores a draft saved before keys were stored, and sends it under a fresh key', async () => {
    drafts.set(DRAFT_KEY, {
      updatedAt: Date.now(),
      contents: {
        contentRevision: 1,
        results: { 'ti-1': { status: 'pass', quantityFound: 4 } },
        overallNotes: 'Old draft',
        seals: {},
      },
    });
    submitStandaloneCheck.mockResolvedValue({ id: 'check-1', items: [] });
    const user = userEvent.setup();
    renderWithRouter(<EquipmentCheckForm template={template as never} />);

    expect(await screen.findByText('1/1')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Submit Report' }));

    await waitFor(() => expect(submitStandaloneCheck).toHaveBeenCalledTimes(1));
    expect(keyOf(0)).toMatch(/^[0-9a-f-]{36}$/);
    expect(submitStandaloneCheck.mock.calls[0]?.[0]).toMatchObject({ notes: 'Old draft' });
  });
});
