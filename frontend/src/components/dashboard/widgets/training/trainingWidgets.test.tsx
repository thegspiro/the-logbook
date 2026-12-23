import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderWithRouter as render } from '../../../../test/utils';
import type { TrainingDashboardSummary } from '../../../../services/trainingServices';
import {
  ComplianceOverviewWidget,
  PendingValidationWidget,
  RecentCompletionsWidget,
  RequirementsStatusWidget,
  TrainingHoursSummaryWidget,
  UpcomingExpirationsWidget,
} from '.';
import { TRAINING_WIDGET_METADATA } from './metadata';

vi.mock('../../../../hooks/useTimezone', () => ({ useTimezone: () => 'America/New_York' }));

const data = {
  widget_metadata: {},
  stats: {
    total_members: 2,
    tracked_members: 2,
    active_requirements: 1,
    active_courses: 1,
    training_sessions: 1,
    active_programs: 0,
    graded_members: 2,
    not_applicable_members: 0,
    compliant_members: 1,
    compliance_percentage: 50,
    expiring_count: 1,
    completions_last_30_days: 0,
    total_hours_this_year: 0,
    average_hours_per_member: 0,
  },
  expirations: [
    {
      id: 'e1',
      member_id: 'm1',
      member_name: 'Example Member',
      course_name: 'CPR',
      expiration_date: '2026-09-01',
      days_left: 11,
    },
  ],
  recent_completions: [],
  requirements: [],
  members_needing_intervention: [],
  upcoming_session_capacity: [],
  pending_validation: { count: 3 },
  requirements_at_risk: [],
} as TrainingDashboardSummary;

describe('training dashboard widgets', () => {
  afterEach(() => {
    vi.useRealTimers();
    window.history.replaceState(null, '', '/');
  });

  it('opens a card without reloading the app', async () => {
    const user = userEvent.setup();
    render(
      <Routes>
        <Route path="/" element={<UpcomingExpirationsWidget data={data} days={90} />} />
        <Route path="/training/admin" element={<p>Expiring certifications page</p>} />
      </Routes>
    );
    await user.click(screen.getByRole('link'));
    expect(screen.getByText('Expiring certifications page')).toBeInTheDocument();
  });
  it("links this year's hours by the department's year", () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    // Still 2026 in New York.
    vi.setSystemTime(new Date('2027-01-01T03:00:00Z'));
    render(<TrainingHoursSummaryWidget data={data} />);
    expect(screen.getByRole('link')).toHaveAttribute('href', expect.stringContaining('year=2026'));
  });
  it('associates every widget with training.manage', () => {
    expect(
      Object.values(TRAINING_WIDGET_METADATA).every(
        (x) => x.module === 'training' && x.permission === 'training.manage'
      )
    ).toBe(true);
  });
  it('includes the expiration window in navigation', () => {
    render(<UpcomingExpirationsWidget data={data} days={90} />);
    expect(screen.getByRole('link')).toHaveAttribute('href', expect.stringContaining('days=90'));
  });
  it('shows each expiry date beside its countdown', () => {
    render(<UpcomingExpirationsWidget data={data} days={90} />);
    expect(screen.getByText('Sep 1, 2026', { exact: false })).toHaveTextContent('Sep 1, 2026 · 11d');
  });
  it('formats completion and due dates rather than printing them raw', () => {
    const dated = {
      ...data,
      recent_completions: [
        {
          id: 'c1',
          member_id: 'm1',
          member_name: 'Example Member',
          course_name: 'Ladders',
          completion_date: '2026-11-20',
          hours_completed: 2,
        },
      ],
      requirements: [
        { id: 'r1', name: 'Annual Hours', due_date: '2026-12-31' },
        { id: 'r2', name: 'Rolling CPR', due_date: null },
      ],
    };
    render(
      <>
        <RecentCompletionsWidget data={dated} />
        <RequirementsStatusWidget data={dated} />
      </>
    );
    expect(screen.getByText('Nov 20, 2026')).toBeInTheDocument();
    expect(screen.getByText('Dec 31, 2026')).toBeInTheDocument();
    expect(screen.getByText('Ongoing')).toBeInTheDocument();
    expect(screen.queryByText('2026-11-20')).not.toBeInTheDocument();
    expect(screen.queryByText('2026-12-31')).not.toBeInTheDocument();
  });
  it('links validation state and does not require names in the count payload', () => {
    render(<PendingValidationWidget data={{ ...data, pending_validation: { count: 3 } }} />);
    expect(screen.getByRole('link')).toHaveAttribute(
      'href',
      expect.stringContaining('validation_state=pending_review')
    );
    expect(screen.queryByText('Example Member')).not.toBeInTheDocument();
  });
  it('reports the compliance percentage when requirements exist', () => {
    render(<ComplianceOverviewWidget data={data} />);
    expect(screen.getByText('50%')).toBeInTheDocument();
    expect(screen.getByText('1 of 2 graded members')).toBeInTheDocument();
  });
  it('shows the one-decimal figure the Admin hub shows, unrounded', () => {
    const twoOfThree = {
      ...data,
      stats: { ...data.stats, graded_members: 3, compliant_members: 2, compliance_percentage: 66.7 },
    };
    render(<ComplianceOverviewWidget data={twoOfThree} />);
    expect(screen.getByText('66.7%')).toBeInTheDocument();
  });
  it('counts only graded members, and names the not-applicable ones', () => {
    const mixed = {
      ...data,
      stats: { ...data.stats, tracked_members: 3, graded_members: 2, not_applicable_members: 1 },
    };
    render(<ComplianceOverviewWidget data={mixed} />);
    expect(screen.getByText('1 of 2 graded members · 1 not applicable')).toBeInTheDocument();
  });
  it('shows N/A, not 100%, when no requirement applies to any member', () => {
    const nothingApplies = {
      ...data,
      stats: {
        ...data.stats,
        graded_members: 0,
        not_applicable_members: 2,
        compliant_members: 0,
        compliance_percentage: null,
      },
    };
    render(<ComplianceOverviewWidget data={nothingApplies} />);
    expect(screen.getByText('N/A')).toBeInTheDocument();
    expect(screen.queryByText('100%')).not.toBeInTheDocument();
    expect(screen.getByText('No active requirement applies to any tracked member.')).toBeInTheDocument();
  });
  it('says compliance is not set up, not 100%, when no requirements exist', () => {
    const empty = {
      ...data,
      stats: { ...data.stats, active_requirements: 0, compliant_members: 2, compliance_percentage: 100 },
    };
    render(<ComplianceOverviewWidget data={empty} />);
    expect(screen.getByText('Not set up')).toBeInTheDocument();
    expect(screen.queryByText('100%')).not.toBeInTheDocument();
    expect(screen.getByRole('link')).toHaveAttribute('href', '/training/admin?page=setup&tab=requirements');
    // The section is Curriculum; there is no "Setup" to look for.
    expect(screen.getByText(/Add one under Curriculum › Requirements/)).toBeInTheDocument();
  });
});
