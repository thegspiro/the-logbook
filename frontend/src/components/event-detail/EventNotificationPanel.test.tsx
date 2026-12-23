import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { EventNotificationPanel, type EventNotificationPanelProps } from './EventNotificationPanel';
import { notificationTypeToSend } from './eventNotificationTypes';

const props = (over: Partial<EventNotificationPanelProps> = {}): EventNotificationPanelProps => ({
  notificationType: 'announcement',
  onNotificationTypeChange: vi.fn(),
  notificationTarget: 'all',
  onNotificationTargetChange: vi.fn(),
  notificationMessage: '',
  onNotificationMessageChange: vi.fn(),
  sendingNotification: false,
  showNotifyConfirm: false,
  onShowNotifyConfirm: vi.fn(),
  onSendNotification: vi.fn(),
  lastNotification: null,
  timezone: 'America/New_York',
  ...over,
});

const offered = () =>
  Array.from(screen.getByLabelText<HTMLSelectElement>('Notification Type').options).map((o) => o.value);

describe('EventNotificationPanel', () => {
  it('offers every kind of notice while attendance is open', () => {
    render(<EventNotificationPanel {...props()} />);

    expect(offered()).toEqual(['announcement', 'reminder', 'follow_up', 'missed_event', 'check_in_confirmation']);
  });

  // A missed-event notice can only be true once the event is over, and End
  // Event closes attendance in the same step: with the panel hidden from
  // then on there was no moment at which the notice could be sent.
  it('offers the after-the-event kinds once attendance is closed', () => {
    render(<EventNotificationPanel {...props({ attendanceClosed: true })} />);

    expect(offered()).toEqual(['follow_up', 'missed_event', 'check_in_confirmation']);
    expect(screen.getByLabelText<HTMLSelectElement>('Notification Type').value).toBe('follow_up');
  });

  it('keeps an after-the-event kind the organizer already picked', () => {
    render(<EventNotificationPanel {...props({ attendanceClosed: true, notificationType: 'missed_event' })} />);

    expect(screen.getByLabelText<HTMLSelectElement>('Notification Type').value).toBe('missed_event');
  });
  it('confirms the kind that will be sent, not the one picked before attendance closed', () => {
    render(<EventNotificationPanel {...props({ attendanceClosed: true, showNotifyConfirm: true })} />);

    // By the names the two lists above it give them.
    const question = screen.getByText(/^Send/);
    expect(question).toHaveTextContent('Send Post-Event Follow-Up to All members?');
  });
});

describe('notificationTypeToSend', () => {
  it('sends what the panel shows once attendance is closed', () => {
    expect(notificationTypeToSend('announcement', true)).toBe('follow_up');
    expect(notificationTypeToSend('reminder', true)).toBe('follow_up');
    expect(notificationTypeToSend('missed_event', true)).toBe('missed_event');
  });

  it('sends the kind picked while attendance is open', () => {
    expect(notificationTypeToSend('announcement', false)).toBe('announcement');
    expect(notificationTypeToSend('missed_event', false)).toBe('missed_event');
  });
});
