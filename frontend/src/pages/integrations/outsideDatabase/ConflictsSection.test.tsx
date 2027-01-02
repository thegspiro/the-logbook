import { beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithRouter } from '../../../test/utils';
import type { OutsideConflict } from '../../../modules/integrations/types/outsideDatabase';

const listConflicts = vi.fn();
const settleConflict = vi.fn();

vi.mock('../../../modules/integrations/services/outsideDatabaseApi', () => ({
  outsideDatabaseService: {
    listConflicts: (...args: unknown[]) => listConflicts(...args) as unknown,
    settleConflict: (...args: unknown[]) => settleConflict(...args) as unknown,
  },
}));

import { ConflictsSection } from './ConflictsSection';

const hours: OutsideConflict = {
  id: 'c-1',
  kind: 'hours',
  reason: 'changed',
  person: 'Ann Lee',
  title: 'Shift',
  on_date: '2026-11-01',
  theirs: { 'Shift Hours': '12' },
  ours: { 'Shift Hours': '4' },
  can_use_theirs: false,
  found_at: '2027-01-02T08:40:00Z',
};
const signup: OutsideConflict = {
  ...hours,
  id: 'c-2',
  kind: 'signups',
  reason: 'answer_differs',
  person: 'Bob Diaz',
  title: 'Pancake Breakfast',
  theirs: { Answer: 'Not going' },
  ours: { Answer: 'Going' },
  can_use_theirs: true,
};

describe('ConflictsSection', () => {
  beforeEach(() => {
    listConflicts.mockReset();
    listConflicts.mockResolvedValue({ total: 2, conflicts: [hours, signup] });
    settleConflict.mockReset();
    settleConflict.mockResolvedValue({ total: 1, conflicts: [hours] });
  });

  it('shows nothing when nothing differs', async () => {
    listConflicts.mockResolvedValue({ total: 0, conflicts: [] });
    renderWithRouter(<ConflictsSection pulled={0} />);
    await vi.waitFor(() => expect(listConflicts).toHaveBeenCalledTimes(1));
    expect(screen.queryByRole('region')).not.toBeInTheDocument();
  });

  it('shows both sides, and uses theirs only where that is possible', async () => {
    const user = userEvent.setup();
    renderWithRouter(<ConflictsSection pulled={0} />);
    const region = await screen.findByRole('region', { name: '2 records to decide on' });
    const [first, second] = within(region).getAllByRole('listitem');
    expect(first).toHaveTextContent('Ann Lee · Shift, 11/1/2026');
    expect(first).toHaveTextContent('Shift Hours: 4');
    expect(first).toHaveTextContent('Shift Hours: 12');
    expect(first).toHaveTextContent('correct the hours in The Logbook first');
    expect(within(first as HTMLElement).queryByRole('button', { name: /Use theirs/ })).not.toBeInTheDocument();
    expect(second).toHaveTextContent('Answered differently in each');
    await user.click(screen.getByRole('button', { name: 'Use theirs for Bob Diaz, Pancake Breakfast' }));
    expect(settleConflict).toHaveBeenCalledWith('c-2', true);
    expect(await screen.findByRole('region', { name: '1 record to decide on' })).toBeInTheDocument();
  });

  it("keeps The Logbook's, and says why when that fails", async () => {
    const user = userEvent.setup();
    settleConflict.mockRejectedValue(new Error('That one is already settled.'));
    renderWithRouter(<ConflictsSection pulled={0} />);
    await user.click(await screen.findByRole('button', { name: "Keep The Logbook's for Ann Lee, Shift" }));
    expect(settleConflict).toHaveBeenCalledWith('c-1', false);
    expect(await screen.findByRole('alert')).toHaveTextContent('already settled');
  });

  it('names a withdrawn sign-up by what its button does', async () => {
    listConflicts.mockResolvedValue({ total: 1, conflicts: [{ ...signup, reason: 'gone', theirs: {} }] });
    renderWithRouter(<ConflictsSection pulled={0} />);
    const button = await screen.findByRole('button', { name: /^Record as not going for Bob Diaz/ });
    expect(button).toHaveTextContent('Record as not going');
  });
});
