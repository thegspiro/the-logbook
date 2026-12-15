/**
 * Business-meeting waiver report: every request and what became of it, with a
 * CSV export, for members who manage meetings. The shared report page bound to
 * the meeting workflow; the server checks meetings.manage as well.
 */

import React from 'react';
import { AttendanceWaiverReportPage } from '../../../pages/training/AttendanceWaiverReportPage';
import { MEETING_WAIVER_WORKFLOW } from '../../../utils/attendanceWaiverWorkflows';

const CRUMBS = {
  breadcrumbLabel: 'Waiver report',
  parentCrumbs: [{ label: 'Attendance', path: '/minutes/attendance' }],
};

export const MeetingWaiverReportPage: React.FC = () => (
  <AttendanceWaiverReportPage workflow={MEETING_WAIVER_WORKFLOW} crumbs={CRUMBS} />
);

export default MeetingWaiverReportPage;
