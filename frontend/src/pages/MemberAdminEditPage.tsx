/**
 * Member Admin Edit Page
 *
 * Comprehensive admin edit page for member management.
 * Accessible from the Members Admin Hub, allows admins to edit ALL member fields.
 *
 * The record is shown one section at a time (owner decision, 2026-12-28): the
 * page had grown to some twelve cards in one column. The tabs are listed in
 * `memberEditTabs.ts`. They share one form, so changes made on several of them
 * are kept while moving between them and saved together.
 *
 * Around that form are the parts of the record that save on their own, the same
 * components the member's profile uses: photo, account status, service history,
 * supervisor, qualifications, voting eligibility, ID cards and the directory
 * account. A change in one of those re-reads the member without touching what
 * is typed and unsaved in the form (see `rebaseForm`).
 */

import React, { useEffect, useState, useCallback, useRef } from 'react';
import { useParams, useNavigate, useSearchParams, Link } from 'react-router';
import { userService, locationsService } from '../services/api';
import type { Location } from '../services/api';
import type { UserWithRoles } from '../types/role';
import type { UserProfileUpdate, EmergencyContact, NotificationPreferences } from '../types/user';
import { useRanks } from '../hooks/useRanks';
import { RankOptions } from '../components/RankOptions';
import { withStoredOption } from '../utils/storedOption';
import {
  ADMINISTRATIVE_RANK_HINT,
  canonicalMemberStatus,
  countsAsLife,
  effectiveMemberClass,
} from '../utils/membership';
import { blankToNull } from '../utils/formValues';
import { formatMemberName } from '../utils/memberName';
import { getErrorMessage } from '../utils/errorHandling';
import { AdminPageHeader } from '../components/admin/AdminPageHeader';
import AdminPageTabs from '../components/admin/AdminPageTabs';
import { adminTabPanelProps } from '../components/admin/adminTabPanel';
import { MemberClassificationFields } from '../components/members/MemberClassificationFields';
import { useMembershipTierOptions } from '../hooks/useMembershipTierOptions';
import { MemberClass, MemberStatus, UserStatus, isCurrentMember, userStatusLabel } from '../constants/enums';
import { MemberPhoto } from '../components/member-profile/MemberPhoto';
import { MemberStatusControls } from '../components/member-profile/MemberStatusControls';
import { MemberStatusDialogs } from '../components/member-profile/MemberStatusDialogs';
import { ClearanceSection } from '../components/member-profile/ClearanceSection';
import { PastPositionsEditor } from '../components/member-profile/PastPositionsEditor';
import { QualificationsSection } from '../components/member-profile/QualificationsSection';
import { RetirementSection } from '../components/member-profile/RetirementSection';
import { ServiceHistorySection } from '../components/member-profile/ServiceHistorySection';
import { SupervisorSection } from '../components/member-profile/SupervisorSection';
import { VotingEligibilitySection } from '../components/member-profile/VotingEligibilitySection';
import { GoogleAccountPanel } from '../modules/membership/components/GoogleAccountPanel';
import { MemberIdCardsPanel } from '../modules/membership/components/MemberIdCardsPanel';
import { DIRECTORY_INTEGRATIONS } from '../modules/membership/constants/googleAccount';
import { NFC_ID_CARDS_INTEGRATION } from '../modules/membership/constants/idCards';
import { useMemberGoogleAccount } from '../modules/membership/hooks/useMemberGoogleAccount';
import { useConnectedIntegrations } from '../hooks/useConnectedIntegrations';
import { useEnabledModules } from '../hooks/useEnabledModules';
import { useTimezone } from '../hooks/useTimezone';
import { useAuthStore } from '../stores/authStore';
import { statusDialogFor, type MemberStatusDialog } from '../utils/memberStatusDialog';
import { FormField } from '../components/ux/FormField';
import { useConfirm } from '../contexts/ConfirmContext';
import { useLeaveGuard } from '../hooks/useLeaveGuard';
import { useUnsavedChanges } from '../hooks/useUnsavedChanges';
import { mapServerFieldErrors, type ServerFieldSpec } from '../utils/serverFieldErrors';
import { isStepUpRequired } from '../utils/stepUp';
import { memberEditTabs, tabLabel, type MemberEditTab } from './memberEditTabs';

/**
 * Written out because the URL cannot supply it: `/members/admin/edit` is not a
 * page, so a generated trail ends on a plain-text "Edit" crumb.
 */
const EDIT_MEMBER_TRAIL = [
  { label: 'Members', path: '/members' },
  { label: 'Members Administration', path: '/members/admin' },
];

interface FormData {
  first_name: string;
  middle_name: string;
  last_name: string;
  preferred_name: string;
  date_of_birth: string;
  personal_email: string;
  membership_number: string;
  rank: string;
  station: string;
  platoon: string;
  hire_date: string;
  member_class: string;
  member_status: string;
  compliance_exempt: boolean;
  no_longer_rides: boolean;
  email: string;
  phone: string;
  mobile: string;
  email_notifications: boolean;
  sms_notifications: boolean;
  address_street: string;
  address_city: string;
  address_state: string;
  address_zip: string;
  address_country: string;
  emergency_contacts: EmergencyContact[];
}

function buildInitialForm(
  user: UserWithRoles & { personal_email?: string; membership_type?: string; compliance_exempt?: boolean }
): FormData {
  return {
    first_name: user.first_name || '',
    middle_name: user.middle_name || '',
    last_name: user.last_name || '',
    preferred_name: user.preferred_name || '',
    date_of_birth: user.date_of_birth || '',
    personal_email: user.personal_email || '',
    membership_number: user.membership_number || '',
    rank: user.rank || '',
    station: user.station || '',
    platoon: user.platoon || '',
    hire_date: user.hire_date || '',
    // The pair, derived from the legacy value for a row written before it
    // existed. A member on a department tier whose class was never recorded
    // reads as operational here and is written as such on save -- an officer
    // opening this page to set the class is the intended way out.
    // Blank when nothing on record says, so the control asks for it instead of
    // showing a class the save would not send.
    member_class: effectiveMemberClass(user.member_class, user.membership_type) ?? '',
    member_status:
      canonicalMemberStatus(user.member_status) ?? canonicalMemberStatus(user.membership_type) ?? MemberStatus.REGULAR,
    compliance_exempt: user.compliance_exempt || false,
    no_longer_rides: user.no_longer_rides || false,
    email: user.email || '',
    phone: user.phone || '',
    mobile: user.mobile || '',
    // On unless switched off, which is how the server reads an unset choice.
    email_notifications: user.notification_preferences?.email_notifications ?? true,
    sms_notifications: user.notification_preferences?.sms_notifications ?? true,
    address_street: user.address_street || '',
    address_city: user.address_city || '',
    address_state: user.address_state || '',
    address_zip: user.address_zip || '',
    address_country: user.address_country || '',
    emergency_contacts: user.emergency_contacts ? user.emergency_contacts.map((ec) => ({ ...ec })) : [],
  };
}

/**
 * The form after the member was re-read behind it: a box the officer has not
 * touched takes the new value, and one they have typed in keeps what they typed.
 */
function rebaseForm(form: FormData, before: FormData, after: FormData): FormData {
  return { ...after, ...Object.fromEntries(changedFields(form, before).map((key) => [key, form[key]])) };
}

/**
 * The tab each field is on. Every field needs one: it decides which tab says it
 * has unsaved changes, and which one opens when the field is refused.
 */
const FIELD_TAB: Record<keyof FormData, MemberEditTab> = {
  first_name: 'personal',
  middle_name: 'personal',
  last_name: 'personal',
  preferred_name: 'personal',
  date_of_birth: 'personal',
  personal_email: 'personal',
  membership_number: 'membership',
  rank: 'membership',
  station: 'membership',
  platoon: 'membership',
  hire_date: 'membership',
  member_class: 'membership',
  member_status: 'membership',
  compliance_exempt: 'membership',
  no_longer_rides: 'membership',
  email: 'contact',
  phone: 'contact',
  mobile: 'contact',
  email_notifications: 'contact',
  sms_notifications: 'contact',
  address_street: 'contact',
  address_city: 'contact',
  address_state: 'contact',
  address_zip: 'contact',
  address_country: 'contact',
  emergency_contacts: 'contact',
};

const changedFields = (form: FormData, stored: FormData): (keyof FormData)[] =>
  (Object.keys(form) as (keyof FormData)[]).filter((key) => JSON.stringify(form[key]) !== JSON.stringify(stored[key]));

type TextField =
  | 'first_name'
  | 'middle_name'
  | 'last_name'
  | 'preferred_name'
  | 'date_of_birth'
  | 'personal_email'
  | 'membership_number'
  | 'rank'
  | 'station'
  | 'platoon'
  | 'hire_date'
  | 'email'
  | 'phone'
  | 'mobile'
  | 'address_street'
  | 'address_city'
  | 'address_state'
  | 'address_zip'
  | 'address_country';

// Labels and limits from UserUpdate and EmergencyContact
// (backend/app/schemas/user.py), which PATCH /users/{id}/profile validates.
const PROFILE_FIELDS: Record<TextField, ServerFieldSpec & { id: string }> = {
  first_name: { label: 'First name', maxLength: 100, id: 'member-first-name' },
  middle_name: { label: 'Middle name', maxLength: 100, id: 'member-middle-name' },
  last_name: { label: 'Last name', maxLength: 100, id: 'member-last-name' },
  preferred_name: { label: 'Preferred name', maxLength: 100, id: 'member-preferred-name' },
  date_of_birth: { label: 'Date of birth', id: 'member-date-of-birth' },
  personal_email: { label: 'Personal email', maxLength: 255, id: 'member-personal-email' },
  membership_number: { label: 'Membership number', maxLength: 50, id: 'member-membership-number' },
  rank: { label: 'Rank', maxLength: 100, id: 'member-rank' },
  station: { label: 'Station', maxLength: 100, id: 'member-station' },
  platoon: { label: 'Platoon', maxLength: 20, id: 'member-platoon' },
  hire_date: { label: 'Hire date', id: 'member-hire-date' },
  // Saved through PATCH /users/{id}/contact-info, not with the rest: changing
  // where password resets go asks the officer to confirm who they are.
  email: { label: 'Organization email', id: 'member-email' },
  phone: { label: 'Phone', maxLength: 20, id: 'member-phone' },
  mobile: { label: 'Mobile', maxLength: 20, id: 'member-mobile' },
  address_street: { label: 'Street address', maxLength: 255, id: 'member-address-street' },
  address_city: { label: 'City', maxLength: 100, id: 'member-address-city' },
  address_state: { label: 'State', maxLength: 50, id: 'member-address-state' },
  address_zip: { label: 'ZIP code', maxLength: 20, id: 'member-address-zip' },
  address_country: { label: 'Country', maxLength: 100, id: 'member-address-country' },
};
const STATUS_FIELD = { label: 'Membership status', id: 'edit-member-status' };
const TEXT_FIELDS = Object.keys(PROFILE_FIELDS) as TextField[];

type ContactField = 'name' | 'relationship' | 'phone' | 'email';
const CONTACT_FIELDS: Record<ContactField, ServerFieldSpec> = {
  name: { label: 'Name', maxLength: 100 },
  relationship: { label: 'Relationship', maxLength: 50 },
  phone: { label: 'Phone', maxLength: 20 },
  email: { label: 'Email' },
};
const contactKey = (index: number, field: ContactField) => `contact-${index}-${field}`;

const LABEL_CLASS = 'form-label';
const FORM_ID = 'member-edit-form';
const TABS_ID = 'member-edit';
const FORM_TABS: readonly MemberEditTab[] = [...new Set(Object.values(FIELD_TAB))];
const INPUT_CLASS = 'form-input bg-theme-surface-secondary px-3 text-sm';

function createEmptyContact(): EmergencyContact {
  return {
    name: '',
    relationship: '',
    phone: '',
    email: '',
    is_primary: false,
  };
}

/**
 * Keyed by member, so going from one member's edit page to another's starts a
 * new page: Save writes the form to the member in the address bar, and a load or
 * save still running for the previous member must not fill this one's form.
 */
export const MemberAdminEditPage: React.FC = () => {
  const { userId } = useParams<{ userId: string }>();
  return <MemberAdminEdit key={userId} userId={userId} />;
};

const MemberAdminEdit: React.FC<{ userId: string | undefined }> = ({ userId }) => {
  const navigate = useNavigate();
  const { confirm } = useConfirm();
  const { rankOptions, formatRank } = useRanks();
  const tz = useTimezone();
  const { user: currentUser, checkPermission } = useAuthStore();
  const modules = useEnabledModules();
  const electionsEnabled = !modules.isLoading && modules.isModuleOn('elections');
  const isSelf = currentUser?.id === userId;

  const [user, setUser] = useState<
    (UserWithRoles & { personal_email?: string; membership_type?: string; compliance_exempt?: boolean }) | null
  >(null);
  const [form, setForm] = useState<FormData | null>(null);
  const [initialForm, setInitialForm] = useState<FormData | null>(null);
  const [availableStations, setAvailableStations] = useState<Location[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [photoError, setPhotoError] = useState<string | null>(null);
  const [statusDialog, setStatusDialog] = useState<MemberStatusDialog | null>(null);
  // null = not loaded / unreadable, so the page claims nothing either way.
  const [smsConsentGranted, setSmsConsentGranted] = useState<boolean | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  // Keyed by profile field name, or by `contact-<index>-<field>` for a contact.
  const [fieldErrors, setFieldErrors] = useState<Record<string, string | undefined>>({});
  // What takes focus once its tab is open and the save that refused it is over:
  // a field on a closed tab, or one disabled by a running save, cannot.
  const pendingFocus = useRef<{ tab: MemberEditTab; id: string } | null>(null);
  const messagesRef = useRef<HTMLDivElement>(null);
  const clearFieldError = (key: string) => setFieldErrors((prev) => (prev[key] ? { ...prev, [key]: undefined } : prev));

  const fetchUser = useCallback(async () => {
    if (!userId) return;

    try {
      setLoading(true);
      setError(null);
      const userData = await userService.getUserWithRoles(userId);
      // The API may return personal_email and membership_type even though UserWithRoles doesn't declare them
      const extendedUser = userData as UserWithRoles & {
        personal_email?: string;
        membership_type?: string;
        compliance_exempt?: boolean;
      };
      setUser(extendedUser);
      const formData = buildInitialForm(extendedUser);
      setForm(formData);
      setInitialForm(formData);
    } catch (err: unknown) {
      setError(getErrorMessage(err, 'Unable to load member data. Try again.'));
    } finally {
      setLoading(false);
    }
  }, [userId]);

  useEffect(() => {
    void fetchUser();
  }, [fetchUser]);

  const showVoting = electionsEnabled && checkPermission('elections.manage');
  const [searchParams, setSearchParams] = useSearchParams();
  const requestedTab = searchParams.get('tab');
  const openTab = (next: MemberEditTab) => {
    // Replaced, not pushed: Back leaves the member rather than walking the tabs.
    setSearchParams(
      (prev) => {
        const params = new URLSearchParams(prev);
        params.set('tab', next);
        return params;
      },
      { replace: true }
    );
  };

  /** Re-read the member after one of the parts that save on their own. */
  const [serviceHistorySaves, setServiceHistorySaves] = useState(0);

  const refreshMember = async () => {
    if (!userId) return;
    try {
      const refreshed = (await userService.getUserWithRoles(userId)) as UserWithRoles & {
        personal_email?: string;
        membership_type?: string;
        compliance_exempt?: boolean;
      };
      const after = buildInitialForm(refreshed);
      setUser(refreshed);
      setForm((prev) => {
        if (!prev || !initialForm) return after;
        const kept = rebaseForm(prev, initialForm, after);
        // Retired holds both boxes, so an unsaved change to one cannot be kept.
        return refreshed.retired_on
          ? { ...kept, no_longer_rides: after.no_longer_rides, compliance_exempt: after.compliance_exempt }
          : kept;
      });
      setInitialForm(after);
    } catch (err: unknown) {
      setError(getErrorMessage(err, 'Saved, but the page could not be refreshed. Reload it to see the change.'));
    }
  };

  const refreshAfterServiceChange = () => {
    setServiceHistorySaves((saves) => saves + 1);
    void refreshMember();
  };

  useEffect(() => {
    if (!userId) return;
    let cancelled = false;
    userService
      .getUserConsents(userId)
      .then((items) => {
        if (!cancelled) {
          setSmsConsentGranted(items.some((c) => c.consent_type === 'sms_notifications' && c.granted === true));
        }
      })
      .catch(() => {
        if (!cancelled) setSmsConsentGranted(null);
      });
    return () => {
      cancelled = true;
    };
  }, [userId]);

  // Both panels belong to an integration the department may not have connected.
  const { isConnected, loading: integrationsLoading } = useConnectedIntegrations();
  const showIdCards =
    checkPermission('members.manage_id_cards') && !integrationsLoading && isConnected(NFC_ID_CARDS_INTEGRATION);
  const directoryAccount = useMemberGoogleAccount(
    userId,
    !integrationsLoading && DIRECTORY_INTEGRATIONS.some((type) => isConnected(type))
  );

  useEffect(() => {
    locationsService
      .getLocations({ is_active: true, exclude_rooms: true })
      .then((locs) => {
        setAvailableStations(locs.filter((l: Location) => l.address));
      })
      .catch(() => {
        /* non-critical UI data */
      });
  }, []);

  const tabs = memberEditTabs({
    idCards: showIdCards,
    directoryAccount: Boolean(directoryAccount.account),
    voting: showVoting,
  });
  // A tab this viewer is not shown opens the first one instead.
  const activeTab = tabs.find((tab) => tab.id === requestedTab)?.id ?? 'personal';

  // Save is pinned to the foot of the screen, and what it answers is written at
  // the top of the page, which may be scrolled out of view. A refused field says
  // what is wrong beside itself, so it is left in view instead. This runs before
  // the effect below, which clears the pending field.
  useEffect(() => {
    if (saving || pendingFocus.current || !(error || successMessage)) return;
    messagesRef.current?.scrollIntoView?.({ block: 'nearest' });
  }, [saving, error, successMessage]);

  // Follows the refusals as well as the save: one found before anything is sent
  // starts and ends the save in a single update, so `saving` never changes here.
  useEffect(() => {
    const target = pendingFocus.current;
    if (!target || saving || target.tab !== activeTab) return;
    pendingFocus.current = null;
    document.getElementById(target.id)?.focus();
  }, [activeTab, saving, fieldErrors]);

  // An administrative member holds no operational rank: the server refuses the
  // pair, so the rank is cleared in the same request as the class. The rank they
  // held is kept here, so choosing Administrative by mistake and choosing the old
  // class again does not strip it.
  const rankBeforeAdministrative = useRef('');
  const isAdministrative = form?.member_class === MemberClass.ADMINISTRATIVE;
  const { tiers } = useMembershipTierOptions();
  // The mark keeps both boxes ticked, and the server refuses to untick either.
  const isRetired = Boolean(user?.retired_on);

  const handleFlagChange = (
    field: 'compliance_exempt' | 'no_longer_rides' | 'email_notifications' | 'sms_notifications',
    checked: boolean
  ) => {
    setSuccessMessage(null);
    setForm((prev) => (prev ? { ...prev, [field]: checked } : prev));
  };

  const handleFieldChange = (field: keyof Omit<FormData, 'emergency_contacts'>, value: string) => {
    if (!form) return;
    setSuccessMessage(null);
    clearFieldError(field);
    setForm((prev) => (prev ? { ...prev, [field]: value } : prev));
  };

  const handleEmergencyContactChange = (index: number, field: keyof EmergencyContact, value: string | boolean) => {
    if (!form) return;
    setSuccessMessage(null);
    clearFieldError(contactKey(index, field as ContactField));
    setForm((prev) => {
      if (!prev) return prev;
      const updatedContacts = prev.emergency_contacts.map((contact, i) => {
        if (i === index) return { ...contact, [field]: value };
        // One primary contact: a crew reading this in an emergency calls one person first.
        return field === 'is_primary' && value ? { ...contact, is_primary: false } : contact;
      });
      return { ...prev, emergency_contacts: updatedContacts };
    });
  };

  const handleAddEmergencyContact = () => {
    if (!form) return;
    setSuccessMessage(null);
    setForm((prev) => {
      if (!prev) return prev;
      return { ...prev, emergency_contacts: [...prev.emergency_contacts, createEmptyContact()] };
    });
  };

  const handleRemoveEmergencyContact = (index: number) => {
    if (!form) return;
    setSuccessMessage(null);
    setForm((prev) => {
      if (!prev) return prev;
      const updatedContacts = prev.emergency_contacts.filter((_, i) => i !== index);
      return { ...prev, emergency_contacts: updatedContacts };
    });
    // The indexes shift, so a flag would land on the wrong contact.
    setFieldErrors((prev) => Object.fromEntries(Object.entries(prev).filter(([key]) => !key.startsWith('contact-'))));
  };

  const handleSave = async () => {
    if (!form || !initialForm || !userId || !user) return;

    try {
      setSaving(true);
      setError(null);
      setSuccessMessage(null);
      setFieldErrors({});
      // Single-save rule (owner, 2026-11-05): what the member record cannot
      // hold is left out, everything else saves, and each refused field keeps
      // the stored value on the server and its flag here until it is fixed.
      const refused: Record<string, string> = {};
      let contactMessage: string | undefined;

      // Build the profile update with only changed fields
      const profileUpdate: UserProfileUpdate = {};
      let hasProfileChanges = false;

      // A blank legal name is left out rather than sent: the server refuses
      // one, an omitted key keeps the stored name, and the rest still saves
      // (owner rule 2026-11-05: save with an error, flag it until resolved).
      const firstName = form.first_name.trim();
      const lastName = form.last_name.trim();
      const blankedNames: string[] = [];
      if (form.first_name !== initialForm.first_name) {
        if (firstName) profileUpdate.first_name = firstName;
        else blankedNames.push('first name');
        hasProfileChanges = true;
      }
      // Optional text goes through blankToNull, like the dates below: an
      // update is dumped with exclude_unset, so '' would be stored as an
      // empty string rather than cleared (workflow re-check MR-5).
      if (form.middle_name !== initialForm.middle_name) {
        profileUpdate.middle_name = blankToNull(form.middle_name);
        hasProfileChanges = true;
      }
      if (form.last_name !== initialForm.last_name) {
        if (lastName) profileUpdate.last_name = lastName;
        else blankedNames.push('last name');
        hasProfileChanges = true;
      }
      if (form.preferred_name !== initialForm.preferred_name) {
        profileUpdate.preferred_name = blankToNull(form.preferred_name);
        hasProfileChanges = true;
      }
      if (form.date_of_birth !== initialForm.date_of_birth) {
        // `null`, not `''`: the browser's clear affordance on a date input
        // yields an empty string, which `Optional[date]` rejects with a 422 —
        // so the field could never be cleared, and the 422's array-shaped
        // `detail` then took the page down (see the catch below).
        profileUpdate.date_of_birth = blankToNull(form.date_of_birth);
        hasProfileChanges = true;
      }
      if (form.personal_email !== initialForm.personal_email) {
        profileUpdate.personal_email = blankToNull(form.personal_email);
        hasProfileChanges = true;
      }
      if (form.membership_number !== initialForm.membership_number) {
        profileUpdate.membership_number = blankToNull(form.membership_number);
        hasProfileChanges = true;
      }
      if (form.rank !== initialForm.rank) {
        profileUpdate.rank = blankToNull(form.rank);
        hasProfileChanges = true;
      }
      if (form.station !== initialForm.station) {
        profileUpdate.station = blankToNull(form.station);
        hasProfileChanges = true;
      }
      if (form.platoon !== initialForm.platoon) {
        profileUpdate.platoon = blankToNull(form.platoon);
        hasProfileChanges = true;
      }
      if (form.hire_date !== initialForm.hire_date) {
        profileUpdate.hire_date = blankToNull(form.hire_date);
        hasProfileChanges = true;
      }
      if (form.phone !== initialForm.phone) {
        profileUpdate.phone = blankToNull(form.phone);
        hasProfileChanges = true;
      }
      if (form.mobile !== initialForm.mobile) {
        profileUpdate.mobile = blankToNull(form.mobile);
        hasProfileChanges = true;
      }
      if (form.address_street !== initialForm.address_street) {
        profileUpdate.address_street = blankToNull(form.address_street);
        hasProfileChanges = true;
      }
      if (form.address_city !== initialForm.address_city) {
        profileUpdate.address_city = blankToNull(form.address_city);
        hasProfileChanges = true;
      }
      if (form.address_state !== initialForm.address_state) {
        profileUpdate.address_state = blankToNull(form.address_state);
        hasProfileChanges = true;
      }
      if (form.address_zip !== initialForm.address_zip) {
        profileUpdate.address_zip = blankToNull(form.address_zip);
        hasProfileChanges = true;
      }
      if (form.address_country !== initialForm.address_country) {
        profileUpdate.address_country = blankToNull(form.address_country);
        hasProfileChanges = true;
      }

      // Check if emergency contacts changed
      const contactsChanged =
        JSON.stringify(form.emergency_contacts) !== JSON.stringify(initialForm.emergency_contacts);
      if (contactsChanged) {
        // `EmergencyContact` requires a name, relationship and phone and types the
        // email as `EmailStr | None`, so an untouched Email box (`''`) was a
        // 422 that discarded the whole save. Blank emails are omitted, and
        // the required fields are checked here, before anything is sent.
        const contacts = form.emergency_contacts.map((c) => ({
          name: c.name.trim(),
          relationship: c.relationship.trim(),
          phone: c.phone.trim(),
          email: c.email?.trim() || undefined,
          is_primary: c.is_primary,
        }));
        const incomplete = contacts.findIndex((c) => !c.name || !c.relationship || !c.phone);
        if (incomplete >= 0) {
          // The list is one value on the server, so it is left out whole and
          // the stored contacts are kept until this one is complete.
          contactMessage = `Emergency contact ${incomplete + 1} needs a name, a relationship and a phone number.`;
          contacts.forEach((c, i) => {
            if (!c.name) refused[contactKey(i, 'name')] = 'Enter a name.';
            if (!c.relationship) refused[contactKey(i, 'relationship')] = 'Enter a relationship.';
            if (!c.phone) refused[contactKey(i, 'phone')] = 'Enter a phone number.';
          });
        } else {
          profileUpdate.emergency_contacts = contacts;
          hasProfileChanges = true;
        }
      }

      // Class and status travel together, always both: the backend reads a
      // write to either as a statement about the pair, and a status sent
      // alone against a member on a department tier would have it invent a
      // class. One request with the rest of the profile, so a refused pair
      // (an unknown tier) leaves the rank and everything else untouched too.
      const classChanged = form.member_class !== initialForm.member_class;
      // Only a move into or out of the administrative class touches the rank.
      const rankFollowsClass =
        classChanged &&
        (form.member_class === MemberClass.ADMINISTRATIVE || initialForm.member_class === MemberClass.ADMINISTRATIVE);
      const classificationChanged = classChanged || form.member_status !== initialForm.member_status;
      if (classificationChanged) {
        profileUpdate.member_class = form.member_class as MemberClass;
        profileUpdate.member_status = form.member_status;
        hasProfileChanges = true;
      }

      if (form.no_longer_rides !== initialForm.no_longer_rides) {
        profileUpdate.no_longer_rides = form.no_longer_rides;
        hasProfileChanges = true;
      }

      // Check if compliance_exempt changed
      const complianceExemptChanged = form.compliance_exempt !== initialForm.compliance_exempt;

      const email = form.email.trim();
      const emailChanged = email !== initialForm.email;
      if (emailChanged && !email) refused.email = 'Enter an organization email.';
      const sendEmail = emailChanged && Boolean(email);
      const notificationsChanged =
        form.email_notifications !== initialForm.email_notifications ||
        form.sms_notifications !== initialForm.sms_notifications;

      if (!hasProfileChanges && !complianceExemptChanged && !sendEmail && !notificationsChanged) {
        if (Object.keys(refused).length > 0) {
          showRefused(refused, form.emergency_contacts.length, false, contactMessage);
        } else {
          setSuccessMessage('No changes to save.');
        }
        return;
      }

      // Save profile fields
      let profileSaved = Object.keys(profileUpdate).length > 0;
      if (hasProfileChanges) {
        const specs = profileFieldSpecs(form.emergency_contacts.length);
        let rest: Record<string, unknown> = { ...profileUpdate };
        // The server checks in stages, so one answer may not name every field
        // it will refuse. Each refusal drops at least one key, so this ends.
        for (;;) {
          try {
            await userService.updateUserProfile(userId, rest);
            break;
          } catch (err: unknown) {
            const mapped = mapServerFieldErrors(err, specs);
            const sent = Object.keys(mapped?.fieldErrors ?? {})
              .map((key) => (key.startsWith('contact-') ? 'emergency_contacts' : key))
              .filter((key) => key in rest);
            // A refusal the page has no field for fails the save as before.
            if (!mapped || sent.length === 0 || mapped.unmatched.length > 0) throw err;
            Object.assign(refused, mapped.fieldErrors);
            // The class and the status are one answer, so neither goes alone,
            // and the class may have cleared or restored the rank.
            if (sent.includes('member_status')) sent.push('member_class', ...(rankFollowsClass ? ['rank'] : []));
            rest = Object.fromEntries(Object.entries(rest).filter(([key]) => !sent.includes(key)));
            if (Object.keys(rest).length === 0) {
              profileSaved = false;
              break;
            }
          }
        }
      }

      // Save compliance exemption separately if changed
      let exemptionError: string | null = null;
      if (complianceExemptChanged) {
        try {
          await userService.setComplianceExemption(userId, form.compliance_exempt);
        } catch (err: unknown) {
          // With nothing else saved this is an ordinary failure. Otherwise the
          // profile is already stored, and "not saved" would be untrue of it.
          if (!hasProfileChanges && !sendEmail && !notificationsChanged) throw err;
          exemptionError = getErrorMessage(err, 'Unable to change the compliance exemption. Try again.');
        }
      }

      // The email goes alone, so a refused one (already in use, or a cancelled
      // confirmation) cannot take the notification choices down with it.
      if (sendEmail) {
        try {
          await userService.updateContactInfo(userId, { email });
        } catch (err: unknown) {
          refused.email = isStepUpRequired(err)
            ? "The confirmation was cancelled. Save again to confirm it's you."
            : getErrorMessage(err, 'Unable to change this email. Try again.');
        }
      }
      let notificationError: string | null = null;
      if (notificationsChanged) {
        // Only the choices changed here: the server merges, and sending the
        // rest as loaded would undo an opt-out the member made meanwhile.
        const preferences: Partial<NotificationPreferences> = {
          ...(form.email_notifications !== initialForm.email_notifications && {
            email_notifications: form.email_notifications,
          }),
          ...(form.sms_notifications !== initialForm.sms_notifications && {
            sms_notifications: form.sms_notifications,
          }),
        };
        try {
          await userService.updateNotificationPreferences(userId, preferences);
        } catch (err: unknown) {
          notificationError = getErrorMessage(err, 'Unable to change the notification preferences. Try again.');
        }
      }

      // Re-fetch user to get updated data
      const updatedUser = await userService.getUserWithRoles(userId);
      const extendedUser = updatedUser as UserWithRoles & {
        personal_email?: string;
        membership_type?: string;
        compliance_exempt?: boolean;
      };
      setUser(extendedUser);
      const newFormData = buildInitialForm(extendedUser);
      // A refused field keeps what was typed, so it can be corrected, while
      // the baseline is what was stored; the page stays changed until it is.
      const shown: FormData = { ...newFormData };
      for (const key of TEXT_FIELDS) if (refused[key] !== undefined) shown[key] = form[key];
      if (Object.keys(refused).some((key) => key.startsWith('contact-'))) {
        shown.emergency_contacts = form.emergency_contacts;
      }
      if (refused.member_status !== undefined) {
        shown.member_class = form.member_class;
        shown.member_status = form.member_status;
        if (rankFollowsClass) shown.rank = form.rank;
      }
      if (exemptionError) shown.compliance_exempt = form.compliance_exempt;
      if (notificationError) {
        shown.email_notifications = form.email_notifications;
        shown.sms_notifications = form.sms_notifications;
      }
      setForm(shown);
      setInitialForm(newFormData);

      const failures = [
        exemptionError && `The compliance exemption was not changed: ${exemptionError}`,
        notificationError && `The notification preferences were not changed: ${notificationError}`,
      ].filter(Boolean);
      const savedRest =
        profileSaved ||
        (complianceExemptChanged && !exemptionError) ||
        (sendEmail && refused.email === undefined) ||
        (notificationsChanged && !notificationError);

      if (Object.keys(refused).length > 0) {
        showRefused(refused, form.emergency_contacts.length, savedRest, contactMessage);
        if (failures.length > 0) setError((prev) => [prev, ...failures].filter(Boolean).join(' '));
        return;
      }
      if (failures.length > 0) {
        setError(failures.join(' '));
        if (savedRest) setSuccessMessage('The rest of the member information was saved.');
        return;
      }

      const missing = [
        ...(newFormData.first_name.trim() ? [] : ['first name']),
        ...(newFormData.last_name.trim() ? [] : ['last name']),
      ];
      const kept = blankedNames.filter((n) => !missing.includes(n));
      if (missing.length) {
        setSuccessMessage(
          `Member information saved. This member's ${missing.join(' and ')} ${missing.length > 1 ? 'are' : 'is'} still missing.`
        );
      } else if (kept.length) {
        setSuccessMessage(
          `Member information saved. A name can't be blank, so the saved ${kept.join(' and ')} ${kept.length > 1 ? 'were' : 'was'} kept.`
        );
      } else {
        setSuccessMessage('Member information saved.');
      }
    } catch (err: unknown) {
      const status = (err as { response?: { status?: number } })?.response?.status;
      if (isStepUpRequired(err)) {
        // The API client already asked "Confirm it's you"; this 403 reaching
        // the page means the officer cancelled it, not that they lack the
        // permission. The form keeps every edit, so a second save re-asks.
        setError(
          "Not saved: the confirmation was cancelled. Your changes are still here; save again to confirm it's you."
        );
      } else if (status === 403) {
        setError('You do not have permission to update this member. Contact an administrator.');
      } else {
        // Through `getErrorMessage`, which flattens a 422's array-shaped
        // `detail` into a sentence. Assigning it straight to state typed
        // `string | null` put an array in the JSX, and React threw "Objects
        // are not valid as a React child" — the ErrorBoundary replaced the
        // whole page with the error screen instead of showing the message.
        setError(getErrorMessage(err, 'Unable to save member information. Try again.'));
      }
    } finally {
      setSaving(false);
    }
  };

  const profileFieldSpecs = (contactCount: number): Record<string, ServerFieldSpec> => {
    const specs: Record<string, ServerFieldSpec> = {};
    for (const key of TEXT_FIELDS)
      specs[key] = { label: PROFILE_FIELDS[key].label, maxLength: PROFILE_FIELDS[key].maxLength, api: key };
    for (let i = 0; i < contactCount; i += 1) {
      for (const field of Object.keys(CONTACT_FIELDS) as ContactField[]) {
        specs[contactKey(i, field)] = { ...CONTACT_FIELDS[field], api: `emergency_contacts.${i}.${field}` };
      }
    }
    specs.member_status = { label: STATUS_FIELD.label, api: 'member_status' };
    return specs;
  };

  const showRefused = (refused: Record<string, string>, contactCount: number, savedRest: boolean, message?: string) => {
    setFieldErrors(refused);
    const order = [
      ...TEXT_FIELDS,
      'member_status',
      ...Array.from({ length: contactCount }, (_, i) =>
        (Object.keys(CONTACT_FIELDS) as ContactField[]).map((f) => contactKey(i, f))
      ).flat(),
    ];
    const first = order.find((key) => refused[key]);
    const field = first === 'member_status' ? STATUS_FIELD : PROFILE_FIELDS[first as TextField];
    const contact = /^contact-(\d+)-/.exec(first ?? '');
    setError(
      message ??
        (contact
          ? `Emergency contact ${Number(contact[1]) + 1} was not saved. Fix the flagged field and save again.`
          : `${field?.label ?? 'One field'} was not saved. Fix it and save again.`)
    );
    if (savedRest) setSuccessMessage('The rest of the member information was saved.');
    if (first) {
      const target = {
        tab: contact ? FIELD_TAB.emergency_contacts : FIELD_TAB[first as TextField | 'member_status'],
        id: field?.id ?? first,
      };
      pendingFocus.current = target;
      openTab(target.tab);
    }
  };

  const changed = form && initialForm ? changedFields(form, initialForm) : [];
  const isDirty = changed.length > 0;
  const changesOn = (tab: MemberEditTab) => changed.filter((key) => FIELD_TAB[key] === tab).length;
  const changedTabs = tabs.filter((tab) => changesOn(tab.id) > 0).map((tab) => tabLabel(tab.id));
  useUnsavedChanges({ hasChanges: isDirty });
  const guardLinks = useLeaveGuard(isDirty);

  const handleDiscard = async () => {
    const agreed = await confirm({
      title: 'Discard unsaved changes?',
      message: `Your changes in ${changedTabs.join(', ')} go back to what was last saved.`,
      confirmLabel: 'Discard changes',
      cancelLabel: 'Keep editing',
      variant: 'warning',
    });
    if (!agreed) return;
    setForm(initialForm);
    setFieldErrors({});
    setError(null);
    setSuccessMessage(null);
  };

  if (loading) {
    return (
      <div className="min-h-screen">
        <div data-page-main className="max-w-6xl px-4 py-8 sm:px-6 lg:px-8">
          <div className="flex h-64 items-center justify-center">
            <div className="text-theme-text-muted" role="status" aria-live="polite">
              Loading member data…
            </div>
          </div>
        </div>
      </div>
    );
  }

  if (!user || !form) {
    return (
      <div className="min-h-screen">
        <div data-page-main className="max-w-6xl px-4 py-8 sm:px-6 lg:px-8">
          <AdminPageHeader title="Edit Member" breadcrumbs={EDIT_MEMBER_TRAIL} className="mb-6" />
          <div className="rounded-lg border border-red-500/30 bg-red-500/10 p-4" role="alert" aria-live="assertive">
            <p className="text-sm text-red-800 dark:text-red-300">{error || 'Member not found.'}</p>
          </div>
        </div>
      </div>
    );
  }

  const memberDisplayName = formatMemberName(user) || user.username;

  // Every text, date, email and phone box on the page is the same shape.
  // Autofill is off: the person filling this in is an officer editing someone
  // else's record, and the browser would offer the officer's own details.
  const textField = (
    key: TextField,
    label: string,
    opts: {
      type?: 'text' | 'email' | 'tel' | 'date';
      required?: boolean;
      hint?: React.ReactNode;
      placeholder?: string;
      className?: string;
    } = {}
  ) => {
    const value = form[key];
    const blankRequired =
      opts.required && !value.trim()
        ? `Enter ${/^[aeiou]/i.test(label) ? 'an' : 'a'} ${label.toLowerCase()}.`
        : undefined;
    return (
      <FormField
        label={label}
        id={PROFILE_FIELDS[key].id}
        required={opts.required}
        error={fieldErrors[key] ?? blankRequired}
        hint={opts.hint}
        maxLength={opts.type === 'date' ? undefined : PROFILE_FIELDS[key].maxLength}
        count={value.length}
        labelClassName={LABEL_CLASS}
        className={opts.className}
      >
        {(field) => (
          <input
            {...field}
            type={opts.type ?? 'text'}
            autoComplete="off"
            value={value}
            onChange={(e) => handleFieldChange(key, e.target.value)}
            placeholder={opts.placeholder}
            className={INPUT_CLASS}
            disabled={saving}
          />
        )}
      </FormField>
    );
  };

  return (
    <div className="min-h-screen" onClickCapture={guardLinks}>
      <div data-page-main className="max-w-6xl px-4 py-8 sm:px-6 lg:px-8">
        <AdminPageHeader
          actions={
            <Link to={`/members/admin/history/${userId}`} className="btn-secondary text-sm font-medium">
              View History
            </Link>
          }
          title={`Edit Member: ${memberDisplayName}`}
          breadcrumbs={EDIT_MEMBER_TRAIL}
          description={
            <>
              {[
                `@${user.username}`,
                user.membership_number && `#${user.membership_number}`,
                user.rank && formatRank(user.rank),
                user.station,
              ]
                .filter(Boolean)
                .join(' · ')}{' '}
              &middot; Status: {userStatusLabel(user.status)}{' '}
              <button
                type="button"
                onClick={() => setStatusDialog(statusDialogFor(user.status))}
                className="touch-target-phone text-blue-800 underline hover:text-blue-900 dark:text-blue-400 dark:hover:text-blue-300"
                aria-label={`${user.status === UserStatus.ARCHIVED ? 'Reactivate member' : 'Change status'}, currently ${userStatusLabel(user.status)}`}
              >
                {user.status === UserStatus.ARCHIVED ? 'Reactivate' : 'Change'}
              </button>
            </>
          }
          className="mb-6"
        />

        <div ref={messagesRef} className="scroll-mt-20">
          {/* Success Message */}
          {successMessage && (
            <div
              className="mb-6 rounded-lg border border-green-500/30 bg-green-500/10 p-4"
              role="status"
              aria-live="polite"
            >
              <p className="text-sm text-green-700 dark:text-green-400">{successMessage}</p>
            </div>
          )}

          {/* Error Message */}
          {error && (
            <div
              className="mb-6 rounded-lg border border-red-500/30 bg-red-500/10 p-4"
              role="alert"
              aria-live="assertive"
            >
              <p className="text-sm text-red-800 dark:text-red-300">{error}</p>
            </div>
          )}
        </div>

        <AdminPageTabs<MemberEditTab>
          tabs={tabs.map((tab) => {
            const count = changesOn(tab.id);
            return { ...tab, count, countLabel: count === 1 ? 'unsaved change' : 'unsaved changes' };
          })}
          activeTab={activeTab}
          onTabChange={openTab}
          label="Member record sections"
          idPrefix={TABS_ID}
          className="mb-6"
        />

        {/* Every section stays mounted and the closed ones are hidden, so what is
            typed in one that saves on its own survives a look at another tab. */}
        <div {...adminTabPanelProps(TABS_ID, activeTab)} className="clear-of-action-bar">
          <form
            id={FORM_ID}
            hidden={!FORM_TABS.includes(activeTab)}
            className="space-y-6"
            noValidate
            onSubmit={(e) => {
              e.preventDefault();
              // Enter in a box submits even while the Save button has nothing to save.
              if (isDirty && !saving) void handleSave();
            }}
          >
            {/* Personal Information */}
            <div className="card p-6" hidden={activeTab !== 'personal'}>
              <h2 className="text-theme-text-primary mb-4 text-lg font-semibold">Personal Information</h2>
              <div className="mb-4 flex items-center gap-4">
                <MemberPhoto
                  member={user}
                  canEdit
                  isSelf={isSelf}
                  onChange={(photoUrl) => setUser((prev) => (prev ? { ...prev, photo_url: photoUrl } : prev))}
                  onError={setPhotoError}
                />
                <div className="text-sm">
                  {photoError ? (
                    <p className="text-red-700 dark:text-red-400" role="alert">
                      {photoError}
                    </p>
                  ) : (
                    <p className="text-theme-text-muted">
                      JPEG, PNG or WebP, up to 5MB. A new photo is saved as soon as you choose it.
                    </p>
                  )}
                </div>
              </div>
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                {textField('first_name', 'First Name', { required: true })}
                {textField('middle_name', 'Middle Name')}
                {textField('last_name', 'Last Name', { required: true })}
                {textField('preferred_name', 'Preferred Name', {
                  hint: 'Shown in place of the first name on shifts, events and rosters. Reports and official records keep the legal first name.',
                })}
                {textField('date_of_birth', 'Date of Birth', {
                  type: 'date',
                  hint: 'This field is typically set once. Changes are logged.',
                })}
                {textField('personal_email', 'Personal Email', { type: 'email' })}
              </div>
            </div>

            {/* Department Information */}
            <div className="card p-6" hidden={activeTab !== 'membership'}>
              <h2 className="text-theme-text-primary mb-4 text-lg font-semibold">Department Information</h2>
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                {textField('membership_number', 'Membership Number')}
                <FormField
                  label="Rank"
                  id={PROFILE_FIELDS.rank.id}
                  error={fieldErrors.rank}
                  hint={isAdministrative ? ADMINISTRATIVE_RANK_HINT : undefined}
                  labelClassName={LABEL_CLASS}
                >
                  {(field) => (
                    <select
                      {...field}
                      value={form.rank}
                      onChange={(e) => handleFieldChange('rank', e.target.value)}
                      className={INPUT_CLASS}
                      disabled={saving || isAdministrative}
                    >
                      <option value="">Select Rank</option>
                      <RankOptions
                        options={withStoredOption(rankOptions, initialForm?.rank, formatRank(initialForm?.rank))}
                        held={initialForm?.rank}
                      />
                    </select>
                  )}
                </FormField>
                <FormField
                  label="Station"
                  id={PROFILE_FIELDS.station.id}
                  error={fieldErrors.station}
                  labelClassName={LABEL_CLASS}
                >
                  {(field) => (
                    <select
                      {...field}
                      value={form.station}
                      onChange={(e) => handleFieldChange('station', e.target.value)}
                      className={INPUT_CLASS}
                      disabled={saving}
                    >
                      <option value="">Select Station</option>
                      {withStoredOption(
                        availableStations.map((s) => ({ value: s.name, label: s.name })),
                        initialForm?.station
                      ).map((s) => (
                        <option key={s.value} value={s.value}>
                          {s.label}
                        </option>
                      ))}
                    </select>
                  )}
                </FormField>
                {textField('platoon', 'Platoon', {
                  placeholder: 'e.g. A, B, C',
                  hint: 'Duty platoon for shift rotations',
                })}
                {textField('hire_date', 'Hire Date', {
                  type: 'date',
                  hint: 'This field is typically set once. Changes are logged.',
                })}
                <MemberClassificationFields
                  idPrefix="edit"
                  memberClass={form.member_class}
                  memberStatus={form.member_status}
                  onClassChange={(value) => {
                    if (value === MemberClass.ADMINISTRATIVE && !isAdministrative) {
                      rankBeforeAdministrative.current = form.rank;
                      handleFieldChange('rank', '');
                    } else if (value !== MemberClass.ADMINISTRATIVE && isAdministrative) {
                      handleFieldChange('rank', rankBeforeAdministrative.current);
                    }
                    handleFieldChange('member_class', value);
                  }}
                  onStatusChange={(value) => handleFieldChange('member_status', value)}
                  tiers={tiers}
                  currentStatus={form.member_status}
                  statusError={fieldErrors.member_status}
                  disabled={saving}
                  labelClassName={LABEL_CLASS}
                  selectClassName={INPUT_CLASS}
                />
              </div>

              {/* Administrative and social members don't ride, so the box would
                  say nothing about them. */}
              {form.member_class === MemberClass.OPERATIONAL && (
                <div className="card-secondary mt-4 p-4">
                  <label className="flex cursor-pointer items-start gap-3">
                    <input
                      type="checkbox"
                      checked={form.no_longer_rides}
                      onChange={(e) => handleFlagChange('no_longer_rides', e.target.checked)}
                      className="form-checkbox border-theme-surface-border mt-0.5"
                      disabled={saving || isRetired}
                    />
                    <div>
                      <span className="text-theme-text-primary text-sm font-medium">No longer rides</span>
                      <p className="text-theme-text-muted mt-1 text-xs">
                        This member stays operational and keeps their ballots, but cannot sign up for shifts. They are
                        excused from training if their membership tier excuses members who don&apos;t ride, as the Life
                        tier does unless your department changed it.
                      </p>
                    </div>
                  </label>
                </div>
              )}

              {/* Compliance Exemption */}
              <div className="card-secondary mt-4 p-4">
                <label className="flex cursor-pointer items-start gap-3">
                  <input
                    type="checkbox"
                    checked={form.compliance_exempt}
                    onChange={(e) => handleFlagChange('compliance_exempt', e.target.checked)}
                    className="form-checkbox border-theme-surface-border mt-0.5"
                    disabled={saving || isRetired}
                  />
                  <div>
                    <span className="text-theme-text-primary text-sm font-medium">Exempt from Compliance</span>
                    <p className="text-theme-text-muted mt-1 text-xs">
                      This member is not checked against training requirements, shift minimums, admin-hour targets or
                      certificate maintenance, and does not appear as non-compliant in reports or dashboards. Use for
                      honorary or other members who do not need to stay compliant. Marking a Life member Retired turns
                      this on.
                    </p>
                  </div>
                </label>
              </div>
            </div>

            {/* Contact Information */}
            <div className="card p-6" hidden={activeTab !== 'contact'}>
              <h2 className="text-theme-text-primary mb-4 text-lg font-semibold">Contact Information</h2>
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                {textField('email', 'Organization Email', {
                  type: 'email',
                  required: true,
                  hint: "Password resets go to this address. Changing it asks you to confirm it's you.",
                })}
                {textField('phone', 'Phone', { type: 'tel' })}
                {textField('mobile', 'Mobile', { type: 'tel' })}
              </div>
              <fieldset className="border-theme-surface-border mt-4 border-t pt-4" disabled={saving}>
                <legend className="sr-only">Notification preferences</legend>
                <p className="form-label mb-3" aria-hidden="true">
                  Notification Preferences
                </p>
                <div className="space-y-2">
                  <label className="flex cursor-pointer items-center">
                    <input
                      type="checkbox"
                      checked={form.email_notifications}
                      onChange={(e) => handleFlagChange('email_notifications', e.target.checked)}
                      className="form-checkbox border-theme-surface-border"
                    />
                    <span className="text-theme-text-secondary ml-2 text-sm">Email notifications</span>
                  </label>
                  {/* Off without the member's own consent on record, because the
                    send path checks that consent and nothing set here can
                    switch texts on for a member who never gave it. */}
                  <label
                    className={`flex items-center ${smsConsentGranted === true ? 'cursor-pointer' : 'cursor-not-allowed'}`}
                  >
                    <input
                      type="checkbox"
                      checked={form.sms_notifications && smsConsentGranted === true}
                      disabled={smsConsentGranted !== true}
                      onChange={(e) => handleFlagChange('sms_notifications', e.target.checked)}
                      className="form-checkbox border-theme-surface-border disabled:opacity-50"
                    />
                    <span className="text-theme-text-secondary ml-2 text-sm">
                      Urgent text messages (in addition to email)
                    </span>
                  </label>
                  {smsConsentGranted === false && (
                    <p className="text-theme-text-muted text-sm">
                      No text-message consent on record. Texts stay off until the member turns them on in Settings →
                      Notifications. Staff cannot give consent for them.
                    </p>
                  )}
                </div>
              </fieldset>
            </div>

            {/* Address */}
            <div className="card p-6" hidden={activeTab !== 'contact'}>
              <h2 className="text-theme-text-primary mb-4 text-lg font-semibold">Address</h2>
              <div className="space-y-4">
                {textField('address_street', 'Street Address')}
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-4">
                  {textField('address_city', 'City')}
                  {textField('address_state', 'State')}
                  {textField('address_zip', 'ZIP Code')}
                  {textField('address_country', 'Country')}
                </div>
              </div>
            </div>

            {/* Emergency Contacts */}
            <div className="card p-6" hidden={activeTab !== 'contact'}>
              <div className="mb-4 flex items-center justify-between">
                <h2 className="text-theme-text-primary text-lg font-semibold">Emergency Contacts</h2>
                <button
                  type="button"
                  onClick={handleAddEmergencyContact}
                  className="btn-info rounded-md px-3 py-1.5 text-xs font-medium"
                  disabled={saving}
                >
                  Add Contact
                </button>
              </div>

              {form.emergency_contacts.length === 0 && (
                <p className="text-theme-text-muted text-sm italic">
                  No emergency contacts yet. Select Add Contact to add one.
                </p>
              )}

              <div className="space-y-4">
                {form.emergency_contacts.map((contact, index) => (
                  <div key={index} className="card-secondary p-4">
                    <div className="mb-3 flex items-center justify-between">
                      <span className="text-theme-text-primary text-sm font-medium">Contact {index + 1}</span>
                      <button
                        type="button"
                        onClick={() => handleRemoveEmergencyContact(index)}
                        className="touch-target-phone text-xs font-medium text-red-800 hover:text-red-900 dark:text-red-300 dark:hover:text-red-200"
                        disabled={saving}
                      >
                        Remove
                      </button>
                    </div>
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
                      {(
                        [
                          ['name', 'Name', 'text'],
                          ['relationship', 'Relationship', 'text'],
                          ['phone', 'Phone', 'tel'],
                          ['email', 'Email', 'email'],
                        ] as const
                      ).map(([field, label, type]) => {
                        const value = (field === 'email' ? contact.email : contact[field]) || '';
                        return (
                          <FormField
                            key={field}
                            label={label}
                            id={contactKey(index, field)}
                            required={field !== 'email'}
                            error={fieldErrors[contactKey(index, field)]}
                            maxLength={CONTACT_FIELDS[field].maxLength}
                            count={value.length}
                            labelClassName={LABEL_CLASS}
                          >
                            {(control) => (
                              <input
                                {...control}
                                type={type}
                                autoComplete="off"
                                value={value}
                                onChange={(e) => handleEmergencyContactChange(index, field, e.target.value)}
                                className="form-input px-3 text-sm"
                                disabled={saving}
                              />
                            )}
                          </FormField>
                        );
                      })}
                    </div>
                    <div className="mt-3">
                      <label className="flex cursor-pointer items-center gap-2">
                        <input
                          type="checkbox"
                          checked={contact.is_primary}
                          onChange={(e) => handleEmergencyContactChange(index, 'is_primary', e.target.checked)}
                          className="form-checkbox border-theme-surface-border"
                          disabled={saving}
                        />
                        <span className="text-theme-text-secondary text-sm">Primary contact</span>
                      </label>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </form>

          {/* Each of these saves on its own, so they sit outside the form and
            its Save button. */}
          <div className={`space-y-6 ${activeTab === 'membership' ? 'mt-6' : ''}`}>
            <div className="card p-6" hidden={activeTab !== 'account'}>
              <h2 className="text-theme-text-primary mb-4 text-lg font-semibold">Account Status</h2>
              <MemberStatusControls
                member={user}
                isSelf={isSelf}
                tz={tz}
                onOpenDialog={setStatusDialog}
                onUndone={refreshMember}
              />
            </div>
            <div className="space-y-6" hidden={activeTab !== 'membership'}>
              {(isRetired || (isCurrentMember(user.status) && countsAsLife(user.member_status, tiers))) && (
                <RetirementSection
                  userId={user.id}
                  memberName={memberDisplayName}
                  retiredOn={user.retired_on}
                  isSelf={isSelf}
                  tz={tz}
                  onChanged={() => void refreshMember()}
                />
              )}
              <ServiceHistorySection
                userId={user.id}
                canEdit
                tz={tz}
                refreshKey={`${user.status}:${user.hire_date ?? ''}`}
                onSaved={refreshAfterServiceChange}
              />
              <div className="card p-6">
                <h2 className="text-theme-text-primary mb-1 text-lg font-semibold">Earlier Positions</h2>
                <p className="text-theme-text-muted mb-4 text-sm">
                  Offices and committees this member no longer holds. One is added here when a position is taken away;
                  add any from before then yourself.
                </p>
                <PastPositionsEditor
                  userId={user.id}
                  positions={user.past_positions ?? []}
                  canEdit
                  onChange={(past) => setUser((prev) => (prev ? { ...prev, past_positions: past } : prev))}
                />
              </div>
              <SupervisorSection userId={user.id} memberName={memberDisplayName} canEdit tz={tz} />
            </div>
            <div className="space-y-6" hidden={activeTab !== 'staffing'}>
              <ClearanceSection
                key={user.retired_on ?? 'current'}
                userId={user.id}
                memberName={memberDisplayName}
                isSelf={isSelf}
                tz={tz}
              />
              <QualificationsSection
                userId={user.id}
                memberName={memberDisplayName}
                tz={tz}
                canManageMembers
                canManageTraining={checkPermission('training.manage')}
              />
            </div>
            {showVoting && (
              <div hidden={activeTab !== 'voting'}>
                <VotingEligibilitySection
                  userId={user.id}
                  memberName={memberDisplayName}
                  refreshKey={[
                    user.member_class,
                    user.member_status,
                    user.retired_on,
                    user.status,
                    user.hire_date,
                    serviceHistorySaves,
                  ].join(':')}
                />
              </div>
            )}
            <div className="space-y-6" hidden={activeTab !== 'account'}>
              {showIdCards && <MemberIdCardsPanel userId={user.id} memberName={memberDisplayName} />}
              {directoryAccount.account && (
                <GoogleAccountPanel
                  userId={user.id}
                  account={directoryAccount.account}
                  onChange={directoryAccount.setAccount}
                  onReload={directoryAccount.reload}
                />
              )}
            </div>
          </div>
        </div>

        {/* Pinned only once there is something to save: until then it would cover
            the end of what is being read, a good part of a phone. The tabs whose
            sections save on their own show it only for changes waiting on others. */}
        {(isDirty || FORM_TABS.includes(activeTab)) && (
          <div
            className={`mt-6 flex flex-wrap items-center justify-end gap-3 ${
              isDirty ? 'sticky-action-bar -mx-4 sm:mx-0 sm:rounded-lg sm:border' : 'card px-4 py-3'
            }`}
          >
            <p className="text-theme-text-muted min-w-0 grow basis-full text-sm sm:basis-48" role="status">
              {isDirty ? `Not saved yet: ${changedTabs.join(', ')}.` : 'No unsaved changes.'}
            </p>
            {isDirty ? (
              <button
                type="button"
                onClick={() => void handleDiscard()}
                className="btn-secondary text-sm font-medium"
                disabled={saving}
              >
                Discard
              </button>
            ) : (
              <button
                type="button"
                onClick={() => void navigate('/members/admin')}
                className="btn-secondary text-sm font-medium"
                disabled={saving}
              >
                Cancel
              </button>
            )}
            <button type="submit" form={FORM_ID} className="btn-info text-sm font-medium" disabled={saving || !isDirty}>
              {saving ? 'Saving…' : 'Save Changes'}
            </button>
          </div>
        )}

        <MemberStatusDialogs
          member={user}
          open={statusDialog}
          onClose={() => setStatusDialog(null)}
          tz={tz}
          onChanged={refreshMember}
          onAnonymized={() => navigate('/members')}
        />
      </div>
    </div>
  );
};

export default MemberAdminEditPage;
