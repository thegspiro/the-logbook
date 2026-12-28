/**
 * One member at the counter: who they are, their sizes, what they are waiting
 * on, and everything they hold, with the buttons that change it.
 *
 * Mounted once per member (the page keys it by id), so a slow answer about one
 * member can never land under another's name.
 */

import React, { useCallback, useEffect, useId, useRef, useState } from 'react';
import { Link } from 'react-router';
import { AlertTriangle, CheckCircle2, ClipboardList, Clock, Package, Ruler, Undo2, UserPlus } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { inventoryService } from '../../../services/api';
import type { MemberInventorySummary, UserCheckoutItem, UserInventoryResponse } from '../../../services/eventServices';
import { Avatar, SkeletonRow } from '../../../components/ux';
import { useRanks } from '../../../hooks/useRanks';
import { useTimezone } from '../../../hooks/useTimezone';
import { formatDate } from '../../../utils/dateFormatting';
import type { EquipmentRequestItem, InventoryItem, MemberSizePreferences, ReturnRequestItem } from '../types';
import { GARMENT_FIT_OPTIONS, sizeLabel } from '../types';
import { inventoryWord } from '../utils/inventoryWords';
import { formatLoanDate } from '../utils/loanDate';
import { memberDisplayName } from '../utils/memberSearch';
import { askingFor, DAY_MS, raisedLabel, times } from '../utils/queueLabels';
import { hasList } from '../utils/settleSources';
import { SizePreferencesModal } from './SizePreferencesModal';
import { VariantCapsules } from './VariantCapsules';

interface MemberGearPanelProps {
  member: MemberInventorySummary;
  /** What this member has asked for and offered back, from the header's queues. */
  requests: EquipmentRequestItem[];
  returns: ReturnRequestItem[];
  /** Changes whenever what the member holds may have changed. */
  refreshKey: number;
  onHandOut: () => void;
  /** With a record id, that one item comes ticked. */
  onTakeBack: (recordId?: string) => void;
  headingRef: React.Ref<HTMLHeadingElement>;
}

const loanLine = (loan: UserCheckoutItem, tz: string): string => {
  if (!loan.expected_return_at) return `Borrowed ${formatLoanDate(loan.checked_out_at, tz)} · no return date`;
  const due = formatLoanDate(loan.expected_return_at, tz);
  if (!loan.is_overdue) return `Due ${due}`;
  const days = Math.floor((Date.now() - new Date(loan.expected_return_at).getTime()) / DAY_MS);
  const late = days < 1 ? 'Overdue' : `${days} ${days === 1 ? 'day' : 'days'} overdue`;
  return `${late} · was due ${due}`;
};

const sizeRows = (sizes: MemberSizePreferences): [string, string][] => {
  const fit = GARMENT_FIT_OPTIONS.find((option) => option.value === sizes.garment_fit)?.label ?? '';
  const boot = [sizes.boot_size, sizes.boot_width].filter(Boolean).join(' ');
  return [
    ['Shirt', sizeLabel(sizes.shirt_size)],
    ['Jacket', sizeLabel(sizes.jacket_size)],
    ['Waist', sizes.pant_waist ?? ''],
    ['Inseam', sizes.pant_inseam ?? ''],
    ['Boot', boot],
    ['Glove', sizeLabel(sizes.glove_size)],
    ['Hat', sizeLabel(sizes.hat_size)],
    ['Fit', fit],
  ];
};

const Section: React.FC<{ icon: LucideIcon; title: string; count: number; children: React.ReactNode }> = ({
  icon: Icon,
  title,
  count,
  children,
}) => {
  const titleId = useId();
  if (count === 0) return null;
  return (
    <section aria-labelledby={titleId} className="card overflow-hidden">
      <div className="border-theme-surface-border flex items-center gap-3 border-b px-4 py-3 sm:px-5">
        <Icon className="text-theme-text-muted h-5 w-5" aria-hidden="true" />
        <h3 id={titleId} className="text-theme-text-primary font-semibold">
          {title}
        </h3>
        <span className="bg-theme-surface-secondary text-theme-text-primary rounded-full px-2 py-0.5 text-xs font-bold">
          {count}
        </span>
      </div>
      <ul className="divide-theme-surface-border divide-y">{children}</ul>
    </section>
  );
};

const HeldRow: React.FC<{
  itemId: string;
  name: string;
  late?: boolean;
  action: string;
  onAction: () => void;
  children: React.ReactNode;
}> = ({ itemId, name, late = false, action, onAction, children }) => (
  <li className="flex items-center gap-3 px-4 py-3 sm:px-5">
    <div className="min-w-0 flex-1">
      <Link
        to={`/inventory/items/${itemId}`}
        className="text-theme-text-primary touch:min-h-11 inline-flex items-center text-sm font-semibold wrap-break-word hover:underline"
      >
        {name}
      </Link>
      <div
        className={`flex flex-wrap items-center gap-x-3 gap-y-1 text-xs ${
          late ? 'font-semibold text-red-800 dark:text-red-200' : 'text-theme-text-muted'
        }`}
      >
        {children}
      </div>
    </div>
    <button
      type="button"
      className="btn-secondary touch:min-h-11 min-h-[36px] shrink-0 text-sm font-semibold"
      aria-label={`${action}: ${name}`}
      onClick={onAction}
    >
      {action}
    </button>
  </li>
);

const WaitingRow: React.FC<{ what: string; when: string; href: string }> = ({ what, when, href }) => (
  <li className="flex items-center gap-3 px-4 py-3 sm:px-5">
    <div className="min-w-0 flex-1">
      <p className="text-theme-text-primary text-sm font-semibold wrap-break-word">{what}</p>
      <p className="text-theme-text-muted text-xs">{when}</p>
    </div>
    <Link
      to={href}
      className="btn-secondary touch:min-h-11 min-h-[36px] shrink-0 text-sm font-semibold"
      aria-label={`Review: ${what}`}
    >
      Review
    </Link>
  </li>
);

export const MemberGearPanel: React.FC<MemberGearPanelProps> = ({
  member,
  requests,
  returns,
  refreshKey,
  onHandOut,
  onTakeBack,
  headingRef,
}) => {
  const tz = useTimezone();
  const { formatRank } = useRanks(false);
  const name = memberDisplayName(member);
  const userId = member.user_id;

  const [held, setHeld] = useState<UserInventoryResponse | null>(null);
  const [heldFailed, setHeldFailed] = useState(false);
  // Undefined until known; null is an answer: this member has saved none.
  const [sizes, setSizes] = useState<MemberSizePreferences | null | undefined>(undefined);
  const [sizesFailed, setSizesFailed] = useState(false);
  const [editingSizes, setEditingSizes] = useState(false);
  const heldRun = useRef(0);
  const sizesRun = useRef(0);

  const loadHeld = useCallback(async () => {
    const run = ++heldRun.current;
    try {
      const answer = await inventoryService.getUserInventory(userId);
      if (run !== heldRun.current) return;
      // A proxy's page served as a 200 is a failed load, not a member with no gear.
      if (!['permanent_assignments', 'active_checkouts', 'issued_items'].every((key) => hasList(answer, key))) {
        throw new Error('The gear response is missing a list');
      }
      setHeld(answer);
      setHeldFailed(false);
    } catch {
      // The old rows go too: they may include something just taken back.
      if (run !== heldRun.current) return;
      setHeld(null);
      setHeldFailed(true);
    }
  }, [userId]);

  const loadSizes = useCallback(async () => {
    const run = ++sizesRun.current;
    try {
      const answer = await inventoryService.getMemberSizePreferences(userId);
      if (run !== sizesRun.current) return;
      setSizes(answer);
      setSizesFailed(false);
    } catch {
      if (run === sizesRun.current) setSizesFailed(true);
    }
  }, [userId]);

  useEffect(() => {
    void loadHeld();
    // refreshKey is a deliberate re-run trigger, not a value loadHeld reads.
  }, [loadHeld, refreshKey]);
  useEffect(() => {
    void loadSizes();
  }, [loadSizes]);

  const identity = [
    formatRank(member.rank),
    member.membership_number ? `#${member.membership_number}` : member.username,
    member.station,
  ].filter(Boolean);
  const savedSizes = sizes ? sizeRows(sizes).filter(([, value]) => value !== '') : [];
  const holdsNothing =
    held !== null && held.permanent_assignments.length + held.active_checkouts.length + held.issued_items.length === 0;

  return (
    <div className="space-y-5">
      <section className="card p-4 sm:p-5" aria-label={name}>
        <div className="flex flex-wrap items-center gap-3">
          <span aria-hidden="true">
            <Avatar firstName={member.first_name} preferredName={member.preferred_name} lastName={member.last_name} />
          </span>
          <div className="min-w-0 flex-1 basis-40">
            <h2 ref={headingRef} tabIndex={-1} className="text-theme-text-primary text-lg font-bold wrap-break-word">
              <Link to={`/members/${userId}`} className="touch:min-h-11 inline-flex items-center hover:underline">
                {name}
              </Link>
            </h2>
            <p className="text-theme-text-muted text-sm">{identity.join(' · ')}</p>
          </div>
          <div className="grid grid-cols-2 gap-2 max-sm:w-full sm:flex">
            <button
              type="button"
              className="btn-secondary btn-md flex items-center justify-center gap-2"
              aria-label={`Hand out gear to ${name}`}
              onClick={onHandOut}
            >
              <UserPlus className="h-4 w-4" aria-hidden="true" />
              Hand out
            </button>
            <button
              type="button"
              className="btn-secondary btn-md flex items-center justify-center gap-2"
              aria-label={`Take back gear from ${name}`}
              onClick={() => onTakeBack()}
            >
              <Undo2 className="h-4 w-4" aria-hidden="true" />
              Take back
            </button>
          </div>
        </div>

        <div className="border-theme-surface-border mt-4 flex flex-wrap items-center gap-x-4 gap-y-3 border-t pt-4">
          <div className="min-w-0 flex-1 basis-60">
            {sizesFailed ? (
              <p className="text-theme-text-muted text-sm">
                Sizes did not load.{' '}
                <button
                  type="button"
                  className="touch:min-h-11 touch:min-w-11 font-semibold underline"
                  onClick={() => void loadSizes()}
                >
                  Try again
                </button>
              </p>
            ) : sizes === undefined ? (
              <p className="text-theme-text-muted text-sm">Loading sizes...</p>
            ) : savedSizes.length === 0 ? (
              <p className="text-theme-text-muted text-sm">No sizes saved yet.</p>
            ) : (
              <dl className="grid grid-cols-3 gap-3 text-sm sm:grid-cols-[repeat(auto-fit,minmax(4rem,1fr))]">
                {savedSizes.map(([label, value]) => (
                  <div key={label}>
                    <dt className="text-theme-text-muted text-xs">{label}</dt>
                    <dd className="text-theme-text-primary font-semibold wrap-break-word">{value}</dd>
                  </div>
                ))}
              </dl>
            )}
          </div>
          <button
            type="button"
            className="btn-secondary touch:min-h-11 flex min-h-[36px] items-center gap-2 text-sm font-semibold"
            aria-label={`Edit sizes for ${name}`}
            onClick={() => setEditingSizes(true)}
          >
            <Ruler className="h-4 w-4" aria-hidden="true" />
            Edit sizes
          </button>
        </div>
      </section>

      <Section icon={ClipboardList} title="Waiting for you" count={requests.length + returns.length}>
        {requests.map((request) => (
          <WaitingRow
            key={request.id}
            what={askingFor(request)}
            when={raisedLabel(request.created_at, 'Asked', 'Awaiting review', tz)}
            href={`/inventory/admin/requests?request=${request.id}`}
          />
        ))}
        {returns.map((request) => (
          <WaitingRow
            key={request.id}
            what={`Bringing back ${times(request.quantity_returning, request.item_name)}`}
            when={raisedLabel(request.created_at, 'Told you', 'Awaiting review', tz)}
            href={`/inventory/admin/returns?request=${request.id}`}
          />
        ))}
      </Section>

      {heldFailed ? (
        <div className="alert-danger flex items-center gap-2 text-sm" role="alert">
          <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span className="flex-1">What {name} holds did not load.</span>
          <button
            type="button"
            className="touch:min-h-11 touch:min-w-11 font-semibold underline"
            onClick={() => void loadHeld()}
          >
            Retry
          </button>
        </div>
      ) : held === null ? (
        <div className="card p-5" role="status" aria-label={`Loading what ${name} holds`}>
          <SkeletonRow />
          <SkeletonRow />
        </div>
      ) : holdsNothing ? (
        <div className="card text-theme-text-muted p-5 text-sm">{name} holds no gear.</div>
      ) : (
        <>
          <Section icon={Clock} title="On loan" count={held.active_checkouts.length}>
            {held.active_checkouts.map((loan) => (
              <HeldRow
                key={loan.checkout_id}
                itemId={loan.item_id}
                name={loan.item_name}
                late={loan.is_overdue}
                action="Check in"
                onAction={() => onTakeBack(loan.checkout_id)}
              >
                <span>{loanLine(loan, tz)}</span>
              </HeldRow>
            ))}
          </Section>
          <Section icon={CheckCircle2} title="Assigned to keep" count={held.permanent_assignments.length}>
            {held.permanent_assignments.map((item) => (
              <HeldRow
                key={item.assignment_id}
                itemId={item.item_id}
                name={item.item_name}
                action="Return"
                onAction={() => onTakeBack(item.assignment_id)}
              >
                <span>Since {formatDate(item.assigned_date, tz)}</span>
                <span>{inventoryWord(item.condition)}</span>
                {item.serial_number && <span className="font-mono break-all">SN: {item.serial_number}</span>}
                {item.asset_tag && <span className="font-mono break-all">AT: {item.asset_tag}</span>}
              </HeldRow>
            ))}
          </Section>
          <Section icon={Package} title="Issued from stock" count={held.issued_items.length}>
            {held.issued_items.map((item) => (
              <HeldRow
                key={item.issuance_id}
                itemId={item.item_id}
                name={item.item_name}
                action="Return"
                onAction={() => onTakeBack(item.issuance_id)}
              >
                <span>Qty: {item.quantity_issued}</span>
                <VariantCapsules item={{ size: item.size } as InventoryItem} />
                <span>Since {formatDate(item.issued_at, tz)}</span>
              </HeldRow>
            ))}
          </Section>
        </>
      )}

      <SizePreferencesModal
        isOpen={editingSizes}
        onClose={() => {
          setEditingSizes(false);
          void loadSizes();
        }}
        userId={userId}
        memberName={name}
      />
    </div>
  );
};

export default MemberGearPanel;
