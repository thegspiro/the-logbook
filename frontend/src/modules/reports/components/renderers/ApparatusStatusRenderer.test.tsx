import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { ApparatusStatusRenderer } from './ApparatusStatusRenderer';
import type { ApparatusStatusReport } from '../../types';

const report: ApparatusStatusReport = {
  report_type: 'apparatus_status',
  generated_at: '2026-12-01T00:00:00Z',
  total_apparatus: 6,
  in_service_count: 1,
  out_of_service_count: 2,
  other_status_count: 3,
  maintenance_due_count: 7,
  inspections_due_count: 8,
  entries: [
    { apparatus_id: 'a1', name: 'E1', apparatus_type: 'Engine', status: 'In Service', open_work_orders: 0 },
    { apparatus_id: 'a2', name: 'E2', apparatus_type: 'Engine', status: 'Out of Service', open_work_orders: 0 },
  ],
};

describe('ApparatusStatusRenderer', () => {
  it('colours a status by the name the report carries', () => {
    render(<ApparatusStatusRenderer data={report} />);

    expect(screen.getAllByText('In Service').map((el) => el.className)).toContainEqual(
      expect.stringContaining('bg-green-500/20')
    );
    expect(screen.getAllByText('Out of Service').map((el) => el.className)).toContainEqual(
      expect.stringContaining('bg-red-500/20')
    );
  });

  it('counts maintenance, inspections and other statuses apart', () => {
    const { container } = render(<ApparatusStatusRenderer data={report} />);

    expect(container).toHaveTextContent(/3Other Status7Maintenance Due8Inspections Due/);
  });
});
