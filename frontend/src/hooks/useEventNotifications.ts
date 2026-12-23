/**
 * useEventNotifications Hook
 *
 * Manages notification panel state and submission for EventDetailPage.
 */

import { useState, useCallback } from 'react';
import toast from 'react-hot-toast';
import { eventService } from '../services/api';
import type { NotificationTarget } from '../components/event-detail/EventNotificationPanel';
import { notificationTypeToSend, type NotificationType } from '../components/event-detail/eventNotificationTypes';
import { getErrorDetail } from '../utils/errorHandling';

interface LastNotification {
  type: string;
  target: string;
  recipients: number;
  sentAt: string;
}

export const useEventNotifications = (eventId: string | undefined) => {
  const [notificationType, setNotificationType] = useState<NotificationType>('announcement');
  const [notificationTarget, setNotificationTarget] = useState<NotificationTarget>('all');
  const [notificationMessage, setNotificationMessage] = useState('');
  const [sendingNotification, setSendingNotification] = useState(false);
  const [showNotifyConfirm, setShowNotifyConfirm] = useState(false);
  const [lastNotification, setLastNotification] = useState<LastNotification | null>(null);
  const [sendingReminders, setSendingReminders] = useState(false);

  const handleSendNotification = useCallback(
    async (attendanceClosed = false) => {
      if (!eventId) return;
      const sentAs = notificationTypeToSend(notificationType, attendanceClosed);

      try {
        setSendingNotification(true);
        setShowNotifyConfirm(false);
        const result = await eventService.sendEventNotification(eventId, {
          notification_type: sentAs,
          message: notificationMessage.trim() || undefined,
          target: notificationTarget,
        });
        toast.success(result.message);
        setLastNotification({
          type: sentAs,
          target: notificationTarget,
          recipients: result.recipients_count,
          sentAt: new Date().toISOString(),
        });
        setNotificationMessage('');
      } catch (err) {
        toast.error(getErrorDetail(err) || 'Failed to send notification');
      } finally {
        setSendingNotification(false);
      }
    },
    [eventId, notificationType, notificationTarget, notificationMessage]
  );

  const handleSendReminders = useCallback(
    async (reminderType: 'non_respondents' | 'all') => {
      if (!eventId) return;

      try {
        setSendingReminders(true);
        const result = await eventService.sendReminders(eventId, reminderType);
        toast.success(
          result.sent_count === 0
            ? 'No reminders sent: there is nobody to remind.'
            : `${result.sent_count} ${result.sent_count === 1 ? 'reminder' : 'reminders'} sent`
        );
      } catch (err) {
        toast.error(getErrorDetail(err) || 'Failed to send reminders');
      } finally {
        setSendingReminders(false);
      }
    },
    [eventId]
  );

  return {
    notificationType,
    setNotificationType,
    notificationTarget,
    setNotificationTarget,
    notificationMessage,
    setNotificationMessage,
    sendingNotification,
    showNotifyConfirm,
    setShowNotifyConfirm,
    lastNotification,
    sendingReminders,
    handleSendNotification,
    handleSendReminders,
  };
};
