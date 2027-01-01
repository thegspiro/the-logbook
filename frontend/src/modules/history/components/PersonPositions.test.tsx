import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import toast from 'react-hot-toast';
import { useState } from 'react';
import { ConfirmProvider } from '../../../contexts/ConfirmContext';
import type { HistoricalMemberFullView, PositionHeldNow, ServicePeriodWrite } from '../types';

const mockReplacePeriods = vi.fn();

vi.mock('../services/api', () => ({
  historyService: { replacePeriods: (...args: unknown[]) => mockReplacePeriods(...args) as unknown },
}));
vi.mock('react-hot-toast', () => ({ default: { success: vi.fn(), error: vi.fn() } }));

import { PersonPositions, type PositionBeingEdited } from './PersonPositions';

const captain = (from: string, to: string) => ({
  id: 't1',
  name: 'Captain',
  held_from_date: from,
  held_from_precision: 'year',
  held_from_circa: false,
  held_to_date: to,
  held_to_precision: 'year',
  held_to_circa: false,
});

const period = (start: string, end: string | null, held: unknown[] = []) => ({
  id: `sp-${start}`,
  start_date: start,
  start_precision: 'year',
  start_circa: false,
  end_date: end,
  end_precision: 'year',
  end_circa: false,
  is_ongoing: false,
  notes: 'From the minute book',
  titles: held,
});

const titles = [
  { id: 't1', name: 'Captain', source: 'custom' as const, sort_order: 1, is_retired: false, usage_count: 1 },
  { id: 't2', name: 'Foreman', source: 'custom' as const, sort_order: 2, is_retired: false, usage_count: 0 },
];

const Harness = ({
  periods,
  listed = titles,
  heldNow = null,
  canEdit = true,
}: {
  periods: unknown[];
  listed?: typeof titles;
  heldNow?: PositionHeldNow[] | null;
  canEdit?: boolean;
}) => {
  const [editing, setEditing] = useState<PositionBeingEdited>(null);
  const person = {
    view: 'full',
    id: 'p1',
    can_edit: canEdit,
    revision_number: 4,
    publication_level: 'draft',
    service_periods: periods,
    held_now: heldNow,
  } as unknown as HistoricalMemberFullView;
  return (
    <ConfirmProvider>
      <PersonPositions
        person={person}
        titles={listed}
        onTitleAdded={vi.fn()}
        editing={editing}
        onEdit={setEditing}
        datesOpen={false}
        onChanged={() => setEditing(null)}
      />
    </ConfirmProvider>
  );
};

const saved = () => mockReplacePeriods.mock.calls[0]?.[1] as ServicePeriodWrite[];
const spells = (index = 0) =>
  saved()[index]?.titles?.map((t) => [t.title_id, t.held_from_date?.slice(0, 4), t.held_to_date?.slice(0, 4)]);

const add = async (name: string, from: string, to: string) => {
  await userEvent.click(screen.getByRole('button', { name: 'Add a position' }));
  await userEvent.click(screen.getByRole('button', { name }));
  if (from) await userEvent.type(screen.getByRole('textbox', { name: 'Held from' }), from);
  if (to) await userEvent.type(screen.getByRole('textbox', { name: 'Held to' }), to);
};

describe('PersonPositions', () => {
  beforeEach(() => {
    mockReplacePeriods.mockReset();
    mockReplacePeriods.mockResolvedValue({});
  });

  it('lists each time a position was held, in order', () => {
    render(
      <Harness
        periods={[
          period('2004-01-01', '2020-01-01', [
            captain('2014-01-01', '2017-01-01'),
            captain('2008-01-01', '2010-01-01'),
          ]),
        ]}
      />
    );
    expect(screen.getAllByRole('listitem').map((li) => li.textContent)).toEqual([
      'Captain2008 – 2010',
      'Captain2014 – 2017',
    ]);
  });

  it('adds the same position again and leaves the dates of service alone', async () => {
    render(<Harness periods={[period('2004-01-01', '2020-01-01', [captain('2008-01-01', '2010-01-01')])]} />);
    await add('Captain', '2014', '2017');
    await userEvent.click(screen.getByRole('button', { name: 'Save position' }));
    expect(spells()).toEqual([
      ['t1', '2008', '2010'],
      ['t1', '2014', '2017'],
    ]);
    expect(saved()[0]).toMatchObject({
      start_date: '2004-01-01',
      end_date: '2020-01-01',
      notes: 'From the minute book',
    });
    expect(mockReplacePeriods).toHaveBeenCalledWith('p1', expect.any(Array), 4, 'substantial', undefined);
  });

  it('names the row each position came from, and none for a new one', async () => {
    const held = { ...captain('2008-01-01', '2010-01-01'), held_id: 'row-1' };
    render(<Harness periods={[period('2004-01-01', '2020-01-01', [held])]} />);
    await add('Foreman', '2014', '2017');
    await userEvent.click(screen.getByRole('button', { name: 'Save position' }));
    expect(saved()[0]?.titles?.map((t) => t.held_id ?? null)).toEqual(['row-1', null]);
  });

  it('puts a position in the time its dates fall in, without asking', async () => {
    render(<Harness periods={[period('1950-01-01', '1960-01-01'), period('1970-01-01', '1980-01-01')]} />);
    await add('Foreman', '1972', '1975');
    expect(screen.queryByRole('combobox', { name: /Which time/ })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Save position' }));
    expect(spells(0)).toEqual([]);
    expect(spells(1)).toEqual([['t2', '1972', '1975']]);
  });

  it('asks which time it was when the dates do not say', async () => {
    render(<Harness periods={[period('1950-01-01', '1960-01-01'), period('1970-01-01', '1980-01-01')]} />);
    await add('Foreman', '', '');
    await userEvent.selectOptions(
      screen.getByRole('combobox', { name: 'Which time with the department was this?' }),
      '1970 – 1980'
    );
    await userEvent.click(screen.getByRole('button', { name: 'Save position' }));
    expect(spells(0)).toEqual([]);
    expect(spells(1)).toEqual([['t2', undefined, undefined]]);
  });

  it('records a position for someone whose dates of service are unknown', async () => {
    render(<Harness periods={[]} />);
    await add('Foreman', '1911', '');
    await userEvent.click(screen.getByRole('button', { name: 'Save position' }));
    expect(saved()).toHaveLength(1);
    expect(saved()[0]).toMatchObject({ start_date: null, end_date: null });
    expect(spells()).toEqual([['t2', '1911', undefined]]);
  });

  it('corrects one of two terms and leaves the other', async () => {
    // The list failed to load: the record still names what it holds.
    render(
      <Harness
        listed={[]}
        periods={[
          period('2004-01-01', '2020-01-01', [
            captain('2008-01-01', '2010-01-01'),
            captain('2014-01-01', '2017-01-01'),
          ]),
        ]}
      />
    );
    await userEvent.click(screen.getByRole('button', { name: 'Edit Captain, 2014 – 2017' }));
    const form = screen.getByRole('form', { name: 'Edit Captain' });
    const to = within(form).getByRole('textbox', { name: 'Held to' });
    await userEvent.clear(to);
    await userEvent.type(to, '2018');
    await userEvent.click(within(form).getByRole('button', { name: 'Save position' }));
    expect(spells()).toEqual([
      ['t1', '2008', '2010'],
      ['t1', '2014', '2018'],
    ]);
  });

  it('removes one term after asking', async () => {
    render(
      <Harness
        periods={[
          period('2004-01-01', '2020-01-01', [
            captain('2008-01-01', '2010-01-01'),
            captain('2014-01-01', '2017-01-01'),
          ]),
        ]}
      />
    );
    await userEvent.click(screen.getByRole('button', { name: 'Remove Captain, 2008 – 2010' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Remove position' }));
    expect(spells()).toEqual([['t1', '2014', '2017']]);
  });
});

describe('a member who is still serving', () => {
  const heldNow: PositionHeldNow[] = [
    { name: 'Captain', since: '2019-04-02', since_precision: 'day', since_circa: false },
  ];

  beforeEach(() => {
    mockReplacePeriods.mockReset();
    mockReplacePeriods.mockResolvedValue({});
  });

  it('shows what they hold now without a way to change it', () => {
    const current = { ...captain('2019-04-02', ''), held_to_date: null, is_current: true };
    render(<Harness periods={[period('2001-01-01', null, [current])]} heldNow={heldNow} />);
    const now = screen.getByRole('region', { name: 'Holds now' });
    expect(within(now).getByText('Captain')).toBeInTheDocument();
    expect(within(now).queryByRole('button')).not.toBeInTheDocument();
    expect(screen.getByText('No earlier positions recorded yet.')).toBeInTheDocument();
  });

  it('shows a reader who cannot edit what they hold now', () => {
    render(<Harness periods={[period('2001-01-01', null)]} heldNow={heldNow} canEdit={false} />);
    expect(within(screen.getByRole('region', { name: 'Holds now' })).getByText('Captain')).toBeInTheDocument();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });

  it('asks when they left a past position before it can be added', async () => {
    render(<Harness periods={[period('2001-01-01', null)]} heldNow={heldNow} />);
    await userEvent.click(screen.getByRole('button', { name: 'Add a past position' }));
    await userEvent.click(screen.getByRole('button', { name: 'Foreman' }));
    await userEvent.click(screen.getByRole('button', { name: 'Save position' }));
    expect(toast.error).toHaveBeenCalledWith('Enter when they left this position. A year is enough.');
    expect(mockReplacePeriods).not.toHaveBeenCalled();
  });
});
