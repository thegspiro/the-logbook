import { beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithRouter } from '../../../test/utils';

const mockListTitles = vi.fn();
const mockUpdateTitle = vi.fn();
const mockListSteps = vi.fn();
const mockListPositions = vi.fn();

vi.mock('../services/api', () => ({
  historyService: {
    listTrackedPositions: vi.fn(() => Promise.resolve([])),
    listTitles: (...args: unknown[]) => mockListTitles(...args) as unknown,
    updateTitle: (...args: unknown[]) => mockUpdateTitle(...args) as unknown,
    listClearanceSteps: (...args: unknown[]) => mockListSteps(...args) as unknown,
    listClearancePositions: (...args: unknown[]) => mockListPositions(...args) as unknown,
  },
}));
vi.mock('../../../stores/authStore', () => ({
  useAuthStore: () => ({ checkPermission: () => true }),
}));
vi.mock('react-hot-toast', () => ({ default: { success: vi.fn(), error: vi.fn() } }));
// Each has its own loads and its own tests.
vi.mock('../components/PublicWebsiteSettings', () => ({ PublicWebsiteSettings: () => null }));
vi.mock('../components/SourceListEditor', () => ({ SourceListEditor: () => null }));
vi.mock('../components/DocumentTypeListEditor', () => ({ DocumentTypeListEditor: () => null }));
vi.mock('../components/HistoryListEditors', () => ({
  StationListEditor: () => null,
  ApparatusTypeListEditor: () => null,
  EventTypeListEditor: () => null,
}));

import HistorySettingsPage from './HistorySettingsPage';

const title = (id: string, name: string) => ({
  id,
  name,
  source: 'custom',
  sort_order: 1,
  is_retired: false,
  usage_count: 1,
  show_on_timeline: false,
});

describe('HistorySettingsPage', () => {
  beforeEach(() => {
    for (const mock of [mockListTitles, mockUpdateTitle, mockListSteps, mockListPositions]) mock.mockReset();
    mockListTitles.mockResolvedValue([title('t1', 'Chief'), title('t2', 'Foreman')]);
    mockUpdateTitle.mockResolvedValue({});
    mockListSteps.mockResolvedValue([{ id: 's1', name: 'Historian', position_id: 'pos1', blocked: false }]);
    mockListPositions.mockResolvedValue([{ id: 'pos1', name: 'Historian' }]);
  });

  it('keeps an unsaved clearance list when a title is changed', async () => {
    renderWithRouter(<HistorySettingsPage />);
    const step = await screen.findByRole('textbox', { name: 'Step 1' });
    await userEvent.clear(step);
    await userEvent.type(step, 'First reading');
    await userEvent.click(screen.getAllByRole('button', { name: 'Retire' })[0] as HTMLElement);
    await waitFor(() => expect(mockListTitles).toHaveBeenCalledTimes(2));
    expect(screen.getByRole('textbox', { name: 'Step 1' })).toHaveValue('First reading');
  });

  it('offers no clearance list to save when it did not load', async () => {
    // Saved empty, it would let every record go public without review.
    mockListSteps.mockReset();
    mockListSteps.mockRejectedValueOnce(new Error('The server is down'));
    mockListSteps.mockResolvedValue([{ id: 's1', name: 'Historian', position_id: 'pos1', blocked: false }]);
    renderWithRouter(<HistorySettingsPage />);
    expect(await screen.findByRole('alert')).toHaveTextContent('The server is down');
    expect(screen.queryByRole('button', { name: 'Save clearance list' })).not.toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: 'Rename Chief' })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByRole('textbox', { name: 'Step 1' })).toHaveValue('Historian');
  });

  it('never merges a title into itself', async () => {
    renderWithRouter(<HistorySettingsPage />);
    const from = await screen.findByRole('combobox', { name: 'Merge' });
    const into = screen.getByRole('combobox', { name: 'Into' });
    await userEvent.selectOptions(into, 'Foreman');
    await userEvent.selectOptions(from, 'Foreman');
    expect(into).toHaveValue('');
    expect(within(into).queryByRole('option', { name: 'Foreman' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Merge' })).toBeDisabled();
  });
});
