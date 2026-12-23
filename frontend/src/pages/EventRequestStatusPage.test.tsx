import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { AxiosError, type AxiosResponse } from 'axios';
import { Link, MemoryRouter, Route, Routes } from 'react-router';

const checkPublicStatus = vi.fn();
const publicCancelRequest = vi.fn();

vi.mock('../services/api', () => ({
  eventRequestService: {
    checkPublicStatus: (...args: unknown[]) => checkPublicStatus(...args) as unknown,
    publicCancelRequest: (...args: unknown[]) => publicCancelRequest(...args) as unknown,
  },
}));

vi.mock('../services/outreachFeedbackServices', () => ({
  outreachFeedbackService: {
    getPublicFeedbackForm: () =>
      Promise.resolve({ form_name: 'Outreach feedback', contact_name: 'Pat Rivera', fields: [] }),
  },
}));

// The visitor's own clock: a requester whose laptop is on UTC.
vi.mock('../hooks/useTimezone', () => ({ useTimezone: () => 'UTC' }));

import EventRequestStatusPage from './EventRequestStatusPage';

const STATUS = {
  contact_name: 'Pat Rivera',
  outreach_type: 'fire_safety_demo',
  outreach_type_label: 'Smokey Visits',
  status: 'scheduled',
  date_flexibility: 'specific_dates',
  preferred_date_start: '2027-01-15',
  preferred_date_end: '2027-01-29',
  created_at: '2026-11-20T19:49:48Z',
  updated_at: '2026-11-20T19:51:00Z',
  // 6:00 PM on the 21st in Chicago is already the 22nd in UTC.
  event_date: '2027-01-22T00:00:00Z',
  can_cancel: true,
  timezone: 'America/Chicago',
};

const renderPage = () =>
  render(
    <MemoryRouter initialEntries={['/event-request/status/tok']}>
      <Routes>
        <Route path="/event-request/status/:token" element={<EventRequestStatusPage />} />
      </Routes>
    </MemoryRouter>
  );

describe('EventRequestStatusPage dates', () => {
  beforeEach(() => {
    checkPublicStatus.mockReset();
    checkPublicStatus.mockResolvedValue(STATUS);
  });

  it('shows the requested days as written, whatever the visitor’s timezone', async () => {
    renderPage();

    expect(await screen.findByText(/Jan 15, 2027 — Jan 29, 2027/)).toBeInTheDocument();
  });

  it('shows the scheduled date on the department’s calendar, not the visitor’s', async () => {
    renderPage();

    expect(await screen.findByText('Thursday, January 21, 2027 at 6:00 PM')).toBeInTheDocument();
    expect(screen.queryByText(/January 22/)).not.toBeInTheDocument();
  });
});

describe('EventRequestStatusPage feedback', () => {
  beforeEach(() => {
    checkPublicStatus.mockReset();
  });

  it("offers the department's feedback form once the request is completed", async () => {
    checkPublicStatus.mockResolvedValue({ ...STATUS, status: 'completed', can_cancel: false, feedback_offered: true });
    renderPage();

    expect(await screen.findByRole('heading', { name: 'Outreach feedback' })).toBeInTheDocument();
  });

  it('thanks a requester who has already answered', async () => {
    checkPublicStatus.mockResolvedValue({ ...STATUS, status: 'completed', can_cancel: false, feedback_sent: true });
    renderPage();

    expect(await screen.findByText(/Thank you for your feedback/)).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Outreach feedback' })).not.toBeInTheDocument();
  });
});

// App review B17 pass 7: a failed cancel put its error in the page-level
// error, which replaced the whole page with "Request Not Found" and no way
// back; and a cancel that worked but whose refresh failed said it had failed.
describe('EventRequestStatusPage cancelling', () => {
  beforeEach(() => {
    checkPublicStatus.mockReset();
    publicCancelRequest.mockReset();
    checkPublicStatus.mockResolvedValue({ ...STATUS, status: 'submitted' });
  });

  const openCancel = async () => {
    const user = userEvent.setup();
    renderPage();
    await user.click(await screen.findByRole('button', { name: 'Need to cancel this request?' }));
    await user.click(screen.getByRole('button', { name: 'Yes, Cancel Request' }));
  };

  it('keeps the request on screen and says the cancel failed', async () => {
    publicCancelRequest.mockRejectedValue(new Error('Server error'));

    await openCancel();

    expect(await screen.findByRole('alert')).toHaveTextContent(/could not cancel/i);
    expect(screen.queryByText('Request Not Found')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Yes, Cancel Request' })).toBeInTheDocument();
  });

  it('says the request was cancelled when only the refresh after it fails', async () => {
    publicCancelRequest.mockResolvedValue({});
    checkPublicStatus.mockResolvedValueOnce({ ...STATUS, status: 'submitted' }).mockRejectedValue(new Error('x'));

    await openCancel();

    expect(await screen.findByText(/request was cancelled/i)).toBeInTheDocument();
    expect(screen.queryByText(/could not cancel/i)).not.toBeInTheDocument();
  });

  // The router keeps the page mounted when only the token changes, so the
  // first request's cancel notice was shown on the second one.
  it("does not carry one request's cancel notice to another", async () => {
    publicCancelRequest.mockResolvedValue({});
    const user = userEvent.setup();
    render(
      <MemoryRouter initialEntries={['/event-request/status/tok']}>
        <Link to="/event-request/status/other">Other request</Link>
        <Routes>
          <Route path="/event-request/status/:token" element={<EventRequestStatusPage />} />
        </Routes>
      </MemoryRouter>
    );
    await user.click(await screen.findByRole('button', { name: 'Need to cancel this request?' }));
    await user.click(screen.getByRole('button', { name: 'Yes, Cancel Request' }));
    expect(await screen.findByText(/request was cancelled/i)).toBeInTheDocument();

    await user.click(screen.getByRole('link', { name: 'Other request' }));

    await waitFor(() => expect(checkPublicStatus).toHaveBeenLastCalledWith('other'));
    expect(await screen.findByRole('button', { name: 'Need to cancel this request?' })).toBeInTheDocument();
    expect(screen.queryByText(/request was cancelled/i)).not.toBeInTheDocument();
  });
});

describe('EventRequestStatusPage says only what is true', () => {
  beforeEach(() => {
    checkPublicStatus.mockReset();
  });

  it('names the type as the department does, and promises email only when it is sent', async () => {
    checkPublicStatus.mockResolvedValue({ ...STATUS, email_updates: true });
    renderPage();
    expect(await screen.findByText(/Smokey Visits — requested by Pat Rivera/)).toBeInTheDocument();
    expect(screen.getByText(/We email you when there is news/)).toBeInTheDocument();
  });

  it('points a requester with no email back to this page', async () => {
    checkPublicStatus.mockResolvedValue({ ...STATUS, email_updates: false });
    renderPage();
    expect(await screen.findByText(/Keep the link to this page/)).toBeInTheDocument();
    expect(screen.queryByText(/email/i)).not.toBeInTheDocument();
  });

  it('shows the latest date when it is the only one asked for', async () => {
    checkPublicStatus.mockResolvedValue({ ...STATUS, preferred_date_start: null });
    renderPage();
    expect(await screen.findByText('By Jan 29, 2027')).toBeInTheDocument();
  });

  it.each([
    [404, 'Request Not Found'],
    [429, 'Could Not Load Your Request'],
    [500, 'Could Not Load Your Request'],
  ])('answers a %i with %s', async (status, title) => {
    checkPublicStatus.mockRejectedValue(
      new AxiosError('x', 'ERR', undefined, undefined, { status, data: {} } as AxiosResponse)
    );
    renderPage();
    expect(await screen.findByRole('heading', { name: title })).toBeInTheDocument();
  });
});
