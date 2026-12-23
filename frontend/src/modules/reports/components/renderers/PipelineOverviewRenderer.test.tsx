import { describe, it, expect } from 'vitest';
import { screen } from '@testing-library/react';
import { renderWithRouter } from '../../../../test/utils';
import type { PipelineOverviewReport } from '../../types';
import { PipelineOverviewRenderer } from './PipelineOverviewRenderer';

const report: PipelineOverviewReport = {
  report_type: 'pipeline_overview',
  generated_at: '2026-06-01T12:00:00Z',
  pipeline_name: 'Recruit',
  total_applicants: 2,
  active_applicants: 1,
  converted_count: 0,
  rejected_count: 0,
  withdrawn_count: 0,
  on_hold_count: 1,
  avg_days_to_convert: null,
  conversion_rate: null,
  yearly_trends: [],
  referral_sources: [],
  groups: [],
  prospects: [
    {
      name: 'Riley Bishop',
      email: 'riley@example.org',
      status: 'on_hold',
      current_stage: 'Interview',
      current_group: '',
      days_in_pipeline: 12,
    },
  ],
};

describe('PipelineOverviewRenderer', () => {
  it('names statuses as the applicant screens do, and shows no figure where nobody was decided', () => {
    renderWithRouter(<PipelineOverviewRenderer data={report} />);

    expect(screen.getAllByText('On Hold').length).toBeGreaterThan(1);
    expect(screen.queryByText('on_hold')).not.toBeInTheDocument();
    expect(screen.queryByText(/null|^0%$/)).not.toBeInTheDocument();
    expect(screen.getAllByText('—').length).toBeGreaterThanOrEqual(2);
  });
});
