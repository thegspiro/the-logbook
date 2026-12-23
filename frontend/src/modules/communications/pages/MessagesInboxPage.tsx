/**
 * Messages Inbox Page
 *
 * Member-facing inbox for department messages/announcements. Lists the
 * messages targeted to the current user (the backend filters by targeting).
 * A row opens the message on its own route rather than expanding in place:
 * that is what gives a message a breadcrumb back to this list, and it is
 * where reading and acknowledging now happen.
 */

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router';
import { Megaphone, Pin, CheckCheck, ChevronRight, AlertCircle, Loader2 } from 'lucide-react';
import { Breadcrumbs, EmptyState, SkeletonPage } from '../../../components/ux';
import { messagesService } from '../../../services/api';
import type { InboxMessage } from '../../../services/adminServices';
import { useTimezone } from '../../../hooks/useTimezone';
import { formatDateTime } from '../../../utils/dateFormatting';
import { MESSAGE_PRIORITY_BADGE } from '../constants/messages';
import { LoadFailedNotice } from '../../../components/training/LoadFailedNotice';

const MessagesInboxPage: React.FC = () => {
  const pageSize = 20;
  const tz = useTimezone();
  const [messages, setMessages] = useState<InboxMessage[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  // A failed first page replaces the list; a failed "load more" keeps what is
  // already shown and says so above it.
  const [loadFailed, setLoadFailed] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [includeRead, setIncludeRead] = useState(true);
  const [isLoadingMore, setIsLoadingMore] = useState(false);
  const [hasMore, setHasMore] = useState(false);

  // Bumped by every first-page load, so an answer for the previous "Show
  // read" setting, or a "load more" begun under it, cannot land on this one.
  const requestIdRef = useRef(0);

  const load = useCallback(async () => {
    const requestId = ++requestIdRef.current;
    setIsLoading(true);
    setLoadFailed(false);
    setError(null);
    try {
      const data = await messagesService.getInbox({ include_read: includeRead, skip: 0, limit: pageSize });
      if (requestId !== requestIdRef.current) return;
      setMessages(data);
      setHasMore(data.length === pageSize);
    } catch {
      if (requestId !== requestIdRef.current) return;
      setLoadFailed(true);
    } finally {
      if (requestId === requestIdRef.current) setIsLoading(false);
    }
  }, [includeRead]);

  const loadMore = async () => {
    const requestId = requestIdRef.current;
    setIsLoadingMore(true);
    setError(null);
    try {
      const data = await messagesService.getInbox({
        include_read: includeRead,
        skip: messages.length,
        limit: pageSize,
      });
      if (requestId !== requestIdRef.current) return;
      // A message posted since the last page moves every row down one, so this
      // page can start with one already shown.
      setMessages((current) => {
        const shown = new Set(current.map((m) => m.id));
        return [...current, ...data.filter((m) => !shown.has(m.id))];
      });
      setHasMore(data.length === pageSize);
    } catch {
      if (requestId !== requestIdRef.current) return;
      setError('Unable to load more messages. Try again.');
    } finally {
      setIsLoadingMore(false);
    }
  };

  useEffect(() => {
    void load();
  }, [load]);

  if (isLoading) {
    return <SkeletonPage />;
  }

  return (
    <div className="mx-auto max-w-4xl p-4 sm:p-6">
      <Breadcrumbs items={[{ label: 'Messages' }]} />
      <div className="mb-4 flex items-center justify-between">
        <h1 className="text-theme-text-primary flex items-center gap-2 text-2xl font-bold">
          <Megaphone className="h-6 w-6" aria-hidden="true" />
          Messages
        </h1>
        <label className="text-theme-text-secondary touch:min-h-[44px] flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={includeRead}
            onChange={(e) => setIncludeRead(e.target.checked)}
            className="form-checkbox border-theme-surface-border"
          />
          Show read
        </label>
      </div>

      {error && (
        <div
          role="alert"
          className="mb-4 flex items-center gap-2 rounded-md bg-red-50 p-3 text-sm text-red-700 dark:bg-red-900/30 dark:text-red-300"
        >
          <AlertCircle className="h-4 w-4" aria-hidden="true" />
          {error}
        </div>
      )}

      {loadFailed ? (
        <LoadFailedNotice
          message="Unable to load your messages."
          onRetry={() => {
            void load();
          }}
        />
      ) : messages.length === 0 ? (
        <EmptyState
          icon={Megaphone}
          title={includeRead ? 'No messages' : 'No unread messages'}
          description="Department announcements sent to you appear here."
        />
      ) : (
        <ul className="space-y-3">
          {messages.map((msg) => (
            <li key={msg.id} className={`card ${msg.is_read ? '' : 'border-l-theme-alert-info-icon border-l-4'}`}>
              <Link
                to={`/messages/${msg.id}`}
                className="touch:min-h-[44px] flex w-full items-start justify-between gap-3 p-4 text-left"
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    {msg.is_pinned && (
                      <Pin className="text-theme-alert-info-text h-4 w-4 shrink-0" aria-label="Pinned" />
                    )}
                    <span className={`text-theme-text-primary font-semibold ${msg.is_read ? '' : 'font-bold'}`}>
                      {msg.title}
                    </span>
                    {/* The unread bar and bold title are visual only. */}
                    {!msg.is_read && <span className="sr-only">Unread</span>}
                    <span
                      className={`rounded-full px-2 py-0.5 text-xs font-medium capitalize ${
                        MESSAGE_PRIORITY_BADGE[msg.priority] ?? MESSAGE_PRIORITY_BADGE.normal
                      }`}
                    >
                      {msg.priority}
                    </span>
                  </div>
                  <p className="text-theme-text-muted mt-1 text-xs">
                    {msg.author_name ? `${msg.author_name} · ` : ''}
                    {formatDateTime(msg.created_at, tz)}
                  </p>
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  {msg.is_acknowledged ? (
                    <span className="text-theme-alert-success-text flex items-center gap-1 text-xs">
                      <CheckCheck className="h-4 w-4" aria-hidden="true" />
                      Acknowledged
                    </span>
                  ) : msg.requires_acknowledgment ? (
                    <span className="text-xs font-medium text-amber-700 dark:text-amber-400">Action needed</span>
                  ) : null}
                  <ChevronRight className="text-theme-text-muted h-4 w-4" aria-hidden="true" />
                </div>
              </Link>
            </li>
          ))}
        </ul>
      )}

      {!loadFailed && messages.length > 0 && hasMore && (
        <div className="mt-6 flex justify-center">
          <button
            type="button"
            onClick={() => void loadMore()}
            disabled={isLoadingMore}
            className="btn-secondary touch:min-h-[44px] inline-flex items-center gap-2 px-4 py-2 disabled:cursor-not-allowed disabled:opacity-60"
          >
            {isLoadingMore && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
            {isLoadingMore ? 'Loading…' : 'Load more messages'}
          </button>
        </div>
      )}
    </div>
  );
};

export default MessagesInboxPage;
