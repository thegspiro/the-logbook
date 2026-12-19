import { describe, it, expect } from 'vitest';
import { getCategoryDisplay } from './notificationCategoryDisplay';

// The categories the waiver-request engine writes on the notices it raises
// (attendance_waiver_service.py and its reminder tasks). An unmapped one
// reached a decider's inbox as "Attendance Waiver Cc".
const WAIVER_CATEGORIES = [
  'attendance_waiver_request',
  'attendance_waiver_update',
  'attendance_waiver_cc',
  'attendance_waiver_closing_reminder',
  'attendance_waiver_member_reminder',
  'attendance_waiver_closing_escalation',
  'attendance_waiver_decline_reminder',
];

describe('getCategoryDisplay', () => {
  it.each(WAIVER_CATEGORIES)('shows %s as an event notice, like an attendance request', (category) => {
    expect(getCategoryDisplay(category).label).toBe('Event');
  });

  it('still humanizes a category it does not know', () => {
    expect(getCategoryDisplay('something_new').label).toBe('Something New');
  });
});
