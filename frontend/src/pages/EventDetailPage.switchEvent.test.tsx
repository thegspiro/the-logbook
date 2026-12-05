/**
 * App review B17 pass 8 (EV2-53): moving from one event to another reuses the
 * page, so whatever the first event left behind — its roster, its stats, or
 * its own response arriving late — must not be shown under the second one's
 * address, where every action on the page targets the second event.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Link, Route, Routes } from 'react-router';
import { renderWithRouter } from '../test/utils';
import { EventDetailRoute } from './EventDetailPage';
import * as apiModule from '../services/api';
import type { Event } from '../types/event';

vi.mock('../services/api', () => ({
  userService: { getUsers: vi.fn() },
  eventService: {
    getEvent: vi.fn(),
    getEvents: vi.fn(),
    getEventRSVPs: vi.fn(),
    getEventAttendees: vi.fn(),
    getEventStats: vi.fn(),
    getRSVPHistory: vi.fn(),
    getMyAttendancePetition: vi.fn(),
    getAttendancePetitions: vi.fn(),
  },
  trainingSessionService: { getSessionByEvent: vi.fn() },
}));
vi.mock('../components/event-detail/TrainingSessionLinkageCard', () => ({ default: () => null }));
vi.mock('../services/electionService', () => ({ electionService: { getElectionsByEvent: vi.fn() } }));
vi.mock('../components/event-detail/EventGuestsCard', () => ({ default: () => null }));
vi.mock('../components/event-detail/EventApparatusCrewCard', () => ({ default: () => null }));
vi.mock('../components/event-detail/EventCardTapsCard', () => ({ EventCardTapsCard: () => null }));
vi.mock('../hooks/useEnabledModules', () => ({
  useEnabledModules: () => ({ isModuleOn: () => false, enabledModules: null, isLoading: false }),
}));
vi.mock('../hooks/useConnectedIntegrations', () => ({
  useConnectedIntegrations: () => ({ connected: new Set<string>(), loading: false, isConnected: () => false }),
}));
vi.mock('react-hot-toast', () => ({ default: { success: vi.fn(), error: vi.fn() } }));
const mockAuthState = { checkPermission: () => false, user: null };
vi.mock('../stores/authStore', () => ({
  useAuthStore: vi.fn((selector?: (state: Record<string, unknown>) => unknown) =>
    selector ? selector(mockAuthState as unknown as Record<string, unknown>) : mockAuthState
  ),
}));

const eventCalled = (id: string, title: string): Event => ({
  id,
  organization_id: 'org-1',
  title,
  event_type: 'social',
  start_datetime: '2030-04-15T18:00:00Z',
  end_datetime: '2030-04-15T20:00:00Z',
  requires_rsvp: false,
  is_mandatory: false,
  allow_guests: false,
  ask_dietary_restrictions: false,
  send_reminders: false,
  reminder_target: 'all',
  reminder_schedule: [24],
  is_cancelled: false,
  created_at: '2026-01-20T10:00:00Z',
  updated_at: '2026-01-20T10:00:00Z',
});

const renderAt = (path: string) => {
  window.history.replaceState({}, '', path);
  return renderWithRouter(
    <>
      <Link to="/events/evt-b">Next occurrence</Link>
      <Routes>
        <Route path="/events/:id" element={<EventDetailRoute />} />
      </Routes>
    </>
  );
};

describe('EventDetailPage moving to another event', () => {
  const { eventService } = apiModule;

  beforeEach(() => {
    vi.mocked(eventService.getEvent).mockReset();
    vi.mocked(eventService.getEvents).mockReset();
    vi.mocked(eventService.getEvents).mockResolvedValue([]);
  });

  it('shows the event at the address, even when the previous event answers last', async () => {
    let answerA: (event: Event) => void = () => undefined;
    vi.mocked(eventService.getEvent).mockImplementation((id: string) =>
      id === 'evt-a'
        ? new Promise<Event>((resolve) => {
            answerA = resolve;
          })
        : Promise.resolve(eventCalled('evt-b', 'Second Event'))
    );
    renderAt('/events/evt-a');

    await userEvent.setup().click(screen.getByRole('link', { name: 'Next occurrence' }));
    expect(await screen.findByRole('heading', { level: 1, name: 'Second Event' })).toBeInTheDocument();

    answerA(eventCalled('evt-a', 'First Event'));
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(screen.queryByRole('heading', { level: 1, name: 'First Event' })).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 1, name: 'Second Event' })).toBeInTheDocument();
  });
});
