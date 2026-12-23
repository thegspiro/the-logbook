/**
 * Messages Admin Page
 *
 * Compose and manage department messages/announcements, and view per-message
 * read/acknowledgment stats. Gated on notifications.manage at the route level.
 */

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Megaphone, Plus, Trash2, BarChart3, Pencil, Pin, Loader2, Check, Eye, Clock, Search } from 'lucide-react';
import { ConfirmDialog, EmptyState, Pagination, SkeletonPage } from '../../../components/ux';
import { messagesService } from '../../../services/api';
import type { DepartmentMessageRecord, AcknowledgmentReport, DeliveryState } from '../../../services/adminServices';
import { useTimezone } from '../../../hooks/useTimezone';
import { formatDateTime } from '../../../utils/dateFormatting';
import { DEFAULT_PAGE_SIZE } from '../../../constants/config';
import MessageComposeForm from '../components/MessageComposeForm';
import toast from 'react-hot-toast';
import { AdminPageHeader } from '../../../components/admin/AdminPageHeader';
import { LoadFailedNotice } from '../../../components/training/LoadFailedNotice';

const PRIORITY_BADGE: Record<string, string> = {
  normal: 'bg-theme-surface-secondary text-theme-text-secondary',
  important: 'bg-amber-100 text-amber-900 dark:bg-amber-900/40 dark:text-amber-300',
  urgent: 'bg-red-100 text-red-900 dark:bg-red-900/40 dark:text-red-300',
};

interface DeliveryNote {
  text: string;
  cls: string;
}

/**
 * A line under a member for an email or text that has not simply gone out
 * (MSG-12). A delivered send says nothing — the list stays about who read
 * the message — while a retrying one says when the next try is and a failed
 * one says so, which is the only place a department finds out.
 */
function deliveryNote(channel: string, state: DeliveryState | null | undefined, tz: string): DeliveryNote | null {
  if (!state || state.status === 'delivered') return null;
  const reason = state.error ? ` — ${state.error}` : '';
  if (state.status === 'failed') {
    return { text: `${channel} failed${reason}`, cls: 'text-red-700 dark:text-red-400' };
  }
  if (state.status === 'retrying') {
    const when = state.next_attempt_at ? `, trying again ${formatDateTime(state.next_attempt_at, tz)}` : '';
    return { text: `${channel} not sent yet${when}${reason}`, cls: 'text-amber-700 dark:text-amber-400' };
  }
  return { text: `${channel} sending`, cls: 'text-theme-text-muted' };
}

function audienceLabel(m: DepartmentMessageRecord, roleNames: Record<string, string>): string {
  switch (m.target_type) {
    case 'roles': {
      // target_roles holds role ids; resolve to names, falling back to the raw
      // value for legacy name-based entries that predate role-id targeting.
      const names = (m.target_roles ?? []).map((r) => roleNames[r] ?? r);
      return `Roles: ${names.join(', ') || '—'}`;
    }
    case 'statuses':
      return `Statuses: ${(m.target_statuses ?? []).join(', ') || '—'}`;
    case 'members': {
      const count = (m.target_member_ids ?? []).length;
      return `${count} ${count === 1 ? 'member' : 'members'}`;
    }
    default:
      return 'Everyone';
  }
}

const MessagesAdminPage: React.FC = () => {
  const tz = useTimezone();
  const [messages, setMessages] = useState<DepartmentMessageRecord[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  // Distinguishes the very first load (full skeleton) from filter/page reloads
  // (which must keep the filter bar mounted so the search input holds focus).
  const [initialLoad, setInitialLoad] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  const [composing, setComposing] = useState(false);
  const [editing, setEditing] = useState<DepartmentMessageRecord | null>(null);
  const [pendingDelete, setPendingDelete] = useState<DepartmentMessageRecord | null>(null);
  const [reportFor, setReportFor] = useState<string | null>(null);
  const [report, setReport] = useState<AcknowledgmentReport | null>(null);
  // The report a response is for: opening another message's report while
  // the first was loading let the first land under the second's row.
  const reportForRef = useRef<string | null>(null);
  // One delete at a time: a double tap sent two, and the second answered
  // "Unable to delete" after the first had succeeded.
  const [isDeleting, setIsDeleting] = useState(false);
  // id -> name, so role-targeted messages show role names instead of raw ids.
  const [roleNames, setRoleNames] = useState<Record<string, string>>({});
  // Filters + pagination.
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [priorityFilter, setPriorityFilter] = useState('');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(DEFAULT_PAGE_SIZE);
  const [total, setTotal] = useState(0);
  const hasFilters = debouncedSearch.trim() !== '' || priorityFilter !== '';

  // Only the newest request may write the list: an older filter's answer
  // arriving last would otherwise replace the current one.
  const requestIdRef = useRef(0);

  // Debounce the free-text search so we don't fire a request per keystroke.
  // Any filter change resets to the first page so results aren't hidden on a
  // now-out-of-range page — in the same update as the filter, so the change
  // asks once instead of once for the filter and again for the page.
  // Only a search that changed since it was last applied: on mount, or when
  // the box is typed back to what it held, there is nothing to apply, and the
  // timer's page reset would bounce a member who had already paged forward.
  const appliedSearchRef = useRef(search);
  useEffect(() => {
    if (search === appliedSearchRef.current) return undefined;
    const t = setTimeout(() => {
      appliedSearchRef.current = search;
      setDebouncedSearch(search);
      setPage(1);
    }, 300);
    return () => clearTimeout(t);
  }, [search]);

  const changePriority = (value: string) => {
    setPriorityFilter(value);
    setPage(1);
  };

  const changePageSize = (value: number) => {
    setPageSize(value);
    setPage(1);
  };

  const load = useCallback(async () => {
    const requestId = ++requestIdRef.current;
    setIsLoading(true);
    try {
      const data = await messagesService.getMessages({
        include_inactive: true,
        skip: (page - 1) * pageSize,
        limit: pageSize,
        ...(debouncedSearch.trim() ? { search: debouncedSearch.trim() } : {}),
        ...(priorityFilter ? { priority: priorityFilter } : {}),
      });
      if (requestId !== requestIdRef.current) return;
      if (data.messages.length === 0 && data.total > 0 && page > 1) {
        // The last message on this page is gone; show the page before it
        // rather than an empty list under a total that says otherwise.
        setPage(Math.max(1, Math.ceil(data.total / pageSize)));
        return;
      }
      setMessages(data.messages);
      setTotal(data.total);
      setLoadFailed(false);
    } catch {
      if (requestId !== requestIdRef.current) return;
      setLoadFailed(true);
    } finally {
      if (requestId === requestIdRef.current) {
        setIsLoading(false);
        setInitialLoad(false);
      }
    }
  }, [page, pageSize, debouncedSearch, priorityFilter]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    void (async () => {
      try {
        const roles = await messagesService.getAvailableRoles();
        setRoleNames(Object.fromEntries(roles.map((r) => [r.id, r.name])));
      } catch {
        // Non-fatal: labels fall back to raw ids if roles can't be loaded.
      }
    })();
  }, []);

  const handleDelete = async () => {
    if (!pendingDelete || isDeleting) return;
    setIsDeleting(true);
    try {
      await messagesService.deleteMessage(pendingDelete.id);
      toast.success('Message deleted');
      setPendingDelete(null);
      void load();
    } catch {
      toast.error('Unable to delete the message. Try again.');
    } finally {
      setIsDeleting(false);
    }
  };

  const handleShowReport = async (id: string) => {
    if (reportFor === id) {
      reportForRef.current = null;
      setReportFor(null);
      setReport(null);
      return;
    }
    reportForRef.current = id;
    setReportFor(id);
    setReport(null);
    try {
      const loaded = await messagesService.getAcknowledgmentReport(id);
      if (reportForRef.current === id) setReport(loaded);
    } catch {
      if (reportForRef.current !== id) return;
      toast.error('Unable to load the acknowledgment report.');
      reportForRef.current = null;
      setReportFor(null);
    }
  };

  const startEdit = (m: DepartmentMessageRecord) => {
    setComposing(false);
    setEditing(m);
  };

  if (initialLoad) {
    return <SkeletonPage />;
  }

  return (
    <div className="max-w-5xl p-4 sm:p-6">
      <AdminPageHeader
        title="Department Messages"
        description="Post announcements to members and see who has acknowledged them."
        className="mb-4"
        actions={
          !composing && !editing ? (
            <button
              type="button"
              onClick={() => setComposing(true)}
              className="btn-primary inline-flex items-center gap-2 rounded-md px-3 py-2 text-sm font-medium"
            >
              <Plus className="h-4 w-4" aria-hidden="true" />
              New message
            </button>
          ) : undefined
        }
      />

      {(composing || editing) && (
        <div className="card mb-6 p-4">
          <h2 className="text-theme-text-primary mb-3 text-lg font-semibold">
            {editing ? 'Edit message' : 'New message'}
          </h2>
          <MessageComposeForm
            key={editing?.id ?? 'new'}
            {...(editing ? { message: editing } : {})}
            onSaved={() => {
              setComposing(false);
              setEditing(null);
              void load();
            }}
            onCancel={() => {
              // A save that refused one field stored the rest before this.
              if (editing) void load();
              setComposing(false);
              setEditing(null);
            }}
          />
        </div>
      )}

      <div className="mb-4 flex flex-col gap-2 sm:flex-row">
        <div className="relative flex-1">
          <Search
            className="text-theme-text-muted pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2"
            aria-hidden="true"
          />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search messages…"
            aria-label="Search messages"
            className="form-input pr-3 pl-9 text-sm"
          />
        </div>
        <select
          value={priorityFilter}
          onChange={(e) => changePriority(e.target.value)}
          aria-label="Filter by priority"
          className="form-input px-3 text-sm sm:w-48"
        >
          <option value="">All priorities</option>
          <option value="normal">Normal</option>
          <option value="important">Important</option>
          <option value="urgent">Urgent</option>
        </select>
      </div>

      <div aria-busy={isLoading} className={isLoading ? 'opacity-60 transition-opacity' : undefined}>
        {loadFailed ? (
          <LoadFailedNotice
            message="Unable to load messages."
            onRetry={() => {
              void load();
            }}
          />
        ) : messages.length === 0 && !composing && !editing ? (
          hasFilters ? (
            <EmptyState
              icon={Search}
              title="No matching messages"
              description="No messages match your search or filters."
            />
          ) : (
            <EmptyState
              icon={Megaphone}
              title="No messages yet"
              description="Post a department announcement to reach your members."
              actions={[{ label: 'New message', onClick: () => setComposing(true) }]}
            />
          )
        ) : (
          <ul className="space-y-3">
            {messages.map((m) => (
              <li key={m.id} className="card p-4">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      {m.is_pinned && <Pin className="text-theme-alert-info-text h-4 w-4" aria-label="Pinned" />}
                      <span className="text-theme-text-primary font-semibold">{m.title}</span>
                      <span
                        className={`rounded-full px-2 py-0.5 text-xs font-medium capitalize ${
                          PRIORITY_BADGE[m.priority] ?? PRIORITY_BADGE.normal
                        }`}
                      >
                        {m.priority}
                      </span>
                      {m.requires_acknowledgment && (
                        <span className="bg-theme-surface-secondary text-theme-text-secondary rounded-full px-2 py-0.5 text-xs">
                          Needs acknowledgment
                        </span>
                      )}
                      {!m.is_active && (
                        <span className="bg-theme-surface-secondary text-theme-text-muted rounded-full px-2 py-0.5 text-xs">
                          Inactive
                        </span>
                      )}
                      {m.scheduled_at && new Date(m.scheduled_at).getTime() > Date.now() && (
                        <span className="bg-theme-alert-info-bg text-theme-alert-info-text inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs">
                          <Clock className="h-3 w-3" aria-hidden="true" />
                          Scheduled · {formatDateTime(m.scheduled_at, tz)}
                        </span>
                      )}
                    </div>
                    <p className="text-theme-text-muted mt-1 text-xs">
                      {audienceLabel(m, roleNames)} · {formatDateTime(m.created_at, tz)}
                    </p>
                  </div>
                  <div className="flex shrink-0 items-center gap-1">
                    <button
                      type="button"
                      onClick={() => void handleShowReport(m.id)}
                      aria-label={`View acknowledgments for ${m.title}`}
                      className="text-theme-text-secondary hover:bg-theme-surface-secondary touch:min-h-11 touch:min-w-11 inline-flex items-center justify-center rounded-md p-2"
                    >
                      <BarChart3 className="h-4 w-4" aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      onClick={() => startEdit(m)}
                      aria-label={`Edit ${m.title}`}
                      className="text-theme-text-secondary hover:bg-theme-surface-secondary touch:min-h-11 touch:min-w-11 inline-flex items-center justify-center rounded-md p-2"
                    >
                      <Pencil className="h-4 w-4" aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setPendingDelete(m)}
                      aria-label={`Delete ${m.title}`}
                      className="touch:min-h-11 touch:min-w-11 inline-flex items-center justify-center rounded-md p-2 text-red-600 hover:bg-red-50 dark:hover:bg-red-900/30"
                    >
                      <Trash2 className="h-4 w-4" aria-hidden="true" />
                    </button>
                  </div>
                </div>

                {reportFor === m.id && (
                  <div className="border-theme-surface-border text-theme-text-secondary mt-3 border-t pt-3 text-sm">
                    {report ? (
                      <>
                        <div className="mb-3 flex flex-wrap gap-x-6 gap-y-1">
                          <span>
                            Read:{' '}
                            <strong className="text-theme-text-primary">
                              {report.total_read}/{report.total_targeted}
                            </strong>
                          </span>
                          {report.requires_acknowledgment && (
                            <span>
                              Acknowledged:{' '}
                              <strong className="text-theme-text-primary">
                                {report.total_acknowledged}/{report.total_targeted}
                              </strong>
                            </span>
                          )}
                        </div>
                        {report.recipients.length === 0 ? (
                          <p className="text-theme-text-muted">This message is not targeted at anyone.</p>
                        ) : (
                          <ul className="divide-theme-surface-border max-h-60 divide-y overflow-y-auto">
                            {report.recipients.map((r) => {
                              // A removed member is outside the counts above
                              // and can no longer acknowledge, so their row
                              // must not read as an outstanding one — it is
                              // kept only as the record that they saw it.
                              const state = r.removed_from_audience
                                ? {
                                    icon: Clock,
                                    label: r.is_acknowledged
                                      ? 'Acknowledged · removed from audience'
                                      : 'Removed from audience',
                                    cls: 'text-theme-text-muted',
                                  }
                                : r.is_acknowledged
                                  ? {
                                      icon: Check,
                                      label: 'Acknowledged',
                                      cls: 'text-theme-alert-success-text',
                                    }
                                  : r.is_read
                                    ? { icon: Eye, label: 'Read', cls: 'text-theme-text-muted' }
                                    : {
                                        icon: Clock,
                                        label: report.requires_acknowledgment ? 'Not acknowledged' : 'Unread',
                                        cls: 'text-amber-700 dark:text-amber-400',
                                      };
                              const StateIcon = state.icon;
                              const deliveryNotes = [
                                deliveryNote('Email', r.email_delivery, tz),
                                deliveryNote('Text', r.sms_delivery, tz),
                              ].filter((n): n is DeliveryNote => n !== null);
                              return (
                                <li key={r.user_id} className="py-1.5">
                                  <div className="flex items-center justify-between gap-3">
                                    <span className="text-theme-text-primary min-w-0 truncate">
                                      {r.name}
                                      {r.status ? (
                                        <span className="text-theme-text-muted ml-2 text-xs capitalize">
                                          {r.status}
                                        </span>
                                      ) : null}
                                    </span>
                                    <span className={`flex shrink-0 items-center gap-1 text-xs ${state.cls}`}>
                                      <StateIcon className="h-3.5 w-3.5" aria-hidden="true" />
                                      {state.label}
                                    </span>
                                  </div>
                                  {r.previous_acknowledged_at && !r.is_acknowledged && (
                                    <p className="text-theme-text-muted mt-0.5 text-xs">
                                      Acknowledged the earlier version on{' '}
                                      {formatDateTime(r.previous_acknowledged_at, tz)}
                                    </p>
                                  )}
                                  {deliveryNotes.map((n) => (
                                    <p key={n.text} className={`mt-0.5 text-xs ${n.cls}`}>
                                      {n.text}
                                    </p>
                                  ))}
                                </li>
                              );
                            })}
                          </ul>
                        )}
                      </>
                    ) : (
                      <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                    )}
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>

      {!loadFailed && (total > pageSize || page > 1) && (
        <Pagination
          currentPage={page}
          totalItems={total}
          pageSize={pageSize}
          onPageChange={setPage}
          onPageSizeChange={changePageSize}
          className="mt-4"
        />
      )}

      <ConfirmDialog
        isOpen={pendingDelete !== null}
        title="Delete message"
        message={`Delete "${pendingDelete?.title ?? ''}"? Members will no longer see it. Read and acknowledgment records are kept for compliance.`}
        confirmLabel="Delete"
        variant="danger"
        onConfirm={() => void handleDelete()}
        onClose={() => setPendingDelete(null)}
        loading={isDeleting}
      />
    </div>
  );
};

export default MessagesAdminPage;
