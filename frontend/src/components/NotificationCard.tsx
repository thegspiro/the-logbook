import React, { useState, useRef, useEffect, useId } from 'react';
import { useNavigate } from 'react-router';
import { Pin, PinOff, ChevronDown, FileText, ExternalLink, ClipboardCheck, ArrowLeftRight } from 'lucide-react';
import { useTimezone } from '../hooks/useTimezone';
import { useEnabledModules } from '../hooks/useEnabledModules';
import { formatDate, formatTime } from '../utils/dateFormatting';
import { formatRelativeTime } from '../hooks/useRelativeTime';
import type { NotificationLogRecord } from '../services/adminServices';
import { getCategoryDisplay } from './notificationCategoryDisplay';

interface CtaAction {
  label: string;
  icon: React.ReactNode;
  url: string;
}

function isChecklistWindowActive(metadata: Record<string, unknown> | null | undefined): boolean {
  const now = Date.now();
  const hours24 = 24 * 60 * 60 * 1000;
  const hours2 = 2 * 60 * 60 * 1000;

  const endTime = metadata?.shift_end_time;
  if (typeof endTime === 'string') {
    const shiftEnd = new Date(endTime).getTime();
    if (!Number.isNaN(shiftEnd) && now >= shiftEnd - hours2 && now <= shiftEnd + hours2) {
      return true;
    }
  }

  const startTime = metadata?.shift_start_time;
  if (typeof startTime === 'string') {
    const shiftStart = new Date(startTime).getTime();
    if (!Number.isNaN(shiftStart) && now >= shiftStart - hours24 && now <= shiftStart + hours2) {
      return true;
    }
  }

  return false;
}

function getCtaActions(notification: NotificationLogRecord, inventoryOn: boolean): CtaAction[] {
  const actions: CtaAction[] = [];
  const { action_url: actionUrl, category, subject, metadata } = notification;

  if (!actionUrl) return actions;

  const subjectLower = (subject || '').toLowerCase();

  // Shift reminder — offer "View Shift" and conditionally "Start Checklist"
  if (category === 'shift_reminder') {
    actions.push({
      label: 'View Shift',
      icon: <ExternalLink className="h-3.5 w-3.5" />,
      url: actionUrl,
    });
    if (inventoryOn && isChecklistWindowActive(metadata)) {
      actions.push({
        label: 'Start Checklist',
        icon: <ClipboardCheck className="h-3.5 w-3.5" />,
        url: '/inventory/checklists/my',
      });
    }
    return actions;
  }

  // Post-shift validation — offer "View Shift", optionally "Start Checklist" and "File Report"
  if (category === 'shift_validation') {
    actions.push({
      label: 'View Shift',
      icon: <ExternalLink className="h-3.5 w-3.5" />,
      url: actionUrl,
    });
    if (inventoryOn && isChecklistWindowActive(metadata)) {
      actions.push({
        label: 'Start Checklist',
        icon: <ClipboardCheck className="h-3.5 w-3.5" />,
        url: '/inventory/checklists/my',
      });
    }
    const shiftId = typeof metadata?.shift_id === 'string' ? metadata.shift_id : '';
    if (shiftId) {
      actions.push({
        label: 'File Report',
        icon: <FileText className="h-3.5 w-3.5" />,
        url: `/scheduling?tab=shift-reports&shift=${shiftId}`,
      });
    }
    return actions;
  }

  // Self-reported training awaiting an officer — the link opens the review queue
  if (category === 'training_submission') {
    actions.push({
      label: 'Review Submission',
      icon: <ClipboardCheck className="h-3.5 w-3.5" />,
      url: actionUrl,
    });
    return actions;
  }

  // An officer rejected, changed or sent back the member's own submission
  if (category === 'training_submission_update') {
    actions.push({
      label: 'View My Submissions',
      icon: <ExternalLink className="h-3.5 w-3.5" />,
      url: actionUrl,
    });
    return actions;
  }

  // Shift swap — offer "Review Swap"
  if (category === 'shift_swap' && subjectLower.includes('request')) {
    actions.push({
      label: 'Review Swap',
      icon: <ArrowLeftRight className="h-3.5 w-3.5" />,
      url: actionUrl,
    });
    return actions;
  }

  // Default: single CTA based on URL/category
  let label = 'View Details';
  if (actionUrl.startsWith('/scheduling')) label = 'View Shift';
  else if (actionUrl.startsWith('/events')) label = 'View Event';
  else if (actionUrl.startsWith('/training')) label = 'View Training';
  else if (actionUrl.startsWith('/maintenance') || actionUrl.startsWith('/apparatus')) label = 'View Details';
  else if (actionUrl.startsWith('/members') || actionUrl.startsWith('/users')) label = 'View Member';
  else if (actionUrl.startsWith('/messages')) label = 'Read Message';
  else if (category === 'scheduling') label = 'View Shift';
  else if (category === 'events') label = 'View Event';
  else if (category === 'training') label = 'View Training';

  actions.push({
    label,
    icon: <ExternalLink className="h-3.5 w-3.5" />,
    url: actionUrl,
  });

  return actions;
}

interface NotificationCardProps {
  notification: NotificationLogRecord;
  onMarkRead: (id: string) => void | Promise<void>;
  onTogglePin: (id: string, pinned: boolean) => void;
}

const NotificationCard: React.FC<NotificationCardProps> = ({ notification, onMarkRead, onTogglePin }) => {
  const navigate = useNavigate();
  const tz = useTimezone();
  const { isModuleOn, isLoading: modulesLoading } = useEnabledModules();
  const [isExpanded, setIsExpanded] = useState(false);
  const [hasBeenOpened, setHasBeenOpened] = useState(false);
  const contentRef = useRef<HTMLDivElement>(null);
  const [height, setHeight] = useState<number | undefined>(0);
  const contentId = useId();

  const categoryDisplay = getCategoryDisplay(notification.category);
  const ctaActions = getCtaActions(notification, !modulesLoading && isModuleOn('inventory'));
  const visibleActions = ctaActions.filter(({ url }) => {
    // A member's training history lives under /members but is gated on Training.
    const destination =
      url.match(/^\/(training|scheduling)(?=[/?#]|$)/)?.[1] ??
      (/^\/members\/[^/?#]+\/training(?=[/?#]|$)/.test(url) ? 'training' : undefined) ??
      (/^\/inventory\/my-equipment(?=[/?#]|$)/.test(url) ? 'inventory' : undefined);
    return !destination || (!modulesLoading && isModuleOn(destination));
  });
  // Stay visually active while expanded for the first time, or if pinned
  const isVisuallyActive = !notification.read || notification.pinned || (isExpanded && !hasBeenOpened);

  useEffect(() => {
    if (!contentRef.current) return undefined;

    if (isExpanded) {
      const contentHeight = contentRef.current.scrollHeight;
      setHeight(contentHeight);
      const timer = setTimeout(() => setHeight(undefined), 200);
      return () => clearTimeout(timer);
    } else {
      const contentHeight = contentRef.current.scrollHeight;
      setHeight(contentHeight);
      requestAnimationFrame(() => {
        requestAnimationFrame(() => setHeight(0));
      });
      return undefined;
    }
  }, [isExpanded]);

  const handleToggle = () => {
    const willExpand = !isExpanded;
    setIsExpanded(willExpand);

    // Mark as read when the user collapses after their first open
    if (!willExpand && !hasBeenOpened && !notification.read) {
      setHasBeenOpened(true);
      void onMarkRead(notification.id);
    }
  };

  const handleNavigate = async (url: string) => {
    if (!notification.read && !hasBeenOpened) {
      setHasBeenOpened(true);
      await onMarkRead(notification.id);
    }
    if (url.startsWith('/')) {
      void navigate(url);
    }
  };

  const handlePinClick = (e: React.MouseEvent) => {
    e.stopPropagation();
    onTogglePin(notification.id, !notification.pinned);
  };

  return (
    <div
      className={`card overflow-hidden rounded-lg transition-all duration-300 ease-in-out ${isVisuallyActive ? 'border-l-4 border-l-blue-500 opacity-100' : 'border-l-4 border-l-transparent opacity-60'}`}
    >
      {/* Collapsed header — always visible */}
      <button
        onClick={handleToggle}
        className="hover:bg-theme-surface-hover w-full p-4 text-left transition-colors"
        aria-expanded={isExpanded}
        aria-controls={contentId}
      >
        <div className="flex items-start justify-between gap-3">
          <div className="flex min-w-0 flex-1 items-start gap-3">
            <span className={`mt-0.5 shrink-0 ${categoryDisplay.color}`} aria-hidden="true">
              {categoryDisplay.icon}
            </span>
            <div className="min-w-0 flex-1">
              {/* One line while it is a row in the list; the whole subject once
                  opened, since nothing in the opened body repeats it and a
                  phone otherwise shows only its first few words. */}
              <p
                className={`text-sm transition-all duration-300 ${isExpanded ? 'break-words' : 'truncate'} ${isVisuallyActive ? 'text-theme-text-primary font-semibold' : 'text-theme-text-muted'}`}
              >
                {notification.subject || 'Notification'}
              </p>
              {/* The unread state is otherwise colour and weight alone. */}
              {!notification.read && <span className="sr-only">Unread</span>}
              {!isExpanded && (
                <p className="text-theme-text-muted mt-0.5 truncate text-xs">{notification.message || ''}</p>
              )}
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            {notification.pinned && <Pin className="h-3.5 w-3.5 text-orange-500" aria-label="Pinned" />}
            <span className="text-theme-text-muted text-xs whitespace-nowrap">
              {formatRelativeTime(notification.sent_at)}
            </span>
            <ChevronDown
              className={`text-theme-text-muted h-4 w-4 transition-transform duration-200 ${
                isExpanded ? 'rotate-180' : ''
              }`}
              aria-hidden="true"
            />
          </div>
        </div>
      </button>

      {/* Expandable detail area */}
      <div
        ref={contentRef}
        id={contentId}
        role="region"
        // A collapsed body is only squeezed to 0px, not removed, so its
        // buttons stayed in the tab order: Tab landed on an invisible
        // "Read Message" and "Pin". inert takes it out of focus and the
        // accessibility tree until it is opened.
        inert={!isExpanded}
        style={{ height: height !== undefined ? `${height}px` : 'auto' }}
        className="overflow-hidden transition-[height] duration-200 ease-in-out"
      >
        <div className="border-theme-surface-border border-t px-4 pb-4">
          {/* Full message */}
          <div className="pt-3 pb-3">
            <p className="text-theme-text-secondary text-sm whitespace-pre-line">
              {notification.message || 'No additional details.'}
            </p>
          </div>

          {/* Metadata row */}
          <div className="text-theme-text-muted flex flex-wrap items-center gap-x-4 gap-y-1 pb-3 text-xs">
            <span className={`inline-flex items-center gap-1 ${categoryDisplay.color}`}>
              {categoryDisplay.icon}
              {categoryDisplay.label}
            </span>
            <span>
              {formatDate(notification.sent_at, tz)} at {formatTime(notification.sent_at, tz)}
            </span>
          </div>

          {/* Action buttons */}
          <div className="flex flex-wrap items-center gap-2">
            {visibleActions.map((action, idx) => (
              <button
                key={action.label}
                onClick={() => void handleNavigate(action.url)}
                className={`touch:min-h-[44px] inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-medium transition-colors ${
                  idx === 0
                    ? 'bg-orange-700 text-white hover:bg-orange-800'
                    : 'border-theme-surface-border text-theme-text-muted hover:text-theme-text-primary hover:bg-theme-surface-hover border'
                }`}
              >
                <span aria-hidden="true">{action.icon}</span>
                {action.label}
              </button>
            ))}
            <button
              onClick={handlePinClick}
              className={`touch:min-h-[44px] inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-sm transition-colors ${
                notification.pinned
                  ? 'border-orange-300 bg-orange-50 text-orange-700 hover:bg-orange-100 dark:border-orange-600 dark:bg-orange-900/20 dark:text-orange-400 dark:hover:bg-orange-900/30'
                  : 'border-theme-surface-border text-theme-text-muted hover:text-theme-text-primary hover:bg-theme-surface-hover'
              }`}
              title={notification.pinned ? 'Unpin notification' : 'Pin notification'}
            >
              {notification.pinned ? (
                <>
                  <PinOff className="h-3.5 w-3.5" aria-hidden="true" />
                  Unpin
                </>
              ) : (
                <>
                  <Pin className="h-3.5 w-3.5" aria-hidden="true" />
                  Pin
                </>
              )}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

export default NotificationCard;
