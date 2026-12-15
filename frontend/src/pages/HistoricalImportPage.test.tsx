import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithRouter } from '../test/utils';
import type { HistoricalImportParseResponse, HistoricalImportParsedRow } from '../types/training';

const parseHistoricalImport = vi.fn();
const confirmHistoricalImport = vi.fn();
const getCourses = vi.fn();

vi.mock('../services/api', () => ({
  trainingService: {
    parseHistoricalImport: (...args: unknown[]) => parseHistoricalImport(...args) as unknown,
    confirmHistoricalImport: (...args: unknown[]) => confirmHistoricalImport(...args) as unknown,
    getCourses: (...args: unknown[]) => getCourses(...args) as unknown,
  },
}));

import HistoricalImportPage from './HistoricalImportPage';

const row = (number: number, fields: Partial<HistoricalImportParsedRow> = {}): HistoricalImportParsedRow => ({
  row_number: number,
  email: `m${number}@dept.test`,
  user_id: `user-${number}`,
  matched_member_name: `Member ${number}`,
  member_matched: true,
  course_name: 'Hazmat',
  course_matched: true,
  matched_course_id: 'course-1',
  completion_date: '2019-05-01',
  hours_completed: 2,
  errors: [],
  ...fields,
});

const parsed = (rows: HistoricalImportParsedRow[]): HistoricalImportParseResponse => ({
  total_rows: rows.length,
  valid_rows: 0,
  members_matched: rows.length,
  members_unmatched: 0,
  courses_matched: rows.length,
  unmatched_courses: [],
  column_headers: ['email', 'course_name', 'completion_date', 'hours'],
  rows,
  parse_errors: [],
});

async function upload(response: HistoricalImportParseResponse) {
  parseHistoricalImport.mockResolvedValue(response);
  const user = userEvent.setup();
  renderWithRouter(<HistoricalImportPage />);
  const input = screen.getByLabelText('Choose File');
  await user.upload(input, new File(['x'], 'history.csv', { type: 'text/csv' }));
  await screen.findByText('Confirm Import');
  return user;
}

describe('HistoricalImportPage preview', () => {
  beforeEach(() => {
    parseHistoricalImport.mockReset();
    confirmHistoricalImport.mockReset();
    getCourses.mockReset();
    getCourses.mockResolvedValue([]);
    confirmHistoricalImport.mockResolvedValue({
      total: 1,
      imported: 0,
      skipped: 1,
      failed: 0,
      errors: [],
      notices: ['Row 2 skipped: Already recorded for 2019-05-01 (2 hours)'],
    });
  });

  it('counts only rows the confirm step will import', async () => {
    await upload(
      parsed([
        row(1),
        row(2, { duplicate_reason: 'Already recorded for 2019-05-01 (2 hours)' }),
        row(3, { review_reason: 'Already recorded for 2019-05-01 with 2 hours; this row has 3' }),
        row(4, { errors: ['Unreadable hours: two'] }),
      ])
    );

    expect(screen.getByText('1 record will be imported')).toBeInTheDocument();
    expect(screen.getByText('Already recorded for 2019-05-01 (2 hours)')).toBeInTheDocument();
    expect(
      screen.getByText(/Needs review: Already recorded for 2019-05-01 with 2 hours; this row has 3/)
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Needs Review (1)' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Already Recorded (1)' })).toBeInTheDocument();
  });

  it('imports a row held for review only once it is ticked', async () => {
    const user = await upload(
      parsed([row(1, { review_reason: 'Already recorded for 2019-05-01 with 2 hours; this row has 3' })])
    );
    expect(screen.getByText('0 records will be imported')).toBeInTheDocument();

    await user.click(screen.getByRole('checkbox', { name: 'Import anyway' }));
    expect(screen.getByText('1 record will be imported')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Confirm Import' }));
    await waitFor(() => expect(confirmHistoricalImport).toHaveBeenCalledTimes(1));
    const request = confirmHistoricalImport.mock.calls[0]?.[0] as { rows: HistoricalImportParsedRow[] };
    expect(request.rows[0]?.import_anyway).toBe(true);
  });

  it('lists the rows the import skipped, with the reason', async () => {
    const user = await upload(parsed([row(1)]));
    await user.click(screen.getByRole('button', { name: 'Confirm Import' }));

    expect(await screen.findByRole('heading', { name: 'Skipped' })).toBeInTheDocument();
    expect(screen.getByText('Row 2 skipped: Already recorded for 2019-05-01 (2 hours)')).toBeInTheDocument();
  });
});
