import { describe, it, expect } from 'vitest';
import {
  configuredRoleNeeds,
  describePreset,
  eventDurationMinutes,
  initialRoleNeeds,
  sheetPayload,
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
