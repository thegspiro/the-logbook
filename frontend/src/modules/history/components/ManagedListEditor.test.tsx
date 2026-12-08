import { describe, it, expect, vi } from 'vitest';
import { screen } from '@testing-library/react';

import { renderWithRouter } from '../../../test/utils';
import { ManagedListEditor, type ManagedListApi } from './ManagedListEditor';

const api: ManagedListApi = {
  list: vi.fn(() => Promise.resolve([{ id: 'station-1', name: 'Central Station', is_retired: false, usage_count: 2 }])),
  create: vi.fn(() => Promise.resolve()),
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
});
