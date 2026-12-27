/**
 * Meeting waivers, a page of Events settings' Attendance section: whether
 * members may ask to be excused from a business meeting, and who decides.
 *
 * The training workflow's settings panel, bound to the meeting API
 * (`PUT /meetings/waiver-requests/policy`, meetings.manage). EventsSettingsTab
 * offers the page only to an officer that API accepts.
 */

import React from 'react';
import { Link } from 'react-router';
import { SessionWaiverSettingsPanel } from '../training/SessionWaiverSettingsPanel';
import { MEETING_WAIVER_REPORT_PATH, MEETING_WAIVER_WORKFLOW } from '../../utils/attendanceWaiverWorkflows';

const MeetingWaiversPage: React.FC = () => (
  <div>
    <div className="flex flex-wrap gap-2">
      <Link to={MEETING_WAIVER_WORKFLOW.queuePath} className="btn-secondary text-sm font-medium">
        Waiver requests
      </Link>
      <Link to={MEETING_WAIVER_REPORT_PATH} className="btn-secondary text-sm font-medium">
        Waiver report
      </Link>
    </div>
    <SessionWaiverSettingsPanel workflow={MEETING_WAIVER_WORKFLOW} />
  </div>
);

export default MeetingWaiversPage;
