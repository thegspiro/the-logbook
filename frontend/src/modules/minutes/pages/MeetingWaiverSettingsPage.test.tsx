import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router';

const access = vi.hoisted(() => ({ permissions: new Set<string>() }));
vi.mock('../../../stores/authStore', () => ({
  useAuthStore: (select: (state: unknown) => unknown) =>
    select({ checkPermission: (permission: string) => access.permissions.has(permission) }),
}));
vi.mock('../../../components/governance/GovernancePageHeader', () => ({
  GovernancePageHeader: ({ title }: { title: string }) => <h1>{title}</h1>,
}));
vi.mock('../../../pages/training/SessionWaiverSettingsPanel', () => ({
  SessionWaiverSettingsPanel: () => <p>policy form</p>,
}));

import { MeetingWaiverSettingsPage } from './MeetingWaiverSettingsPage';
import { MEETING_WAIVER_SETTINGS_PATH } from '../../../utils/attendanceWaiverWorkflows';

const Landed = () => {
  const { pathname, search } = useLocation();
  return <p>{`${pathname}${search}`}</p>;
};

const renderPage = () =>
  render(
    <MemoryRouter initialEntries={[MEETING_WAIVER_SETTINGS_PATH]}>
      <Routes>
        <Route path={MEETING_WAIVER_SETTINGS_PATH} element={<MeetingWaiverSettingsPage />} />
        <Route path="*" element={<Landed />} />
      </Routes>
    </MemoryRouter>
  );

describe('MeetingWaiverSettingsPage', () => {
  beforeEach(() => {
    access.permissions = new Set(['meetings.manage']);
  });

  it('forwards an officer who manages events to Events settings', () => {
    access.permissions.add('events.manage');
    renderPage();
    expect(screen.getByText('/events/admin?tab=settings&section=attendance&page=meeting_waivers')).toBeInTheDocument();
  });

  // The Vice President and Assistant Secretary, by default: forwarded, they
  // would meet Access Denied on a policy they may save.
  it('keeps the screen for an officer who cannot open Events settings', () => {
    renderPage();
    expect(screen.getByRole('heading', { name: 'Meeting Waiver Requests' })).toBeInTheDocument();
    expect(screen.getByText('policy form')).toBeInTheDocument();
  });
});
