/**
 * Message History List
 *
 * Displays a paginated, searchable list of all emails sent by the application.
 * Includes a "Send Test Email" action to verify email configuration.
 */

import React, { useEffect, useRef, useState, useCallback } from 'react';
import {
  Search,
  ChevronLeft,
  ChevronRight,
  CheckCircle2,
  XCircle,
  Send,
  Loader2,
  Mail,
  Filter,
  Calendar,
} from 'lucide-react';
import { messageHistoryService } from '../../../services/api';
import type { MessageHistoryRecord, EmailTemplate } from '../types';
import toast from 'react-hot-toast';
import { getErrorMessage } from '../../../utils/errorHandling';
import { addCalendarDays, localToUTC, formatShortDateTime } from '../../../utils/dateFormatting';
import { useTimezone } from '../../../hooks/useTimezone';
import { LoadFailedNotice } from '../../../components/training/LoadFailedNotice';

interface MessageHistoryListProps {
  templates: EmailTemplate[];
}

const PAGE_SIZE = 20;
const SEARCH_DEBOUNCE_MS = 300;

/** The last instant of the day: the next midnight, less a millisecond, so a
 * message sent in the day's final minute is listed. */
const endOfDayUTC = (date: string, timezone: string): string =>
  new Date(new Date(localToUTC(`${addCalendarDays(date, 1)}T00:00`, timezone)).getTime() - 1).toISOString();

const MessageHistoryList: React.FC<MessageHistoryListProps> = ({ templates }) => {
  const tz = useTimezone();
  const [items, setItems] = useState<MessageHistoryRecord[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(0);
  const [isLoading, setIsLoading] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [sentAfter, setSentAfter] = useState('');
  const [sentBefore, setSentBefore] = useState('');

  // Test email state
  const [showTestForm, setShowTestForm] = useState(false);
  const [testEmail, setTestEmail] = useState('');
  const [testTemplateId, setTestTemplateId] = useState('');
  const [isSendingTest, setIsSendingTest] = useState(false);

  // Only the newest request may write the list: answers do not arrive in the
  // order they were asked, and an older search landing last would show rows
  // for text no longer in the box.
  const requestIdRef = useRef(0);

  const fetchHistory = useCallback(async () => {
    const requestId = ++requestIdRef.current;
    setIsLoading(true);
    try {
      const result = await messageHistoryService.list({
        skip: page * PAGE_SIZE,
        limit: PAGE_SIZE,
        status_filter: statusFilter || undefined,
        search: debouncedSearch || undefined,
        sent_after: sentAfter ? localToUTC(sentAfter + 'T00:00', tz) : undefined,
        sent_before: sentBefore ? endOfDayUTC(sentBefore, tz) : undefined,
      });
      if (requestId !== requestIdRef.current) return;
      setItems(result.items);
      setTotal(result.total);
      setLoadFailed(false);
    } catch {
      if (requestId !== requestIdRef.current) return;
      setLoadFailed(true);
    } finally {
      if (requestId === requestIdRef.current) setIsLoading(false);
    }
  }, [page, statusFilter, debouncedSearch, sentAfter, sentBefore, tz]);

  useEffect(() => {
    void fetchHistory();
  }, [fetchHistory]);

  // The page goes back to the first in the same update as the filter, so a
  // filter change on a later page asks once rather than once per state. An
  // unchanged box schedules nothing: on mount the timer would otherwise send
  // a user who has already paged on back to the first page.
  useEffect(() => {
    if (search === debouncedSearch) return undefined;
    const timer = setTimeout(() => {
      setDebouncedSearch(search);
      setPage(0);
    }, SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [search, debouncedSearch]);

  const changeFilter = (setter: (value: string) => void, value: string) => {
    setter(value);
    setPage(0);
  };

  const handleSendTest = async () => {
    if (!testEmail.trim()) {
      toast.error('Enter the email address to send the test to');
      return;
    }
    setIsSendingTest(true);
    try {
      const result = await messageHistoryService.sendTestEmail({
        to_email: testEmail.trim(),
        template_id: testTemplateId || undefined,
      });
      if (result.status === 'sent') {
        toast.success(`Test email sent to ${testEmail}`);
      } else {
        toast.error(`Test email failed: ${result.error_message ?? 'Unknown error'}`);
      }
      setShowTestForm(false);
      setTestEmail('');
      setTestTemplateId('');
      void fetchHistory();
    } catch (err: unknown) {
      // The server refuses a test outright when email is not set up; its
      // reason is the answer the admin pressed the button for.
      toast.error(getErrorMessage(err, 'Failed to send test email'));
    } finally {
      setIsSendingTest(false);
    }
  };

  const totalPages = Math.ceil(total / PAGE_SIZE);

  const templateLabel = (type: string | undefined) => {
    if (!type) return '';
    return type.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
  };

  const inputClass = 'form-input px-3 text-sm focus:border-blue-500 focus:ring-blue-500';
  const selectClass = 'form-input px-3 text-sm focus:border-blue-500 focus:ring-blue-500';

  return (
    <div className="space-y-4">
      {/* Header with Send Test Email button */}
      <div className="flex items-center justify-between">
        <h2 className="text-theme-text-primary text-lg font-semibold">Message History</h2>
        <button
          onClick={() => setShowTestForm(!showTestForm)}
          className="flex items-center gap-2 rounded-md bg-red-800 px-4 py-2 text-sm text-white hover:bg-red-900"
        >
          <Send className="h-4 w-4" />
          Send Test Email
        </button>
      </div>

      {/* Send Test Email Form */}
      {showTestForm && (
        <div className="space-y-3 rounded-xl border border-blue-500/30 bg-blue-500/5 p-4">
          <h3 className="text-theme-text-primary text-sm font-semibold">Send Test Email</h3>
          <p className="text-theme-text-muted text-xs">
            Send a test email to check that email delivery works. A template sent to your own address uses your
            department&apos;s real records and attachments. Sent anywhere else, it uses sample details and no
            attachments.
          </p>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label
                htmlFor="test-email-recipient"
                className="text-theme-text-secondary mb-1 block text-xs font-medium"
              >
                Recipient Email *
              </label>
              <input
                autoComplete="off"
                spellCheck={false}
                id="test-email-recipient"
                type="email"
                value={testEmail}
                onChange={(e) => setTestEmail(e.target.value)}
                placeholder="admin@example.com"
                className={inputClass}
              />
            </div>
            <div>
              <label htmlFor="test-email-template" className="text-theme-text-secondary mb-1 block text-xs font-medium">
                Template (optional)
              </label>
              <select
                id="test-email-template"
                value={testTemplateId}
                onChange={(e) => setTestTemplateId(e.target.value)}
                className={selectClass + ' w-full'}
              >
                <option value="">Default test message</option>
                {templates.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
              </select>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button
              onClick={() => {
                void handleSendTest();
              }}
              disabled={isSendingTest || !testEmail.trim()}
              className="flex items-center gap-2 rounded-md bg-red-800 px-4 py-2 text-sm text-white hover:bg-red-900 disabled:opacity-50"
            >
              {isSendingTest ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
              {isSendingTest ? 'Sending...' : 'Send Test'}
            </button>
            <button
              onClick={() => setShowTestForm(false)}
              className="border-theme-surface-border text-theme-text-secondary hover:bg-theme-surface-hover rounded-md border px-4 py-2 text-sm"
            >
              Cancel
            </button>
          </div>
        </div>
      )}

      {/* Filters */}
      <div className="flex flex-col gap-3 sm:flex-row">
        <div className="relative flex-1">
          <Search className="text-theme-text-muted absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            aria-label="Search by subject or recipient"
            placeholder="Search by subject or recipient..."
            className={inputClass + ' pl-9'}
          />
        </div>
        <div className="flex items-center gap-2">
          <Filter className="text-theme-text-muted h-4 w-4" aria-hidden="true" />
          <select
            value={statusFilter}
            onChange={(e) => changeFilter(setStatusFilter, e.target.value)}
            aria-label="Filter by status"
            className={selectClass}
          >
            <option value="">All statuses</option>
            <option value="sent">Sent</option>
            <option value="failed">Failed</option>
          </select>
        </div>
        <div className="flex items-center gap-2">
          <Calendar className="text-theme-text-muted h-4 w-4" />
          <input
            type="date"
            value={sentAfter}
            onChange={(e) => changeFilter(setSentAfter, e.target.value)}
            className={selectClass}
            aria-label="Sent on or after"
          />
          <span className="text-theme-text-muted text-xs">to</span>
          <input
            type="date"
            value={sentBefore}
            onChange={(e) => changeFilter(setSentBefore, e.target.value)}
            className={selectClass}
            aria-label="Sent on or before"
          />
        </div>
      </div>

      {/* Table */}
      {isLoading ? (
        <div className="flex items-center justify-center py-12" role="status" aria-live="polite">
          <Loader2 className="text-theme-text-muted h-6 w-6 animate-spin" />
        </div>
      ) : loadFailed ? (
        <LoadFailedNotice
          message="The message history could not be loaded."
          onRetry={() => {
            void fetchHistory();
          }}
        />
      ) : items.length === 0 ? (
        <div className="py-12 text-center">
          <Mail className="text-theme-text-muted mx-auto mb-3 h-12 w-12" />
          <p className="text-theme-text-secondary text-sm">
            {debouncedSearch || statusFilter || sentAfter || sentBefore
              ? 'No messages match your filters.'
              : 'No emails have been sent yet.'}
          </p>
        </div>
      ) : (
        <div className="border-theme-surface-border rwd-table-container overflow-x-auto rounded-xl border">
          <table className="rwd-table rwd-table-narrow w-full text-sm">
            <thead>
              <tr className="bg-theme-surface-secondary text-left">
                <th scope="col" className="text-theme-text-secondary px-4 py-3 font-medium">
                  Status
                </th>
                <th scope="col" className="text-theme-text-secondary px-4 py-3 font-medium">
                  Recipient
                </th>
                <th scope="col" className="text-theme-text-secondary px-4 py-3 font-medium">
                  Subject
                </th>
                <th scope="col" className="text-theme-text-secondary hidden px-4 py-3 font-medium lg:table-cell">
                  Type
                </th>
                <th scope="col" className="text-theme-text-secondary px-4 py-3 font-medium">
                  Sent At
                </th>
              </tr>
            </thead>
            <tbody className="divide-theme-surface-border divide-y">
              {items.map((item) => (
                <tr key={item.id} className="bg-theme-surface hover:bg-theme-surface-hover transition-colors">
                  <td data-label="Status" className="px-4 py-3">
                    {item.status === 'sent' ? (
                      <span className="inline-flex items-center gap-1 text-green-700 dark:text-green-400">
                        <CheckCircle2 className="h-4 w-4" />
                        <span className="text-xs">Sent</span>
                      </span>
                    ) : (
                      <span
                        className="inline-flex items-center gap-1 text-red-600 dark:text-red-400"
                        title={item.error_message ?? 'Failed'}
                      >
                        <XCircle className="h-4 w-4" />
                        <span className="text-xs">Failed</span>
                      </span>
                    )}
                  </td>
                  <td data-label="Recipient" className="text-theme-text-primary px-4 py-3">
                    <div className="min-w-0 break-all">
                      {item.to_email}
                      {item.recipient_count > 1 && (
                        <span className="text-theme-text-muted ml-1 text-xs">(+{item.recipient_count - 1})</span>
                      )}
                    </div>
                  </td>
                  <td data-label="Subject" className="text-theme-text-primary px-4 py-3">
                    <div className="min-w-0 break-words">{item.subject}</div>
                  </td>
                  <td data-label="Type" className="text-theme-text-muted hidden px-4 py-3 lg:table-cell">
                    {item.template_type ? (
                      <span className="bg-theme-surface-secondary inline-flex items-center rounded-full px-2 py-0.5 text-xs">
                        {templateLabel(item.template_type)}
                      </span>
                    ) : (
                      <span className="text-theme-text-muted text-xs">-</span>
                    )}
                  </td>
                  <td data-label="Sent At" className="text-theme-text-muted px-4 py-3">
                    {formatShortDateTime(item.sent_at, tz)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* Pagination */}
      {!loadFailed && totalPages > 1 && (
        <div className="flex items-center justify-between pt-2">
          <span className="text-theme-text-muted text-xs">
            Showing {page * PAGE_SIZE + 1}-{Math.min((page + 1) * PAGE_SIZE, total)} of {total}
          </span>
          <div className="flex items-center gap-1">
            <button
              onClick={() => setPage((p) => Math.max(0, p - 1))}
              disabled={page === 0}
              aria-label="Previous page"
              className="border-theme-surface-border text-theme-text-secondary hover:bg-theme-surface-hover rounded-md border p-1.5 disabled:opacity-40"
            >
              <ChevronLeft className="h-4 w-4" aria-hidden="true" />
            </button>
            <span className="text-theme-text-secondary px-3 text-xs">
              {page + 1} / {totalPages}
            </span>
            <button
              onClick={() => setPage((p) => Math.min(totalPages - 1, p + 1))}
              disabled={page >= totalPages - 1}
              aria-label="Next page"
              className="border-theme-surface-border text-theme-text-secondary hover:bg-theme-surface-hover rounded-md border p-1.5 disabled:opacity-40"
            >
              <ChevronRight className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        </div>
      )}
    </div>
  );
};

export default MessageHistoryList;
