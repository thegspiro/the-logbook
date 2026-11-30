/**
 * The juvenile firesetter case form's rules, kept free of React so they can be
 * tested on their own: its starting values, and the requests it sends.
 */

import type {
  YouthFiresetterCase,
  YouthFiresetterCaseCreate,
  YouthFiresetterCaseUpdate,
  YouthFiresetterOption,
  YouthFiresetterSessionCreate,
} from '../../types/youthFiresetter';
import { blankToNull } from '../../utils/formValues';

export interface CaseFormValues {
  referredOn: string;
  referralSource: string;
  childFirstName: string;
  childAge: string;
  guardianName: string;
  guardianPhone: string;
  guardianEmail: string;
  notes: string;
  referredOnTo: string;
}

export const emptyCase = (today: string): CaseFormValues => ({
  referredOn: today,
  referralSource: '',
  childFirstName: '',
  childAge: '',
  guardianName: '',
  guardianPhone: '',
  guardianEmail: '',
  notes: '',
  referredOnTo: 'none',
});

export const caseValues = (found: YouthFiresetterCase): CaseFormValues => ({
  referredOn: found.referred_on,
  referralSource: found.referral_source,
  childFirstName: found.child_first_name ?? '',
  childAge: found.child_age === null ? '' : String(found.child_age),
  guardianName: found.guardian_name ?? '',
  guardianPhone: found.guardian_phone ?? '',
  guardianEmail: found.guardian_email ?? '',
  notes: found.notes ?? '',
  referredOnTo: found.referred_on_to,
});

const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** The age as a number, null when blank, or an error. */
const parseAge = (raw: string): { age: number | null; error: string | null } => {
  if (raw.trim() === '') return { age: null, error: null };
  const age = Number(raw);
  if (!Number.isInteger(age) || age < 0 || age > 17) {
    return { age: null, error: "The child's age must be a whole number from 0 to 17." };
  }
  return { age, error: null };
};

const check = (values: CaseFormValues, today: string): string | null => {
  if (!DATE.test(values.referredOn)) return 'Enter the referral date.';
  if (values.referredOn > today) return 'A referral cannot be dated in the future.';
  if (!values.referralSource) return 'Choose who referred the child.';
  return parseAge(values.childAge).error;
};

/** The create request. Blank optional text is omitted (pitfall #1, on a create). */
export const buildCreate = (
  values: CaseFormValues,
  today: string
): { payload: YouthFiresetterCaseCreate | null; error: string | null } => {
  const error = check(values, today);
  if (error) return { payload: null, error };
  const { age } = parseAge(values.childAge);
  return {
    error: null,
    payload: {
      referred_on: values.referredOn,
      referral_source: values.referralSource,
      child_first_name: values.childFirstName.trim() || undefined,
      child_age: age ?? undefined,
      guardian_name: values.guardianName.trim() || undefined,
      guardian_phone: values.guardianPhone.trim() || undefined,
      guardian_email: values.guardianEmail.trim() || undefined,
      notes: values.notes.trim() || undefined,
      referred_on_to: values.referredOnTo,
    },
  };
};

/**
 * The change request. Every field the form owns is sent, a blank one as null,
 * so clearing a detail persists (pitfall #1, on an update).
 */
export const buildUpdate = (
  values: CaseFormValues,
  today: string
): { payload: YouthFiresetterCaseUpdate | null; error: string | null } => {
  const error = check(values, today);
  if (error) return { payload: null, error };
  return {
    error: null,
    payload: {
      referred_on: values.referredOn,
      referral_source: values.referralSource,
      child_first_name: blankToNull(values.childFirstName),
      child_age: parseAge(values.childAge).age,
      guardian_name: blankToNull(values.guardianName),
      guardian_phone: blankToNull(values.guardianPhone),
      guardian_email: blankToNull(values.guardianEmail),
      notes: blankToNull(values.notes),
      referred_on_to: values.referredOnTo,
    },
  };
};

export const buildClose = (
  closedOn: string,
  outcome: string,
  referredOn: string,
  today: string
): { payload: YouthFiresetterCaseUpdate | null; error: string | null } => {
  if (!DATE.test(closedOn)) return { payload: null, error: 'Enter the date the case closed.' };
  if (closedOn < referredOn) return { payload: null, error: 'A case cannot close before it was referred.' };
  if (closedOn > today) return { payload: null, error: 'A case cannot close in the future.' };
  if (!outcome) return { payload: null, error: 'Choose how the case ended.' };
  return { payload: { status: 'closed', closed_on: closedOn, outcome }, error: null };
};

export const buildSession = (
  heldOn: string,
  minutes: string,
  deliveredBy: string,
  referredOn: string,
  today: string
): { payload: YouthFiresetterSessionCreate | null; error: string | null } => {
  if (!DATE.test(heldOn)) return { payload: null, error: 'Enter the date of the session.' };
  if (heldOn < referredOn) return { payload: null, error: 'A session cannot come before the referral.' };
  if (heldOn > today) return { payload: null, error: 'A session cannot be dated in the future.' };
  let length: number | undefined;
  if (minutes.trim() !== '') {
    length = Number(minutes);
    if (!Number.isInteger(length) || length < 0 || length > 1440) {
      return { payload: null, error: 'A session lasts between 0 and 1440 minutes.' };
    }
  }
  return {
    error: null,
    payload: { held_on: heldOn, minutes: length, delivered_by: deliveredBy || undefined },
  };
};

/** The option's label, or the code itself if a newer server sent one this screen does not know. */
export const labelOf = (options: YouthFiresetterOption[], value: string | null): string =>
  value === null ? '' : (options.find((o) => o.value === value)?.label ?? value);

/** "Sam, 9" — or what is left once the details were cleared. */
export const childLabel = (found: YouthFiresetterCase): string => {
  if (found.details_cleared) return 'Details cleared';
  const name = found.child_first_name ?? 'Unnamed child';
  return found.child_age === null ? name : `${name}, ${found.child_age}`;
};
