import type { OperationalRankResponse } from '../services/api';
import type { Role } from '../types/role';
import type { MembershipTierName } from '../types/user';
import { MemberClass, MemberStatus } from '../constants/enums';
import { canonicalMemberStatus, isBuiltinStatus } from './membership';
import { canAssign, isCommittee, mirrorsRank } from './positions';

/**
 * Columns emitted by the downloadable template, in display order.
 *
 * The importer derives its required/recommended sets from this list, so the
 * template can never again ship a file that its own validator rejects.
 * `status` is deliberately absent: the import does not send one, so an
 * account starts Active, or Probationary when its membership status is
 * probationary (the backend's account_status_for_membership). A status column
 * would silently discard whatever the department typed.
 *
 * `membershipType` is absent too. It packs class and status into one word, so
 * beside `memberClass` and `memberStatus` nobody could tell which to fill in.
 * The importer still reads it from a file built on an older template.
 */
export const TEMPLATE_HEADERS = [
  'firstName',
  'lastName',
  'middleName',
  'membershipNumber',
  'username',
  'dateOfBirth',
  'street',
  'city',
  'state',
  'zipCode',
  'primaryPhone',
  'secondaryPhone',
  'email',
  'joinDate',
  'memberClass',
  'memberStatus',
  'rank',
  'role',
  'station',
  'platoon',
  'emergencyName1',
  'emergencyRelationship1',
  'emergencyPhone1',
  'emergencyEmail1',
  'emergencyName2',
  'emergencyRelationship2',
  'emergencyPhone2',
  'emergencyEmail2',
] as const;

type TemplateRow = Partial<Record<(typeof TEMPLATE_HEADERS)[number], string>> & {
  firstName: string;
  lastName: string;
  email: string;
};

/**
 * What this department can put in the columns that name its own records.
 * `null` means the list could not be loaded, which is not the same as empty.
 */
export interface ImportChoices {
  ranks: OperationalRankResponse[] | null;
  roles: Role[] | null;
  stations: string[] | null;
  tiers: MembershipTierName[] | null;
}

/**
 * A `rank` cell -> the rank it means, by lower-cased cell.
 *
 * The server knows a rank by its code, while every screen shows its name.
 * Names go in first, so a name that is also another rank's code reads as the
 * code, which is how the server would read it.
 */
export const rankLookup = (ranks: readonly OperationalRankResponse[]): Map<string, OperationalRankResponse> => {
  const lookup = new Map<string, OperationalRankResponse>();
  ranks.forEach((rank) => lookup.set(rank.display_name.trim().toLowerCase(), rank));
  ranks.forEach((rank) => lookup.set(rank.rank_code.trim().toLowerCase(), rank));
  return lookup;
};

/**
 * The ranks the uploader may give, most senior first, each by its name -- or by
 * its code when the name would be read as a different rank.
 */
export const importableRankNames = (ranks: readonly OperationalRankResponse[]): string[] => {
  const lookup = rankLookup(ranks);
  return ranks
    .filter(canAssign)
    .sort((a, b) => a.sort_order - b.sort_order)
    .map((rank) => (lookup.get(rank.display_name.trim().toLowerCase()) === rank ? rank.display_name : rank.rank_code));
};

/** The roles the `role` column takes: not a rank mirror, and within the uploader's own access. */
export const importableRoles = (roles: readonly Role[]): Role[] =>
  roles.filter((role) => !mirrorsRank(role) && canAssign(role));

/** What the create endpoint takes as a `memberStatus`; it refuses a tier id of any other shape. */
export const MEMBER_STATUS_SHAPE = /^[a-z0-9][a-z0-9_-]{0,49}$/;

/** Tiers that are a standing of their own rather than a renamed built-in status. */
const customTiers = (tiers: readonly MembershipTierName[]): MembershipTierName[] =>
  tiers.filter((tier) => {
    const status = canonicalMemberStatus(tier.id);
    return !!status && !isBuiltinStatus(status) && MEMBER_STATUS_SHAPE.test(status);
  });

/** A tier's name, or its id when the name would be read as a different standing. */
const tierWord = (tier: MembershipTierName, tiers: readonly MembershipTierName[]): string =>
  statusLookup(tiers).get(tier.name.trim().toLowerCase()) === canonicalMemberStatus(tier.id) ? tier.name : tier.id;

/** Everything `memberStatus` takes, spelled the way the column should be filled in. */
export const importableStatuses = (tiers: readonly MembershipTierName[]): string[] => [
  ...Object.values(MemberStatus).filter((status) => status !== MemberStatus.RETIRED),
  ...customTiers(tiers).map((tier) => tierWord(tier, tiers)),
];

const nameKey = (name: string): string => name.trim().toLowerCase();

/** The ids of the tiers a name stands for, when it stands for more than one. */
export const tiersSharingName = (name: string, tiers: readonly MembershipTierName[]): string[] => {
  const ids = new Set(tiers.filter((tier) => nameKey(tier.name) === nameKey(name)).map((tier) => tier.id));
  return ids.size > 1 ? [...ids] : [];
};

/**
 * A `memberStatus` cell -> the value the server stores, by lower-cased cell.
 *
 * Every screen shows a tier by its name ("Senior Member") and the server knows
 * it only by its id, so both are accepted. Ids are entered last: a name that is
 * also another standing's id reads as the id, which is how the server reads it.
 *
 * A tier whose id the server refuses is still here, so its name cannot fall
 * through to a built-in status: check the result against MEMBER_STATUS_SHAPE.
 * A name two tiers share is left out, because nothing says which one was meant.
 */
export const statusLookup = (tiers: readonly MembershipTierName[]): Map<string, string> => {
  const lookup = new Map<string, string>();
  const add = (word: string, status: string | undefined) => {
    const key = nameKey(word);
    if (key && status) lookup.set(key, status);
  };
  Object.values(MemberStatus).forEach((status) => add(`${status} member`, status));
  tiers.forEach((tier) => {
    if (tiersSharingName(tier.name, tiers).length > 0) lookup.delete(nameKey(tier.name));
    else add(tier.name, canonicalMemberStatus(tier.id));
  });
  tiers.forEach((tier) => add(tier.id, canonicalMemberStatus(tier.id)));
  Object.values(MemberStatus).forEach((status) => add(status, status));
  add('active', MemberStatus.REGULAR);
  add('administrative', MemberStatus.REGULAR);
  return lookup;
};

/** Roles worth showing on an example, when the department has them. */
const OFFICER_ROLE_SLUGS = ['training_officer', 'safety_officer', 'apparatus_officer', 'scheduling_officer'];
const ADMINISTRATIVE_ROLE_SLUGS = ['treasurer', 'secretary', 'assistant_secretary', 'historian'];

/**
 * The filled-in rows the template ships with: one member of each kind a roster
 * usually holds, so each column shows the range of values it takes.
 *
 * A row fills in both `memberClass` and `memberStatus` or neither: one without
 * the other reads as though the two were alternatives.
 *
 * Ranks, roles, stations and tiers are the department's own, because those are
 * the columns whose accepted values differ between departments. Every row would
 * pass the import's checks if its member were real; the importer refuses all
 * of them by name and address (`isTemplateExample`), since the import would
 * otherwise create accounts for them when they are left in.
 */
export const templateExamples = (memberRoleName: string, choices: ImportChoices): TemplateRow[] => {
  const ranks = importableRankNames(choices.ranks ?? []);
  // Even spread down the ladder, whatever its length: 0 is the top rung.
  const rankAt = (depth: number): string => ranks[Math.round(depth * (ranks.length - 1))] ?? '';

  const offices = importableRoles(choices.roles ?? []).filter((role) => role.slug !== 'member' && !isCommittee(role));
  const roleNamed = (slugs: readonly string[]): string => {
    for (const slug of slugs) {
      const match = offices.find((role) => role.slug === slug);
      if (match) return match.name;
    }
    return memberRoleName;
  };

  const stations = choices.stations?.length ? choices.stations : ['Station 1', 'Station 2'];
  const stationAt = (index: number): string => stations[index % stations.length] ?? '';

  const tier = customTiers(choices.tiers ?? [])[0];

  return [
    // Every column filled in.
    {
      firstName: 'John',
      lastName: 'Doe',
      middleName: 'Michael',
      membershipNumber: 'FF-001',
      username: 'john.doe',
      dateOfBirth: '1985-03-15',
      street: '123 Main Street, Apt 4',
      city: 'Springfield',
      state: 'IL',
      zipCode: '62701',
      primaryPhone: '(555) 123-4567',
      secondaryPhone: '(555) 987-6543',
      email: 'john.doe@example.com',
      joinDate: '2020-01-15',
      memberClass: MemberClass.OPERATIONAL,
      memberStatus: MemberStatus.REGULAR,
      rank: rankAt(0.85),
      role: memberRoleName,
      station: stationAt(0),
      platoon: 'A',
      emergencyName1: 'Jane Doe',
      emergencyRelationship1: 'Spouse',
      emergencyPhone1: '(555) 234-5678',
      emergencyEmail1: 'jane.doe@example.com',
      emergencyName2: 'Bob Doe',
      emergencyRelationship2: 'Parent',
      emergencyPhone2: '(555) 345-6789',
      emergencyEmail2: 'bob.doe@example.com',
    },
    // An officer: a rank and an office are separate columns.
    {
      firstName: 'Maria',
      lastName: 'Example',
      membershipNumber: 'FF-002',
      username: 'maria.example',
      dateOfBirth: '1979-11-02',
      street: '45 Oak Avenue',
      city: 'Springfield',
      state: 'IL',
      zipCode: '62702',
      primaryPhone: '555-222-0102',
      email: 'maria.example@example.com',
      joinDate: '2008-06-01',
      memberClass: MemberClass.OPERATIONAL,
      memberStatus: MemberStatus.REGULAR,
      rank: rankAt(0.4),
      role: roleNamed(OFFICER_ROLE_SLUGS),
      station: stationAt(1),
      platoon: 'B',
      emergencyName1: 'Luis Example',
      emergencyRelationship1: 'Sibling',
      emergencyPhone1: '555-222-0103',
    },
    // A new member, with dates the way a spreadsheet program saves them.
    {
      firstName: 'Sam',
      lastName: 'Example',
      membershipNumber: 'FF-003',
      username: 'sam.example',
      dateOfBirth: '7/9/2003',
      primaryPhone: '555.222.0104',
      email: 'sam.example@example.com',
      joinDate: '10/1/2026',
      memberClass: MemberClass.OPERATIONAL,
      memberStatus: MemberStatus.PROBATIONARY,
      rank: rankAt(1),
      role: memberRoleName,
      station: stationAt(0),
      platoon: 'C',
      emergencyName1: 'Dana Example',
      emergencyRelationship1: 'Parent',
      emergencyPhone1: '555.222.0105',
      emergencyEmail1: 'dana.example@example.com',
    },
    // A life member who still holds a rank, on a desk line.
    {
      firstName: 'Ruth',
      lastName: 'Example',
      membershipNumber: 'FF-004',
      username: 'ruth.example',
      dateOfBirth: '1958-04-21',
      primaryPhone: '555-222-0106 ext 4',
      email: 'ruth.example@example.com',
      joinDate: '1984-09-12',
      memberClass: MemberClass.OPERATIONAL,
      memberStatus: MemberStatus.LIFE,
      rank: rankAt(0),
      role: memberRoleName,
      station: stationAt(1),
    },
    // An administrative member never has a rank.
    {
      firstName: 'Priya',
      lastName: 'Example',
      membershipNumber: 'AD-001',
      username: 'priya.example',
      primaryPhone: '555-222-0107',
      email: 'priya.example@example.com',
      joinDate: '2019-03-04',
      memberClass: MemberClass.ADMINISTRATIVE,
      memberStatus: MemberStatus.REGULAR,
      role: roleNamed(ADMINISTRATIVE_ROLE_SLUGS),
    },
    // Class and status are separate facts: an administrative member can be a life member.
    {
      firstName: 'Walter',
      lastName: 'Example',
      membershipNumber: 'AD-002',
      username: 'walter.example',
      email: 'walter.example@example.com',
      joinDate: '1990-02-20',
      memberClass: MemberClass.ADMINISTRATIVE,
      memberStatus: MemberStatus.LIFE,
      role: memberRoleName,
    },
    {
      firstName: 'Grace',
      lastName: 'Example',
      membershipNumber: 'SO-001',
      username: 'grace.example',
      email: 'grace.example@example.com',
      memberClass: MemberClass.SOCIAL,
      memberStatus: MemberStatus.HONORARY,
      role: memberRoleName,
    },
    {
      firstName: 'Tyler',
      lastName: 'Example',
      membershipNumber: 'JR-001',
      username: 'tyler.example',
      dateOfBirth: '2010-08-30',
      email: 'tyler.example@example.com',
      joinDate: '2026-01-10',
      memberClass: MemberClass.OPERATIONAL,
      memberStatus: MemberStatus.JUNIOR,
      role: memberRoleName,
      station: stationAt(0),
    },
    // One of the department's own tiers when it has any.
    {
      firstName: 'Derek',
      lastName: 'Example',
      membershipNumber: 'FF-005',
      username: 'derek.example',
      email: 'derek.example@example.com',
      joinDate: '2001-05-05',
      memberClass: MemberClass.OPERATIONAL,
      memberStatus: tier ? tierWord(tier, choices.tiers ?? []) : MemberStatus.LIFE,
      rank: tier ? rankAt(0.6) : '',
      role: memberRoleName,
      station: stationAt(1),
    },
    // Only the three required columns.
    { firstName: 'Alex', lastName: 'Example', email: 'alex.example@example.com' },
  ];
};

const identity = (row: { firstName: string; lastName: string; email: string }): string =>
  [row.firstName, row.lastName, row.email].map((value) => value.trim().toLowerCase()).join('|');

const EXAMPLE_IDENTITIES: ReadonlySet<string> = new Set(
  templateExamples('', { ranks: null, roles: null, stations: null, tiers: null }).map(identity)
);

/**
 * Whether a row is one of the template's own. Name and address must all match,
 * so a real member who happens to be called John Doe is not turned away.
 */
export const isTemplateExample = (row: { firstName: string; lastName: string; email: string }): boolean =>
  EXAMPLE_IDENTITIES.has(identity(row));

/** The template file's cells, header row first. */
export const templateRows = (memberRoleName: string, choices: ImportChoices): string[][] => [
  [...TEMPLATE_HEADERS],
  ...templateExamples(memberRoleName, choices).map((row) => TEMPLATE_HEADERS.map((header) => row[header] ?? '')),
];
