/**
 * Secure API Client for Onboarding Module
 *
 * SECURITY: Handles server-side sessions, CSRF tokens, and rate limiting
 */

import { formatValidationErrors, type ValidationErrorEntry } from '../utils/errorHandler';
import { setOnboardingGateAnswer } from '../utils/onboardingGateState';

interface ApiResponse<T> {
  data?: T | undefined;
  error?: string | undefined;
  statusCode: number;
}

interface OnboardingSession {
  session_id: string;
  expires_at: string;
  csrf_token?: string | undefined;
}

interface RateLimitError {
  message: string;
  retry_after?: number | undefined;
}

export interface OnboardingStation {
  name: string;
  /** The id a previous save returned for this row; see OnboardingStationDraft. */
  record_id?: string | undefined;
  station_number?: string | undefined;
  address?: string | undefined;
  city?: string | undefined;
  state?: string | undefined;
  zip_code?: string | undefined;
  phone?: string | undefined;
  email?: string | undefined;
}

export interface OnboardingApparatus {
  unit_number: string;
  record_id?: string | undefined;
  name?: string | undefined;
  apparatus_type: string;
  min_staffing: number;
  positions: string[];
}

/** POST /onboarding/session/stations and /apparatus. */
export interface OnboardingRowsSaved {
  success: boolean;
  message: string;
  step?: string | null | undefined;
  /** Created record ids, in the order the rows were sent. */
  record_ids?: string[] | null | undefined;
}

/** GET /onboarding/session/key-custody — snake_case like its backend schema. */
export interface OnboardingKeyCustody {
  key_fingerprint: string;
  confirmed: boolean;
  confirmed_at?: string | null | undefined;
  confirmed_via?: string | null | undefined;
}

interface HealthStatus {
  status: 'healthy' | 'degraded' | 'unhealthy';
  ready: boolean;
  version?: string | undefined;
  environment?: string | undefined;
  timestamp?: string | undefined;
  checks?:
    | {
        database: string;
        redis: string;
        configuration?: string | undefined;
        schema?: string | undefined;
        security?:
          | {
              status: string;
              critical_issues?: number | undefined;
              warnings?: number | undefined;
            }
          | undefined;
      }
    | undefined;
  warnings?: string[] | undefined;
  schema_error?: string | undefined;
  startup?:
    | {
        phase: string;
        message: string;
        ready: boolean;
        detailed_message?: string | undefined;
        migrations?:
          | {
              total: number;
              completed: number;
              current: string | null;
              progress_percent: number;
            }
          | undefined;
        uptime_seconds: number;
        errors?: string[] | undefined;
      }
    | undefined;
}

class SecureApiClient {
  private baseUrl: string;
  private sessionId: string | null = null;
  private csrfToken: string | null = null;

  constructor() {
    this.baseUrl = import.meta.env.VITE_API_URL || '/api/v1';
    this.loadSession();
  }

  /** Read a cookie value by name. */
  private getCookie(name: string): string | null {
    const match = document.cookie.match(new RegExp('(?:^|; )' + name + '=([^;]*)'));
    return match?.[1] ? decodeURIComponent(match[1]) : null;
  }

  /** Delete a cookie by name. */
  private deleteCookie(name: string): void {
    document.cookie = `${name}=; path=/; SameSite=Strict; max-age=0`;
  }

  /** Load the short-lived onboarding bearer identifier for this tab only. */
  private loadSession(): void {
    this.sessionId = sessionStorage.getItem('onboarding_session_id');
    // One-time migration: clients from before the tab-scoping change persisted
    // the session id in localStorage. Adopt it into this tab before removing
    // it — once an organization row exists, /onboarding/start refuses to issue
    // a new session, so discarding the only copy of the id would permanently
    // brick an administrator who was mid-onboarding across the deploy.
    if (!this.sessionId) {
      const legacySessionId = localStorage.getItem('onboarding_session_id');
      if (legacySessionId) {
        this.sessionId = legacySessionId;
        sessionStorage.setItem('onboarding_session_id', legacySessionId);
      }
    }
    // An onboarding session can authorize setup mutations, so it must not
    // survive a browser restart or remain available to unrelated tabs via
    // localStorage.
    localStorage.removeItem('onboarding_session_id');

    // The backend validates X-CSRF-Token against the token it stored in the
    // session server-side, so the token must stay paired with the session id
    // it was issued for. Storing it in an origin-wide cookie let two
    // concurrent onboarding tabs overwrite each other's token; keep it in
    // tab-scoped sessionStorage alongside the session id instead.
    this.csrfToken = sessionStorage.getItem('onboarding_csrf_token');
    if (!this.csrfToken && this.sessionId) {
      // Legacy fallback: pre-deploy clients kept the token in a cookie. Adopt
      // it into this tab (pairs with the session-id migration above) and
      // retire the shared cookie — nothing else reads it.
      const legacyCsrfToken = this.getCookie('onboarding_csrf_token');
      if (legacyCsrfToken) {
        this.csrfToken = legacyCsrfToken;
        sessionStorage.setItem('onboarding_csrf_token', legacyCsrfToken);
        this.deleteCookie('onboarding_csrf_token');
      }
    }
  }

  /** Keep the short-lived onboarding bearer identifier scoped to this tab. */
  private saveSession(sessionId: string, csrfToken?: string): void {
    this.sessionId = sessionId;
    sessionStorage.setItem('onboarding_session_id', sessionId);

    if (csrfToken) {
      this.setCsrfToken(csrfToken);
    }
  }

  /** Store the CSRF token tab-scoped, paired with the session id it belongs to. */
  private setCsrfToken(csrfToken: string): void {
    this.csrfToken = csrfToken;
    sessionStorage.setItem('onboarding_csrf_token', csrfToken);
  }

  /** Forget this tab's session id and CSRF token, and their legacy copies. */
  private clearCredentials(): void {
    this.sessionId = null;
    this.csrfToken = null;
    sessionStorage.removeItem('onboarding_session_id');
    sessionStorage.removeItem('onboarding_csrf_token');
    // Clean up the legacy persistent locations as well.
    localStorage.removeItem('onboarding_session_id');
    this.deleteCookie('onboarding_csrf_token');
    // Clean up legacy localStorage CSRF token if it exists
    localStorage.removeItem('csrf_token');
  }

  /**
   * End setup in this browser: the session and the persisted draft. For reset
   * and completion only -- a session that merely timed out is renewed by
   * `request` without touching the draft, which belongs to the same setup.
   */
  clearSession(options: { preserveAuth?: boolean } = {}): void {
    this.clearCredentials();
    localStorage.removeItem('onboarding_data');
    localStorage.removeItem('onboarding-storage');
    // Resets and stale-session recovery must discard the auth hint. Normal
    // completion must keep it: the System Owner is already authenticated via
    // httpOnly cookies and ProtectedRoute requires this hint before loadUser.
    if (!options.preserveAuth) {
      localStorage.removeItem('has_session');
    }
  }

  /**
   * Get headers for API request
   */
  private getHeaders(includeCSRF: boolean = false): HeadersInit {
    const headers: HeadersInit = {
      'Content-Type': 'application/json',
    };

    if (this.sessionId) {
      headers['X-Session-ID'] = this.sessionId;
    }

    if (includeCSRF && this.csrfToken) {
      headers['X-CSRF-Token'] = this.csrfToken;
    }

    return headers;
  }

  /**
   * Handle network-level errors from fetch (connection refused, DNS failure, etc.)
   */
  private handleNetworkError(error: unknown): { error: string; statusCode: number } {
    if (error instanceof DOMException && error.name === 'AbortError') {
      return { error: 'Request was cancelled.', statusCode: 0 };
    }

    if (error instanceof TypeError && error.message?.includes('Failed to fetch')) {
      return {
        error: 'Cannot reach the server. Make sure the backend is running and check your network connection.',
        statusCode: 0,
      };
    }

    return {
      error: 'Network error. Check your connection and try again.',
      statusCode: 0,
    };
  }

  /**
   * Map HTTP error status codes to user-friendly messages
   */
  private handleHttpError(status: number, errorData: Record<string, unknown>): { error: string; statusCode: number } {
    const detail = (errorData.detail || errorData.message) as string | undefined;

    switch (status) {
      case 429: {
        return {
          error: 'Too many requests. Wait a moment, then try again.',
          statusCode: 429,
        };
      }
      case 403:
        // Two different 403s reach here and they need different remedies: a
        // stale CSRF token, which a refresh fixes, and "you are not the System
        // Owner", which it never will. Both ship a usable detail from the
        // server, so prefer it over the blanket refresh advice.
        return {
          error: detail || 'Security check failed. Refresh the page and try again.',
          statusCode: 403,
        };
      case 422: {
        // FastAPI/Pydantic returns detail as an array of validation error objects
        if (Array.isArray(errorData.detail)) {
          return {
            error: formatValidationErrors(errorData.detail as ValidationErrorEntry[]),
            statusCode: 422,
          };
        }
        return {
          error: detail || 'Some of the information was not accepted. Check your input and try again.',
          statusCode: 422,
        };
      }
      case 409:
        return {
          error: detail || 'This record already exists. Check for a duplicate.',
          statusCode: 409,
        };
      case 500:
        return {
          error: 'The server hit an error. Try again. If it keeps happening, check the server logs.',
          statusCode: 500,
        };
      case 503:
        return {
          error: 'The server is temporarily unavailable. It may still be starting up — try again shortly.',
          statusCode: 503,
        };
      default:
        return {
          error: detail || 'An unexpected error occurred. Try again.',
          statusCode: status,
        };
    }
  }

  /**
   * Make API request.
   *
   * If the server returns 401 (stale/missing session) and we thought we
   * had a valid session, automatically start a fresh session and retry
   * the request once.  This handles the case where the backend database
   * was re-initialized but the tab still has a stale session ID in
   * sessionStorage.
   */
  private async request<T>(
    method: string,
    endpoint: string,
    body?: Record<string, unknown>,
    requiresCSRF: boolean = false,
    _isRetry: boolean = false
  ): Promise<ApiResponse<T>> {
    try {
      const url = `${this.baseUrl}${endpoint}`;
      const headers = this.getHeaders(requiresCSRF);

      const options: RequestInit = {
        method,
        headers,
        credentials: 'include', // Include cookies for session management
      };

      if (body && (method === 'POST' || method === 'PUT' || method === 'PATCH')) {
        options.body = JSON.stringify(body);
      }

      const response = await fetch(url, options);

      // Update CSRF token if provided
      const newCsrfToken = response.headers.get('X-CSRF-Token');
      if (newCsrfToken) {
        this.setCsrfToken(newCsrfToken);
      }

      if (!response.ok) {
        // Auto-recover from stale session: if the server says 401 and we
        // had a session, the server-side session was likely wiped (e.g.
        // database reset).  Clear the stale credentials, create a fresh
        // session, and retry the original request exactly once.
        if (response.status === 401 && this.sessionId && !_isRetry) {
          const authHint = localStorage.getItem('has_session');
          // Credentials only. The draft is the same setup's progress: the new
          // session resumes it (the server carries the organization and the
          // saved stations and apparatus across), and deleting it here left a
          // reload with nothing whenever no store write followed the renewal.
          this.clearCredentials();
          localStorage.removeItem('has_session');
          const startResp = await this.startSession();
          if (startResp.data) {
            // Once the System Owner exists, /onboarding/start succeeds only for
            // their signed-in cookie, so a restart that worked proves it is
            // still valid. Dropping the hint here signed the owner out at the
            // end of setup: loadUser() skips the call without it.
            if (authHint) localStorage.setItem('has_session', authHint);
            return this.request<T>(method, endpoint, body, requiresCSRF, true);
          }
        }

        const errorData = (await response.json().catch(() => ({}))) as Record<string, unknown>;
        return this.handleHttpError(response.status, errorData);
      }

      const data: unknown = await response.json();
      return {
        data: data as T,
        statusCode: response.status,
      };
    } catch (error: unknown) {
      return this.handleNetworkError(error);
    }
  }

  /**
   * Start onboarding session
   */
  async startSession(): Promise<ApiResponse<OnboardingSession>> {
    const response = await this.request<OnboardingSession>('POST', '/onboarding/start');

    if (response.data) {
      this.saveSession(response.data.session_id, response.data.csrf_token);
    }

    return response;
  }

  /**
   * Get onboarding status
   */
  async getStatus(): Promise<ApiResponse<Record<string, unknown>>> {
    return this.request('GET', '/onboarding/status');
  }

  /**
   * Check backend health status
   * Dependency details are only included during backend startup.
   */
  async checkHealth(): Promise<ApiResponse<HealthStatus>> {
    try {
      // Health endpoint is at root, not under /api/v1
      const baseUrl = this.baseUrl.replace('/api/v1', '');
      const url = `${baseUrl}/health`;

      const response = await fetch(url, {
        method: 'GET',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
      });

      const failedCheck = { error: 'Health check failed', statusCode: response.status };
      if (!response.ok && response.status !== 503) {
        return failedCheck;
      }

      const data: unknown = await response.json().catch(() => null);
      if (
        typeof data !== 'object' ||
        data === null ||
        !('ready' in data) ||
        typeof data.ready !== 'boolean' ||
        !('status' in data) ||
        (data.status !== 'healthy' && data.status !== 'degraded' && data.status !== 'unhealthy')
      ) {
        return failedCheck;
      }
      // A proxy can also answer 503; only the backend health payload means
      // the API answered but is not ready.
      if (!response.ok && data.status !== 'unhealthy') {
        return failedCheck;
      }

      return {
        data: data as HealthStatus,
        statusCode: response.status,
      };
    } catch {
      return {
        error: 'Unable to connect to backend',
        statusCode: 0,
      };
    }
  }

  /**
   * Save department info
   * SECURITY: Logo is safe to store (base64 image, no secrets)
   */
  async saveDepartmentInfo(data: {
    name: string;
    logo?: string | undefined;
    navigation_layout: 'top' | 'left';
  }): Promise<ApiResponse<Record<string, unknown>>> {
    return this.request('POST', '/onboarding/session/department', data, true);
  }

  /**
   * Save email configuration
   * SECURITY: Sensitive fields (secrets, passwords) sent to server, NOT stored client-side
   */
  async saveEmailConfig(data: {
    platform: string;
    config: Record<string, unknown>;
  }): Promise<ApiResponse<Record<string, unknown>>> {
    return this.request('POST', '/onboarding/session/email', data, true);
  }

  /**
   * Test email connection
   * Tests the email configuration without saving it
   * Returns success/failure and error details
   */
  async testEmailConnection(data: {
    platform: string;
    config: Record<string, unknown>;
  }): Promise<ApiResponse<{ success: boolean; message?: string | undefined }>> {
    return this.request('POST', '/onboarding/test/email', data, true);
  }

  /**
   * Save additional stations.
   * Creates Facility + Location records server-side; re-submitting replaces
   * the records this step created rather than appending duplicates.
   */
  async saveStations(stations: OnboardingStation[]): Promise<ApiResponse<OnboardingRowsSaved>> {
    return this.request('POST', '/onboarding/session/stations', { stations }, true);
  }

  /**
   * Save apparatus for shift staffing.
   * Same replace-my-own-rows behavior as saveStations.
   */
  async saveApparatus(apparatus: OnboardingApparatus[]): Promise<ApiResponse<OnboardingRowsSaved>> {
    return this.request('POST', '/onboarding/session/apparatus', { apparatus }, true);
  }

  /**
   * The encryption key's fingerprint (an HMAC of it, never the key) and
   * whether it has already been confirmed as stored separately.
   */
  async getKeyCustody(): Promise<ApiResponse<OnboardingKeyCustody>> {
    return this.request('GET', '/onboarding/session/key-custody');
  }

  /**
   * Confirm the encryption key is stored apart from the server and its
   * backups. Required before setup can finish. The fingerprint is the one
   * shown, so a key changed in the meantime is refused (409), not confirmed.
   */
  async confirmKeyCustody(keyFingerprint: string): Promise<ApiResponse<Record<string, unknown>>> {
    return this.request('POST', '/onboarding/session/key-custody', { key_fingerprint: keyFingerprint }, true);
  }

  /**
   * Save file storage configuration
   * SECURITY: API keys and secrets sent to server
   */
  async saveFileStorageConfig(data: {
    platform: string;
    config: Record<string, unknown>;
  }): Promise<ApiResponse<Record<string, unknown>>> {
    return this.request('POST', '/onboarding/session/file-storage', data, true);
  }

  /**
   * Save authentication platform
   */
  async saveAuthPlatform(platform: string): Promise<ApiResponse<Record<string, unknown>>> {
    return this.request('POST', '/onboarding/session/auth', { platform }, true);
  }

  /**
   * Save IT team information
   */
  async saveITTeam(data: {
    it_team: Array<{
      name: string;
      email: string;
      phone: string;
      role: string;
      /** Operational rank code, or '' for none. Applied when the account is created. */
      rank?: string;
    }>;
    // `{}` is what a skipped step saves — the same empty value the backend's
    // ITTeamSettings defaults to for a department that never filled it in.
    backup_access:
      | {
          email: string;
          phone: string;
          secondary_admin_email?: string | undefined;
        }
      | Record<string, never>;
  }): Promise<ApiResponse<Record<string, unknown>>> {
    return this.request('POST', '/onboarding/session/it-team', data, true);
  }

  /**
   * Save module configuration
   * Stores which modules are enabled for the department
   */
  async saveModuleConfig(data: { modules: string[] }): Promise<ApiResponse<Record<string, unknown>>> {
    return this.request('POST', '/onboarding/session/modules', data, true);
  }

  /**
   * Save position configuration
   * Creates positions with their permissions for the organization
   */
  async savePositionsConfig(data: {
    positions: Array<{
      id: string;
      name: string;
      description?: string | undefined;
      priority: number;
      permissions: Record<string, { view: boolean; manage: boolean }>;
      is_custom?: boolean | undefined;
    }>;
  }): Promise<
    ApiResponse<{
      success: boolean;
      message: string;
      created: string[];
      updated: string[];
      removed: string[];
      /**
       * Unticked positions that could not be removed, because a member holds
       * one. The save still succeeds, so without surfacing these an
       * administrator finishes setup believing the position is gone.
       */
      retained: string[];
      total_positions: number;
    }>
  > {
    return this.request('POST', '/onboarding/session/positions', data, true);
  }

  /**
   * Create organization (legacy simple method)
   * Creates the first organization during onboarding with default roles
   */
  async createOrganization(data: {
    name: string;
    organization_type?: string | undefined;
    description?: string | undefined;
    timezone?: string | undefined;
  }): Promise<ApiResponse<Record<string, unknown>>> {
    return this.request(
      'POST',
      '/onboarding/organization',
      {
        name: data.name,
        organization_type: data.organization_type || 'fire_department',
        description: data.description,
        timezone: data.timezone || 'America/New_York',
      },
      true
    );
  }

  /**
   * Save organization with comprehensive details (Step 1)
   * Creates the organization during onboarding and commits to database immediately
   */
  async saveOrganization(data: {
    name: string;
    description?: string | undefined;
    organization_type: 'fire_department' | 'ems_only' | 'fire_ems_combined';
    timezone: string;
    phone?: string | undefined;
    fax?: string | undefined;
    email?: string | undefined;
    website?: string | undefined;
    mailing_address: {
      line1: string;
      line2?: string | undefined;
      city: string;
      state: string;
      zip_code: string;
      country?: string | undefined;
    };
    physical_address_same: boolean;
    physical_address?:
      | {
          line1: string;
          line2?: string | undefined;
          city: string;
          state: string;
          zip_code: string;
          country?: string | undefined;
        }
      | undefined;
    identifier_type: 'fdid' | 'state_id' | 'department_id';
    fdid?: string | undefined;
    state_id?: string | undefined;
    department_id?: string | undefined;
    county?: string | undefined;
    founded_year?: number | undefined;
    tax_id?: string | undefined;
    logo?: string | undefined;
    /**
     * How member numbers are assigned, if the department uses them.
     *
     * Omitted rather than sent as an explicit "off" when the question was
     * skipped: the backend leaves the shipped default alone for an absent
     * block, so a department that never saw the question and one that answered
     * "no" are not stored the same way.
     */
    membership_id?:
      | {
          enabled: boolean;
          auto_generate: boolean;
          prefix: string;
          next_number: number;
        }
      | undefined;
  }): Promise<
    ApiResponse<{
      id: string;
      name: string;
      slug: string;
      organization_type: string;
      timezone: string;
      active: boolean;
      created_at: string;
    }>
  > {
    return this.request('POST', '/onboarding/session/organization', data, true);
  }

  /**
   * Create system owner (IT Manager) account
   * SECURITY CRITICAL: Password sent once via HTTPS, never stored client-side
   * Returns authentication token to log user in automatically
   */
  async createSystemOwner(data: {
    username: string;
    email: string;
    password: string;
    password_confirm: string;
    first_name: string;
    last_name: string;
    membership_number?: string | undefined;
  }): Promise<ApiResponse<{ authenticated?: boolean | undefined }>> {
    const response = await this.request<{ authenticated?: boolean | undefined }>(
      'POST',
      '/onboarding/system-owner',
      data,
      true
    );

    // SECURITY: Clear password from memory immediately
    data.password = '';
    data.password_confirm = '';

    // Auth tokens are stored in httpOnly cookies by the backend response.
    // We only set the lightweight `has_session` flag so the frontend knows
    // to attempt session validation on next page load.
    if (response.data?.authenticated) {
      localStorage.setItem('has_session', '1');
    }

    return response;
  }

  /**
   * Complete onboarding and finalize setup
   * Clears onboarding session and prepares for main app access
   */
  async completeOnboarding(): Promise<ApiResponse<Record<string, unknown>>> {
    const response = await this.request<Record<string, unknown>>('POST', '/onboarding/complete', {}, true);

    // Clear onboarding session after completion
    if (response.statusCode === 200 || response.statusCode === 201) {
      this.clearSession({ preserveAuth: true });
      // Setup is closed from here on; the gate must not answer from a stale "open".
      setOnboardingGateAnswer('closed');
    }

    return response;
  }

  /**
   * Get current session ID
   */
  getSessionId(): string | null {
    return this.sessionId;
  }

  /**
   * Check if session exists
   */
  hasSession(): boolean {
    return !!this.sessionId;
  }

  /**
   * Reset onboarding - clears all database records and resets to initial state
   * WARNING: This is destructive and cannot be undone
   */
  async resetOnboarding(): Promise<ApiResponse<Record<string, unknown>>> {
    const response = await this.request<Record<string, unknown>>('POST', '/onboarding/reset', {}, true);

    if (response.statusCode === 200 || response.statusCode === 201) {
      this.clearSession();
    }

    return response;
  }
}

// Export singleton instance
export const apiClient = new SecureApiClient();

// Export types
export type { ApiResponse, OnboardingSession, RateLimitError, HealthStatus };
