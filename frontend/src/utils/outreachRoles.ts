/**
 * Outreach role presets: the roles an event of a request type usually needs
 * (owner decision, 2026-11-20), kept on each type in Event settings.
 */
import type { EventStaffing, OutreachEventTypeConfig, OutreachRole, StaffingRoleNeed } from '../types/event';

/** "2 × Tour Guide, 1 × Greeter (optional)", naming a role removed from settings by its value. */
export const describePreset = (preset: StaffingRoleNeed[] | undefined, roles: OutreachRole[]): string =>
  (preset ?? [])
    .map(
      (need) =>
        `${need.count} × ${roles.find((r) => r.value === need.role)?.label ?? need.role}${
          need.essential === false ? ' (optional)' : ''
        }`
    )
    .join(', ');

/**
 * The roles a new signup sheet starts from: the type's preset, keeping only
 * roles still configured, or else one of the first configured role.
 */
export const initialRoleNeeds = (
  types: OutreachEventTypeConfig[],
  typeValue: string | null | undefined,
  roles: OutreachRole[]
): StaffingRoleNeed[] => {
  const preset = (types.find((t) => t.value === typeValue)?.default_roles ?? []).filter((need) =>
    roles.some((r) => r.value === need.role)
  );
  if (preset.length > 0) return preset.map((need) => ({ ...need }));
  return roles[0] ? [{ role: roles[0].value, count: 1 }] : [];
};

/** A sheet holds at most this many people (the server refuses more). */
export const MAX_SHEET_SEATS = 50;

/** Every seat the rows ask for. */
export const totalSeats = (needs: StaffingRoleNeed[]): number => needs.reduce((sum, need) => sum + need.count, 0);

/** Whether the server would refuse these rows: a blank count, or too many seats. */
export const staffingNeedsInvalid = (needs: StaffingRoleNeed[]): boolean =>
  totalSeats(needs) > MAX_SHEET_SEATS || needs.some((need) => need.count < 1);

/** Rows as the server takes them: a blanked count is one seat, as the editor shows it. */
export const sheetPayload = (needs: StaffingRoleNeed[]): StaffingRoleNeed[] =>
  needs.map((need) => ({ ...need, count: Math.max(1, need.count) }));

/** Only the roles the department still has configured, copied. */
export const configuredRoleNeeds = (
  needs: StaffingRoleNeed[] | null | undefined,
  roles: OutreachRole[]
): StaffingRoleNeed[] =>
  (needs ?? []).filter((need) => roles.some((r) => r.value === need.role)).map((need) => ({ ...need }));

/**
 * The signup sheet a template saved from an event carries: the live sheet's
 * roles at the size the sheet asks for (not how many are filled), or the
 * roles the event is still waiting to open. A role somebody holds that the
 * sheet no longer asks for (total 0) is left out, as is one the department
 * has removed from its settings, which a template may not name.
 */
export const templateStaffingRoles = (staffing: EventStaffing, roles: OutreachRole[]): StaffingRoleNeed[] => {
  const fromSheet: StaffingRoleNeed[] = staffing.shift_id
    ? staffing.roles
        .filter((role) => role.total > 0)
        .map((role) => ({ role: role.role, count: role.total, essential: role.essential !== false }))
    : (staffing.planned_roles ?? []);
  return configuredRoleNeeds(fromSheet, roles);
};

/** Whole minutes between two instants, or undefined when the end is not after the start. */
export const eventDurationMinutes = (start: string, end: string): number | undefined => {
  const minutes = Math.round((new Date(end).getTime() - new Date(start).getTime()) / 60000);
  return Number.isFinite(minutes) && minutes > 0 ? minutes : undefined;
};
