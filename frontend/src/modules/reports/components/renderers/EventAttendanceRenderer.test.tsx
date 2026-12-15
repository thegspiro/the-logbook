import { describe, it, expect } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import type { EventAttendanceReport } from '../../types';
import { EventAttendanceRenderer } from './EventAttendanceRenderer';

const report: EventAttendanceReport = {
  report_type: 'event_attendance',
  generated_at: '2026-12-15T00:00:00Z',
  total_events: 2,
  average_attendance_rate: 50,
  events: [
    {
      event_id: 'e1',
      event_title: 'Drill',
      event_date: '2026-12-10',
      total_rsvps: 4,
      going: 2,
      attended: 1,
      attendance_rate: 50,
    },
    {
      event_id: 'e2',
      event_title: 'Class',
      event_date: '2026-12-20',
      total_rsvps: 1,
      going: 1,
      attended: 0,
      attendance_rate: null,
    },
  ],
};

describe('EventAttendanceRenderer', () => {
  // The rate is checked in over Going, so the Going count is shown beside
  // it: 1 of 4 RSVPs read as 50% made no sense without it.
  it('shows the Going count the rate is taken over', () => {
    render(<EventAttendanceRenderer data={report} />);
    const drill = screen.getAllByRole('row').find((row) => within(row).queryByText('Drill'));
    expect(drill).toBeDefined();
    const cells = within(drill as HTMLElement)
      .getAllByRole('cell')
      .map((cell) => cell.textContent);
    expect(cells).toEqual(expect.arrayContaining(['4', '2', '1', '50.0%']));
  });

  it('shows no rate for an event that has not happened', () => {
    render(<EventAttendanceRenderer data={report} />);
    const upcoming = screen.getAllByRole('row').find((row) => within(row).queryByText('Class'));
    expect(
      within(upcoming as HTMLElement)
        .getAllByRole('cell')
        .map((cell) => cell.textContent)
    ).toContain('-');
  });
});
