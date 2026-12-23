/**
 * The four sections are the described boxes every other admin area uses, not
 * a row of underline tabs that says what a section is called and not what it
 * holds.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { ConfirmProvider } from '../../../contexts/ConfirmContext';
import { useAuthStore } from '../../../stores/authStore';

const listRequirements = vi.fn();
const listRecords = vi.fn();
const listSubjects = vi.fn();
const getExpiringScreenings = vi.fn();
const getInfoPage = vi.fn();
const getSettings = vi.fn();

vi.mock('../services/api', () => ({
  medicalScreeningService: {
    listRequirements: (...a: unknown[]) => listRequirements(...a) as unknown,
    listRecords: (...a: unknown[]) => listRecords(...a) as unknown,
    listSubjects: (...a: unknown[]) => listSubjects(...a) as unknown,
    getExpiringScreenings: (...a: unknown[]) => getExpiringScreenings(...a) as unknown,
    getInfoPage: (...a: unknown[]) => getInfoPage(...a) as unknown,
    getSettings: (...a: unknown[]) => getSettings(...a) as unknown,
  },
}));

import { MedicalScreeningPage } from './MedicalScreeningPage';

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

beforeEach(() => {
  vi.clearAllMocks();
  listRequirements.mockReset().mockResolvedValue([]);
  listRecords.mockReset().mockResolvedValue({ records: [], total: 0 });
  listSubjects.mockReset().mockResolvedValue({ members: [], prospects: [] });
  getExpiringScreenings.mockReset().mockResolvedValue([]);
  signInWith(['medical_screening.view', 'medical_screening.manage']);
});

const renderPage = (path = '/medical-screening') =>
  render(
    <MemoryRouter initialEntries={[path]}>
      <ConfirmProvider>
        <MedicalScreeningPage />
      </ConfirmProvider>
    </MemoryRouter>
  );

describe('MedicalScreeningPage sections', () => {
  it('describes each section on its box', async () => {
    renderPage();
    const sections = await screen.findByRole('tablist', { name: 'Medical Screening sections' });
    const boxes = within(sections).getAllByRole('tab');
    expect(boxes.map((box) => box.textContent)).toEqual(['Requirements', 'Records', 'Compliance', 'Info Page']);
    expect(within(sections).getByRole('tab', { name: 'Records' })).toHaveAccessibleDescription(
      'Appointments and results for each person'
    );
  });

  it('opens the section that is pressed, labelled by its box', async () => {
    const user = userEvent.setup();
    renderPage();
    expect(await screen.findByText('No screening requirements yet.')).toBeInTheDocument();
    expect(screen.getByRole('tabpanel', { name: 'Requirements' })).toBeInTheDocument();

    await user.click(screen.getByRole('tab', { name: 'Records' }));

    expect(screen.getByRole('tab', { name: 'Records' })).toHaveAttribute('aria-selected', 'true');
    expect(
      await within(screen.getByRole('tabpanel', { name: 'Records' })).findByText('No screening records yet.')
    ).toBeInTheDocument();
  });
});
