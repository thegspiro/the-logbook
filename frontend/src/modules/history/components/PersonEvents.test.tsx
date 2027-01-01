import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { ConfirmProvider } from '../../../contexts/ConfirmContext';

const mockPersonEvents = vi.fn();
const mockListEvents = vi.fn();
const mockSet = vi.fn();
const mockRemove = vi.fn();

vi.mock('../services/api', () => ({
  historyEventService: {
    personEvents: (...args: unknown[]) => mockPersonEvents(...args) as unknown,
    listEvents: (...args: unknown[]) => mockListEvents(...args) as unknown,
    setPersonEvent: (...args: unknown[]) => mockSet(...args) as unknown,
    removePersonEvent: (...args: unknown[]) => mockRemove(...args) as unknown,
  },
}));
vi.mock('react-hot-toast', () => ({ default: { success: vi.fn(), error: vi.fn() } }));

import { PersonEvents } from './PersonEvents';

const event = (id: string, title: string, role: string | null = null) => ({
  id,
  title,
  start_date: '1911-01-01',
  start_precision: 'year',
  start_circa: false,
  end_date: null,
  end_precision: 'year',
  end_circa: false,
  place: null,
  station_name: null,
  event_type_name: null,
  publication_level: 'members',
  role,
});

const onChanged = vi.fn();
const renderEvents = (canEdit = true) =>
  render(
    <ConfirmProvider>
      <MemoryRouter>
        <PersonEvents personId="p1" displayName="Walter Prentiss" canEdit={canEdit} onChanged={onChanged} />
      </MemoryRouter>
    </ConfirmProvider>
  );

describe('PersonEvents', () => {
  beforeEach(() => {
    for (const mock of [mockPersonEvents, mockListEvents, mockSet, mockRemove, onChanged]) mock.mockReset();
    mockPersonEvents.mockResolvedValue([event('e1', 'Mill fire', 'Drove Engine 2')]);
    mockListEvents.mockResolvedValue({ items: [event('e1', 'Mill fire'), event('e2', 'Mill flood')], total: 2 });
  });

  it('adds the person to an event with what they did there', async () => {
    mockSet.mockResolvedValue([event('e1', 'Mill fire', 'Drove Engine 2'), event('e2', 'Mill flood', 'Commanded')]);
    renderEvents();
    await screen.findByText('Drove Engine 2');
    await userEvent.click(screen.getByRole('button', { name: 'Add to an event' }));
    await userEvent.type(screen.getByRole('searchbox', { name: 'Find the event' }), 'mill');
    const found = await screen.findByRole('list', { name: 'Matching events' });
    // The one they are already on is not offered again.
    expect(within(found).getAllByRole('button')).toHaveLength(1);
    await userEvent.click(within(found).getByRole('button', { name: 'Mill flood (1911)' }));
    await userEvent.type(screen.getByRole('textbox', { name: /What they did there/ }), 'Commanded');
    await userEvent.click(screen.getByRole('button', { name: 'Add to event' }));
    expect(mockSet).toHaveBeenCalledWith('p1', 'e2', 'Commanded');
    expect(await screen.findByText('Commanded')).toBeInTheDocument();
    expect(onChanged).toHaveBeenCalledTimes(1);
  });

  it('looks past the matches they are already on for one to offer', async () => {
    const theirs = Array.from({ length: 50 }, (_, i) => event(`mine${i}`, `Mill fire ${i}`));
    mockPersonEvents.mockResolvedValue(theirs);
    mockListEvents.mockImplementation(({ offset = 0, limit }: { offset?: number; limit: number }) =>
      Promise.resolve({ items: [...theirs, event('e2', 'Mill flood')].slice(offset, offset + limit), total: 51 })
    );
    renderEvents();
    await screen.findByRole('link', { name: 'Mill fire 0' });
    await userEvent.click(screen.getByRole('button', { name: 'Add to an event' }));
    await userEvent.type(screen.getByRole('searchbox', { name: 'Find the event' }), 'mill');
    expect(await screen.findByRole('button', { name: 'Mill flood (1911)' })).toBeInTheDocument();
  });

  it('offers to create an event that is not listed, with the person on it', async () => {
    renderEvents();
    await userEvent.click(await screen.findByRole('button', { name: 'Add to an event' }));
    expect(screen.getByRole('link', { name: 'Create it' })).toHaveAttribute('href', '/history/events/new?person=p1');
  });

  it('clears what they did there when the box is emptied', async () => {
    mockSet.mockResolvedValue([event('e1', 'Mill fire')]);
    renderEvents();
    await userEvent.click(await screen.findByRole('button', { name: 'Edit what they did at Mill fire' }));
    await userEvent.clear(screen.getByRole('textbox', { name: /What they did there/ }));
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(mockSet).toHaveBeenCalledWith('p1', 'e1', null);
  });

  it('takes the person off an event after asking', async () => {
    mockRemove.mockResolvedValue([]);
    renderEvents();
    await userEvent.click(await screen.findByRole('button', { name: 'Take off Mill fire' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Take off' }));
    expect(mockRemove).toHaveBeenCalledWith('p1', 'e1');
    expect(await screen.findByText('Not on any event in the archive yet.')).toBeInTheDocument();
  });

  it('gives a reader the list and no controls', async () => {
    renderEvents(false);
    expect(await screen.findByText('Drove Engine 2')).toBeInTheDocument();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });

  it('says so when the events could not be loaded', async () => {
    mockPersonEvents.mockRejectedValue(new Error('The archive is down'));
    renderEvents(false);
    expect(await screen.findByRole('alert')).toHaveTextContent('The archive is down');
  });

  it('offers no event to add until it knows which they are on', async () => {
    let answer: (list: unknown[]) => void = () => undefined;
    mockPersonEvents.mockReturnValue(new Promise((resolve) => (answer = resolve)));
    renderEvents();
    expect(screen.getByRole('button', { name: 'Add to an event' })).toBeDisabled();
    expect(screen.queryByText('Not on any event in the archive yet.')).not.toBeInTheDocument();
    answer([event('e1', 'Mill fire')]);
    expect(await screen.findByRole('link', { name: 'Mill fire' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Add to an event' })).toBeEnabled();
  });

  it('adds nothing when the events they are on could not be loaded', async () => {
    mockPersonEvents.mockRejectedValue(new Error('The archive is down'));
    renderEvents();
    expect(await screen.findByRole('alert')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Add to an event' })).toBeDisabled();
  });
});
