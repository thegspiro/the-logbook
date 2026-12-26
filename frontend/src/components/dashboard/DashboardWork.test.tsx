import { beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import toast from 'react-hot-toast';
import type { DashboardWork as Work, WorkAreaId, WorkItem } from '../../services/communicationsServices';

const saveWorkLayout = vi.fn();
const resetWorkLayout = vi.fn();
vi.mock('../../services/api', () => ({
  dashboardService: {
    saveWorkLayout: (...args: unknown[]) => saveWorkLayout(...args) as unknown,
    resetWorkLayout: (...args: unknown[]) => resetWorkLayout(...args) as unknown,
  },
}));

// Import after the mocks are in place.
import { renderWithRouter } from '../../test/utils';
import DashboardWork from './DashboardWork';

const item = (key: string, area: WorkAreaId, overrides: Partial<WorkItem> = {}): WorkItem => ({
  key,
  area,
  title: `Item ${key}`,
  detail: '',
  action_label: 'Open',
  href: `/${key}`,
  severity: 'warning',
  count: 1,
  ...overrides,
});

const work = (overrides: Partial<Work> = {}): Work => ({
  titles: ['Captain'],
  areas: [
    { id: 'scheduling', visible: true },
    { id: 'training', visible: true },
  ],
  personal: false,
  items: [],
  figures: [],
  unavailable: [],
  ...overrides,
});

const onReload = vi.fn();
const show = (value: Work) => renderWithRouter(<DashboardWork work={value} onReload={onReload} busy={false} />);

describe('DashboardWork', () => {
  beforeEach(() => {
    saveWorkLayout.mockReset();
    resetWorkLayout.mockReset();
    onReload.mockReset();
    saveWorkLayout.mockResolvedValue({ areas: [] });
    resetWorkLayout.mockResolvedValue({ areas: [] });
    onReload.mockResolvedValue(undefined);
  });

  it('is not there for a member with no area, whatever module is off', () => {
    show(work({ titles: [], areas: [] }));
    expect(screen.queryByRole('region')).not.toBeInTheDocument();
  });

  it.each([
    [['Captain', 'Treasurer'], 'Your work as Captain and Treasurer'],
    [['Chief', 'Captain', 'Treasurer', 'Secretary'], 'Your department work'],
  ])('is named after the positions held: %j', (titles, heading) => {
    show(work({ titles }));
    expect(screen.getByRole('region', { name: heading })).toBeInTheDocument();
  });

  it('says "Urgent" in words, not by color alone', () => {
    show(work({ items: [item('a', 'scheduling', { severity: 'critical' }), item('b', 'training')] }));
    const rows = screen.getAllByRole('listitem');
    expect(rows[0]).toHaveTextContent('Urgent');
    expect(rows[1]).not.toHaveTextContent('Urgent');
    expect(screen.getByText('1 urgent')).toBeInTheDocument();
  });

  it('folds the rest into a chip per area, and moves focus to the first row it reveals', async () => {
    const user = userEvent.setup();
    show(
      work({
        items: [
          ...['a', 'b', 'c', 'd'].map((key) => item(key, 'scheduling')),
          item('e', 'training'),
          item('f', 'training'),
        ],
      })
    );
    expect(screen.getAllByRole('listitem')).toHaveLength(4);

    await user.click(screen.getByRole('button', { name: 'Training 2 more to show' }));

    const revealed = screen.getAllByRole('listitem')[4];
    await waitFor(() => expect(revealed).toHaveFocus());
    expect(screen.getAllByRole('listitem')).toHaveLength(6);
    expect(screen.queryByText('Also waiting')).not.toBeInTheDocument();
  });

  it('says when nothing is waiting, but not while an area could not be checked', async () => {
    const { unmount } = show(work());
    expect(screen.getByText('Nothing is waiting on you.')).toBeInTheDocument();
    unmount();

    show(work({ unavailable: ['training'] }));
    expect(screen.queryByText('Nothing is waiting on you.')).not.toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent('Could not check training.');
    await userEvent.setup().click(screen.getByRole('button', { name: 'Retry your work' }));
    expect(onReload).toHaveBeenCalledTimes(1);
  });

  it('saves the member’s order and hidden areas, then reads the section again', async () => {
    const user = userEvent.setup();
    show(work());
    await user.click(screen.getByRole('button', { name: 'Choose areas' }));
    const panel = await screen.findByRole('group', { name: 'Choose what you see first' });
    expect(within(panel).queryByRole('button', { name: /order for my positions/ })).not.toBeInTheDocument();

    await user.click(within(panel).getByRole('button', { name: 'Move Training up' }));
    await user.click(within(panel).getByRole('checkbox', { name: 'Show Shifts' }));
    await user.click(within(panel).getByRole('button', { name: 'Save' }));

    await waitFor(() => expect(onReload).toHaveBeenCalledTimes(1));
    expect(saveWorkLayout).toHaveBeenCalledWith({
      areas: [
        { id: 'training', visible: true },
        { id: 'scheduling', visible: false },
      ],
    });
    expect(screen.queryByRole('group', { name: 'Choose what you see first' })).not.toBeInTheDocument();
  });

  it('keeps the choice open when it could not be saved', async () => {
    saveWorkLayout.mockRejectedValue(new Error('offline'));
    const user = userEvent.setup();
    show(work());
    await user.click(screen.getByRole('button', { name: 'Choose areas' }));
    await user.click(await screen.findByRole('button', { name: 'Save' }));

    await waitFor(() => expect(screen.getByRole('button', { name: 'Save' })).toBeEnabled());
    expect(screen.getByRole('group', { name: 'Choose what you see first' })).toBeInTheDocument();
    expect(onReload).not.toHaveBeenCalled();
  });

  it('goes back to the order for their positions', async () => {
    const user = userEvent.setup();
    show(work({ personal: true }));
    await user.click(screen.getByRole('button', { name: 'Choose areas' }));
    await user.click(await screen.findByRole('button', { name: 'Use the order for my positions' }));

    await waitFor(() => expect(onReload).toHaveBeenCalledTimes(1));
    expect(resetWorkLayout).toHaveBeenCalledTimes(1);
  });

  it('says so when the choices cannot be loaded, and can be tried again', async () => {
    const failed = vi.spyOn(toast, 'error').mockReturnValue('');
    vi.resetModules();
    vi.doMock('./DashboardWorkCustomizer', () => Promise.reject(new Error('offline')));
    const user = userEvent.setup();
    show(work());
    await user.click(screen.getByRole('button', { name: 'Choose areas' }));
    await waitFor(() => expect(failed).toHaveBeenCalledWith(expect.stringMatching(/^Could not open your choices/)));

    vi.doUnmock('./DashboardWorkCustomizer');
    vi.resetModules();
    await user.click(screen.getByRole('button', { name: 'Choose areas' }));
    expect(await screen.findByRole('group', { name: 'Choose what you see first' })).toBeInTheDocument();
    failed.mockRestore();
  });

  it('still offers the choice when every area is hidden', () => {
    show(work({ areas: [{ id: 'scheduling', visible: false }] }));
    expect(screen.getByText(/Every area is hidden/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Choose areas' })).toBeInTheDocument();
  });
});
