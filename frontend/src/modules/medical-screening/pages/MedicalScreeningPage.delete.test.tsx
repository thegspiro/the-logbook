/**
 * Deleting a screening record names whose record it is.
 *
 * Deep-dive review 2026-11-02: the confirmation read "Delete this Vision &
 * Hearing record? You can't undo this." — the same sentence for every member
 * holding that screening type, on a delete that cannot be undone. The row's
 * button already named the member (W71-3); the dialog the officer actually
 * decides in did not.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import type { ScreeningRecord } from '../types';
import { ConfirmProvider } from '../../../contexts/ConfirmContext';
import { useAuthStore } from '../../../stores/authStore';

const listRequirements = vi.fn();
const listRecords = vi.fn();
const getExpiringScreenings = vi.fn();
const deleteRecordCall = vi.fn();

vi.mock('../services/api', () => ({
  medicalScreeningService: {
    listRequirements: (...a: unknown[]) => listRequirements(...a) as unknown,
    listRecords: (...a: unknown[]) => listRecords(...a) as unknown,
    listSubjects: () => Promise.resolve({ members: [], prospects: [] }),
    getExpiringScreenings: (...a: unknown[]) => getExpiringScreenings(...a) as unknown,
    deleteRecord: (...a: unknown[]) => deleteRecordCall(...a) as unknown,
  },
}));

import { MedicalScreeningPage } from './MedicalScreeningPage';

const record = (overrides: Partial<ScreeningRecord>): ScreeningRecord => ({
  id: 'rec-1',
  organization_id: 'org-1',
  user_id: 'u-1',
  user_name: 'Devon Ellis',
  screening_type: 'vision_hearing',
  status: 'scheduled',
  scheduled_date: '2026-11-20',
  self_recorded: false,
  created_at: '2026-11-02T00:00:00Z',
  updated_at: '2026-11-02T00:00:00Z',
  ...overrides,
});

const signInWith = (permissions: string[]): void =>
  useAuthStore.setState({
    user: {
      id: 'me',
      username: 'officer',
      email: 'officer@example.com',
      organization_id: 'org-1',
      timezone: 'America/New_York',
      roles: [],
      positions: [],
      rank: null,
      membership_type: 'active',
      permissions,
      is_active: true,
      email_verified: true,
      mfa_enabled: false,
      password_expired: false,
      must_change_password: false,
      bottom_nav_slots: null,
    },
  });

describe('MedicalScreeningPage — deleting a record', () => {
  beforeEach(() => {
    // Deleting is a manager's action; the page offers it to no one else (MS2-11).
    signInWith(['medical_screening.view', 'medical_screening.manage']);
    listRequirements.mockReset();
    listRecords.mockReset();
    getExpiringScreenings.mockReset();
    listRequirements.mockResolvedValue([]);
    listRecords.mockResolvedValue({
      records: [
        record({}),
        record({
          id: 'rec-2',
          user_id: undefined,
          user_name: undefined,
          prospect_id: 'p-1',
          prospect_name: 'Rowan Vale',
        }),
      ],
      total: 2,
    });
    getExpiringScreenings.mockResolvedValue([]);
    deleteRecordCall.mockReset();
  });

  it.each([
    ['Devon Ellis', 'Delete Devon Ellis Vision & Hearing record'],
    ['Rowan Vale', 'Delete Rowan Vale Vision & Hearing record'],
  ])('names %s in the confirmation', async (name, button) => {
    const user = userEvent.setup();
    render(
      <MemoryRouter initialEntries={['/medical-screening?tab=records']}>
        <ConfirmProvider>
          <MedicalScreeningPage />
        </ConfirmProvider>
      </MemoryRouter>
    );

    await user.click(await screen.findByRole('button', { name: button }));

    const dialog = screen.getByRole('dialog');
    expect(
      within(dialog).getByText(`Delete ${name}'s Vision & Hearing record? You can't undo this.`)
    ).toBeInTheDocument();
  });

  // App review B1 pass 7, MS2-14: a second tap while the first DELETE ran
  // sent another, which answered 404 and toasted a failure beside the success.
  it('sends one delete however often the confirm button is pressed', async () => {
    let finish: () => void = () => undefined;
    deleteRecordCall.mockReturnValue(
      new Promise<void>((resolve) => {
        finish = resolve;
      })
    );
    const user = userEvent.setup();
    render(
      <MemoryRouter initialEntries={['/medical-screening?tab=records']}>
        <ConfirmProvider>
          <MedicalScreeningPage />
        </ConfirmProvider>
      </MemoryRouter>
    );

    await user.click(await screen.findByRole('button', { name: 'Delete Devon Ellis Vision & Hearing record' }));
    const dialog = screen.getByRole('dialog');
    const confirmButton = within(dialog).getByRole('button', { name: 'Delete Record' });
    await user.click(confirmButton);
    await user.click(confirmButton);
    finish();

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(deleteRecordCall).toHaveBeenCalledTimes(1);
  });
});
