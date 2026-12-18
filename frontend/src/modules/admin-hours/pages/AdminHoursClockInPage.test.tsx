/**
 * Lead W70-5: scanning one category's code while clocked in to another was
 * refused with no way out. The page now names the running session and offers
 * its Clock Out, then this category's Clock In; one scan never ends one
 * session and starts another.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router';

vi.mock('../../../hooks/useTimezone', () => ({ useTimezone: () => 'UTC' }));

const { getQRData, getActiveSession, clockIn, clockOut, clockOutByCategory } = vi.hoisted(() => ({
  getQRData: vi.fn(),
  getActiveSession: vi.fn(),
  clockIn: vi.fn(),
  clockOut: vi.fn(),
  clockOutByCategory: vi.fn(),
}));
vi.mock('../services/api', () => ({
  adminHoursCategoryService: { getQRData: (...a: unknown[]) => getQRData(...a) as unknown },
  adminHoursClockService: {
    getActiveSession: (...a: unknown[]) => getActiveSession(...a) as unknown,
    clockIn: (...a: unknown[]) => clockIn(...a) as unknown,
    clockOut: (...a: unknown[]) => clockOut(...a) as unknown,
    clockOutByCategory: (...a: unknown[]) => clockOutByCategory(...a) as unknown,
  },
}));

import AdminHoursClockInPage from './AdminHoursClockInPage';
import { formatTime } from '../../../utils/dateFormatting';

const RADIO_ROOM = {
  categoryId: 'cat-radio',
  categoryName: 'Radio room',
  categoryDescription: null,
  categoryColor: '#123456',
  organizationName: 'Oakville FD',
};

const TRUCK_CHECK_SESSION = {
  id: 'entry-truck',
  categoryId: 'cat-truck',
  categoryName: 'Truck check',
  categoryColor: '#654321',
  clockInAt: '2026-11-06T09:00:00Z',
  elapsedMinutes: 75,
  maxSessionMinutes: null,
};

const renderPage = () =>
  render(
    <MemoryRouter initialEntries={['/admin-hours/clock/cat-radio']}>
      <Routes>
        <Route path="/admin-hours/clock/:categoryId" element={<AdminHoursClockInPage />} />
      </Routes>
    </MemoryRouter>
  );

describe('AdminHoursClockInPage with a session in another category (W70-5)', () => {
  beforeEach(() => {
    for (const fn of [getQRData, getActiveSession, clockIn, clockOut, clockOutByCategory]) fn.mockReset();
    getQRData.mockResolvedValue(RADIO_ROOM);
    getActiveSession.mockResolvedValue(TRUCK_CHECK_SESSION);
    clockOut.mockResolvedValue({
      id: 'entry-truck',
      categoryId: 'cat-truck',
      categoryName: 'Truck check',
      clockInAt: '2026-11-06T09:00:00Z',
      clockOutAt: '2026-11-06T10:15:00Z',
      durationMinutes: 75,
      status: 'pending',
      message: 'Clocked out',
    });
    clockIn.mockResolvedValue({});
  });

  it('names the running session and holds Clock In until it ends', async () => {
    renderPage();

    expect(await screen.findByText("You're still clocked in to Truck check")).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Clock In' })).toBeDisabled();
  });

  it('clocks out of the other session by its own id, then allows this one', async () => {
    const user = userEvent.setup();
    renderPage();

    await user.click(await screen.findByRole('button', { name: 'Clock out of Truck check' }));

    await waitFor(() => expect(clockOut).toHaveBeenCalledWith('entry-truck'));
    expect(clockOutByCategory).not.toHaveBeenCalled();
    expect(await screen.findByText('Clocked out of Truck check after 1h 15m.')).toBeInTheDocument();
    expect(clockIn).not.toHaveBeenCalled();

    await user.click(screen.getByRole('button', { name: 'Clock In' }));
    await waitFor(() => expect(clockIn).toHaveBeenCalledWith('cat-radio'));
  });

  it('names a session started elsewhere after the page loaded', async () => {
    const user = userEvent.setup();
    getActiveSession.mockReset();
    getActiveSession.mockResolvedValueOnce(null).mockResolvedValue(TRUCK_CHECK_SESSION);
    clockIn.mockReset();
    clockIn.mockRejectedValue({
      isAxiosError: true,
      response: { status: 400, data: { detail: 'You already have an active session.' } },
      message: 'Request failed',
    });
    renderPage();

    await user.click(await screen.findByRole('button', { name: 'Clock In' }));

    expect(await screen.findByText("You're still clocked in to Truck check")).toBeInTheDocument();
  });
});

// App review B15 pass 7: a session already ended elsewhere (by an officer or
// the stale-session sweep) refused every Clock Out, and in the other-category
// branch it also held Clock In disabled until a reload.
describe('AdminHoursClockInPage when the session already ended', () => {
  const notFound = {
    isAxiosError: true,
    response: { status: 404, data: { detail: 'No active session found for this category' } },
    message: 'Request failed',
  };

  beforeEach(() => {
    for (const fn of [getQRData, getActiveSession, clockIn, clockOut, clockOutByCategory]) fn.mockReset();
    getQRData.mockResolvedValue(RADIO_ROOM);
    clockIn.mockResolvedValue({});
  });

  it('lets the member clock in once the other session is found to have ended', async () => {
    const user = userEvent.setup();
    getActiveSession.mockResolvedValueOnce(TRUCK_CHECK_SESSION).mockResolvedValue(null);
    clockOut.mockRejectedValue(notFound);
    renderPage();

    await user.click(await screen.findByRole('button', { name: 'Clock out of Truck check' }));

    expect(await screen.findByText(/had already ended/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Clock In' })).toBeEnabled();
  });

  it("returns to Clock In when this category's session had already ended", async () => {
    const user = userEvent.setup();
    getActiveSession
      .mockResolvedValueOnce({ ...TRUCK_CHECK_SESSION, id: 'entry-radio', categoryId: 'cat-radio' })
      .mockResolvedValue(null);
    clockOutByCategory.mockRejectedValue(notFound);
    renderPage();

    await user.click(await screen.findByRole('button', { name: 'Clock Out' }));

    expect(await screen.findByText(/had already ended/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Clock In' })).toBeEnabled();
  });

  it('drops the "already ended" notice when the next action fails', async () => {
    const user = userEvent.setup();
    getActiveSession.mockResolvedValueOnce(TRUCK_CHECK_SESSION).mockResolvedValue(null);
    clockOut.mockRejectedValue(notFound);
    clockIn.mockRejectedValue({
      isAxiosError: true,
      response: { status: 400, data: { detail: 'Category is no longer active' } },
      message: 'Request failed',
    });
    renderPage();
    await user.click(await screen.findByRole('button', { name: 'Clock out of Truck check' }));
    expect(await screen.findByText(/had already ended/)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Clock In' }));

    expect(await screen.findByText('Category is no longer active')).toBeInTheDocument();
    expect(screen.queryByText(/had already ended/)).not.toBeInTheDocument();
  });
});

// App review B15 pass 8: the page's error boxes were not announced, "Started
// At" printed the phone's clock rather than the server's, and a clock-in
// refused as a duplicate whose session lookup then failed showed nothing.
describe('AdminHoursClockInPage outcomes (pass 8)', () => {
  const serverError = {
    isAxiosError: true,
    response: { status: 500, data: { detail: 'The server could not record that.' } },
    message: 'Request failed',
  };
  const conflict = {
    isAxiosError: true,
    response: { status: 409, data: { detail: 'Already clocked in to this category.' } },
    message: 'Request failed',
  };

  beforeEach(() => {
    for (const fn of [getQRData, getActiveSession, clockIn, clockOut, clockOutByCategory]) fn.mockReset();
    getQRData.mockResolvedValue(RADIO_ROOM);
    getActiveSession.mockResolvedValue(null);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('announces a refused clock-in', async () => {
    const user = userEvent.setup();
    clockIn.mockRejectedValue(serverError);
    renderPage();

    await user.click(await screen.findByRole('button', { name: 'Clock In' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('The server could not record that.');
  });

  it('shows the history status label after clocking out', async () => {
    const user = userEvent.setup();
    getActiveSession.mockResolvedValue({ ...TRUCK_CHECK_SESSION, id: 'entry-radio', categoryId: 'cat-radio' });
    clockOutByCategory.mockResolvedValue({
      id: 'entry-radio',
      categoryId: 'cat-radio',
      categoryName: 'Radio room',
      clockInAt: '2026-11-06T09:00:00Z',
      clockOutAt: '2026-11-06T10:00:00Z',
      durationMinutes: 60,
      status: 'pending',
      message: 'Clocked out',
    });
    renderPage();

    await user.click(await screen.findByRole('button', { name: 'Clock Out' }));
    expect(await screen.findByText('Pending review')).toBeInTheDocument();
  });

  it('announces a refused clock-out', async () => {
    const user = userEvent.setup();
    getActiveSession.mockResolvedValue({ ...TRUCK_CHECK_SESSION, id: 'entry-radio', categoryId: 'cat-radio' });
    clockOutByCategory.mockRejectedValue(serverError);
    renderPage();

    await user.click(await screen.findByRole('button', { name: 'Clock Out' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('The server could not record that.');
  });

  it("shows the server's start time, not the phone's", async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-11-06T09:47:00Z'));
    const user = userEvent.setup();
    clockIn.mockResolvedValue({
      id: 'entry-radio',
      categoryId: 'cat-radio',
      categoryName: 'Radio room',
      clockInAt: '2026-11-06T09:00:00Z',
      status: 'active',
      message: 'Clocked in',
    });
    renderPage();

    await user.click(await screen.findByRole('button', { name: 'Clock In' }));

    const started = await screen.findByText(
      (_, element) => element?.tagName === 'P' && (element.textContent ?? '').startsWith('Started At:')
    );
    expect(started).toHaveTextContent(formatTime('2026-11-06T09:00:00Z', 'UTC'));
    expect(started).not.toHaveTextContent(formatTime('2026-11-06T09:47:00Z', 'UTC'));
  });

  it('says so when a duplicate clock-in cannot find the session it collided with', async () => {
    const user = userEvent.setup();
    clockIn.mockRejectedValue(conflict);
    getActiveSession.mockResolvedValueOnce(null).mockRejectedValue(serverError);
    renderPage();

    await user.click(await screen.findByRole('button', { name: 'Clock In' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('Already clocked in to this category.');
    expect(screen.getByRole('button', { name: 'Clock In' })).toBeEnabled();
  });
});
