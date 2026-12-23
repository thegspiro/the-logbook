import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router';

const mockGetCurrentCheckIns = vi.fn();
vi.mock('../services/api', () => ({
  locationsService: {
    getCurrentCheckIns: (...a: unknown[]) => mockGetCurrentCheckIns(...a) as unknown,
  },
}));

vi.mock('../hooks/useTimezone', () => ({
  useTimezone: () => 'America/New_York',
}));

import RoomCheckInPage from './RoomCheckInPage';

const event = (id: string, name: string) => ({
  event_id: id,
  event_name: name,
  start_datetime: '2026-10-02T23:00:00Z',
  end_datetime: '2026-10-03T01:00:00Z',
  check_in_start: '2026-10-02T22:30:00Z',
  check_in_end: '2026-10-03T01:00:00Z',
  is_valid: true,
  can_check_in: true,
});

const room = (events: ReturnType<typeof event>[]) => ({
  location_id: 'room-7',
  location_name: 'Training Room',
  current_events: events,
  has_overlap: events.length > 1,
});

const EventPage = () => (
  <>
    <p>Event check-in page</p>
    <p data-testid="address">{useLocation().pathname + useLocation().search}</p>
  </>
);

const renderPage = (query = '') =>
  render(
    <MemoryRouter initialEntries={[`/locations/room-7/check-in${query}`]}>
      <Routes>
        <Route path="/locations/:locationId/check-in" element={<RoomCheckInPage />} />
        <Route path="/events/:id/check-in" element={<EventPage />} />
      </Routes>
    </MemoryRouter>
  );

beforeEach(() => {
  mockGetCurrentCheckIns.mockReset();
});

describe('RoomCheckInPage', () => {
  it('asks the server about the room named in the URL', async () => {
    mockGetCurrentCheckIns.mockResolvedValue(room([]));
    renderPage();
    await screen.findByText('Nothing to check in to');
    expect(mockGetCurrentCheckIns).toHaveBeenCalledWith('room-7');
  });

  it('goes straight to the event when exactly one is open', async () => {
    mockGetCurrentCheckIns.mockResolvedValue(room([event('evt-1', 'Monthly Drill')]));
    renderPage();
    expect(await screen.findByText('Event check-in page')).toBeInTheDocument();
  });

  // The event page is where the tag's code is checked (EV2-10).
  it("passes the tag's code on to the event", async () => {
    mockGetCurrentCheckIns.mockResolvedValue(room([event('evt-1', 'Monthly Drill')]));
    renderPage('?code=rKey');
    expect(await screen.findByTestId('address')).toHaveTextContent('/events/evt-1/check-in?code=rKey');
  });

  it("passes the tag's code on to whichever event is picked", async () => {
    mockGetCurrentCheckIns.mockResolvedValue(
      room([event('evt-1', 'Monthly Drill'), event('evt-2', 'Officers Meeting')])
    );
    renderPage('?code=rKey');
    expect(await screen.findByRole('link', { name: /Officers Meeting/ })).toHaveAttribute(
      'href',
      '/events/evt-2/check-in?code=rKey'
    );
  });

  // Two events in one room: guessing would file attendance on the wrong one.
  it('asks which event when several are open, and does not pick one', async () => {
    mockGetCurrentCheckIns.mockResolvedValue(
      room([event('evt-1', 'Monthly Drill'), event('evt-2', 'Officers Meeting')])
    );
    const user = userEvent.setup();
    renderPage();

    expect(await screen.findByRole('heading', { name: 'Which event are you here for?' })).toBeInTheDocument();
    expect(screen.queryByText('Event check-in page')).not.toBeInTheDocument();

    await user.click(screen.getByRole('link', { name: /Officers Meeting/ }));
    expect(await screen.findByText('Event check-in page')).toBeInTheDocument();
  });

  it('says so when nothing is open, and can check again', async () => {
    mockGetCurrentCheckIns.mockResolvedValueOnce(room([]));
    mockGetCurrentCheckIns.mockResolvedValueOnce(room([event('evt-1', 'Monthly Drill')]));
    const user = userEvent.setup();
    renderPage();

    expect(await screen.findByText(/No event in/)).toHaveTextContent('Training Room');
    await user.click(screen.getByRole('button', { name: 'Check again' }));
    expect(await screen.findByText('Event check-in page')).toBeInTheDocument();
    expect(mockGetCurrentCheckIns).toHaveBeenCalledTimes(2);
  });

  it('explains a tag whose room no longer exists', async () => {
    mockGetCurrentCheckIns.mockRejectedValue(
      Object.assign(new Error('Not found'), { isAxiosError: true, response: { status: 404, data: {} } })
    );
    renderPage();
    expect(await screen.findByText(/room that no longer exists/)).toBeInTheDocument();
  });

  it('shows the server message for any other failure', async () => {
    mockGetCurrentCheckIns.mockRejectedValue({
      response: { status: 409, data: { detail: 'Check-in is closed for this room.' } },
    });
    renderPage();
    expect(await screen.findByRole('heading', { name: 'Room unavailable' })).toBeInTheDocument();
    expect(screen.getByText('Check-in is closed for this room.')).toBeInTheDocument();
  });

  it('says the server failed, not the connection, on a 500', async () => {
    mockGetCurrentCheckIns.mockRejectedValue({
      response: { status: 500, data: { detail: 'Internal server error', code: 'LB-SYS-001' } },
    });
    renderPage();
    expect(await screen.findByText(/the server hit a problem on its end/)).toHaveTextContent('LB-SYS-001');
  });
});
