import { describe, it, expect } from 'vitest';
import { screen } from '@testing-library/react';
import { renderWithRouter } from '../../../test/utils';
import { ReportContentDisplay } from './ReportContentDisplay';
import type { ShiftCompletionReport } from '../../../types/training';

const report = { performance_rating: 2, call_types: [] } as unknown as ShiftCompletionReport;

describe('ReportContentDisplay — the rating', () => {
  it('reads in the department’s own words when it rates by named level', () => {
    renderWithRouter(
      <ReportContentDisplay
        report={report}
        scoreLabels={{ '1': 'Not yet', '2': 'Ready' }}
        ratingLabel="Readiness"
        ratingScaleType="competency"
      />
    );

    expect(screen.getByText('Readiness')).toBeInTheDocument();
    expect(screen.getByText('Ready')).toBeInTheDocument();
    expect(screen.queryByRole('img', { name: 'Rating: 2 out of 5' })).not.toBeInTheDocument();
  });

  it('is stars by default', () => {
    renderWithRouter(<ReportContentDisplay report={report} />);

    expect(screen.getByRole('img', { name: 'Rating: 2 out of 5' })).toBeInTheDocument();
  });
});
