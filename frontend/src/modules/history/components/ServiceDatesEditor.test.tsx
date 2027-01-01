import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ConfirmProvider } from '../../../contexts/ConfirmContext';
import type { HistoricalMemberFullView, ServicePeriodWrite } from '../types';

const mockReplacePeriods = vi.fn();

vi.mock('../services/api', () => ({
  historyService: { replacePeriods: (...args: unknown[]) => mockReplacePeriods(...args) as unknown },
}));
vi.mock('react-hot-toast', () => ({ default: { success: vi.fn(), error: vi.fn() } }));

import { ServiceDatesEditor } from './ServiceDatesEditor';

const period = {
  id: 'sp1',
  start_date: '1950-01-01',
  start_precision: 'year',
  start_circa: false,
  end_date: '1990-01-01',
  end_precision: 'year',
  end_circa: false,
  is_ongoing: false,
  notes: null,
  titles: [
    { id: 't1', name: 'Captain', held_from_date: '1960-01-01', held_from_precision: 'year', held_from_circa: false },
    { id: 't1', name: 'Captain', held_from_date: '1975-01-01', held_from_precision: 'year', held_from_circa: false },
  ],
};

const personWith = (service_periods: unknown[]) =>
  ({
    id: 'p1',
    revision_number: 4,
    publication_level: 'draft',
    service_periods,
  }) as unknown as HistoricalMemberFullView;

const renderEditor = (periods: unknown[] = [period], onCancel = vi.fn()) =>
  render(
    <ConfirmProvider>
      <ServiceDatesEditor person={personWith(periods)} onSaved={vi.fn()} onCancel={onCancel} />
    </ConfirmProvider>
  );

const saved = () => mockReplacePeriods.mock.calls[0]?.[1] as ServicePeriodWrite[];

describe('ServiceDatesEditor', () => {
  beforeEach(() => {
    mockReplacePeriods.mockReset();
    mockReplacePeriods.mockResolvedValue(personWith([period]));
  });

  it('changes the dates and sends back every position as it was, one held twice included', async () => {
    renderEditor();
    const left = screen.getByRole('textbox', { name: 'Left' });
    await userEvent.clear(left);
    await userEvent.type(left, '1985');
    await userEvent.click(screen.getByRole('button', { name: 'Save dates' }));
    expect(saved()).toHaveLength(1);
    expect(saved()[0]).toMatchObject({ start_date: '1950-01-01', end_date: '1985-01-01' });
    expect(saved()[0]?.titles?.map((t) => [t.title_id, t.held_from_date])).toEqual([
      ['t1', '1960-01-01'],
      ['t1', '1975-01-01'],
    ]);
    // The revision the form was opened on.
    expect(mockReplacePeriods).toHaveBeenCalledWith('p1', expect.any(Array), 4, 'substantial', undefined);
  });

  it('opens on a row to fill in when no dates are on file', async () => {
    renderEditor([]);
    await userEvent.type(screen.getByRole('textbox', { name: 'Joined' }), '1932');
    await userEvent.click(screen.getByRole('button', { name: 'Save dates' }));
    expect(saved()).toEqual([expect.objectContaining({ start_date: '1932-01-01', end_date: null })]);
  });

  it('adds another time for someone who left and came back', async () => {
    renderEditor();
    await userEvent.click(screen.getByRole('button', { name: 'They left and came back' }));
    const second = screen.getByRole('group', { name: 'Time 2 with the department' });
    await userEvent.type(within(second).getByRole('textbox', { name: 'Joined' }), '1994');
    await userEvent.click(screen.getByRole('button', { name: 'Save dates' }));
    expect(saved().map((p) => p.start_date)).toEqual(['1950-01-01', '1994-01-01']);
  });

  it('says what goes with a period before removing it', async () => {
    renderEditor();
    await userEvent.click(screen.getByRole('button', { name: 'Remove these dates' }));
    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveTextContent('2 positions are recorded in this period');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Remove dates' }));
    await userEvent.click(screen.getByRole('button', { name: 'Save dates' }));
    expect(saved()).toEqual([]);
  });

  it('does not save a date it shows but could only store as none', async () => {
    renderEditor([]);
    await userEvent.type(screen.getByRole('textbox', { name: 'Joined' }), '193');
    await userEvent.click(screen.getByRole('button', { name: 'Save dates' }));
    expect(mockReplacePeriods).not.toHaveBeenCalled();
  });

  it('asks before throwing away changes', async () => {
    const onCancel = vi.fn();
    renderEditor([], onCancel);
    await userEvent.type(screen.getByRole('textbox', { name: 'Joined' }), '1932');
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(await screen.findByRole('dialog')).toBeInTheDocument();
    expect(onCancel).not.toHaveBeenCalled();
  });
});
