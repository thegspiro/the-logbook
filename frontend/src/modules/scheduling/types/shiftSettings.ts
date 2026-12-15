/**
 * Shift Settings Types & Constants
 *
 * Interfaces and default values used by the ShiftSettingsPanel and its
 * sub-components (PositionListEditor, ApparatusTypeDefaultsCard, etc.).
 */

import { MedicalClearanceEnforcement } from '../../../constants/enums';

// ─── Built-in position options ───────────────────────────────────────────────

export interface PositionOption {
  value: string;
  label: string;
}

export const BUILTIN_POSITIONS: PositionOption[] = [
  { value: 'officer', label: 'Officer' },
  { value: 'driver', label: 'Driver/Operator' },
  { value: 'firefighter', label: 'Firefighter' },
  { value: 'ems', label: 'EMT' },
  // Not in the default `enabledPositions`. That list is saved from Position
  // Names but has no reader yet: template and shift pickers offer the fixed
  // BUILTIN_POSITION_OPTIONS (which has no Paramedic) plus custom positions,
  // so ticking one there changes nothing, and the card says so. A department
  // that staffs a medic seat adds it as a custom position.
  { value: 'paramedic', label: 'Paramedic' },
  { value: 'probationary', label: 'Probationary' },
  { value: 'volunteer', label: 'Volunteer' },
];

// ─── Default positions per apparatus type ────────────────────────────────────

export const DEFAULT_APPARATUS_TYPE_POSITIONS: Record<string, { positions: string[]; minStaffing: number }> = {
  engine: {
    positions: ['officer', 'driver', 'firefighter', 'firefighter'],
    minStaffing: 4,
  },
  ladder: {
    positions: ['officer', 'driver', 'firefighter', 'firefighter'],
    minStaffing: 4,
  },
  ambulance: { positions: ['driver', 'ems', 'ems'], minStaffing: 2 },
  rescue: {
    positions: ['officer', 'driver', 'firefighter', 'firefighter'],
    minStaffing: 4,
  },
  tanker: { positions: ['driver', 'firefighter'], minStaffing: 2 },
  brush: { positions: ['driver', 'firefighter'], minStaffing: 2 },
  tower: {
    positions: ['officer', 'driver', 'firefighter', 'firefighter'],
    minStaffing: 4,
  },
  hazmat: {
    positions: ['officer', 'driver', 'firefighter', 'firefighter'],
    minStaffing: 4,
  },
  boat: { positions: ['officer', 'driver'], minStaffing: 2 },
  chief: { positions: ['officer'], minStaffing: 1 },
  utility: { positions: ['driver'], minStaffing: 1 },
};

// ─── Default positions per event resource type ───────────────────────────────

export const DEFAULT_RESOURCE_TYPE_POSITIONS: Record<string, { positions: string[]; label: string }> = {
  first_aid_station: { positions: ['ems', 'ems'], label: 'First Aid Station' },
  bicycle_team: { positions: ['ems', 'ems'], label: 'Bicycle Team' },
  command_post: { positions: ['officer', 'captain'], label: 'Command Post' },
  rehab_station: { positions: ['ems', 'firefighter'], label: 'Rehab Station' },
};

// ─── Types ───────────────────────────────────────────────────────────────────

export interface ApparatusTypeDefaults {
  positions: string[];
  minStaffing: number;
}

export interface CustomPosition {
  value: string;
  label: string;
  /** The seat drives the apparatus, so it gets the driver seat's EVOC check. Absent on positions saved before 2026-10-31. */
  drivesApparatus?: boolean | undefined;
  /**
   * Qualification codes (`COURSE_QUALIFICATIONS`) whose holders are eligible
   * for this seat. The server validates and settles them on save and absent
   * means none; saved before 2026-11-04 it is absent.
   */
  qualifications?: string[] | undefined;
}

export interface ResourceTypeDefaults {
  positions: string[];
  label: string;
}

// ─── Shift report & post-shift validation settings (org.settings) ───────────

/**
 * The half of org.settings["shift_reports"] that Scheduling still owns.
 *
 * Its sibling `checklist_timing` is edited in Inventory (Inventory Admin → Checklist
 * Settings) and is deliberately absent here. The panel saves by sending this
 * object under `shift_reports`, and the settings endpoint deep-merges, so a key
 * this type does not carry is a key this panel cannot overwrite — which is what
 * keeps two screens in two modules from reverting each other.
 */
export interface ShiftReportSettings {
  /**
   * Who files a shift's completion reports. `shift_officer` restricts it to
   * the shift's assigned Shift Officer; absent or `any_officer` keeps the
   * original rule, anyone with training.manage.
   */
  authorship: 'any_officer' | 'shift_officer';
  post_shift_validation: {
    enabled: boolean;
    require_officer_report: boolean;
    validation_window_hours: number;
  };
}

export interface ShiftSettings {
  defaultDurationHours: number;
  defaultMinStaffing: number;
  requireAssignmentConfirmation: boolean;
  overtimeThresholdHoursPerWeek: number;
  enabledPositions: string[];
  customPositions: CustomPosition[];
  /**
   * Each seat's "trainer card": seat value (built-in or a custom seat's
   * `value`) -> the qualification code a member must hold to take the real
   * seat while the shift has a training seat beside it. A seat absent from the
   * map has no trainer rule. The server validates the codes and drops entries
   * for seats the department no longer defines.
   */
  trainerQualifications: Record<string, string>;
  /**
   * Seat values (built-in or a custom seat's `value`) a member must be
   * medically cleared for duty to take. The server drops seats the department
   * no longer defines and refuses training seats.
   */
  medicalClearancePositions: string[];
  /**
   * `off` checks nothing; `warn` seats anyone and shows medical screening
   * viewers who is not cleared; `block` also refuses the seat, with an officer
   * override.
   */
  medicalClearanceEnforcement: MedicalClearanceEnforcement;
  apparatusTypeDefaults: Record<string, ApparatusTypeDefaults>;
  resourceTypeDefaults: Record<string, ResourceTypeDefaults>;
}

/**
 * localStorage key for the read-only mirror of the department settings.
 * The backend (/scheduling/shift-settings) is the source of truth; this key
 * is only an offline/API-failure fallback and the source for the one-time
 * migration of pre-backend private copies (see services/shiftSettingsApi.ts).
 *
 * This is a PREFIX, not the key itself: the mirror is written per
 * organization as `scheduling_settings:{orgId}`, so logging into another
 * department on the same browser cannot be served this one's settings. A
 * legacy bare key is deliberately ignored because its owning organization
 * cannot be established safely.
 */
export const SETTINGS_KEY = 'scheduling_settings';

/**
 * The trainer cards a department has until it chooses its own. Mirrors the
 * server's default for `trainerQualifications`, which is the authority.
 */
export const DEFAULT_TRAINER_QUALIFICATIONS: Record<string, string> = {
  driver: 'driver_trainer',
  officer: 'officer_trainer',
};

export const DEFAULT_SETTINGS: ShiftSettings = {
  defaultDurationHours: 12,
  defaultMinStaffing: 4,
  requireAssignmentConfirmation: true,
  overtimeThresholdHoursPerWeek: 48,
  enabledPositions: ['officer', 'driver', 'firefighter', 'ems', 'captain', 'lieutenant'],
  customPositions: [],
  trainerQualifications: { ...DEFAULT_TRAINER_QUALIFICATIONS },
  medicalClearancePositions: [],
  medicalClearanceEnforcement: MedicalClearanceEnforcement.OFF,
  apparatusTypeDefaults: { ...DEFAULT_APPARATUS_TYPE_POSITIONS },
  resourceTypeDefaults: { ...DEFAULT_RESOURCE_TYPE_POSITIONS },
};
