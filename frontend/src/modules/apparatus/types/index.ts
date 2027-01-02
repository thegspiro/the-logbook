/**
 * Apparatus Module Types
 *
 * TypeScript interfaces and types for the Apparatus module.
 */

// =============================================================================
// Enumerations
// =============================================================================

export type ApparatusCategory =
  'fire' | 'ems' | 'rescue' | 'support' | 'command' | 'marine' | 'aircraft' | 'admin' | 'other';

export type DefaultApparatusType =
  | 'engine'
  | 'ladder'
  | 'quint'
  | 'rescue'
  | 'ambulance'
  | 'squad'
  | 'tanker'
  | 'brush'
  | 'hazmat'
  | 'command'
  | 'utility'
  | 'boat'
  | 'atv'
  | 'staff'
  | 'reserve'
  | 'other';

export type DefaultApparatusStatus =
  'in_service' | 'out_of_service' | 'in_maintenance' | 'reserve' | 'on_order' | 'sold' | 'disposed';

export type FuelType = 'gasoline' | 'diesel' | 'electric' | 'hybrid' | 'propane' | 'cng' | 'other';

export const FUEL_TYPE_LABELS: Record<FuelType, string> = {
  gasoline: 'Gasoline',
  diesel: 'Diesel',
  electric: 'Electric',
  hybrid: 'Hybrid',
  propane: 'Propane',
  cng: 'CNG',
  other: 'Other',
};

export type MaintenanceCategory =
  'preventive' | 'repair' | 'inspection' | 'certification' | 'fluid' | 'cleaning' | 'other';

export type MaintenanceIntervalUnit = 'days' | 'weeks' | 'months' | 'years' | 'miles' | 'kilometers' | 'hours';

// =============================================================================
// Apparatus Type
// =============================================================================

export interface ApparatusType {
  id: string;
  organizationId: string | null;
  name: string;
  code: string;
  description: string | null;
  category: ApparatusCategory;
  isSystem: boolean;
  defaultType: DefaultApparatusType | null;
  icon: string | null;
  color: string | null;
  sortOrder: number;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface ApparatusTypeCreate {
  name: string;
  code: string;
  description?: string;
  category?: ApparatusCategory;
  icon?: string;
  color?: string;
  sortOrder?: number;
  isActive?: boolean;
}

export interface ApparatusTypeUpdate {
  name?: string;
  code?: string;
  description?: string;
  category?: ApparatusCategory;
  icon?: string;
  color?: string;
  sortOrder?: number;
  isActive?: boolean;
}

// =============================================================================
// Apparatus Status
// =============================================================================

export interface ApparatusStatus {
  id: string;
  organizationId: string | null;
  name: string;
  code: string;
  description: string | null;
  isSystem: boolean;
  defaultStatus: DefaultApparatusStatus | null;
  isAvailable: boolean;
  isOperational: boolean;
  requiresReason: boolean;
  isArchivedStatus: boolean;
  color: string | null;
  icon: string | null;
  sortOrder: number;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface ApparatusStatusCreate {
  name: string;
  code: string;
  description?: string;
  isAvailable?: boolean;
  isOperational?: boolean;
  requiresReason?: boolean;
  isArchivedStatus?: boolean;
  color?: string;
  icon?: string;
  sortOrder?: number;
  isActive?: boolean;
}

export interface ApparatusStatusUpdate {
  name?: string;
  code?: string;
  description?: string;
  isAvailable?: boolean;
  isOperational?: boolean;
  requiresReason?: boolean;
  isArchivedStatus?: boolean;
  color?: string;
  icon?: string;
  sortOrder?: number;
  isActive?: boolean;
}

// =============================================================================
// Main Apparatus
// =============================================================================

export interface Apparatus {
  id: string;
  organizationId: string;

  // Identification
  unitNumber: string;
  name: string | null;
  vin: string | null;
  licensePlate: string | null;
  licenseState: string | null;
  radioId: string | null;
  assetTag: string | null;

  // Type and Status
  apparatusTypeId: string;
  statusId: string;
  statusReason: string | null;
  statusChangedAt: string | null;
  statusChangedBy: string | null;

  // Vehicle Specifications
  year: number | null;
  make: string | null;
  model: string | null;
  bodyManufacturer: string | null;
  color: string | null;

  // Fuel
  fuelType: FuelType | null;
  fuelCapacityGallons: number | null;

  // Capacity
  seatingCapacity: number | null;
  gvwr: number | null;

  // Staffing
  minStaffing: number;
  crewPositions: string[] | null;

  // EVOC
  requiredEvocLevelId: string | null;

  // Fire/EMS Specifications
  pumpCapacityGpm: number | null;
  tankCapacityGallons: number | null;
  foamCapacityGallons: number | null;
  ladderLengthFeet: number | null;

  // Location
  primaryStationId: string | null;
  currentLocationId: string | null;

  // Usage Tracking
  currentMileage: number | null;
  currentHours: number | null;
  mileageUpdatedAt: string | null;
  hoursUpdatedAt: string | null;

  // Purchase Information
  purchaseDate: string | null;
  purchasePrice: number | null;
  purchaseVendor: string | null;
  purchaseOrderNumber: string | null;
  inServiceDate: string | null;

  // Financing
  isFinanced: boolean;
  financingCompany: string | null;
  financingEndDate: string | null;
  monthlyPayment: number | null;

  // Value Tracking
  originalValue: number | null;
  currentValue: number | null;
  valueUpdatedAt: string | null;
  depreciationMethod: string | null;
  depreciationYears: number | null;
  salvageValue: number | null;

  // Warranty
  warrantyExpiration: string | null;
  extendedWarrantyExpiration: string | null;
  warrantyProvider: string | null;
  warrantyNotes: string | null;

  // Insurance
  insurancePolicyNumber: string | null;
  insuranceProvider: string | null;
  insuranceExpiration: string | null;

  // Registration
  registrationExpiration: string | null;
  inspectionExpiration: string | null;

  // Archive/Disposal
  isArchived: boolean;
  archivedAt: string | null;
  archivedBy: string | null;
  soldDate: string | null;
  soldPrice: number | null;
  soldTo: string | null;
  soldToContact: string | null;
  disposalDate: string | null;
  disposalMethod: string | null;
  disposalReason: string | null;
  disposalNotes: string | null;

  // NFPA
  nfpaTrackingEnabled: boolean;

  // Equipment Check Deficiency Tracking
  hasDeficiency: boolean;
  deficiencySince: string | null;

  // Notes
  description: string | null;
  notes: string | null;

  // Metadata
  createdBy: string | null;
  createdAt: string;
  updatedAt: string;

  // Nested relationships
  apparatusType?: ApparatusType;
  statusRecord?: ApparatusStatus;
  requiredEvocLevel?: EvocLevelListItem;

  /** Sent only by the create or update that made the switch. */
  setupSwitch?: ApparatusSetupSwitch | null;
}

/** What moved to an apparatus from its record on the setup list. */
export interface ApparatusSetupSwitch {
  templates: number;
  shifts: number;
  standingShifts: number;
}

export interface ApparatusListItem {
  id: string;
  unitNumber: string;
  name: string | null;
  year: number | null;
  make: string | null;
  model: string | null;
  apparatusTypeId: string;
  statusId: string;
  primaryStationId: string | null;
  currentMileage: number | null;
  currentHours: number | null;
  minStaffing: number;
  isArchived: boolean;
  hasDeficiency: boolean;
  deficiencySince: string | null;
  requiredEvocLevelId: string | null;
  registrationExpiration: string | null;
  inspectionExpiration: string | null;
  insuranceExpiration: string | null;
  warrantyExpiration: string | null;
  /** The dates above graded by the server, soonest first; empty when archived. */
  expirations: ApparatusExpiration[];
  apparatusType?: ApparatusType;
  statusRecord?: ApparatusStatus;
  requiredEvocLevel?: EvocLevelListItem;
}

/**
 * One recorded expiration date on an apparatus, graded as of the department's
 * today with the fleet summary's "expiring soon" window.
 */
export interface ApparatusExpiration {
  kind: 'inspection' | 'registration' | 'insurance' | 'warranty';
  /** Calendar date, YYYY-MM-DD. */
  expiresOn: string;
  standing: 'expired' | 'expiring_soon' | 'current';
  /** Negative once the date has passed. */
  daysRemaining: number;
}

export interface ApparatusCreate {
  unitNumber: string;
  name?: string | undefined;
  vin?: string | undefined;
  licensePlate?: string | undefined;
  licenseState?: string | undefined;
  radioId?: string | undefined;
  assetTag?: string | undefined;
  apparatusTypeId: string;
  statusId: string;
  statusReason?: string | undefined;
  year?: number | undefined;
  make?: string | undefined;
  model?: string | undefined;
  bodyManufacturer?: string | undefined;
  color?: string | undefined;
  fuelType?: FuelType | undefined;
  fuelCapacityGallons?: number | undefined;
  seatingCapacity?: number | undefined;
  gvwr?: number | undefined;
  minStaffing?: number | undefined;
  crewPositions?: string[] | undefined;
  requiredEvocLevelId?: string | undefined;
  pumpCapacityGpm?: number | undefined;
  tankCapacityGallons?: number | undefined;
  foamCapacityGallons?: number | undefined;
  ladderLengthFeet?: number | undefined;
  primaryStationId?: string | undefined;
  currentLocationId?: string | undefined;
  currentMileage?: number | undefined;
  currentHours?: number | undefined;
  purchaseDate?: string | undefined;
  purchasePrice?: number | undefined;
  purchaseVendor?: string | undefined;
  purchaseOrderNumber?: string | undefined;
  inServiceDate?: string | undefined;
  isFinanced?: boolean | undefined;
  financingCompany?: string | undefined;
  financingEndDate?: string | undefined;
  monthlyPayment?: number | undefined;
  originalValue?: number | undefined;
  currentValue?: number | undefined;
  depreciationMethod?: string | undefined;
  depreciationYears?: number | undefined;
  salvageValue?: number | undefined;
  warrantyExpiration?: string | undefined;
  extendedWarrantyExpiration?: string | undefined;
  warrantyProvider?: string | undefined;
  warrantyNotes?: string | undefined;
  insurancePolicyNumber?: string | undefined;
  insuranceProvider?: string | undefined;
  insuranceExpiration?: string | undefined;
  registrationExpiration?: string | undefined;
  inspectionExpiration?: string | undefined;
  nfpaTrackingEnabled?: boolean | undefined;
  description?: string | undefined;
  notes?: string | undefined;
}

/** Any field may be omitted (leave it) or, when the column allows it, sent as
 * null (clear it): the server applies an update with exclude_unset. */
export type ApparatusUpdate = { [K in keyof ApparatusCreate]?: ApparatusCreate[K] | null } & {
  /** Required by the server when a mileage or engine-hour reading is lowered or cleared. */
  readingCorrectionReason?: string | null | undefined;
};

/** STATUS_REASON_MAX_LENGTH in backend/app/schemas/apparatus.py. */
export const STATUS_REASON_MAX = 1000;

export interface ApparatusStatusChange {
  statusId: string;
  reason?: string;
  currentMileage?: number;
  currentHours?: number;
}

export interface ApparatusArchive {
  disposalMethod: string;
  disposalReason?: string;
  disposalDate?: string;
  disposalNotes?: string;
  soldDate?: string;
  soldPrice?: number;
  soldTo?: string;
  soldToContact?: string;
}

// =============================================================================
// Pagination
// =============================================================================

export interface PaginatedApparatusList {
  items: ApparatusListItem[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
}

// Fields accept an explicit undefined because the store merges a filter
// update into the current filters: leaving a key out keeps its old value.
export interface ApparatusListFilters {
  apparatusTypeId?: string | undefined;
  statusId?: string | undefined;
  primaryStationId?: string | undefined;
  isArchived?: boolean | undefined;
  yearMin?: number | undefined;
  yearMax?: number | undefined;
  make?: string | undefined;
  search?: string | undefined;
  // The dashboard's fleet-readiness tiles link to the list with these; the
  // backend applies each exactly as its tile counts.
  serviceStatus?: 'unavailable' | undefined;
  hasDeficiency?: boolean | undefined;
  inspection?: 'overdue' | undefined;
}

// =============================================================================
// Fleet Summary
// =============================================================================

export interface ApparatusFleetSummary {
  totalApparatus: number;
  inServiceCount: number;
  outOfServiceCount: number;
  inMaintenanceCount: number;
  reserveCount: number;
  archivedCount: number;
  byType: Record<string, number>;
  maintenanceDueSoon: number;
  maintenanceOverdue: number;
  registrationsExpiringSoon: number;
  inspectionsExpiringSoon: number;
  insuranceExpiringSoon: number;
}

// =============================================================================
// Maintenance
// =============================================================================

export interface ApparatusMaintenanceType {
  id: string;
  organizationId: string | null;
  name: string;
  code: string;
  description: string | null;
  category: MaintenanceCategory;
  isSystem: boolean;
  defaultIntervalValue: number | null;
  defaultIntervalUnit: MaintenanceIntervalUnit | null;
  defaultIntervalMiles: number | null;
  defaultIntervalHours: number | null;
  isNfpaRequired: boolean;
  nfpaReference: string | null;
  appliesToTypes: string[] | null;
  sortOrder: number;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface ApparatusMaintenanceTypeCreate {
  name: string;
  code: string;
  description?: string;
  category?: MaintenanceCategory;
  defaultIntervalValue?: number;
  defaultIntervalUnit?: MaintenanceIntervalUnit;
  defaultIntervalMiles?: number;
  defaultIntervalHours?: number;
  isNfpaRequired?: boolean;
  nfpaReference?: string;
  appliesToTypes?: string[];
  sortOrder?: number;
  isActive?: boolean;
}

export type ApparatusMaintenanceTypeUpdate = Partial<ApparatusMaintenanceTypeCreate>;

export interface ApparatusMaintenance {
  id: string;
  organizationId: string;
  apparatusId: string;
  maintenanceTypeId: string;
  scheduledDate: string | null;
  dueDate: string | null;
  completedDate: string | null;
  completedBy: string | null;
  performedBy: string | null;
  isCompleted: boolean;
  isOverdue: boolean;
  description: string | null;
  workPerformed: string | null;
  findings: string | null;
  mileageAtService: number | null;
  hoursAtService: number | null;
  cost: number | null;
  vendor: string | null;
  invoiceNumber: string | null;
  nextDueDate: string | null;
  nextDueMileage: number | null;
  nextDueHours: number | null;
  notes: string | null;
  createdBy: string | null;
  createdAt: string;
  updatedAt: string;
  maintenanceType?: ApparatusMaintenanceType;
}

export interface ApparatusMaintenanceCreate {
  apparatusId: string;
  maintenanceTypeId: string;
  scheduledDate?: string;
  dueDate?: string;
  completedDate?: string;
  performedBy?: string;
  isCompleted?: boolean;
  description?: string;
  workPerformed?: string;
  findings?: string;
  mileageAtService?: number;
  hoursAtService?: number;
  cost?: number;
  vendor?: string;
  invoiceNumber?: string;
  nextDueDate?: string;
  nextDueMileage?: number;
  nextDueHours?: number;
  notes?: string;
}

/**
 * An omitted key leaves the stored value alone; `null` clears it. The backend
 * dumps updates with `exclude_unset`, so the two are not interchangeable.
 * `apparatusId` is absent because the update schema has no such field, and
 * `maintenanceTypeId` / `isCompleted` are NOT NULL columns.
 */
export interface ApparatusMaintenanceUpdate {
  maintenanceTypeId?: string;
  isCompleted?: boolean;
  scheduledDate?: string | null;
  dueDate?: string | null;
  completedDate?: string | null;
  performedBy?: string | null;
  description?: string | null;
  workPerformed?: string | null;
  findings?: string | null;
  mileageAtService?: number | null;
  hoursAtService?: number | null;
  cost?: number | null;
  vendor?: string | null;
  invoiceNumber?: string | null;
  nextDueDate?: string | null;
  nextDueMileage?: number | null;
  nextDueHours?: number | null;
  notes?: string | null;
}

export interface ApparatusMaintenanceDue {
  id: string;
  apparatusId: string;
  apparatusUnitNumber: string;
  maintenanceTypeName: string;
  dueDate: string | null;
  dueMileage: number | null;
  dueHours: number | null;
  isOverdue: boolean;
}

// =============================================================================
// Fuel Log
// =============================================================================

export interface ApparatusFuelLog {
  id: string;
  organizationId: string;
  apparatusId: string;
  fuelDate: string;
  fuelType: FuelType;
  // Decimal columns arrive as JSON strings ("33.000"), not numbers — Pydantic
  // serializes SQL Numeric that way to avoid float rounding. Typed as declared
  // rather than as wished: calling .toFixed() on the string form crashed the
  // Fuel tab for every apparatus that had a fuel log.
  gallons: number | string;
  pricePerGallon: number | string | null;
  totalCost: number | string | null;
  mileageAtFill: number | null;
  hoursAtFill: number | string | null;
  isFullTank: boolean;
  stationName: string | null;
  stationAddress: string | null;
  notes: string | null;
  recordedBy: string | null;
  createdAt: string;
}

export interface ApparatusFuelLogCreate {
  apparatusId: string;
  fuelDate: string;
  fuelType: FuelType;
  gallons: number;
  pricePerGallon?: number;
  totalCost?: number;
  mileageAtFill?: number;
  hoursAtFill?: number;
  isFullTank?: boolean;
  stationName?: string;
  stationAddress?: string;
  notes?: string;
}

// =============================================================================
// EVOC Level
// =============================================================================

export interface EvocLevel {
  id: string;
  organizationId: string | null;
  levelNumber: number;
  name: string;
  code: string;
  description: string | null;
  isCumulative: boolean;
  trainingProgramId: string | null;
  isSystem: boolean;
  sortOrder: number;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface EvocLevelCreate {
  levelNumber: number;
  name: string;
  code: string;
  description?: string | undefined;
  isCumulative?: boolean;
  trainingProgramId?: string | undefined;
  sortOrder?: number;
  isActive?: boolean;
}

/**
 * Update payload — not `Partial<EvocLevelCreate>`.
 *
 * The backend applies updates with `exclude_unset`, so an omitted key means
 * "leave this alone" and only an explicit `null` clears a field. Unlinking a
 * certifying program or wiping a description therefore has to send `null`,
 * which `Partial<EvocLevelCreate>` cannot express.
 */
export interface EvocLevelUpdate {
  levelNumber?: number;
  name?: string;
  code?: string;
  description?: string | null;
  isCumulative?: boolean;
  trainingProgramId?: string | null;
  sortOrder?: number;
  isActive?: boolean;
}

export interface EvocLevelListItem {
  id: string;
  levelNumber: number;
  name: string;
  code: string;
}

// =============================================================================
// Driver Qualification Exception
// =============================================================================

export const DriverExceptionStatus = {
  PENDING: 'pending',
  APPROVED: 'approved',
  DENIED: 'denied',
  REVOKED: 'revoked',
} as const;
export type DriverExceptionStatus = (typeof DriverExceptionStatus)[keyof typeof DriverExceptionStatus];

export const DriverExceptionReason = {
  PARADE: 'parade',
  SPECIAL_EVENT: 'special_event',
  NON_EMERGENCY_TRANSPORT: 'non_emergency_transport',
  MUTUAL_AID: 'mutual_aid',
  OTHER: 'other',
} as const;
export type DriverExceptionReason = (typeof DriverExceptionReason)[keyof typeof DriverExceptionReason];

export const DRIVER_EXCEPTION_REASON_LABELS: Record<string, string> = {
  parade: 'Parade',
  special_event: 'Special event',
  non_emergency_transport: 'Non-emergency transport',
  mutual_aid: 'Mutual aid',
  other: 'Other',
};

export interface DriverException {
  id: string;
  organizationId: string;
  userId: string;
  userName: string | null;
  /** Null means the exception covers any apparatus. */
  apparatusId: string | null;
  apparatusUnitNumber: string | null;
  reason: string;
  justification: string;
  restrictions: string | null;
  validFrom: string;
  validUntil: string;
  status: DriverExceptionStatus;
  requestedBy: string | null;
  requestedByName: string | null;
  requestedAt: string | null;
  reviewedBy: string | null;
  reviewedByName: string | null;
  reviewedAt: string | null;
  reviewNotes: string | null;
}

/** Someone who can approve an exception — names and ranks only; contact
 *  details stay behind the member directory's visibility settings. */
export interface DriverExceptionApprover {
  userId: string;
  userName: string;
  rank: string | null;
}

export interface DriverExceptionCreate {
  userId: string;
  apparatusId?: string | undefined;
  reason: string;
  justification: string;
  restrictions?: string | undefined;
  validFrom: string;
  validUntil: string;
}

export interface EvocEligibilityCheck {
  eligible: boolean;
  warning: string | null;
  requiredLevel: { id: string; levelNumber: number; name: string } | null;
  userLevel: { id: string; levelNumber: number; name: string } | null;
}

// =============================================================================
// Operator
// =============================================================================

/**
 * Snake_case on purpose: the response nests the backend's plain
 * `OperatorRestriction` model, which has no alias generator, so its keys reach
 * the browser unconverted while the operator around it is camelCase. The
 * request side (`OperatorRestrictionInput`) accepts either casing, so the same
 * shape round-trips.
 */
export interface OperatorRestriction {
  type: string;
  description: string;
  is_active: boolean;
}

export interface ApparatusOperator {
  id: string;
  organizationId: string;
  apparatusId: string;
  userId: string;
  evocLevelId: string | null;
  isCertified: boolean;
  certificationDate: string | null;
  certificationExpiration: string | null;
  certifiedBy: string | null;
  licenseTypeRequired: string | null;
  licenseVerified: boolean;
  licenseVerifiedDate: string | null;
  hasRestrictions: boolean;
  restrictions: OperatorRestriction[] | null;
  restrictionNotes: string | null;
  isActive: boolean;
  notes: string | null;
  createdBy: string | null;
  createdAt: string;
  updatedAt: string;
  evocLevel: EvocLevelListItem | null;
  /** Null when the backend did not eager-load the operator's user record. */
  userName: string | null;
}

export interface ApparatusOperatorCreate {
  apparatusId: string;
  userId: string;
  evocLevelId?: string | undefined;
  isCertified?: boolean;
  certificationDate?: string;
  certificationExpiration?: string;
  licenseTypeRequired?: string;
  licenseVerified?: boolean;
  licenseVerifiedDate?: string;
  hasRestrictions?: boolean;
  restrictions?: OperatorRestriction[];
  restrictionNotes?: string;
  isActive?: boolean;
  notes?: string;
}

/** An omitted key leaves the stored value alone; `null` clears it. Booleans are NOT NULL columns. */
export interface ApparatusOperatorUpdate {
  evocLevelId?: string | null;
  isCertified?: boolean;
  certificationDate?: string | null;
  certificationExpiration?: string | null;
  licenseTypeRequired?: string | null;
  licenseVerified?: boolean;
  licenseVerifiedDate?: string | null;
  hasRestrictions?: boolean;
  restrictions?: OperatorRestriction[] | null;
  restrictionNotes?: string | null;
  isActive?: boolean;
  notes?: string | null;
}

// =============================================================================
// Equipment
// =============================================================================

export interface ApparatusEquipment {
  id: string;
  organizationId: string;
  apparatusId: string;
  inventoryItemId: string | null;
  name: string;
  description: string | null;
  quantity: number;
  locationOnApparatus: string | null;
  isMounted: boolean;
  isRequired: boolean;
  serialNumber: string | null;
  assetTag: string | null;
  isPresent: boolean;
  notes: string | null;
  assignedBy: string | null;
  assignedAt: string;
  updatedAt: string;
}

export interface ApparatusEquipmentCreate {
  apparatusId: string;
  inventoryItemId?: string;
  name: string;
  description?: string;
  quantity?: number;
  locationOnApparatus?: string;
  isMounted?: boolean;
  isRequired?: boolean;
  serialNumber?: string;
  assetTag?: string;
  isPresent?: boolean;
  notes?: string;
}

/**
 * An omitted key leaves the stored value alone; `null` clears it. `name`,
 * `quantity` and the booleans are NOT NULL columns.
 */
export interface ApparatusEquipmentUpdate {
  inventoryItemId?: string | null;
  name?: string;
  description?: string | null;
  quantity?: number;
  locationOnApparatus?: string | null;
  isMounted?: boolean;
  isRequired?: boolean;
  serialNumber?: string | null;
  assetTag?: string | null;
  isPresent?: boolean;
  notes?: string | null;
}

// =============================================================================
// Photos and Documents
// =============================================================================

export interface ApparatusPhoto {
  id: string;
  organizationId: string;
  apparatusId: string;
  filePath: string;
  /** The stored document behind the file; null on rows from before uploads. */
  documentId: string | null;
  /** Where to open the file: the apparatus file endpoint, or a legacy HTTP(S) link. Null when there is nothing safe to open. */
  fileUrl: string | null;
  fileName: string;
  fileSize: number | null;
  mimeType: string | null;
  title: string | null;
  description: string | null;
  takenAt: string | null;
  photoType: string | null;
  isPrimary: boolean;
  uploadedBy: string | null;
  uploadedAt: string;
}

/** A document type, and the vehicle sub-folder the server files it in. */
export const APPARATUS_DOCUMENT_TYPES = [
  { value: 'registration', label: 'Registration' },
  { value: 'insurance', label: 'Insurance' },
  { value: 'title', label: 'Title' },
  { value: 'inspection', label: 'Inspection' },
  { value: 'maintenance', label: 'Maintenance record' },
  { value: 'manual', label: 'Manual' },
  { value: 'other', label: 'Other' },
] as const;

export interface ApparatusDocumentUpload {
  file: File;
  title: string;
  documentType: string;
  expirationDate?: string | undefined;
}

export interface ApparatusDocument {
  id: string;
  organizationId: string;
  apparatusId: string;
  filePath: string;
  /** The stored document behind the file; null on rows from before uploads. */
  documentId: string | null;
  /** Where to open the file: the apparatus file endpoint, or a legacy HTTP(S) link. Null when there is nothing safe to open. */
  fileUrl: string | null;
  fileName: string;
  fileSize: number | null;
  mimeType: string | null;
  title: string;
  description: string | null;
  documentType: string;
  expirationDate: string | null;
  documentDate: string | null;
  uploadedBy: string | null;
  uploadedAt: string;
}

// =============================================================================
// NFPA Compliance
// =============================================================================

export const NfpaComplianceStatus = {
  COMPLIANT: 'compliant',
  NON_COMPLIANT: 'non_compliant',
  PENDING: 'pending',
  EXEMPT: 'exempt',
} as const;
export type NfpaComplianceStatus = (typeof NfpaComplianceStatus)[keyof typeof NfpaComplianceStatus];

/** A record on the per-apparatus NFPA compliance list. */
export interface ApparatusNfpaCompliance {
  id: string;
  organizationId: string;
  apparatusId: string;
  standardCode: string;
  sectionReference: string;
  requirementDescription: string;
  isCompliant: boolean;
  complianceStatus: NfpaComplianceStatus;
  lastCheckedDate: string | null;
  lastCheckedBy: string | null;
  nextDueDate: string | null;
  notes: string | null;
  exemptionReason: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ApparatusNfpaComplianceCreate {
  apparatusId: string;
  standardCode: string;
  sectionReference: string;
  requirementDescription: string;
  complianceStatus?: NfpaComplianceStatus | undefined;
  lastCheckedDate?: string | undefined;
  nextDueDate?: string | undefined;
  notes?: string | undefined;
  exemptionReason?: string | undefined;
}

/** Update payload: an explicit null clears a field (CLAUDE.md pitfall 1). */
export interface ApparatusNfpaComplianceUpdate {
  standardCode?: string | undefined;
  sectionReference?: string | undefined;
  requirementDescription?: string | undefined;
  complianceStatus?: NfpaComplianceStatus | undefined;
  lastCheckedDate?: string | null | undefined;
  nextDueDate?: string | null | undefined;
  notes?: string | null | undefined;
  exemptionReason?: string | null | undefined;
}

/** Statuses the server works out; the screen only labels them. */
export type NfpaStanding = 'current' | 'due_soon' | 'overdue' | 'scheduled' | 'never_performed' | NfpaComplianceStatus;

export interface NfpaRequiredMaintenance {
  maintenanceTypeId: string;
  name: string;
  nfpaReference: string | null;
  lastCompletedDate: string | null;
  lastRecordId: string | null;
  nextDueDate: string | null;
  status: NfpaStanding;
}

export interface NfpaComplianceItemStatus {
  record: ApparatusNfpaCompliance;
  status: NfpaStanding;
}

export interface ApparatusNfpaSummary {
  apparatusId: string;
  asOf: string;
  requiredMaintenance: NfpaRequiredMaintenance[];
  complianceItems: NfpaComplianceItemStatus[];
  overdueCount: number;
  dueSoonCount: number;
  neverPerformedCount: number;
}

export interface ApparatusNfpaSettings {
  enabled: boolean;
  defaultForOrganizationType: boolean;
  /** null until the department chooses; then it overrides the default. */
  explicitChoice: boolean | null;
}
