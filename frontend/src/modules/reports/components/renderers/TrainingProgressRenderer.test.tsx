import { describe, it, expect, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import type { TrainingProgressReport } from '../../types';

vi.mock('../../../../hooks/useTimezone', () => ({ useTimezone: () => 'America/New_York' }));

import { TrainingProgressRenderer } from './TrainingProgressRenderer';

const report = {
  report_type: 'training_progress',
  total_enrollments: 1,
  average_progress: 40,
  status_summary: { on_hold: 1 },
  entries: [
    {
      member_id: 'm1',
      member_name: 'Dana Reyes',
      program_name: 'Recruit School',
      progress_percentage: 40,
      requirements_completed: 2,
      requirements_total: 5,
      status: 'on_hold',
      enrolled_at: '2026-03-01T12:00:00Z',
      target_completion: null,
    },
  ],
} as unknown as TrainingProgressReport;

describe('TrainingProgressRenderer', () => {
  it('prints the words for a status, not its code', () => {
    const { container } = render(<TrainingProgressRenderer data={report} />);

    expect(within(screen.getByRole('row', { name: /Dana Reyes/ })).getByText('On hold')).toBeInTheDocument();
    expect(screen.getByText(/^On hold:/)).toBeInTheDocument();
    expect(container.textContent).not.toMatch(/on_hold/i);
  });
});
