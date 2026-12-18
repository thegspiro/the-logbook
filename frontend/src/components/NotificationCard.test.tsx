import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithRouter } from '../test/utils';
import { useLocation } from 'react-router';
import NotificationCard from './NotificationCard';
import type { NotificationLogRecord } from '../services/adminServices';

let disabledModule: string | undefined;
vi.mock('../hooks/useEnabledModules', () => ({
  useEnabledModules: () => ({ isModuleOn: (key: string) => key !== disabledModule, isLoading: false }),
}));

function makeNotification(overrides: Partial<NotificationLogRecord> = {}): NotificationLogRecord {
  return {
    id: 'notif-1',
    organization_id: 'org-1',
    rule_id: null,
    rule_name: null,
    recipient_id: null,
    recipient_email: null,
    recipient_name: null,
    category: null,
    read_at: null,
    error: null,
    action_url: null,
    metadata: null,
    expires_at: null,
    channel: 'in_app',
    sent_at: '2026-08-11T16:31:00Z',
    created_at: '2026-08-11T16:31:00Z',
    delivered: true,
    read: false,
    pinned: false,
    subject: 'Reminder: Recruit School — CPR / BLS Provider',
    message: 'Your event starts in 2 days.',
    ...overrides,
  };
}

async function expand(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole('button', { expanded: false }));
}

describe('NotificationCard', () => {
  beforeEach(() => {
    disabledModule = undefined;
    vi.clearAllMocks();
    window.history.pushState({}, '', '/notifications');
  });

  it.each(['shift_reminder', 'shift_validation'])(
    'offers the %s checklist only with Inventory on',
    async (category) => {
      const user = userEvent.setup();
      const notification = makeNotification({
        category,
        action_url: '/scheduling/checkin?shift=1',
        metadata: { shift_end_time: new Date().toISOString() },
      });
      const { unmount } = renderWithRouter(
        <NotificationCard notification={notification} onMarkRead={vi.fn()} onTogglePin={vi.fn()} />
      );
      await expand(user);
      expect(screen.getByRole('button', { name: 'Start Checklist' })).toBeInTheDocument();
      unmount();

      disabledModule = 'inventory';
      renderWithRouter(<NotificationCard notification={notification} onMarkRead={vi.fn()} onTogglePin={vi.fn()} />);
      await expand(user);
      expect(screen.getByRole('button', { name: 'View Shift' })).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Start Checklist' })).not.toBeInTheDocument();
    }
  );

  describe('category label', () => {
    it('maps a notification-log category onto its display group', async () => {
      const user = userEvent.setup();
      renderWithRouter(
        <NotificationCard
          notification={makeNotification({ category: 'event_reminder' })}
          onMarkRead={vi.fn()}
          onTogglePin={vi.fn()}
        />
      );

      await expand(user);

      expect(screen.getByText('Event')).toBeInTheDocument();
    });

    it('never shows a raw underscored token for an unmapped category', async () => {
      const user = userEvent.setup();
      renderWithRouter(
        <NotificationCard
          notification={makeNotification({ category: 'brand_new_category' })}
          onMarkRead={vi.fn()}
          onTogglePin={vi.fn()}
        />
      );

      await expand(user);

      expect(screen.getByText('Brand New Category')).toBeInTheDocument();
      expect(screen.queryByText(/Brand_new_category/)).not.toBeInTheDocument();
    });

    it('falls back to a generic label when the category is absent', async () => {
      const user = userEvent.setup();
      renderWithRouter(
        <NotificationCard notification={makeNotification()} onMarkRead={vi.fn()} onTogglePin={vi.fn()} />
      );

      await expand(user);

      expect(screen.getByText('Notification')).toBeInTheDocument();
    });
  });

  describe('action buttons', () => {
    it('offers a way to reach the event an event reminder is about', async () => {
      const user = userEvent.setup();
      renderWithRouter(
        <NotificationCard
          notification={makeNotification({ category: 'event_reminder', action_url: '/events/evt-1' })}
          onMarkRead={vi.fn()}
          onTogglePin={vi.fn()}
        />
      );

      await expand(user);

      expect(screen.getByRole('button', { name: /View Event/ })).toBeInTheDocument();
    });

    it('offers only Pin when the notification carries no destination', async () => {
      const user = userEvent.setup();
      renderWithRouter(
        <NotificationCard
          notification={makeNotification({ category: 'event_reminder' })}
          onMarkRead={vi.fn()}
          onTogglePin={vi.fn()}
        />
      );

      await expand(user);

      expect(screen.queryByRole('button', { name: /View/ })).not.toBeInTheDocument();
      expect(screen.getByRole('button', { name: /Pin/ })).toBeInTheDocument();
    });

    it('navigates a department communication to its message detail route', async () => {
      const user = userEvent.setup();
      renderWithRouter(
        <NotificationCard
          notification={makeNotification({ category: 'department_message', action_url: '/messages/msg-1' })}
          onMarkRead={vi.fn()}
          onTogglePin={vi.fn()}
        />
      );

      await expand(user);

      await user.click(screen.getByRole('button', { name: /Read Message/ }));

      expect(window.location.pathname).toBe('/messages/msg-1');
    });

    it('sends a training officer from a pending submission to the review queue', async () => {
      const user = userEvent.setup();
      const onMarkRead = vi.fn();
      renderWithRouter(
        <NotificationCard
          notification={makeNotification({
            category: 'training_submission',
            subject: 'Training submission awaiting approval — Casey Tester',
            action_url: '/training/admin?page=records&tab=submissions',
          })}
          onMarkRead={onMarkRead}
          onTogglePin={vi.fn()}
        />
      );

      await expand(user);
      expect(screen.getByText('Training')).toBeInTheDocument();

      await user.click(screen.getByRole('button', { name: /Review Submission/ }));

      expect(onMarkRead).toHaveBeenCalledWith('notif-1');
      expect(window.location.pathname).toBe('/training/admin');
      expect(window.location.search).toBe('?page=records&tab=submissions');
    });

    it("sends a member from an officer's decision to their own submissions", async () => {
      const user = userEvent.setup();
      renderWithRouter(
        <NotificationCard
          notification={makeNotification({
            category: 'training_submission_update',
            subject: 'Training submission not approved — Hazmat Ops',
            action_url: '/training/submit',
          })}
          onMarkRead={vi.fn()}
          onTogglePin={vi.fn()}
        />
      );

      await expand(user);
      expect(screen.getByText('Training')).toBeInTheDocument();

      await user.click(screen.getByRole('button', { name: /View My Submissions/ }));

      expect(window.location.pathname).toBe('/training/submit');
    });

    it('keeps an old Training notification readable but hides its link when Training is off', async () => {
      disabledModule = 'training';
      const user = userEvent.setup();
      renderWithRouter(
        <NotificationCard
          notification={makeNotification({
            category: 'training_submission_update',
            action_url: '/training/submit',
          })}
          onMarkRead={vi.fn()}
          onTogglePin={vi.fn()}
        />
      );

      await expand(user);
      expect(screen.getByText('Training')).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'View My Submissions' })).not.toBeInTheDocument();
    });

    it.each([true, false])('gates a historical My Equipment link on Inventory (Inventory on: %s)', async (on) => {
      disabledModule = on ? undefined : 'inventory';
      const user = userEvent.setup();
      renderWithRouter(
        <NotificationCard
          notification={makeNotification({
            category: 'inventory',
            action_url: '/inventory/my-equipment',
          })}
          onMarkRead={vi.fn()}
          onTogglePin={vi.fn()}
        />
      );

      await expand(user);
      expect(screen.queryAllByRole('button', { name: 'View Details' })).toHaveLength(on ? 1 : 0);
    });

    it.each([true, false])("gates a link to a member's training history on Training (Training on: %s)", async (on) => {
      disabledModule = on ? undefined : 'training';
      const user = userEvent.setup();
      renderWithRouter(
        <NotificationCard
          notification={makeNotification({
            category: 'training',
            action_url: '/members/user-9/training',
          })}
          onMarkRead={vi.fn()}
          onTogglePin={vi.fn()}
        />
      );

      await expand(user);
      expect(screen.queryAllByRole('button', { name: 'View Member' })).toHaveLength(on ? 1 : 0);
    });

    it.each([true, false])(
      'gates the Scheduling buttons independently of the checklist (Scheduling on: %s)',
      async (on) => {
        disabledModule = on ? undefined : 'scheduling';
        const user = userEvent.setup();
        renderWithRouter(
          <NotificationCard
            notification={makeNotification({
              category: 'shift_validation',
              action_url: '/scheduling?shift=shift-1',
              metadata: { shift_id: 'shift-1', shift_end_time: new Date().toISOString() },
            })}
            onMarkRead={vi.fn()}
            onTogglePin={vi.fn()}
          />
        );

        await expand(user);
        expect(screen.getByRole('button', { name: 'Start Checklist' })).toBeInTheDocument();
        expect(screen.queryAllByRole('button', { name: /^(View Shift|File Report)$/ })).toHaveLength(on ? 2 : 0);
      }
    );
  });

  describe('read state', () => {
    it('marks an unread notification read before following its CTA', async () => {
      const user = userEvent.setup();
      const calls: string[] = [];
      const Location = () => {
        const location = useLocation();
        return <span data-testid="location">{location.pathname}</span>;
      };
      renderWithRouter(
        <>
          <NotificationCard
            notification={makeNotification({ action_url: '/messages/msg-1' })}
            onMarkRead={async (id) => {
              calls.push(id);
            }}
            onTogglePin={vi.fn()}
          />
          <Location />
        </>
      );

      await expand(user);
      await user.click(screen.getByRole('button', { name: /Read Message/ }));

      expect(calls).toEqual(['notif-1']);
      // waitFor, because the navigation is on the far side of an await:
      // handleNavigate awaits onMarkRead and only then navigates, so the
      // router state settles in a microtask after the click's act() has
      // returned. A bare getBy passed on an idle machine and failed in a full
      // suite run, which is the one way it is always run.
      await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent('/messages/msg-1'));
    });

    it('marks read on collapse, not on expand', async () => {
      const user = userEvent.setup();
      const onMarkRead = vi.fn();
      renderWithRouter(
        <NotificationCard
          notification={makeNotification({ category: 'event_reminder' })}
          onMarkRead={onMarkRead}
          onTogglePin={vi.fn()}
        />
      );

      await expand(user);
      expect(onMarkRead).not.toHaveBeenCalled();

      await user.click(screen.getByRole('button', { expanded: true }));
      expect(onMarkRead).toHaveBeenCalledWith('notif-1');
    });
  });
});

// Workflow review W56: a collapsed card is squeezed to 0px, not removed, so
// Tab used to land on its invisible "Read Message" and "Pin" buttons.
describe('NotificationCard collapsed body', () => {
  it("keeps a closed card's actions out of reach until it is opened", async () => {
    const user = userEvent.setup();
    renderWithRouter(<NotificationCard notification={makeNotification()} onMarkRead={vi.fn()} onTogglePin={vi.fn()} />);

    const body = screen.getByRole('region', { hidden: true });
    expect(body).toHaveAttribute('inert');

    await expand(user);

    expect(body).not.toHaveAttribute('inert');
  });
});

// NOTIF2-31: unread was told by colour and weight alone, which a screen
// reader does not announce.
describe('NotificationCard unread state', () => {
  it('names an unread card as unread', () => {
    renderWithRouter(<NotificationCard notification={makeNotification()} onMarkRead={vi.fn()} onTogglePin={vi.fn()} />);

    expect(screen.getByRole('button', { name: /unread/i, expanded: false })).toBeInTheDocument();
  });

  it('does not call a read card unread', () => {
    renderWithRouter(
      <NotificationCard notification={makeNotification({ read: true })} onMarkRead={vi.fn()} onTogglePin={vi.fn()} />
    );

    expect(screen.getByRole('button', { expanded: false })).not.toHaveAccessibleName(/unread/i);
  });
});
