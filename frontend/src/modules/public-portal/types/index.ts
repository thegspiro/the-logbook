/**
 * Public Portal TypeScript Types
 */

export interface PublicPortalConfig {
  id: string;
  organization_id: string;
  enabled: boolean;
  allowed_origins: string[];
  default_rate_limit: number;
  cache_ttl_seconds: number;
  settings: Record<string, unknown>;
  created_at: string;
  updated_at: string;
}

export interface PublicPortalAPIKey {
  id: string;
  organization_id: string;
  key_prefix: string;
  name: string;
  /** Per-key requests/hour, or `null` to run at the org's `default_rate_limit`. */
  rate_limit_override: number | null;
  /** The limit the key is enforced at: the override, else the org default. */
  effective_rate_limit: number;
  expires_at: string | null;
  last_used_at: string | null;
  is_active: boolean;
  created_by: string | null;
  created_at: string;
  is_expired: boolean;
}

/**
 * What `POST /api-keys` returns: the full key, once, with the fields
 * `PublicPortalAPIKeyCreatedResponse` declares. It is not a list row: it has no
 * `effective_rate_limit`, `last_used_at`, `is_expired`, `organization_id` or
 * `created_by`, so it must not be read as one.
 */
export interface PublicPortalAPIKeyCreated {
  id: string;
  api_key: string;
  key_prefix: string;
  name: string;
  rate_limit_override: number | null;
  expires_at: string | null;
  is_active: boolean;
  created_at: string;
}

export interface PublicPortalAccessLog {
  id: string;
  organization_id: string;
  api_key_id: string | null;
  ip_address: string;
  endpoint: string;
  method: string;
  status_code: number;
  response_time_ms: number | null;
  user_agent: string | null;
  referer: string | null;
  timestamp: string;
  flagged_suspicious: boolean;
  flag_reason: string | null;
}

export interface PublicPortalUsageStats {
  total_requests: number;
  /** Rolling windows, measured back from now — not calendar periods. */
  total_requests_24h: number;
  total_requests_7d: number;
  total_requests_30d: number;
  /** Calendar periods. Served, but nothing renders them today. */
  requests_today: number;
  requests_this_week: number;
  requests_this_month: number;
  unique_ips: number;
  unique_ips_24h: number;
  active_api_keys: number;
  rate_limit_hits_24h: number;
  flagged_suspicious_24h: number;
  status_2xx_24h: number;
  status_4xx_24h: number;
  status_5xx_24h: number;
  /** All-time mean, in milliseconds. */
  average_response_time_ms: number;
  /** (4xx + 5xx) / total over 24h, or `null` when there was no traffic to measure. */
  error_rate_percentage: number | null;
  /** Busiest endpoints over the last 7 days, already sorted and capped at 10. */
  top_endpoints: Array<{ endpoint: string; count: number }>;
  requests_by_status: Record<number, number>;
  flagged_requests: number;
}

export interface PublicPortalDataWhitelist {
  id: string;
  organization_id: string;
  /** Same value as `data_category`; both are served so either spelling works. */
  category: string;
  data_category: string;
  field_name: string;
  is_enabled: boolean;
  /**
   * Whether the field's value identifies a person, so the screen can badge it
   * PII before somebody publishes it. Decided by the backend catalogue
   * (`app/core/public_portal_fields.py`), never per organization.
   */
  is_sensitive: boolean;
  /** What the field holds, shown under its name and searchable. */
  description: string | null;
  created_at: string;
  updated_at: string;
}

export interface CreateAPIKeyRequest {
  name: string;
  rate_limit_override?: number | undefined;
  expires_at?: string | undefined;
}

export interface UpdateAPIKeyRequest {
  name?: string;
  rate_limit_override?: number;
  expires_at?: string;
  is_active?: boolean;
}

export interface UpdateConfigRequest {
  enabled?: boolean;
  allowed_origins?: string[];
  default_rate_limit?: number;
  cache_ttl_seconds?: number;
  settings?: Record<string, unknown>;
}

export interface AccessLogFilters {
  api_key_id?: string;
  ip_address?: string;
  endpoint?: string;
  status_code?: number;
  flagged_suspicious?: boolean;
  start_date?: string;
  end_date?: string;
  limit?: number;
  offset?: number;
}
