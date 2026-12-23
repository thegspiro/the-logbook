import { describe, it, expect, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { renderWithRouter } from '../../../test/utils';
import { ManagedListEditor, type ManagedListApi } from './ManagedListEditor';

const api: ManagedListApi = {
  list: vi.fn(() => Promise.resolve([{ id: 'station-1', name: 'Central Station', is_retired: false, usage_count: 2 }])),
  create: vi.fn(() => Promise.resolve()),
  rename: vi.fn(() => Promise.resolve()),
  setRetired: vi.fn(() => Promise.resolve()),
  merge: vi.fn(() => Promise.resolve()),
};

describe('ManagedListEditor', () => {
  it('names a record link starting with the words it shows', async () => {
    // WCAG 2.5.3 (Label in Name): a voice-control user says what they see,
    // so the accessible name has to contain the visible "Open record".
    renderWithRouter(
      <ManagedListEditor
        title="Stations"
        description="The department's stations."
        noun="station"
        usage={['record', 'records']}
        api={api}
        recordPath={(id) => `/history/stations/${id}`}
      />
    );
    const link = await screen.findByRole('link', { name: 'Open record for Central Station' });
    expect(link).toHaveTextContent('Open record');
    expect(link).toHaveAttribute('href', '/history/stations/station-1');
  });

  const threeSources = (overrides: Partial<ManagedListApi> = {}): ManagedListApi => ({
    ...api,
    list: vi.fn(() =>
      Promise.resolve(
        ['Fire Museum', 'Library', 'Smith family'].map((name, index) => ({
          id: `s${index + 1}`,
          name,
          is_retired: false,
          usage_count: 1,
        }))
      )
    ),
    ...overrides,
  });
  const renderSources = (sources: ManagedListApi) =>
    renderWithRouter(
      <ManagedListEditor title="Sources" description="Donors." noun="source" usage={['item', 'items']} api={sources} />
    );

  it('renames an entry in place', async () => {
    const rename = vi.fn(() => Promise.resolve());
    renderSources(threeSources({ rename }));
    const box = await screen.findByRole('textbox', { name: 'Rename Library' });
    await userEvent.clear(box);
    await userEvent.type(box, 'City Library');
    await userEvent.tab();
    await waitFor(() => expect(rename).toHaveBeenCalledWith('s2', 'City Library'));
  });

  it('puts the name back when the rename is refused', async () => {
    renderSources(threeSources({ rename: vi.fn(() => Promise.reject(new Error('That name is taken'))) }));
    const box = await screen.findByRole('textbox', { name: 'Rename Library' });
    await userEvent.clear(box);
    await userEvent.type(box, 'Fire Museum');
    await userEvent.tab();
    await waitFor(() => expect(box).toHaveValue('Library'));
  });

  it('never merges an entry into itself', async () => {
    renderSources(threeSources());
    const from = await screen.findByRole('combobox', { name: 'Merge' });
    const into = screen.getByRole('combobox', { name: 'Into' });
    await userEvent.selectOptions(from, 'Library');
    expect(within(into).queryByRole('option', { name: 'Library' })).not.toBeInTheDocument();
    await userEvent.selectOptions(into, 'Smith family');
    await userEvent.selectOptions(from, 'Smith family');
    expect(into).toHaveValue('');
    expect(screen.getByRole('button', { name: 'Merge' })).toBeDisabled();
  });
});
