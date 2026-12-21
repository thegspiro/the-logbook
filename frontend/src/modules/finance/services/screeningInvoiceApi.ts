/**
 * Screening Invoices API Service
 *
 * Clinic invoices for screening visits and the visits each covers. Lives in
 * its own file, not services/api.ts, because that module is on every visit's
 * first load and these calls are needed only on the lazily loaded invoices
 * screen. Its client comes from the shared factory, which carries the
 * standard cookie/CSRF/refresh setup.
 */

import { asArray } from '../../../utils/asArray';
import { createApiClient } from '../../../utils/createApiClient';
import type {
  ScreeningInvoice,
  ScreeningInvoiceDetail,
  ScreeningInvoicePayload,
  ScreeningInvoiceUpdatePayload,
  ScreeningVisitCharge,
} from '../types';

const api = createApiClient();

/** The most rows each list returns; the backend's own caps in screening_invoice_service. */
export const SCREENING_VISIT_LIMIT = 1000;
export const SCREENING_INVOICE_LIMIT = 500;

export const screeningInvoiceService = {
  /** Open invoices, and paid ones (only those dated in `paidYear` when given). */
  async list(paidYear?: number): Promise<ScreeningInvoice[]> {
    const response = await api.get<ScreeningInvoice[]>('/finance/screening-invoices', {
      params: paidYear === undefined ? {} : { paid_year: paidYear },
    });
    return asArray(response.data);
  },

  async get(id: string): Promise<ScreeningInvoiceDetail> {
    const response = await api.get<ScreeningInvoiceDetail>(`/finance/screening-invoices/${encodeURIComponent(id)}`);
    return response.data;
  },

  async create(data: ScreeningInvoicePayload): Promise<ScreeningInvoiceDetail> {
    const response = await api.post<ScreeningInvoiceDetail>('/finance/screening-invoices', data);
    return response.data;
  },

  async update(id: string, data: ScreeningInvoiceUpdatePayload): Promise<ScreeningInvoiceDetail> {
    const response = await api.patch<ScreeningInvoiceDetail>(
      `/finance/screening-invoices/${encodeURIComponent(id)}`,
      data
    );
    return response.data;
  },

  /** Replaces the whole set of visits the invoice covers. */
  async setVisits(id: string, chargeIds: string[]): Promise<ScreeningInvoiceDetail> {
    const response = await api.put<ScreeningInvoiceDetail>(
      `/finance/screening-invoices/${encodeURIComponent(id)}/visits`,
      { chargeIds }
    );
    return response.data;
  },

  async remove(id: string): Promise<void> {
    await api.delete(`/finance/screening-invoices/${encodeURIComponent(id)}`);
  },

  /**
   * Visits an invoice could still cover: on no invoice, paid by the
   * department. Newest first, at most SCREENING_VISIT_LIMIT; `start` and
   * `end` (visit dates, inclusive) reach the older ones.
   */
  async unbilledVisits(
    range: { start?: string | undefined; end?: string | undefined } = {}
  ): Promise<ScreeningVisitCharge[]> {
    const response = await api.get<ScreeningVisitCharge[]>('/finance/screening-visits', {
      params: {
        unbilled: true,
        ...(range.start ? { start: range.start } : {}),
        ...(range.end ? { end: range.end } : {}),
      },
    });
    return asArray(response.data);
  },
};
