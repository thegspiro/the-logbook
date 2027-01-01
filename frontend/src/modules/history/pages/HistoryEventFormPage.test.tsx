import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router';
import { ConfirmProvider } from '../../../contexts/ConfirmContext';

const mockGetPerson = vi.fn();
const mockCreateEvent = vi.fn();
const mockGetEvent = vi.fn();
const mockUpdateEvent = vi.fn();

vi.mock('../services/api', () => ({
  historyService: { getPerson: (...args: unknown[]) => mockGetPerson(...args) as unknown },
  historyEventService: {
    createEvent: (...args: unknown[]) => mockCreateEvent(...args) as unknown,
    getEvent: (...args: unknown[]) => mockGetEvent(...args) as unknown,
    updateEvent: (...args: unknown[]) => mockUpdateEvent(...args) as unknown,
  },
  historyListService: { list: () => Promise.resolve([]) },
  historyMediaService: { listSources: () => Promise.resolve([]) },
}));
vi.mock('react-hot-toast', () => ({ default: { success: vi.fn(), error: vi.fn() } }));

import HistoryEventFormPage from './HistoryEventFormPage';

const Where = () => {
  const { pathname, search } = useLocation();
  return <p>{`At ${pathname}${search}`}</p>;
};

const renderAt = (path: string) =>
  render(
    <ConfirmProvider>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="/history/events/new" element={<HistoryEventFormPage />} />
          <Route path="/history/events/:eventId/edit" element={<HistoryEventFormPage />} />
          <Route path="*" element={<Where />} />
        </Routes>
      </MemoryRouter>
    </ConfirmProvider>
  );

describe('HistoryEventFormPage opened from a person’s record', () => {
  beforeEach(() => {
    mockGetPerson.mockReset();
    mockGetPerson.mockResolvedValue({ id: 'p1', display_name: 'Walter Prentiss' });
    mockCreateEvent.mockReset();
    mockCreateEvent.mockResolvedValue({ id: 'e9' });
  });

  it('starts with the person on the event and goes back to their events', async () => {
    renderAt('/history/events/new?person=p1');
    expect(await screen.findByRole('button', { name: 'Remove Walter Prentiss' })).toBeInTheDocument();
    await userEvent.type(screen.getByRole('textbox', { name: /^Title/ }), 'Mill fire');
    await userEvent.selectOptions(screen.getAllByRole('combobox', { name: /how much is known/ })[0] as Element, 'year');
    await userEvent.type(screen.getAllByPlaceholderText('YYYY')[0] as Element, '1911');
    await userEvent.click(screen.getByRole('button', { name: 'Add event' }));
    expect(mockCreateEvent).toHaveBeenCalledWith(
      expect.objectContaining({ members: [expect.objectContaining({ member_id: 'p1' })] })
    );
    expect(await screen.findByText('At /history/people/p1?tab=events')).toBeInTheDocument();
  });

  it('goes back to the person when it is cancelled untouched', async () => {
    renderAt('/history/events/new?person=p1');
    await userEvent.click(await screen.findByRole('button', { name: 'Cancel' }));
    expect(await screen.findByText('At /history/people/p1?tab=events')).toBeInTheDocument();
  });
});

describe('HistoryEventFormPage editing an event', () => {
  beforeEach(() => {
    mockGetEvent.mockReset();
    mockGetEvent.mockResolvedValue({
      view: 'full',
      id: 'e1',
      title: 'Mill fire',
      start_date: '1911-01-01',
      start_precision: 'year',
      start_circa: false,
      end_date: null,
      end_precision: 'year',
      end_circa: false,
      members: [],
      apparatus: [],
      media: [],
      documents: [],
      revision_number: 4,
    });
    mockUpdateEvent.mockReset();
    mockUpdateEvent.mockResolvedValue({ id: 'e1' });
  });

  it('says which revision the form was opened on', async () => {
    renderAt('/history/events/e1/edit');
    await userEvent.click(await screen.findByRole('button', { name: /^Save/ }));
    expect(mockUpdateEvent).toHaveBeenCalledWith('e1', expect.objectContaining({ expected_revision_number: 4 }));
  });
});
