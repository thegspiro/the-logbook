import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type {
  DashboardPulseResponse,
  DashboardWork,
  MainDashboardWidgets,
  PulseCardId,
  WorkAreaId,
} from '../../services/communicationsServices';

const getWidgets = vi.fn();
const getPulseLayout = vi.fn();
const savePulseLayout = vi.fn();
const resetPulseLayout = vi.fn();
const saveDepartmentPulseLayout = vi.fn();
const resetDepartmentPulseLayout = vi.fn();
vi.mock('../../services/api', () => ({
  dashboardService: {
    getWidgets: (...args: unknown[]) => getWidgets(...args) as unknown,
    getPulseLayout: (...args: unknown[]) => getPulseLayout(...args) as unknown,
    savePulseLayout: (...args: unknown[]) => savePulseLayout(...args) as unknown,
    resetPulseLayout: (...args: unknown[]) => resetPulseLayout(...args) as unknown,
    saveDepartmentPulseLayout: (...args: unknown[]) => saveDepartmentPulseLayout(...args) as unknown,
    resetDepartmentPulseLayout: (...args: unknown[]) => resetDepartmentPulseLayout(...args) as unknown,
  },
}));

// Import after the mocks are in place.
import { useAuthStore } from '../../stores/authStore';
import { renderWithRouter } from '../../test/utils';
import DashboardOrganizationWidgets from './DashboardOrganizationWidgets';

const ALL_IDS: PulseCardId[] = ['dues', 'budget_threshold', 'grant_deadlines', 'campaign_progress', 'public_requests'];

const widgets = (overrides: Partial<MainDashboardWidgets> = {}): MainDashboardWidgets => ({
  period: 'month',
  period_label: 'This month',
  finance: null,
  fundraising: {
    grant_deadlines_30_days: 0,
    application_stages: {},
    campaign_raised: 250,
    campaign_goal: 1000,
  },
  community: { public_events: 3, member_attendees: 4, external_attendees: 6, pending_public_requests: 2 },
  ...overrides,
});

const pulse = (overrides: Partial<DashboardPulseResponse> = {}): DashboardPulseResponse => ({
  layout: { period: null, cards: ALL_IDS.map((id) => ({ id, visible: true, title: null })) },
  personal: false,
  organization_default: false,
  personal_layout: null,
  ...overrides,
});

function signIn(permissions: string[]): void {
  useAuthStore.setState({
    user: {
      id: 'user-1',
      username: 'jdoe',
      email: 'jdoe@example.com',
      organization_id: 'org-1',
      timezone: 'America/New_York',
      roles: [],
      positions: [],
      rank: null,
      membership_type: 'active',
      permissions,
      is_active: true,
      email_verified: true,
      mfa_enabled: false,
      password_expired: false,
      must_change_password: false,
      bottom_nav_slots: null,
    },
  });
}

const cardTitles = () => screen.getAllByRole('heading', { level: 3 }).map((h) => h.textContent);

describe('DashboardOrganizationWidgets', () => {
  beforeEach(() => {
    getWidgets.mockReset();
    getPulseLayout.mockReset();
    savePulseLayout.mockReset();
    resetPulseLayout.mockReset();
    saveDepartmentPulseLayout.mockReset();
    resetDepartmentPulseLayout.mockReset();
    getWidgets.mockResolvedValue(widgets());
    getPulseLayout.mockResolvedValue(pulse());
    signIn([]);
  });

  it('shows the cards the member can access in the built-in order', async () => {
    renderWithRouter(<DashboardOrganizationWidgets />);

    await screen.findByText('Campaign progress');
    expect(cardTitles()).toEqual(['Campaign progress', 'Public requests']);
  });

  it('names the reporting period once for the section, not on every card', async () => {
    renderWithRouter(<DashboardOrganizationWidgets />);

    await screen.findByText('Campaign progress');
    expect(screen.getAllByText(/This month/)).toHaveLength(1);
    expect(screen.getByText(/This month/)).not.toHaveTextContent('Campaign progress');
  });

  it.each([false, true])('shows Finance data with finance.view=%s and links only with access', async (canView) => {
    signIn(canView ? ['finance.manage', 'finance.view'] : ['finance.manage']);
    getWidgets.mockResolvedValue(
      widgets({
        finance: {
          dues_due: 120,
          dues_paid: 100,
          overdue_dues: 1,
          cash_in: 100,
          cash_out: 50,
          net_cash_flow: 50,
          budgeted: 100,
          spent: 50,
          encumbered: 0,
        },
      })
    );
    renderWithRouter(<DashboardOrganizationWidgets />);

    await screen.findByRole('heading', { name: 'Dues' });
    expect(screen.queryByRole('link', { name: /^Dues / })?.getAttribute('href')).toBe(
      canView ? '/finance?period=month#dues' : undefined
    );
  });

  it('leaves out a card with nothing to follow up', async () => {
    getWidgets.mockResolvedValue(
      widgets({
        community: { public_events: 3, member_attendees: 4, external_attendees: 6, pending_public_requests: 0 },
      })
    );
    renderWithRouter(<DashboardOrganizationWidgets />);

    await screen.findByText('Campaign progress');
    expect(cardTitles()).toEqual(['Campaign progress']);
  });

  describe('beside "Your work"', () => {
    const work = (items: Array<[string, WorkAreaId, number]>): DashboardWork => ({
      titles: ['Fundraising Chair'],
      areas: [
        { id: 'grants', visible: true },
        { id: 'events', visible: true },
      ],
      personal: false,
      items: items.map(([key, area, count]) => ({
        key,
        area,
        title: key,
        detail: '',
        action_label: 'Open',
        href: '/',
        severity: 'warning',
        count,
      })),
      figures: [],
      unavailable: [],
    });

    it('leaves out what the work lists, and keeps its targets', async () => {
      getWidgets.mockResolvedValue(
        widgets({
          fundraising: {
            grant_deadlines_30_days: 1,
            application_stages: {},
            campaign_raised: 250,
            campaign_goal: 1000,
          },
        })
      );
      renderWithRouter(
        <DashboardOrganizationWidgets
          work={work([
            ['grant-deadlines', 'grants', 1],
            ['events:pending_event_requests', 'events', 2],
          ])}
        />
      );

      await screen.findByText('Campaign progress');
      expect(cardTitles()).toEqual(['Campaign progress']);
    });

    // The row says who owes; only the card says how much of the period is in.
    // Rounded down, so it reads 100% only once every dollar is in.
    it.each([
      [250, 400, '62% paid', '$250 of $400 expected'],
      [9975, 10000, '99% paid', '$9,975 of $10,000 expected'],
      [580, 1000, '58% paid', '$580 of $1,000 expected'],
    ])(
      'turns the Dues card to progress when the work lists who is overdue: %d of %d',
      async (paid, due, value, detail) => {
        getWidgets.mockResolvedValue(
          widgets({
            finance: {
              dues_due: due,
              dues_paid: paid,
              overdue_dues: 2,
              cash_in: 0,
              cash_out: 0,
              net_cash_flow: 0,
              budgeted: 0,
              spent: 0,
              encumbered: 0,
            },
          })
        );
        renderWithRouter(
          <DashboardOrganizationWidgets work={work([['finance:finance_dues_overdue', 'finance', 1]])} />
        );

        expect(await screen.findByText(value)).toBeInTheDocument();
        expect(screen.getByText(detail)).toBeInTheDocument();
        expect(screen.queryByText(/overdue/)).not.toBeInTheDocument();
      }
    );

    it('still lets the member arrange a card the work stands in for today', async () => {
      const user = userEvent.setup();
      renderWithRouter(<DashboardOrganizationWidgets work={work([['grant-deadlines', 'grants', 1]])} />);

      await user.click(await screen.findByRole('button', { name: 'Customize' }));

      expect(await screen.findByRole('checkbox', { name: 'Show Grant deadlines' })).toBeInTheDocument();
    });

    // The work lists requests nobody has answered; the card also counts the
    // ones in progress or postponed.
    it.each([[[]], [[['events:pending_event_requests', 'events', 1]]]] as Array<[Array<[string, WorkAreaId, number]>]>)(
      'keeps the requests card when the work covers only %j of them',
      async (listed) => {
        renderWithRouter(<DashboardOrganizationWidgets work={work(listed)} />);

        expect(await screen.findByText('Public requests')).toBeInTheDocument();
      }
    );

    it('keeps Customize once the member has hidden every card', async () => {
      const cards = [{ id: 'campaign_progress' as const, visible: false, title: null }];
      getPulseLayout.mockResolvedValue(
        pulse({ layout: { period: null, cards }, personal_layout: { period: null, cards }, personal: true })
      );
      renderWithRouter(<DashboardOrganizationWidgets work={work([])} />);

      expect(await screen.findByRole('button', { name: 'Customize' })).toBeInTheDocument();
      expect(screen.getByRole('combobox', { name: 'Reporting period' })).toBeInTheDocument();
    });
  });

  it('says so, with a way to try again, when the summaries cannot be loaded', async () => {
    getWidgets.mockRejectedValueOnce(new Error('down')).mockResolvedValue(widgets());
    renderWithRouter(<DashboardOrganizationWidgets />);

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Department pulse could not be loaded');
    await userEvent.setup().click(within(alert).getByRole('button', { name: 'Try again' }));

    expect(await screen.findByText('Campaign progress')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('applies a saved order, hidden card and custom title', async () => {
    getPulseLayout.mockResolvedValue(
      pulse({
        layout: {
          period: null,
          cards: [
            { id: 'public_requests', visible: true, title: 'Outreach asks' },
            { id: 'campaign_progress', visible: false, title: null },
            ...ALL_IDS.filter((id) => id !== 'public_requests' && id !== 'campaign_progress').map((id) => ({
              id,
              visible: true,
              title: null,
            })),
          ],
        },
        personal: true,
      })
    );
    renderWithRouter(<DashboardOrganizationWidgets />);

    await screen.findByText('Outreach asks');
    expect(cardTitles()).toEqual(['Outreach asks']);
  });

  it('never shows a card the server returned no data for, even when the layout lists it', async () => {
    renderWithRouter(<DashboardOrganizationWidgets />);

    await screen.findByText('Campaign progress');
    expect(screen.queryByText('Dues')).not.toBeInTheDocument();
    expect(screen.queryByText('Budget threshold')).not.toBeInTheDocument();
  });

  it('renders nothing at all when the server returned no block', async () => {
    getWidgets.mockResolvedValue(widgets({ community: null, fundraising: null }));
    const { container } = renderWithRouter(<DashboardOrganizationWidgets />);

    await waitFor(() => expect(getWidgets).toHaveBeenCalled());
    expect(container).toBeEmptyDOMElement();
  });

  it('opens on the saved period and fetches it first', async () => {
    getPulseLayout.mockResolvedValue(pulse({ layout: { ...pulse().layout, period: 'year' } }));
    renderWithRouter(<DashboardOrganizationWidgets />);

    await screen.findByText('Campaign progress');
    expect(getWidgets).toHaveBeenCalledTimes(1);
    expect(getWidgets).toHaveBeenCalledWith('year');
    expect(screen.getByLabelText('Reporting period')).toHaveValue('year');
  });

  it('still shows the cards when the layout cannot be loaded', async () => {
    getPulseLayout.mockRejectedValue(new Error('offline'));
    renderWithRouter(<DashboardOrganizationWidgets />);

    await screen.findByText('Campaign progress');
    expect(getWidgets).toHaveBeenCalledWith('month');
  });

  it('saves a changed period with only the member’s own cards', async () => {
    const user = userEvent.setup();
    getPulseLayout.mockResolvedValue(
      pulse({
        layout: { period: null, cards: [{ id: 'public_requests', visible: true, title: null }] },
        personal_layout: { period: null, cards: [{ id: 'public_requests', visible: true, title: null }] },
        personal: true,
      })
    );
    savePulseLayout.mockResolvedValue(pulse());
    renderWithRouter(<DashboardOrganizationWidgets />);
    await screen.findByText('Public requests');

    await user.selectOptions(screen.getByLabelText('Reporting period'), 'quarter');

    expect(savePulseLayout).toHaveBeenCalledWith({
      period: 'quarter',
      cards: [{ id: 'public_requests', visible: true, title: null }],
    });
  });

  it('does not freeze the department order into a personal layout on a period change', async () => {
    const user = userEvent.setup();
    savePulseLayout.mockResolvedValue(pulse());
    renderWithRouter(<DashboardOrganizationWidgets />);
    await screen.findByText('Campaign progress');

    await user.selectOptions(screen.getByLabelText('Reporting period'), 'year');

    expect(savePulseLayout).toHaveBeenCalledWith({ period: 'year', cards: [] });
  });

  describe('customizing', () => {
    it('lists only the cards this member can access', async () => {
      const user = userEvent.setup();
      renderWithRouter(<DashboardOrganizationWidgets />);
      await screen.findByText('Campaign progress');

      await user.click(screen.getByRole('button', { name: 'Customize' }));

      expect(screen.getByLabelText('Show Campaign progress')).toBeChecked();
      expect(screen.getByLabelText('Show Public requests')).toBeChecked();
      expect(screen.queryByLabelText('Show Dues')).not.toBeInTheDocument();
    });

    it('saves a hidden card, a rename and a new order as the member’s own layout', async () => {
      const user = userEvent.setup();
      savePulseLayout.mockResolvedValue(pulse({ personal: true }));
      renderWithRouter(<DashboardOrganizationWidgets />);
      await screen.findByText('Campaign progress');
      await user.click(screen.getByRole('button', { name: 'Customize' }));

      await user.click(screen.getByLabelText('Move Public requests up'));
      await user.type(screen.getByLabelText('Title for Public requests'), '  Outreach asks ');
      await user.click(screen.getByLabelText('Show Campaign progress'));
      await user.click(screen.getByRole('button', { name: 'Save for me' }));

      await waitFor(() => expect(savePulseLayout).toHaveBeenCalled());
      const sent = savePulseLayout.mock.calls[0]?.[0] as { period: string; cards: Array<Record<string, unknown>> };
      expect(sent.period).toBe('month');
      const visible = sent.cards.filter((c) => ['campaign_progress', 'public_requests'].includes(c.id as string));
      expect(visible).toEqual([
        { id: 'public_requests', visible: true, title: 'Outreach asks' },
        { id: 'campaign_progress', visible: false, title: null },
      ]);
      expect(sent.cards).toHaveLength(ALL_IDS.length);
    });

    it('does not offer the department default to someone without a settings permission', async () => {
      const user = userEvent.setup();
      renderWithRouter(<DashboardOrganizationWidgets />);
      await screen.findByText('Campaign progress');
      await user.click(screen.getByRole('button', { name: 'Customize' }));

      expect(screen.queryByRole('button', { name: 'Save as department default' })).not.toBeInTheDocument();
    });

    // The server accepts either permission on PUT/DELETE /dashboard/pulse-layout/default
    // (DASH-42), so a role granted only organization.update_settings must be offered it too.
    it('offers the department default to someone holding only organization.update_settings', async () => {
      const user = userEvent.setup();
      signIn(['organization.update_settings']);
      renderWithRouter(<DashboardOrganizationWidgets />);
      await screen.findByText('Campaign progress');
      await user.click(screen.getByRole('button', { name: 'Customize' }));

      expect(screen.getByRole('button', { name: 'Save as department default' })).toBeInTheDocument();
    });

    it('asks before saving the department default, and saves nothing on Cancel', async () => {
      const user = userEvent.setup();
      signIn(['settings.manage']);
      saveDepartmentPulseLayout.mockResolvedValue(pulse({ organization_default: true }));
      renderWithRouter(<DashboardOrganizationWidgets />);
      await screen.findByText('Campaign progress');
      await user.click(screen.getByRole('button', { name: 'Customize' }));

      await user.click(screen.getByRole('button', { name: 'Save as department default' }));
      const dialog = await screen.findByRole('dialog');
      await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
      expect(saveDepartmentPulseLayout).not.toHaveBeenCalled();

      await user.click(screen.getByRole('button', { name: 'Save as department default' }));
      await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Save for everyone' }));
      await waitFor(() => expect(saveDepartmentPulseLayout).toHaveBeenCalled());
      expect((saveDepartmentPulseLayout.mock.calls[0]?.[0] as { period: unknown }).period).toBeNull();
    });

    it('resets a personal layout and offers the reset only when there is one', async () => {
      const user = userEvent.setup();
      getPulseLayout.mockResolvedValue(pulse({ personal: true, organization_default: true }));
      resetPulseLayout.mockResolvedValue(pulse({ organization_default: true }));
      renderWithRouter(<DashboardOrganizationWidgets />);
      await screen.findByText('Campaign progress');
      await user.click(screen.getByRole('button', { name: 'Customize' }));

      await user.click(screen.getByRole('button', { name: 'Use department layout' }));

      await waitFor(() => expect(resetPulseLayout).toHaveBeenCalled());
      await waitFor(() => expect(screen.queryByLabelText('Show Public requests')).not.toBeInTheDocument());
    });

    it('says so when every card is hidden', async () => {
      getPulseLayout.mockResolvedValue(
        pulse({
          layout: {
            period: null,
            cards: ALL_IDS.map((id) => ({ id, visible: false, title: null })),
          },
          personal: true,
        })
      );
      renderWithRouter(<DashboardOrganizationWidgets />);

      expect(await screen.findByText(/All cards are hidden/)).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Customize' })).toBeInTheDocument();
    });
  });

  it('keeps the period control when a period fails to load, and tries again', async () => {
    const user = userEvent.setup();
    savePulseLayout.mockResolvedValue(pulse());
    renderWithRouter(<DashboardOrganizationWidgets />);
    await screen.findByText('Campaign progress');

    getWidgets.mockRejectedValueOnce(new Error('down'));
    await user.selectOptions(screen.getByLabelText('Reporting period'), 'year');

    expect(await screen.findByRole('alert')).toHaveTextContent(/did not load/i);
    expect(screen.queryByText('Campaign progress')).not.toBeInTheDocument();
    expect(screen.getByLabelText('Reporting period')).toHaveValue('year');

    await user.click(screen.getByRole('button', { name: /try again/i }));
    expect(await screen.findByText('Campaign progress')).toBeInTheDocument();
  });

  it('shows no card where there is no budget or goal to measure against', async () => {
    signIn(['finance.view']);
    getWidgets.mockResolvedValue(
      widgets({
        finance: {
          dues_paid: '0',
          dues_due: '0',
          overdue_dues: 0,
          net_cash_flow: '0',
          cash_in: '0',
          cash_out: '0',
          budgeted: '0',
          spent: '500',
          encumbered: '0',
        } as unknown as NonNullable<MainDashboardWidgets['finance']>,
        fundraising: {
          campaign_goal: '0',
          campaign_raised: '250',
          application_stages: {},
          grant_deadlines_30_days: 0,
        } as unknown as NonNullable<MainDashboardWidgets['fundraising']>,
      })
    );
    renderWithRouter(<DashboardOrganizationWidgets />);

    await screen.findByText('Public requests');
    expect(cardTitles()).toEqual(['Public requests']);
    expect(screen.queryByText('0%')).not.toBeInTheDocument();
  });
});
