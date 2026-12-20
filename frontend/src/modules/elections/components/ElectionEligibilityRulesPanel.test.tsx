/**
 * An election's own voter rules: editable until voting opens, saved with the
 * election, and shown as fixed once it is open.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithRouter } from '../../../test/utils';
import type { Election, VoterRow } from '../../../types/election';

const updateElection = vi.fn();

vi.mock('../../../services/api', () => ({
  electionService: {
    updateElection: (...args: unknown[]) => updateElection(...args) as unknown,
  },
}));

vi.mock('react-hot-toast', () => ({
  default: { success: vi.fn(), error: vi.fn() },
}));

import { ElectionEligibilityRulesPanel } from './ElectionEligibilityRulesPanel';

const baseElection = {
  id: 'elec-1',
  status: 'draft',
  eligibility_rules: {
    attendance: { mode: 'count', min_meetings: 6, of_last_meetings: 12, meeting_types: ['business'] },
    waiting_periods: {},
  },
} as unknown as Election;

describe('ElectionEligibilityRulesPanel', () => {
  beforeEach(() => {
    updateElection.mockReset();
    updateElection.mockImplementation((_id: string, data: Partial<Election>) =>
      Promise.resolve({ ...baseElection, ...data })
    );
  });

  describe("the department's rows", () => {
    // Stored as MySQL returns a JSON object: keys sorted, not in the order
    // written, and holding only the types that have rules of their own.
    const typedElection = {
      ...baseElection,
      eligibility_rules: {
        version: 2,
        attendance: { mode: 'none' },
        types: {
          life: { may_vote: true, wait: null, attendance: [] },
          regular: { may_vote: true, wait: null, attendance: [] },
          senior_firefighter: { may_vote: false, wait: null, attendance: [] },
        },
      },
    } as unknown as Election;
    const voterRows: VoterRow[] = [
      { key: 'regular', label: 'Regular', decided_by: 'status' },
      { key: 'life', label: 'Life', decided_by: 'status' },
      { key: 'senior_firefighter', label: 'Senior Firefighter', decided_by: 'status', counts_as: 'regular' },
      { key: 'cadet', label: 'Cadet', decided_by: 'status', counts_as: 'regular' },
    ];

    it('lists every row from Election Settings, in its order and with its names', () => {
      renderWithRouter(
        <ElectionEligibilityRulesPanel election={typedElection} voterRows={voterRows} onUpdate={vi.fn()} />
      );
      const legends = screen.getAllByText(/ members$/, { selector: 'legend' }).map((legend) => legend.textContent);
      expect(legends).toEqual(['Regular members', 'Life members', 'Senior Firefighter members', 'Cadet members']);
    });

    it('says which row judges a tier that has no rules of its own yet', () => {
      renderWithRouter(
        <ElectionEligibilityRulesPanel election={typedElection} voterRows={voterRows} onUpdate={vi.fn()} />
      );
      const cadet = screen.getByRole('group', { name: 'Cadet members' });
      expect(cadet).toHaveTextContent('Not set yet, so these members are judged by the Regular row.');
    });
  });

  it('saves a changed rule onto the election', async () => {
    const user = userEvent.setup();
    const onUpdate = vi.fn();
    renderWithRouter(<ElectionEligibilityRulesPanel election={baseElection} onUpdate={onUpdate} />);

    const save = screen.getByRole('button', { name: 'Save voter rules' });
    expect(save).toBeDisabled();

    await user.selectOptions(screen.getByLabelText('Administrative members'), 'months');
    await user.click(save);

    await waitFor(() => expect(onUpdate).toHaveBeenCalled());
    expect(updateElection).toHaveBeenCalledWith('elec-1', {
      eligibility_rules: {
        attendance: { mode: 'count', min_meetings: 6, of_last_meetings: 12, meeting_types: ['business'] },
        waiting_periods: { administrative: { mode: 'months', months: 12 } },
      },
      // Sent with every save: the server keeps it only while the rules differ.
      eligibility_override_reason: null,
    });
  });

  it('saves the reason the rules differ', async () => {
    const user = userEvent.setup();
    const onUpdate = vi.fn();
    renderWithRouter(<ElectionEligibilityRulesPanel election={baseElection} onUpdate={onUpdate} />);

    await user.type(screen.getByLabelText('Why these rules differ from the defaults'), '  Bylaws Article IV ');
    await user.click(screen.getByRole('button', { name: 'Save voter rules' }));

    await waitFor(() => expect(onUpdate).toHaveBeenCalled());
    expect(updateElection).toHaveBeenCalledWith(
      'elec-1',
      expect.objectContaining({ eligibility_override_reason: 'Bylaws Article IV' })
    );
  });

  it('shows the reason once voting is open', () => {
    renderWithRouter(
      <ElectionEligibilityRulesPanel
        election={{ ...baseElection, status: 'open', eligibility_override_reason: 'Bylaws Article IV' }}
        onUpdate={vi.fn()}
      />
    );
    expect(screen.getByTestId('election-override-reason')).toHaveTextContent('Bylaws Article IV');
  });

  it('discards an unsaved change', async () => {
    const user = userEvent.setup();
    renderWithRouter(<ElectionEligibilityRulesPanel election={baseElection} onUpdate={vi.fn()} />);

    await user.selectOptions(screen.getByLabelText('Requirement'), 'none');
    await user.click(screen.getByRole('button', { name: 'Discard changes' }));

    expect(screen.getByLabelText('Requirement')).toHaveValue('count');
    expect(screen.getByRole('button', { name: 'Save voter rules' })).toBeDisabled();
  });

  it('says a waived meeting shortens the meeting-count look-back (owner decision, 2026-11-13)', async () => {
    const user = userEvent.setup();
    renderWithRouter(<ElectionEligibilityRulesPanel election={baseElection} onUpdate={vi.fn()} />);

    const hint = /6 of the last 12 with one waived means 6 of the other 11/;
    expect(screen.getByText(hint)).toBeInTheDocument();

    await user.selectOptions(screen.getByLabelText('Requirement'), 'percent');
    expect(screen.queryByText(hint)).not.toBeInTheDocument();
  });

  it('shows the rules as fixed once voting is open', () => {
    renderWithRouter(
      <ElectionEligibilityRulesPanel election={{ ...baseElection, status: 'open' }} onUpdate={vi.fn()} />
    );

    expect(screen.queryByRole('button', { name: 'Save voter rules' })).not.toBeInTheDocument();
    expect(screen.getByText('Attended at least 6 of their last 12 business meetings')).toBeInTheDocument();
  });

  it('asks before moving the election to the annual meeting, then lets the server re-apply its rules', async () => {
    const user = userEvent.setup();
    const onUpdate = vi.fn();
    renderWithRouter(<ElectionEligibilityRulesPanel election={baseElection} onUpdate={onUpdate} />);

    await user.selectOptions(screen.getByLabelText('Kind of vote'), 'annual');
    await user.click(await screen.findByRole('button', { name: 'Keep current rules' }));
    expect(updateElection).not.toHaveBeenCalled();

    await user.selectOptions(screen.getByLabelText('Kind of vote'), 'annual');
    await user.click(await screen.findByRole('button', { name: 'Change and replace rules' }));
    await waitFor(() => expect(onUpdate).toHaveBeenCalled());
    expect(updateElection).toHaveBeenCalledWith('elec-1', { meeting_kind: 'annual' });
  });
});
