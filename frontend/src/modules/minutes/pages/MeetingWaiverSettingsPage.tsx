/**
 * Business-meeting waiver requests — the department's policy.
 *
 * The same settings panel the training workflow uses, bound to the meeting
 * API (`PUT /meetings/waiver-requests/policy`, meetings.manage).
 *
 * The screen's home is Events settings, Attendance, Meeting waivers (owner
 * decision, 2026-12-26), and this address forwards there. Events settings needs
 * events.manage, which some officers who manage meetings do not hold (the Vice
 * President and Assistant Secretary, by default), so they get the screen here:
 * forwarding them would end in Access Denied on a policy they may save.
 */

import React from 'react';
import { Link, Navigate } from 'react-router';
import { CalendarX } from 'lucide-react';
import { GovernancePageHeader } from '../../../components/governance/GovernancePageHeader';
import { SessionWaiverSettingsPanel } from '../../../pages/training/SessionWaiverSettingsPanel';
import { useAuthStore } from '../../../stores/authStore';
import { EVENTS_MEETING_WAIVER_SETTINGS_PATH, MEETING_WAIVER_WORKFLOW } from '../../../utils/attendanceWaiverWorkflows';

export const MeetingWaiverSettingsPage: React.FC = () => {
  const canManageEvents = useAuthStore((s) => s.checkPermission)('events.manage');
  if (canManageEvents) return <Navigate to={EVENTS_MEETING_WAIVER_SETTINGS_PATH} replace />;

  return (
    <div className="mx-auto max-w-4xl px-4 py-8 sm:px-6 lg:px-8">
      <GovernancePageHeader
        icon={CalendarX}
        title="Meeting Waiver Requests"
        breadcrumbLabel="Waiver settings"
        parentCrumbs={[{ label: 'Attendance', path: '/minutes/attendance' }]}
        subtitle="Whether members may ask to be excused from a business meeting, and who decides"
        actions={
          <Link to={MEETING_WAIVER_WORKFLOW.queuePath} className="btn-secondary text-sm font-medium">
            Waiver requests
          </Link>
        }
      />
      <SessionWaiverSettingsPanel workflow={MEETING_WAIVER_WORKFLOW} />
    </div>
  );
};

export default MeetingWaiverSettingsPage;
