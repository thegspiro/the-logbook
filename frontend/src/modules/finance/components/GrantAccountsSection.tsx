/**
 * Grant accounts, on Finance's QuickBooks settings: the QuickBooks account
 * each grant line's payments post to, the account they are paid from, and the
 * functional class they are reported under. The export's refusal for a grant
 * line without its accounts sends the Treasurer here by this section's name.
 *
 * The list (`GET /finance/grant-accounts`) carries names and accounts only: a
 * treasurer may hold finance.manage and no fundraising permission, so no
 * amounts or funder are shown. Grant lines are not part of the export
 * readiness report, so the "Missing account" badge reads the list itself.
 *
 * "Record outside spending" files a hand-entered expenditure on a line, for a
 * payment made outside Finance (a county purchase, a funder paying a vendor
 * directly). It goes through the grants endpoint, which takes finance.manage
 * for a hand entry; an overspend is recorded and reported, never refused
 * (GF-7).
 */

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AlertTriangle, Pencil, Receipt } from 'lucide-react';
import toast from 'react-hot-toast';
import { Modal } from '@/components/Modal';
import { EmptyState } from '@/components/ux/EmptyState';
import { FormField } from '@/components/ux/FormField';
import { useDiscardGuard } from '@/hooks/useDiscardGuard';
import { useTimezone } from '@/hooks/useTimezone';
import { useAuthStore } from '@/stores/authStore';
import { getTodayLocalDate } from '@/utils/dateFormatting';
import { getErrorMessage } from '@/utils/errorHandling';
import { blankToNull } from '@/utils/formValues';
import type { ServerFieldSpec } from '@/utils/serverFieldErrors';
import { grantsService } from '@/modules/grants-fundraising/services/api';
import { BUDGET_ITEM_CATEGORY_LABELS, type BudgetItemCategory } from '@/modules/grants-fundraising/types';
import { grantAccountsService } from '../services/api';
import type { FunctionalClass, GrantAccountsGrant, GrantAccountsLine, GrantLinePostingPayload } from '../types';
import { firstErrorField, refusalsOnFields, updateExceptRefused, useDialogFieldErrors } from '../utils/fieldRefusals';
import { FunctionalClassControl } from './FunctionalClassControl';

const HEADER_CELL = 'text-theme-text-secondary px-4 py-3 text-left text-xs font-medium tracking-wider uppercase';
const CELL = 'text-theme-text-primary px-4 py-3 text-sm';
const MISSING_BADGE = 'bg-amber-100 text-amber-800 dark:bg-amber-500/20 dark:text-amber-300';

/** `GrantBudgetItemPostingUpdate` (schemas/grant.py): both `max_length=200`. */
const MAX_ACCOUNT = 200;
/**
 * `GrantExpenditureCreate` (schemas/grant.py): `le=MAX_AMOUNT`, and the
 * description, vendor and invoice `max_length`s. Checked here only to name the
 * limit under the field; the backend refuses the same values.
 */
const MAX_AMOUNT = 100_000_000;
const MAX_DESCRIPTION = 500;
const MAX_VENDOR = 255;
const MAX_INVOICE = 100;

const isBudgetItemCategory = (category: string): category is BudgetItemCategory =>
  Object.prototype.hasOwnProperty.call(BUDGET_ITEM_CATEGORY_LABELS, category);

const categoryLabel = (category: string): string =>
  isBudgetItemCategory(category) ? BUDGET_ITEM_CATEGORY_LABELS[category] : category;

const isMissingAccount = (line: GrantAccountsLine) => !line.qbAccountName || !line.qbOffsetAccountName;

interface LineRow {
  grant: GrantAccountsGrant;
  line: GrantAccountsLine;
}

// =============================================================================
// Edit accounts
// =============================================================================

type AccountField = 'account' | 'offset';

const ACCOUNT_FIELDS: Record<AccountField, ServerFieldSpec> = {
  account: { label: 'Posts to', maxLength: MAX_ACCOUNT, api: ['qb_account_name', 'qbAccountName'] },
  offset: { label: 'Paid from', maxLength: MAX_ACCOUNT, api: ['qb_offset_account_name', 'qbOffsetAccountName'] },
};
const ACCOUNT_ORDER = Object.keys(ACCOUNT_FIELDS) as AccountField[];
const ACCOUNT_IDS: Record<AccountField, string> = {
  account: 'grant-line-account',
  offset: 'grant-line-offset',
};
const ACCOUNT_KEYS: Partial<Record<AccountField, readonly (keyof GrantLinePostingPayload)[]>> = {
  account: ['qbAccountName'],
  offset: ['qbOffsetAccountName'],
};

interface EditAccountsDialogProps {
  line: GrantAccountsLine;
  grantTitle: string;
  onClose: () => void;
  onSaved: (line: GrantAccountsLine) => void;
}

/**
 * Also opened from a line on the grant's own Budget tab, so both screens write
 * a line's accounts through the one endpoint and the one set of checks.
 */
export const EditAccountsDialog: React.FC<EditAccountsDialogProps> = ({ line, grantTitle, onClose, onSaved }) => {
  const [account, setAccount] = useState(line.qbAccountName ?? '');
  const [offset, setOffset] = useState(line.qbOffsetAccountName ?? '');
  const [saving, setSaving] = useState(false);
  const { errors, setErrors, clearError } = useDialogFieldErrors<AccountField>();
  const initial = useRef({ account, offset });
  const isDirty = account !== initial.current.account || offset !== initial.current.offset;
  const requestClose = useDiscardGuard({ isDirty, onClose });

  const flag = (next: Partial<Record<AccountField, string>>) => {
    setErrors(next);
    const first = firstErrorField(next, ACCOUNT_ORDER);
    if (first) document.getElementById(ACCOUNT_IDS[first])?.focus();
    return first === undefined;
  };

  const save = async () => {
    setSaving(true);
    try {
      // Both fields the form owns go on every save, a blank as null so a
      // cleared account is cleared (CLAUDE.md pitfall #1). The class is set
      // from its own control in the row, so it is left out (omitted = kept).
      // Owner rule (2026-11-05) for a single-save edit: a refused name is not
      // written, the other saves, and the field stays flagged.
      const payload: GrantLinePostingPayload = {
        qbAccountName: blankToNull(account),
        qbOffsetAccountName: blankToNull(offset),
      };
      const { saved, refused } = await updateExceptRefused(
        (body: GrantLinePostingPayload) => grantAccountsService.updatePosting(line.id, body),
        payload,
        ACCOUNT_FIELDS,
        ACCOUNT_KEYS
      );
      onSaved(saved);
      const first = firstErrorField(refused, ACCOUNT_ORDER);
      if (first) {
        flag(refused);
        toast.error(
          `Accounts saved, except ${ACCOUNT_FIELDS[first].label.toLowerCase()}: ${refused[first] ?? ''} Fix it and save again.`
        );
        return;
      }
      toast.success('Grant line accounts saved');
      onClose();
    } catch (err: unknown) {
      toast.error(getErrorMessage(err, 'Could not save the grant line accounts'));
    } finally {
      setSaving(false);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const tooLong: Partial<Record<AccountField, string>> = {};
    if (account.trim().length > MAX_ACCOUNT)
      tooLong.account = `Keep the account name to ${String(MAX_ACCOUNT)} characters.`;
    if (offset.trim().length > MAX_ACCOUNT)
      tooLong.offset = `Keep the account name to ${String(MAX_ACCOUNT)} characters.`;
    if (!flag(tooLong)) return;
    void save();
  };

  return (
    <Modal
      isOpen
      onClose={requestClose}
      title={`Accounts for ${line.name}`}
      titleId="grant-line-accounts-title"
      onSubmit={handleSubmit}
      noValidate
      footer={
        <>
          <button type="submit" disabled={saving} className="btn-primary">
            Save accounts
          </button>
          <button type="button" onClick={requestClose} className="btn-secondary">
            Cancel
          </button>
        </>
      }
    >
      <div className="space-y-4">
        <p className="text-theme-text-secondary text-sm">{grantTitle}</p>
        <FormField
          id={ACCOUNT_IDS.account}
          label="Posts to"
          error={errors.account}
          hint="The QuickBooks account payments charged to this grant line post to, exactly as named in your chart of accounts; a subaccount as Parent:Child."
          maxLength={MAX_ACCOUNT}
          count={account.length}
        >
          {(field) => (
            <input
              {...field}
              type="text"
              className="form-input"
              placeholder="e.g. Grant Expense:Equipment"
              value={account}
              onChange={(e) => {
                setAccount(e.target.value);
                clearError('account');
              }}
            />
          )}
        </FormField>
        <FormField
          id={ACCOUNT_IDS.offset}
          label="Paid from"
          error={errors.offset}
          hint="The bank or credit card account these payments come out of. An export carrying a payment from this line is refused until both accounts are set."
          maxLength={MAX_ACCOUNT}
          count={offset.length}
        >
          {(field) => (
            <input
              {...field}
              type="text"
              className="form-input"
              placeholder="e.g. Operating Checking"
              value={offset}
              onChange={(e) => {
                setOffset(e.target.value);
                clearError('offset');
              }}
            />
          )}
        </FormField>
      </div>
    </Modal>
  );
};

// =============================================================================
// Record outside spending
// =============================================================================

type SpendField = 'expenditureDate' | 'amount' | 'description' | 'vendor' | 'invoiceNumber';

/** The grants schemas report a 422 under the camelCase alias; the mapper reads both spellings. */
const SPEND_FIELDS: Record<SpendField, ServerFieldSpec> = {
  expenditureDate: { label: 'Date', api: ['expenditure_date', 'expenditureDate'] },
  amount: { label: 'Amount' },
  description: { label: 'Description', maxLength: MAX_DESCRIPTION },
  vendor: { label: 'Vendor', maxLength: MAX_VENDOR },
  invoiceNumber: { label: 'Invoice number', maxLength: MAX_INVOICE, api: ['invoice_number', 'invoiceNumber'] },
};
const SPEND_ORDER = Object.keys(SPEND_FIELDS) as SpendField[];
const SPEND_IDS: Record<SpendField, string> = {
  expenditureDate: 'grant-spend-date',
  amount: 'grant-spend-amount',
  description: 'grant-spend-description',
  vendor: 'grant-spend-vendor',
  invoiceNumber: 'grant-spend-invoice',
};

interface RecordSpendingDialogProps {
  row: LineRow;
  onClose: () => void;
}

const RecordSpendingDialog: React.FC<RecordSpendingDialogProps> = ({ row, onClose }) => {
  const tz = useTimezone();
  const { grant, line } = row;
  const [expenditureDate, setExpenditureDate] = useState(() => getTodayLocalDate(tz));
  const [amount, setAmount] = useState('');
  const [description, setDescription] = useState('');
  const [vendor, setVendor] = useState('');
  const [invoiceNumber, setInvoiceNumber] = useState('');
  const [saving, setSaving] = useState(false);
  const { errors, setErrors, clearError } = useDialogFieldErrors<SpendField>();
  const isDirty = amount !== '' || description !== '' || vendor !== '' || invoiceNumber !== '';
  const requestClose = useDiscardGuard({ isDirty, onClose });

  const flag = (next: Partial<Record<SpendField, string>>) => {
    setErrors(next);
    const first = firstErrorField(next, SPEND_ORDER);
    if (first) document.getElementById(SPEND_IDS[first])?.focus();
    return first === undefined;
  };

  const validate = (): boolean => {
    const next: Partial<Record<SpendField, string>> = {};
    if (!expenditureDate) next.expenditureDate = 'Enter the date it was paid.';
    const parsed = Number(amount);
    if (amount.trim() === '') next.amount = 'Enter the amount spent.';
    // `ge=0`: zero is accepted by the API, a negative is not.
    else if (!Number.isFinite(parsed) || parsed < 0) next.amount = 'Enter an amount of zero or more.';
    else if (parsed > MAX_AMOUNT) next.amount = 'Keep the amount to $100,000,000 or less.';
    if (!description.trim()) next.description = 'Describe what was bought.';
    return flag(next);
  };

  const save = async () => {
    setSaving(true);
    try {
      // A create: a blank optional field is left out rather than sent empty
      // (CLAUDE.md pitfall #1).
      const vendorValue = vendor.trim() || undefined;
      const invoiceValue = invoiceNumber.trim() || undefined;
      const recorded = await grantsService.createExpenditure(grant.grantId, {
        budgetItemId: line.id,
        expenditureDate,
        amount: Number(amount),
        description: description.trim(),
        ...(vendorValue ? { vendor: vendorValue } : {}),
        ...(invoiceValue ? { invoiceNumber: invoiceValue } : {}),
      });
      toast.success(`Spending recorded on ${line.name}`);
      // GF-7: an overspend is recorded anyway and reported, not refused.
      for (const warning of recorded.warnings ?? []) {
        toast(warning, { icon: '⚠️', duration: 8000 });
      }
      onClose();
    } catch (err: unknown) {
      const mapped = refusalsOnFields(err, SPEND_FIELDS);
      if (mapped) {
        flag(mapped.fieldErrors);
        if (mapped.unmatched.length > 0) toast.error(mapped.unmatched.join(' '));
        return;
      }
      toast.error(getErrorMessage(err, 'Could not record the spending'));
    } finally {
      setSaving(false);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!validate()) return;
    void save();
  };

  return (
    <Modal
      isOpen
      onClose={requestClose}
      title="Record outside spending"
      titleId="grant-outside-spending-title"
      onSubmit={handleSubmit}
      noValidate
      footer={
        <>
          <button type="submit" disabled={saving} className="btn-primary">
            Record spending
          </button>
          <button type="button" onClick={requestClose} className="btn-secondary">
            Cancel
          </button>
        </>
      }
    >
      <div className="space-y-4">
        <p className="text-theme-text-secondary text-sm">
          A payment made outside Finance, charged to {line.name} on {grant.grantTitle}. Payments made through Finance
          are recorded on the grant when they are paid; do not enter those here too.
        </p>
        <div className="grid gap-4 sm:grid-cols-2">
          <FormField id={SPEND_IDS.expenditureDate} label="Date" required error={errors.expenditureDate}>
            {(field) => (
              <input
                {...field}
                type="date"
                className="form-input"
                value={expenditureDate}
                onChange={(e) => {
                  setExpenditureDate(e.target.value);
                  clearError('expenditureDate');
                }}
              />
            )}
          </FormField>
          <FormField id={SPEND_IDS.amount} label="Amount" required error={errors.amount}>
            {(field) => (
              <input
                {...field}
                type="number"
                inputMode="decimal"
                min="0"
                step="0.01"
                className="form-input"
                value={amount}
                onChange={(e) => {
                  setAmount(e.target.value);
                  clearError('amount');
                }}
              />
            )}
          </FormField>
        </div>
        <FormField
          id={SPEND_IDS.description}
          label="Description"
          required
          error={errors.description}
          maxLength={MAX_DESCRIPTION}
          count={description.length}
        >
          {(field) => (
            <input
              {...field}
              type="text"
              className="form-input"
              value={description}
              onChange={(e) => {
                setDescription(e.target.value);
                clearError('description');
              }}
            />
          )}
        </FormField>
        <div className="grid gap-4 sm:grid-cols-2">
          <FormField
            id={SPEND_IDS.vendor}
            label="Vendor"
            optional
            error={errors.vendor}
            maxLength={MAX_VENDOR}
            count={vendor.length}
          >
            {(field) => (
              <input
                {...field}
                type="text"
                className="form-input"
                value={vendor}
                onChange={(e) => {
                  setVendor(e.target.value);
                  clearError('vendor');
                }}
              />
            )}
          </FormField>
          <FormField
            id={SPEND_IDS.invoiceNumber}
            label="Invoice number"
            optional
            error={errors.invoiceNumber}
            maxLength={MAX_INVOICE}
            count={invoiceNumber.length}
          >
            {(field) => (
              <input
                {...field}
                type="text"
                className="form-input"
                value={invoiceNumber}
                onChange={(e) => {
                  setInvoiceNumber(e.target.value);
                  clearError('invoiceNumber');
                }}
              />
            )}
          </FormField>
        </div>
      </div>
    </Modal>
  );
};

// =============================================================================
// Section
// =============================================================================

type DialogState = { kind: 'accounts'; row: LineRow } | { kind: 'spending'; row: LineRow } | null;

export const GrantAccountsSection: React.FC = () => {
  const canManage = useAuthStore((s) => s.checkPermission('finance.manage'));
  const [grants, setGrants] = useState<GrantAccountsGrant[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [dialog, setDialog] = useState<DialogState>(null);

  const load = useCallback(async () => {
    try {
      setGrants(await grantAccountsService.list());
      setError(null);
    } catch (err: unknown) {
      setError(getErrorMessage(err, 'Could not load the grant accounts.'));
    }
  }, []);

  useEffect(() => {
    if (canManage) void load();
  }, [canManage, load]);

  const replaceLine = useCallback((saved: GrantAccountsLine) => {
    setGrants((current) =>
      current
        ? current.map((grant) => ({
            ...grant,
            lines: grant.lines.map((line) => (line.id === saved.id ? saved : line)),
          }))
        : current
    );
  }, []);

  if (!canManage) return null;

  const rows: LineRow[] = (grants ?? []).flatMap((grant) => grant.lines.map((line) => ({ grant, line })));
  const missing = rows.filter((row) => isMissingAccount(row.line)).length;

  const setClass = async (line: GrantAccountsLine, next: FunctionalClass | null) => {
    replaceLine(await grantAccountsService.updatePosting(line.id, { functionalClass: next }));
  };

  return (
    <section aria-labelledby="grant-accounts-heading" className="space-y-3">
      <h2 id="grant-accounts-heading" className="text-theme-text-primary text-lg font-semibold">
        Grant accounts
      </h2>
      <p className="text-theme-text-secondary text-sm">
        A payment charged to a grant line posts to that line&apos;s own accounts, not a budget category&apos;s, and is
        reported under the line&apos;s class. An export carrying a payment from a line missing either account is refused
        until both are set.
      </p>

      {error && (
        <div role="alert" className="alert-danger flex flex-wrap items-center gap-3 rounded-lg p-4 text-sm">
          <AlertTriangle className="h-4 w-4 shrink-0" />
          <p className="flex-1">{error}</p>
          {grants === null && (
            <button type="button" className="btn-secondary btn-sm" onClick={() => void load()}>
              Try again
            </button>
          )}
        </div>
      )}

      {grants !== null && missing > 0 && (
        <p role="status" className="alert-warning rounded-lg p-3 text-sm">
          {missing === 1
            ? '1 grant line is missing an account.'
            : `${String(missing)} grant lines are missing an account.`}
        </p>
      )}

      {grants === null ? (
        !error && <p className="text-theme-text-secondary text-sm">Loading grant accounts…</p>
      ) : rows.length === 0 ? (
        <EmptyState
          title="No grants to post"
          description="Awarded, active, reporting and closed grants with budget lines are listed here."
        />
      ) : (
        <div className="card overflow-hidden">
          {/* Measured at ~642px min-content in Chromium (~650px in WebKit) with
              long titles and account paths, so no tier below wide leaves the
              ~8% margin Pitfall #39 asks for. */}
          <div className="rwd-table-container overflow-x-auto">
            <table className="rwd-table rwd-table-wide w-full">
              <thead>
                <tr className="border-theme-surface-border border-b">
                  <th scope="col" className={HEADER_CELL}>
                    Grant line
                  </th>
                  <th scope="col" className={HEADER_CELL}>
                    Grant
                  </th>
                  <th scope="col" className={HEADER_CELL}>
                    Posts to
                  </th>
                  <th scope="col" className={HEADER_CELL}>
                    Paid from
                  </th>
                  <th scope="col" className={HEADER_CELL}>
                    Class
                  </th>
                  <th scope="col" className={HEADER_CELL}>
                    <span className="sr-only">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => {
                  const { grant, line } = row;
                  return (
                    <tr key={line.id} className="border-theme-surface-border border-b last:border-b-0">
                      <td data-label="Grant line" className={`rwd-table-lead ${CELL} font-medium`}>
                        <div className="min-w-0">
                          {line.name}
                          <span className="text-theme-text-secondary block text-xs font-normal">
                            {categoryLabel(line.category)}
                          </span>
                          {isMissingAccount(line) && (
                            <span className={`badge mt-1 ${MISSING_BADGE}`}>Missing account</span>
                          )}
                        </div>
                      </td>
                      <td data-label="Grant" className={CELL}>
                        {grant.grantTitle}
                      </td>
                      <td data-label="Posts to" className={CELL}>
                        {line.qbAccountName ?? <span className="text-theme-text-secondary">None</span>}
                      </td>
                      <td data-label="Paid from" className={CELL}>
                        {line.qbOffsetAccountName ?? <span className="text-theme-text-secondary">None</span>}
                      </td>
                      <td data-label="Class" className={CELL}>
                        <FunctionalClassControl
                          compact
                          value={line.functionalClass}
                          effective={line.functionalClass}
                          subject={line.name}
                          unsetLabel="Not classified"
                          onChange={(next) => setClass(line, next)}
                        />
                      </td>
                      <td data-label="Actions" className={`${CELL} text-right`}>
                        <div className="flex flex-wrap justify-end gap-2">
                          <button
                            type="button"
                            onClick={() => setDialog({ kind: 'accounts', row })}
                            className="btn-icon"
                            aria-label={`Edit the accounts for ${line.name}`}
                            title="Edit accounts"
                          >
                            <Pencil className="h-4 w-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setDialog({ kind: 'spending', row })}
                            className="btn-icon"
                            aria-label={`Record outside spending for ${line.name}`}
                            title="Record outside spending"
                          >
                            <Receipt className="h-4 w-4" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {dialog?.kind === 'accounts' && (
        <EditAccountsDialog
          line={dialog.row.line}
          grantTitle={dialog.row.grant.grantTitle}
          onClose={() => setDialog(null)}
          onSaved={replaceLine}
        />
      )}
      {dialog?.kind === 'spending' && <RecordSpendingDialog row={dialog.row} onClose={() => setDialog(null)} />}
    </section>
  );
};

export default GrantAccountsSection;
