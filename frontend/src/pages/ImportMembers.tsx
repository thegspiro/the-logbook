import React, { useState, useRef, useEffect } from 'react';
import { Link } from 'react-router';
import { Upload, Download, FileText, CheckCircle, AlertTriangle, ArrowRight } from 'lucide-react';
import toast from 'react-hot-toast';
import { CSVMemberRow } from '../types/member';
import {
  userService,
  roleService,
  organizationService,
  ranksService,
  locationsService,
  memberStatusService,
} from '../services/api';
import type { OperationalRankResponse } from '../services/api';
import type { MembershipTierName } from '../types/user';
import { canAssign, CANNOT_ASSIGN_REASON, mirrorsRank } from '../utils/positions';
import { getErrorMessage } from '@/utils/errorHandling';
import { countOf } from '../utils/countOf';
import { formatNumber } from '../utils/dateFormatting';
import { buildCsv, downloadCsv } from '../utils/csv';
import { displayNameOf } from '../utils/memberName';
import { canonicalMemberStatus, isAdministrativeMember, memberClassAndStatusFor } from '../utils/membership';
import { isValidMemberPhone } from '../utils/memberPhone';
import {
  MEMBER_STATUS_SHAPE,
  TEMPLATE_HEADERS,
  importableRankNames,
  importableRoles,
  importableStatuses,
  isTemplateExample,
  rankLookup,
  statusLookup,
  tiersSharingName,
  templateRows,
} from '../utils/memberImportTemplate';
import type { ImportChoices } from '../utils/memberImportTemplate';
import ImportColumnGuide from '../components/members/ImportColumnGuide';
import ImportRowFixer from '../components/members/ImportRowFixer';
import type { AddressReading, ImportColumn, RefusedRow, RowCorrection } from '../components/members/ImportRowFixer';
import { MemberClass, MemberStatus } from '../constants/enums';

/**
 * One rejected row: why it was rejected, and the cells it was rejected from.
 *
 * The cells are kept verbatim so the downloadable error report can hand the
 * original row back for correction. A rejection the uploader cannot act on is
 * worth nothing, and "row 3 failed" without the row is exactly that.
 */
interface RowIssue extends RefusedRow {
  cells: string[];
}

/** A reason a row cannot be created, and the columns that would settle it. */
interface Problem {
  reason: string;
  columns: ImportColumn[];
}

interface ValidRow {
  line: number;
  data: CSVMemberRow;
  cells: string[];
}

/**
 * The verdict on every data row, reached before a single member is created.
 *
 * Validation used to run inside the import loop, so row 21's problem surfaced
 * only after rows 1-20 had already been created — the uploader could not see
 * the scale of the problem until the database had been half-written.
 */
interface Preflight {
  headerRow: string[];
  total: number;
  valid: ValidRow[];
  invalid: RowIssue[];
}

interface ImportResult {
  success: number;
  /** Pre-flight rejections and server-side failures, as one list. */
  issues: RowIssue[];
}

/** Rows shown in the preview table; a longer file says how many it holds. */
const PREVIEW_ROWS = 5;

/**
 * Only these three are enforced as hard requirements, because they are the only
 * fields `AdminUserCreate` rejects a request without. Membership numbers are
 * auto-assigned server-side when omitted, and every other column maps to an
 * Optional backend field — blocking the upload on them turns a partial roster
 * into an unimportable one.
 */
const REQUIRED_HEADERS = ['firstname', 'lastname', 'email'] as const;

/**
 * `departmentId` is the legacy spelling of `membershipNumber` from earlier
 * versions of this template. Accept either so rosters built from an older
 * download still import.
 */
const MEMBERSHIP_NUMBER_HEADERS = ['membershipnumber', 'departmentid'] as const;

/**
 * Column names are matched on this normalized form, so a roster exported from
 * another system ("First Name", "membership_number", "Join-Date") lines up with
 * the template's camelCase spelling instead of being reported as a missing
 * required column. The leading BOM strip is belt-and-braces: `Blob.text()`
 * already removes it, but a file read through another path would otherwise
 * leave it glued to the first header and fail the required-column check.
 */
const normalizeHeader = (header: string): string =>
  header
    .replace(/^\uFEFF/, '')
    .trim()
    .toLowerCase()
    .replace(/[\s_-]+/g, '');

/**
 * The screens label these two "Member class" and "Membership status", so a
 * column headed with either word is read rather than ignored.
 */
const MEMBERSHIP_HEADER_ALIASES: Readonly<Record<string, string>> = {
  membershipclass: 'memberclass',
  membershipstatus: 'memberstatus',
};

/** The normalized header row. An alias yields when the template's own column is there too. */
const readHeaders = (headerRow: string[]): string[] => {
  const headers = headerRow.map(normalizeHeader);
  return headers.map((header) => {
    const column = MEMBERSHIP_HEADER_ALIASES[header];
    return column && !headers.includes(column) ? column : header;
  });
};

const OPTIONAL_HEADERS = TEMPLATE_HEADERS.filter(
  (h) => !(REQUIRED_HEADERS as readonly string[]).includes(normalizeHeader(h))
);

/**
 * The older templates' single column for class and status together. Read so a
 * file built on one does not import every member as regular, but no longer
 * offered: see TEMPLATE_HEADERS.
 */
const MEMBERSHIP_TYPE_HEADER = 'membershiptype';

/**
 * Every column this importer reads. A column outside this set is dropped, so it
 * is named back to the uploader rather than discarded in silence — a roster
 * exported from another system routinely carries columns (`status`,
 * `certifications`, `notes`) that look imported because the upload succeeds.
 */
const RECOGNIZED_HEADERS: readonly string[] = [
  ...TEMPLATE_HEADERS.map(normalizeHeader),
  ...MEMBERSHIP_NUMBER_HEADERS,
  MEMBERSHIP_TYPE_HEADER,
];

/**
 * `status` earns a specific note instead of the generic one: unlike a stray
 * column, it names a member property the app really has, so "ignored" is
 * surprising without the reason. POST /users has no status field — every member
 * is created Active and adjusted afterwards.
 */
const STATUS_HEADER = 'status';

/**
 * What the older `membershipType` column accepts: the choices the
 * create endpoint can express as a class/status pair. `active` is taken as a spelling of `regular`, because the edit page
 * labels that standing "Active". Without the column every imported member was
 * a regular operational member and nothing in the file could say otherwise.
 */
const MEMBERSHIP_TYPE_VALUES = ['probationary', 'regular', 'active', 'life', 'administrative'] as const;
const MEMBERSHIP_TYPE_HELP = 'probationary, regular, life or administrative';

/**
 * The two columns that state the pair directly, for a standing `membershipType`
 * cannot spell (an administrative life member, a department tier). Either
 * overrides what `membershipType` implies. `memberStatus` is checked against the
 * department's own tiers in `runPreflight`; the shape alone is checked when they
 * could not be loaded, and the create endpoint then refuses an unknown one.
 */
const MEMBER_CLASS_VALUES = Object.values(MemberClass) as readonly string[];

/**
 * Length ceilings copied from `AdminUserCreate` and `EmergencyContact`.
 *
 * Checked here so an over-long cell is reported as the column, its length and
 * the limit. The server's own answer is "Value is too long.", which names
 * neither the column nor the ceiling.
 */
const FIELD_LIMITS: Partial<Record<keyof CSVMemberRow, number>> = {
  firstName: 100,
  lastName: 100,
  middleName: 100,
  membershipNumber: 50,
  username: 100,
  street: 255,
  city: 100,
  state: 50,
  zipCode: 20,
  primaryPhone: 20,
  secondaryPhone: 20,
  rank: 100,
  station: 100,
  platoon: 20,
  emergencyName1: 100,
  emergencyRelationship1: 50,
  emergencyPhone1: 20,
  emergencyName2: 100,
  emergencyRelationship2: 50,
  emergencyPhone2: 20,
};

/** Values named in a refusal before it points at the full list on the page. */
const LISTED_VALUES = 12;

/** "Chief, Captain, Lieutenant": what the column would have taken, so the fix is in the reason. */
const oneOf = (values: readonly string[]): string => {
  const rest = values.length - LISTED_VALUES;
  return rest > 0
    ? `${values.slice(0, LISTED_VALUES).join(', ')} or another listed under “What each column accepts”`
    : values.join(', ');
};

const PHONE_COLUMNS = ['primaryPhone', 'secondaryPhone', 'emergencyPhone1', 'emergencyPhone2'] as const;

const EMAIL_COLUMNS = ['email', 'emergencyEmail1', 'emergencyEmail2'] as const;

/**
 * Deliberately permissive. Its job is to catch a phone number or a name sitting
 * in an email column — the signature of a shifted row — not to out-guess the
 * server's RFC-grade parser and reject an address the API would have accepted.
 */
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Seven or more digits and no `@`: the tell of a phone number in a shifted row. */
const looksLikePhone = (value: string): boolean => !value.includes('@') && (value.match(/\d/g) ?? []).length >= 7;

/**
 * Excel rewrites an ISO date cell into the workstation's locale format the
 * moment the template is opened and saved, so a filled-in roster comes back
 * with `3/15/1985` where the template showed `1985-03-15`. The API binds these
 * columns to a Pydantic `date`, which accepts ISO only — without this every row
 * of an Excel-edited file fails with an opaque 422.
 *
 * `latestYear` is the last year the column can hold, which settles a two-digit
 * year: `65` in a birth date is 1965, because nobody was born in 2065.
 *
 * Returns the ISO form, or null when the value is not a date this importer
 * recognizes.
 */
const toIsoDate = (value: string, latestYear: number): string | null => {
  const trimmed = value.trim();

  const iso = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(trimmed);
  const us = /^(\d{1,2})[/-](\d{1,2})[/-](\d{2}|\d{4})$/.exec(trimmed);

  let year: number;
  let month: number;
  let day: number;

  if (iso) {
    year = Number(iso[1] ?? '');
    month = Number(iso[2] ?? '');
    day = Number(iso[3] ?? '');
  } else if (us) {
    month = Number(us[1] ?? '');
    day = Number(us[2] ?? '');
    const rawYear = us[3] ?? '';
    year = Number(rawYear);
    if (rawYear.length === 2) year += 2000 + year > latestYear ? 1900 : 2000;
  } else {
    return null;
  }

  // Rejects overflow dates (2025-02-30) that would otherwise roll forward.
  const parsed = new Date(Date.UTC(year, month - 1, day));
  if (parsed.getUTCFullYear() !== year || parsed.getUTCMonth() !== month - 1 || parsed.getUTCDate() !== day) {
    return null;
  }

  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
};

/**
 * The last year each date column can hold: a birth date is never in the future,
 * and a join date may be recorded shortly before the member starts.
 */
const birthDateToIso = (value: string): string | null => toIsoDate(value, new Date().getFullYear());
const joinDateToIso = (value: string): string | null => toIsoDate(value, new Date().getFullYear() + 1);

/**
 * One parsed record: its cells, plus the 1-based line the record started on.
 *
 * The line is tracked during the scan rather than inferred from the record's
 * position, because a quoted field may contain newlines — which puts record 12
 * somewhere well below line 13. An error has to name a line the uploader can
 * actually find in the file.
 */
interface CsvRecord {
  cells: string[];
  line: number;
}

/**
 * Minimal RFC 4180 parser. A plain `split(',')` shifts every column right of a
 * quoted address ("123 Main St, Apt 4") — which surfaces as bogus "missing
 * required field" errors on rows that are actually well-formed.
 */
const parseCsv = (text: string): CsvRecord[] => {
  const records: CsvRecord[] = [];
  let cells: string[] = [];
  let field = '';
  let inQuotes = false;
  let line = 1;
  let recordLine = 1;

  for (let i = 0; i < text.length; i++) {
    const char = text[i];

    if (inQuotes) {
      if (char === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        if (char === '\n') line++;
        field += char;
      }
      continue;
    }

    if (char === '"') {
      inQuotes = true;
    } else if (char === ',') {
      cells.push(field);
      field = '';
    } else if (char === '\n' || char === '\r') {
      // Treat CRLF as a single terminator.
      if (char === '\r' && text[i + 1] === '\n') i++;
      cells.push(field);
      records.push({ cells, line: recordLine });
      cells = [];
      field = '';
      line++;
      recordLine = line;
    } else {
      field += char;
    }
  }

  if (field.length > 0 || cells.length > 0) {
    cells.push(field);
    records.push({ cells, line: recordLine });
  }

  return records;
};

const isBlankRow = (cells: string[]): boolean => cells.every((cell) => cell.trim() === '');

const cell = (row: string[], headers: string[], name: string): string | undefined => {
  const index = headers.indexOf(name);
  if (index === -1) return undefined;
  return row[index]?.trim();
};

const buildRow = (row: string[], headers: string[]): CSVMemberRow => ({
  firstName: cell(row, headers, 'firstname') || '',
  lastName: cell(row, headers, 'lastname') || '',
  middleName: cell(row, headers, 'middlename'),
  membershipNumber: MEMBERSHIP_NUMBER_HEADERS.map((h) => cell(row, headers, h)).find((v) => v) || '',
  username: cell(row, headers, 'username'),
  dateOfBirth: cell(row, headers, 'dateofbirth'),
  street: cell(row, headers, 'street') || '',
  city: cell(row, headers, 'city') || '',
  state: cell(row, headers, 'state') || '',
  zipCode: cell(row, headers, 'zipcode') || '',
  primaryPhone: cell(row, headers, 'primaryphone') || '',
  secondaryPhone: cell(row, headers, 'secondaryphone'),
  email: cell(row, headers, 'email') || '',
  joinDate: cell(row, headers, 'joindate') || '',
  status: cell(row, headers, 'status'),
  membershipType: cell(row, headers, 'membershiptype'),
  memberClass: cell(row, headers, 'memberclass'),
  memberStatus: cell(row, headers, 'memberstatus'),
  rank: cell(row, headers, 'rank'),
  role: cell(row, headers, 'role'),
  station: cell(row, headers, 'station'),
  platoon: cell(row, headers, 'platoon'),
  emergencyName1: cell(row, headers, 'emergencyname1') || '',
  emergencyRelationship1: cell(row, headers, 'emergencyrelationship1') || '',
  emergencyPhone1: cell(row, headers, 'emergencyphone1') || '',
  emergencyEmail1: cell(row, headers, 'emergencyemail1'),
  emergencyName2: cell(row, headers, 'emergencyname2'),
  emergencyRelationship2: cell(row, headers, 'emergencyrelationship2'),
  emergencyPhone2: cell(row, headers, 'emergencyphone2'),
  emergencyEmail2: cell(row, headers, 'emergencyemail2'),
});

const usernameFromEmail = (email: string): string =>
  (email.split('@')[0] ?? '').toLowerCase().replace(/[^a-z0-9_]/g, '_');

/**
 * Every reason this row cannot be created, not just the first one found.
 *
 * Returning on the first problem means a row with three bad cells takes three
 * upload-fix-upload cycles to clear. Each reason names the column and the
 * offending value, because a reason the uploader cannot map back to a cell is
 * no better than no reason at all.
 */
/** The class/status pair a row states, as the create endpoint takes it. */
const classificationFor = (
  data: CSVMemberRow
): { member_class?: string | undefined; member_status?: string | undefined } => {
  const fused = data.membershipType?.trim()
    ? memberClassAndStatusFor(data.membershipType.trim().toLowerCase())
    : { member_class: undefined, member_status: undefined };
  const memberClass = data.memberClass?.trim().toLowerCase() || fused.member_class;
  const memberStatus = canonicalMemberStatus(data.memberStatus) || fused.member_status;
  // Create payload: a blank is omitted, never sent as '' (CLAUDE.md #1). The
  // endpoint reads a lone half as a statement about the pair, so when only
  // one is stated the other is filled from the fused word's default.
  if (!memberClass && !memberStatus) return {};
  return {
    member_class: memberClass || MemberClass.OPERATIONAL,
    member_status: memberStatus || 'regular',
  };
};

const validateRow = (data: CSVMemberRow, statuses: ReadonlyMap<string, string>): Problem[] => {
  const problems: Problem[] = [];
  const add = (columns: ImportColumn[], reason: string) => problems.push({ reason, columns });

  const missing = (
    [
      ['firstName', data.firstName],
      ['lastName', data.lastName],
      ['email', data.email],
    ] as const
  )
    .filter(([, value]) => !value)
    .map(([column]) => column);
  if (missing.length > 0) {
    add(missing, `Missing required ${missing.length === 1 ? 'field' : 'fields'}: ${missing.join(', ')}`);
  }

  for (const column of EMAIL_COLUMNS) {
    const value = data[column];
    if (!value || EMAIL_PATTERN.test(value)) continue;
    add(
      [column],
      `${column} “${value}” is not an email address` +
        (looksLikePhone(value) ? " — that looks like a phone number, so this row's columns are probably shifted" : '')
    );
  }

  for (const column of PHONE_COLUMNS) {
    const value = data[column];
    if (value && !isValidMemberPhone(value)) {
      add(
        [column],
        `${column} “${value}” is not a phone number — use 7 to 15 digits, with an optional extension, such as 703-555-0101 ext 4`
      );
    }
  }

  for (const [column, max] of Object.entries(FIELD_LIMITS)) {
    const value = data[column as keyof CSVMemberRow];
    if (max !== undefined && value && value.length > max) {
      add([column as ImportColumn], `${column} is ${value.length} characters long; the limit is ${max}`);
    }
  }

  // The API's minimum is 3 characters, and an omitted username is derived from
  // the email's local part — so a two-letter mailbox fails a column the file
  // never had.
  const username = data.username || (data.email ? usernameFromEmail(data.email) : '');
  if (username && username.length < 3) {
    add(
      ['username'],
      data.username
        ? `username “${username}” is under the 3-character minimum`
        : `username “${username}”, derived from email “${data.email}”, is under the 3-character minimum — add a username column for this member`
    );
  }

  // What sign-in accepts, so the API refuses anything else.
  if (data.username && !/^[a-zA-Z0-9._-]+$/.test(data.username)) {
    add(['username'], `username "${data.username}" can only have letters, numbers, dots, hyphens and underscores`);
  }

  // EmergencyContact requires name, relationship and phone together; a partial
  // contact is rejected by the API rather than saved with blanks.
  for (const [label, columns, name, relationship, phone, email] of [
    [
      'Emergency contact 1',
      ['emergencyName1', 'emergencyRelationship1', 'emergencyPhone1', 'emergencyEmail1'],
      data.emergencyName1,
      data.emergencyRelationship1,
      data.emergencyPhone1,
      data.emergencyEmail1,
    ],
    [
      'Emergency contact 2',
      ['emergencyName2', 'emergencyRelationship2', 'emergencyPhone2', 'emergencyEmail2'],
      data.emergencyName2,
      data.emergencyRelationship2,
      data.emergencyPhone2,
      data.emergencyEmail2,
    ],
  ] as const) {
    if (!name && !relationship && !phone && !email) continue;
    const absent = [name ? '' : columns[0], relationship ? '' : columns[1], phone ? '' : columns[2]].filter(Boolean);
    if (absent.length > 0) {
      add(
        // All four, so a contact that should not be there can be cleared too.
        [...columns],
        `${label}${name ? ` “${name}”` : ''} is missing ${absent.join(' and ')} — name, relationship and phone are stored together or not at all`
      );
    }
  }

  for (const [column, value, toIso] of [
    ['dateOfBirth', data.dateOfBirth, birthDateToIso],
    ['joinDate', data.joinDate, joinDateToIso],
  ] as const) {
    if (value && toIso(value) === null) {
      add([column], `${column} “${value}” is not a recognized date — use YYYY-MM-DD or MM/DD/YYYY`);
    }
  }

  const membershipType = data.membershipType?.trim().toLowerCase();
  if (membershipType && !(MEMBERSHIP_TYPE_VALUES as readonly string[]).includes(membershipType)) {
    add(
      ['membershipType', 'memberStatus'],
      `membershipType “${data.membershipType}” is not one of ${MEMBERSHIP_TYPE_HELP} — clear it and use memberStatus for any other standing`
    );
  }
  const memberClass = data.memberClass?.trim().toLowerCase();
  if (memberClass && !MEMBER_CLASS_VALUES.includes(memberClass)) {
    add(
      statuses.has(memberClass) ? ['memberClass', 'memberStatus'] : ['memberClass'],
      statuses.has(memberClass)
        ? `memberClass “${data.memberClass}” is a membership status — put it in the memberStatus column instead`
        : `memberClass “${data.memberClass}” is not one of operational, administrative or social`
    );
  }
  // The create endpoint refuses this pair; the same helper greys out Add
  // Member's rank field, so the two screens agree on who is administrative.
  if (data.rank?.trim() && isAdministrativeMember(data.memberClass, data.membershipType)) {
    add(
      // Whichever column made the member administrative, beside the rank.
      ['rank', data.memberClass?.trim() ? 'memberClass' : 'membershipType'],
      `rank “${data.rank}” is set on an administrative member, who holds no operational rank — clear the rank or make the member operational`
    );
  }

  return problems;
};

/**
 * The organization's current members, indexed by the three values a new member
 * cannot reuse. Each map holds a display name, so a collision can say who owns
 * the value rather than only that one exists.
 */
interface ExistingMembers {
  byEmail: Map<string, string>;
  byUsername: Map<string, string>;
  byMembershipNumber: Map<string, string>;
}

const describeMember = (member: {
  full_name?: string | undefined;
  display_name?: string | undefined;
  first_name?: string | undefined;
  last_name?: string | undefined;
  preferred_name?: string | null | undefined;
  username: string;
}): string => displayNameOf(member) || member.username;

/**
 * Indexes the roster so a row that collides with an existing member is caught
 * before the import runs.
 *
 * Without this the collision surfaces as the API's "Email already exists" on
 * that one row, partway through a write — the worst moment to learn it, and the
 * usual outcome of re-uploading a file after fixing a few rows. Emails are
 * omitted from the response when the organization hides contact information, in
 * which case that dimension simply goes unchecked and the server still catches
 * it.
 */
const indexExistingMembers = (
  members: Array<{
    email?: string | undefined;
    username: string;
    membership_number?: string | undefined;
    full_name?: string | undefined;
    display_name?: string | undefined;
    first_name?: string | undefined;
    last_name?: string | undefined;
    preferred_name?: string | null | undefined;
  }>
): ExistingMembers => {
  const index: ExistingMembers = {
    byEmail: new Map<string, string>(),
    byUsername: new Map<string, string>(),
    byMembershipNumber: new Map<string, string>(),
  };

  for (const member of members) {
    const name = describeMember(member);
    if (member.email) index.byEmail.set(member.email.trim().toLowerCase(), name);
    if (member.username) index.byUsername.set(member.username.trim().toLowerCase(), name);
    if (member.membership_number) {
      index.byMembershipNumber.set(member.membership_number.trim().toLowerCase(), name);
    }
  }

  return index;
};

/** What a row's cells are judged against, as the department has it set up. */
interface ImportLists {
  /** Null when roles could not be loaded or none are configured: the role column is skipped, not failed. */
  knownRoles: Set<string> | null;
  /** The roles the uploader may give, named in a refusal. */
  roleNames: string[];
  /** Seeded positions that mirror a rank (Chief, Captain, ...), which belong in the rank column. */
  rankNamedRoles: Set<string>;
  /**
   * Positions the uploader may not give out. The server refuses those and
   * reports each attempt to the security log, so a file naming one would raise
   * an alert per row.
   */
  unassignableRoles: Set<string>;
  /**
   * The ranks in use, under both code and name. Empty when they could not be
   * loaded or none are set up, and the server alone then judges a rank.
   */
  ranksByName: Map<string, OperationalRankResponse>;
  /** What to call each rank the uploader may give; worked out from the ladder's own order. */
  rankNames: string[];
  /** Null when the department's tiers could not be loaded. */
  tiers: MembershipTierName[] | null;
  /** Null when the roster could not be loaded, which skips the collision check. */
  existing: ExistingMembers | null;
}

/** The columns that routinely hold a comma, so the ones a shifted row is worth rejoining at. */
const REJOINABLE_COLUMNS = ['street', 'city'] as const;

/** A shifted row's cells with the extra ones merged back into `column`. */
const rejoinAt = (cells: string[], headerRow: string[], column: ImportColumn): string[] | null => {
  const at = readHeaders(headerRow).indexOf(normalizeHeader(column));
  const extra = cells.length - headerRow.length;
  if (at === -1 || extra <= 0) return null;
  const merged = cells
    .slice(at, at + extra + 1)
    .join(',')
    .trim();
  return [...cells.slice(0, at), merged, ...cells.slice(at + extra + 1)];
};

/**
 * The ways a shifted row's address could be put back together. A reading is
 * offered only when it leaves the row with fewer cells that do not fit their
 * column (an email, date or phone back where it belongs). A comma in the street
 * and one in the city can both do that, so each is offered with both values for
 * the uploader to choose. The one with the fewest problems is not always right:
 * a wrong reading can hide a bad phone number in the city.
 */
const addressReadings = (
  cells: string[],
  headerRow: string[],
  statuses: ReadonlyMap<string, string>
): AddressReading[] => {
  const headers = readHeaders(headerRow);
  const problemsIn = (row: string[]) => validateRow(buildRow(row, headers), statuses).length;
  const before = problemsIn(cells);
  return REJOINABLE_COLUMNS.flatMap((column) => {
    const joined = rejoinAt(cells, headerRow, column);
    if (!joined || problemsIn(joined) >= before) return [];
    const { street, city } = buildRow(joined, headers);
    return [{ column, street, city }];
  });
};

/** The uploaded file as it now stands, corrections included, and what it is judged against. */
interface CheckedFile {
  records: CsvRecord[];
  headerRow: string[];
  lists: ImportLists;
}

const checkFile = ({ records, headerRow, lists }: CheckedFile): Preflight =>
  runPreflight(records, headerRow, readHeaders(headerRow), lists);

/** The file with cells replaced, adding a column the file did not have where one is needed. */
const withCorrections = (file: CheckedFile, corrections: RowCorrection[]): CheckedFile => {
  let headerRow = [...file.headerRow];
  let records = file.records.map((record) => ({ ...record, cells: [...record.cells] }));

  for (const { line, column, value } of corrections) {
    const headers = readHeaders(headerRow);
    const names: readonly string[] =
      column === 'membershipNumber' ? MEMBERSHIP_NUMBER_HEADERS : [normalizeHeader(column)];
    let indexes = names.map((name) => headers.indexOf(name)).filter((index) => index !== -1);
    if (indexes.length === 0) {
      if (!value.trim()) continue;
      // At the front: added at the end, it would absorb the extra cell of a
      // shifted row and make that row look well-formed.
      headerRow = [column, ...headerRow];
      records = records.map((record) => ({ ...record, cells: ['', ...record.cells] }));
      indexes = [0];
    }
    const record = records.find((candidate, index) => index > 0 && candidate.line === line);
    if (!record) continue;
    // Both spellings of the membership number hold the same fact, and the first
    // one filled in is the one read, so the other is cleared.
    indexes.forEach((index, position) => {
      while (record.cells.length <= index) record.cells.push('');
      record.cells[index] = position === 0 ? value : '';
    });
  }

  return { ...file, headerRow, records };
};

/**
 * Judges every data row up front, so the uploader sees the whole problem before
 * any member is created rather than discovering it partway through a write.
 */
const runPreflight = (records: CsvRecord[], headerRow: string[], headers: string[], lists: ImportLists): Preflight => {
  const { knownRoles, roleNames, rankNamedRoles, unassignableRoles, ranksByName, rankNames, tiers, existing } = lists;
  const statuses = statusLookup(tiers ?? []);
  const dataRecords = records.slice(1);

  // Cross-row uniqueness. The API answers a repeat with "Email already exists",
  // which is true but says nothing about the collision being with another row
  // of the very file being uploaded. The first occurrence stays importable.
  const claimed: Array<[Map<string, number>, ImportColumn, (row: CSVMemberRow) => string | undefined]> = [
    [new Map<string, number>(), 'email', (row) => row.email],
    [new Map<string, number>(), 'username', (row) => row.username || (row.email ? usernameFromEmail(row.email) : '')],
    [new Map<string, number>(), 'membershipNumber', (row) => row.membershipNumber],
  ];

  const valid: ValidRow[] = [];
  const invalid: RowIssue[] = [];

  for (const record of dataRecords) {
    const problems: Problem[] = [];
    const add = (columns: ImportColumn[], reason: string) => problems.push({ reason, columns });
    const shifted = record.cells.length > headerRow.length;

    // Extra cells mean a comma inside an unquoted value split one column into
    // two, sliding every later column right — which is how a phone number ends
    // up in the email field. There is no safe way to guess the intended split.
    if (shifted) {
      add(
        [],
        `Row has ${record.cells.length} values but the header has ${headerRow.length} columns, so every column after the extra comma is shifted. Wrap any value containing a comma in double quotes.`
      );
    }

    const data = buildRow(record.cells, headers);
    const asTyped = { ...data };
    const name = [data.firstName, data.lastName].filter(Boolean).join(' ');

    if (isTemplateExample(data)) {
      invalid.push({
        line: record.line,
        name,
        fields: [],
        reasons: ["This is the template's example row, not a member — delete it from the file before importing."],
        cells: record.cells,
      });
      continue;
    }

    problems.push(...validateRow(data, statuses));

    if (data.role && rankNamedRoles.has(data.role.toLowerCase())) {
      add(['role', 'rank'], `role “${data.role}” is a rank — put it in the rank column instead`);
    } else if (data.role && unassignableRoles.has(data.role.toLowerCase())) {
      add(
        ['role'],
        `role “${data.role}” ${CANNOT_ASSIGN_REASON}, so you cannot give it to a member — clear the role column and ask an administrator to assign it`
      );
    } else if (knownRoles && data.role && !knownRoles.has(data.role.toLowerCase())) {
      add(
        ranksByName.has(data.role.toLowerCase()) ? ['role', 'rank'] : ['role'],
        ranksByName.has(data.role.toLowerCase())
          ? `role “${data.role}” is a rank — put it in the rank column instead`
          : `role “${data.role}” does not match any role configured under Roles — create it there, or clear the role column and use rank instead` +
              (roleNames.length > 0 ? `. Roles you can use: ${oneOf(roleNames)}` : '')
      );
    }

    const rank = data.rank ? ranksByName.get(data.rank.trim().toLowerCase()) : undefined;
    if (rank && !canAssign(rank)) {
      add(
        ['rank'],
        `rank “${data.rank}” ${CANNOT_ASSIGN_REASON}, so you cannot give it to a member — clear the rank column and ask an administrator to set it`
      );
    } else if (data.rank && !rank && ranksByName.size > 0) {
      add(
        knownRoles?.has(data.rank.trim().toLowerCase()) ? ['rank', 'role'] : ['rank'],
        knownRoles?.has(data.rank.trim().toLowerCase())
          ? `rank “${data.rank}” is a role — put it in the role column instead`
          : `rank “${data.rank}” is not one of this department's ranks` +
              (rankNames.length > 0 ? ` — use one of: ${oneOf(rankNames)}` : ' — clear the rank column')
      );
    }

    // Settled to the stored spelling here, so a tier written by its name goes to
    // the server as the id it knows.
    const statusWord = data.memberStatus?.trim().toLowerCase() ?? '';
    // `administrative` is a legacy word for the regular status as well as a
    // class. Typed here it means the class, and reading it as the status would
    // import the member as operational.
    const settled = statusWord === MemberClass.ADMINISTRATIVE ? undefined : statuses.get(statusWord);
    const sharing = settled ? [] : tiersSharingName(statusWord, tiers ?? []);
    if (sharing.length > 0) {
      add(
        ['memberStatus'],
        `memberStatus “${data.memberStatus}” is the name of more than one tier — use the id of the one you mean: ${oneOf(sharing)}`
      );
    } else if (MEMBER_CLASS_VALUES.includes(statusWord) && !settled) {
      add(
        ['memberStatus', 'memberClass'],
        `memberStatus “${data.memberStatus}” is a member class — put it in the memberClass column instead`
      );
    } else if ((settled ?? statusWord) === MemberStatus.RETIRED) {
      add(
        ['memberStatus'],
        `memberStatus "${data.memberStatus}" is set after the import — use life here, then mark them Retired on their Edit Member page`
      );
    } else if (data.memberStatus) {
      const status = settled ?? canonicalMemberStatus(data.memberStatus);
      const known =
        MEMBER_STATUS_SHAPE.test(status ?? '') && (tiers === null || [...statuses.values()].includes(status ?? ''));
      if (known) {
        data.memberStatus = status;
      } else {
        add(
          ['memberStatus'],
          `memberStatus “${data.memberStatus}” is not a membership status or tier here — use one of: ${oneOf(importableStatuses(tiers ?? []))}`
        );
      }
    }

    if (existing) {
      const effectiveUsername = data.username || (data.email ? usernameFromEmail(data.email) : '');
      for (const [map, label, value] of [
        [existing.byEmail, 'email', data.email],
        [existing.byUsername, 'username', effectiveUsername],
        [existing.byMembershipNumber, 'membershipNumber', data.membershipNumber],
      ] as const) {
        const key = value.trim().toLowerCase();
        if (!key) continue;
        const owner = map.get(key);
        if (owner) {
          add(
            [label],
            `${label} “${value}” already belongs to ${owner} in this organization — this member is already on the roster`
          );
        }
      }
    }

    for (const [seen, label, read] of claimed) {
      const key = (read(data) ?? '').trim().toLowerCase();
      if (!key) continue;
      const firstSeen = seen.get(key);
      if (firstSeen === undefined) {
        seen.set(key, record.line);
      } else {
        add([label], `${label} “${read(data) ?? ''}” is already used on line ${firstSeen} of this file`);
      }
    }

    if (problems.length > 0) {
      invalid.push({
        line: record.line,
        name,
        reasons: problems.map(({ reason }) => reason),
        // Every value after the extra comma is in the wrong column, so a cell
        // corrected before that is settled would land in the wrong one too.
        fields: shifted
          ? []
          : [...new Set(problems.flatMap(({ columns }) => columns))].map((column) => ({
              column,
              value: asTyped[column] ?? '',
            })),
        ...(shifted ? { readings: addressReadings(record.cells, headerRow, statuses) } : {}),
        cells: record.cells,
      });
    } else {
      valid.push({ line: record.line, data, cells: record.cells });
    }
  }

  return { headerRow, total: dataRecords.length, valid, invalid };
};

/**
 * The rejected rows, with spreadsheet formula prefixes neutralized and the
 * reasons in a leading column.
 *
 * `errorReason` leads rather than trails so it cannot collide with a row that
 * carries more cells than the header — precisely the shifted-column case this
 * report exists to explain. Delete column A and the file is ready to re-upload,
 * and because it holds only the failures, re-uploading cannot collide with the
 * members that imported successfully.
 */
const buildErrorReport = (headerRow: string[], issues: RowIssue[]): string =>
  buildCsv([['errorReason', ...headerRow], ...issues.map((issue) => [issue.reasons.join(' | '), ...issue.cells])]);

/**
 * The department's own values for the columns that name its records. Each list
 * is fetched on its own terms: one that fails is null and the rest still show.
 */
const loadImportChoices = async (): Promise<ImportChoices> => {
  const [ranks, roles, locations, tiers] = await Promise.allSettled([
    ranksService.getRankLadder({ is_active: true }),
    roleService.getRoles(),
    // Rooms belong to facilities, and an unaddressed place is not a station:
    // the same list Add Member offers.
    locationsService.getLocations({ is_active: true, exclude_rooms: true }),
    memberStatusService.getTierNames(),
  ]);
  return {
    ranks: ranks.status === 'fulfilled' ? ranks.value : null,
    roles: roles.status === 'fulfilled' ? roles.value : null,
    stations:
      locations.status === 'fulfilled'
        ? locations.value.filter((location) => location.address).map((location) => location.name)
        : null,
    tiers: tiers.status === 'fulfilled' ? tiers.value : null,
  };
};

const ImportMembers: React.FC = () => {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [importing, setImporting] = useState(false);
  const [validating, setValidating] = useState(false);
  const [preflight, setPreflight] = useState<Preflight | null>(null);
  const [checkedFile, setCheckedFile] = useState<CheckedFile | null>(null);
  const previewHeadingRef = useRef<HTMLHeadingElement>(null);
  const refusedHeadingRef = useRef<HTMLHeadingElement>(null);
  const [roleIdsByName, setRoleIdsByName] = useState<Map<string, string>>(new Map());
  /** The department's own ranks, roles, stations and tiers; null until fetched. */
  const [choices, setChoices] = useState<ImportChoices | null>(null);
  useEffect(() => {
    let cancelled = false;
    void loadImportChoices().then((loaded) => {
      if (!cancelled) setChoices(loaded);
    });
    return () => {
      cancelled = true;
    };
  }, []);
  const [ranksByName, setRanksByName] = useState<Map<string, OperationalRankResponse>>(new Map());
  const [importResult, setImportResult] = useState<ImportResult | null>(null);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  /**
   * Off by default, deliberately. Creating a member emails a temporary password
   * the moment the record exists, and an import creates them by the dozen — a
   * roster loaded for staging, or from a list with stale addresses, would put
   * mail no one can recall in front of every one of them.
   */
  const [sendWelcomeEmails, setSendWelcomeEmails] = useState(false);
  // false: email cannot be sent, and the server refuses a create that asks
  // for a welcome email, so the option is withdrawn rather than failing every
  // row. null until known; the server still refuses if it has to.
  const [welcomeEmailAvailable, setWelcomeEmailAvailable] = useState<boolean | null>(null);
  useEffect(() => {
    userService
      .getWelcomeEmailAvailability()
      .then(({ available }) => {
        setWelcomeEmailAvailable(available);
        if (!available) setSendWelcomeEmails(false);
      })
      .catch(() => {
        // Non-critical: see above.
      });
  }, []);
  // The number a blank membershipNumber would receive. The server assigns one
  // only when automatic numbering is on, and the preview's next_id is set
  // exactly then. undefined until known; null when nothing is assigned.
  const [nextMembershipId, setNextMembershipId] = useState<string | null | undefined>(undefined);
  useEffect(() => {
    organizationService
      .previewNextMembershipId()
      .then(({ next_id }) => setNextMembershipId(next_id))
      .catch(() => {
        // Unknown: the instruction falls back to the conditional wording.
      });
  }, []);
  /** Read inside the import loop, so a ref rather than state — a re-render would not reach it. */
  const cancelRequested = useRef(false);

  const resetFileState = () => {
    setPreflight(null);
    setCheckedFile(null);
    setRoleIdsByName(new Map());
    setImportResult(null);
    setProgress(null);
  };

  // One path for a picked file and a dropped one.
  const acceptFile = (selectedFile: File | undefined) => {
    if (!selectedFile) return;
    // Not while a file is being checked or imported: the first file's check
    // answering last filled the preview under the second file's name, and an
    // import kept creating the first file's members under the new one.
    if (validating || importing) return;

    if (!selectedFile.name.toLowerCase().endsWith('.csv')) {
      toast.error('Choose a CSV file.');
      return;
    }

    setFile(selectedFile);
    resetFileState();
    void validateFile(selectedFile);
  };

  const handleFileSelect = (event: React.ChangeEvent<HTMLInputElement>) => {
    acceptFile(event.target.files?.[0]);
    // A browser fires no change event when the same path is chosen again, so a
    // file corrected in place could not be checked a second time.
    event.target.value = '';
  };

  const validateFile = async (file: File) => {
    setValidating(true);
    try {
      const text = await file.text();
      const records = parseCsv(text);
      const headerRecord = records[0];

      if (!headerRecord || isBlankRow(headerRecord.cells)) {
        toast.error('The file is empty or has no header row.');
        setValidating(false);
        return;
      }

      const headerRow = headerRecord.cells;
      const headers = readHeaders(headerRow);

      const missingHeaders = REQUIRED_HEADERS.filter((h) => !headers.includes(h));
      if (missingHeaders.length > 0) {
        toast.error(`Missing required columns: ${missingHeaders.join(', ')}`);
        setValidating(false);
        return;
      }

      if (records.length < 2 || records.slice(1).every((r) => isBlankRow(r.cells))) {
        toast.error('The file has a header row but no member data.');
        setValidating(false);
        return;
      }

      const missingOptional = OPTIONAL_HEADERS.filter((h) => {
        const key = normalizeHeader(h);
        // Either spelling of the membership number column satisfies this one.
        if (key === 'membershipnumber') {
          return !MEMBERSHIP_NUMBER_HEADERS.some((alias) => headers.includes(alias));
        }
        return !headers.includes(key);
      });
      if (missingOptional.length > 0) {
        const shown = missingOptional.slice(0, 4).join(', ');
        const rest = missingOptional.length - 4;
        toast(
          `Importing without ${countOf(missingOptional.length, 'optional column')}: ${shown}` +
            (rest > 0 ? ` and ${rest} more` : ''),
          { icon: '⚠️' }
        );
      }

      if (headers.includes(STATUS_HEADER)) {
        toast(
          'The status column is ignored. Members are created Active, or Probationary when their membership status is probationary. Change a status on the member record after importing.',
          { icon: '⚠️' }
        );
      }

      if (headers.includes(MEMBERSHIP_TYPE_HEADER)) {
        toast(
          'membershipType is an older column that memberClass and memberStatus replace. It is still read wherever those two are blank.',
          { icon: '⚠️' }
        );
      }

      const ignoredHeaders = headerRow
        .map((raw, index) => ({ raw: raw.trim(), key: headers[index] ?? '' }))
        .filter(({ raw, key }) => raw !== '' && key !== STATUS_HEADER && !RECOGNIZED_HEADERS.includes(key))
        .map(({ raw }) => raw);
      if (ignoredHeaders.length > 0) {
        const shown = ignoredHeaders.slice(0, 4).join(', ');
        const rest = ignoredHeaders.length - 4;
        toast(
          `Ignoring ${countOf(ignoredHeaders.length, 'unrecognized column')}: ${shown}` +
            (rest > 0 ? ` and ${rest} more` : ''),
          { icon: '⚠️' }
        );
      }

      // Roles are named in the CSV but assigned by id, so the org's roles are
      // resolved once here and reused by the import rather than re-fetched.
      let knownRoles: Set<string> | null = null;
      let roleNames: string[] = [];
      const resolvedRoleIds = new Map<string, string>();
      // A position that mirrors a rank is never assigned from the role column:
      // the row is reported so the uploader moves the word to the rank column.
      const rankNamedRoles = new Set<string>();
      const unassignableRoles = new Set<string>();
      // All three lists are read whether or not the file has the column, because a
      // correction made on the page can add one. A failure is only worth saying
      // when the file uses the column.
      try {
        const roles = await roleService.getRoles();
        roles.forEach((role) => {
          const key = role.name.trim().toLowerCase();
          if (mirrorsRank(role)) rankNamedRoles.add(key);
          else {
            resolvedRoleIds.set(key, role.id);
            if (!canAssign(role)) unassignableRoles.add(key);
          }
        });
        roleNames = importableRoles(roles).map((role) => role.name);
        // An empty list means roles are not configured yet, which the import
        // treats as "skip the column" rather than "every row is wrong".
        knownRoles = resolvedRoleIds.size > 0 ? new Set(resolvedRoleIds.keys()) : null;
      } catch (_error) {
        if (headers.includes('role')) toast.error('Could not load roles; the role column will be skipped.');
      }
      setRoleIdsByName(resolvedRoleIds);

      let ladder = new Map<string, OperationalRankResponse>();
      let rankNames: string[] = [];
      try {
        const ranks = await ranksService.getRankLadder({ is_active: true });
        ladder = rankLookup(ranks);
        rankNames = importableRankNames(ranks);
      } catch (_error) {
        if (headers.includes('rank')) {
          toast('Could not load the ranks, so a rank you cannot give will only be caught during the import.', {
            icon: '⚠️',
          });
        }
      }
      setRanksByName(ladder);

      let tiers: MembershipTierName[] | null = null;
      try {
        tiers = await memberStatusService.getTierNames();
      } catch (_error) {
        if (headers.includes('memberstatus') || headers.includes('memberclass')) {
          toast(
            'Could not load the membership tiers, so a memberStatus the department does not have will only be caught during the import.',
            { icon: '⚠️' }
          );
        }
      }

      // One request turns "Email already exists", discovered per row partway
      // through a write, into a reason naming the member it collides with.
      let existing: ExistingMembers | null = null;
      try {
        // The with-roles list, not the directory: `GET /users` applies the
        // department's contact-visibility ceiling even for managers, so with
        // work email hidden every email came back null and a duplicate email
        // was only found by the server, per row, after the preview had counted
        // it as importable (workflow review W09). This page already requires
        // members.manage, which the with-roles list accepts.
        existing = indexExistingMembers(await userService.getUsersWithRoles());
      } catch (_error) {
        toast(
          'Could not load the current roster, so rows that duplicate an existing member will only be caught during the import.',
          { icon: '⚠️' }
        );
      }

      const checked: CheckedFile = {
        // Blank lines go here, once: a row emptied by a correction is still a
        // member the uploader has to hear about.
        records: records.filter((record, index) => index === 0 || !isBlankRow(record.cells)),
        headerRow,
        lists: {
          knownRoles,
          roleNames,
          rankNamedRoles,
          unassignableRoles,
          ranksByName: ladder,
          rankNames,
          tiers,
          existing,
        },
      };
      const report = checkFile(checked);
      setCheckedFile(checked);
      setPreflight(report);

      if (report.invalid.length === 0) {
        toast.success(`File checked: ${report.total} ${report.total === 1 ? 'member' : 'members'} ready to import.`);
      } else if (report.valid.length === 0) {
        toast.error(
          report.total === 1
            ? 'No rows can be imported — the only row has a problem. Download the error report for the reason.'
            : `No rows can be imported — all ${formatNumber(report.total)} have problems. Download the error report for the reason on each row.`
        );
      } else {
        toast(
          `${formatNumber(report.valid.length)} of ${countOf(report.total, 'row')} ${report.valid.length === 1 ? 'is' : 'are'} ready; ${formatNumber(report.invalid.length)} will be skipped. Review the reasons below.`,
          { icon: '⚠️', duration: 8000 }
        );
      }
    } catch (_error) {
      toast.error('Unable to read the CSV file. Check that it matches the template.');
    }
    setValidating(false);
  };

  /** Re-runs the file's own check over the corrected rows, so nothing passes here that would not pass uploaded. */
  const recheck = (next: CheckedFile) => {
    const before = preflight?.invalid.length ?? 0;
    const report = checkFile(next);
    setCheckedFile(next);
    setPreflight(report);

    const left = report.invalid.length;
    const fixed = Math.max(before - left, 0);
    if (left === 0) {
      toast.success(`Every row is fixed. ${countOf(report.valid.length, 'member')} ready to import.`);
      previewHeadingRef.current?.focus();
    } else {
      toast(
        (fixed > 0 ? `${countOf(fixed, 'row')} fixed. ` : '') +
          `${countOf(left, 'row')} still ${left === 1 ? 'needs' : 'need'} a change.`,
        {
          icon: '⚠️',
        }
      );
      refusedHeadingRef.current?.focus();
    }
  };

  const correctRows = (corrections: RowCorrection[]) => {
    if (checkedFile) recheck(withCorrections(checkedFile, corrections));
  };

  const acceptReading = (line: number, column: ImportColumn) => {
    if (!checkedFile) return;
    recheck({
      ...checkedFile,
      records: checkedFile.records.map((record, index) =>
        index > 0 && record.line === line
          ? { ...record, cells: rejoinAt(record.cells, checkedFile.headerRow, column) ?? record.cells }
          : record
      ),
    });
  };

  const correctionChoices = (column: ImportColumn): string[] | undefined => {
    const lists = checkedFile?.lists;
    let values: readonly string[] = [];
    if (column === 'rank') values = lists?.rankNames ?? [];
    else if (column === 'role') values = lists?.roleNames ?? [];
    else if (column === 'memberStatus') values = lists?.tiers ? importableStatuses(lists.tiers) : [];
    else if (column === 'memberClass') values = MEMBER_CLASS_VALUES;
    else if (column === 'membershipType') values = MEMBERSHIP_TYPE_VALUES.filter((value) => value !== 'active');
    return values.length > 0 ? [...values] : undefined;
  };

  const handleImport = async () => {
    if (!preflight || preflight.valid.length === 0) return;

    setImporting(true);
    cancelRequested.current = false;
    setProgress({ done: 0, total: preflight.valid.length });
    // Rows rejected before the import began belong in the same report as rows
    // the server rejected during it; the uploader needs one list, not two.
    const issues: RowIssue[] = [...preflight.invalid];
    let success = 0;

    for (const [index, row] of preflight.valid.entries()) {
      // Cancelled rows go into the report like any other unimported row, so the
      // downloaded file is exactly what is left to do.
      if (cancelRequested.current) {
        for (const remaining of preflight.valid.slice(index)) {
          issues.push({
            line: remaining.line,
            fields: [],
            reasons: ['Not imported — the import was stopped before this row.'],
            cells: remaining.cells,
          });
        }
        break;
      }

      const rowData = row.data;
      try {
        const username = rowData.username || usernameFromEmail(rowData.email);
        const roleId = rowData.role ? roleIdsByName.get(rowData.role.trim().toLowerCase()) : undefined;

        // Pre-flight has already rejected any date it cannot parse.
        const dateOfBirth = rowData.dateOfBirth ? birthDateToIso(rowData.dateOfBirth) : null;
        const joinDate = rowData.joinDate ? joinDateToIso(rowData.joinDate) : null;

        const emergencyContacts: Array<{
          name: string;
          relationship: string;
          phone: string;
          email?: string | undefined;
          is_primary: boolean;
        }> = [];

        if (rowData.emergencyName1) {
          emergencyContacts.push({
            name: rowData.emergencyName1,
            relationship: rowData.emergencyRelationship1,
            phone: rowData.emergencyPhone1,
            ...(rowData.emergencyEmail1 ? { email: rowData.emergencyEmail1 } : {}),
            is_primary: true,
          });
        }

        if (rowData.emergencyName2) {
          emergencyContacts.push({
            name: rowData.emergencyName2,
            relationship: rowData.emergencyRelationship2 || '',
            phone: rowData.emergencyPhone2 || '',
            ...(rowData.emergencyEmail2 ? { email: rowData.emergencyEmail2 } : {}),
            is_primary: false,
          });
        }

        await userService.createMember({
          username,
          email: rowData.email,
          first_name: rowData.firstName,
          last_name: rowData.lastName,
          address_country: 'USA',
          emergency_contacts: emergencyContacts,
          send_welcome_email: sendWelcomeEmails,
          already_serving: true,
          ...(rowData.middleName ? { middle_name: rowData.middleName } : {}),
          ...(rowData.membershipNumber ? { membership_number: rowData.membershipNumber } : {}),
          ...(rowData.primaryPhone ? { phone: rowData.primaryPhone } : {}),
          ...(rowData.secondaryPhone ? { mobile: rowData.secondaryPhone } : {}),
          ...(dateOfBirth ? { date_of_birth: dateOfBirth } : {}),
          ...(joinDate ? { hire_date: joinDate } : {}),
          // Pre-flight has already rejected a value outside MEMBERSHIP_TYPE_VALUES.
          // The explicit pair, when given, overrides the fused word.
          ...classificationFor(rowData),
          ...(rowData.rank
            ? { rank: ranksByName.get(rowData.rank.trim().toLowerCase())?.rank_code ?? rowData.rank }
            : {}),
          ...(rowData.station ? { station: rowData.station } : {}),
          ...(rowData.platoon ? { platoon: rowData.platoon } : {}),
          ...(rowData.street ? { address_street: rowData.street } : {}),
          ...(rowData.city ? { address_city: rowData.city } : {}),
          ...(rowData.state ? { address_state: rowData.state } : {}),
          ...(rowData.zipCode ? { address_zip: rowData.zipCode } : {}),
          ...(roleId ? { role_ids: [roleId] } : {}),
        });

        success++;
      } catch (error: unknown) {
        issues.push({
          line: row.line,
          fields: [],
          reasons: [getErrorMessage(error, 'The server rejected this row without a reason.')],
          cells: row.cells,
        });
      }

      setProgress({ done: index + 1, total: preflight.valid.length });
    }

    issues.sort((a, b) => a.line - b.line);
    setImportResult({ success, issues });
    setProgress(null);

    if (success > 0) {
      toast.success(`Imported ${success} ${success === 1 ? 'member' : 'members'}`);
    }
    if (issues.length > 0) {
      toast.error(
        `${countOf(issues.length, 'row')} ${issues.length === 1 ? 'was' : 'were'} not imported. Download the error report for details.`
      );
    }
    setImporting(false);
  };

  const downloadErrorReport = (issues: RowIssue[]) => {
    if (!preflight) return;
    downloadCsv(buildErrorReport(preflight.headerRow, issues), 'member-import-errors.csv');
    toast.success('Error report downloaded');
  };

  const downloadTemplate = async () => {
    const loaded = await loadImportChoices();
    if (!loaded.roles) {
      toast.error('Could not load the regular-member role name, so the template was not created.');
      return;
    }
    const memberPositionName = loaded.roles.find((role) => role.slug === 'member')?.name;
    if (!memberPositionName) {
      toast.error('The regular-member system position is not configured, so a valid template cannot be created.');
      return;
    }
    setChoices(loaded);
    downloadCsv(buildCsv(templateRows(memberPositionName, loaded)), 'member-import-template.csv');
    toast.success('Template downloaded');
  };

  const renderIssues = (issues: RowIssue[]) => (
    <div className="space-y-2 text-sm">
      {issues.map((issue) => (
        <div key={issue.line}>
          <p className="text-theme-alert-danger-title font-medium">Line {issue.line}</p>
          <ul className="text-theme-alert-danger-text ml-4 list-disc">
            {issue.reasons.map((reason, index) => (
              <li key={index}>{reason}</li>
            ))}
          </ul>
        </div>
      ))}
    </div>
  );

  return (
    <div className="min-h-screen">
      {/* Rendered only as the Import Members tab of Members Administration,
          whose section nav already names it; the title stays for heading
          navigation only, and the old back link left the hub for the roster. */}
      <h2 className="sr-only">Import Members from CSV</h2>

      <div data-page-main className="mx-auto max-w-4xl py-6 sm:py-8">
        {/* Instructions */}
        <div className="bg-theme-alert-info-bg border-theme-alert-info-border mb-8 rounded-lg border p-6">
          <h2 className="text-theme-text-primary mb-3 flex items-center space-x-2 font-bold">
            <FileText className="text-theme-alert-info-icon h-5 w-5" />
            <span>How to Import Members</span>
          </h2>
          <ol className="text-theme-alert-info-text ml-6 list-decimal space-y-2 text-sm">
            <li>
              Download the CSV template below. Its sample rows show different kinds of members, using your
              department&apos;s own ranks, roles and stations
            </li>
            <li>
              Fill in member information — <strong>firstName</strong>, <strong>lastName</strong> and{' '}
              <strong>email</strong> are required on every row; the rest are optional
            </li>
            <li>Delete the sample rows — any left in are rejected</li>
            <li>Wrap any value containing a comma in double quotes, or its row will be rejected</li>
            <li>
              {nextMembershipId
                ? `Leave membershipNumber blank to have the system assign one, starting at ${nextMembershipId}`
                : nextMembershipId === null
                  ? 'This department does not assign membership numbers automatically, so fill in membershipNumber — a blank one imports the member without a number. Automatic numbering is set under Members Administration → Settings → Membership IDs.'
                  : 'A blank membershipNumber is filled in only if the department assigns membership numbers automatically (Members Administration → Settings → Membership IDs)'}
            </li>
            <li>
              Role must match a role name configured under Roles; Chief, Captain, Firefighter and the other ranks go in
              the rank column
            </li>
            <li>
              Fill in <strong>memberClass</strong> (what kind of member they are) and <strong>memberStatus</strong>{' '}
              (where they stand, such as probationary or life) together. They are separate questions, so neither
              replaces the other
            </li>
            <li>Check any other column under “What each column accepts” below</li>
            <li>Upload your completed CSV file and review the check results</li>
            <li>
              Rows that pass are imported; any that fail can be corrected on this page or in a downloadable report
            </li>
          </ol>

          <div className="border-theme-alert-info-border mt-4 border-t pt-4">
            <button
              onClick={() => {
                void downloadTemplate();
              }}
              className="btn-info flex items-center space-x-2"
            >
              <Download className="h-4 w-4" />
              <span>Download CSV Template</span>
            </button>
          </div>

          <ImportColumnGuide choices={choices} />
        </div>

        {/* File Upload */}
        <div className="card mb-8 p-8">
          <h2 className="text-theme-text-primary mb-4 font-bold">Step 1: Upload CSV File</h2>

          {/* A button to a keyboard and a screen reader, not only a click
              target: the file input it opens is display:none and so cannot
              take focus either, which left no way to choose a file without a
              mouse. The drop handlers make "or drag and drop" true — the zone
              offered it and handled no drop. "Remove file" sits outside: a
              button inside a button is not operable on its own. */}
          <div
            role="button"
            tabIndex={0}
            aria-disabled={validating || importing}
            onClick={() => {
              if (!validating && !importing) fileInputRef.current?.click();
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                fileInputRef.current?.click();
              }
            }}
            onDragOver={(e) => {
              e.preventDefault();
              setIsDragging(true);
            }}
            onDragLeave={() => setIsDragging(false)}
            onDrop={(e) => {
              e.preventDefault();
              setIsDragging(false);
              acceptFile(e.dataTransfer.files[0]);
            }}
            className={`cursor-pointer rounded-lg border-2 border-dashed p-12 text-center transition-colors hover:border-blue-500 ${
              isDragging ? 'drop-surface-active' : 'border-theme-input-border'
            }`}
          >
            <Upload className="text-theme-text-muted mx-auto mb-4 h-16 w-16" aria-hidden="true" />
            {file ? (
              <>
                <p className="text-theme-text-primary mb-1 font-medium break-all">{file.name}</p>
                <p className="text-theme-text-muted text-sm">{(file.size / 1024).toFixed(2)} KB</p>
                <p className="text-theme-text-muted mt-2 text-sm">Choose a different file</p>
              </>
            ) : (
              <>
                <p className="text-theme-text-primary mb-1 font-medium">Choose a CSV file to upload</p>
                <p className="text-theme-text-muted text-sm">or drag and drop</p>
              </>
            )}
          </div>
          {file && !validating && !importing && (
            <div className="mt-3 text-center">
              <button
                type="button"
                onClick={() => {
                  setFile(null);
                  resetFileState();
                }}
                className="touch-target-phone text-sm text-red-700 hover:text-red-900 dark:text-red-400 dark:hover:text-red-300"
              >
                Remove file
              </button>
            </div>
          )}

          <input
            ref={fileInputRef}
            type="file"
            accept=".csv"
            onChange={handleFileSelect}
            className="hidden"
            data-testid="csv-file-input"
          />

          {validating && (
            <div className="mt-4 flex items-center justify-center space-x-2 text-blue-700 dark:text-blue-400">
              <div className="h-5 w-5 animate-spin rounded-full border-b-2 border-blue-700 dark:border-blue-400"></div>
              <span>Checking file…</span>
            </div>
          )}
        </div>

        {/* Pre-flight review */}
        {preflight && !importResult && (
          <div className="card mb-8 p-8">
            <h2 ref={previewHeadingRef} tabIndex={-1} className="text-theme-text-primary mb-4 font-bold">
              Step 2: Preview Data
            </h2>
            {preflight.valid.length > 0 && (
              <>
                <p className="text-theme-text-secondary mb-4 text-sm">
                  {preflight.valid.length <= PREVIEW_ROWS
                    ? `Showing the ${countOf(preflight.valid.length, 'member')} that will be imported`
                    : `Showing the first ${PREVIEW_ROWS} of ${countOf(preflight.valid.length, 'member')} that will be imported`}
                </p>

                <div className="rwd-table-container overflow-x-auto">
                  <table className="rwd-table rwd-table-wide w-full text-sm">
                    <thead className="bg-theme-input-bg border-theme-surface-border border-b">
                      <tr>
                        <th scope="col" className="text-theme-text-secondary px-4 py-2 text-left">
                          Name
                        </th>
                        <th scope="col" className="text-theme-text-secondary px-4 py-2 text-left">
                          Member #
                        </th>
                        <th scope="col" className="text-theme-text-secondary px-4 py-2 text-left">
                          Email
                        </th>
                        <th scope="col" className="text-theme-text-secondary px-4 py-2 text-left">
                          Phone
                        </th>
                        <th scope="col" className="text-theme-text-secondary px-4 py-2 text-left">
                          Emergency Contact
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-theme-surface-border divide-y">
                      {preflight.valid.slice(0, PREVIEW_ROWS).map(({ line, data }) => (
                        <tr key={line} className="hover:bg-theme-surface-secondary">
                          <td data-label="Name" className="rwd-table-lead text-theme-text-primary px-4 py-2">
                            {data.firstName} {data.lastName}
                          </td>
                          <td data-label="Member #" className="text-theme-text-secondary px-4 py-2 font-mono">
                            {data.membershipNumber}
                          </td>
                          <td data-label="Email" className="text-theme-text-secondary min-w-0 px-4 py-2 break-all">
                            {data.email}
                          </td>
                          <td data-label="Phone" className="text-theme-text-secondary px-4 py-2">
                            {data.primaryPhone}
                          </td>
                          <td data-label="Emergency Contact" className="text-theme-text-secondary px-4 py-2">
                            {data.emergencyName1
                              ? `${data.emergencyName1}${data.emergencyRelationship1 ? ` (${data.emergencyRelationship1})` : ''}`
                              : '—'}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </>
            )}

            {preflight.invalid.length > 0 && (
              <div className="bg-theme-alert-danger-bg border-theme-alert-danger-border mt-6 rounded-lg border p-4">
                <h3
                  ref={refusedHeadingRef}
                  tabIndex={-1}
                  className="text-theme-alert-danger-title mb-1 flex items-center space-x-2 font-bold"
                >
                  <AlertTriangle className="h-5 w-5" />
                  <span>{countOf(preflight.invalid.length, 'row')} will not be imported</span>
                </h3>
                <p className="text-theme-alert-danger-text mb-3 text-sm">
                  Correct them here and check them again, or download the report to fix them in the file. In the report,
                  the reason is in the first column; delete that column and upload the file again.
                </p>
                <ImportRowFixer
                  rows={preflight.invalid}
                  choicesFor={correctionChoices}
                  onCorrect={correctRows}
                  onChooseReading={acceptReading}
                  disabled={importing}
                >
                  <button
                    type="button"
                    onClick={() => downloadErrorReport(preflight.invalid)}
                    className="btn-info flex items-center space-x-2"
                  >
                    <Download className="h-4 w-4" />
                    <span>Download Error Report</span>
                  </button>
                </ImportRowFixer>
              </div>
            )}

            {preflight.valid.length > 0 && (
              <label className="mt-6 flex cursor-pointer items-start space-x-3">
                <input
                  type="checkbox"
                  checked={sendWelcomeEmails}
                  onChange={(e) => setSendWelcomeEmails(e.target.checked)}
                  disabled={importing || welcomeEmailAvailable === false}
                  className="border-theme-input-border mt-1 h-4 w-4 rounded"
                />
                <span className="text-sm">
                  <span className="text-theme-text-primary font-medium">Send welcome emails now</span>
                  <span className="text-theme-text-muted block">
                    Each member is emailed a temporary password the moment their record is created, and the email cannot
                    be recalled. They must change it at first sign-in. Left off, the roster imports quietly and you set
                    passwords later with Reset Password in Member Management.
                    {welcomeEmailAvailable === false &&
                      " Unavailable: email isn't set up for this department, so import quietly and set passwords afterwards."}
                  </span>
                </span>
              </label>
            )}

            {progress && (
              <div className="mt-6">
                <div className="text-theme-text-secondary mb-1 flex justify-between text-sm">
                  <span>
                    Importing {progress.done} of {progress.total}
                  </span>
                  <span>{Math.round((progress.done / Math.max(progress.total, 1)) * 100)}%</span>
                </div>
                <div className="bg-theme-input-bg h-2 w-full overflow-hidden rounded-full">
                  <div
                    className="h-full bg-green-600 transition-[width]"
                    style={{ width: `${(progress.done / Math.max(progress.total, 1)) * 100}%` }}
                    role="progressbar"
                    aria-valuenow={progress.done}
                    aria-valuemin={0}
                    aria-valuemax={progress.total}
                    aria-label="Import progress"
                  />
                </div>
              </div>
            )}

            <div className="mt-6 flex flex-wrap items-center justify-end gap-3">
              {importing && (
                <button
                  onClick={() => {
                    cancelRequested.current = true;
                  }}
                  className="border-theme-surface-border text-theme-text-secondary hover:text-theme-text-primary rounded-lg border px-6 py-3 transition-colors"
                >
                  Stop importing
                </button>
              )}
              <button
                onClick={() => {
                  void handleImport();
                }}
                disabled={importing || preflight.valid.length === 0}
                className="flex items-center space-x-2 rounded-lg bg-linear-to-r from-green-700 to-emerald-700 px-6 py-3 text-white shadow-lg transition hover:from-green-800 hover:to-emerald-800 hover:shadow-xl disabled:cursor-not-allowed disabled:opacity-50"
              >
                {importing ? (
                  <>
                    <div className="h-5 w-5 animate-spin rounded-full border-b-2 border-white"></div>
                    <span>Importing…</span>
                  </>
                ) : (
                  <>
                    <CheckCircle className="h-5 w-5" />
                    <span>
                      Import {preflight.valid.length} {preflight.valid.length === 1 ? 'Member' : 'Members'}
                    </span>
                  </>
                )}
              </button>
            </div>
          </div>
        )}

        {/* Import Results */}
        {importResult && (
          <div className="card p-8">
            <div className="mb-6 text-center">
              {/* "Import Complete! Successfully imported 0 members" read as a
                  success over a run where every row failed (workflow review W09). */}
              {importResult.success > 0 ? (
                <CheckCircle className="text-theme-alert-success-icon mx-auto mb-4 h-16 w-16" />
              ) : (
                <AlertTriangle className="text-theme-alert-danger-icon mx-auto mb-4 h-16 w-16" />
              )}
              <h2 className="text-theme-text-primary mb-2 text-2xl font-bold">
                {importResult.success > 0 ? 'Import Complete' : 'Nothing Was Imported'}
              </h2>
              <p className="text-theme-text-secondary">
                {importResult.success > 0
                  ? `Imported ${importResult.success} ${importResult.success === 1 ? 'member' : 'members'}`
                  : 'Every row was refused. The reasons are listed below.'}
              </p>
            </div>

            <div className="mb-6 grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div className="bg-theme-alert-success-bg border-theme-alert-success-border rounded-lg border p-4 text-center">
                <p className="text-theme-alert-success-title text-2xl font-bold">{importResult.success}</p>
                <p className="text-theme-alert-success-text text-sm">Successful</p>
              </div>
              <div className="bg-theme-alert-danger-bg border-theme-alert-danger-border rounded-lg border p-4 text-center">
                <p className="text-theme-alert-danger-title text-2xl font-bold">{importResult.issues.length}</p>
                <p className="text-theme-alert-danger-text text-sm">Failed</p>
              </div>
            </div>

            {importResult.issues.length > 0 && (
              <div className="bg-theme-alert-danger-bg border-theme-alert-danger-border mb-6 rounded-lg border p-4">
                <h3 className="text-theme-alert-danger-title mb-2 font-bold">Errors:</h3>
                {renderIssues(importResult.issues)}
                <button
                  onClick={() => downloadErrorReport(importResult.issues)}
                  className="btn-info mt-4 flex items-center space-x-2"
                >
                  <Download className="h-4 w-4" />
                  <span>Download Error Report</span>
                </button>
              </div>
            )}

            <div className="flex items-center justify-center space-x-3">
              <Link to="/members" className="btn-info flex items-center space-x-2 px-6 py-3">
                <span>View Members</span>
                <ArrowRight className="h-4 w-4" />
              </Link>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

export default ImportMembers;
