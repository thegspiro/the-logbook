import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import type { DepartmentOverviewReport } from '../../types';
import { DepartmentOverviewRenderer } from './DepartmentOverviewRenderer';

const report: DepartmentOverviewReport = {
  report_type: 'department_overview',
  generated_at: '2026-12-01T00:00:00Z',
  period_start: '2026-01-01',
  period_end: '2026-11-30',
  members: { total: 3, active: 3, inactive: 0 },
  training: { total_records: 4, completed: 4, completion_rate: 100, total_hours: 12.75, avg_hours_per_member: 4.25 },
  events: { total_events: 0, total_checkins: 0 },
  action_items: { open_from_meetings: 0, open_from_minutes: 0 },
};

describe('DepartmentOverviewRenderer', () => {
  it('prints total hours at quarter-hour precision, as every other hours figure is', () => {
    // Math.round turned 12.75 hours into 13.
    render(<DepartmentOverviewRenderer data={report} />);
    expect(screen.getByText('12.75')).toBeInTheDocument();
  });
});
