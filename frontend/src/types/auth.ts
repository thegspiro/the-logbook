/**
 * Authentication type definitions
 */

import type { PublicKeyCredentialRequestOptionsJSON } from '@simplewebauthn/browser';

export interface LoginCredentials {
  username: string;
  password: string;
}

export interface RegisterData {
  username: string;
  email: string;
  password: string;
  first_name: string;
  last_name: string;
  membership_number?: string;
}

export interface TokenResponse {
  // SEC: Tokens are no longer included in response bodies — they are
  // transported exclusively via httpOnly cookies to prevent XSS exfiltration.
  token_type?: string;
  expires_in?: number;
  user?: CurrentUser;
  // Present instead of a session when the account has MFA enabled: the caller
  // must complete /auth/mfa/login with this short-lived token + a code.
  mfa_required?: boolean;
  mfa_token?: string;
}

export interface CurrentUser {
  id: string;
  username: string;
  email: string;
  first_name?: string;
  last_name?: string;
  /** The name the member goes by, in place of first_name on everyday screens. */
  preferred_name?: string | null;
  /** Legal name (first + last). */
  full_name?: string;
  /** Preferred (else first) + last name. */
  display_name?: string;
  organization_id: string;
  timezone: string;
  /** @deprecated Use `positions` instead. Kept for backward compatibility. */
  roles: string[];
  positions: string[];
  rank: string | null;
  platoon?: string | null;
  membership_type: string | null;
  permissions: string[];
  is_active: boolean;
  email_verified: boolean;
  /** The authenticator app specifically; a passkey is counted in `passkey_count`. */
  mfa_enabled: boolean;
  /** Passkeys usable on this site. Absent from servers older than passkeys. */
  passkey_count?: number;
  mfa_enrollment_required?: boolean;
  /** Privileged and not yet enrolled: when the grace period ends, then enrollment is forced. */
  mfa_grace_ends_at?: string | null;
  password_expired: boolean;
  must_change_password: boolean;
  /**
   * The outside provider this session signed in through; null for a password.
   * Such a session is never made to change a password, so the two flags above
   * are always false on it.
   */
  sign_in_provider?: 'google' | 'microsoft' | 'authentik' | null;
  /**
   * The member's chosen phone bottom-bar tabs, left then right of Quick Add.
   * Null or absent when they have never chosen, which leaves the bar on its
   * role-based defaults.
   */
  bottom_nav_slots?: string[] | null;
  /**
   * Set while signed in at a shared station: which one, and the areas it
   * opens. Null or absent everywhere else.
   */
  station?: CurrentStation | null;
}

export interface CurrentStation {
  id: string;
  name: string;
  areas: string[];
}

export interface PasswordChangeData {
  current_password: string;
  new_password: string;
}

export interface PasswordResetRequest {
  email: string;
}

/** What `POST /auth/forgot-password` answers — the same for every address. */
export interface PasswordResetRequestResponse {
  message: string;
  /** How long an emailed link lasts; absent from older backends. */
  expires_in_minutes?: number | undefined;
  /** Set when the department's email is off, and no link is sent. */
  email_disabled?: boolean | undefined;
}

/** What `POST /auth/password-link` answers. */
export interface PasswordLinkResponse {
  /** False when the last link still works, in which case no second one is sent. */
  sent: boolean;
  expires_in_minutes: number;
}

export interface PasswordResetConfirm {
  token: string;
  new_password: string;
}

/** What `GET /auth/session-settings` reports about the current session. */
export interface SessionSettings {
  session_timeout_minutes?: number | undefined;
  password_max_age_days?: number | undefined;
  /** When the session's absolute lifetime ends; null when that cap is off. */
  session_ends_at?: string | null | undefined;
  is_kiosk?: boolean | undefined;
  /** Whether the member holds `security.kiosk_session`. */
  kiosk_available?: boolean | undefined;
  /** The shared station this session is at. */
  station?: CurrentStation | null | undefined;
}

export interface KioskSessionResult {
  is_kiosk: boolean;
  session_timeout_minutes: number;
  session_ends_at: string | null;
}

/** The second factors on offer for a pending sign-in (POST /auth/mfa/challenge). */
export interface MfaChallenge {
  totp: boolean;
  passkey_options: PublicKeyCredentialRequestOptionsJSON | null;
}

export interface PasskeyInfo {
  id: string;
  name: string;
  created_at: string;
  last_used_at: string | null;
  /** Syncs between the member's devices (iCloud Keychain, Google Password Manager). */
  backed_up: boolean;
}

export interface PasskeyList {
  passkeys: PasskeyInfo[];
  max_passkeys: number;
  /** The site is on HTTPS at a domain name, so browsers will offer passkeys. */
  available: boolean;
  /** The organization lets members add new passkeys. */
  allowed: boolean;
}

export interface PasskeyRegisterResult {
  passkey: PasskeyInfo;
  /** Shown once; empty unless this passkey was the member's first second factor. */
  recovery_codes: string[];
}

export interface MfaPolicy {
  mfa_required: boolean;
  /** Absent from servers older than passkeys. */
  passkeys_enabled?: boolean;
}
