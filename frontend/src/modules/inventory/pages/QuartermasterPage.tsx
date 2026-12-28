/**
 * The Quartermaster's Desk: find the member at the counter, and see who is
 * waiting for gear or due to bring it back.
 *
 * Each list shows its first few rows and the department's whole count, with a
 * link to the page that has the rest. The lists come from the layout, so the
 * header's badges and these rows are one answer.
 */

import React, { useId, useState } from 'react';
import { Link } from 'react-router';
import {
  AlertTriangle,
  ClipboardList,
  PackageMinus,
  ScanLine,
  Search,
  Undo2,
  Upload,
  UserMinus,
  UserPlus,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { MemberIdScannerModal } from '../../../components/MemberIdScannerModal';
import { SkeletonRow } from '../../../components/ux';
import { useTimezone } from '../../../hooks/useTimezone';
import type { EquipmentRequestItem } from '../types';
import { sizeLabel } from '../types';
import { useQuartermasterShell } from '../components/quartermasterShell';
import type { CounterMember } from '../components/quartermasterShell';
import { formatLoanDate } from '../utils/loanDate';
import { holdingsSummary, memberDisplayName, searchMembers } from '../utils/memberSearch';
import { deadlineLabel, raisedLabel } from '../utils/queueLabels';

const ROWS_PER_PANEL = 5;
const MATCHES_SHOWN = 6;

interface DeskRow {
  key: string;
  who: string;
  what: string;
  when: string;
  late?: boolean;
  action: string;
  href: string;
}

const times = (quantity: number, name: string) => (quantity > 1 ? `${quantity} × ${name}` : name);

const askingFor = (request: EquipmentRequestItem): string => {
  const verb = request.requested_duration === 'temporary' ? 'Wants to borrow' : 'Wants';
  const size = request.requested_size ? `, size ${sizeLabel(request.requested_size)}` : '';
  return `${verb} ${times(request.quantity, request.item_name)}${size}`;
};

/** High priority first, then whoever has waited longest: the panel shows only the top few. */
const byUrgency = (a: EquipmentRequestItem, b: EquipmentRequestItem): number =>
  Number(b.priority === 'high') - Number(a.priority === 'high') ||
  (a.created_at ?? '').localeCompare(b.created_at ?? '');

const isPast = (value: string | undefined): boolean => Boolean(value) && new Date(value ?? '').getTime() < Date.now();

const Panel: React.FC<{
  icon: LucideIcon;
  title: string;
  total: number;
  rows: DeskRow[];
  empty: string;
  /** What the count covers failed to load, so neither a zero nor "nothing waiting" may be said. */
  incomplete: boolean;
  links?: { label: string; to: string }[];
}> = ({ icon: Icon, title, total, rows, empty, incomplete, links = [] }) => {
  const titleId = useId();
  return (
    <section aria-labelledby={titleId} className="card overflow-hidden">
      <div className="border-theme-surface-border flex flex-wrap items-center gap-x-3 gap-y-1 border-b px-4 py-3 sm:px-5">
        <Icon className="text-theme-text-muted h-5 w-5" aria-hidden="true" />
        <h2 id={titleId} className="text-theme-text-primary font-semibold">
          {title}
        </h2>
        {!incomplete && (
          <span className="bg-theme-surface-secondary text-theme-text-primary rounded-full px-2 py-0.5 text-xs font-bold">
            {total}
          </span>
        )}
        <span className="ml-auto flex flex-wrap gap-x-4">
          {links.map((link) => (
            <Link
              key={link.to}
              to={link.to}
              className="text-theme-text-primary touch:min-h-11 inline-flex items-center text-sm underline"
            >
              {link.label}
            </Link>
          ))}
        </span>
      </div>
      {rows.length === 0 ? (
        <p className="text-theme-text-muted px-4 py-5 text-sm sm:px-5">
          {incomplete ? 'This list did not load.' : empty}
        </p>
      ) : (
        <ul className="divide-theme-surface-border divide-y">
          {rows.map((row) => (
            <li key={row.key} className="flex items-center gap-3 px-4 py-3 sm:px-5">
              <div className="min-w-0 flex-1">
                <p className="text-theme-text-primary text-sm font-semibold wrap-break-word">{row.who}</p>
                <p className="text-theme-text-secondary text-sm wrap-break-word">{row.what}</p>
                <p
                  className={
                    row.late ? 'text-xs font-semibold text-red-800 dark:text-red-200' : 'text-theme-text-muted text-xs'
                  }
                >
                  {row.when}
                </p>
              </div>
              <Link
                to={row.href}
                className="btn-secondary min-h-[36px] shrink-0 text-sm font-semibold"
                aria-label={`${row.action}: ${row.who}, ${row.what}`}
              >
                {row.action}
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
};

export const QuartermasterPage: React.FC = () => {
  const shell = useQuartermasterShell();
  const tz = useTimezone();
  const [search, setSearch] = useState('');
  const [scannerOpen, setScannerOpen] = useState(false);
  const [scanned, setScanned] = useState<CounterMember | null>(null);
  const resultsId = useId();
  if (!shell) return null;

  const { data, handOut, takeBack, chooseTakeBack } = shell;
  const { requests, returns, overdueLoans, clearances, writeOffs } = data.queues;
  const failed = new Set(data.failedSources);

  const searching = scanned !== null || search.trim() !== '';
  const found = scanned
    ? data.members.filter((member) => member.user_id === scanned.userId)
    : searching
      ? searchMembers(data.members, search)
      : [];
  const matches: (CounterMember & { identifier: string; holds: string })[] = found.map((member) => ({
    userId: member.user_id,
    memberName: memberDisplayName(member),
    // Two members can share a name, and these rows hand gear to an account.
    identifier: member.membership_number ? `#${member.membership_number}` : member.username,
    holds: holdingsSummary(member) || 'Holds nothing',
  }));
  // A scanned card names its member even when the roster failed to load or
  // leaves them out, as it does an inactive one.
  if (scanned && matches.length === 0) matches.push({ ...scanned, identifier: '', holds: '' });
  const nameOf = (member: (typeof matches)[number]) =>
    [member.memberName, member.identifier].filter(Boolean).join(', ');
  const shown = matches.slice(0, MATCHES_SHOWN);

  const askingRows: DeskRow[] = [...requests.items]
    .sort(byUrgency)
    .slice(0, ROWS_PER_PANEL)
    .map((request) => ({
      key: request.id,
      who: request.requester_name ?? 'Member',
      what: askingFor(request),
      when: `${request.priority === 'high' ? 'High priority · ' : ''}${raisedLabel(request.created_at, 'Asked', 'Awaiting review', tz)}`,
      action: 'Review',
      href: `/inventory/admin/requests?request=${request.id}`,
    }));

  const comingBackRows: DeskRow[] = [
    ...overdueLoans.items.map((loan) => ({
      key: `loan-${loan.checkout_id}`,
      who: loan.user_name ?? 'Member',
      what: loan.item_name,
      when: deadlineLabel(
        loan.expected_return_at,
        raisedLabel(loan.checked_out_at, 'Loaned', 'Overdue', tz),
        tz,
        formatLoanDate
      ),
      late: true,
      action: 'Check in',
      href: `/inventory/checkouts?checkout=${loan.checkout_id}`,
    })),
    ...returns.items.map((request) => ({
      key: `return-${request.id}`,
      who: request.requester_name ?? 'Member',
      what: `Bringing back ${times(request.quantity_returning, request.item_name)}`,
      when: raisedLabel(request.created_at, 'Told you', 'Awaiting review', tz),
      action: 'Review',
      href: `/inventory/admin/returns?request=${request.id}`,
    })),
  ].slice(0, ROWS_PER_PANEL);

  // Every one: there is no list page for clearances to link to.
  const leavingRows: DeskRow[] = clearances.items.map((clearance) => ({
    key: clearance.id,
    who: clearance.member_name || 'A departed member',
    what: `${clearance.items_outstanding} ${clearance.items_outstanding === 1 ? 'item' : 'items'} still to return`,
    when: deadlineLabel(
      clearance.return_deadline,
      raisedLabel(clearance.initiated_at, 'Opened', 'In progress', tz),
      tz
    ),
    late: isPast(clearance.return_deadline),
    action: 'Open clearance',
    href: `/inventory/admin/clearances/${clearance.id}`,
  }));

  const lossRows: DeskRow[] = writeOffs.items.slice(0, ROWS_PER_PANEL).map((request) => ({
    key: request.id,
    who: request.requester_name ?? 'Member',
    what: `Write off ${request.item_name}`,
    when: raisedLabel(request.created_at, 'Filed', 'Awaiting review', tz),
    action: 'Review',
    href: `/inventory/admin/write-offs?request=${request.id}`,
  }));

  return (
    <div className="space-y-6 py-6">
      <section aria-labelledby={`${resultsId}-title`} className="card p-4 sm:p-5">
        <h2 id={`${resultsId}-title`} className="text-theme-text-primary mb-2 font-semibold">
          Who is at the counter?
        </h2>
        <div className="flex flex-col gap-3 sm:flex-row">
          <div className="relative flex-1">
            <Search
              className="text-theme-text-muted absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2"
              aria-hidden="true"
            />
            <input
              type="search"
              value={scanned ? scanned.memberName : search}
              onChange={(event) => {
                setScanned(null);
                setSearch(event.target.value);
              }}
              placeholder="Member name or number"
              aria-label="Find a member by name or number"
              autoComplete="off"
              className="form-input pl-9"
            />
          </div>
          <div className="grid grid-cols-2 gap-3 sm:flex">
            <button
              type="button"
              onClick={() => setScannerOpen(true)}
              className="btn-secondary btn-md flex items-center justify-center gap-2"
            >
              <ScanLine className="h-4 w-4" aria-hidden="true" />
              Scan ID card
            </button>
            <button
              type="button"
              onClick={chooseTakeBack}
              className="btn-secondary btn-md flex items-center justify-center gap-2"
            >
              <Upload className="h-4 w-4" aria-hidden="true" />
              Take back gear
            </button>
          </div>
        </div>

        <p role="status" className={searching && !data.loading ? 'text-theme-text-muted mt-3 text-sm' : 'sr-only'}>
          {!searching
            ? ''
            : data.loading
              ? 'Loading members'
              : failed.has('members') && !scanned
                ? 'The member list did not load.'
                : matches.length === 0
                  ? 'No member matches that.'
                  : matches.length > shown.length
                    ? `Showing ${shown.length} of ${matches.length} members. Type more of the name to narrow it.`
                    : `${matches.length} ${matches.length === 1 ? 'member' : 'members'} found`}
        </p>
        {shown.length > 0 && (
          <ul aria-label="Matching members" className="divide-theme-surface-border mt-1 divide-y">
            {shown.map((member) => (
              <li key={member.userId} className="flex flex-wrap items-center gap-3 py-3">
                <div className="min-w-0 flex-1 basis-48">
                  <Link
                    to={`/inventory/admin/members?user=${member.userId}`}
                    className="text-theme-text-primary touch:min-h-11 inline-flex items-center text-sm font-semibold wrap-break-word underline"
                  >
                    {member.memberName}
                  </Link>
                  {(member.identifier || member.holds) && (
                    <p className="text-theme-text-muted text-xs">
                      {[member.identifier, member.holds].filter(Boolean).join(' · ')}
                    </p>
                  )}
                </div>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => handOut(member)}
                    aria-label={`Hand out gear to ${nameOf(member)}`}
                    className="btn-secondary flex min-h-[36px] items-center gap-2 text-sm font-semibold"
                  >
                    <UserPlus className="h-4 w-4" aria-hidden="true" />
                    Hand out
                  </button>
                  <button
                    type="button"
                    onClick={() => takeBack(member)}
                    aria-label={`Take back gear from ${nameOf(member)}`}
                    className="btn-secondary flex min-h-[36px] items-center gap-2 text-sm font-semibold"
                  >
                    <Undo2 className="h-4 w-4" aria-hidden="true" />
                    Take back
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      {data.failedSources.length > 0 && (
        <div className="alert-warning flex items-center gap-2 text-sm" role="alert">
          <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span className="flex-1">
            Some of this page did not load ({data.failedSources.join(', ')}), so more may be waiting than it shows.
          </span>
          <button
            type="button"
            className="touch:min-h-11 touch:min-w-11 font-semibold underline"
            onClick={() => void data.reload()}
          >
            Retry
          </button>
        </div>
      )}

      {data.loading ? (
        <div className="card p-5" role="status" aria-label="Loading who is waiting">
          <SkeletonRow />
          <SkeletonRow />
          <SkeletonRow />
        </div>
      ) : (
        <>
          <div className="grid items-start gap-6 lg:grid-cols-2">
            <Panel
              icon={ClipboardList}
              title="Asking for gear"
              total={requests.total}
              rows={askingRows}
              empty="Nobody is waiting for gear."
              incomplete={failed.has('gear requests')}
              links={[{ label: 'All requests', to: '/inventory/admin/requests' }]}
            />
            <Panel
              icon={Upload}
              title="Coming back"
              total={overdueLoans.total + returns.total}
              rows={comingBackRows}
              empty="Nothing is overdue, and nobody has gear to bring back."
              incomplete={failed.has('temporary loans') || failed.has('returns')}
              links={[
                { label: 'All loans', to: '/inventory/checkouts' },
                { label: 'All returns', to: '/inventory/admin/returns' },
              ]}
            />
          </div>
          {leavingRows.length > 0 && (
            <Panel
              icon={UserMinus}
              title="Leaving the department"
              total={clearances.total}
              rows={leavingRows}
              empty=""
              incomplete={false}
            />
          )}
          {lossRows.length > 0 && (
            <Panel
              icon={PackageMinus}
              title="Losses to decide"
              total={writeOffs.total}
              rows={lossRows}
              empty=""
              incomplete={false}
              links={[{ label: 'All write-offs', to: '/inventory/admin/write-offs' }]}
            />
          )}
        </>
      )}

      <MemberIdScannerModal
        isOpen={scannerOpen}
        onClose={() => setScannerOpen(false)}
        onMemberIdentified={(member) => {
          setScannerOpen(false);
          setSearch('');
          setScanned(member);
        }}
      />
    </div>
  );
};

export default QuartermasterPage;
