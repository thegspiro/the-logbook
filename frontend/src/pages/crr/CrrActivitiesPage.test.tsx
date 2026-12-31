import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router';
import type { CrrActivity, CrrFormOptions } from '../../types/crr';

const getFormOptions = vi.fn();
const listActivities = vi.fn();
const createActivity = vi.fn();
const deleteActivity = vi.fn();
const updateActivity = vi.fn();
const lookupZip = vi.fn();
const findRepeatVisits = vi.fn();
vi.mock('../../services/crrServices', () => ({
  crrService: {
    getFormOptions: (...args: unknown[]) => getFormOptions(...args) as unknown,
    listActivities: (...args: unknown[]) => listActivities(...args) as unknown,
    createActivity: (...args: unknown[]) => createActivity(...args) as unknown,
    deleteActivity: (...args: unknown[]) => deleteActivity(...args) as unknown,
    updateActivity: (...args: unknown[]) => updateActivity(...args) as unknown,
    lookupZip: (...args: unknown[]) => lookupZip(...args) as unknown,
    findRepeatVisits: (...args: unknown[]) => findRepeatVisits(...args) as unknown,
  },
}));
vi.mock('../../hooks/useTimezone', () => ({ useTimezone: () => 'America/New_York' }));
vi.mock('../../components/events/EventsPageHeader', () => ({
  EventsPageHeader: ({ title, actions }: { title: string; actions: React.ReactNode }) => (
    <header>
      <h1>{title}</h1>
      {actions}
    </header>
  ),
}));

import { ConfirmProvider } from '../../contexts/ConfirmContext';
import { formatDate } from '../../utils/dateFormatting';
import { useAuthStore } from '../../stores/authStore';
import type { CurrentUser } from '../../types/auth';
import CrrActivitiesPage from './CrrActivitiesPage';

const options: CrrFormOptions = {
  retired_activity_types: [],
  activity_types: [
    {
      id: 't-smoke',
      code: 'smoke_alarm_install',
      name: 'Smoke alarm install',
      description: null,
      is_system: true,
      is_active: true,
      sort_order: 0,
      measures: [
        { id: 'm-alarms', code: 'alarms_installed', label: 'Alarms installed', is_active: true, sort_order: 0 },
      ],
      tag_ids: [],
      admin_hours_category_id: null,
    },
  ],
  tags: [],
  default_city: 'Falls Church',
  default_state: 'VA',
  zip_lookup_enabled: true,
  members: [{ id: 'me', name: 'Alex Rivera' }],
  retention_months: 24,
  can_view_contact: false,
};

const activity = (overrides: Partial<CrrActivity>): CrrActivity => ({
  id: 'a1',
  activity_type_id: 't-smoke',
  activity_type_name: 'Smoke alarm install',
  event_id: null,
  event_title: null,
  occurred_at: '2026-11-20T15:00:00Z',
  zip_code: '22046',
  city: 'Falls Church',
  state: 'VA',
  county: 'Falls Church (city)',
  counts: [{ measure_id: 'm-alarms', label: 'Alarms installed', quantity: 3 }],
  tags: [],
  members: [{ user_id: 'me', name: 'Alex Rivera', minutes: 90 }],
  recorded_by_name: 'Alex Rivera',
  has_resident_details: false,
  resident_details_cleared: false,
  street_address: null,
  resident_name: null,
  resident_phone: null,
  resident_email: null,
  notes: null,
  can_edit: true,
  ...overrides,
});

const LocationEcho = () => <output aria-label="Location">{useLocation().search}</output>;

const renderPage = (path = '/events/crr-activities') =>
  render(
    <MemoryRouter initialEntries={[path]}>
      <ConfirmProvider>
        <Routes>
          <Route
            path="/events/crr-activities"
            element={
              <>
                <CrrActivitiesPage />
                <LocationEcho />
              </>
            }
          />
        </Routes>
      </ConfirmProvider>
    </MemoryRouter>
  );

describe('CrrActivitiesPage', () => {
  beforeEach(() => {
    for (const mock of [
      getFormOptions,
      listActivities,
      createActivity,
      deleteActivity,
      updateActivity,
      lookupZip,
      findRepeatVisits,
    ])
      mock.mockReset();
    getFormOptions.mockResolvedValue(structuredClone(options));
    listActivities.mockResolvedValue({ items: [activity({})], total: 1 });
    useAuthStore.setState({ user: { id: 'me' } as CurrentUser });
  });

  it('lists activities with their counts, place and members', async () => {
    renderPage();

    const card = await screen.findByRole('listitem', { name: 'Smoke alarm install' });
    expect(within(card).getByText('Alarms installed: 3')).toBeInTheDocument();
    expect(within(card).getByText('Falls Church, VA 22046')).toBeInTheDocument();
    expect(within(card).getByText('Alex Rivera (1 h 30 min)')).toBeInTheDocument();
  });

  it('says resident details were recorded without showing them, or that they were cleared', async () => {
    listActivities.mockResolvedValue({
      items: [
        activity({ id: 'kept', has_resident_details: true }),
        activity({ id: 'gone', activity_type_name: 'Home safety survey', resident_details_cleared: true }),
      ],
      total: 2,
    });
    renderPage();

    expect(await screen.findByText(/Resident details recorded\./)).toBeInTheDocument();
    expect(screen.getByText('Resident details were cleared after the retention period.')).toBeInTheDocument();
  });

  it('shows the details to someone allowed to see them', async () => {
    listActivities.mockResolvedValue({
      items: [activity({ has_resident_details: true, street_address: '12 Oak St', notes: 'Ask for Pat' })],
      total: 1,
    });
    renderPage();

    expect(await screen.findByText('12 Oak St')).toBeInTheDocument();
    expect(screen.getByText('Ask for Pat')).toBeInTheDocument();
  });

  it('heads notes as notes, apart from the resident details', async () => {
    listActivities.mockResolvedValue({
      items: [activity({ notes: 'Back door sticks' })],
      total: 1,
    });
    renderPage();

    const card = await screen.findByRole('listitem', { name: 'Smoke alarm install' });
    expect(within(card).getByText('Notes')).toBeInTheDocument();
    expect(within(card).queryByText('Resident details')).not.toBeInTheDocument();
  });

  it('says when the filters match nothing, rather than that nothing was logged', async () => {
    const user = userEvent.setup();
    renderPage();
    await screen.findByRole('listitem', { name: 'Smoke alarm install' });

    listActivities.mockResolvedValue({ items: [], total: 0 });
    await user.selectOptions(screen.getByLabelText('When'), 'all');
    expect(await screen.findByText('No CRR activities yet')).toBeInTheDocument();

    await user.selectOptions(screen.getByLabelText('Activity type'), 't-smoke');
    expect(await screen.findByText('No activities match these filters')).toBeInTheDocument();
  });

  it('keeps the form-options failure on screen and says why logging is unavailable', async () => {
    getFormOptions.mockRejectedValue(new Error('Options are down'));
    renderPage();

    await screen.findByRole('listitem', { name: 'Smoke alarm install' });
    const button = screen.getByRole('button', { name: 'Log a CRR activity' });
    expect(button).toBeDisabled();
    expect(button).toHaveAccessibleDescription(/Options are down/);
  });

  it('shows the filter chosen last when answers arrive out of order', async () => {
    const user = userEvent.setup();
    renderPage();
    await screen.findByRole('listitem', { name: 'Smoke alarm install' });

    let answerSlowly: (value: { items: CrrActivity[]; total: number }) => void = () => undefined;
    listActivities.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          answerSlowly = resolve;
        })
    );
    listActivities.mockResolvedValueOnce({
      items: [activity({ id: 'year', activity_type_name: 'Car seat inspection' })],
      total: 1,
    });
    await user.selectOptions(screen.getByLabelText('When'), 'all');
    await user.selectOptions(screen.getByLabelText('When'), '365');
    expect(await screen.findByRole('listitem', { name: 'Car seat inspection' })).toBeInTheDocument();

    await act(async () =>
      answerSlowly({ items: [activity({ id: 'old', activity_type_name: 'School program' })], total: 1 })
    );

    expect(screen.getByRole('listitem', { name: 'Car seat inspection' })).toBeInTheDocument();
    expect(screen.queryByRole('listitem', { name: 'School program' })).not.toBeInTheDocument();
  });

  it('deletes only after confirming', async () => {
    const user = userEvent.setup();
    deleteActivity.mockResolvedValue(undefined);
    renderPage();

    await user.click(await screen.findByRole('button', { name: 'Delete this Smoke alarm install activity' }));
    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveTextContent('the Admin Hours it credited are removed with it');
    await user.click(within(dialog).getByRole('button', { name: 'Delete' }));

    expect(deleteActivity).toHaveBeenCalledWith('a1');
    expect(screen.queryByRole('listitem', { name: 'Smoke alarm install' })).not.toBeInTheDocument();
  });

  it('opens the form from ?new=1, then drops the flag', async () => {
    renderPage('/events/crr-activities?new=1');

    expect(await screen.findByRole('dialog', { name: 'Log a CRR activity' })).toBeInTheDocument();
    expect(screen.getByRole('status', { name: 'Location' })).not.toHaveTextContent('new=1');
  });

  it('records an activity with the recorder credited by default', async () => {
    const user = userEvent.setup();
    createActivity.mockResolvedValue(activity({ id: 'a2' }));
    renderPage();

    await user.click(await screen.findByRole('button', { name: 'Log a CRR activity' }));
    const dialog = await screen.findByRole('dialog', { name: 'Log a CRR activity' });
    await user.selectOptions(within(dialog).getByLabelText(/Activity type/), 't-smoke');
    await user.type(within(dialog).getByLabelText('Alarms installed'), '4');
    await user.click(within(dialog).getByRole('button', { name: 'Record activity' }));

    expect(createActivity).toHaveBeenCalledWith(
      expect.objectContaining({
        activity_type_id: 't-smoke',
        counts: { 'm-alarms': 4 },
        city: 'Falls Church',
        state: 'VA',
        members: { me: 60 },
        has_resident_details: false,
      })
    );
  });

  describe('at a shared station', () => {
    beforeEach(() => {
      const station = { id: 's1', name: 'Hall', areas: ['events'] };
      useAuthStore.setState({ user: { id: 'me', station } as unknown as CurrentUser });
    });

    it('records an activity without naming anybody, and says why', async () => {
      const user = userEvent.setup();
      createActivity.mockResolvedValue(activity({ id: 'a2', members: [] }));
      renderPage();

      await user.click(await screen.findByRole('button', { name: 'Log a CRR activity' }));
      const dialog = await screen.findByRole('dialog', { name: 'Log a CRR activity' });
      expect(within(dialog).queryByRole('button', { name: 'Add a member' })).not.toBeInTheDocument();
      expect(within(dialog).getByText(/log this from your own phone or computer/)).toBeInTheDocument();
      await user.selectOptions(within(dialog).getByLabelText(/Activity type/), 't-smoke');
      await user.click(within(dialog).getByRole('button', { name: 'Record activity' }));

      expect(createActivity).toHaveBeenCalledWith(expect.objectContaining({ members: {} }));
    });

    it('deletes only an activity that credited nobody', async () => {
      listActivities.mockResolvedValue({
        items: [activity({}), activity({ id: 'a2', activity_type_name: 'Car seat check', members: [] })],
        total: 2,
      });
      renderPage();

      expect(await screen.findByRole('button', { name: 'Delete this Car seat check activity' })).toBeInTheDocument();
      expect(
        screen.queryByRole('button', { name: 'Delete this Smoke alarm install activity' })
      ).not.toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Edit this Smoke alarm install activity' })).toBeInTheDocument();
    });
  });

  it('fills city and state from the ZIP code', async () => {
    const user = userEvent.setup();
    lookupZip.mockResolvedValue({ zip_code: '90210', city: 'Beverly Hills', state: 'CA', county: 'Los Angeles' });
    renderPage();

    await user.click(await screen.findByRole('button', { name: 'Log a CRR activity' }));
    const dialog = await screen.findByRole('dialog', { name: 'Log a CRR activity' });
    await user.type(within(dialog).getByLabelText('ZIP code'), '90210');
    await user.tab();

    expect(lookupZip).toHaveBeenCalledWith('90210');
    expect(await within(dialog).findByDisplayValue('Beverly Hills')).toBeInTheDocument();
    expect(within(dialog).getByDisplayValue('CA')).toBeInTheDocument();
    expect(within(dialog).getByRole('link', { name: 'GeoNames' })).toHaveAttribute('href', 'https://www.geonames.org');
    expect(within(dialog).getByLabelText('ZIP code')).toHaveAccessibleDescription(/using GeoNames ZIP code data/);
  });

  describe('repeat visits', () => {
    beforeEach(() => {
      lookupZip.mockReset();
      lookupZip.mockResolvedValue({ zip_code: '22046', city: 'Falls Church', state: 'VA', county: 'Falls Church' });
    });

    const openLog = async (user: ReturnType<typeof userEvent.setup>) => {
      await user.click(await screen.findByRole('button', { name: 'Log a CRR activity' }));
      const dialog = await screen.findByRole('dialog', { name: 'Log a CRR activity' });
      await user.click(within(dialog).getByRole('checkbox', { name: 'Add resident details' }));
      return dialog;
    };

    it('marks a card that is a repeat visit, and no other', async () => {
      listActivities.mockResolvedValue({
        items: [
          activity({ id: 'again', earlier_visits: 2 }),
          activity({ id: 'first', activity_type_name: 'Home safety survey', earlier_visits: 0 }),
        ],
        total: 2,
      });
      renderPage();

      const again = await screen.findByRole('listitem', { name: 'Smoke alarm install' });
      expect(within(again).getByText('Repeat visit')).toBeInTheDocument();
      expect(within(again).getByText(/2 earlier visits to this address/)).toBeInTheDocument();
      const first = screen.getByRole('listitem', { name: 'Home safety survey' });
      expect(within(first).queryByText('Repeat visit')).not.toBeInTheDocument();
    });

    it('tells someone who can see addresses that one was visited before', async () => {
      const user = userEvent.setup();
      getFormOptions.mockResolvedValue({ ...structuredClone(options), can_view_contact: true });
      findRepeatVisits.mockResolvedValue({
        earlier_visits: 2,
        last_occurred_at: '2026-10-14T15:00:00Z',
        last_activity_type_name: 'Smoke alarm install',
      });
      renderPage();

      const dialog = await openLog(user);
      await user.type(within(dialog).getByLabelText('ZIP code'), '22046');
      await user.type(within(dialog).getByLabelText('Street address'), '12 Oak St');
      await user.tab();

      expect(findRepeatVisits).toHaveBeenLastCalledWith('12 Oak St', '22046');
      const expected = `This address was visited 2 times before, most recently on ${formatDate(
        '2026-10-14T15:00:00Z',
        'America/New_York'
      )} (Smoke alarm install).`;
      await vi.waitFor(() =>
        expect(
          within(dialog)
            .getAllByRole('status')
            .map((el) => el.textContent)
        ).toContain(expected)
      );
    });

    it('does not look an address up for someone who cannot see resident details', async () => {
      const user = userEvent.setup();
      renderPage();

      const dialog = await openLog(user);
      await user.type(within(dialog).getByLabelText('ZIP code'), '22046');
      await user.type(within(dialog).getByLabelText('Street address'), '12 Oak St');
      await user.tab();

      expect(findRepeatVisits).not.toHaveBeenCalled();
    });

    it('says when the check could not be made, rather than implying the address is new', async () => {
      const user = userEvent.setup();
      getFormOptions.mockResolvedValue({ ...structuredClone(options), can_view_contact: true });
      findRepeatVisits.mockRejectedValue(new Error('down'));
      renderPage();

      const dialog = await openLog(user);
      await user.type(within(dialog).getByLabelText('ZIP code'), '22046');
      await user.type(within(dialog).getByLabelText('Street address'), '12 Oak St');
      await user.tab();

      expect(await within(dialog).findByText('Earlier visits to this address could not be checked.')).toHaveAttribute(
        'role',
        'status'
      );
    });
  });

  it('saves the place of the ZIP code just typed, though its lookup is still running', async () => {
    const user = userEvent.setup();
    let answer: (place: unknown) => void = () => undefined;
    lookupZip.mockReturnValue(
      new Promise((resolve) => {
        answer = resolve;
      })
    );
    createActivity.mockResolvedValue(activity({ id: 'new' }));
    renderPage();

    await user.click(await screen.findByRole('button', { name: 'Log a CRR activity' }));
    const dialog = await screen.findByRole('dialog', { name: 'Log a CRR activity' });
    await user.selectOptions(within(dialog).getByLabelText(/Activity type/), 't-smoke');
    await user.type(within(dialog).getByLabelText('ZIP code'), '90210');
    // Straight from the ZIP box to Save.
    await user.click(within(dialog).getByRole('button', { name: 'Record activity' }));
    answer({ zip_code: '90210', city: 'Beverly Hills', state: 'CA', county: 'Los Angeles' });

    await vi.waitFor(() => expect(createActivity).toHaveBeenCalled());
    expect(createActivity.mock.calls[0]?.[0]).toMatchObject({ zip_code: '90210', city: 'Beverly Hills', state: 'CA' });
  });

  it('replaces the place of a ZIP code that was corrected', async () => {
    const user = userEvent.setup();
    lookupZip.mockImplementation((zip: string) =>
      Promise.resolve(
        zip === '90210'
          ? { zip_code: zip, city: 'Beverly Hills', state: 'CA', county: 'Los Angeles' }
          : { zip_code: zip, city: 'Arlington', state: 'VA', county: 'Arlington' }
      )
    );
    renderPage();

    await user.click(await screen.findByRole('button', { name: 'Log a CRR activity' }));
    const dialog = await screen.findByRole('dialog', { name: 'Log a CRR activity' });
    const zip = within(dialog).getByLabelText('ZIP code');
    await user.type(zip, '90210');
    await user.tab();
    await within(dialog).findByDisplayValue('Beverly Hills');
    await user.clear(zip);
    await user.type(zip, '22201');
    await user.tab();

    expect(await within(dialog).findByDisplayValue('Arlington')).toBeInTheDocument();
    expect(within(dialog).getByDisplayValue('VA')).toBeInTheDocument();
  });

  describe('a retired activity type', () => {
    beforeEach(() => {
      getFormOptions.mockResolvedValue({
        ...structuredClone(options),
        activity_types: [],
        retired_activity_types: structuredClone(options.activity_types),
      });
    });

    it('can still be filtered on, and says it is retired', async () => {
      renderPage();

      expect(await screen.findByRole('option', { name: 'Smoke alarm install (retired)' })).toBeInTheDocument();
    });

    it('keeps its counts when one of its activities is edited', async () => {
      const user = userEvent.setup();
      updateActivity.mockResolvedValue(activity({}));
      renderPage();

      const button = await screen.findByRole('button', { name: 'Edit this Smoke alarm install activity' });
      await vi.waitFor(() => expect(button).toBeEnabled());
      await user.click(button);
      const dialog = await screen.findByRole('dialog', { name: 'Edit Smoke alarm install' });
      expect(within(dialog).getByLabelText('Alarms installed')).toHaveValue(3);
      await user.click(within(dialog).getByRole('button', { name: 'Save changes' }));

      expect(updateActivity).toHaveBeenCalledWith('a1', expect.objectContaining({ counts: { 'm-alarms': 3 } }));
    });
  });

  describe('editing', () => {
    const openEdit = async (user: ReturnType<typeof userEvent.setup>) => {
      const button = await screen.findByRole('button', { name: 'Edit this Smoke alarm install activity' });
      await vi.waitFor(() => expect(button).toBeEnabled());
      await user.click(button);
      return screen.findByRole('dialog', { name: 'Edit Smoke alarm install' });
    };

    it('shows what is fixed, saves the change, and puts the saved record in the list', async () => {
      const user = userEvent.setup();
      updateActivity.mockResolvedValue(
        activity({ counts: [{ measure_id: 'm-alarms', label: 'Alarms installed', quantity: 5 }] })
      );
      renderPage();

      const dialog = await openEdit(user);
      expect(within(dialog).getByText('Alex Rivera (1 h 30 min)')).toBeInTheDocument();
      expect(within(dialog).getByText(/fixed because Admin Hours were credited/)).toBeInTheDocument();
      expect(within(dialog).getByRole('link', { name: 'GeoNames' })).toHaveAttribute(
        'href',
        'https://www.geonames.org'
      );
      const count = within(dialog).getByLabelText('Alarms installed');
      await user.clear(count);
      await user.type(count, '5');
      await user.click(within(dialog).getByRole('button', { name: 'Save changes' }));

      expect(updateActivity).toHaveBeenCalledWith('a1', {
        counts: { 'm-alarms': 5 },
        tag_ids: [],
        zip_code: '22046',
        city: 'Falls Church',
        state: 'VA',
      });
      const card = await screen.findByRole('listitem', { name: 'Smoke alarm install' });
      expect(within(card).getByText('Alarms installed: 5')).toBeInTheDocument();
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });

    describe('repeat visits', () => {
      beforeEach(() => {
        getFormOptions.mockResolvedValue({ ...structuredClone(options), can_view_contact: true });
        // Changing the ZIP code also looks up its place.
        lookupZip.mockResolvedValue({ zip_code: '22044', city: 'Falls Church', state: 'VA', county: 'Fairfax' });
        listActivities.mockResolvedValue({
          items: [activity({ has_resident_details: true, street_address: '12 Oak St' })],
          total: 1,
        });
      });

      it('checks a changed address against the other visits, leaving this activity out', async () => {
        const user = userEvent.setup();
        findRepeatVisits.mockResolvedValue({
          earlier_visits: 1,
          last_occurred_at: '2026-10-14T15:00:00Z',
          last_activity_type_name: 'Home safety survey',
        });
        renderPage();

        const dialog = await openEdit(user);
        const street = within(dialog).getByLabelText('Street address');
        await user.clear(street);
        await user.type(street, '14 Oak St');
        await user.tab();

        expect(findRepeatVisits).toHaveBeenLastCalledWith('14 Oak St', '22046', 'a1');
        const expected = `This address has 1 other visit on record, most recently on ${formatDate(
          '2026-10-14T15:00:00Z',
          'America/New_York'
        )} (Home safety survey).`;
        await vi.waitFor(() =>
          expect(
            within(dialog)
              .getAllByRole('status')
              .map((el) => el.textContent)
          ).toContain(expected)
        );
      });

      it('does not look up an address left as it was', async () => {
        const user = userEvent.setup();
        renderPage();

        const dialog = await openEdit(user);
        await user.click(within(dialog).getByLabelText('Street address'));
        await user.tab();
        await user.click(within(dialog).getByLabelText('ZIP code'));
        await user.tab();

        expect(findRepeatVisits).not.toHaveBeenCalled();
      });

      it('checks when the ZIP code changes too', async () => {
        const user = userEvent.setup();
        findRepeatVisits.mockResolvedValue({
          earlier_visits: 0,
          last_occurred_at: null,
          last_activity_type_name: null,
        });
        renderPage();

        const dialog = await openEdit(user);
        const zip = within(dialog).getByLabelText('ZIP code');
        await user.clear(zip);
        await user.type(zip, '22044');
        await user.tab();

        expect(findRepeatVisits).toHaveBeenLastCalledWith('12 Oak St', '22044', 'a1');
      });

      it('says when the check could not be made', async () => {
        const user = userEvent.setup();
        findRepeatVisits.mockRejectedValue(new Error('down'));
        renderPage();

        const dialog = await openEdit(user);
        const street = within(dialog).getByLabelText('Street address');
        await user.clear(street);
        await user.type(street, '14 Oak St');
        await user.tab();

        expect(await within(dialog).findByText('Earlier visits to this address could not be checked.')).toHaveAttribute(
          'role',
          'status'
        );
      });

      it('does not look an address up for someone who cannot see resident details', async () => {
        const user = userEvent.setup();
        getFormOptions.mockResolvedValue(structuredClone(options));
        renderPage();

        const dialog = await openEdit(user);
        const zip = within(dialog).getByLabelText('ZIP code');
        await user.clear(zip);
        await user.type(zip, '22044');
        await user.tab();

        expect(findRepeatVisits).not.toHaveBeenCalled();
      });
    });

    it('offers resident details to someone who can see them, and sends a cleared one as null', async () => {
      const user = userEvent.setup();
      getFormOptions.mockResolvedValue({ ...structuredClone(options), can_view_contact: true });
      listActivities.mockResolvedValue({
        items: [activity({ has_resident_details: true, street_address: '12 Oak St', notes: 'Back door' })],
        total: 1,
      });
      updateActivity.mockResolvedValue(activity({}));
      renderPage();

      const dialog = await openEdit(user);
      await user.clear(within(dialog).getByLabelText('Street address'));
      await user.click(within(dialog).getByRole('button', { name: 'Save changes' }));

      expect(updateActivity).toHaveBeenCalledWith(
        'a1',
        expect.objectContaining({ street_address: null, notes: 'Back door' })
      );
    });

    it('says who can change resident details, to someone who cannot, and sends none', async () => {
      const user = userEvent.setup();
      updateActivity.mockResolvedValue(activity({}));
      renderPage();

      const dialog = await openEdit(user);
      expect(within(dialog).queryByLabelText('Street address')).not.toBeInTheDocument();
      expect(within(dialog).getByText(/can be seen and changed only by/)).toBeInTheDocument();
      await user.click(within(dialog).getByRole('button', { name: 'Save changes' }));

      const [, payload] = updateActivity.mock.calls[0] as [string, Record<string, unknown>];
      expect(Object.keys(payload).sort()).toEqual(['city', 'counts', 'state', 'tag_ids', 'zip_code']);
    });

    it('keeps a retired count as recorded and lets a retired tag be removed', async () => {
      const user = userEvent.setup();
      listActivities.mockResolvedValue({
        items: [
          activity({
            counts: [
              { measure_id: 'm-alarms', label: 'Alarms installed', quantity: 3 },
              { measure_id: 'm-old', label: 'Homes', quantity: 2 },
            ],
            tags: [{ id: 'tag-gone', label: 'Drowning' }],
          }),
        ],
        total: 1,
      });
      updateActivity.mockResolvedValue(activity({}));
      renderPage();

      const dialog = await openEdit(user);
      expect(within(dialog).getByText(/Kept as recorded \(retired counts\): Homes: 2/)).toBeInTheDocument();
      expect(within(dialog).queryByLabelText('Homes')).not.toBeInTheDocument();
      await user.click(within(dialog).getByRole('checkbox', { name: 'Drowning (retired)' }));
      expect(within(dialog).queryByRole('checkbox', { name: 'Drowning (retired)' })).not.toBeInTheDocument();
      await user.click(within(dialog).getByRole('button', { name: 'Save changes' }));

      expect(updateActivity).toHaveBeenCalledWith(
        'a1',
        expect.objectContaining({ tag_ids: [], counts: { 'm-alarms': 3 } })
      );
    });

    it('says resident details cannot be added back once cleared', async () => {
      const user = userEvent.setup();
      getFormOptions.mockResolvedValue({ ...structuredClone(options), can_view_contact: true });
      listActivities.mockResolvedValue({ items: [activity({ resident_details_cleared: true })], total: 1 });
      renderPage();

      const dialog = await openEdit(user);
      expect(
        within(dialog).getByText(/cleared after the retention period and cannot be added back/)
      ).toBeInTheDocument();
      expect(within(dialog).queryByLabelText('Notes')).not.toBeInTheDocument();
    });

    it('shows the save error and stays open', async () => {
      const user = userEvent.setup();
      updateActivity.mockRejectedValue(new Error('A retired tag cannot be added'));
      renderPage();

      const dialog = await openEdit(user);
      await user.click(within(dialog).getByRole('button', { name: 'Save changes' }));

      expect(await within(dialog).findByRole('alert')).toHaveTextContent('A retired tag cannot be added');
    });
  });
});
