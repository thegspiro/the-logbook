/**
 * Screening Invoices Page
 *
 * A clinic's bill for screening visits, and which visits it covers. Owner
 * decision 2026-12-18: either the treasurer (`finance.manage`) or the
 * physicals coordinator (`medical_screening.manage`) records the invoice and
 * ticks the visits. Each visit shows only who, when and what it cost, never
 * the kind of screening or its result.
 *
 * The billed amount is kept beside the visits' total rather than replaced by
 * it, so a clinic that bills more or less than the visits marked shows as a
 * difference to settle. Once an invoice is marked paid its visits are locked.
 */

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { FileText, Plus } from 'lucide-react';
import toast from 'react-hot-toast';
import { AdminPageHeader } from '@/components/admin/AdminPageHeader';
import { EmptyState } from '@/components/ux/EmptyState';
import { SkeletonPage } from '@/components/ux/Skeleton';
import { useConfirm } from '@/contexts/ConfirmContext';
import { useTimezone } from '@/hooks/useTimezone';
import { formatCurrency } from '@/utils/currencyFormatting';
import { formatCalendarDate, getTodayLocalDate } from '@/utils/dateFormatting';
import { getErrorMessage } from '@/utils/errorHandling';
import { screeningInvoiceService } from '../services/screeningInvoiceApi';
import { SCREENING_INVOICE_STATUS } from '../types';
import type { ScreeningInvoice, ScreeningInvoiceDetail, ScreeningVisitCharge } from '../types';

const AMOUNT_PATTERN = /^\d{1,8}(\.\d{1,2})?$/;

const PAID_BADGE = 'badge bg-green-100 text-green-900 dark:bg-green-500/20 dark:text-white';
const OPEN_BADGE = 'badge bg-amber-100 text-amber-900 dark:bg-amber-500/20 dark:text-white';

interface InvoiceDraft {
  vendorName: string;
  invoiceNumber: string;
  invoiceDate: string;
  amount: string;
  notes: string;
}

const emptyDraft = (today: string): InvoiceDraft => ({
  vendorName: '',
  invoiceNumber: '',
  invoiceDate: today,
  amount: '',
  notes: '',
});

/** The difference in words: billed over or under what the visits come to. */
function differenceText(invoice: ScreeningInvoice): string | null {
  const difference = Number(invoice.difference);
  if (!Number.isFinite(difference) || difference === 0) return null;
  const amount = formatCurrency(Math.abs(difference));
  return difference > 0
    ? `Billed ${amount} more than the visits marked`
    : `Billed ${amount} less than the visits marked`;
}

interface InvoiceFormProps {
  initial: InvoiceDraft;
  submitLabel: string;
  saving: boolean;
  onSubmit: (draft: InvoiceDraft) => void;
  onCancel: () => void;
}

const InvoiceForm: React.FC<InvoiceFormProps> = ({ initial, submitLabel, saving, onSubmit, onCancel }) => {
  const [draft, setDraft] = useState<InvoiceDraft>(initial);
  const [error, setError] = useState<string | null>(null);
  const set = (key: keyof InvoiceDraft) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
    setDraft((d) => ({ ...d, [key]: e.target.value }));

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!draft.vendorName.trim()) {
      setError("Enter the clinic's name.");
      return;
    }
    if (!draft.invoiceDate) {
      setError('Enter the invoice date.');
      return;
    }
    if (!AMOUNT_PATTERN.test(draft.amount.trim())) {
      setError('Enter the amount billed, such as 450 or 450.00.');
      return;
    }
    setError(null);
    onSubmit(draft);
  };

  return (
    <form onSubmit={submit} className="card space-y-4 p-4" aria-label="Invoice details" noValidate>
      {error && (
        <p role="alert" className="alert-danger">
          {error}
        </p>
      )}
      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <label htmlFor="invoice-vendor" className="form-label">
            Clinic <span aria-hidden="true">*</span>
          </label>
          <input
            id="invoice-vendor"
            className="form-input"
            value={draft.vendorName}
            onChange={set('vendorName')}
            maxLength={200}
            required
            aria-required="true"
            disabled={saving}
          />
        </div>
        <div>
          <label htmlFor="invoice-number" className="form-label">
            Invoice number
          </label>
          <input
            id="invoice-number"
            className="form-input"
            value={draft.invoiceNumber}
            onChange={set('invoiceNumber')}
            maxLength={100}
            disabled={saving}
          />
        </div>
        <div>
          <label htmlFor="invoice-date" className="form-label">
            Invoice date <span aria-hidden="true">*</span>
          </label>
          <input
            id="invoice-date"
            type="date"
            className="form-input"
            value={draft.invoiceDate}
            onChange={set('invoiceDate')}
            required
            aria-required="true"
            disabled={saving}
          />
        </div>
        <div>
          <label htmlFor="invoice-amount" className="form-label">
            Amount billed <span aria-hidden="true">*</span>
          </label>
          <input
            id="invoice-amount"
            inputMode="decimal"
            className="form-input"
            value={draft.amount}
            onChange={set('amount')}
            required
            aria-required="true"
            disabled={saving}
          />
        </div>
      </div>
      <div>
        <label htmlFor="invoice-notes" className="form-label">
          Notes
        </label>
        <textarea
          id="invoice-notes"
          className="form-input"
          rows={2}
          value={draft.notes}
          onChange={set('notes')}
          maxLength={2000}
          disabled={saving}
        />
      </div>
      <div className="flex flex-wrap justify-end gap-2">
        <button type="button" className="btn-secondary" onClick={onCancel} disabled={saving}>
          Cancel
        </button>
        <button type="submit" className="btn-primary" disabled={saving}>
          {saving ? 'Saving…' : submitLabel}
        </button>
      </div>
    </form>
  );
};

interface InvoiceDetailProps {
  invoice: ScreeningInvoiceDetail;
  onChanged: (invoice: ScreeningInvoiceDetail) => void;
  onDeleted: () => void;
}

const InvoiceDetail: React.FC<InvoiceDetailProps> = ({ invoice, onChanged, onDeleted }) => {
  const tz = useTimezone();
  const { confirm } = useConfirm();
  const isPaid = invoice.status === SCREENING_INVOICE_STATUS.PAID;
  const [unbilled, setUnbilled] = useState<ScreeningVisitCharge[]>([]);
  const [visitsError, setVisitsError] = useState<string | null>(null);
  const [chosen, setChosen] = useState<Set<string>>(() => new Set(invoice.visits.map((v) => v.id)));
  const [paidOn, setPaidOn] = useState(() => getTodayLocalDate(tz));
  const [saving, setSaving] = useState(false);

  const loadUnbilled = useCallback(async () => {
    setVisitsError(null);
    try {
      setUnbilled(await screeningInvoiceService.unbilledVisits());
    } catch (err: unknown) {
      setVisitsError(getErrorMessage(err, 'Could not load the visits still to bill'));
    }
  }, []);

  useEffect(() => {
    setChosen(new Set(invoice.visits.map((v) => v.id)));
  }, [invoice]);

  useEffect(() => {
    if (!isPaid) void loadUnbilled();
  }, [isPaid, loadUnbilled]);

  const visits = useMemo(() => {
    const covered = new Set(invoice.visits.map((v) => v.id));
    return [...invoice.visits, ...unbilled.filter((v) => !covered.has(v.id))];
  }, [invoice.visits, unbilled]);

  const dirty = chosen.size !== invoice.visits.length || invoice.visits.some((v) => !chosen.has(v.id));

  const toggle = (id: string) =>
    setChosen((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const run = async (action: () => Promise<ScreeningInvoiceDetail>, done: string, fallback: string) => {
    setSaving(true);
    try {
      const updated = await action();
      onChanged(updated);
      toast.success(done);
      if (updated.status !== SCREENING_INVOICE_STATUS.PAID) await loadUnbilled();
    } catch (err: unknown) {
      toast.error(getErrorMessage(err, fallback));
    } finally {
      setSaving(false);
    }
  };

  const saveVisits = () =>
    void run(
      () => screeningInvoiceService.setVisits(invoice.id, [...chosen]),
      'Visits saved',
      'Could not save the visits'
    );

  const markPaid = async () => {
    if (dirty) {
      toast.error('Save the visits ticked first, or untick your changes.');
      return;
    }
    if (!paidOn) {
      toast.error('Enter the day the invoice was paid.');
      return;
    }
    const ok = await confirm({
      title: 'Mark this invoice paid?',
      message:
        'The visits it covers will be locked: their date, cost and payer can no longer change until it is marked open again.',
      confirmLabel: 'Mark paid',
      cancelLabel: 'Not yet',
      variant: 'info',
    });
    if (!ok) return;
    await run(
      () => screeningInvoiceService.update(invoice.id, { status: SCREENING_INVOICE_STATUS.PAID, paidOn }),
      'Invoice marked paid',
      'Could not mark the invoice paid'
    );
  };

  const reopen = async () => {
    const ok = await confirm({
      title: 'Mark this invoice open again?',
      message: 'Its visits can then be changed again. Do this only if it was marked paid by mistake.',
      confirmLabel: 'Mark open',
      cancelLabel: 'Keep it paid',
      variant: 'warning',
    });
    if (!ok) return;
    await run(
      () => screeningInvoiceService.update(invoice.id, { status: SCREENING_INVOICE_STATUS.OPEN }),
      'Invoice marked open',
      'Could not mark the invoice open'
    );
  };

  const remove = async () => {
    const ok = await confirm({
      title: 'Delete this invoice?',
      message: 'The visits it covers go back to being unbilled.',
      confirmLabel: 'Delete invoice',
      cancelLabel: 'Keep it',
      variant: 'danger',
    });
    if (!ok) return;
    setSaving(true);
    try {
      await screeningInvoiceService.remove(invoice.id);
      toast.success('Invoice deleted');
      onDeleted();
    } catch (err: unknown) {
      toast.error(getErrorMessage(err, 'Could not delete the invoice'));
    } finally {
      setSaving(false);
    }
  };

  const gap = differenceText(invoice);

  return (
    <section className="card space-y-4 p-4" aria-labelledby="invoice-detail-title">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <h2 id="invoice-detail-title" className="text-theme-text-primary font-semibold wrap-break-word">
            {invoice.vendorName}
            {invoice.invoiceNumber ? ` · ${invoice.invoiceNumber}` : ''}
          </h2>
          <p className="text-theme-text-secondary text-sm">
            Dated {formatCalendarDate(invoice.invoiceDate)} · billed {formatCurrency(invoice.amount)}
            {isPaid && invoice.paidOn ? ` · paid ${formatCalendarDate(invoice.paidOn)}` : ''}
          </p>
        </div>
        <span className={isPaid ? PAID_BADGE : OPEN_BADGE}>{isPaid ? 'Paid' : 'Open'}</span>
      </div>

      <p className="text-theme-text-primary text-sm">
        {invoice.visitCount} visit{invoice.visitCount === 1 ? '' : 's'} marked, totalling{' '}
        {formatCurrency(invoice.matchedTotal)}.{gap ? ` ${gap}.` : ''}
        {invoice.unpricedVisits > 0
          ? ` ${invoice.unpricedVisits} marked visit${invoice.unpricedVisits === 1 ? ' has' : 's have'} no cost yet.`
          : ''}
      </p>

      {visitsError && (
        <div role="alert" className="alert-danger flex flex-wrap items-center justify-between gap-3">
          <span>{visitsError}</span>
          <button type="button" className="btn-secondary" onClick={() => void loadUnbilled()}>
            Retry
          </button>
        </div>
      )}

      <fieldset disabled={isPaid || saving}>
        <legend className="form-label">
          {isPaid ? 'Visits this invoice covers' : 'Tick the visits this invoice covers'}
        </legend>
        {visits.length === 0 ? (
          <p className="text-theme-text-secondary text-sm">No visits are waiting to be billed.</p>
        ) : (
          <ul className="divide-theme-surface-border divide-y">
            {visits.map((visit) => (
              <li key={visit.id}>
                <label className="flex min-h-11 items-center gap-3 py-2">
                  <input
                    type="checkbox"
                    className="form-checkbox"
                    checked={chosen.has(visit.id)}
                    onChange={() => toggle(visit.id)}
                  />
                  <span className="text-theme-text-primary min-w-0 flex-1 wrap-break-word">{visit.memberName}</span>
                  <span className="text-theme-text-secondary text-sm whitespace-nowrap">
                    {formatCalendarDate(visit.visitDate)}
                  </span>
                  <span className="text-theme-text-primary text-sm whitespace-nowrap">
                    {visit.cost === null ? 'No cost yet' : formatCurrency(visit.cost)}
                  </span>
                </label>
              </li>
            ))}
          </ul>
        )}
      </fieldset>

      <div className="flex flex-wrap items-end justify-between gap-3">
        {isPaid ? (
          <button type="button" className="btn-secondary" onClick={() => void reopen()} disabled={saving}>
            Mark open again
          </button>
        ) : (
          <>
            <div className="flex flex-wrap items-end gap-2">
              <button type="button" className="btn-primary" onClick={saveVisits} disabled={saving || !dirty}>
                Save visits
              </button>
              <button type="button" className="btn-secondary" onClick={() => void remove()} disabled={saving}>
                Delete invoice
              </button>
            </div>
            <div className="flex flex-wrap items-end gap-2">
              <div>
                <label htmlFor="invoice-paid-on" className="form-label">
                  Paid on
                </label>
                <input
                  id="invoice-paid-on"
                  type="date"
                  className="form-input"
                  value={paidOn}
                  onChange={(e) => setPaidOn(e.target.value)}
                  disabled={saving}
                />
              </div>
              <button type="button" className="btn-secondary" onClick={() => void markPaid()} disabled={saving}>
                Mark paid
              </button>
            </div>
          </>
        )}
      </div>
    </section>
  );
};

const ScreeningInvoicesPage: React.FC = () => {
  const tz = useTimezone();
  const [invoices, setInvoices] = useState<ScreeningInvoice[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [saving, setSaving] = useState(false);
  const [selected, setSelected] = useState<ScreeningInvoiceDetail | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      setInvoices(await screeningInvoiceService.list());
    } catch (err: unknown) {
      setError(getErrorMessage(err, 'Could not load the invoices'));
    } finally {
      setLoaded(true);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const open = async (id: string) => {
    try {
      setSelected(await screeningInvoiceService.get(id));
    } catch (err: unknown) {
      toast.error(getErrorMessage(err, 'Could not open the invoice'));
    }
  };

  const create = async (draft: InvoiceDraft) => {
    setSaving(true);
    try {
      const created = await screeningInvoiceService.create({
        vendorName: draft.vendorName.trim(),
        invoiceNumber: draft.invoiceNumber.trim() || undefined,
        invoiceDate: draft.invoiceDate,
        amount: draft.amount.trim(),
        notes: draft.notes.trim() || undefined,
      });
      toast.success('Invoice recorded. Tick the visits it covers.');
      setAdding(false);
      setSelected(created);
      await load();
    } catch (err: unknown) {
      toast.error(getErrorMessage(err, 'Could not record the invoice'));
    } finally {
      setSaving(false);
    }
  };

  const header = (
    <AdminPageHeader
      title="Screening Invoices"
      description="Clinic bills for physicals and other screenings, and the visits each one covers"
      actions={
        <button
          type="button"
          onClick={() => setAdding(true)}
          disabled={adding}
          className="btn-primary inline-flex items-center gap-2"
        >
          <Plus className="h-4 w-4" aria-hidden="true" />
          Add invoice
        </button>
      }
    />
  );

  if (!loaded) {
    return (
      <div className="space-y-6">
        {header}
        <SkeletonPage rows={4} showStats={false} />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {header}

      {error && (
        <div role="alert" className="alert-danger flex flex-wrap items-center justify-between gap-3">
          <span>{error}</span>
          <button type="button" onClick={() => void load()} className="btn-secondary">
            Retry
          </button>
        </div>
      )}

      {adding && (
        <InvoiceForm
          initial={emptyDraft(getTodayLocalDate(tz))}
          submitLabel="Record invoice"
          saving={saving}
          onSubmit={(draft) => void create(draft)}
          onCancel={() => setAdding(false)}
        />
      )}

      {selected && (
        <InvoiceDetail
          key={selected.id}
          invoice={selected}
          onChanged={(updated) => {
            setSelected(updated);
            void load();
          }}
          onDeleted={() => {
            setSelected(null);
            void load();
          }}
        />
      )}

      {invoices.length === 0 && !error ? (
        <EmptyState
          icon={FileText}
          title="No screening invoices yet"
          description="Record a clinic's invoice, then tick the visits it covers."
          actions={adding ? [] : [{ label: 'Add invoice', onClick: () => setAdding(true), icon: Plus }]}
        />
      ) : (
        <ul className="card-grid" aria-label="Invoices">
          {invoices.map((invoice) => {
            const gap = differenceText(invoice);
            const isPaid = invoice.status === SCREENING_INVOICE_STATUS.PAID;
            return (
              <li key={invoice.id} className="card flex flex-col gap-2 p-4">
                <div className="flex items-start justify-between gap-2">
                  <h2 className="text-theme-text-primary min-w-0 font-semibold wrap-break-word">
                    {invoice.vendorName}
                  </h2>
                  <span className={isPaid ? PAID_BADGE : OPEN_BADGE}>{isPaid ? 'Paid' : 'Open'}</span>
                </div>
                <p className="text-theme-text-secondary text-sm">
                  {invoice.invoiceNumber ? `${invoice.invoiceNumber} · ` : ''}
                  {formatCalendarDate(invoice.invoiceDate)} · {formatCurrency(invoice.amount)}
                </p>
                <p className="text-theme-text-primary text-sm">
                  {invoice.visitCount} visit{invoice.visitCount === 1 ? '' : 's'} ·{' '}
                  {formatCurrency(invoice.matchedTotal)}
                </p>
                {gap && <p className="text-theme-text-primary text-sm font-medium">{gap}</p>}
                <div className="mt-auto flex justify-end">
                  <button
                    type="button"
                    className="btn-secondary"
                    onClick={() => void open(invoice.id)}
                    aria-label={`Open ${invoice.vendorName} invoice ${invoice.invoiceNumber ?? formatCalendarDate(invoice.invoiceDate)}`}
                  >
                    Open
                  </button>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
};

export default ScreeningInvoicesPage;
