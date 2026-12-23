/**
 * Medical Screening API Service
 *
 * API client for the medical screening module.
 */

import axios from 'axios';
import { createApiClient } from '../../../utils/createApiClient';
import type {
  ScreeningRequirement,
  ScreeningRequirementCreate,
  ScreeningRequirementUpdate,
  ScreeningPosition,
  ScreeningRecord,
  ScreeningRecordCreate,
  ScreeningRecordPage,
  ScreeningRecordUpdate,
  ScreeningCharge,
  ScreeningChargeUpdate,
  ComplianceRoster,
  ComplianceRosterFilter,
  ComplianceSummary,
  ExpiringScreening,
  ScreeningBirthdaySet,
  ScreeningLongGap,
  ScreeningSubjects,
  ScreeningInfoPage,
  ScreeningInfoPageUpdate,
  MyAppointmentSet,
  MyScreeningComplete,
  MyScreeningCompleted,
  MyScreenings,
  MedicalScreeningSettings,
  ScreeningStandard,
  StandardAdoption,
  StandardAdoptionResult,
  ShiftClearance,
} from '../types';
import { asArray, expectArray } from '../../../utils/asArray';

const api = createApiClient();
const BASE = '/medical-screening';

export const medicalScreeningService = {
  // --- Requirements ---

  async listRequirements(params?: { is_active?: boolean; screening_type?: string }): Promise<ScreeningRequirement[]> {
    const { data } = await api.get<ScreeningRequirement[]>(`${BASE}/requirements`, { params });
    return asArray(data);
  },

  async createRequirement(payload: ScreeningRequirementCreate): Promise<ScreeningRequirement> {
    const { data } = await api.post<ScreeningRequirement>(`${BASE}/requirements`, payload);
    return data;
  },

  async updateRequirement(id: string, payload: ScreeningRequirementUpdate): Promise<ScreeningRequirement> {
    const { data } = await api.put<ScreeningRequirement>(`${BASE}/requirements/${id}`, payload);
    return data;
  },

  async deleteRequirement(id: string): Promise<void> {
    await api.delete(`${BASE}/requirements/${id}`);
  },

  async listPositions(): Promise<ScreeningPosition[]> {
    const { data } = await api.get<ScreeningPosition[]>(`${BASE}/positions`);
    // expectArray, as for the subjects: an empty picker would read as "this
    // department has no positions".
    return expectArray(data, 'positions');
  },

  // --- Records ---

  async listRecords(params?: {
    user_id?: string;
    prospect_id?: string;
    screening_type?: string;
    status?: string;
    skip?: number;
    limit?: number;
  }): Promise<ScreeningRecordPage> {
    const response = await api.get<ScreeningRecord[]>(`${BASE}/records`, {
      params,
    });
    const records = asArray(response.data);
    const total = Number.parseInt(String(response.headers['x-total-count'] ?? ''), 10);
    // Without the header, count what is known to exist up to this page.
    return { records, total: Number.isNaN(total) ? (params?.skip ?? 0) + records.length : total };
  },

  /** Emails the appointment and its link again; the record does not change. */
  async resendScheduleNotice(id: string): Promise<void> {
    await api.post(`${BASE}/records/${id}/resend-notice`);
  },

  /** `includeRecorded` adds everyone with a record on file, closed applicants too. */
  async listSubjects(includeRecorded = false): Promise<ScreeningSubjects> {
    const { data } = await api.get<ScreeningSubjects>(
      `${BASE}/subjects`,
      includeRecorded ? { params: { include_recorded: true } } : undefined
    );
    // expectArray, not asArray: an empty picker reads as "this department has
    // no members", so a malformed body must surface as a load error instead.
    return {
      members: expectArray(data.members, 'screening members'),
      prospects: expectArray(data.prospects, 'screening prospects'),
    };
  },

  async createRecord(payload: ScreeningRecordCreate): Promise<ScreeningRecord> {
    const { data } = await api.post<ScreeningRecord>(`${BASE}/records`, payload);
    return data;
  },

  async updateRecord(id: string, payload: ScreeningRecordUpdate): Promise<ScreeningRecord> {
    const { data } = await api.put<ScreeningRecord>(`${BASE}/records/${id}`, payload);
    return data;
  },

  async deleteRecord(id: string): Promise<void> {
    await api.delete(`${BASE}/records/${id}`);
  },

  /** What the record's visit cost; null while the record records no visit. */
  async getRecordCharge(id: string): Promise<ScreeningCharge | null> {
    const { data } = await api.get<ScreeningCharge | null>(`${BASE}/records/${id}/charge`);
    return data ?? null;
  },

  async updateRecordCharge(id: string, payload: ScreeningChargeUpdate): Promise<ScreeningCharge> {
    const { data } = await api.put<ScreeningCharge>(`${BASE}/records/${id}/charge`, payload);
    return data;
  },

  // --- Compliance ---

  /** Fills a blank birthday only; refused when one is on file. */
  async addBirthday(payload: ScreeningBirthdaySet): Promise<void> {
    await api.put(`${BASE}/birthdays`, payload);
  },

  async listLongGaps(): Promise<ScreeningLongGap[]> {
    const { data } = await api.get<ScreeningLongGap[]>(`${BASE}/long-gaps`);
    return expectArray(data, 'first annuals');
  },

  async decideLongGap(recordId: string, approved: boolean): Promise<ScreeningLongGap[]> {
    const { data } = await api.put<ScreeningLongGap[]>(`${BASE}/long-gaps/${recordId}`, { approved });
    return expectArray(data, 'first annuals');
  },

  async getComplianceRoster(standing?: ComplianceRosterFilter): Promise<ComplianceRoster> {
    const { data } = await api.get<ComplianceRoster>(`${BASE}/compliance`, {
      params: standing ? { standing } : undefined,
    });
    return { ...data, rows: expectArray(data.rows, 'compliance roster') };
  },

  async getUserCompliance(userId: string): Promise<ComplianceSummary> {
    const { data } = await api.get<ComplianceSummary>(`${BASE}/compliance/${userId}`);
    return data;
  },

  async getProspectCompliance(prospectId: string): Promise<ComplianceSummary> {
    const { data } = await api.get<ComplianceSummary>(`${BASE}/compliance/prospect/${prospectId}`);
    return data;
  },

  async getExpiringScreenings(days?: number): Promise<ExpiringScreening[]> {
    const { data } = await api.get<ExpiringScreening[]>(`${BASE}/expiring`, { params: days ? { days } : undefined });
    return asArray(data);
  },

  // --- Physicals information page ---

  async getInfoPage(): Promise<ScreeningInfoPage> {
    const { data } = await api.get<ScreeningInfoPage>(`${BASE}/info`);
    return {
      ...data,
      faq_entries: asArray(data.faq_entries),
      documents: asArray(data.documents),
    };
  },

  async updateInfoPage(payload: ScreeningInfoPageUpdate): Promise<ScreeningInfoPage> {
    const { data } = await api.put<ScreeningInfoPage>(`${BASE}/info`, payload);
    return {
      ...data,
      faq_entries: asArray(data.faq_entries),
      documents: asArray(data.documents),
    };
  },

  // --- The signed-in member's own physicals ---

  async getMyScreenings(): Promise<MyScreenings> {
    const { data } = await api.get<MyScreenings>(`${BASE}/my/screenings`);
    return { ...data, items: asArray(data.items) };
  },

  async setMyAppointment(requirementId: string, payload: MyAppointmentSet): Promise<MyScreenings> {
    const { data } = await api.put<MyScreenings>(
      `${BASE}/my/screenings/${encodeURIComponent(requirementId)}/appointment`,
      payload
    );
    return { ...data, items: asArray(data.items) };
  },

  async completeMyScreening(requirementId: string, payload: MyScreeningComplete): Promise<MyScreeningCompleted> {
    const { data } = await api.post<MyScreeningCompleted>(
      `${BASE}/my/screenings/${encodeURIComponent(requirementId)}/complete`,
      payload
    );
    return { ...data, items: asArray(data.items) };
  },

  /** The member's own records with detail; 403 unless the department shows the full record. */
  async getMyRecords(): Promise<ScreeningRecord[]> {
    const { data } = await api.get<ScreeningRecord[]>(`${BASE}/my/records`);
    return expectArray(data, 'my screening records');
  },

  /** Who in a shift's gated seats is cleared on its date; medical_screening.view only. */
  async getShiftClearance(shiftId: string): Promise<ShiftClearance> {
    const { data } = await api.get<ShiftClearance>(`${BASE}/shifts/${encodeURIComponent(shiftId)}/clearance`);
    return { ...data, seats: asArray(data.seats) };
  },

  // --- Department settings and standards ---

  async getSettings(): Promise<MedicalScreeningSettings> {
    const { data } = await api.get<MedicalScreeningSettings>(`${BASE}/settings`);
    return data;
  },

  async updateSettings(payload: MedicalScreeningSettings): Promise<MedicalScreeningSettings> {
    const { data } = await api.put<MedicalScreeningSettings>(`${BASE}/settings`, payload);
    return data;
  },

  async listStandards(): Promise<ScreeningStandard[]> {
    const { data } = await api.get<ScreeningStandard[]>(`${BASE}/standards`);
    return expectArray(data, 'screening standards').map((standard) => ({
      ...standard,
      components: expectArray(standard.components, 'standard components'),
    }));
  },

  async adoptStandard(standardKey: string, payload: StandardAdoption): Promise<StandardAdoptionResult> {
    const { data } = await api.post<StandardAdoptionResult>(
      `${BASE}/standards/${encodeURIComponent(standardKey)}/adopt`,
      payload
    );
    return { created: asArray(data.created), skipped: asArray(data.skipped) };
  },
};

/**
 * The physicals page by an applicant's private link. No session: the token in
 * the path is the credential, so this uses bare axios, not the signed-in
 * client with its refresh-and-redirect on a 401.
 */
const PUBLIC_BASE = '/api/public/v1/physicals';

export const publicScreeningInfoService = {
  async getInfoPage(token: string): Promise<ScreeningInfoPage> {
    const { data } = await axios.get<ScreeningInfoPage>(`${PUBLIC_BASE}/${encodeURIComponent(token)}`);
    return {
      ...data,
      faq_entries: asArray(data.faq_entries),
      documents: asArray(data.documents),
    };
  },

  /** A plain link, so the browser downloads the form itself. */
  documentUrl(token: string, documentId: string): string {
    return `${PUBLIC_BASE}/${encodeURIComponent(token)}/documents/${encodeURIComponent(documentId)}`;
  },
};
