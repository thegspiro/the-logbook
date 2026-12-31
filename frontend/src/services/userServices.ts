/**
 * userServices — extracted from services/api.ts
 */

import api from './apiClient';
import { dedupeInFlight } from '../utils/inFlight';
import type { Permission, PermissionCategory, Role, UserRoleResponse, UserWithRoles } from '../types/role';
import type { PasskeyInfo } from '../types/auth';
import type {
  AppearanceSettings,
  AuthServerStatus,
  AuthSettings,
  ContactInfoSettings,
  ContactInfoUpdate,
  EmailConnectionTestResult,
  EmailLinkDomain,
  EmailServiceSettings,
  FileStorageSettings,
  FileStorageStatus,
  User,
  UserProfileUpdate,
} from '../types/user';
import { asArray, expectArray } from '../utils/asArray';

/** What happened in the connected directory when a member was added. */
export interface MemberDirectoryAccountSummary {
  provider: string;
  provider_name: string;
  /** created / linked_existing / pending / failed */
  status: string;
  email: string;
  credentials_sent: boolean;
  last_error?: string | null;
}

export interface CreatedMember extends UserWithRoles {
  directory_account?: MemberDirectoryAccountSummary | null;
  /** A new probationary member the department starts not cleared to staff. */
  starts_not_cleared?: boolean;
}

export const userService = {
  /**
   * Get all users/members in the organization.
   *
   * Former members (dropped, retired, archived) come back only for a caller
   * with members.manage, or with history.manage passing `includeFormer`.
   */
  async getUsers(options: { includeFormer?: boolean } = {}): Promise<User[]> {
    const response = await api.get<User[]>(
      '/users',
      options.includeFormer ? { params: { include_former: true } } : undefined
    );
    return asArray(response.data);
  },

  /**
   * Whether a new member's temporary password can be emailed to them. When it
   * cannot, `POST /users` refuses a create that relies on the welcome email.
   */
  async getWelcomeEmailAvailability(): Promise<{ available: boolean }> {
    const response = await api.get<{ available: boolean }>('/users/welcome-email-available');
    return response.data;
  },

  /**
   * Check if contact information is enabled
   */
  async checkContactInfoEnabled(): Promise<ContactInfoSettings> {
    const response = await api.get<ContactInfoSettings>('/users/contact-info-enabled');
    return response.data;
  },

  /**
   * Get all users with their assigned roles
   */
  async getUsersWithRoles(): Promise<UserWithRoles[]> {
    const response = await api.get<UserWithRoles[]>('/users/with-roles');
    return asArray(response.data);
  },

  /**
   * Get a specific user with their assigned roles
   */
  async getUserWithRoles(userId: string): Promise<UserWithRoles> {
    const response = await api.get<UserWithRoles>(`/users/${userId}/with-roles`);
    return response.data;
  },

  /**
   * Get roles for a specific user
   */
  async getUserRoles(userId: string): Promise<UserRoleResponse> {
    const response = await api.get<UserRoleResponse>(`/users/${userId}/roles`);
    return response.data;
  },

  /**
   * Assign roles to a user (replaces existing roles)
   */
  async assignUserRoles(userId: string, roleIds: string[]): Promise<UserRoleResponse> {
    const response = await api.put<UserRoleResponse>(`/users/${userId}/roles`, {
      role_ids: roleIds,
    });
    return response.data;
  },

  /**
   * Add a single role to a user
   */
  async addRoleToUser(userId: string, roleId: string): Promise<UserRoleResponse> {
    const response = await api.post<UserRoleResponse>(`/users/${userId}/roles/${roleId}`);
    return response.data;
  },

  /**
   * Remove a role from a user
   */
  async removeRoleFromUser(userId: string, roleId: string): Promise<UserRoleResponse> {
    const response = await api.delete<UserRoleResponse>(`/users/${userId}/roles/${roleId}`);
    return response.data;
  },

  /**
   * Update user contact information and notification preferences
   */
  async updateContactInfo(userId: string, contactInfo: ContactInfoUpdate): Promise<UserWithRoles> {
    const response = await api.patch<UserWithRoles>(`/users/${userId}/contact-info`, contactInfo);
    return response.data;
  },

  /**
   * Update user profile (name, address, emergency contacts, etc.)
   */
  async updateUserProfile(userId: string, profileData: UserProfileUpdate): Promise<UserWithRoles> {
    const response = await api.patch<UserWithRoles>(`/users/${userId}/profile`, profileData);
    return response.data;
  },

  /**
   * Delete (soft-delete) a member
   */
  async deleteUser(userId: string): Promise<void> {
    await api.delete(`/users/${userId}`);
  },

  /**
   * Create a new member (admin/secretary only)
   */
  async createMember(memberData: {
    username: string;
    email: string;
    first_name: string;
    middle_name?: string | undefined;
    last_name: string;
    preferred_name?: string | undefined;
    membership_number?: string | undefined;
    phone?: string | undefined;
    mobile?: string | undefined;
    date_of_birth?: string | undefined;
    hire_date?: string | undefined;
    // The two independent facts the legacy `membership_type` fuses. Send the
    // pair rather than that string: it is the only way to state a standing the
    // fused vocabulary cannot hold (an administrative probationer), and the
    // backend derives `membership_type` back from it.
    member_class?: string | undefined;
    member_status?: string | undefined;
    /** Initial account status (W08-1): active (default), inactive or leave. */
    status?: 'active' | 'inactive' | 'leave' | undefined;
    rank?: string | undefined;
    station?: string | undefined;
    platoon?: string | undefined;
    address_street?: string | undefined;
    address_city?: string | undefined;
    address_state?: string | undefined;
    address_zip?: string | undefined;
    address_country?: string | undefined;
    emergency_contacts?:
      | Array<{
          name: string;
          relationship: string;
          phone: string;
          email?: string | undefined;
          is_primary: boolean;
        }>
      | undefined;
    password?: string | undefined;
    role_ids?: string[] | undefined;
    /** From an existing roster: they start cleared to staff whatever the department's rule. */
    already_serving?: boolean | undefined;
    send_welcome_email?: boolean | undefined;
    /** Also create an account in the connected Google Workspace or Microsoft 365 directory. */
    create_directory_account?: boolean | undefined;
  }): Promise<CreatedMember> {
    const response = await api.post<CreatedMember>('/users', memberData);
    return response.data;
  },

  /**
   * Reset a user's password (admin only)
   */
  async adminResetPassword(
    userId: string,
    newPassword: string,
    forceChange: boolean = true
  ): Promise<{ message: string }> {
    const response = await api.post<{ message: string }>(`/users/${userId}/reset-password`, {
      new_password: newPassword,
      force_change: forceChange,
    });
    return response.data;
  },

  /**
   * Reset (disable) a user's two-factor authentication (admin only).
   * For members who lost their authenticator and recovery codes; lets them
   * re-enroll from their own Security settings.
   */
  async adminResetMfa(userId: string): Promise<{ message: string }> {
    const response = await api.post<{ message: string }>(`/users/${userId}/reset-mfa`);
    return response.data;
  },

  /**
   * Clear a member's tie to their Google, Microsoft or Authentik account, when
   * that account was replaced (admin). Signs them out everywhere; their next
   * provider sign-in makes a new link.
   */
  async adminResetProviderLink(userId: string): Promise<{ message: string }> {
    const response = await api.post<{ message: string }>(`/users/${userId}/reset-provider-link`);
    return response.data;
  },

  /** A member's registered passkeys: names and dates only (admin). */
  async adminListPasskeys(userId: string): Promise<PasskeyInfo[]> {
    const response = await api.get<PasskeyInfo[]>(`/users/${userId}/passkeys`);
    return response.data;
  },

  /**
   * Remove one passkey from a member's account, for a lost or stolen device.
   * Signs the member out everywhere; their other sign-in methods keep working.
   */
  async adminRemovePasskey(userId: string, passkeyId: string): Promise<{ message: string }> {
    const response = await api.delete<{ message: string }>(
      `/users/${userId}/passkeys/${encodeURIComponent(passkeyId)}`
    );
    return response.data;
  },

  /**
   * Lift a sign-in lockout before it expires (members.manage). Clears the
   * failed-attempt count with it.
   */
  async adminUnlockAccount(userId: string): Promise<{ message: string }> {
    const response = await api.post<{ message: string }>(`/users/${userId}/unlock`);
    return response.data;
  },

  /**
   * Get notification preferences for the current user
   */
  async getNotificationPreferences(userId: string): Promise<import('../types/user').NotificationPreferences> {
    const response = await api.get<{ notification_preferences: import('../types/user').NotificationPreferences }>(
      `/users/${userId}/with-roles`
    );
    return (
      response.data.notification_preferences || {
        email_notifications: true,
        sms_notifications: true,
        event_reminders: true,
        training_reminders: true,
      }
    );
  },

  /**
   * The optional emails the signed-in member can turn off, and the ones they
   * always receive — including any the department has made required.
   */
  async getMyEmailChoices(): Promise<import('../types/user').MemberEmailChoices> {
    const response = await api.get<import('../types/user').MemberEmailChoices>('/users/me/email-choices');
    return response.data;
  },

  /**
   * Update notification preferences for a user.
   *
   * Partial by design: the backend merges, so a key you omit is left as it
   * is rather than reset. Send only what the caller means to change — a
   * screen that owns one toggle should send that one toggle.
   */
  async updateNotificationPreferences(
    userId: string,
    preferences: Partial<import('../types/user').NotificationPreferences>
  ): Promise<void> {
    await api.patch(`/users/${userId}/contact-info`, {
      notification_preferences: preferences,
    });
  },

  /**
   * Get deletion impact assessment for a member
   */
  async getDeletionImpact(userId: string): Promise<import('../types/user').DeletionImpact> {
    const response = await api.get<import('../types/user').DeletionImpact>(`/users/${userId}/deletion-impact`);
    return response.data;
  },

  /**
   * Download the caller's full personal-data export (data portability).
   * Self-scoped server-side; rate limited to a few requests per hour.
   */
  async downloadMyData(): Promise<Blob> {
    const response = await api.get<Blob>('/users/me/data-export', {
      responseType: 'blob',
    });
    return response.data;
  },

  /**
   * The caller's optional-processing consents. granted === null means the
   * member was never asked — the backend treats that as "no consent".
   */
  async getMyConsents(): Promise<import('../types/user').ConsentItem[]> {
    const response = await api.get<import('../types/user').ConsentItem[]>('/users/me/consents');
    return response.data;
  },

  async setMyConsent(consentType: string, granted: boolean): Promise<void> {
    await api.put(`/users/me/consents/${consentType}?granted=${granted ? 'true' : 'false'}`);
  },

  /**
   * Which of the caller's own contact fields other members may see, defaults
   * applied. Self-scoped: there is no by-id counterpart, because what a
   * member shares of their own details is their decision alone.
   */
  async getMyProfileVisibility(): Promise<import('../types/user').ProfileVisibility> {
    const response = await api.get<import('../types/user').ProfileVisibility>('/users/me/profile-visibility');
    return response.data;
  },

  /**
   * Replace the whole choice. Every key is required by the backend — a
   * partial object is a 422 — so callers always send all five fields.
   */
  async setMyProfileVisibility(
    visibility: import('../types/user').ProfileVisibility
  ): Promise<import('../types/user').ProfileVisibility> {
    const response = await api.put<import('../types/user').ProfileVisibility>(
      '/users/me/profile-visibility',
      visibility
    );
    return response.data;
  },

  /** The caller's saved dietary restrictions and accessibility needs. */
  async getMyEventNeeds(): Promise<import('../types/user').EventNeeds> {
    const response = await api.get<import('../types/user').EventNeeds>('/users/me/event-needs');
    return response.data;
  },

  /** Replace the caller's saved needs; a null or blank value clears it. */
  async setMyEventNeeds(needs: import('../types/user').EventNeeds): Promise<import('../types/user').EventNeeds> {
    const response = await api.put<import('../types/user').EventNeeds>('/users/me/event-needs', needs);
    return response.data;
  },

  /**
   * Replace the caller's phone bottom-bar tabs, or pass null to return the
   * bar to its role-based defaults. Self-scoped like profile visibility. The
   * current value is read from /auth/me, so there is no getter here.
   */
  async setMyBottomNavigation(slots: string[] | null): Promise<string[] | null> {
    const response = await api.put<{ slots: string[] | null }>('/users/me/bottom-navigation', { slots });
    return response.data.slots;
  },

  /**
   * Another member's consents, for staff editing that member's contact and
   * notification settings. Read-only on purpose — there is no admin write
   * counterpart, because consent recorded by somebody else is not consent.
   */
  async getUserConsents(userId: string): Promise<import('../types/user').ConsentItem[]> {
    const response = await api.get<import('../types/user').ConsentItem[]>(`/users/${userId}/consents`);
    return response.data;
  },

  /**
   * Every member's photo-use standing, for the PIO deciding which faces may
   * appear in a newsletter or social post. Read-only: consent belongs to the
   * member, and is set from their own settings page.
   */
  async getPhotoUseConsentRoster(includeInactive: boolean = false): Promise<import('../types/user').ConsentRoster> {
    const response = await api.get<import('../types/user').ConsentRoster>('/users/consents/photo-use', {
      params: { include_inactive: includeInactive },
    });
    return response.data;
  },

  /**
   * Delete a user (soft or hard delete)
   */
  async deleteUserWithMode(userId: string, hard: boolean = false): Promise<void> {
    await api.delete(`/users/${userId}`, { params: { hard } });
  },

  /**
   * Upload a profile photo for a member
   */
  async uploadPhoto(userId: string, file: File): Promise<{ message: string; photo_url: string }> {
    const formData = new FormData();
    formData.append('file', file);
    const response = await api.post<{ message: string; photo_url: string }>(`/users/${userId}/photo`, formData, {
      headers: { 'Content-Type': 'multipart/form-data' },
    });
    return response.data;
  },

  /**
   * Remove a member's profile photo
   */
  async deletePhoto(userId: string): Promise<void> {
    await api.delete(`/users/${userId}/photo`);
  },

  /**
   * Change a member's membership type
   */
  async changeMembershipType(
    userId: string,
    membershipType: string,
    reason?: string
  ): Promise<Record<string, unknown>> {
    const response = await api.patch<Record<string, unknown>>(`/users/${userId}/membership-type`, {
      membership_type: membershipType,
      reason,
    });
    return response.data;
  },

  /**
   * Set compliance exemption status for a member
   */
  async setComplianceExemption(userId: string, exempt: boolean, reason?: string): Promise<Record<string, unknown>> {
    const response = await api.patch<Record<string, unknown>>(`/users/${userId}/compliance-exempt`, {
      exempt,
      reason: reason || undefined,
    });
    return response.data;
  },

  /**
   * Get audit history for a member
   */
  async getMemberAuditHistory(
    userId: string,
    page: number = 1,
    eventType?: string
  ): Promise<import('../types/user').MemberAuditLogEntry[]> {
    const response = await api.get<import('../types/user').MemberAuditLogEntry[]>(`/users/${userId}/audit-history`, {
      params: { page, page_size: 50, event_type: eventType || undefined },
    });
    // "No history" is a statement about the member's record, so an unreadable
    // body surfaces as the page's load error rather than an empty timeline.
    return expectArray(response.data, 'audit history');
  },
};

export interface ModuleSettingsData {
  training: boolean;
  inventory: boolean;
  scheduling: boolean;
  apparatus: boolean;
  communications: boolean;
  elections: boolean;
  minutes: boolean;
  reports: boolean;
  notifications: boolean;
  mobile: boolean;
  forms: boolean;
  integrations: boolean;
  facilities: boolean;
  incidents: boolean;
  hr_payroll: boolean;
  grants: boolean;
  storefront: boolean;
  medical_supplies: boolean;
  prospective_members: boolean;
  public_info: boolean;
  finance: boolean;
  medical_screening: boolean;
  testing: boolean;
  history: boolean;
  links: boolean;
}

export interface OrganizationProfile {
  name: string;
  /** Blank when unset; screens that need it fall back to `name`. */
  short_name: string;
  timezone: string;
  phone: string;
  email: string;
  website: string;
  county: string;
  founded_year: number | null;
  logo: string | null;
  mailing_address: {
    line1: string;
    line2: string;
    city: string;
    state: string;
    zip: string;
  };
  physical_address_same: boolean;
  physical_address: {
    line1: string;
    line2: string;
    city: string;
    state: string;
    zip: string;
  };
}

/**
 * A partial profile update touching only the contact details. `null` clears a
 * field; an omitted key leaves it alone (the endpoint dumps `exclude_unset`).
 */
export interface OrganizationContactUpdate {
  phone?: string | null;
  email?: string | null;
  website?: string | null;
  mailing_address?: {
    line1?: string | null;
    line2?: string | null;
    city?: string | null;
    state?: string | null;
    zip?: string | null;
  };
}

export interface EnabledModulesResponse {
  enabled_modules: string[];
  module_settings: ModuleSettingsData;
  /**
   * True when the organization has actually chosen its modules. False means
   * `enabled_modules` reflects declared defaults, not a decision — the case
   * the navigation treats permissively. Optional on the client because a
   * response predating the field should read as "not configured", which is
   * the permissive answer this has always defaulted to.
   */
  configured?: boolean;
}

const enabledModulesListeners = new Set<(modules: EnabledModulesResponse) => void>();
let enabledModulesRevision = 0;

export function subscribeToEnabledModules(listener: (modules: EnabledModulesResponse) => void): () => void {
  enabledModulesListeners.add(listener);
  return () => {
    enabledModulesListeners.delete(listener);
  };
}

export const organizationService = {
  /**
   * Get organization settings
   */
  async getSettings(): Promise<{
    contact_info_visibility: ContactInfoSettings;
    email_service?: EmailServiceSettings;
    file_storage?: FileStorageSettings;
    auth?: AuthSettings;
    membership_id?: import('../types/user').MembershipIdSettings;
    department_email?: import('../types/user').DepartmentEmailSettings;
    appearance?: AppearanceSettings;
    forms?: import('../types/user').FormsSettings;
    suspension?: import('../types/user').SuspensionSettings;
    clearance?: import('../types/user').ClearanceSettings;
  }> {
    const response = await api.get<{
      contact_info_visibility: ContactInfoSettings;
      email_service?: EmailServiceSettings;
      file_storage?: FileStorageSettings;
      auth?: AuthSettings;
      membership_id?: import('../types/user').MembershipIdSettings;
      department_email?: import('../types/user').DepartmentEmailSettings;
      appearance?: AppearanceSettings;
      forms?: import('../types/user').FormsSettings;
      suspension?: import('../types/user').SuspensionSettings;
      clearance?: import('../types/user').ClearanceSettings;
    }>('/organization/settings');
    return response.data;
  },

  /**
   * Update what a suspension stops a member from doing. All three switches are
   * sent on every save; the server writes the whole section.
   */
  async updateSuspensionSettings(
    settings: import('../types/user').SuspensionSettings
  ): Promise<import('../types/user').SuspensionSettings> {
    const response = await api.patch<import('../types/user').SuspensionSettings>(
      '/organization/settings/suspension',
      settings
    );
    return response.data;
  },

  async getMemberDropNotifications(): Promise<import('../types/user').MemberDropNotificationSettings> {
    const response = await api.get<import('../types/user').MemberDropNotificationSettings>(
      '/organization/settings/member-drop-notifications'
    );
    return response.data;
  },

  /** Every field is sent on every save; the server writes the whole section. */
  async updateMemberDropNotifications(
    settings: import('../types/user').MemberDropNotificationSettings
  ): Promise<import('../types/user').MemberDropNotificationSettings> {
    const response = await api.patch<import('../types/user').MemberDropNotificationSettings>(
      '/organization/settings/member-drop-notifications',
      settings
    );
    return response.data;
  },

  /**
   * Update contact information settings (secretary only)
   */
  async updateContactInfoSettings(settings: ContactInfoSettings): Promise<ContactInfoSettings> {
    const response = await api.patch<ContactInfoSettings>('/organization/settings/contact-info', settings);
    return response.data;
  },

  /**
   * Update email service settings
   */
  async updateEmailSettings(settings: EmailServiceSettings): Promise<EmailServiceSettings> {
    const response = await api.patch<EmailServiceSettings>('/organization/settings/email', settings);
    return response.data;
  },

  /**
   * The address links in outgoing email are built from, and where the
   * deployment's configuration got it.
   */
  async getEmailLinkDomain(): Promise<EmailLinkDomain> {
    const response = await api.get<EmailLinkDomain>('/organization/settings/email/link-domain');
    return response.data;
  },

  /**
   * Save an override for the address emailed links use. The backend refuses a
   * host this server does not serve. Requires system.manage_link_domain.
   */
  async setEmailLinkDomain(url: string): Promise<EmailLinkDomain> {
    const response = await api.put<EmailLinkDomain>('/organization/settings/email/link-domain', { url });
    return response.data;
  },

  /** Remove a saved override so links use the server's own address again. */
  async clearEmailLinkDomain(): Promise<EmailLinkDomain> {
    const response = await api.delete<EmailLinkDomain>('/organization/settings/email/link-domain');
    return response.data;
  },

  /**
   * Test the email configuration on the form without saving it. Redacted
   * secrets are resolved server-side against what is already stored.
   */
  async testEmailSettings(settings: EmailServiceSettings): Promise<EmailConnectionTestResult> {
    const response = await api.post<EmailConnectionTestResult>('/organization/settings/email/test', settings);
    return response.data;
  },

  /**
   * Update file storage settings
   */
  async updateFileStorageSettings(settings: FileStorageSettings): Promise<FileStorageSettings> {
    const response = await api.patch<FileStorageSettings>('/organization/settings/file-storage', settings);
    return response.data;
  },

  /**
   * Where new files go now, and whether the saved S3 settings have been tested
   */
  async getFileStorageStatus(): Promise<FileStorageStatus> {
    const response = await api.get<FileStorageStatus>('/organization/settings/file-storage/status');
    return response.data;
  },

  /**
   * Test the saved settings for the chosen platform; on success new files go there
   */
  async activateRemoteStorage(): Promise<FileStorageStatus> {
    const response = await api.post<FileStorageStatus>('/organization/settings/file-storage/activate');
    return response.data;
  },

  /**
   * Store new files on the server's disk again
   */
  async deactivateRemoteStorage(): Promise<FileStorageStatus> {
    const response = await api.post<FileStorageStatus>('/organization/settings/file-storage/deactivate');
    return response.data;
  },

  /**
   * Which single sign-on providers the server is set up for
   */
  async getAuthServerStatus(): Promise<AuthServerStatus> {
    const response = await api.get<AuthServerStatus>('/organization/settings/auth/server-status');
    return response.data;
  },

  /**
   * Update authentication settings
   */
  async updateAuthSettings(settings: AuthSettings): Promise<AuthSettings> {
    const response = await api.patch<AuthSettings>('/organization/settings/auth', settings);
    return response.data;
  },

  /**
   * Update department-wide presentation settings.
   *
   * The navigation layout is department-wide, not per-browser: every member
   * gets what is set here. See KNOWN_LIMITATIONS ONBOARD-5 for what it used
   * to be.
   */
  async updateAppearanceSettings(settings: AppearanceSettings): Promise<AppearanceSettings> {
    const response = await api.patch<AppearanceSettings>('/organization/settings/appearance', settings);
    return response.data;
  },

  /**
   * Update the department's Forms settings — the websites allowed to embed
   * its forms. The list sent replaces the stored one.
   */
  async updateFormsSettings(
    settings: import('../types/user').FormsSettings
  ): Promise<import('../types/user').FormsSettings> {
    const response = await api.patch<import('../types/user').FormsSettings>('/organization/settings/forms', settings);
    return response.data;
  },

  /** The IT & Backup Contacts, which `getSettings()` leaves out. */
  async getITTeamSettings(): Promise<import('../types/user').ITTeamSettings> {
    const response = await api.get<import('../types/user').ITTeamSettings>('/organization/settings/it-team');
    return response.data;
  },

  /**
   * Update the IT & Backup Contacts. The list sent replaces the stored one.
   */
  async updateITTeamSettings(
    settings: import('../types/user').ITTeamSettings
  ): Promise<import('../types/user').ITTeamSettings> {
    const response = await api.patch<import('../types/user').ITTeamSettings>(
      '/organization/settings/it-team',
      settings
    );
    return response.data;
  },

  /**
   * Update membership ID settings
   */
  async updateMembershipIdSettings(
    settings: import('../types/user').MembershipIdSettings
  ): Promise<import('../types/user').MembershipIdSettings> {
    const response = await api.patch<import('../types/user').MembershipIdSettings>(
      '/organization/settings/membership-id',
      settings
    );
    return response.data;
  },

  /**
   * Update the department-email settings. Goes through the general settings
   * PATCH, which replaces only the keys it is sent.
   */
  async updateDepartmentEmailSettings(
    settings: import('../types/user').DepartmentEmailSettings
  ): Promise<import('../types/user').DepartmentEmailSettings> {
    const response = await api.patch<{ department_email: import('../types/user').DepartmentEmailSettings }>(
      '/organization/settings',
      { department_email: settings }
    );
    return response.data.department_email;
  },

  /**
   * Get enabled modules for the organization.
   *
   * De-duplicated: every navigation surface asks for this on mount, and the
   * response cache cannot help callers that arrive before the first response
   * does. Without this they each made their own round trip.
   */
  async getEnabledModules(): Promise<EnabledModulesResponse> {
    return dedupeInFlight(`organization/modules:${enabledModulesRevision}`, async () => {
      const response = await api.get<EnabledModulesResponse>('/organization/modules');
      return response.data;
    });
  },

  /**
   * Update module settings (enable/disable modules)
   */
  async updateModuleSettings(updates: Partial<ModuleSettingsData>): Promise<EnabledModulesResponse> {
    const response = await api.patch<EnabledModulesResponse>('/organization/modules', updates);
    enabledModulesRevision++;
    enabledModulesListeners.forEach((listener) => listener(response.data));
    return response.data;
  },

  /**
   * Check if a specific module is enabled
   */
  async isModuleEnabled(moduleId: string): Promise<boolean> {
    const response = await this.getEnabledModules();
    return response.enabled_modules.includes(moduleId);
  },

  /** The number the next auto-numbered member receives; null when none will be. */
  async previewNextMembershipId(): Promise<{ enabled: boolean; next_id: string | null }> {
    const response = await api.get<{ enabled: boolean; next_id: string | null }>(
      '/organization/settings/membership-id/preview'
    );
    return response.data;
  },

  async getSetupChecklist(): Promise<SetupChecklistResponse> {
    const response = await api.get<SetupChecklistResponse>('/organization/setup-checklist');
    return response.data;
  },

  /**
   * Mark a review-type checklist item as reviewed (or clear that mark).
   * Rejected by the backend for 'auto' items, which must be completed by
   * doing the underlying work.
   */
  async acknowledgeSetupChecklistItem(
    itemKey: string,
    acknowledged = true
  ): Promise<{ item_key: string; acknowledged: boolean }> {
    const response = await api.post<{ item_key: string; acknowledged: boolean }>(
      `/organization/setup-checklist/${itemKey}/acknowledge`,
      null,
      { params: { acknowledged } }
    );
    return response.data;
  },

  async updateSettings(updates: Record<string, unknown>): Promise<Record<string, unknown>> {
    const response = await api.patch<Record<string, unknown>>('/organization/settings', updates);
    return response.data;
  },

  async getAddress(): Promise<{ address: string; city: string; state: string; zip: string }> {
    const response = await api.get<{ address: string; city: string; state: string; zip: string }>(
      '/organization/address'
    );
    return response.data;
  },

  async getProfile(): Promise<OrganizationProfile> {
    const response = await api.get<OrganizationProfile>('/organization/profile');
    return response.data;
  },

  async updateProfile(updates: Partial<OrganizationProfile>): Promise<OrganizationProfile> {
    const response = await api.patch<OrganizationProfile>('/organization/profile', updates);
    return response.data;
  },

  async updateContactDetails(updates: OrganizationContactUpdate): Promise<OrganizationProfile> {
    const response = await api.patch<OrganizationProfile>('/organization/profile', updates);
    return response.data;
  },
};

export interface SetupChecklistItem {
  key: string;
  title: string;
  description: string;
  path: string;
  category: string;
  is_complete: boolean;
  count: number;
  required: boolean;
  /**
   * 'auto' items derive completion from real entity counts and can only be
   * completed by doing the work. 'review' items have no measurable signal and
   * are completed by the admin acknowledging them.
   */
  kind: 'auto' | 'review';
}

export interface SetupChecklistResponse {
  items: SetupChecklistItem[];
  completed_count: number;
  total_count: number;
  enabled_modules: string[];
}

export const roleService = {
  /**
   * Get all available permissions
   */
  async getPermissions(): Promise<Permission[]> {
    const response = await api.get<Permission[]>('/roles/permissions');
    return asArray(response.data);
  },

  /**
   * Get permissions grouped by category
   */
  async getPermissionsByCategory(): Promise<PermissionCategory[]> {
    const response = await api.get<PermissionCategory[]>('/roles/permissions/by-category');
    return asArray(response.data);
  },

  /**
   * Get all roles
   */
  async getRoles(): Promise<Role[]> {
    const response = await api.get<Role[]>('/roles');
    return asArray(response.data);
  },

  /**
   * Get a specific role by ID
   */
  async getRole(roleId: string): Promise<Role> {
    const response = await api.get<Role>(`/roles/${roleId}`);
    return response.data;
  },

  /**
   * Create a new custom role
   */
  async createRole(roleData: {
    name: string;
    description?: string;
    permissions: string[];
    priority?: number;
    kind?: 'office' | 'committee' | undefined;
  }): Promise<Role> {
    const response = await api.post<Role>('/roles', roleData);
    return response.data;
  },

  /**
   * Update a role
   */
  async updateRole(
    roleId: string,
    updates: {
      name?: string | undefined;
      description?: string | undefined;
      permissions?: string[];
      priority?: number | undefined;
      kind?: 'office' | 'committee' | undefined;
    }
  ): Promise<Role> {
    const response = await api.patch<Role>(`/roles/${roleId}`, updates);
    return response.data;
  },

  /**
   * Delete a custom role
   */
  async deleteRole(roleId: string): Promise<void> {
    await api.delete(`/roles/${roleId}`);
  },

  /**
   * Clone an existing role
   */
  async cloneRole(roleId: string): Promise<Role> {
    const response = await api.post<Role>(`/roles/${roleId}/clone`);
    return response.data;
  },

  async getUserPermissions(userId: string): Promise<{ user_id: string; permissions: string[]; roles: string[] }> {
    const response = await api.get<{ user_id: string; permissions: string[]; roles: string[] }>(
      `/roles/user/${userId}/permissions`
    );
    return response.data;
  },

  async getMyRoles(): Promise<Role[]> {
    const response = await api.get<Role[]>('/roles/my/roles');
    return asArray(response.data);
  },

  async getMyPermissions(): Promise<{ user_id: string; permissions: string[]; roles: string[] }> {
    const response = await api.get<{ user_id: string; permissions: string[]; roles: string[] }>(
      '/roles/my/permissions'
    );
    return response.data;
  },

  async checkAdminAccess(): Promise<{
    has_access: boolean;
    admin_roles: string[];
    user_roles: string[];
    admin_permissions: string[];
  }> {
    const response = await api.get<{
      has_access: boolean;
      admin_roles: string[];
      user_roles: string[];
      admin_permissions: string[];
    }>('/roles/admin-access/check');
    return response.data;
  },
};
