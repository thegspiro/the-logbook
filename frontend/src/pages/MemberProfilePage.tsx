/**
 * Member Profile Page
 *
 * Comprehensive view of a member's information including:
 * - Basic information
 * - Current month hours
 * - Upcoming shifts
 * - Training records
 * - Assigned inventory items
 * - Apparatus certifications
 * - Contact information
 * - Roles and permissions
 *
 * Module sections are conditionally rendered on the department's enabled modules.
 */

import React, { useEffect, useRef, useState } from 'react';
import { useParams, useNavigate, useLocation, useSearchParams, Link } from 'react-router';
import { rosterReturnPath } from './members/rosterReturn';
import {
  userService,
  organizationService,
  trainingService,
  inventoryService,
  memberStatusService,
} from '../services/api';
import { adminHoursEntryService, adminHoursComplianceService } from '../modules/admin-hours/services/api';
import type { AdminHoursComplianceItem } from '../modules/admin-hours/types';
import type { AdminHoursSummary } from '../modules/admin-hours/types';
import type { LeaveOfAbsenceResponse } from '../services/api';
import { CreditCard, Pencil, UserCog } from 'lucide-react';
import toast from 'react-hot-toast';
import { useAuthStore } from '../stores/authStore';
import { getErrorMessage } from '../utils/errorHandling';
import { useTimezone } from '../hooks/useTimezone';
import { useRanks } from '../hooks/useRanks';
import { useMembershipTierOptions } from '../hooks/useMembershipTierOptions';
import { useProfileVisibility } from '../hooks/useProfileVisibility';
import { useConnectedIntegrations } from '../hooks/useConnectedIntegrations';
import { NFC_ID_CARDS_INTEGRATION } from '../modules/membership/constants/idCards';
import { formatCalendarDate, formatDate, getTodayLocalDate } from '../utils/dateFormatting';
import { formatHours } from '../utils/hoursFormatting';
import { groupPositionsByKind, isCommittee } from '../utils/positions';
import {
  effectiveMemberClass,
  isAdministrativeMember,
  memberClassLabel,
  memberStandingLabel,
  membershipSummary,
  repeatsMemberClass,
  repeatsStanding,
  membershipTypeLabel,
} from '../utils/membership';
import type { UserWithRoles } from '../types/role';
import type {
  ContactInfoSettings,
  ContactInfoUpdate,
  NotificationPreferences,
  EmergencyContact,
  UserProfileUpdate,
} from '../types/user';
import type { TrainingRecord, ComplianceSummary } from '../types/training';
import { useMemberRequirements } from '../hooks/useMemberRequirements';
import { useEnabledModules } from '../hooks/useEnabledModules';
import { ITEM_CONDITION_OPTIONS, isCurrentMember, MemberClass, UserStatus, userStatusLabel } from '../constants/enums';
import TrainingSection from '../components/member-profile/TrainingSection';
import AdminHoursSection from '../components/member-profile/AdminHoursSection';
import EventAttendanceRequirementsSection from '../components/member-profile/EventAttendanceRequirementsSection';
import { useEventCountProgress } from '../hooks/useEventCountProgress';
import ContactInfoSection from '../components/member-profile/ContactInfoSection';
import EmergencyContactsSection from '../components/member-profile/EmergencyContactsSection';
import { VisibilityControl } from '../components/member-profile/VisibilityControl';
import { canViewMemberIdCard } from '../utils/memberIdCardAccess';
import { MyHoursSummary } from './scheduling/MyHoursSummary';
import { MemberIdCardsPanel } from '../modules/membership/components/MemberIdCardsPanel';
import { GoogleAccountPanel } from '../modules/membership/components/GoogleAccountPanel';
import { DIRECTORY_INTEGRATIONS } from '../modules/membership/constants/googleAccount';
import { useMemberGoogleAccount } from '../modules/membership/hooks/useMemberGoogleAccount';
import { ClearanceSection } from '../components/member-profile/ClearanceSection';
import { ServiceHistorySection } from '../components/member-profile/ServiceHistorySection';
import { SupervisorSection } from '../components/member-profile/SupervisorSection';
import { MemberPhoto } from '../components/member-profile/MemberPhoto';
import { MemberStatusControls } from '../components/member-profile/MemberStatusControls';
import { MemberStatusDialogs } from '../components/member-profile/MemberStatusDialogs';
import { statusDialogFor, type MemberStatusDialog } from '../utils/memberStatusDialog';
import { HeldPositions } from '../components/member-profile/HeldPositions';
import { PastPositions } from '../components/member-profile/PastPositions';
import { QualificationsSection } from '../components/member-profile/QualificationsSection';
import { ElectionEligibilityCard } from '../components/member-profile/ElectionEligibilityCard';
import { VotingEligibilitySection } from '../components/member-profile/VotingEligibilitySection';
import { NeedsAttentionSection } from '../components/member-profile/NeedsAttentionSection';
import { ProfileFigures, type ProfileFigure } from '../components/member-profile/ProfileFigures';
import { MembershipFacts } from '../components/member-profile/MembershipFacts';
import { LatestTraining } from '../components/member-profile/LatestTraining';
import AdminPageTabs from '../components/admin/AdminPageTabs';
import { adminTabPanelProps } from '../components/admin/adminTabPanel';
import { memberProfileTabs, type MemberProfileTab, type MemberProfileTabsShown } from './memberProfileTabs';
import {
  contactAttention,
  expiringAttention,
  requirementAttention,
  type AttentionItem,
} from '../utils/memberAttention';
import { countOf } from '../utils/countOf';
import type { MemberHoursHistory } from '../modules/scheduling/services/api';
import type { MemberVotingEligibility, MyElectionEligibility } from '../types/election';
import type { MemberQualification, MemberSupervisor, ServiceHistory } from '../types/user';
import { blankToNull } from '../utils/formValues';
import { displayNameOf } from '../utils/memberName';
import { getWaiverStatusBadge } from '../utils/waiverStatus';
import { leaveRequestService } from '../services/leaveRequestService';

// Types for inventory data
interface InventoryItem {
  id: string;
  name: string;
  item_number: string;
  category: string;
  /** Null for issued stock and loans, whose response carries no condition. */
  condition: string | null;
  held: string;
  quantity: number;
  overdue: boolean;
  since: string;
}

const itemConditionLabel = (condition: string): string =>
  ITEM_CONDITION_OPTIONS.find((option) => option.value === condition)?.label ?? condition;

/**
 * The profile's write endpoints answer with the plain profile, which does not
 * carry the computed `service_since` or `past_positions` that
 * GET /users/{id}/with-roles sends; keep the values already on screen rather
 * than blanking "Member since" and the earlier positions.
 */
function keepServiceSince(updated: UserWithRoles, previous: UserWithRoles | null): UserWithRoles {
  return {
    ...updated,
    service_since: updated.service_since ?? previous?.service_since,
    past_positions: updated.past_positions ?? previous?.past_positions,
  };
}

/** Prefix for the profile tabs' element ids. */
const TABS_ID = 'member-profile';

/**
 * Keyed by member: going from one profile to another (search, back/forward)
 * starts a fresh page, so neither an open editor holding one member's details
 * nor an answer that arrives late can reach the next member's record.
 */
export const MemberProfilePage: React.FC = () => {
  const { userId } = useParams<{ userId: string }>();
  return <MemberProfile key={userId} userId={userId} />;
};

const MemberProfile: React.FC<{ userId: string | undefined }> = ({ userId }) => {
  const navigate = useNavigate();
  const location = useLocation();
  const { user: currentUser, checkPermission } = useAuthStore();
  const tz = useTimezone();

  const [user, setUser] = useState<UserWithRoles | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [inventoryModuleEnabled, setInventoryModuleEnabled] = useState(false);
  const [historyModuleEnabled, setHistoryModuleEnabled] = useState(false);

  // Edit mode states
  const [isEditing, setIsEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  // null = not loaded / unreadable, so the UI claims nothing either way.
  const [smsConsentGranted, setSmsConsentGranted] = useState<boolean | null>(null);
  const [editForm, setEditForm] = useState<ContactInfoUpdate>({
    email: '',
    phone: '',
    mobile: '',
    notification_preferences: {
      email_notifications: true,
      sms_notifications: true,
      event_reminders: true,
      training_reminders: true,
    },
  });

  // Photo and address each keep their own message: the page's one `error` is
  // drawn only inside the contact editors, so a refused address save or photo
  // did nothing visible, and the message turned up later in whichever of those
  // opened next (app-review ORU6-F1).
  const [photoError, setPhotoError] = useState<string | null>(null);
  const [addressError, setAddressError] = useState<string | null>(null);

  // Address edit state
  const [editingAddress, setEditingAddress] = useState(false);
  const [savingAddress, setSavingAddress] = useState(false);
  const [addressForm, setAddressForm] = useState({
    address_street: '',
    address_city: '',
    address_state: '',
    address_zip: '',
    address_country: 'USA',
    personal_email: '',
  });

  // Emergency contacts edit state
  const [editingContacts, setEditingContacts] = useState(false);
  const [savingContacts, setSavingContacts] = useState(false);
  const [contactsError, setContactsError] = useState<string | null>(null);
  const [contactsForm, setContactsForm] = useState<EmergencyContact[]>([]);

  // Module data states
  const [trainings, setTrainings] = useState<TrainingRecord[]>([]);
  const [trainingsLoading, setTrainingsLoading] = useState(false);
  const [complianceSummary, setComplianceSummary] = useState<ComplianceSummary | null>(null);
  const [inventoryItems, setInventoryItems] = useState<InventoryItem[] | null>(null);
  const [inventoryLoading, setInventoryLoading] = useState(false);
  // A failed read is kept apart from an empty one: "nothing on file" about a
  // member whose record could not be read is a false statement about them.
  const [inventoryFailed, setInventoryFailed] = useState(false);
  const [trainingsFailed, setTrainingsFailed] = useState(false);
  const [leavesFailed, setLeavesFailed] = useState(false);
  const [activeLeaves, setActiveLeaves] = useState<LeaveOfAbsenceResponse[]>([]);
  // Whether the department takes leave requests, read only on one's own
  // profile: the link to ask for leave is offered there and nowhere else.
  const [leaveRequestsEnabled, setLeaveRequestsEnabled] = useState(false);
  const [adminHoursSummary, setAdminHoursSummary] = useState<AdminHoursSummary | null>(null);
  const [adminHoursLoading, setAdminHoursLoading] = useState(false);
  const [adminHoursCompliance, setAdminHoursCompliance] = useState<AdminHoursComplianceItem[]>([]);

  // Handed up by the sections that read them, for the overview.
  const [hoursThisYear, setHoursThisYear] = useState<MemberHoursHistory | null>(null);
  const [serviceHistory, setServiceHistory] = useState<ServiceHistory | null>(null);
  const [supervisor, setSupervisor] = useState<MemberSupervisor | null>(null);
  const [qualifications, setQualifications] = useState<MemberQualification[]>([]);
  const [ownEligibility, setOwnEligibility] = useState<MyElectionEligibility | null>(null);
  const [votingWait, setVotingWait] = useState<MemberVotingEligibility | null>(null);

  const tabToFocus = useRef<MemberProfileTab | null>(null);
  const contactRef = useRef<HTMLDivElement>(null);
  const emergencyContactsRef = useRef<HTMLDivElement>(null);
  const [searchParams, setSearchParams] = useSearchParams();

  const [statusDialog, setStatusDialog] = useState<MemberStatusDialog | null>(null);

  // The department's own switches, not the static module catalogue: that
  // read `true` for every module, so a department with Training off saw an
  // empty Training card on every profile, fed by a request the module gate
  // refused (app-review ORU6-F3). Off until the answer is known, so nothing
  // is fetched for a module that turns out to be off.
  const modules = useEnabledModules();
  const trainingEnabled = !modules.isLoading && modules.isModuleOn('training');
  const schedulingEnabled = !modules.isLoading && modules.isModuleOn('scheduling');
  const electionsEnabled = !modules.isLoading && modules.isModuleOn('elections');
  // Bumped when the secretary's override card saves, so the member's own
  // eligibility card beside it (their own profile) reads the result again.
  const [serviceHistorySaves, setServiceHistorySaves] = useState(0);
  const [eligibilityRefreshKey, setEligibilityRefreshKey] = useState(0);

  const fetchInventoryItems = React.useCallback(async (uid: string) => {
    try {
      setInventoryLoading(true);
      const response = await inventoryService.getUserInventory(uid);
      const items: InventoryItem[] = [
        ...(response?.permanent_assignments ?? []).map((item) => ({
          id: item.assignment_id,
          name: item.item_name,
          item_number: item.serial_number || item.asset_tag || '',
          category: item.category_name || '',
          condition: item.condition,
          held: 'Assigned',
          quantity: 1,
          overdue: false,
          since: item.assigned_date,
        })),
        ...(response?.issued_items ?? []).map((item) => ({
          id: item.issuance_id,
          name: item.quantity_issued > 1 ? `${item.item_name} × ${item.quantity_issued}` : item.item_name,
          item_number: '',
          category: item.category_name || '',
          condition: null,
          held: 'Issued',
          quantity: item.quantity_issued,
          overdue: false,
          since: item.issued_at,
        })),
        ...(response?.active_checkouts ?? []).map((item) => ({
          id: item.checkout_id,
          name: item.item_name,
          item_number: '',
          category: '',
          condition: null,
          held: item.is_overdue ? 'Checked out, overdue' : 'Checked out',
          quantity: 1,
          overdue: item.is_overdue,
          since: item.checked_out_at,
        })),
      ];
      setInventoryItems(items);
      setInventoryFailed(false);
    } catch (_err) {
      setInventoryFailed(true);
    } finally {
      setInventoryLoading(false);
    }
  }, []);

  const fetchModuleStatus = React.useCallback(async () => {
    try {
      const response = await organizationService.getEnabledModules();
      const enabled = response?.enabled_modules ?? [];
      setInventoryModuleEnabled(enabled.includes('inventory'));
      setHistoryModuleEnabled(enabled.includes('history'));
    } catch (_err) {
      // If we can't fetch module status, default to not showing inventory
      setInventoryModuleEnabled(false);
      setHistoryModuleEnabled(false);
    }
  }, []);

  const fetchUserData = React.useCallback(async (uid: string) => {
    try {
      setLoading(true);
      setError(null);
      const userData = await userService.getUserWithRoles(uid);
      setUser(userData);
    } catch (_err) {
      setError('Unable to load member information. The member may not exist or you may not have access.');
    } finally {
      setLoading(false);
    }
  }, []);

  /** Re-read the member behind the page, without its loading state. */
  const refreshUser = async (uid: string) => {
    try {
      setUser(await userService.getUserWithRoles(uid));
    } catch (err: unknown) {
      toast.error(getErrorMessage(err, 'Saved, but the page could not be refreshed. Reload it to see the change.'));
    }
  };

  const fetchTrainingRecords = React.useCallback(async (uid: string) => {
    try {
      setTrainingsLoading(true);
      const records = await trainingService.getRecords({ user_id: uid });
      setTrainings(records);
      setTrainingsFailed(false);
    } catch (_err) {
      setTrainingsFailed(true);
    } finally {
      setTrainingsLoading(false);
    }
  }, []);

  const fetchComplianceSummary = React.useCallback(async (uid: string) => {
    try {
      const summary = await trainingService.getComplianceSummary(uid);
      setComplianceSummary(summary);
    } catch (_err) {
      // Don't set error - compliance summary is optional
    }
  }, []);

  const fetchLeaves = React.useCallback(async (uid: string) => {
    try {
      const data = await memberStatusService.getMemberLeaves(uid);
      setActiveLeaves(data);
      setLeavesFailed(false);
    } catch {
      setLeavesFailed(true);
    }
  }, []);

  const fetchAdminHours = React.useCallback(async (uid: string) => {
    try {
      setAdminHoursLoading(true);
      const [summary, compliance] = await Promise.all([
        adminHoursEntryService.getSummary({ userId: uid }),
        adminHoursComplianceService.getUserCompliance(uid).catch(() => [] as AdminHoursComplianceItem[]),
      ]);
      setAdminHoursSummary(summary);
      setAdminHoursCompliance(compliance);
    } catch {
      // Don't set error - admin hours section is optional
    } finally {
      setAdminHoursLoading(false);
    }
  }, []);

  // The training-records and admin-hours APIs silently substitute the
  // CALLER's id for non-managers, so fetching them for a colleague would
  // render the VIEWER's own records and hours as the colleague's. Only
  // fetch (and render) these sections for self, or for holders of the
  // permission the backend honors for target-scoped reads.
  const isSelf = currentUser?.id === userId;
  const canViewTargetTraining = isSelf || checkPermission('training.manage');
  // For the certifications list in the training section, which shows to
  // exactly the viewers that section does.
  const memberRequirements = useMemberRequirements(userId, trainingEnabled && canViewTargetTraining, isSelf);
  const canViewTargetAdminHours = isSelf || checkPermission('admin_hours.manage');
  // The event count endpoint serves a member's own, or anyone's to the
  // compliance officers (compliance.view or compliance.manage).
  const canViewTargetEventCounts = isSelf || checkPermission('compliance.view') || checkPermission('compliance.manage');
  const eventCounts = useEventCountProgress(userId, canViewTargetEventCounts);
  // Officers: `scheduling.report` already shows them every member's hours in
  // the department's member-hours report, which is what the backend checks.
  const canViewTargetShifts = isSelf || checkPermission('scheduling.report');
  // Which gear a colleague signed for is quartermaster business, not part of
  // the contact card every member may look up. inventory.view is baseline for
  // every member (it opens the catalog and their own kit), so it cannot be the
  // gate here — inventory.manage is.
  const canViewTargetInventory = isSelf || checkPermission('inventory.manage');
  // Leaves of absence: the endpoint serves a member's own, or anyone's to
  // members.manage, and refused the rest with a 403 on every colleague's
  // profile a member opened (workflow review W10).
  const canViewTargetLeaves = isSelf || checkPermission('members.manage');

  useEffect(() => {
    if (userId) {
      void fetchUserData(userId);
      void fetchModuleStatus();
      if (canViewTargetLeaves) {
        void fetchLeaves(userId);
      }
      if (isSelf) {
        leaveRequestService
          .getConfig()
          .then((config) => setLeaveRequestsEnabled(config.requests_enabled === true))
          .catch(() => setLeaveRequestsEnabled(false));
      }
      if (canViewTargetAdminHours) {
        void fetchAdminHours(userId);
      }
    }
  }, [
    userId,
    canViewTargetAdminHours,
    canViewTargetLeaves,
    isSelf,
    fetchUserData,
    fetchModuleStatus,
    fetchLeaves,
    fetchAdminHours,
  ]);

  // Apart from the rest: the module answer arrives after the first render,
  // and folding it into the effect above re-read the whole profile when it did.
  useEffect(() => {
    if (userId && trainingEnabled && canViewTargetTraining) {
      void fetchTrainingRecords(userId);
      void fetchComplianceSummary(userId);
    }
  }, [userId, trainingEnabled, canViewTargetTraining, fetchTrainingRecords, fetchComplianceSummary]);

  useEffect(() => {
    if (userId && inventoryModuleEnabled && canViewTargetInventory) {
      void fetchInventoryItems(userId);
    }
  }, [userId, inventoryModuleEnabled, canViewTargetInventory, fetchInventoryItems]);

  const canManageMembers = checkPermission('members.manage');
  const canManageTraining = checkPermission('training.manage');
  // The historian keeps the department's past without managing its roster,
  // while the department has the History module on.
  const canEditPastPositions = canManageMembers || (historyModuleEnabled && checkPermission('history.manage'));
  const canManageElections = checkPermission('elections.manage');

  // Rank codes are stored on the member; the display name lives on the org's
  // operational ranks, readable by any signed-in member.
  const { formatRank } = useRanks();
  // The department's tier names, which every member may read (MR-3).
  const { tiers: tierNames } = useMembershipTierOptions();

  // The member's own choice of what colleagues see. Seeded from the profile
  // payload (present for self and for members-managers) so no second request
  // is made; owned by the hook so a contact-info save replacing `user` cannot
  // reset a switch mid-flight.
  // Enabled only once the profile is loaded: the payload carries the choice,
  // and starting a separate fetch before it arrives would seed the hook from
  // that fetch and then ignore the payload under the seed-once rule.
  const privacy = useProfileVisibility({ enabled: isSelf && user !== null, initial: user?.profile_visibility });

  // The department's own contact-visibility ceiling. A marker that says
  // "Visible to members" while the department has switched work email off
  // for everyone would promise a visibility the roster does not give, so the
  // markers combine the two. Only the member and members-managers see
  // markers, so only they need the setting.
  const [orgContactVisibility, setOrgContactVisibility] = useState<ContactInfoSettings | null>(null);
  const needsOrgVisibility = isSelf || canManageMembers;
  useEffect(() => {
    if (!needsOrgVisibility) return;
    let cancelled = false;
    userService
      .checkContactInfoEnabled()
      .then((settings) => {
        if (!cancelled) setOrgContactVisibility(settings);
      })
      .catch(() => {
        // Unknown rather than assumed: the markers then show the member's
        // own choice alone, which is what they control.
        if (!cancelled) setOrgContactVisibility(null);
      });
    return () => {
      cancelled = true;
    };
  }, [needsOrgVisibility]);

  // MemberIdCardsPanel renders nothing until the NFC ID Cards integration is
  // known to be connected, so the layout must not reserve a column for it
  // on that basis alone.
  const { isConnected: isIntegrationConnected, loading: integrationsLoading } = useConnectedIntegrations();
  const idCardsEnabled = !integrationsLoading && isIntegrationConnected(NFC_ID_CARDS_INTEGRATION);
  const googleWorkspaceEnabled =
    !integrationsLoading && DIRECTORY_INTEGRATIONS.some((type) => isIntegrationConnected(type));
  const googleAccount = useMemberGoogleAccount(userId, canManageMembers && googleWorkspaceEnabled);

  const handleEditClick = () => {
    // The SMS preference in this form is meaningless without the member's own
    // consent, so load it alongside. Read-only: staff can see the consent and
    // mute a consenting member, but cannot grant consent on their behalf.
    if (userId) {
      userService
        .getUserConsents(userId)
        .then((items) => {
          const sms = items.find((c) => c.consent_type === 'sms_notifications');
          setSmsConsentGranted(sms?.granted === true);
        })
        .catch(() => {
          // Unknown rather than assumed: leaving it null keeps the checkbox
          // disabled and shows no claim about what the member agreed to.
          setSmsConsentGranted(null);
        });
    }
    setEditForm({
      email: user?.email || '',
      phone: user?.phone || '',
      mobile: user?.mobile || '',
      notification_preferences: user?.notification_preferences || {
        email_notifications: true,
        sms_notifications: true,
        event_reminders: true,
        training_reminders: true,
      },
    });
    setError(null);
    setIsEditing(true);
  };

  const handleCancelEdit = () => {
    setIsEditing(false);
    setError(null);
  };

  const handleSaveContact = async () => {
    if (!user || !userId) return;

    try {
      setSaving(true);
      setError(null);

      // An update, so a cleared box is sent as null and the server clears it;
      // omitting it (`|| undefined`) left the old number in place behind a
      // success (CLAUDE.md pitfall #1, update half). Email stays omit-if-blank:
      // the account email is required and cannot be cleared.
      const payload: ContactInfoUpdate = {
        email: editForm.email?.trim() || undefined,
        phone: blankToNull(editForm.phone),
        mobile: blankToNull(editForm.mobile),
        notification_preferences: editForm.notification_preferences,
      };

      const updatedUser = await userService.updateContactInfo(userId, payload);
      setUser((prev) => keepServiceSince(updatedUser, prev));
      setIsEditing(false);
    } catch (err: unknown) {
      setError(getErrorMessage(err, 'Unable to update contact information. Check your entries and try again.'));
    } finally {
      setSaving(false);
    }
  };

  const handleFormChange = (field: keyof ContactInfoUpdate, value: string) => {
    setEditForm((prev) => ({
      ...prev,
      [field]: value,
    }));
  };

  const handleNotificationToggle = (type: keyof NotificationPreferences) => {
    setEditForm((prev) => {
      const currentPrefs = prev.notification_preferences ?? {
        email_notifications: true,
        sms_notifications: true,
        event_reminders: true,
        training_reminders: true,
      };
      return {
        ...prev,
        notification_preferences: {
          ...currentPrefs,
          [type]: !currentPrefs[type],
        },
      };
    });
  };

  // Address edit handlers
  const handleEditAddress = () => {
    setAddressForm({
      address_street: user?.address_street || '',
      address_city: user?.address_city || '',
      address_state: user?.address_state || '',
      address_zip: user?.address_zip || '',
      address_country: user?.address_country || 'USA',
      personal_email: user?.personal_email || '',
    });
    setAddressError(null);
    setEditingAddress(true);
  };

  const handleSaveAddress = async () => {
    if (!user || !userId) return;
    try {
      setSavingAddress(true);
      setAddressError(null);
      // Every field the form owns, blanks as null, so removing an address or
      // a personal email actually removes it (pitfall #1, update half).
      const updateData: UserProfileUpdate = {
        address_street: blankToNull(addressForm.address_street),
        address_city: blankToNull(addressForm.address_city),
        address_state: blankToNull(addressForm.address_state),
        address_zip: blankToNull(addressForm.address_zip),
        address_country: blankToNull(addressForm.address_country),
        personal_email: blankToNull(addressForm.personal_email),
      };
      const updated = await userService.updateUserProfile(userId, updateData);
      setUser((prev) => keepServiceSince(updated, prev));
      setEditingAddress(false);
    } catch (err: unknown) {
      setAddressError(getErrorMessage(err, 'Unable to update address.'));
    } finally {
      setSavingAddress(false);
    }
  };

  // Emergency contacts handlers
  const handleEditEmergencyContacts = () => {
    setContactsForm(
      user?.emergency_contacts?.length
        ? user.emergency_contacts.map((ec) => ({ ...ec }))
        : [
            {
              name: '',
              relationship: '',
              phone: '',
              email: '',
              is_primary: true,
            },
          ]
    );
    setContactsError(null);
    setEditingContacts(true);
  };

  const handleAddContact = () => {
    setContactsForm((prev) => [...prev, { name: '', relationship: '', phone: '', email: '', is_primary: false }]);
  };

  const handleRemoveContact = (index: number) => {
    setContactsForm((prev) => prev.filter((_, i) => i !== index));
  };

  const handleContactChange = (index: number, field: keyof EmergencyContact, value: string | boolean) => {
    setContactsForm((prev) =>
      prev.map((c, i) => {
        if (i === index) return { ...c, [field]: value };
        // One primary contact: a crew reading this in an emergency calls one person first.
        return field === 'is_primary' && value ? { ...c, is_primary: false } : c;
      })
    );
  };

  const handleSaveEmergencyContacts = async () => {
    if (!user || !userId) return;
    // Shaped as MemberAdminEditPage and UserSettingsPage already do it: the
    // server requires a relationship and types email as EmailStr | None, so an
    // untouched Email box ('') or a blank Relationship was a 422 that lost the
    // whole save.
    const contacts = contactsForm.map((c) => ({
      name: c.name.trim(),
      relationship: c.relationship.trim(),
      phone: c.phone.trim(),
      email: c.email?.trim() || undefined,
      is_primary: c.is_primary,
    }));
    const incomplete = contacts.findIndex((c) => !c.name || !c.relationship || !c.phone);
    if (incomplete >= 0) {
      setContactsError(`Emergency contact ${incomplete + 1} needs a name, a relationship and a phone number.`);
      return;
    }
    try {
      setSavingContacts(true);
      setContactsError(null);
      const updated = await userService.updateUserProfile(userId, {
        emergency_contacts: contacts,
      });
      setUser((prev) => keepServiceSince(updated, prev));
      setEditingContacts(false);
    } catch (err: unknown) {
      setContactsError(getErrorMessage(err, 'Unable to update emergency contacts.'));
    } finally {
      setSavingContacts(false);
    }
  };

  const canManageIdCards = checkPermission('members.manage_id_cards');
  const canViewIdCard = canViewMemberIdCard(currentUser?.id, userId, checkPermission);
  // Whether the backend handed this viewer the unredacted record. It decides
  // that in `_redact_profile_for_viewer` (users.py): the member themselves
  // always, a colleague's only for members.manage — and marks the colleague
  // case by including `profile_visibility`, which it nulls for exactly the
  // viewers it redacts for. Read from the payload rather than re-derived from
  // local permissions (CLAUDE.md pitfall #29).
  const receivedFullRecord = isSelf || user?.profile_visibility != null;
  // Emergency contacts and date of birth are cleared for everyone else, so
  // those viewers see no section at all — a rendered-but-empty section reads
  // as "none on file", which is a different and wrong statement about the
  // member.
  const canViewRestrictedPii = receivedFullRecord;
  // Contact, address and emergency-contact edits go to PATCH
  // /users/{id}/contact-info and /profile, which accept only the member and
  // members.manage — users.edit does not reach a colleague's record. They are
  // also gated on the full record because every form is seeded from what is
  // on screen: on a redacted record a hidden phone, address or contact list
  // reads as blank, and an update sends blanks as null, so saving would erase
  // what the editor was never shown.
  const canEdit = receivedFullRecord && (isSelf || canManageMembers);
  // POST/DELETE /users/{id}/photo accept only the member or members.manage.
  const canEditPhoto = isSelf || canManageMembers;

  // Which "who can see this" marker a viewer gets. The member flips switches;
  // a members-manager sees a read-only badge (they see every field anyway,
  // and the badge answers "why can't Smith see my phone?"); nobody else sees
  // the marker at all — the backend nulls the choice object for them.
  const visibilityMode: 'toggle' | 'badge' | 'none' = isSelf
    ? 'toggle'
    : canManageMembers && user?.profile_visibility
      ? 'badge'
      : 'none';
  const visibility = visibilityMode === 'toggle' ? privacy.visibility : (user?.profile_visibility ?? null);

  // A null address on a colleague's profile is a redaction, not an absence:
  // the member has not shared it, and the backend blanked it. Rendering the
  // card with "No address on file." would state something false about them,
  // so the card is skipped. Self and leadership see the real empty state.
  // Address fields only: personal email is displayed in the contact card, and
  // a member who shares it while hiding their address must not trigger the
  // very false statement this guard exists to prevent.
  // Every component counts: the form accepts a state, a ZIP or a non-default
  // country on their own, and an opted-in partial address must still show.
  const hasAddressData = Boolean(
    user?.address_street ||
    user?.address_city ||
    user?.address_state ||
    user?.address_zip ||
    (user?.address_country && user.address_country !== 'USA')
  );
  const showAddressCard = receivedFullRecord || hasAddressData;

  const showAdminHours = Boolean(adminHoursSummary && adminHoursSummary.totalEntries > 0) || adminHoursLoading;
  const showIdCards = Boolean(canManageIdCards && userId && idCardsEnabled);
  const showGoogleAccount = Boolean(googleAccount.account && userId);
  const showShiftHistory = Boolean(schedulingEnabled && canViewTargetShifts && userId);
  const showEventCounts = eventCounts.failed || eventCounts.progress.length > 0;
  const showTraining = trainingEnabled && canViewTargetTraining;
  const showInventory = inventoryModuleEnabled && canViewTargetInventory;
  const shownTabs: MemberProfileTabsShown = {
    training: showTraining || canManageMembers || canManageTraining,
    hours: showShiftHistory || showAdminHours || showEventCounts,
    equipment: showInventory,
    membership: isSelf || canManageMembers || showIdCards || showGoogleAccount,
    voting: electionsEnabled && (isSelf || canManageElections),
  };
  const tabs = memberProfileTabs(shownTabs);
  const showTabs = tabs.length > 1;
  const requestedTab = searchParams.get('tab');
  // A tab this viewer does not have, or one whose module is still loading,
  // reads as the overview.
  const activeTab = tabs.find((tab) => tab.id === requestedTab)?.id ?? 'overview';
  // Runs once the new tab is drawn. Focusing before that starts a smooth scroll
  // which WebKit drops when the page then gets shorter, leaving the tabs above
  // the screen.
  React.useLayoutEffect(() => {
    if (tabToFocus.current !== activeTab) return;
    tabToFocus.current = null;
    const tab = document.getElementById(`${TABS_ID}-tab-${activeTab}`);
    tab?.focus({ preventScroll: true });
    tab?.scrollIntoView({ block: 'center', behavior: 'instant' });
  }, [activeTab]);
  const openTab = (next: MemberProfileTab) => {
    // Replaced, not pushed: Back leaves the member rather than walking the
    // tabs. The state is kept because "Back to Members" reads the roster's
    // filters from it.
    setSearchParams(
      (prev) => {
        const params = new URLSearchParams(prev);
        params.set('tab', next);
        return params;
      },
      { replace: true, state: location.state as unknown }
    );
  };
  /** The button pressed is hidden with the overview, so focus moves to the tab it opened. */
  const openTabFromOverview = (next: MemberProfileTab) => {
    tabToFocus.current = next;
    openTab(next);
  };

  const heldItems = inventoryItems ?? [];
  const overdueItems = heldItems.filter((item) => item.overdue);
  const equipmentKnown = showInventory && inventoryItems !== null && !inventoryFailed;
  const showLatestTraining = showTraining && !trainingsLoading && !trainingsFailed && trainings.length > 0;

  const figures: ProfileFigure[] = [];
  if (showTraining && complianceSummary) {
    const graded = complianceSummary.requirements_total > 0;
    figures.push(
      {
        label: 'Requirements met',
        value: graded
          ? `${complianceSummary.requirements_met} of ${complianceSummary.requirements_total}`
          : complianceSummary.compliance_label,
        note: graded ? complianceSummary.compliance_label : undefined,
        warns: ['red', 'yellow'].includes(complianceSummary.compliance_status),
        tab: 'training',
      },
      {
        label: 'Training this year',
        value: `${formatHours(complianceSummary.hours_this_year)} hrs`,
        note: showLatestTraining ? `${countOf(trainings.length, 'record')} in all` : undefined,
        tab: 'training',
      }
    );
  }
  if (showShiftHistory && hoursThisYear) {
    const { totals } = hoursThisYear;
    figures.push({
      label: 'Shifts this year',
      value: `${formatHours(totals.hours + (totals.external_hours ?? 0))} hrs`,
      note: countOf(totals.shifts + (totals.external_shifts ?? 0), 'shift'),
      tab: 'hours',
    });
  }
  if (adminHoursSummary && adminHoursSummary.totalEntries > 0) {
    figures.push({ label: 'Admin hours', value: `${formatHours(adminHoursSummary.totalHours)} hrs`, tab: 'hours' });
  }
  if (equipmentKnown) {
    figures.push({
      label: 'Equipment held',
      value: String(heldItems.reduce((sum, item) => sum + item.quantity, 0)),
      note: overdueItems.length > 0 ? `${overdueItems.length} overdue` : undefined,
      warns: overdueItems.length > 0,
      tab: 'equipment',
    });
  }

  // Someone who has left has no certificate to renew and no contact to chase,
  // but may still hold equipment.
  const stillServing = isCurrentMember(user?.status);
  const attention: AttentionItem[] = [
    ...(showTraining ? requirementAttention(memberRequirements, complianceSummary) : []),
    ...(showTraining && !trainingsFailed && stillServing ? expiringAttention(trainings, complianceSummary) : []),
    ...(equipmentKnown
      ? overdueItems.map((item): AttentionItem => ({
          key: `overdue-${item.id}`,
          title: item.name,
          detail: 'Checked out, overdue',
          target: 'equipment',
        }))
      : []),
    ...(user && receivedFullRecord && stillServing ? contactAttention(user) : []),
  ];
  const attentionLabel = (item: AttentionItem) =>
    canEdit && (item.target === 'contact' || item.target === 'emergency-contacts') ? 'Add' : 'View';
  const openAttention = (item: AttentionItem) => {
    if (item.target === 'training' || item.target === 'equipment') {
      openTabFromOverview(item.target);
      return;
    }
    const isContact = item.target === 'contact';
    // Left alone when already open: opening it again would reset what is typed.
    if (canEdit && isContact && !isEditing) handleEditClick();
    if (canEdit && !isContact && !editingContacts) handleEditEmergencyContacts();
    const section = (isContact ? contactRef : emergencyContactsRef).current;
    section?.scrollIntoView({ block: 'start' });
    section?.focus({ preventScroll: true });
  };

  // An administrative member holds no rank; their class says so already.
  const isAdministrative = user ? isAdministrativeMember(user.member_class, user.membership_type) : false;
  const rankLabel = user && !isAdministrative ? formatRank(user.rank) : '';
  const memberClass = user ? effectiveMemberClass(user.member_class, user.membership_type) : null;
  const classLabel = memberClassLabel(memberClass);
  const memberTypeLabel = user ? membershipSummary(user, tierNames) : '';
  // Beside a rank the standing alone is enough: the rank implies the class.
  const standingLabel = user?.member_status
    ? memberStandingLabel(user.member_status, tierNames)
    : membershipTypeLabel(user?.membership_type);
  // A position named after the member's own class or status ("Administrative
  // Member") says what the line above it says; the roster leaves it out too.
  // Compared with the wording on this page, so a tier the department renamed
  // hides only a position of its new name. A committee of that name is an
  // assignment of its own and stays.
  const heldPositions = groupPositionsByKind(
    (user?.roles || []).filter(
      (role) =>
        isCommittee(role) || (!repeatsStanding(role.name, standingLabel) && !repeatsMemberClass(role.name, user ?? {}))
    )
  );
  const headerSubtitle = rankLabel ? [rankLabel, standingLabel].filter(Boolean).join(' · ') : memberTypeLabel;
  // A member who goes by another name is headed by it, so the name on their
  // ID and certificates is stated beneath it — an officer matching this page
  // to a card or a state record needs both.
  const preferredName = user?.preferred_name?.trim() || '';
  const legalNameLine =
    user && preferredName && preferredName !== (user.first_name?.trim() || '')
      ? [user.first_name, user.middle_name, user.last_name]
          .map((part) => part?.trim() || '')
          .filter(Boolean)
          .join(' ')
      : '';

  const statusActionLabel = user?.status === UserStatus.ARCHIVED ? 'Reactivate member' : 'Change status';
  const hasPositions =
    canEditPastPositions ||
    heldPositions.offices.length > 0 ||
    heldPositions.committees.length > 0 ||
    (user?.past_positions ?? []).length > 0;

  if (loading) {
    return (
      <div className="min-h-screen">
        <div data-page-main className="mx-auto max-w-7xl px-4 py-8 sm:px-6 lg:px-8">
          <div className="flex h-64 items-center justify-center">
            <div className="text-theme-text-muted">Loading…</div>
          </div>
        </div>
      </div>
    );
  }

  if (error && !user) {
    return (
      <div className="min-h-screen">
        <div data-page-main className="mx-auto max-w-7xl px-4 py-8 sm:px-6 lg:px-8">
          <div className="rounded-lg border border-red-500/30 bg-red-500/10 p-4">
            <p className="text-sm text-red-700 dark:text-red-400">{error || 'Member not found'}</p>
          </div>
        </div>
      </div>
    );
  }

  if (!user) {
    return (
      <div className="min-h-screen">
        <div data-page-main className="mx-auto max-w-7xl px-4 py-8 sm:px-6 lg:px-8">
          <div className="rounded-lg border border-red-500/30 bg-red-500/10 p-4">
            <p className="text-sm text-red-700 dark:text-red-400">Member not found</p>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen">
      <div data-page-main className="mx-auto max-w-7xl px-4 py-8 sm:px-6 lg:px-8">
        {/* Header */}
        <div className="mb-6">
          <button
            onClick={() => void navigate(rosterReturnPath(location.state))}
            className="text-theme-text-muted hover:text-theme-text-secondary touch-target-phone mb-4 flex items-center gap-1 text-sm"
          >
            &larr; Back to Members
          </button>

          <div className="card p-6">
            <div className="page-header gap-3 sm:items-start">
              <div className="page-header-title flex items-center gap-4">
                <MemberPhoto
                  member={user}
                  canEdit={canEditPhoto}
                  isSelf={isSelf}
                  onChange={(photoUrl) => setUser((prev) => (prev ? { ...prev, photo_url: photoUrl } : prev))}
                  onError={setPhotoError}
                />
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                    <h1 className="text-theme-text-primary text-2xl font-bold break-words sm:text-3xl">
                      {displayNameOf(user) || user.username}
                    </h1>
                    {/* The account lifecycle status is leadership's concern; a
                        colleague only needs to know when it is NOT the ordinary
                        case: suspended, dropped, deceased. */}
                    {(canManageMembers || user.status !== UserStatus.ACTIVE) && (
                      <span
                        className={`badge ${
                          user.status === UserStatus.ACTIVE
                            ? 'bg-green-100 text-green-900 dark:bg-green-500/20 dark:text-green-100'
                            : 'bg-theme-surface-secondary text-theme-text-secondary'
                        }`}
                      >
                        {userStatusLabel(user.status)}
                      </span>
                    )}
                  </div>
                  <p className="text-theme-text-muted mt-1 text-sm break-words">
                    {headerSubtitle && (
                      <>
                        <span className="text-theme-text-secondary font-semibold">{headerSubtitle}</span>
                        {' · '}
                      </>
                    )}
                    {user.membership_number && <>#{user.membership_number} · </>}@{user.username}
                  </p>
                  {legalNameLine && <p className="text-theme-text-muted mt-1 text-sm">Legal name: {legalNameLine}</p>}
                  {photoError && (
                    <p className="mt-1 text-sm text-red-700 dark:text-red-400" role="alert">
                      {photoError}
                    </p>
                  )}
                </div>
              </div>
              <div className="page-header-actions flex flex-wrap items-center gap-2">
                {canViewIdCard && (
                  <Link
                    to={`/members/${userId}/id-card`}
                    className="btn-secondary inline-flex items-center gap-1.5 text-sm"
                  >
                    <CreditCard className="h-4 w-4" />
                    ID Card
                  </Link>
                )}
                {canManageMembers && (
                  <Link
                    to={`/members/admin/edit/${userId}`}
                    className="btn-secondary inline-flex items-center gap-1.5 text-sm"
                  >
                    <Pencil className="h-4 w-4" />
                    Edit Member
                  </Link>
                )}
                {canManageMembers && (
                  <button
                    type="button"
                    onClick={() => setStatusDialog(statusDialogFor(user.status))}
                    className="btn-secondary inline-flex items-center gap-1.5 text-sm"
                    title={user.status === UserStatus.ARCHIVED ? 'Reactivate member' : 'Change member status'}
                    aria-label={`${statusActionLabel}, currently ${userStatusLabel(user.status)}`}
                  >
                    <UserCog className="h-4 w-4" aria-hidden="true" />
                    {statusActionLabel}
                  </button>
                )}
              </div>
            </div>
            {hasPositions && (
              <div className="border-theme-surface-border mt-5 border-t pt-4">
                {/* Offices and committees apart: a Treasurer who also serves on
                    the History Committee holds two different kinds of thing,
                    and one row of chips said otherwise. */}
                <dl className="flex flex-col gap-x-10 gap-y-3 sm:flex-row sm:flex-wrap">
                  <HeldPositions label="Offices" roles={heldPositions.offices} />
                  <HeldPositions label="Committees" roles={heldPositions.committees} />
                </dl>
                <PastPositions
                  userId={user.id}
                  positions={user.past_positions ?? []}
                  canEdit={canEditPastPositions}
                  onChange={(past) => setUser((prev) => (prev ? { ...prev, past_positions: past } : prev))}
                />
              </div>
            )}
          </div>
        </div>

        {showTabs && (
          <AdminPageTabs
            tabs={tabs}
            activeTab={activeTab}
            onTabChange={openTab}
            label="Member profile sections"
            idPrefix={TABS_ID}
            className="mb-6"
          />
        )}

        {/* Every section stays mounted and the closed ones are hidden: a half-made
 edit survives a look at another tab, and the overview draws its figures from
 what those sections read. */}
        <div {...(showTabs ? adminTabPanelProps(TABS_ID, activeTab) : {})}>
          <div hidden={activeTab !== 'overview'} className="space-y-6">
            <ProfileFigures figures={figures} onOpen={openTabFromOverview} />
            <NeedsAttentionSection items={attention} actionLabel={attentionLabel} onOpen={openAttention} />
            <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-2">
              <div className="space-y-6">
                {/* Contact Information */}
                <div ref={contactRef} tabIndex={-1} className="scroll-mt-20 focus:outline-hidden">
                  <ContactInfoSection
                    user={user}
                    canEdit={canEdit}
                    isEditing={isEditing}
                    saving={saving}
                    error={error}
                    editForm={editForm}
                    onEditClick={handleEditClick}
                    onCancelEdit={handleCancelEdit}
                    onSaveContact={handleSaveContact}
                    onFormChange={handleFormChange}
                    onNotificationToggle={handleNotificationToggle}
                    smsConsentGranted={smsConsentGranted}
                    visibilityMode={visibilityMode}
                    visibility={visibility}
                    visibilityReady={visibilityMode !== 'toggle' || privacy.ready}
                    visibilityLoadError={visibilityMode === 'toggle' && privacy.loadError}
                    visibilitySaving={privacy.savingField}
                    visibilitySaveState={privacy.saveState}
                    orgVisibility={orgContactVisibility}
                    onVisibilityChange={(field, next) => void privacy.setField(field, next)}
                    onVisibilityRetry={privacy.reload}
                  />
                </div>

                {/* Address & Personal Email */}
                {showAddressCard && (
                  <div className="card p-6">
                    <div className="mb-4 flex items-center justify-between gap-3">
                      <h2 className="text-theme-text-primary text-lg font-semibold">Address</h2>
                      {canEdit && !editingAddress && (
                        <button
                          onClick={handleEditAddress}
                          className="touch:min-h-11 text-sm font-medium text-blue-700 hover:text-blue-800 dark:text-blue-400 dark:hover:text-blue-300"
                          aria-label="Edit address"
                        >
                          Edit
                        </button>
                      )}
                    </div>
                    {!editingAddress ? (
                      <div className="space-y-3">
                        {/* Wraps for the reason ContactInfoSection's rows do: the
                        marker never shrinks, and in this side column it left
                        the address no width at all. */}
                        <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
                          <div className="min-w-0 flex-[1_1_14rem]">
                            <p className="text-theme-text-muted text-xs font-medium uppercase">Mailing Address</p>
                            {hasAddressData ? (
                              <p className="text-theme-text-primary mt-1 text-sm">
                                {user.address_street && (
                                  <>
                                    {user.address_street}
                                    <br />
                                  </>
                                )}
                                {user.address_city}
                                {user.address_state ? `, ${user.address_state}` : ''} {user.address_zip}
                                {user.address_country && user.address_country !== 'USA' && (
                                  <>
                                    <br />
                                    {user.address_country}
                                  </>
                                )}
                              </p>
                            ) : (
                              <p className="text-theme-text-muted mt-1 text-sm">No address on file.</p>
                            )}
                          </div>
                          {visibilityMode !== 'none' && visibility && (
                            <VisibilityControl
                              field="address"
                              label="Mailing address"
                              visible={visibility.address}
                              mode={visibilityMode}
                              disabled={
                                visibilityMode === 'toggle' && (!privacy.ready || privacy.savingField === 'address')
                              }
                              onChange={(next) => void privacy.setField('address', next)}
                            />
                          )}
                        </div>
                        {isSelf && (
                          <p className="text-theme-text-muted text-xs">
                            Leadership can always see your address.{' '}
                            <Link
                              to="/account?tab=privacy"
                              className="font-medium text-blue-700 hover:text-blue-800 dark:text-blue-400 dark:hover:text-blue-300"
                            >
                              Manage what other members see
                            </Link>
                          </p>
                        )}
                      </div>
                    ) : (
                      <div className="space-y-3">
                        <div>
                          <label
                            htmlFor="member-profile-personal-email"
                            className="text-theme-text-muted mb-1 block text-xs font-medium uppercase"
                          >
                            Personal Email
                          </label>
                          <input
                            autoComplete="off"
                            spellCheck={false}
                            id="member-profile-personal-email"
                            type="email"
                            value={addressForm.personal_email}
                            onChange={(e) =>
                              setAddressForm((p) => ({
                                ...p,
                                personal_email: e.target.value,
                              }))
                            }
                            className="form-input px-3 text-sm"
                            placeholder="Home email, for contact after leaving the department"
                          />
                        </div>
                        <div>
                          <label
                            htmlFor="member-profile-street"
                            className="text-theme-text-muted mb-1 block text-xs font-medium uppercase"
                          >
                            Street
                          </label>
                          <input
                            id="member-profile-street"
                            type="text"
                            value={addressForm.address_street}
                            onChange={(e) =>
                              setAddressForm((p) => ({
                                ...p,
                                address_street: e.target.value,
                              }))
                            }
                            className="form-input px-3 text-sm"
                          />
                        </div>
                        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                          <div>
                            <label
                              htmlFor="member-profile-city"
                              className="text-theme-text-muted mb-1 block text-xs font-medium uppercase"
                            >
                              City
                            </label>
                            <input
                              id="member-profile-city"
                              type="text"
                              value={addressForm.address_city}
                              onChange={(e) =>
                                setAddressForm((p) => ({
                                  ...p,
                                  address_city: e.target.value,
                                }))
                              }
                              className="form-input px-3 text-sm"
                            />
                          </div>
                          <div>
                            <label
                              htmlFor="member-profile-state"
                              className="text-theme-text-muted mb-1 block text-xs font-medium uppercase"
                            >
                              State
                            </label>
                            <input
                              id="member-profile-state"
                              type="text"
                              value={addressForm.address_state}
                              onChange={(e) =>
                                setAddressForm((p) => ({
                                  ...p,
                                  address_state: e.target.value,
                                }))
                              }
                              className="form-input px-3 text-sm"
                            />
                          </div>
                        </div>
                        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                          <div>
                            <label
                              htmlFor="member-profile-zip"
                              className="text-theme-text-muted mb-1 block text-xs font-medium uppercase"
                            >
                              ZIP
                            </label>
                            <input
                              id="member-profile-zip"
                              type="text"
                              value={addressForm.address_zip}
                              onChange={(e) =>
                                setAddressForm((p) => ({
                                  ...p,
                                  address_zip: e.target.value,
                                }))
                              }
                              className="form-input px-3 text-sm"
                            />
                          </div>
                          <div>
                            <label
                              htmlFor="member-profile-country"
                              className="text-theme-text-muted mb-1 block text-xs font-medium uppercase"
                            >
                              Country
                            </label>
                            <input
                              id="member-profile-country"
                              type="text"
                              value={addressForm.address_country}
                              onChange={(e) =>
                                setAddressForm((p) => ({
                                  ...p,
                                  address_country: e.target.value,
                                }))
                              }
                              className="form-input px-3 text-sm"
                            />
                          </div>
                        </div>
                        {addressError && (
                          <p className="text-sm text-red-700 dark:text-red-400" role="alert">
                            {addressError}
                          </p>
                        )}
                        <div className="flex gap-2 pt-2">
                          <button
                            onClick={() => {
                              void handleSaveAddress();
                            }}
                            disabled={savingAddress}
                            className="btn-info flex-1 rounded-md text-sm font-medium"
                          >
                            {savingAddress ? 'Saving…' : 'Save'}
                          </button>
                          <button
                            onClick={() => setEditingAddress(false)}
                            disabled={savingAddress}
                            className="btn-secondary text-theme-text-secondary flex-1 text-sm font-medium"
                          >
                            Cancel
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {/* Emergency Contacts — leadership and the member only */}
                {canViewRestrictedPii && (
                  <div ref={emergencyContactsRef} tabIndex={-1} className="scroll-mt-20 focus:outline-hidden">
                    <EmergencyContactsSection
                      user={user}
                      canEdit={canEdit}
                      editingContacts={editingContacts}
                      savingContacts={savingContacts}
                      error={contactsError}
                      contactsForm={contactsForm}
                      onEditEmergencyContacts={handleEditEmergencyContacts}
                      onSaveEmergencyContacts={handleSaveEmergencyContacts}
                      onCancelEditContacts={() => setEditingContacts(false)}
                      onAddContact={handleAddContact}
                      onRemoveContact={handleRemoveContact}
                      onContactChange={handleContactChange}
                    />
                  </div>
                )}
              </div>
              <div className="space-y-6">
                {/* Whether they may take a seat on a shift. For everyone, since the
                endpoint keeps the reason from those who may not see it. */}
                {userId && (
                  <ClearanceSection userId={userId} memberName={displayNameOf(user)} isSelf={isSelf} tz={tz} />
                )}

                {/* Active Leaves of Absence, and on one's own profile the way to
                ask for one when the department takes requests. */}
                {(activeLeaves.length > 0 || leavesFailed || (isSelf && leaveRequestsEnabled)) && (
                  <div className="card p-6">
                    <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
                      <h2 className="text-theme-text-primary text-lg font-semibold">Leave of Absence</h2>
                      {isSelf && leaveRequestsEnabled && (
                        <Link
                          to="/members/leave-requests"
                          className="mobile-touch-target text-sm font-medium text-blue-700 hover:underline dark:text-blue-300"
                        >
                          Ask for leave
                        </Link>
                      )}
                    </div>
                    {leavesFailed ? (
                      <p role="alert" className="text-theme-text-secondary text-sm">
                        Couldn&apos;t load {isSelf ? 'your' : "this member's"} leaves.
                      </p>
                    ) : (
                      activeLeaves.length === 0 && (
                        <p className="text-theme-text-muted text-sm">You are not on leave.</p>
                      )
                    )}
                    <div className="space-y-3">
                      {activeLeaves.map((leave) => {
                        // "active" from the API means not cancelled; whether the
                        // leave is in force today is a matter of its dates.
                        const badge = getWaiverStatusBadge(leave, getTodayLocalDate(tz));
                        return (
                          <div key={leave.id} className="rounded-lg border border-yellow-500/20 bg-yellow-500/10 p-3">
                            <div className="mb-1 flex items-center justify-between">
                              <span className="text-sm font-medium text-yellow-700 capitalize dark:text-yellow-400">
                                {(leave.leave_type ?? '').replace(/_/g, ' ')}
                              </span>
                              <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${badge.color}`}>
                                {badge.label}
                              </span>
                            </div>
                            <p className="text-theme-text-secondary text-xs">
                              {/* Calendar dates, not instants — run through a
                            timezone these render a day early. */}
                              {formatCalendarDate(leave.start_date, {
                                year: 'numeric',
                                month: '2-digit',
                                day: '2-digit',
                              })}{' '}
                              &ndash;{' '}
                              {leave.end_date
                                ? formatCalendarDate(leave.end_date, {
                                    year: 'numeric',
                                    month: '2-digit',
                                    day: '2-digit',
                                  })
                                : 'Permanent'}
                            </p>
                            {leave.reason && <p className="text-theme-text-muted mt-1 text-xs">{leave.reason}</p>}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}

                {/* Membership — how the department describes a member: rank and
                type, where they ride, and since when. The account lifecycle
                status (active / leave / retired / dropped) is a different
                axis, managed by leadership, and stays with them. */}
                <div className="card p-6">
                  <h2 className="text-theme-text-primary mb-4 text-lg font-semibold">Membership</h2>
                  <div className="grid grid-cols-2 gap-x-6 gap-y-3">
                    {rankLabel && (
                      <div>
                        <p className="text-theme-text-muted text-xs font-medium uppercase">Rank</p>
                        <p className="text-theme-text-primary mt-1 text-sm">{rankLabel}</p>
                      </div>
                    )}
                    {(memberTypeLabel || user.member_status) && (
                      <div>
                        <p className="text-theme-text-muted text-xs font-medium uppercase">Member type</p>
                        {memberTypeLabel && <p className="text-theme-text-primary mt-1 text-sm">{memberTypeLabel}</p>}
                        {user.retired_on && (
                          <p className="text-theme-text-secondary mt-1 text-sm">
                            Retired since {formatCalendarDate(user.retired_on)}
                          </p>
                        )}
                        {user.no_longer_rides && !user.retired_on && memberClass === MemberClass.OPERATIONAL && (
                          <p className="text-theme-text-secondary mt-1 text-sm">No longer rides</p>
                        )}
                        {!classLabel && user.member_status && (
                          <p className="text-theme-accent-red mt-1 text-sm">
                            {canManageMembers ? 'Class not set — edit the member to choose one' : 'Class not set'}
                          </p>
                        )}
                      </div>
                    )}
                    {user.station && (
                      <div>
                        <p className="text-theme-text-muted text-xs font-medium uppercase">Station</p>
                        <p className="text-theme-text-primary mt-1 text-sm">{user.station}</p>
                      </div>
                    )}
                    {user.platoon && (
                      <div>
                        <p className="text-theme-text-muted text-xs font-medium uppercase">Platoon</p>
                        <p className="text-theme-text-primary mt-1 text-sm">{user.platoon}</p>
                      </div>
                    )}
                    {/* Credited service, not the hire date (owner decision
                    2026-11-01): the server computes it from the member's
                    service stints, so a break in service is not counted. */}
                    {user.service_since && (
                      <div>
                        <p className="text-theme-text-muted text-xs font-medium uppercase">Member since</p>
                        <p className="text-theme-text-primary mt-1 text-sm">{formatDate(user.service_since, tz)}</p>
                      </div>
                    )}
                    {!rankLabel && !memberTypeLabel && !user.station && !user.platoon && !user.service_since && (
                      <p className="text-theme-text-muted text-sm">No membership details on file.</p>
                    )}
                    <MembershipFacts
                      serviceHistory={serviceHistory}
                      supervisor={supervisor}
                      qualifications={qualifications}
                      ownEligibility={ownEligibility}
                      votingWait={votingWait}
                      today={getTodayLocalDate(tz)}
                    />
                  </div>
                </div>

                {showLatestTraining && (
                  <LatestTraining records={trainings} historyPath={`/members/${userId}/training`} />
                )}
              </div>
            </div>
          </div>

          {shownTabs.training && (
            <div hidden={activeTab !== 'training'} className="space-y-6">
              {/* Training & Certifications — hidden when the viewer has no
                target-scoped access; an empty card would wrongly imply the
                member has no training. */}
              {trainingEnabled && canViewTargetTraining && (
                <TrainingSection
                  userId={userId ?? ''}
                  trainings={trainings}
                  trainingsLoading={trainingsLoading}
                  trainingsFailed={trainingsFailed}
                  complianceSummary={complianceSummary}
                  requirements={memberRequirements}
                  tz={tz}
                />
              )}

              {/* What the member is certified to do, as shift eligibility reads
                it. members.manage or training.manage, matching the endpoint;
                the card decides which rows each may change. */}
              {userId && (canManageMembers || canManageTraining) && (
                <QualificationsSection
                  userId={userId}
                  memberName={displayNameOf(user)}
                  tz={tz}
                  canManageMembers={canManageMembers}
                  canManageTraining={canManageTraining}
                  onLoaded={setQualifications}
                />
              )}
            </div>
          )}

          {shownTabs.hours && (
            <div hidden={activeTab !== 'hours'} className="space-y-6">
              {/* Shift & call history: the same figures My Hours shows the
                member, read for this member. Always the profile's view, even
                on one's own profile, so the outside-shift editor that belongs
                on My Hours is not repeated here. */}
              {showShiftHistory && userId && (
                <div className="card p-6">
                  <MyHoursSummary memberId={userId} onCurrentYear={setHoursThisYear} />
                </div>
              )}

              {/* Admin Hours Summary */}
              {adminHoursSummary && adminHoursSummary.totalEntries > 0 && (
                <AdminHoursSection adminHoursSummary={adminHoursSummary} adminHoursCompliance={adminHoursCompliance} />
              )}
              {showEventCounts && (
                <EventAttendanceRequirementsSection
                  progress={eventCounts.progress}
                  failed={eventCounts.failed}
                  onRetry={eventCounts.retry}
                  isSelf={isSelf}
                />
              )}
              {adminHoursLoading && (
                <div className="card p-6">
                  <h2 className="text-theme-text-primary mb-4 text-lg font-semibold">Administrative Hours</h2>
                  <div className="text-theme-text-muted py-4 text-center">Loading admin hours…</div>
                </div>
              )}
            </div>
          )}

          {shownTabs.equipment && (
            <div hidden={activeTab !== 'equipment'} className="space-y-6">
              {/* Assigned Inventory - the member's own kit, or a quartermaster's
                view of it. Hidden from everyone else rather than rendered
                empty, which would read as "nothing issued". */}
              {inventoryModuleEnabled && canViewTargetInventory && (
                <div className="card p-6">
                  <h2 className="text-theme-text-primary mb-4 text-lg font-semibold">Assigned Inventory</h2>
                  {inventoryLoading || (inventoryItems === null && !inventoryFailed) ? (
                    <div className="text-theme-text-muted py-4 text-center">Loading inventory…</div>
                  ) : inventoryFailed ? (
                    <p role="alert" className="text-theme-text-secondary text-sm">
                      Couldn&apos;t load {isSelf ? 'your' : "this member's"} equipment.
                    </p>
                  ) : heldItems.length === 0 ? (
                    <p className="text-theme-text-muted text-sm">No equipment is assigned to this member.</p>
                  ) : (
                    <div className="rwd-table-container overflow-x-auto">
                      <table className="rwd-table rwd-table-narrow divide-theme-surface-border min-w-full divide-y">
                        <thead>
                          <tr>
                            <th
                              scope="col"
                              className="text-theme-text-muted px-4 py-3 text-left text-xs font-medium uppercase"
                            >
                              Item
                            </th>
                            <th
                              scope="col"
                              className="text-theme-text-muted px-4 py-3 text-left text-xs font-medium uppercase"
                            >
                              Item #
                            </th>
                            <th
                              scope="col"
                              className="text-theme-text-muted px-4 py-3 text-left text-xs font-medium uppercase"
                            >
                              Category
                            </th>
                            <th
                              scope="col"
                              className="text-theme-text-muted px-4 py-3 text-left text-xs font-medium uppercase"
                            >
                              Condition
                            </th>
                            <th
                              scope="col"
                              className="text-theme-text-muted px-4 py-3 text-left text-xs font-medium uppercase"
                            >
                              Since
                            </th>
                          </tr>
                        </thead>
                        <tbody className="divide-theme-surface-border divide-y">
                          {heldItems.map((item) => (
                            <tr key={item.id} className="hover:bg-theme-surface-hover">
                              <td
                                data-label="Item"
                                className="rwd-table-lead text-theme-text-primary px-4 py-3 text-sm font-medium"
                              >
                                <div className="min-w-0">
                                  <div>{item.name}</div>
                                  <div className="text-theme-text-secondary text-xs font-normal">{item.held}</div>
                                </div>
                              </td>
                              <td data-label="Item #" className="text-theme-text-secondary px-4 py-3 text-sm break-all">
                                {item.item_number || '—'}
                              </td>
                              <td data-label="Category" className="text-theme-text-secondary px-4 py-3 text-sm">
                                {item.category || '—'}
                              </td>
                              <td data-label="Condition" className="text-theme-text-secondary px-4 py-3 text-sm">
                                {item.condition === null ? (
                                  '—'
                                ) : (
                                  <span
                                    className={`inline-flex rounded-full px-2 py-1 text-xs font-medium ${
                                      item.condition === 'excellent'
                                        ? 'bg-green-100 text-green-800 dark:bg-green-500/20 dark:text-green-400'
                                        : item.condition === 'good'
                                          ? 'bg-blue-100 text-blue-800 dark:bg-blue-500/20 dark:text-blue-400'
                                          : 'bg-yellow-100 text-yellow-800 dark:bg-yellow-500/20 dark:text-yellow-400'
                                    }`}
                                  >
                                    {itemConditionLabel(item.condition)}
                                  </span>
                                )}
                              </td>
                              <td data-label="Since" className="text-theme-text-secondary px-4 py-3 text-sm">
                                {formatDate(item.since, tz)}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {shownTabs.membership && (
            <div hidden={activeTab !== 'membership'} className="grid grid-cols-1 items-start gap-6 lg:grid-cols-2">
              <div className="space-y-6">
                {canManageMembers && (
                  <div className="card p-6">
                    <h2 className="text-theme-text-primary mb-4 text-lg font-semibold">Account status</h2>
                    <MemberStatusControls
                      member={user}
                      isSelf={isSelf}
                      tz={tz}
                      onOpenDialog={setStatusDialog}
                      onUndone={() => fetchUserData(user.id)}
                    />
                  </div>
                )}

                {/* Length of service for the member and for leadership only: a
                stint records how the member left, including an involuntary drop. */}
                {userId && (isSelf || canManageMembers) && (
                  <ServiceHistorySection
                    userId={userId}
                    canEdit={canManageMembers}
                    tz={tz}
                    onLoaded={setServiceHistory}
                    refreshKey={user.status}
                    onSaved={() => {
                      setServiceHistorySaves((saves) => saves + 1);
                      void refreshUser(userId);
                    }}
                  />
                )}
              </div>
              <div className="space-y-6">
                {/* Who the member reports to, for the member and leadership,
                matching the endpoint; members.manage sets and ends it. */}
                {userId && (isSelf || canManageMembers) && (
                  <SupervisorSection
                    userId={userId}
                    memberName={displayNameOf(user)}
                    canEdit={canManageMembers}
                    tz={tz}
                    onLoaded={setSupervisor}
                  />
                )}

                {/* ID cards (NFC). Officers only — a member cannot register,
                relabel or revoke a card, not even their own, and the panel
                hides itself when the organization has cards turned off. */}
                {showIdCards && userId && (
                  <MemberIdCardsPanel userId={userId} memberName={user ? displayNameOf(user) : undefined} />
                )}

                {/* Google Workspace account created at conversion. Officers
                only, and only for a member The Logbook made one for. */}
                {showGoogleAccount && userId && googleAccount.account && (
                  <GoogleAccountPanel
                    userId={userId}
                    account={googleAccount.account}
                    onChange={googleAccount.setAccount}
                    onReload={googleAccount.reload}
                  />
                )}
              </div>
            </div>
          )}

          {shownTabs.voting && (
            <div hidden={activeTab !== 'voting'} className="space-y-6">
              {/* The member's own typical voting eligibility. Own profile
                only: the endpoint answers for the signed-in member whoever's
                profile is open, so anywhere else it would show the viewer's
                standing under someone else's name. */}
              {isSelf && electionsEnabled && (
                <ElectionEligibilityCard
                  refreshKey={eligibilityRefreshKey + serviceHistorySaves}
                  onLoaded={setOwnEligibility}
                />
              )}

              {/* The member's voting waiting period and the secretary's
                override of it. elections.manage and the Elections module, matching
                the endpoint. */}
              {userId && canManageElections && electionsEnabled && (
                <VotingEligibilitySection
                  userId={userId}
                  memberName={displayNameOf(user)}
                  refreshKey={[
                    user.member_class,
                    user.member_status,
                    user.status,
                    user.hire_date,
                    serviceHistorySaves,
                  ].join(':')}
                  onLoaded={setVotingWait}
                  onSaved={() => setEligibilityRefreshKey((key) => key + 1)}
                />
              )}
            </div>
          )}
        </div>

        {canManageMembers && (
          <MemberStatusDialogs
            member={user}
            open={statusDialog}
            onClose={() => setStatusDialog(null)}
            tz={tz}
            onChanged={() => fetchUserData(user.id)}
            onAnonymized={() => navigate('/members')}
          />
        )}
      </div>
    </div>
  );
};

export default MemberProfilePage;
