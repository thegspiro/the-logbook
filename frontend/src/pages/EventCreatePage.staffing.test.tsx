/**
 * A new outreach event opens its volunteer signup sheet with the event (owner
 * request 2026-12-11): the Create Event form carries the roles, set by hand
 * or filled by a template, and sends them only where the server takes them.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithRouter } from '../test/utils';
import EventCreatePage from './EventCreatePage';
import * as apiModule from '../services/api';
import type { Event } from '../types/event';

const stationTour = {
  id: 'tpl-tour',
  name: 'Station Tour',
  event_type: 'public_education',
  default_title: 'Station Tour',
  default_duration_minutes: 60,
  default_volunteer_setup_minutes: 30,
  is_active: true,
  requires_rsvp: false,
  is_mandatory: false,
  allow_guests: false,
  staffing_roles: [
    { role: 'tour_guide', count: 2, essential: true },
    { role: 'puppeteer', count: 1, essential: true },
  ],
};

vi.mock('../services/api', () => ({
  eventService: {
    createEvent: vi.fn(),
    createRecurringEvent: vi.fn(),
    getEvents: vi.fn().mockResolvedValue([]),
    getTemplates: vi.fn().mockResolvedValue([]),
    getVisibleEventTypes: vi.fn().mockResolvedValue([]),
    getVisibleEventTypesWithCategories: vi.fn().mockResolvedValue({
      visible_event_types: [],
      custom_event_categories: [],
      visible_custom_categories: [],
    }),
  },
  eventRequestService: {
    getStaffingVocabulary: vi.fn().mockResolvedValue({
      roles: [
        { value: 'tour_guide', label: 'Tour Guide' },
        { value: 'greeter', label: 'Greeter' },
      ],
      staffableEventTypes: ['public_education', 'fundraiser', 'ceremony', 'social'],
    }),
  },
  roleService: { getRoles: vi.fn().mockResolvedValue([]) },
  userService: { getUsers: vi.fn().mockResolvedValue([]) },
  locationsService: { getLocations: vi.fn().mockResolvedValue([]) },
  trainingService: { getCourses: vi.fn() },
}));

vi.mock('../hooks/useTrainingLinkageData', () => ({
  useTrainingLinkageData: () => ({ categories: [], requirements: [], programs: [], phases: [] }),
}));
vi.mock('../hooks/useRanks', () => ({ useRanks: () => ({ formatRank: (rank: string) => rank }) }));
vi.mock('../hooks/useTimezone', () => ({ useTimezone: () => 'America/New_York' }));

const mockNavigate = vi.fn();
vi.mock('react-router', async () => {
  const actual = await vi.importActual('react-router');
  return { ...actual, useNavigate: () => mockNavigate };
});

describe('EventCreatePage volunteer signup sheet', () => {
  const { eventService } = apiModule;

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-09-29T01:48:00Z'));
    vi.mocked(eventService.createEvent).mockReset();
    vi.mocked(eventService.createEvent).mockResolvedValue({ id: 'new-1' } as unknown as Event);
    vi.mocked(eventService.getTemplates).mockReset();
    vi.mocked(eventService.getTemplates).mockResolvedValue([stationTour] as never);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  const pickStationTour = async () => {
    renderWithRouter(<EventCreatePage />);
    const picker = await screen.findByRole('combobox', { name: 'Start from a template' });
    await screen.findByRole('option', { name: 'Station Tour' });
    fireEvent.change(picker, { target: { value: 'tpl-tour' } });
  };

  const submittedRoles = async () => {
    await waitFor(() => expect(eventService.createEvent).toHaveBeenCalledTimes(1));
    return vi.mocked(eventService.createEvent).mock.calls[0]?.[0]?.staffing_roles;
  };

  it('creates an outreach event with the template roles the department still has', async () => {
    const user = userEvent.setup();
    await pickStationTour();

    expect(await screen.findByRole('heading', { name: 'Volunteer Sign-Up' })).toBeInTheDocument();
    expect(screen.getByLabelText('Role 1')).toHaveValue('tour_guide');
    expect(screen.getByLabelText('How many for role 1')).toHaveValue(2);
    expect(screen.queryByLabelText('Role 2')).not.toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent(
      'One role from the template is no longer in your outreach roles'
    );

    await user.click(screen.getByRole('button', { name: /create event/i }));

    expect(await submittedRoles()).toEqual([{ role: 'tour_guide', count: 2, essential: true }]);
  });

  it('sends the roles added by hand', async () => {
    const user = userEvent.setup();
    await pickStationTour();
    await screen.findByRole('heading', { name: 'Volunteer Sign-Up' });
    await user.click(screen.getByRole('button', { name: 'Add a role' }));
    expect(screen.getByLabelText('Role 2')).toHaveValue('greeter');

    await user.click(screen.getByRole('button', { name: /create event/i }));

    expect(await submittedRoles()).toEqual([
      { role: 'tour_guide', count: 2, essential: true },
      { role: 'greeter', count: 1 },
    ]);
  });

  it('offers no sheet, and sends no roles, once the type cannot open one', async () => {
    const user = userEvent.setup();
    await pickStationTour();
    await screen.findByRole('heading', { name: 'Volunteer Sign-Up' });
    await user.selectOptions(screen.getByLabelText(/event type/i), 'business_meeting');

    expect(screen.queryByRole('heading', { name: 'Volunteer Sign-Up' })).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /create event/i }));

    await waitFor(() => expect(eventService.createEvent).toHaveBeenCalledTimes(1));
    expect(vi.mocked(eventService.createEvent).mock.calls[0]?.[0]).not.toHaveProperty('staffing_roles');
  });

  // Owner decision, 2026-12-17: the public is told the start, the volunteers
  // an earlier arrival time.
  const submittedSetup = async () => {
    await waitFor(() => expect(eventService.createEvent).toHaveBeenCalledTimes(1));
    return vi.mocked(eventService.createEvent).mock.calls[0]?.[0];
  };

  it("starts from the template's volunteer setup time and sends it", async () => {
    const user = userEvent.setup();
    await pickStationTour();

    const setup = await screen.findByLabelText('Volunteer Setup');
    expect(setup).toHaveValue('30');
    expect(screen.getByText(/^Volunteers arrive at /)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /create event/i }));

    expect((await submittedSetup())?.volunteer_setup_minutes).toBe(30);
  });

  it('sends the setup time picked by hand, and none when set back to none', async () => {
    const user = userEvent.setup();
    await pickStationTour();
    const setup = await screen.findByLabelText('Volunteer Setup');

    await user.selectOptions(setup, '0');
    expect(screen.queryByText(/^Volunteers arrive at /)).not.toBeInTheDocument();
    await user.selectOptions(setup, '60');
    await user.click(screen.getByRole('button', { name: /create event/i }));

    expect((await submittedSetup())?.volunteer_setup_minutes).toBe(60);
  });

  it('offers no setup time, and sends none, once the type cannot open a sheet', async () => {
    const user = userEvent.setup();
    await pickStationTour();
    await screen.findByLabelText('Volunteer Setup');
    await user.selectOptions(screen.getByLabelText(/event type/i), 'business_meeting');

    expect(screen.queryByLabelText('Volunteer Setup')).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /create event/i }));

    expect(await submittedSetup()).not.toHaveProperty('volunteer_setup_minutes');
  });
});
