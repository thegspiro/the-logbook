import { describe, it, expect } from 'vitest';
import {
  configuredRoleNeeds,
  describePreset,
  eventDurationMinutes,
  initialRoleNeeds,
  sheetPayload,
  requiredCount,
  roleOpenings,
  templateStaffingRoles,
} from './outreachRoles';

const ROLES = [
  { value: 'tour_guide', label: 'Tour Guide' },
  { value: 'greeter', label: 'Greeter' },
];
const TYPES = [
  {
    value: 'station_tour',
    label: 'Station Tour',
    default_roles: [
      { role: 'tour_guide', count: 2 },
      { role: 'retired_role', count: 1 },
    ],
  },
  { value: 'other', label: 'Other' },
];

describe('outreach role presets', () => {
  it('starts a sheet from the type preset, without roles no longer configured', () => {
    expect(initialRoleNeeds(TYPES, 'station_tour', ROLES)).toEqual([{ role: 'tour_guide', count: 2 }]);
  });

  it('falls back to one of the first role for a type with no preset', () => {
    expect(initialRoleNeeds(TYPES, 'other', ROLES)).toEqual([{ role: 'tour_guide', count: 1 }]);
    expect(initialRoleNeeds(TYPES, undefined, ROLES)).toEqual([{ role: 'tour_guide', count: 1 }]);
    expect(initialRoleNeeds(TYPES, 'other', [])).toEqual([]);
  });

  it('describes a preset by label, and a removed role by its value', () => {
    expect(describePreset(TYPES[0]?.default_roles, ROLES)).toBe('2 × Tour Guide, 1 × retired_role');
    expect(describePreset(undefined, ROLES)).toBe('');
  });

  it('names an optional role as optional', () => {
    expect(
      describePreset(
        [
          { role: 'tour_guide', count: 2 },
          { role: 'greeter', count: 1, essential: false },
        ],
        ROLES
      )
    ).toBe('2 × Tour Guide, 1 × Greeter (optional)');
  });
});

describe('a role that can run on fewer people than it asks for', () => {
  const guides = { role: 'tour_guide', count: 3, essential: true, required: 2 };
  const fill = (filled: number, patch: object = {}) => ({
    total: 3,
    filled,
    remaining: 3 - filled,
    essential: true,
    required: 2,
    ...patch,
  });

  it('says how many are required beside how many are wanted', () => {
    expect(describePreset([guides], ROLES)).toBe('3 × Tour Guide (2 required)');
  });

  it('requires every person unless told otherwise, and none of an optional role', () => {
    expect(requiredCount({ count: 3 })).toBe(3);
    expect(requiredCount({ count: 3, required: 2 })).toBe(2);
    expect(requiredCount({ count: 1, required: 2 })).toBe(1);
    expect(requiredCount({ count: 3, essential: false })).toBe(0);
  });

  it('words what is left by what is still required', () => {
    expect(roleOpenings(fill(0))).toBe('2 needed, 3 open');
    expect(roleOpenings(fill(1))).toBe('1 needed, 2 open');
    expect(roleOpenings(fill(2))).toBe('1 open, optional');
    expect(roleOpenings(fill(0, { required: 3 }))).toBe('3 needed');
    expect(roleOpenings(fill(0, { required: 0, essential: false }))).toBe('3 open, optional');
  });

  it('is kept by a template saved from a live sheet', () => {
    const live = { slots_total: 3, slots_filled: 0, volunteers: [], shift_id: 'sh-1' };
    const role = { role: 'tour_guide', label: 'Tour Guide', ...fill(0) };
    expect(templateStaffingRoles({ ...live, roles: [role] }, ROLES)).toEqual([guides]);
    expect(templateStaffingRoles({ ...live, roles: [{ ...role, required: 3 }] }, ROLES)).toEqual([
      { role: 'tour_guide', count: 3, essential: true },
    ]);
  });
});

describe('a signup sheet carried by a template', () => {
  const sheet = (patch: object) => ({ slots_total: 0, slots_filled: 0, roles: [], volunteers: [], ...patch });
  const row = (role: string, total: number, essential?: boolean) => ({
    role,
    label: role,
    total,
    filled: 0,
    remaining: total,
    ...(essential === undefined ? {} : { essential }),
  });

  it('keeps only roles still configured, as copies', () => {
    const needs = [
      { role: 'tour_guide', count: 2 },
      { role: 'retired_role', count: 1 },
    ];
    const kept = configuredRoleNeeds(needs, ROLES);
    expect(kept).toEqual([{ role: 'tour_guide', count: 2 }]);
    expect(kept[0]).not.toBe(needs[0]);
    expect(configuredRoleNeeds(null, ROLES)).toEqual([]);
    expect(configuredRoleNeeds(undefined, ROLES)).toEqual([]);
  });

  it('sends a blanked count as one seat', () => {
    expect(
      sheetPayload([
        { role: 'tour_guide', count: 0 },
        { role: 'greeter', count: 3, essential: false },
      ])
    ).toEqual([
      { role: 'tour_guide', count: 1 },
      { role: 'greeter', count: 3, essential: false },
    ]);
  });

  it("takes a live sheet's roles at the size the sheet asks for", () => {
    expect(
      templateStaffingRoles(
        sheet({
          shift_id: 'sh-1',
          // Planned roles are ignored once a sheet is live.
          planned_roles: [{ role: 'greeter', count: 9 }],
          roles: [
            { ...row('tour_guide', 2), filled: 2, remaining: 0 },
            row('greeter', 1, false),
            // Held by somebody, no longer asked for.
            { ...row('greeter_extra', 0), filled: 1 },
            // Removed from the department's settings.
            row('retired_role', 1),
          ],
        }),
        ROLES
      )
    ).toEqual([
      { role: 'tour_guide', count: 2, essential: true },
      { role: 'greeter', count: 1, essential: false },
    ]);
  });

  it('takes the roles an event is still waiting to open', () => {
    expect(
      templateStaffingRoles(
        sheet({
          planned_roles: [
            { role: 'greeter', count: 3 },
            { role: 'retired_role', count: 1 },
          ],
        }),
        ROLES
      )
    ).toEqual([{ role: 'greeter', count: 3 }]);
    expect(templateStaffingRoles(sheet({}), ROLES)).toEqual([]);
  });

  it('measures an event in whole minutes, and not at all when it does not run forward', () => {
    expect(eventDurationMinutes('2030-04-15T18:00:00Z', '2030-04-15T20:30:00Z')).toBe(150);
    expect(eventDurationMinutes('2030-04-15T18:00:00Z', '2030-04-15T18:00:00Z')).toBeUndefined();
    expect(eventDurationMinutes('2030-04-15T18:00:00Z', '2030-04-15T17:00:00Z')).toBeUndefined();
    expect(eventDurationMinutes('not a date', '2030-04-15T17:00:00Z')).toBeUndefined();
  });
});
