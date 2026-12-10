/**
 * facilitiesServices — typed API client for the facilities module
 */

import api from './apiClient';
import type { Location, LocationCreate } from './communicationsServices';
import type {
  ApiDecimal,
  Facility,
  FacilityType,
  FacilityStatus,
  MaintenanceRecord,
  MaintenanceType,
  Inspection,
  Room,
  FacilitySystem,
} from '../modules/facilities/types';
import type { QRCheckInData } from '../types/event';
import { asArray, expectArray } from '../utils/asArray';

// ============================================
// Facilities Create / Update payloads
// ============================================

export interface FacilityTypeCreate {
  name: string;
  description?: string;
  category?: string;
  is_active?: boolean;
  sort_order?: number;
}

export interface FacilityStatusCreate {
  name: string;
  description?: string;
  color?: string;
  is_operational?: boolean;
  is_active?: boolean;
  sort_order?: number;
}

export interface FacilityCreate {
  name: string;
  facility_number?: string;
  facility_type_id?: string;
  status_id?: string;
  address_line1?: string;
  address_line2?: string;
  city?: string;
  state?: string;
  zip_code?: string;
  county?: string;
  latitude?: number;
  longitude?: number;
  year_built?: number;
  year_renovated?: number;
  square_footage?: number;
  num_floors?: number;
  num_bays?: number;
  lot_size_acres?: number;
  is_owned?: boolean;
  lease_expiration?: string;
  property_tax_id?: string;
  max_occupancy?: number;
  sleeping_quarters?: number;
  phone?: string;
  fax?: string;
  email?: string;
  description?: string;
  notes?: string;
}

export interface FacilityDashboardCounts {
  totalFacilities: number;
  operationalFacilities: number;
  overdueMaintenance: number;
  upcomingInspections: number;
}

export interface FacilityDashboardMaintenancePreview {
  id: string;
  facilityId: string;
  facilityName: string;
  description?: string;
  dueDate?: string;
  completedDate?: string;
  updatedAt?: string;
}

export interface FacilityDashboardInspectionPreview {
  id: string;
  facilityId: string;
  facilityName: string;
  title: string;
  nextInspectionDate: string;
}

export interface FacilityDashboardSummary extends FacilityDashboardCounts {
  overdueMaintenanceRecords: FacilityDashboardMaintenancePreview[];
  upcomingInspectionRecords: FacilityDashboardInspectionPreview[];
  recentMaintenanceCompletions: FacilityDashboardMaintenancePreview[];
}

export interface FacilityPage {
  items: Facility[];
  total: number;
  skip: number;
  limit: number;
}

/** A page of records and the organization-wide count matching the filters. */
export interface RecordPage<T> {
  items: T[];
  total: number;
  skip: number;
  limit: number;
}

/** `passed`, `failed`, or `pending` — an inspection with no result recorded yet. */
export type InspectionResultFilter = 'passed' | 'failed' | 'pending';

/**
 * Serves both create and update (the service's update methods take a
 * `Partial` of this), so a field whose column is nullable accepts an explicit
 * `null` — that is how an edit form clears it, since the backend dumps update
 * payloads with `exclude_unset` and an omitted key means "leave this alone".
 *
 * `maintenance_type_id`, `is_completed` and `is_historic` stay non-nullable on
 * purpose: their columns are NOT NULL, so a null would be rejected by
 * `apply_updates` with a 400 rather than clearing anything. A blank one is
 * omitted instead.
 */
export interface MaintenanceRecordCreate {
  facility_id: string;
  maintenance_type_id?: string | undefined;
  system_id?: string | null | undefined;
  description?: string | null | undefined;
  scheduled_date?: string | null | undefined;
  due_date?: string | null | undefined;
  completed_date?: string | null | undefined;
  performed_by?: string | null | undefined;
  is_completed?: boolean;
  work_performed?: string | null | undefined;
  findings?: string | null | undefined;
  cost?: number | null | undefined;
  vendor?: string | null | undefined;
  invoice_number?: string | null | undefined;
  work_order_number?: string | null | undefined;
  next_due_date?: string | null | undefined;
  notes?: string | null | undefined;
  is_historic?: boolean;
  occurred_date?: string | null | undefined;
  historic_source?: string | null | undefined;
}

/**
 * Also serves both create and update — see `MaintenanceRecordCreate`.
 * `inspection_type`, `title` and `inspection_date` are NOT NULL columns and so
 * stay required; `corrective_action_completed` is a NOT NULL boolean.
 */
export interface InspectionCreate {
  facility_id: string;
  inspection_type: string;
  title: string;
  description?: string | null | undefined;
  inspection_date: string;
  next_inspection_date?: string | null | undefined;
  passed?: boolean | null;
  inspector_name?: string | null | undefined;
  inspector_organization?: string | null | undefined;
  inspector_license_number?: string | null | undefined;
  inspector_agency?: string | null | undefined;
  findings?: string | null | undefined;
  corrective_actions?: string | null | undefined;
  corrective_action_deadline?: string | null | undefined;
  corrective_action_completed?: boolean;
  notes?: string | null | undefined;
}

export interface RoomCreate {
  facility_id: string;
  name: string;
  /** Room this one sits inside; omit for a room that hangs off the facility */
  parent_room_id?: string;
  room_number?: string;
  floor?: number;
  room_type?: string;
  zone_classification?: string;
  square_footage?: number;
  capacity?: number;
  description?: string;
  equipment?: string;
}

/**
 * Update payload for a room.
 *
 * Nullable where a create is `undefined`: the backend dumps updates with
 * `exclude_unset`, so clearing a field means sending an explicit `null` —
 * omitting the key leaves the old value in place (CLAUDE.md pitfall #1).
 */
export interface RoomUpdate {
  facility_id?: string;
  name?: string;
  parent_room_id?: string | null;
  room_number?: string | null;
  floor?: number | null;
  room_type?: string;
  zone_classification?: string;
  square_footage?: number | null;
  capacity?: number | null;
  description?: string | null;
  equipment?: string | null;
  is_active?: boolean;
}

/**
 * Also the update payload (`updateSystem` takes a `Partial` of it). The fields
 * the edit form owns accept `null` because the backend dumps updates with
 * `exclude_unset`: omitting a key keeps the stored value, so a clear has to be
 * sent as `null`.
 */
export interface FacilitySystemCreate {
  facility_id: string;
  name: string;
  system_type: string;
  description?: string | null | undefined;
  manufacturer?: string | null | undefined;
  model_number?: string | null | undefined;
  serial_number?: string | null | undefined;
  install_date?: string | null | undefined;
  warranty_expiration?: string | null | undefined;
  expected_life_years?: number;
  condition?: string;
  last_tested_date?: string;
  next_test_due?: string;
  test_result?: string;
  certification_number?: string;
  certified_by?: string;
  test_frequency_days?: number | null | undefined;
  notes?: string | null | undefined;
}

export interface EmergencyContact {
  id: string;
  facilityId: string;
  contactType: string;
  // Optional-and-nullable: FacilityEmergencyContactResponse declares these
  // Optional[...] with no response_model_exclude_none, so a contact-name-
  // only record (or one with a cleared field) comes back with an explicit
  // JSON null, not an omitted key.
  companyName?: string | null;
  contactName?: string | null;
  phone?: string | null;
  altPhone?: string | null;
  email?: string | null;
  serviceContractNumber?: string | null;
  priority?: number;
  isActive?: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface EmergencyContactCreate {
  facility_id: string;
  contact_type: string;
  company_name?: string;
  contact_name?: string;
  phone?: string;
  alt_phone?: string;
  email?: string;
  service_contract_number?: string;
  priority?: number;
}

export interface EmergencyContactUpdate {
  facility_id?: string;
  contact_type?: string;
  company_name?: string | null;
  contact_name?: string | null;
  phone?: string | null;
  alt_phone?: string | null;
  email?: string | null;
  service_contract_number?: string | null;
  priority?: number;
}

export interface ShutoffLocation {
  id: string;
  facilityId: string;
  shutoffType: string;
  locationDescription?: string;
  floor?: number;
  photoPath?: string;
  createdAt: string;
  updatedAt: string;
}

export interface ShutoffLocationCreate {
  facility_id: string;
  shutoff_type: string;
  location_description?: string;
  floor?: number;
  photo_path?: string;
}

export interface CapitalProject {
  id: string;
  facilityId: string;
  projectType: string;
  projectName: string;
  description?: string;
  projectStatus: string;
  estimatedCost?: ApiDecimal;
  actualCost?: ApiDecimal;
  startDate?: string;
  estimatedCompletion?: string;
  actualCompletion?: string;
  createdAt: string;
  updatedAt: string;
}

export interface CapitalProjectCreate {
  facility_id: string;
  project_type: string;
  project_name: string;
  description?: string;
  project_status?: string;
  estimated_cost?: number;
  actual_cost?: number;
  start_date?: string;
  estimated_completion?: string;
}

export interface InsurancePolicy {
  id: string;
  facilityId: string;
  policyType: string;
  policyNumber?: string;
  carrierName: string;
  coverageAmount?: ApiDecimal;
  deductible?: ApiDecimal;
  annualPremium?: ApiDecimal;
  effectiveDate?: string;
  expirationDate?: string;
  createdAt: string;
  updatedAt: string;
}

export interface InsurancePolicyCreate {
  facility_id: string;
  policy_type: string;
  policy_number?: string;
  carrier_name: string;
  coverage_amount?: number;
  deductible?: number;
  annual_premium?: number;
  effective_date?: string;
  expiration_date?: string;
}

export interface UtilityAccount {
  id: string;
  facilityId: string;
  utilityType: string;
  providerName: string;
  accountNumber?: string;
  meterNumber?: string;
  billingCycle?: string;
  contactPhone?: string;
  contactEmail?: string;
  emergencyPhone?: string;
  isActive?: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface UtilityAccountCreate {
  facility_id: string;
  utility_type: string;
  provider_name: string;
  account_number?: string;
  meter_number?: string;
  billing_cycle?: string;
  contact_phone?: string;
  contact_email?: string;
  emergency_phone?: string;
}

export interface UtilityReading {
  id: string;
  utilityAccountId: string;
  readingDate: string;
  periodStart?: string;
  periodEnd?: string;
  amount?: ApiDecimal;
  usageQuantity?: ApiDecimal;
  usageUnit?: string;
  createdAt: string;
}

export interface UtilityReadingCreate {
  // Required by the backend schema even though the endpoint also carries the
  // account id in the URL path — FastAPI validates the body before the
  // handler can overwrite it from the path param.
  utility_account_id: string;
  reading_date: string;
  period_start?: string;
  period_end?: string;
  amount?: number;
  usage_quantity?: number;
  usage_unit?: string;
}

export interface AccessKey {
  id: string;
  facilityId: string;
  keyType: string;
  keyIdentifier?: string;
  description?: string;
  assignedToUserId?: string;
  assignedToName?: string;
  issuedDate?: string;
  returnedDate?: string;
  isActive?: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface AccessKeyCreate {
  facility_id: string;
  key_type: string;
  key_identifier?: string;
  description?: string;
  assigned_to_user_id?: string;
  assigned_to_name?: string;
  issued_date?: string;
}

export interface ComplianceChecklist {
  id: string;
  facilityId: string;
  complianceType: string;
  // The ORM column is checklist_name; the response serializes it camelCased.
  checklistName: string;
  description?: string | null;
  dueDate?: string | null;
  completedDate?: string | null;
  isCompleted?: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface ComplianceChecklistCreate {
  facility_id: string;
  compliance_type: string;
  checklist_name: string;
  description?: string;
  due_date?: string;
}

// The PATCH applies only the keys sent (exclude_unset) and clears a column on
// an explicit null, so nullable fields accept null for "clear" (pitfall #1).
export interface ComplianceChecklistUpdate {
  facility_id?: string;
  compliance_type?: string;
  checklist_name?: string;
  description?: string | null;
  due_date?: string | null;
  is_completed?: boolean;
  completed_date?: string | null;
}

export interface ComplianceItem {
  id: string;
  organizationId: string;
  checklistId: string;
  // Optional-and-nullable: the backend response schema declares these
  // Optional[...] with no response_model_exclude_none, so FastAPI sends an
  // explicit JSON null (not an omitted key) whenever the item has no value
  // yet — a plain `?:` here would type-check a `null` value straight past a
  // caller that only checked for `undefined`.
  sortOrder?: number | null;
  description: string;
  isCompliant?: boolean | null;
  findings?: string | null;
  correctiveAction?: string | null;
  correctiveActionDeadline?: string | null;
  correctiveActionCompleted: boolean;
  notes?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ComplianceItemCreate {
  description: string;
  sort_order?: number;
  is_compliant?: boolean;
  findings?: string;
  corrective_action?: string;
  corrective_action_deadline?: string;
  corrective_action_completed?: boolean;
  notes?: string;
}

export interface FacilityPhoto {
  id: string;
  facilityId: string;
  fileName?: string;
  mimeType?: string;
  caption?: string;
  isPrimary?: boolean;
  uploadedAt: string;
}

export interface FacilityPhotoCreate {
  facility_id: string;
  file_path: string;
  file_name?: string;
  mime_type?: string;
  caption?: string;
  is_primary?: boolean;
}

export interface FacilityDocument {
  id: string;
  facilityId: string;
  fileName?: string;
  mimeType?: string;
  documentType?: string;
  description?: string;
  documentDate?: string;
  expirationDate?: string;
  uploadedAt: string;
}

export interface FacilityDocumentCreate {
  facility_id: string;
  file_path: string;
  file_name?: string;
  mime_type?: string;
  document_type?: string;
  description?: string;
  document_date?: string;
  expiration_date?: string;
}

export interface Occupant {
  id: string;
  facilityId: string;
  userId?: string;
  unitName: string;
  description?: string;
  contactName?: string;
  effectiveDate?: string;
  endDate?: string;
  isActive?: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface OccupantCreate {
  facility_id: string;
  unit_name: string;
  description?: string;
  contact_name?: string;
  effective_date?: string;
}

/**
 * Update payloads may carry explicit nulls: the backend applies updates with
 * `exclude_unset`, so an omitted key means "leave this alone" and `null`
 * clears the stored value (see CLAUDE.md Pitfall #1). `undefined` values are
 * dropped by JSON serialization, which is how a key is omitted.
 */
export type UpdatePayload<T> = { [K in keyof T]?: T[K] | null | undefined };

// ============================================
// Facilities Service
// ============================================

export const facilitiesService = {
  // Facility Types
  /** Omit `is_active` for both states — which is what the settings screen,
   *  the only place that can reactivate one, needs. */
  async getTypes(params?: { is_active?: boolean }): Promise<FacilityType[]> {
    const response = await api.get<FacilityType[]>('/facilities/types', { params });
    return asArray(response.data);
  },
  async createType(data: FacilityTypeCreate): Promise<FacilityType> {
    const response = await api.post<FacilityType>('/facilities/types', data);
    return response.data;
  },
  async updateType(typeId: string, data: Partial<FacilityTypeCreate>): Promise<FacilityType> {
    const response = await api.patch<FacilityType>(`/facilities/types/${typeId}`, data);
    return response.data;
  },
  async deleteType(typeId: string): Promise<void> {
    await api.delete(`/facilities/types/${typeId}`);
  },

  // Facility Statuses
  async getStatuses(params?: { is_active?: boolean }): Promise<FacilityStatus[]> {
    const response = await api.get<FacilityStatus[]>('/facilities/statuses', { params });
    return asArray(response.data);
  },
  async createStatus(data: FacilityStatusCreate): Promise<FacilityStatus> {
    const response = await api.post<FacilityStatus>('/facilities/statuses', data);
    return response.data;
  },
  async updateStatus(statusId: string, data: Partial<FacilityStatusCreate>): Promise<FacilityStatus> {
    const response = await api.patch<FacilityStatus>(`/facilities/statuses/${statusId}`, data);
    return response.data;
  },
  async deleteStatus(statusId: string): Promise<void> {
    await api.delete(`/facilities/statuses/${statusId}`);
  },

  // Facilities CRUD
  async getFacilities(params?: {
    facility_type_id?: string;
    status_id?: string;
    is_archived?: boolean;
    search?: string;
    skip?: number;
    limit?: number;
  }): Promise<Facility[]> {
    const response = await api.get<Facility[]>('/facilities', { params });
    return asArray(response.data);
  },
  async getDashboardCounts(): Promise<FacilityDashboardCounts> {
    const response = await api.get<FacilityDashboardCounts>('/facilities/dashboard-counts');
    return response.data;
  },
  async getDashboard(): Promise<FacilityDashboardSummary> {
    const response = await api.get<FacilityDashboardSummary>('/facilities/dashboard');
    return response.data;
  },
  async getFacilitiesPage(params?: {
    facility_type_id?: string;
    status_id?: string;
    is_archived?: boolean;
    search?: string;
    skip?: number;
    limit?: number;
  }): Promise<FacilityPage> {
    const response = await api.get<FacilityPage>('/facilities/page', { params });
    return response.data;
  },
  async getFacility(facilityId: string): Promise<Facility> {
    const response = await api.get<Facility>(`/facilities/${facilityId}`);
    return response.data;
  },
  async createFacility(data: FacilityCreate): Promise<Facility> {
    const response = await api.post<Facility>('/facilities', data);
    return response.data;
  },
  async updateFacility(facilityId: string, data: Partial<FacilityCreate>): Promise<Facility> {
    const response = await api.patch<Facility>(`/facilities/${facilityId}`, data);
    return response.data;
  },
  async archiveFacility(facilityId: string): Promise<Facility> {
    const response = await api.post<Facility>(`/facilities/${facilityId}/archive`);
    return response.data;
  },
  async restoreFacility(facilityId: string): Promise<Facility> {
    const response = await api.post<Facility>(`/facilities/${facilityId}/restore`);
    return response.data;
  },

  // Maintenance
  async getMaintenanceRecords(params?: {
    facility_id?: string;
    status?: string;
    skip?: number;
    limit?: number;
  }): Promise<MaintenanceRecord[]> {
    const response = await api.get<MaintenanceRecord[]>('/facilities/maintenance', { params });
    return asArray(response.data);
  },
  /** Server-side filters, search and paging (FAC2-5). */
  async getMaintenancePage(params: {
    facility_id?: string;
    is_completed?: boolean;
    is_overdue?: boolean;
    due_within_days?: number;
    search?: string;
    skip: number;
    limit: number;
  }): Promise<RecordPage<MaintenanceRecord>> {
    const response = await api.get<RecordPage<MaintenanceRecord>>('/facilities/maintenance/page', { params });
    return { ...response.data, items: asArray(response.data?.items) };
  },
  async getMaintenanceRecord(recordId: string): Promise<MaintenanceRecord> {
    const response = await api.get<MaintenanceRecord>(`/facilities/maintenance/${recordId}`);
    return response.data;
  },
  async createMaintenanceRecord(data: MaintenanceRecordCreate): Promise<MaintenanceRecord> {
    const response = await api.post<MaintenanceRecord>('/facilities/maintenance', data);
    return response.data;
  },
  async updateMaintenanceRecord(recordId: string, data: Partial<MaintenanceRecordCreate>): Promise<MaintenanceRecord> {
    const response = await api.patch<MaintenanceRecord>(`/facilities/maintenance/${recordId}`, data);
    return response.data;
  },
  async deleteMaintenanceRecord(recordId: string): Promise<void> {
    await api.delete(`/facilities/maintenance/${recordId}`);
  },

  // Inspections
  async getInspections(params?: { facility_id?: string; skip?: number; limit?: number }): Promise<Inspection[]> {
    const response = await api.get<Inspection[]>('/facilities/inspections', { params });
    return asArray(response.data);
  },
  /** Server-side filters, search and paging (FAC2-5). */
  async getInspectionsPage(params: {
    facility_id?: string;
    result?: InspectionResultFilter;
    search?: string;
    due_within_days?: number;
    skip: number;
    limit: number;
  }): Promise<RecordPage<Inspection>> {
    const response = await api.get<RecordPage<Inspection>>('/facilities/inspections/page', { params });
    return { ...response.data, items: asArray(response.data?.items) };
  },
  async getInspection(inspectionId: string): Promise<Inspection> {
    const response = await api.get<Inspection>(`/facilities/inspections/${inspectionId}`);
    return response.data;
  },
  async createInspection(data: InspectionCreate): Promise<Inspection> {
    const response = await api.post<Inspection>('/facilities/inspections', data);
    return response.data;
  },
  async updateInspection(inspectionId: string, data: Partial<InspectionCreate>): Promise<Inspection> {
    const response = await api.patch<Inspection>(`/facilities/inspections/${inspectionId}`, data);
    return response.data;
  },
  async deleteInspection(inspectionId: string): Promise<void> {
    await api.delete(`/facilities/inspections/${inspectionId}`);
  },

  // Rooms
  async getRooms(params?: {
    facility_id?: string;
    parent_room_id?: string;
    top_level_only?: boolean;
    skip?: number;
    limit?: number;
  }): Promise<Room[]> {
    const response = await api.get<Room[]>('/facilities/rooms', { params });
    return asArray(response.data);
  },
  async getRoom(roomId: string): Promise<Room> {
    const response = await api.get<Room>(`/facilities/rooms/${roomId}`);
    return response.data;
  },
  async createRoom(data: RoomCreate): Promise<Room> {
    const response = await api.post<Room>('/facilities/rooms', data);
    return response.data;
  },
  async updateRoom(roomId: string, data: RoomUpdate): Promise<Room> {
    const response = await api.patch<Room>(`/facilities/rooms/${roomId}`, data);
    return response.data;
  },
  async deleteRoom(roomId: string): Promise<void> {
    await api.delete(`/facilities/rooms/${roomId}`);
  },

  // Maintenance Types
  async getMaintenanceTypes(params?: {
    skip?: number;
    limit?: number;
    /** Both states. The endpoint filters to active by default, which hid a
     *  deactivated type from the settings screen — the only place that can
     *  edit or reactivate it. */
    include_inactive?: boolean;
  }): Promise<MaintenanceType[]> {
    const response = await api.get<MaintenanceType[]>('/facilities/maintenance-types', { params });
    return asArray(response.data);
  },
  async createMaintenanceType(data: {
    name: string;
    description?: string;
    category?: string;
    default_interval_value?: number;
    default_interval_unit?: string;
    is_active?: boolean;
  }): Promise<MaintenanceType> {
    const response = await api.post<MaintenanceType>('/facilities/maintenance-types', data);
    return response.data;
  },
  async updateMaintenanceType(
    typeId: string,
    data: Partial<{
      name: string;
      description?: string;
      category?: string;
      default_interval_value?: number;
      default_interval_unit?: string;
      is_active?: boolean;
      sort_order?: number;
    }>
  ): Promise<MaintenanceType> {
    const response = await api.patch<MaintenanceType>(`/facilities/maintenance-types/${typeId}`, data);
    return response.data;
  },
  async deleteMaintenanceType(typeId: string): Promise<void> {
    await api.delete(`/facilities/maintenance-types/${typeId}`);
  },

  // Building Systems
  async getSystems(params?: { facility_id?: string; skip?: number; limit?: number }): Promise<FacilitySystem[]> {
    const response = await api.get<FacilitySystem[]>('/facilities/systems', { params });
    return asArray(response.data);
  },
  async getSystem(systemId: string): Promise<FacilitySystem> {
    const response = await api.get<FacilitySystem>(`/facilities/systems/${systemId}`);
    return response.data;
  },
  async createSystem(data: FacilitySystemCreate): Promise<FacilitySystem> {
    const response = await api.post<FacilitySystem>('/facilities/systems', data);
    return response.data;
  },
  async updateSystem(systemId: string, data: Partial<FacilitySystemCreate>): Promise<FacilitySystem> {
    const response = await api.patch<FacilitySystem>(`/facilities/systems/${systemId}`, data);
    return response.data;
  },
  async deleteSystem(systemId: string): Promise<void> {
    await api.delete(`/facilities/systems/${systemId}`);
  },

  // Emergency Contacts
  async getEmergencyContacts(params?: {
    facility_id?: string;
    skip?: number;
    limit?: number;
  }): Promise<EmergencyContact[]> {
    const response = await api.get<EmergencyContact[]>('/facilities/emergency-contacts', { params });
    return asArray(response.data);
  },
  async createEmergencyContact(data: EmergencyContactCreate): Promise<EmergencyContact> {
    const response = await api.post<EmergencyContact>('/facilities/emergency-contacts', data);
    return response.data;
  },
  async updateEmergencyContact(contactId: string, data: EmergencyContactUpdate): Promise<EmergencyContact> {
    const response = await api.patch<EmergencyContact>(`/facilities/emergency-contacts/${contactId}`, data);
    return response.data;
  },
  async deleteEmergencyContact(contactId: string): Promise<void> {
    await api.delete(`/facilities/emergency-contacts/${contactId}`);
  },

  // Shutoff Locations
  async getShutoffLocations(params?: {
    facility_id?: string;
    skip?: number;
    limit?: number;
  }): Promise<ShutoffLocation[]> {
    const response = await api.get<ShutoffLocation[]>('/facilities/shutoff-locations', { params });
    return asArray(response.data);
  },
  async createShutoffLocation(data: ShutoffLocationCreate): Promise<ShutoffLocation> {
    const response = await api.post<ShutoffLocation>('/facilities/shutoff-locations', data);
    return response.data;
  },
  async updateShutoffLocation(
    locationId: string,
    data: UpdatePayload<ShutoffLocationCreate>
  ): Promise<ShutoffLocation> {
    const response = await api.patch<ShutoffLocation>(`/facilities/shutoff-locations/${locationId}`, data);
    return response.data;
  },
  async deleteShutoffLocation(locationId: string): Promise<void> {
    await api.delete(`/facilities/shutoff-locations/${locationId}`);
  },

  // Capital Projects
  async getCapitalProjects(params?: {
    facility_id?: string;
    skip?: number;
    limit?: number;
  }): Promise<CapitalProject[]> {
    const response = await api.get<CapitalProject[]>('/facilities/capital-projects', { params });
    return asArray(response.data);
  },
  async getCapitalProject(projectId: string): Promise<CapitalProject> {
    const response = await api.get<CapitalProject>(`/facilities/capital-projects/${projectId}`);
    return response.data;
  },
  async createCapitalProject(data: CapitalProjectCreate): Promise<CapitalProject> {
    const response = await api.post<CapitalProject>('/facilities/capital-projects', data);
    return response.data;
  },
  async updateCapitalProject(projectId: string, data: UpdatePayload<CapitalProjectCreate>): Promise<CapitalProject> {
    const response = await api.patch<CapitalProject>(`/facilities/capital-projects/${projectId}`, data);
    return response.data;
  },
  async deleteCapitalProject(projectId: string): Promise<void> {
    await api.delete(`/facilities/capital-projects/${projectId}`);
  },

  // Insurance Policies
  async getInsurancePolicies(params?: {
    facility_id?: string;
    skip?: number;
    limit?: number;
  }): Promise<InsurancePolicy[]> {
    const response = await api.get<InsurancePolicy[]>('/facilities/insurance-policies', { params });
    return asArray(response.data);
  },
  async getInsurancePolicy(policyId: string): Promise<InsurancePolicy> {
    const response = await api.get<InsurancePolicy>(`/facilities/insurance-policies/${policyId}`);
    return response.data;
  },
  async createInsurancePolicy(data: InsurancePolicyCreate): Promise<InsurancePolicy> {
    const response = await api.post<InsurancePolicy>('/facilities/insurance-policies', data);
    return response.data;
  },
  async updateInsurancePolicy(policyId: string, data: UpdatePayload<InsurancePolicyCreate>): Promise<InsurancePolicy> {
    const response = await api.patch<InsurancePolicy>(`/facilities/insurance-policies/${policyId}`, data);
    return response.data;
  },
  async deleteInsurancePolicy(policyId: string): Promise<void> {
    await api.delete(`/facilities/insurance-policies/${policyId}`);
  },

  // Occupants
  async getOccupants(params?: { facility_id?: string; skip?: number; limit?: number }): Promise<Occupant[]> {
    const response = await api.get<Occupant[]>('/facilities/occupants', { params });
    return asArray(response.data);
  },
  async getOccupant(occupantId: string): Promise<Occupant> {
    const response = await api.get<Occupant>(`/facilities/occupants/${occupantId}`);
    return response.data;
  },
  async createOccupant(data: OccupantCreate): Promise<Occupant> {
    const response = await api.post<Occupant>('/facilities/occupants', data);
    return response.data;
  },
  async updateOccupant(occupantId: string, data: UpdatePayload<OccupantCreate>): Promise<Occupant> {
    const response = await api.patch<Occupant>(`/facilities/occupants/${occupantId}`, data);
    return response.data;
  },
  async deleteOccupant(occupantId: string): Promise<void> {
    await api.delete(`/facilities/occupants/${occupantId}`);
  },

  // Utility Accounts
  async getUtilityAccounts(params?: {
    facility_id?: string;
    skip?: number;
    limit?: number;
  }): Promise<UtilityAccount[]> {
    const response = await api.get<UtilityAccount[]>('/facilities/utility-accounts', { params });
    return asArray(response.data);
  },
  async getUtilityAccount(accountId: string): Promise<UtilityAccount> {
    const response = await api.get<UtilityAccount>(`/facilities/utility-accounts/${accountId}`);
    return response.data;
  },
  async createUtilityAccount(data: UtilityAccountCreate): Promise<UtilityAccount> {
    const response = await api.post<UtilityAccount>('/facilities/utility-accounts', data);
    return response.data;
  },
  async updateUtilityAccount(accountId: string, data: UpdatePayload<UtilityAccountCreate>): Promise<UtilityAccount> {
    const response = await api.patch<UtilityAccount>(`/facilities/utility-accounts/${accountId}`, data);
    return response.data;
  },
  async deleteUtilityAccount(accountId: string): Promise<void> {
    await api.delete(`/facilities/utility-accounts/${accountId}`);
  },

  // Photos
  async getPhotos(params?: { facility_id?: string; skip?: number; limit?: number }): Promise<FacilityPhoto[]> {
    const response = await api.get<FacilityPhoto[]>('/facilities/photos', { params });
    return asArray(response.data);
  },
  async createPhoto(data: FacilityPhotoCreate): Promise<FacilityPhoto> {
    const response = await api.post<FacilityPhoto>('/facilities/photos', data);
    return response.data;
  },
  /**
   * Upload a photo in one step, filed in the facility's Photos folder. Needs a
   * facilities grant only, not documents.manage.
   */
  async uploadPhoto(facilityId: string, file: File, caption?: string): Promise<FacilityPhoto> {
    const form = new FormData();
    form.append('file', file);
    if (caption) form.append('caption', caption);
    const response = await api.post<FacilityPhoto>(`/facilities/${facilityId}/photos/upload`, form, {
      headers: { 'Content-Type': 'multipart/form-data' },
    });
    return response.data;
  },
  async updatePhoto(
    photoId: string,
    data: Partial<Omit<FacilityPhotoCreate, 'caption'>> & { caption?: string | null }
  ): Promise<FacilityPhoto> {
    const response = await api.patch<FacilityPhoto>(`/facilities/photos/${photoId}`, data);
    return response.data;
  },
  async deletePhoto(photoId: string): Promise<void> {
    await api.delete(`/facilities/photos/${photoId}`);
  },

  // Documents
  async getFacilityDocuments(params?: {
    facility_id?: string;
    skip?: number;
    limit?: number;
  }): Promise<FacilityDocument[]> {
    const response = await api.get<FacilityDocument[]>('/facilities/documents', { params });
    return asArray(response.data);
  },
  async createFacilityDocument(data: FacilityDocumentCreate): Promise<FacilityDocument> {
    const response = await api.post<FacilityDocument>('/facilities/documents', data);
    return response.data;
  },
  /**
   * Upload a document in one step, filed in the facility's restricted Facility
   * Documents folder. Needs a facilities grant only, not documents.manage.
   */
  async uploadFacilityDocument(facilityId: string, file: File, documentType?: string): Promise<FacilityDocument> {
    const form = new FormData();
    form.append('file', file);
    if (documentType) form.append('document_type', documentType);
    const response = await api.post<FacilityDocument>(`/facilities/${facilityId}/documents/upload`, form, {
      headers: { 'Content-Type': 'multipart/form-data' },
    });
    return response.data;
  },
  async updateFacilityDocument(
    documentId: string,
    data: Partial<Omit<FacilityDocumentCreate, 'description'>> & { description?: string | null }
  ): Promise<FacilityDocument> {
    const response = await api.patch<FacilityDocument>(`/facilities/documents/${documentId}`, data);
    return response.data;
  },
  async deleteFacilityDocument(documentId: string): Promise<void> {
    await api.delete(`/facilities/documents/${documentId}`);
  },

  // Utility Readings
  async getUtilityReadings(accountId: string, params?: { skip?: number; limit?: number }): Promise<UtilityReading[]> {
    const response = await api.get<UtilityReading[]>(`/facilities/utility-accounts/${accountId}/readings`, { params });
    return asArray(response.data);
  },
  async createUtilityReading(accountId: string, data: UtilityReadingCreate): Promise<UtilityReading> {
    const response = await api.post<UtilityReading>(`/facilities/utility-accounts/${accountId}/readings`, data);
    return response.data;
  },
  async updateUtilityReading(readingId: string, data: Partial<UtilityReadingCreate>): Promise<UtilityReading> {
    const response = await api.patch<UtilityReading>(`/facilities/utility-readings/${readingId}`, data);
    return response.data;
  },
  async deleteUtilityReading(readingId: string): Promise<void> {
    await api.delete(`/facilities/utility-readings/${readingId}`);
  },

  // Access Keys
  async getAccessKeys(params?: { facility_id?: string; skip?: number; limit?: number }): Promise<AccessKey[]> {
    const response = await api.get<AccessKey[]>('/facilities/access-keys', { params });
    return asArray(response.data);
  },
  async getAccessKey(keyId: string): Promise<AccessKey> {
    const response = await api.get<AccessKey>(`/facilities/access-keys/${keyId}`);
    return response.data;
  },
  async createAccessKey(data: AccessKeyCreate): Promise<AccessKey> {
    const response = await api.post<AccessKey>('/facilities/access-keys', data);
    return response.data;
  },
  async updateAccessKey(keyId: string, data: UpdatePayload<AccessKeyCreate>): Promise<AccessKey> {
    const response = await api.patch<AccessKey>(`/facilities/access-keys/${keyId}`, data);
    return response.data;
  },
  async deleteAccessKey(keyId: string): Promise<void> {
    await api.delete(`/facilities/access-keys/${keyId}`);
  },

  // Compliance Checklists
  async getComplianceChecklists(params?: {
    facility_id?: string;
    is_completed?: boolean;
    due_within_days?: number;
    skip?: number;
    limit?: number;
  }): Promise<ComplianceChecklist[]> {
    const response = await api.get<ComplianceChecklist[]>('/facilities/compliance-checklists', { params });
    return asArray(response.data);
  },
  async getComplianceChecklist(checklistId: string): Promise<ComplianceChecklist> {
    const response = await api.get<ComplianceChecklist>(`/facilities/compliance-checklists/${checklistId}`);
    return response.data;
  },
  async createComplianceChecklist(data: ComplianceChecklistCreate): Promise<ComplianceChecklist> {
    const response = await api.post<ComplianceChecklist>('/facilities/compliance-checklists', data);
    return response.data;
  },
  async updateComplianceChecklist(checklistId: string, data: ComplianceChecklistUpdate): Promise<ComplianceChecklist> {
    const response = await api.patch<ComplianceChecklist>(`/facilities/compliance-checklists/${checklistId}`, data);
    return response.data;
  },
  async deleteComplianceChecklist(checklistId: string): Promise<void> {
    await api.delete(`/facilities/compliance-checklists/${checklistId}`);
  },

  // Compliance Items
  async getComplianceItems(checklistId: string): Promise<ComplianceItem[]> {
    const response = await api.get<ComplianceItem[]>(`/facilities/compliance-checklists/${checklistId}/items`);
    return asArray(response.data);
  },
  async createComplianceItem(checklistId: string, data: ComplianceItemCreate): Promise<ComplianceItem> {
    const response = await api.post<ComplianceItem>(`/facilities/compliance-checklists/${checklistId}/items`, data);
    return response.data;
  },
  async updateComplianceItem(itemId: string, data: Partial<ComplianceItemCreate>): Promise<ComplianceItem> {
    const response = await api.patch<ComplianceItem>(`/facilities/compliance-items/${itemId}`, data);
    return response.data;
  },
  async deleteComplianceItem(itemId: string): Promise<void> {
    await api.delete(`/facilities/compliance-items/${itemId}`);
  },
};

// ============================================
// Member Status Service
// ============================================

export interface LeaveOfAbsenceResponse {
  id: string;
  organization_id: string;
  user_id: string;
  leave_type: string;
  reason: string | null;
  start_date: string;
  end_date: string | null;
  granted_by: string | null;
  granted_at: string | null;
  active: boolean;
  exempt_from_training_waiver: boolean;
  linked_training_waiver_id: string | null;
  created_at: string | null;
  updated_at: string | null;
}

export interface TrainingWaiverResponse {
  id: string;
  organization_id: string;
  user_id: string;
  waiver_type: string;
  reason: string | null;
  start_date: string;
  end_date: string | null;
  requirement_ids: string[] | null;
  granted_by: string | null;
  granted_at: string | null;
  active: boolean;
  created_at: string | null;
  updated_at: string | null;
}

/**
 * A room's events whose check-in window is open right now, as resolved by
 * `GET /locations/{id}/display` — the signed-in counterpart of the public
 * kiosk feed. Org-scoped on the server, so an id from another department 404s.
 */
export interface LocationCheckInInfo {
  location_id: string;
  location_name: string;
  current_events: QRCheckInData[];
  has_overlap: boolean;
}

export const locationsService = {
  async getLocations(params?: {
    is_active?: boolean;
    exclude_rooms?: boolean;
    skip?: number;
    limit?: number;
  }): Promise<Location[]> {
    const response = await api.get<Location[]>('/locations', { params });
    return asArray(response.data);
  },

  async getLocation(locationId: string): Promise<Location> {
    const response = await api.get<Location>(`/locations/${locationId}`);
    return response.data;
  },

  async createLocation(data: LocationCreate): Promise<Location> {
    const response = await api.post<Location>('/locations', data);
    return response.data;
  },

  async updateLocation(locationId: string, data: Partial<LocationCreate>): Promise<Location> {
    const response = await api.patch<Location>(`/locations/${locationId}`, data);
    return response.data;
  },

  async deleteLocation(locationId: string): Promise<void> {
    await api.delete(`/locations/${locationId}`);
  },

  async getCurrentCheckIns(locationId: string): Promise<LocationCheckInInfo> {
    // `_skipCache`: the answer is "what is open in this room right now". A
    // member who taps the tag a minute after the window opens must not be
    // told nothing is running because the shared client cached the earlier
    // reply for 30s and served it stale for a further 60s.
    const response = await api.get<LocationCheckInInfo>(`/locations/${locationId}/display`, { _skipCache: true });
    // An empty list here is a claim ("nothing is checking in"), so a body
    // that is not the promised shape must fail rather than read as one.
    return {
      ...response.data,
      current_events: expectArray(response.data?.current_events, 'room check-in events'),
    };
  },

  /** Turn member ID card taps on or off for one room's public kiosk. */
  async setBadgeCheckIn(locationId: string, enabled: boolean): Promise<Location> {
    const response = await api.put<Location>(`/locations/${locationId}/badge-check-in`, { enabled });
    return response.data;
  },

  /** Rotate a location's kiosk display code — the old /display/{code} URL stops working immediately */
  async regenerateDisplayCode(locationId: string): Promise<Location> {
    const response = await api.post<Location>(`/locations/${locationId}/regenerate-display-code`);
    return response.data;
  },
};

// ============================================
// Operational Ranks Service
// ============================================

export interface OperationalRankResponse {
  id: string;
  organization_id: string;
  rank_code: string;
  display_name: string;
  description: string | null;
  sort_order: number;
  is_active: boolean;
  eligible_positions: string[] | null;
  /**
   * How many permissions this rank confers on its own. Rank defaults resolve
   * from a code-level registry keyed by rank_code, not from the rank row, so a
   * rank a department invents for itself confers nothing and reports 0.
   */
  default_permission_count: number;
  /**
   * A rank of the built-in registry. Its default permissions are keyed by its
   * code, so the server refuses to change the code; the display name may
   * change. Custom ranks report false and may be recoded freely.
   */
  is_built_in: boolean;
  created_at: string;
  updated_at: string;
}

export interface OperationalRankCreate {
  rank_code: string;
  display_name: string;
  description?: string;
  sort_order?: number;
  is_active?: boolean;
  eligible_positions?: string[];
}

export interface OperationalRankUpdate {
  rank_code?: string;
  display_name?: string;
  description?: string | null;
  sort_order?: number;
  is_active?: boolean;
  eligible_positions?: string[];
}

export interface RankValidationIssue {
  member_id: string;
  member_name: string;
  rank_code: string;
}

export interface RankValidationResponse {
  issues: RankValidationIssue[];
  total: number;
}

export const ranksService = {
  async getRanks(params?: { is_active?: boolean }): Promise<OperationalRankResponse[]> {
    const response = await api.get<OperationalRankResponse[]>('/operational-ranks', { params });
    return asArray(response.data);
  },

  /**
   * The ladder as the screen that *edits* it must see it: a malformed response
   * throws rather than becoming an empty list.
   *
   * `getRanks` above routes through `asArray` on purpose — a captive portal or
   * proxy error page answers 200 with an HTML body, and every surface that only
   * *displays* ranks (a dropdown, a filter, the elections roster) is better off
   * rendering nothing than dying through the ErrorBoundary.
   *
   * The administration screen is the one place that inverts. There, an empty
   * list is not a degraded view — it is a claim about the database, rendered as
   * "no ranks configured", to an officer who can act on it. `asArray` erases
   * exactly the distinction that screen exists to show, so it reads the
   * response itself and lets the failure stay a failure.
   */
  async getRankLadder(params?: { is_active?: boolean }): Promise<OperationalRankResponse[]> {
    const response = await api.get<OperationalRankResponse[]>('/operational-ranks', { params });
    return expectArray(response.data, 'rank list');
  },

  async getRank(rankId: string): Promise<OperationalRankResponse> {
    const response = await api.get<OperationalRankResponse>(`/operational-ranks/${rankId}`);
    return response.data;
  },

  async createRank(data: OperationalRankCreate): Promise<OperationalRankResponse> {
    const response = await api.post<OperationalRankResponse>('/operational-ranks', data);
    return response.data;
  },

  async updateRank(rankId: string, data: OperationalRankUpdate): Promise<OperationalRankResponse> {
    const response = await api.patch<OperationalRankResponse>(`/operational-ranks/${rankId}`, data);
    return response.data;
  },

  async deleteRank(rankId: string): Promise<void> {
    await api.delete(`/operational-ranks/${rankId}`);
  },

  async reorderRanks(ranks: { id: string; sort_order: number }[]): Promise<OperationalRankResponse[]> {
    const response = await api.post<OperationalRankResponse[]>('/operational-ranks/reorder', { ranks });
    return asArray(response.data);
  },

  async validateRanks(): Promise<RankValidationResponse> {
    const response = await api.get<RankValidationResponse>('/operational-ranks/validate');
    return response.data;
  },
};

// ============================================
// Security Monitoring Service
// ============================================

export interface SecurityStatus {
  timestamp: string;
  overall_status: string;
  alerts: {
    total_last_hour: number;
    by_severity: Record<string, number>;
  };
  metrics: Record<string, unknown>;
}

export interface SecurityAlert {
  id: string;
  alert_type: string;
  threat_level: string;
  message: string;
  timestamp: string;
  acknowledged: boolean;
}
