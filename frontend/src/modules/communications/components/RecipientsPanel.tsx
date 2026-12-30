/**
 * Recipients
 *
 * Who received each automated message in a period, by message or by position,
 * for email and for in-app notifications. Read-only: it answers "why is the
 * Chief getting so many messages" and links to the screen where each message
 * is changed.
 *
 * Everything shown is the backend's report as sent. The counts, the positions a
 * delivery is credited to and which messages are too sensitive to attribute
 * are all decided there (`recipient_report_service.py`); this component only
 * filters by the search box and lays the two views out.
 *
 * Lists rather than tables: a row opens in place to show its detail, and a
 * stack of rows reads the same on a phone as on a desktop.
 */

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { ChevronDown, ChevronRight, EyeOff, Loader2, Search, Users } from 'lucide-react';
import { messageHistoryService } from '../../../services/api';
import type {
  EmailTemplate,
  RecipientReport,
  RecipientReportChannel,
  RecipientReportMessage,
  RecipientReportPosition,
} from '../types';
import { EmptyState } from '../../../components/ux';
import { LoadFailedNotice } from '../../../components/training/LoadFailedNotice';
import { formatDate, formatNumber, formatShortDateTime } from '../../../utils/dateFormatting';
import { useTimezone } from '../../../hooks/useTimezone';

interface RecipientsPanelProps {
  /** The department's templates, to know which messages have one to open. */
  templates: EmailTemplate[];
}

type RecipientsView = 'message' | 'position';

const CHANNELS: { key: RecipientReportChannel; label: string }[] = [
  { key: 'email', label: 'Email' },
  { key: 'in_app', label: 'In-app notifications' },
];
const VIEWS: { key: RecipientsView; label: string }[] = [
  { key: 'message', label: 'By message' },
  { key: 'position', label: 'By position' },
];
const PERIOD_CHOICES = [7, 30, 90, 180, 365];
const DEFAULT_DAYS = 30;

const SCHEDULING_NOTIFICATIONS_PATH = '/scheduling/admin/settings/notifications';

interface SettingsLink {
  label: string;
  to: string;
}

/**
 * The screens where a message's recipients or wording can be changed. Only
 * screens that exist are listed, so a message whose recipients are fixed in
 * code gets its template and nothing more.
 */
const settingsLinksFor = (
  key: string,
  channel: RecipientReportChannel,
  templateTypes: ReadonlySet<string>
): SettingsLink[] => {
  const links: SettingsLink[] = [];
  if (channel === 'email' && templateTypes.has(key)) {
    links.push({
      label: 'Template and copies (CC)',
      to: `/communications/email-templates?tab=templates&template=${encodeURIComponent(key)}`,
    });
  }
  if (key.startsWith('shift_')) {
    links.push({ label: 'Scheduling notification settings', to: SCHEDULING_NOTIFICATIONS_PATH });
  }
  if (channel === 'email') {
    links.push({ label: 'Member Emails & Texts', to: '/communications/member-emails' });
  }
  return links;
};

const segmentClass = (active: boolean): string =>
  `touch-target-phone rounded-md px-3 py-1.5 text-sm font-medium ${
    active
      ? 'bg-red-800 text-white'
      : 'text-theme-text-secondary hover:text-theme-text-primary hover:bg-theme-surface-hover'
  }`;

const CountBar: React.FC<{ value: number; max: number }> = ({ value, max }) => (
  <span aria-hidden="true" className="bg-theme-surface-hover mt-1 block h-1.5 w-full rounded-full">
    <span
      className="block h-1.5 rounded-full bg-red-800"
      style={{ width: `${max > 0 ? Math.max(3, Math.round((value / max) * 100)) : 0}%` }}
    />
  </span>
);

const SettingsLinks: React.FC<{ links: SettingsLink[] }> = ({ links }) =>
  links.length === 0 ? null : (
    <p className="text-theme-text-secondary text-sm">
      Change it in:{' '}
      {links.map((link, index) => (
        <React.Fragment key={link.to}>
          {index > 0 && ', '}
          <Link to={link.to} className="text-theme-text-primary font-medium underline hover:no-underline">
            {link.label}
          </Link>
        </React.Fragment>
      ))}
    </p>
  );

const countMembers = (count: number): string => `${formatNumber(count)} ${count === 1 ? 'member' : 'members'}`;

const RecipientsPanel: React.FC<RecipientsPanelProps> = ({ templates }) => {
  const tz = useTimezone();
  const [searchParams, setSearchParams] = useSearchParams();
  const channel: RecipientReportChannel = searchParams.get('channel') === 'in_app' ? 'in_app' : 'email';
  const view: RecipientsView = searchParams.get('view') === 'position' ? 'position' : 'message';
  const requestedDays = Number(searchParams.get('days'));
  const days = Number.isInteger(requestedDays) && requestedDays > 0 ? requestedDays : DEFAULT_DAYS;

  const [report, setReport] = useState<RecipientReport | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  const [search, setSearch] = useState('');
  const [openRow, setOpenRow] = useState<string | null>(null);

  // Channel and period switches overlap; only the newest answer may be shown.
  const requestIdRef = useRef(0);

  const fetchReport = useCallback(async () => {
    const requestId = ++requestIdRef.current;
    setIsLoading(true);
    try {
      const result = await messageHistoryService.recipients({ channel, days });
      if (requestId !== requestIdRef.current) return;
      setReport(result);
      setLoadFailed(false);
    } catch {
      if (requestId !== requestIdRef.current) return;
      setLoadFailed(true);
    } finally {
      if (requestId === requestIdRef.current) setIsLoading(false);
    }
  }, [channel, days]);

  useEffect(() => {
    void fetchReport();
  }, [fetchReport]);

  /** Keeps `tab` and the other two choices; a link to this view carries all of them. */
  const setParam = (name: 'channel' | 'view' | 'days', value: string) => {
    const next = new URLSearchParams(searchParams);
    next.set(name, value);
    setSearchParams(next);
    setOpenRow(null);
  };

  const templateTypes = new Set(templates.map((t) => t.template_type));
  // The report answers for the period it used, which is shorter than the one
  // asked for when the log is not kept that long.
  const shownDays = report?.days ?? days;
  const maxDays = report?.max_days ?? Math.max(days, DEFAULT_DAYS);
  const periodChoices = Array.from(new Set([...PERIOD_CHOICES.filter((d) => d <= maxDays), maxDays, shownDays])).sort(
    (a, b) => a - b
  );

  const needle = search.trim().toLowerCase();
  const matches = (...values: string[]) => !needle || values.some((v) => v.toLowerCase().includes(needle));
  const messages = (report?.messages ?? []).filter((m) => matches(m.label, ...m.recipients.map((r) => r.name)));
  const positions = (report?.positions ?? []).filter((p) => matches(p.name, ...p.holders.map((h) => h.name)));
  const maxMessageTotal = Math.max(0, ...(report?.messages ?? []).map((m) => m.total));
  const maxPositionTotal = Math.max(0, ...(report?.positions ?? []).map((p) => p.total));
  const noun = channel === 'email' ? 'emails' : 'notifications';

  const toggleRow = (id: string) => setOpenRow((current) => (current === id ? null : id));

  const renderMessage = (message: RecipientReportMessage) => {
    const rowId = `message-${message.key}`;
    const isOpen = openRow === rowId;
    const summary = (
      <>
        <span className="min-w-0 flex-1">
          <span className="text-theme-text-primary block font-medium break-words">{message.label}</span>
          <span className="text-theme-text-secondary block text-sm">
            {formatNumber(message.total)} sent
            {!message.sensitive && ` to ${countMembers(message.member_count)}`}
            {message.last_sent_at && `, last on ${formatShortDateTime(message.last_sent_at, tz)}`}
          </span>
          <CountBar value={message.total} max={maxMessageTotal} />
        </span>
      </>
    );
    if (message.sensitive) {
      return (
        <li key={message.key} className="card-secondary p-3">
          <div className="flex items-start gap-3">
            <EyeOff className="text-theme-text-muted mt-1 h-4 w-4 shrink-0" aria-hidden="true" />
            {summary}
          </div>
          <p className="text-theme-text-secondary mt-2 text-sm">
            Recipients are not shown for evaluation, medical screening, leave, waiver and staffing clearance messages.
          </p>
        </li>
      );
    }
    return (
      <li key={message.key} className="card-secondary">
        <button
          type="button"
          className="flex w-full items-start gap-3 p-3 text-left"
          aria-expanded={isOpen}
          aria-controls={`${rowId}-detail`}
          onClick={() => toggleRow(rowId)}
        >
          {isOpen ? (
            <ChevronDown className="mt-1 h-4 w-4 shrink-0" aria-hidden="true" />
          ) : (
            <ChevronRight className="mt-1 h-4 w-4 shrink-0" aria-hidden="true" />
          )}
          {summary}
        </button>
        {isOpen && (
          <div id={`${rowId}-detail`} className="border-theme-surface-border space-y-3 border-t p-3">
            {message.positions.length > 0 && (
              <p className="text-sm">
                <span className="text-theme-text-secondary">Positions that received it: </span>
                {message.positions.map((p) => `${p.name} (${formatNumber(p.count)})`).join(', ')}
              </p>
            )}
            <ul className="divide-theme-surface-border divide-y" aria-label={`Members who received ${message.label}`}>
              {message.recipients.map((recipient) => (
                <li key={recipient.user_id} className="flex flex-wrap items-baseline justify-between gap-x-4 py-2">
                  <span className="min-w-0">
                    <span className="text-theme-text-primary font-medium">{recipient.name}</span>
                    {recipient.positions.length > 0 && (
                      <span className="text-theme-text-secondary text-sm"> · {recipient.positions.join(', ')}</span>
                    )}
                  </span>
                  <span className="text-theme-text-secondary text-sm tabular-nums">
                    {formatNumber(recipient.count)} received
                    {recipient.last_sent_at && `, last ${formatShortDateTime(recipient.last_sent_at, tz)}`}
                  </span>
                </li>
              ))}
            </ul>
            {message.non_member_count > 0 && (
              <p className="text-theme-text-secondary text-sm">
                Not matched to a member: {formatNumber(message.non_member_count)} (applicants, vendors and other outside
                addresses).
              </p>
            )}
            {message.subjects.length > 0 && (
              <div>
                <p className="text-theme-text-primary text-sm font-semibold">Subjects</p>
                <ul className="text-theme-text-secondary mt-1 space-y-1 text-sm">
                  {message.subjects.map((s) => (
                    <li key={s.subject} className="flex justify-between gap-4">
                      <span className="min-w-0 break-words">{s.subject}</span>
                      <span className="shrink-0 tabular-nums">{formatNumber(s.count)}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {message.subjects_hidden && (
              <p className="text-theme-text-secondary text-sm">
                Subject lines are not shown for this notification because they can name a member or quote a record.
              </p>
            )}
            {message.withheld_subject_count > 0 && (
              <p className="text-theme-text-secondary text-sm">
                {message.withheld_subject_count === 1
                  ? '1 subject line is not shown: it belongs to a restricted event or to a message that was not sent to everyone.'
                  : `${formatNumber(message.withheld_subject_count)} subject lines are not shown: they belong to a restricted event or to a message that was not sent to everyone.`}
              </p>
            )}
            <SettingsLinks links={settingsLinksFor(message.key, channel, templateTypes)} />
          </div>
        )}
      </li>
    );
  };

  const renderPosition = (position: RecipientReportPosition) => {
    const rowId = `position-${position.position_id ?? `deleted-${position.name}`}`;
    const isOpen = openRow === rowId;
    const pastHolders = position.members.filter((m) => !m.current);
    return (
      <li key={rowId} className="card-secondary">
        <button
          type="button"
          className="flex w-full items-start gap-3 p-3 text-left"
          aria-expanded={isOpen}
          aria-controls={`${rowId}-detail`}
          onClick={() => toggleRow(rowId)}
        >
          {isOpen ? (
            <ChevronDown className="mt-1 h-4 w-4 shrink-0" aria-hidden="true" />
          ) : (
            <ChevronRight className="mt-1 h-4 w-4 shrink-0" aria-hidden="true" />
          )}
          <span className="min-w-0 flex-1">
            <span className="text-theme-text-primary block font-medium break-words">
              {position.name}
              {position.position_id === null && ' (position deleted)'}
            </span>
            <span className="text-theme-text-secondary block text-sm">
              {position.holders.length > 0
                ? `Held by ${position.holders.map((h) => h.name).join(', ')}`
                : 'Nobody holds it now'}
              {' · '}
              {formatNumber(position.total)} {noun} received
            </span>
            <CountBar value={position.total} max={maxPositionTotal} />
          </span>
        </button>
        {isOpen && (
          <div id={`${rowId}-detail`} className="border-theme-surface-border space-y-3 border-t p-3">
            {position.messages.length === 0 ? (
              <p className="text-theme-text-secondary text-sm">
                Nothing was sent to a holder of this position in the period.
              </p>
            ) : (
              <ul className="divide-theme-surface-border divide-y" aria-label={`Messages received as ${position.name}`}>
                {position.messages.map((message) => (
                  <li key={message.key} className="space-y-1 py-2">
                    <div className="flex flex-wrap items-baseline justify-between gap-x-4">
                      <span className="text-theme-text-primary min-w-0 font-medium break-words">{message.label}</span>
                      <span className="text-theme-text-secondary text-sm tabular-nums">
                        {formatNumber(message.count)} received
                        {message.last_sent_at && `, last ${formatShortDateTime(message.last_sent_at, tz)}`}
                      </span>
                    </div>
                    <SettingsLinks links={settingsLinksFor(message.key, channel, templateTypes)} />
                  </li>
                ))}
              </ul>
            )}
            {pastHolders.length > 0 && (
              <p className="text-theme-text-secondary text-sm">
                Includes {noun} sent to earlier holders while they held it:{' '}
                {pastHolders.map((m) => `${m.name} (${formatNumber(m.count)})`).join(', ')}.
              </p>
            )}
          </div>
        )}
      </li>
    );
  };

  const rows = view === 'message' ? messages : positions;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <div className="segmented-group flex flex-wrap gap-1" role="group" aria-label="Kind of message">
          {CHANNELS.map((c) => (
            <button
              key={c.key}
              type="button"
              className={segmentClass(channel === c.key)}
              aria-pressed={channel === c.key}
              onClick={() => setParam('channel', c.key)}
            >
              {c.label}
            </button>
          ))}
        </div>
        <div className="segmented-group flex flex-wrap gap-1" role="group" aria-label="Group recipients">
          {VIEWS.map((v) => (
            <button
              key={v.key}
              type="button"
              className={segmentClass(view === v.key)}
              aria-pressed={view === v.key}
              onClick={() => setParam('view', v.key)}
            >
              {v.label}
            </button>
          ))}
        </div>
      </div>

      <div className="flex flex-wrap items-end gap-3">
        <div>
          <label htmlFor="recipients-period" className="form-label">
            Period
          </label>
          <select
            id="recipients-period"
            className="form-input w-40"
            value={shownDays}
            onChange={(e) => setParam('days', e.target.value)}
          >
            {periodChoices.map((d) => (
              <option key={d} value={d}>
                Last {d} days
              </option>
            ))}
          </select>
        </div>
        <div className="min-w-56 flex-1">
          <label htmlFor="recipients-search" className="form-label">
            Search
          </label>
          <div className="relative">
            <Search
              className="text-theme-text-muted pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2"
              aria-hidden="true"
            />
            <input
              id="recipients-search"
              type="search"
              className="form-input w-full pl-9"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={view === 'message' ? 'Message or member name' : 'Position or member name'}
            />
          </div>
        </div>
      </div>

      {loadFailed && (
        <LoadFailedNotice message="The recipient report could not be loaded." onRetry={() => void fetchReport()} />
      )}

      {isLoading && !report && (
        <p role="status" className="text-theme-text-secondary flex items-center gap-2 text-sm">
          <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
          Loading recipients
        </p>
      )}

      {report && (
        <>
          <p className="text-theme-text-secondary text-sm" aria-busy={isLoading}>
            <strong className="text-theme-text-primary">
              {formatNumber(report.total)} {noun}
            </strong>{' '}
            reached <strong className="text-theme-text-primary">{countMembers(report.member_count)}</strong> between{' '}
            {formatDate(report.since, tz)} and {formatDate(report.until, tz)}
            {report.non_member_count > 0 &&
              `, and ${formatNumber(report.non_member_count)} went to addresses that are not members`}
            . Counts come from the delivery log, so a message that was not sent in this period is not listed
            {report.max_days < 365 && `, and the log is kept for ${report.max_days} days`}.
          </p>

          {view === 'position' && (
            <p className="alert-info text-sm">
              A position is credited with everything its holder received while holding it, including messages sent to
              them as an ordinary member.
              {report.hidden_count > 0 &&
                ` ${formatNumber(report.hidden_count)} evaluation, medical screening, leave, waiver and staffing clearance ${noun} are left out.`}
            </p>
          )}

          {channel === 'in_app' && (
            <p className="text-theme-text-secondary text-sm">
              Some in-app notifications can be switched off under{' '}
              <Link
                to="/notifications?tab=rules"
                className="text-theme-text-primary font-medium underline hover:no-underline"
              >
                Notification rules
              </Link>
              .
            </p>
          )}

          {report.total === 0 ? (
            <EmptyState
              icon={Users}
              title={`No ${noun} were sent in the last ${report.days} days`}
              description="Choose a longer period to look further back."
            />
          ) : rows.length === 0 ? (
            <p className="text-theme-text-secondary text-sm">Nothing matches the search.</p>
          ) : (
            <ul className="space-y-2" aria-label={view === 'message' ? 'Messages sent' : 'Positions'}>
              {view === 'message' ? messages.map(renderMessage) : positions.map(renderPosition)}
            </ul>
          )}
        </>
      )}
    </div>
  );
};

export default RecipientsPanel;
