import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithRouter } from '../test/utils';
import type { HistoricalImportParseResponse, HistoricalImportParsedRow } from '../types/training';

const parseHistoricalImport = vi.fn();
const confirmHistoricalImport = vi.fn();
const recheckHistoricalImport = vi.fn();
const getCourses = vi.fn();

vi.mock('../services/api', () => ({
  trainingService: {
    parseHistoricalImport: (...args: unknown[]) => parseHistoricalImport(...args) as unknown,
    confirmHistoricalImport: (...args: unknown[]) => confirmHistoricalImport(...args) as unknown,
    recheckHistoricalImport: (...args: unknown[]) => recheckHistoricalImport(...args) as unknown,
    getCourses: (...args: unknown[]) => getCourses(...args) as unknown,
  },
}));

const toastSuccess = vi.fn();
const toastError = vi.fn();
vi.mock('react-hot-toast', () => ({
  default: {
    success: (...args: unknown[]) => toastSuccess(...args) as unknown,
    error: (...args: unknown[]) => toastError(...args) as unknown,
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
      notices: ['Row 2 skipped: Already recorded for 5/1/2019 (2 hours)'],
    });
  });

  it('counts only rows the confirm step will import', async () => {
    await upload(
      parsed([
        row(1),
        row(2, { duplicate_reason: 'Already recorded for 5/1/2019 (2 hours)' }),
        row(3, { review_reason: 'Already recorded for 5/1/2019 with 2 hours; this row has 3' }),
        row(4, { errors: ['Unreadable hours: two'] }),
      ])
    );

    expect(screen.getByText('1 record will be imported')).toBeInTheDocument();
    expect(screen.getByText('Already recorded for 5/1/2019 (2 hours)')).toBeInTheDocument();
    expect(
      screen.getByText(/Needs review: Already recorded for 5\/1\/2019 with 2 hours; this row has 3/)
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Needs Review (1)' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Already Recorded (1)' })).toBeInTheDocument();
  });

  it('imports a row held for review only once it is ticked', async () => {
    const user = await upload(
      parsed([row(1, { review_reason: 'Already recorded for 5/1/2019 with 2 hours; this row has 3' })])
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
    expect(screen.getByText('Row 2 skipped: Already recorded for 5/1/2019 (2 hours)')).toBeInTheDocument();
  });
});

describe('HistoricalImportPage wording', () => {
  beforeEach(() => {
    toastSuccess.mockReset();
    toastError.mockReset();
    parseHistoricalImport.mockReset();
    confirmHistoricalImport.mockReset();
    getCourses.mockReset();
    getCourses.mockResolvedValue([]);
  });

  it('writes dates the way the rest of the app does', async () => {
    await upload(parsed([row(1)]));

    expect(screen.getByText('5/1/2019')).toBeInTheDocument();
  });

  it('says a class the member failed earns no hours', async () => {
    await upload(parsed([row(1, { passed: false }), row(2, { passed: true })]));

    expect(screen.getByText('Ready. Did not pass, so no hours are credited')).toBeInTheDocument();
    expect(screen.getByText('Ready')).toBeInTheDocument();
  });

  it('counts every problem, not only the ones listed', async () => {
    const rows = Array.from({ length: 60 }, (_, i) => row(i + 1, { errors: ['Missing completion date'] }));
    await upload({ ...parsed([row(61), ...rows]), parse_errors: ['Row 1: Missing completion date', 'And 59 more'] });

    expect(screen.getByRole('heading', { name: 'Warnings (60)' })).toBeInTheDocument();
  });

  it('counts one imported row as one', async () => {
    confirmHistoricalImport.mockResolvedValue({
      total: 1,
      imported: 1,
      skipped: 0,
      failed: 0,
      errors: [],
      notices: [],
    });
    const user = await upload(parsed([row(1)]));
    await user.click(screen.getByRole('button', { name: 'Confirm Import' }));

    expect(await screen.findByText('Imported 1 of 1 row.')).toBeInTheDocument();
    expect(toastSuccess).toHaveBeenCalledWith('Imported 1 training record');
  });

  it('says so when the courses to map to could not be loaded', async () => {
    getCourses.mockRejectedValue(new Error('offline'));
    await upload(parsed([row(1)]));

    expect(toastError).toHaveBeenCalledWith(expect.stringContaining('Your courses could not be loaded'));
  });
});

describe('HistoricalImportPage after mapping courses', () => {
  const stored = 'Already recorded for 5/1/2019 with 2 hours; this row has 3';
  const unmatched = row(1, { course_name: 'Pump class', course_matched: false, hours_completed: 3 });
  delete unmatched.matched_course_id;

  beforeEach(() => {
    parseHistoricalImport.mockReset();
    recheckHistoricalImport.mockReset();
    getCourses.mockReset();
    parseHistoricalImport.mockResolvedValue({
      ...parsed([unmatched]),
      courses_matched: 0,
      unmatched_courses: [{ csv_course_name: 'Pump class', occurrences: 1 }],
    });
    getCourses.mockResolvedValue([{ id: 'pump-1', name: 'Pump Operations', code: 'PUMP-1' }]);
    recheckHistoricalImport.mockResolvedValue({ rows: [{ ...unmatched, review_reason: stored }] });
  });

  async function mapToPumpOperations() {
    const user = userEvent.setup();
    renderWithRouter(<HistoricalImportPage />);
    await user.upload(screen.getByLabelText('Choose File'), new File(['x'], 'history.csv', { type: 'text/csv' }));
    await user.click(await screen.findByRole('button', { name: 'Map to Existing' }));
    await user.click(await screen.findByRole('button', { name: /Pump Operations/ }));
    await user.click(screen.getByRole('button', { name: /Continue to Preview/ }));
    await screen.findByText('Confirm Import');
    return user;
  }

  it('checks the rows again against the mapped course before the preview', async () => {
    await mapToPumpOperations();

    expect(recheckHistoricalImport).toHaveBeenCalledTimes(1);
    const request = recheckHistoricalImport.mock.calls[0]?.[0] as {
      rows: HistoricalImportParsedRow[];
      course_mappings: { action: string; existing_course_id?: string }[];
    };
    expect(request.rows.map((r) => r.row_number)).toEqual([1]);
    expect(request.course_mappings).toEqual([
      expect.objectContaining({ action: 'map_existing', existing_course_id: 'pump-1' }),
    ]);
    expect(screen.getByText(new RegExp(`Needs review: ${stored}`))).toBeInTheDocument();
    expect(screen.getByText('0 records will be imported')).toBeInTheDocument();
  });

  it('checks again from the parsed rows, keeping only the approvals', async () => {
    recheckHistoricalImport.mockResolvedValueOnce({
      rows: [{ ...unmatched, errors: ["Course 'Pump class' is not in this organization's catalog"] }],
    });
    const user = await mapToPumpOperations();

    await user.click(screen.getByRole('button', { name: /Back/ }));
    await user.click(screen.getByRole('button', { name: /Continue to Preview/ }));
    await screen.findByText(new RegExp(`Needs review: ${stored}`));
    await user.click(screen.getByRole('checkbox', { name: 'Import anyway' }));
    await user.click(screen.getByRole('button', { name: /Back/ }));
    await user.click(screen.getByRole('button', { name: /Continue to Preview/ }));
    await screen.findByText('Confirm Import');

    const third = recheckHistoricalImport.mock.calls[2]?.[0] as { rows: HistoricalImportParsedRow[] };
    expect(third.rows[0]?.errors).toEqual([]);
    expect(third.rows[0]?.review_reason).toBe(stored);
    expect(third.rows[0]?.import_anyway).toBe(true);
  });
});
