import { beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithRouter } from '../../test/utils';
import type { PastPosition } from '../../types/role';

const options = vi.fn();
const add = vi.fn();
const update = vi.fn();
const remove = vi.fn();
vi.mock('../../services/api', () => ({
  memberPastPositionService: {
    options: (...args: unknown[]) => options(...args) as unknown,
    add: (...args: unknown[]) => add(...args) as unknown,
    update: (...args: unknown[]) => update(...args) as unknown,
    remove: (...args: unknown[]) => remove(...args) as unknown,
  },
}));

import { PastPositions } from './PastPositions';

const oldBoard: PastPosition = {
  id: 'term-1',
  position_id: null,
  name: 'Old Board',
  kind: 'committee',
  started_on: '1987-01-01',
  started_precision: 'year',
  started_circa: true,
  ended_on: '1991-06-30',
  ended_precision: 'month',
  ended_circa: false,
};

const show = (positions: PastPosition[], canEdit = true) => {
  const onChange = vi.fn();
  const view = renderWithRouter(
    <PastPositions userId="u1" positions={positions} canEdit={canEdit} onChange={onChange} />
  );
  return { onChange, ...view };
};

describe('PastPositions', () => {
  beforeEach(() => {
    [options, add, update, remove].forEach((mock) => mock.mockReset());
    options.mockResolvedValue([{ id: 'pos-1', name: 'Treasurer', kind: 'office' }]);
    add.mockResolvedValue([oldBoard]);
    update.mockResolvedValue([oldBoard]);
    remove.mockResolvedValue([]);
  });

  it('names each earlier position with as much of its dates as is known', () => {
    show([oldBoard], false);
    expect(screen.getByText('Earlier positions (1)')).toBeInTheDocument();
    expect(screen.getByRole('listitem')).toHaveTextContent('Old Board (committee) · c. 1987 – June 1991');
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });

  it('shows nothing for a member with none, unless the viewer may add one', () => {
    const { unmount } = show([], false);
    expect(screen.queryByText(/Earlier positions/)).not.toBeInTheDocument();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
    unmount();
    show([]);
    expect(screen.getByRole('button', { name: 'Add earlier position' })).toBeInTheDocument();
  });

  it('adds a listed office known only to its years', async () => {
    const user = userEvent.setup();
    const { onChange } = show([]);
    await user.click(screen.getByRole('button', { name: 'Add earlier position' }));
    await screen.findByRole('option', { name: 'Treasurer' });
    await user.selectOptions(screen.getByLabelText(/^Position/), 'pos-1');
    await user.type(screen.getByLabelText('Started'), '1987');
    await user.type(screen.getByLabelText('Finished'), '1991');
    await user.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => expect(onChange).toHaveBeenCalledWith([oldBoard]));
    expect(add).toHaveBeenCalledWith('u1', {
      position_id: 'pos-1',
      name: null,
      kind: null,
      started_on: '1987-01-01',
      started_precision: 'year',
      started_circa: false,
      ended_on: '1991-01-01',
      ended_precision: 'year',
      ended_circa: false,
    });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('asks for what is missing instead of sending it', async () => {
    const user = userEvent.setup();
    show([]);
    await user.click(screen.getByRole('button', { name: 'Add earlier position' }));
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(screen.getByRole('alert')).toHaveTextContent('Choose the position they held.');
    await user.selectOptions(screen.getByLabelText(/^Position/), 'other');
    await user.type(screen.getByLabelText(/^Title/), 'Foreman');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(screen.getByRole('alert')).toHaveTextContent('A year is enough.');
    expect(add).not.toHaveBeenCalled();
  });

  it('corrects a title no longer on the list, keeping its dates', async () => {
    const user = userEvent.setup();
    show([oldBoard]);
    await user.click(screen.getByText('Earlier positions (1)'));
    await user.click(screen.getByRole('button', { name: /^Edit Old Board/ }));
    const title = screen.getByLabelText(/^Title/);
    await user.clear(title);
    await user.type(title, 'Board of Directors');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() =>
      expect(update).toHaveBeenCalledWith('u1', 'term-1', {
        position_id: null,
        name: 'Board of Directors',
        kind: 'committee',
        started_on: '1987-01-01',
        started_precision: 'year',
        started_circa: true,
        ended_on: '1991-06-30',
        ended_precision: 'month',
        ended_circa: false,
      })
    );
  });

  it('keeps the form open with the reason when the server refuses', async () => {
    update.mockRejectedValue(new Error('A position cannot end before it began'));
    const user = userEvent.setup();
    const { onChange } = show([oldBoard]);
    await user.click(screen.getByText('Earlier positions (1)'));
    await user.click(screen.getByRole('button', { name: /^Edit Old Board/ }));
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('A position cannot end before it began');
    expect(onChange).not.toHaveBeenCalled();
  });

  it('removes one only once it is confirmed', async () => {
    const user = userEvent.setup();
    const { onChange } = show([oldBoard]);
    await user.click(screen.getByText('Earlier positions (1)'));
    await user.click(screen.getByRole('button', { name: /^Remove Old Board/ }));
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Keep it' }));
    expect(remove).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: /^Remove Old Board/ }));
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Remove' }));
    await waitFor(() => expect(onChange).toHaveBeenCalledWith([]));
    expect(remove).toHaveBeenCalledWith('u1', 'term-1');
  });
});
