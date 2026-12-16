/**
 * The Hours Board settings: the switch, the time frame, the columns, the
 * order and places, former members, and the lists with their filters.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithRouter } from '../../../../test/utils';
import { DEFAULT_HOURS_BOARD_SETTINGS, type HoursBoardSettings } from '../../../../types/hoursBoard';

const getSettings = vi.fn();
const getOptions = vi.fn();
const updateSettings = vi.fn();
const getStatus = vi.fn();

vi.mock('../../../../services/api', () => ({
  hoursBoardService: {
    getSettings: (...args: unknown[]) => getSettings(...args) as unknown,
    getOptions: (...args: unknown[]) => getOptions(...args) as unknown,
    updateSettings: (...args: unknown[]) => updateSettings(...args) as unknown,
  },
}));
vi.mock('../../../../services/hoursBoardService', () => ({
  hoursBoardService: { getStatus: (...args: unknown[]) => getStatus(...args) as unknown },
}));

import HoursBoardSection from './HoursBoardSection';

const save = vi.fn((saver: () => Promise<unknown>) => void saver());
const saveDebounced = vi.fn((_key: string, saver: () => Promise<unknown>) => void saver());

const stored: HoursBoardSettings = {
  ...DEFAULT_HOURS_BOARD_SETTINGS,
  enabled: true,
  lists: [
    { id: 'o', name: 'Officers', visibility: 'members', member_classes: [], ranks: ['captain'], position_ids: [] },
  ],
};

const lastSaved = (): HoursBoardSettings => {
  const calls = updateSettings.mock.calls;
  return calls[calls.length - 1]?.[0] as HoursBoardSettings;
};

describe('HoursBoardSection', () => {
  beforeEach(() => {
    getSettings.mockReset();
    getOptions.mockReset();
    updateSettings.mockReset();
    getStatus.mockReset();
    save.mockClear();
    saveDebounced.mockClear();
    getSettings.mockResolvedValue(structuredClone(stored));
    getOptions.mockResolvedValue({
      member_classes: ['operational', 'administrative', 'social'],
      ranks: [
        { code: 'captain', name: 'Captain' },
        { code: 'firefighter', name: 'Firefighter' },
      ],
      positions: [{ id: 'pos-t', name: 'Treasurer' }],
    });
    updateSettings.mockImplementation((s: HoursBoardSettings) => Promise.resolve(s));
    getStatus.mockResolvedValue({ enabled: true });
  });

  it('shows what the department has stored', async () => {
    renderWithRouter(<HoursBoardSection save={save} saveDebounced={saveDebounced} />);

    expect(await screen.findByRole('switch', { name: 'Show the board' })).toBeChecked();
    expect(screen.getByLabelText('List name')).toHaveValue('Officers');
    expect(screen.getByRole('checkbox', { name: 'Captain' })).toBeChecked();
    expect(screen.getByRole('checkbox', { name: 'Firefighter' })).not.toBeChecked();
  });

  it('saves the whole section when a choice changes', async () => {
    const user = userEvent.setup();
    renderWithRouter(<HoursBoardSection save={save} saveDebounced={saveDebounced} />);
    await screen.findByLabelText('List name');

    await user.selectOptions(screen.getByLabelText('Each board covers'), 'quarter');
    expect(lastSaved()).toMatchObject({ period: 'quarter', enabled: true, lists: stored.lists });

    await user.selectOptions(screen.getByLabelText('Places'), 'numbers');
    expect(lastSaved()).toMatchObject({ ranking_style: 'numbers', period: 'quarter' });

    await user.click(screen.getByRole('checkbox', { name: 'Firefighter' }));
    expect(lastSaved().lists[0]?.ranks).toEqual(['captain', 'firefighter']);

    await user.selectOptions(screen.getByLabelText('Who can see it'), 'leadership');
    expect(lastSaved().lists[0]?.visibility).toBe('leadership');
  });

  it('keeps the last column from being unticked', async () => {
    getSettings.mockResolvedValue({ ...structuredClone(stored), columns: ['calls'], rank_by: 'calls' });
    renderWithRouter(<HoursBoardSection save={save} saveDebounced={saveDebounced} />);

    expect(await screen.findByRole('checkbox', { name: 'Calls run' })).toBeDisabled();
  });

  it('hides the ranking choices on an alphabetical board', async () => {
    const user = userEvent.setup();
    renderWithRouter(<HoursBoardSection save={save} saveDebounced={saveDebounced} />);
    await screen.findByLabelText('List name');

    await user.selectOptions(screen.getByLabelText('List members'), 'alphabetical');

    expect(screen.queryByLabelText('Places')).not.toBeInTheDocument();
    expect(lastSaved().order).toBe('alphabetical');
  });

  it('saves a new list as untitled until it has a name', async () => {
    const user = userEvent.setup();
    renderWithRouter(<HoursBoardSection save={save} saveDebounced={saveDebounced} />);
    await screen.findByLabelText('List name');

    await user.click(screen.getByRole('button', { name: 'Add list' }));

    await waitFor(() => expect(lastSaved().lists.map((l) => l.name)).toEqual(['Officers', 'Untitled list']));
    expect(
      screen.getByText(/A list without a name is saved as .Untitled list. until you give it one\./)
    ).toBeInTheDocument();

    const names = screen.getAllByLabelText('List name');
    await user.type(names[1] as HTMLElement, 'Admin');

    await waitFor(() => expect(lastSaved().lists.map((l) => l.name)).toEqual(['Officers', 'Admin']));
  });

  it('starts a new list as leadership only, so adding one publishes nothing', async () => {
    const user = userEvent.setup();
    renderWithRouter(<HoursBoardSection save={save} saveDebounced={saveDebounced} />);
    await screen.findByLabelText('List name');

    await user.click(screen.getByRole('button', { name: 'Add list' }));

    await waitFor(() => expect(lastSaved().lists[1]?.visibility).toBe('leadership'));
    expect(screen.getAllByLabelText('Who can see it')[1]).toHaveValue('leadership');
  });

  it('keeps a new leadership-only list restricted while it has no name', async () => {
    const user = userEvent.setup();
    getSettings.mockResolvedValue({ ...structuredClone(stored), enabled: false, lists: [] });
    renderWithRouter(<HoursBoardSection save={save} saveDebounced={saveDebounced} />);
    await screen.findByRole('switch', { name: 'Show the board' });

    await user.click(screen.getByRole('button', { name: 'Add list' }));
    await user.selectOptions(screen.getByLabelText('Who can see it'), 'leadership');
    await user.click(screen.getByRole('switch', { name: 'Show the board' }));

    await waitFor(() => expect(lastSaved().enabled).toBe(true));
    expect(lastSaved().lists.map((l) => [l.name, l.visibility])).toEqual([['Untitled list', 'leadership']]);
  });

  it('still saves the rest of the section while a new list has no name', async () => {
    const user = userEvent.setup();
    renderWithRouter(<HoursBoardSection save={save} saveDebounced={saveDebounced} />);
    await screen.findByLabelText('List name');

    await user.click(screen.getByRole('button', { name: 'Add list' }));
    await user.click(screen.getByRole('switch', { name: 'Show the board' }));

    await waitFor(() => expect(lastSaved().enabled).toBe(false));
    expect(lastSaved().lists.map((l) => l.name)).toEqual(['Officers', 'Untitled list']);
  });

  it('keeps a saved list under its stored name while its name box is empty', async () => {
    const user = userEvent.setup();
    renderWithRouter(<HoursBoardSection save={save} saveDebounced={saveDebounced} />);
    await screen.findByLabelText('List name');

    await user.clear(screen.getByLabelText('List name'));

    await waitFor(() => expect(updateSettings).toHaveBeenCalled());
    expect(lastSaved().lists.map((l) => l.name)).toEqual(['Officers']);
  });

  it('sends the latest names from a save queued before a list was added', async () => {
    const user = userEvent.setup();
    const queued: Array<() => Promise<unknown>> = [];
    const holdDebounced = vi.fn((_key: string, saver: () => Promise<unknown>) => {
      queued.push(saver);
    });
    renderWithRouter(<HoursBoardSection save={save} saveDebounced={holdDebounced} />);
    await screen.findByLabelText('List name');

    await user.type(screen.getByLabelText('List name'), ' Only');
    await user.click(screen.getByRole('button', { name: 'Add list' }));
    await queued[queued.length - 1]?.();

    expect(lastSaved().lists.map((l) => l.name)).toEqual(['Officers Only', 'Untitled list']);

    const names = screen.getAllByLabelText('List name');
    await user.type(names[1] as HTMLElement, 'Admin');
    await queued[queued.length - 1]?.();

    expect(lastSaved().lists.map((l) => l.name)).toEqual(['Officers Only', 'Admin']);
  });

  it('adds a list where crypto.randomUUID is missing, as over plain HTTP', async () => {
    const user = userEvent.setup();
    const original = crypto.randomUUID;
    Object.defineProperty(crypto, 'randomUUID', { value: undefined, configurable: true });
    try {
      renderWithRouter(<HoursBoardSection save={save} saveDebounced={saveDebounced} />);
      await screen.findByLabelText('List name');

      await user.click(screen.getByRole('button', { name: 'Add list' }));

      expect(screen.getAllByLabelText('List name')).toHaveLength(2);
    } finally {
      Object.defineProperty(crypto, 'randomUUID', { value: original, configurable: true });
    }
  });

  it('shows a deleted rank a list still holds, so it can be unticked', async () => {
    const user = userEvent.setup();
    getSettings.mockResolvedValue({
      ...structuredClone(stored),
      lists: [{ ...structuredClone(stored.lists[0]), ranks: ['captain', 'crew_lead'] }],
    });
    renderWithRouter(<HoursBoardSection save={save} saveDebounced={saveDebounced} />);

    const gone = await screen.findByRole('checkbox', { name: 'crew_lead (no longer offered)' });
    expect(gone).toBeChecked();

    await user.click(gone);

    await waitFor(() => expect(lastSaved().lists[0]?.ranks).toEqual(['captain']));
  });

  it('asks before removing a list', async () => {
    const user = userEvent.setup();
    renderWithRouter(<HoursBoardSection save={save} saveDebounced={saveDebounced} />);
    await screen.findByLabelText('List name');

    await user.click(screen.getByRole('button', { name: 'Remove Officers' }));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: 'Keep it' }));
    expect(updateSettings).not.toHaveBeenCalled();

    await user.click(screen.getByRole('button', { name: 'Remove Officers' }));
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Remove list' }));
    await waitFor(() => expect(lastSaved().lists).toEqual([]));
  });

  it('says so when the settings did not load', async () => {
    getSettings.mockRejectedValue(new Error('offline'));
    renderWithRouter(<HoursBoardSection save={save} saveDebounced={saveDebounced} />);

    expect(await screen.findByRole('alert')).toHaveTextContent('These settings did not load');
  });
});
