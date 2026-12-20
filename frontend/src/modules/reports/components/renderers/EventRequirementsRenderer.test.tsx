import { describe, it, expect } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { EventRequirementsRenderer } from './EventRequirementsRenderer';
import { getEventRequirementsExportData } from './eventRequirementsExport';
import type { EventRequirementEntry, EventRequirementsReport } from '../../types';

const entry = (over: Partial<EventRequirementEntry>): EventRequirementEntry => ({
  requirement_id: 'req-outreach',
  requirement_name: 'Community outreach',
  profile_name: 'Everyone',
  user_id: 'u-1',
  member_name: 'Pat Doe',
  period_start: '2026-01-01',
  period_end: '2026-12-31',
  required_count: 3,
  target: 3,
  prorated: false,
  attended_count: 2,
  status: 'in_progress',
  status_label: 'In progress',
  events: [],
  events_text: 'School visit; Station tour',
  ...over,
});

const report: EventRequirementsReport = {
  report_type: 'event_requirements',
  generated_at: '2026-12-19T00:00:00Z',
  summary: { requirements: 2, members: 1, met: 1, not_met: 0 },
  entries: [
    entry({}),
    entry({
      requirement_id: 'req-fund',
      requirement_name: 'Fundraisers',
      attended_count: 1,
      target: 1,
      status: 'met',
      status_label: 'Met',
      events_text: 'Boot drive',
    }),
  ],
};

describe('EventRequirementsRenderer', () => {
  it('shows each count against its target and the events that counted', () => {
    render(<EventRequirementsRenderer data={report} />);

    const row = screen.getByRole('row', { name: /Community outreach/ });
    expect(within(row).getByText('2 of 3')).toBeInTheDocument();
    expect(within(row).getByText('School visit; Station tour')).toBeInTheDocument();
    expect(within(row).getByText('Jan 1, 2026 – Dec 31, 2026')).toBeInTheDocument();
  });

  it('narrows the rows to one requirement', async () => {
    render(<EventRequirementsRenderer data={report} />);

    await userEvent.selectOptions(screen.getByLabelText('Requirement'), 'Fundraisers (Everyone)');

    expect(screen.queryByRole('row', { name: /Community outreach/ })).not.toBeInTheDocument();
    expect(screen.getByRole('row', { name: /Fundraisers/ })).toBeInTheDocument();
  });

  it('sorts the Period column by date, not by its spelling', async () => {
    const quarters: EventRequirementsReport = {
      ...report,
      entries: [
        entry({ period_start: '2026-04-01', period_end: '2026-06-30', events_text: 'Second quarter' }),
        entry({ period_start: '2026-01-01', period_end: '2026-03-31', events_text: 'First quarter' }),
      ],
    };
    render(<EventRequirementsRenderer data={quarters} />);

    await userEvent.click(screen.getByRole('button', { name: /^Period/ }));

    const rows = screen.getAllByRole('row').slice(1);
    expect(within(rows[0] ?? document.body).getByText('First quarter')).toBeInTheDocument();
    expect(within(rows[1] ?? document.body).getByText('Second quarter')).toBeInTheDocument();
  });

  it('exports the target and the count as columns of their own', () => {
    const { rows } = getEventRequirementsExportData(report);
    expect(rows[0]).toEqual({
      member_name: 'Pat Doe',
      requirement_name: 'Community outreach',
      period_text: 'Jan 1, 2026 – Dec 31, 2026',
      attended_count: 2,
      target: 3,
      status_label: 'In progress',
      events_text: 'School visit; Station tour',
    });
  });
});
