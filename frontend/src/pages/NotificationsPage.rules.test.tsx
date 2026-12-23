/**
 * The Rules tab tells the truth about what a rule does.
 *
 * Rules shipped with CRUD, this screen, and no dispatcher: a chief could
 * create "Event reminders", see it badged *Active*, toggle it off, and the
 * reminders kept going out. The backend now enforces the triggers that have a
 * sender and reports `enforced` on every rule; these cover the screen's half —
 * that it only offers triggers which work, and marks the rest.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithRouter } from '../test/utils';
import NotificationsPage from './NotificationsPage';
import { notificationsService } from '../services/api';
import type { NotificationRuleRecord } from '../services/api';

vi.mock('../services/api', () => ({
  notificationsService: {
    getRules: vi.fn(),
    getSummary: vi.fn(),
    getLogs: vi.fn(),
    getMyNotifications: vi.fn(),
    createRule: vi.fn(),
    toggleRule: vi.fn(),
  },
}));

vi.mock('../stores/authStore', () => ({
  useAuthStore: () => ({ checkPermission: () => true }),
}));

vi.mock('../hooks/useTimezone', () => ({ useTimezone: () => 'America/New_York' }));

vi.mock('../hooks/useNotificationCount', () => ({
  useNotificationCountStore: (selector: (s: unknown) => unknown) =>
    selector({ unreadCount: 0, decrement: vi.fn(), clear: vi.fn() }),
}));

vi.mock('../components/NotificationCard', () => ({ default: () => null }));

const rule = (overrides: Record<string, unknown> = {}) => ({
  id: 'rule-1',
  organization_id: 'org-1',
  config: null,
  created_by: null,
  name: 'Event reminders',
  description: 'Remind members before drill night',
  trigger: 'event_reminder',
  category: 'events',
  channel: 'in_app',
  enabled: true,
  enforced: true,
  created_at: '2026-08-01T00:00:00Z',
  updated_at: '2026-08-01T00:00:00Z',
  ...overrides,
});

const renderRules = (rules: Record<string, unknown>[]) => {
  vi.mocked(notificationsService.getRules).mockResolvedValue({ rules, total: rules.length } as never);
  renderWithRouter(<NotificationsPage />);
};

/** Opens the create modal once the rules tab has finished loading. */
const openCreateModal = async (user: ReturnType<typeof userEvent.setup>) => {
  const buttons = await screen.findAllByRole('button', { name: /create rule/i });
  const trigger = buttons[0];
  if (!trigger) throw new Error('No Create Rule button rendered');
  await user.click(trigger);
};

describe('NotificationsPage rules', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(notificationsService.getSummary).mockResolvedValue({
      total_rules: 1,
      active_rules: 1,
      emails_sent_this_month: 0,
      notifications_sent_this_month: 0,
    });
    vi.mocked(notificationsService.getLogs).mockResolvedValue({
      logs: [],
      total: 0,
      skip: 0,
      limit: 20,
    });
    vi.mocked(notificationsService.getMyNotifications).mockResolvedValue({ logs: [], total: 0 } as never);
  });

  it('does not mark a rule whose sender consults it', async () => {
    renderRules([rule()]);

    expect(await screen.findByText('Event reminders')).toBeInTheDocument();
    expect(screen.queryByText(/not enforced/i)).not.toBeInTheDocument();
  });

  it('marks a rule that nothing reads', async () => {
    // A rule created before the dropdown was narrowed. It stays listed — but
    // the Active badge beside it must not be the only thing the admin sees.
    renderRules([rule({ name: 'Maintenance due', trigger: 'maintenance_due', enforced: false })]);

    expect(await screen.findByText('Maintenance due')).toBeInTheDocument();
    expect(screen.getByText(/not enforced/i)).toBeInTheDocument();
  });

  it('offers only triggers that a sender actually consults', async () => {
    const user = userEvent.setup();
    renderRules([]);
    await openCreateModal(user);

    const options = await screen.findAllByRole('option');
    expect(options.map((o) => (o as HTMLOptionElement).value)).toEqual([
      'event_reminder',
      'training_expiry',
      'suggestion_submitted',
      'equipment_request_update',
      'inventory_request_submitted',
      'medical_screening_expiry',
      'medical_clearance_digest',
    ]);
  });

  it('describes the medical screening reminder rule (W71b-4)', async () => {
    const user = userEvent.setup();
    renderRules([]);
    await openCreateModal(user);

    await user.selectOptions(screen.getByLabelText(/trigger event/i), 'medical_screening_expiry');
    expect(await screen.findByText(/before one of their medical screenings falls due/i)).toBeInTheDocument();
  });

  it('describes the new inventory request rule', async () => {
    const user = userEvent.setup();
    renderRules([]);
    await openCreateModal(user);

    await user.selectOptions(screen.getByLabelText(/trigger event/i), 'inventory_request_submitted');
    expect(
      await screen.findByText(/when a member asks for gear or says they are bringing some back/i)
    ).toBeInTheDocument();
  });

  it('describes the medical clearance digest rule', async () => {
    const user = userEvent.setup();
    renderRules([]);
    await openCreateModal(user);

    await user.selectOptions(screen.getByLabelText(/trigger event/i), 'medical_clearance_digest');
    expect(await screen.findByText(/who will not be cleared on the day of their shift/i)).toBeInTheDocument();
  });

  it('describes what the rule will do instead of a channel it does not control', async () => {
    const user = userEvent.setup();
    renderRules([]);
    await openCreateModal(user);

    expect(await screen.findByText(/sends reminders before scheduled events/i)).toBeInTheDocument();
    // The old note promised "Channel defaults to In-App", which no sender read.
    expect(screen.queryByText(/channel defaults to/i)).not.toBeInTheDocument();
  });
});

// NOTIF2-29: one id tracked the toggle in flight, so a second rule's toggle
// re-enabled the first rule's switch mid-request; clicking it again sent the
// same stale value, and the Active Rules tile moved once per click.
describe('NotificationsPage rule toggles in flight', () => {
  const releases = new Map<string, (value: NotificationRuleRecord) => void>();

  beforeEach(() => {
    releases.clear();
    vi.mocked(notificationsService.getRules).mockReset();
    vi.mocked(notificationsService.getSummary).mockReset();
    vi.mocked(notificationsService.getSummary).mockResolvedValue({
      total_rules: 2,
      active_rules: 2,
      emails_sent_this_month: 0,
      notifications_sent_this_month: 0,
    });
    vi.mocked(notificationsService.getLogs).mockReset();
    vi.mocked(notificationsService.getLogs).mockResolvedValue({ logs: [], total: 0, skip: 0, limit: 20 });
    vi.mocked(notificationsService.getMyNotifications).mockReset();
    vi.mocked(notificationsService.getMyNotifications).mockResolvedValue({ logs: [], total: 0 } as never);
    vi.mocked(notificationsService.toggleRule).mockReset();
    vi.mocked(notificationsService.toggleRule).mockImplementation(
      (ruleId: string) =>
        new Promise<NotificationRuleRecord>((resolve) => {
          releases.set(ruleId, resolve);
        })
    );
  });

  const showTwoRules = async () => {
    renderRules([rule(), rule({ id: 'rule-2', name: 'Training expiry', trigger: 'training_expiry' })]);
    const user = userEvent.setup();
    await user.click(await screen.findByRole('tab', { name: /rules/i }));
    return user;
  };

  it("keeps the first rule's switch locked while a second rule's toggle runs", async () => {
    const user = await showTwoRules();

    await user.click(await screen.findByRole('switch', { name: 'Event reminders: notifications on' }));
    await user.click(screen.getByRole('switch', { name: 'Training expiry: notifications on' }));

    expect(screen.getByRole('switch', { name: 'Event reminders: notifications on' })).toBeDisabled();
    expect(screen.getByRole('switch', { name: 'Training expiry: notifications on' })).toBeDisabled();
  });

  it('moves the Active Rules count once for a rule clicked twice', async () => {
    const user = await showTwoRules();

    await user.click(await screen.findByRole('switch', { name: 'Event reminders: notifications on' }));
    await user.click(screen.getByRole('switch', { name: 'Training expiry: notifications on' }));
    await user.click(screen.getByRole('switch', { name: 'Event reminders: notifications on' }));

    expect(vi.mocked(notificationsService.toggleRule).mock.calls.map(([id]) => id)).toEqual(['rule-1', 'rule-2']);
    const turnedOff: NotificationRuleRecord = { ...rule(), enabled: false };
    releases.get('rule-1')?.(turnedOff);
    expect(await screen.findByRole('switch', { name: 'Event reminders: notifications off' })).toBeInTheDocument();
    // Total rules reads 2 and sent this month 0, so a 1 is the Active Rules tile.
    expect(within(screen.getByRole('region', { name: 'Notification statistics' })).getByText('1')).toBeInTheDocument();
  });
});
