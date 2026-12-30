import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import { renderWithRouter } from '../../../test/utils';
import userEvent from '@testing-library/user-event';
import type { ComplianceRoster as Roster } from '../types';

const mockGetRoster = vi.fn();

vi.mock('../services/api', () => ({
  medicalScreeningService: {
    getComplianceRoster: (...a: unknown[]) => mockGetRoster(...a) as unknown,
  },
}));

import { ComplianceRoster } from './ComplianceRoster';

const roster = (overrides: Partial<Roster> = {}): Roster => ({
  total_requirements: 2,
  total_subjects: 3,
  not_compliant: 1,
  expiring_soon: 1,
  compliant: 1,
  awaiting_result: 0,
  follow_up: 0,
  missing_birthday: 0,
  rows: [
    {
      subject_id: 'u-1',
      subject_name: 'Cal Cole',
      subject_type: 'user',
      compliant_count: 1,
      non_compliant_count: 1,
      expiring_soon_count: 0,
      awaiting_result_count: 0,
      follow_up_count: 0,
      missing_birthday: false,
      standing: 'not_compliant',
    },
    {
      subject_id: 'p-1',
      subject_name: 'Eve Ewing',
      subject_type: 'prospect',
      compliant_count: 2,
      non_compliant_count: 0,
      expiring_soon_count: 1,
      awaiting_result_count: 0,
      follow_up_count: 0,
      missing_birthday: false,
      standing: 'expiring_soon',
    },
  ],
  ...overrides,
});

describe('ComplianceRoster', () => {
  beforeEach(() => {
    // The filter is in the URL, which outlives a test.
    window.history.replaceState({}, '', '/');
    mockGetRoster.mockReset();
    mockGetRoster.mockResolvedValue(roster());
  });

  it('lists everyone with the totals and each standing', async () => {
    renderWithRouter(<ComplianceRoster onOpen={vi.fn()} />);

    expect(await screen.findByText('Cal Cole')).toBeInTheDocument();
    expect(mockGetRoster).toHaveBeenCalledWith(undefined);
    expect(screen.getByText('1 of 2 met · 1 not met')).toBeInTheDocument();
    expect(screen.getByText('Not compliant', { selector: 'span' })).toBeInTheDocument();
    expect(screen.getByText('Prospect')).toBeInTheDocument();
  });

  it('asks the server for only the overdue rows when filtered to not compliant', async () => {
    const user = userEvent.setup();
    renderWithRouter(<ComplianceRoster onOpen={vi.fn()} />);
    await screen.findByText('Cal Cole');

    mockGetRoster.mockResolvedValue(roster({ rows: [] }));
    await user.selectOptions(screen.getByLabelText('Show'), 'not_compliant');

    await waitFor(() => expect(mockGetRoster).toHaveBeenLastCalledWith('not_compliant'));
    expect(await screen.findByText('Nobody matches this filter.')).toBeInTheDocument();
  });

  it('keeps the rows of the filter on screen when an older request lands last', async () => {
    const user = userEvent.setup();
    renderWithRouter(<ComplianceRoster onOpen={vi.fn()} />);
    await screen.findByText('Cal Cole');

    let resolveOverdue: (value: Roster) => void = () => undefined;
    mockGetRoster.mockImplementationOnce(
      () =>
        new Promise<Roster>((resolve) => {
          resolveOverdue = resolve;
        })
    );
    mockGetRoster.mockResolvedValueOnce(roster({ rows: [] }));
    await user.selectOptions(screen.getByLabelText('Show'), 'not_compliant');
    await user.selectOptions(screen.getByLabelText('Show'), 'compliant');
    expect(await screen.findByText('Nobody matches this filter.')).toBeInTheDocument();

    resolveOverdue(roster());
    await waitFor(() => expect(mockGetRoster).toHaveBeenCalledTimes(3));
    await new Promise((settle) => setTimeout(settle, 0));
    expect(screen.queryByText('Cal Cole')).not.toBeInTheDocument();
    expect(screen.getByText('Nobody matches this filter.')).toBeInTheDocument();
  });

  it('opens a row as the subject it names', async () => {
    const onOpen = vi.fn();
    const user = userEvent.setup();
    renderWithRouter(<ComplianceRoster onOpen={onOpen} />);

    await user.click(await screen.findByRole('button', { name: 'View Eve Ewing compliance' }));
    expect(onOpen).toHaveBeenCalledWith({ type: 'prospect', id: 'p-1', name: 'Eve Ewing' });
  });

  it('does not present a department with no requirements as compliant', async () => {
    mockGetRoster.mockResolvedValue(
      roster({ total_requirements: 0, not_compliant: 0, expiring_soon: 0, compliant: 0, rows: [] })
    );
    renderWithRouter(<ComplianceRoster onOpen={vi.fn()} />);

    expect(await screen.findByText(/No screening requirements are active/)).toBeInTheDocument();
    expect(screen.queryByLabelText('Show')).not.toBeInTheDocument();
  });

  // App review B1 pass 7, MS2-12: each row is graded on the requirements its
  // positions bring, so the department's total was the wrong denominator: a
  // member meeting both that apply read "2 of 3 met" beside "Compliant".
  it('counts a row against the requirements that apply to that person', async () => {
    mockGetRoster.mockReset();
    mockGetRoster.mockResolvedValue(
      roster({
        total_requirements: 3,
        rows: [
          {
            subject_id: 'u-2',
            subject_name: 'Dee Dunn',
            subject_type: 'user',
            compliant_count: 2,
            non_compliant_count: 0,
            expiring_soon_count: 0,
            awaiting_result_count: 0,
            follow_up_count: 0,
            missing_birthday: false,
            standing: 'compliant',
          },
          {
            subject_id: 'u-3',
            subject_name: 'Gil Gray',
            subject_type: 'user',
            compliant_count: 0,
            non_compliant_count: 0,
            expiring_soon_count: 0,
            awaiting_result_count: 0,
            follow_up_count: 0,
            missing_birthday: false,
            standing: 'not_applicable',
          },
        ],
      })
    );
    renderWithRouter(<ComplianceRoster onOpen={vi.fn()} />);

    expect(await screen.findByText('2 of 2 met')).toBeInTheDocument();
    expect(screen.getByText('No requirement applies')).toBeInTheDocument();
    expect(screen.queryByText(/of 3 met/)).not.toBeInTheDocument();
  });

  it('opens on the filter the reminder email links to', async () => {
    window.history.replaceState({}, '', '/?tab=compliance&standing=awaiting_result');
    mockGetRoster.mockResolvedValue(roster({ awaiting_result: 4 }));
    renderWithRouter(<ComplianceRoster onOpen={vi.fn()} />);

    expect(await screen.findByLabelText('Show')).toHaveValue('awaiting_result');
    expect(mockGetRoster).toHaveBeenCalledWith('awaiting_result');
    expect(await screen.findByText('4')).toBeInTheDocument();
  });

  it('points out people with no birthday on file and lists them on request', async () => {
    const user = userEvent.setup();
    mockGetRoster.mockResolvedValue(roster({ missing_birthday: 2 }));
    renderWithRouter(<ComplianceRoster onOpen={vi.fn()} />);

    expect(await screen.findByText(/2 people have no birthday on file/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Show them' }));
    await waitFor(() => expect(mockGetRoster).toHaveBeenLastCalledWith('missing_birthday'));
  });
});
