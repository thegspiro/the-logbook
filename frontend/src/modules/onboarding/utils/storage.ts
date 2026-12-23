/**
 * Clears what older builds left in the browser's storage.
 *
 * Setup sends every setting straight to the server; nothing sensitive is kept
 * here. Builds before that did keep it.
 */

const DEPRECATED_SENSITIVE_KEYS = [
  'emailConfig', // Contains SMTP passwords
  'fileStorageConfig', // Contains API keys
  'authenticationConfig', // Contains OAuth secrets
  'adminUser', // Contains password
  'itTeamInfo', // Contains contact PII
] as const;

/**
 * Remove any legacy sensitive data that may have been stored
 * SEC: Runs automatically on module load — does not just warn,
 * actively removes deprecated keys containing secrets/PII.
 */
export const clearLegacySensitiveData = () => {
  DEPRECATED_SENSITIVE_KEYS.forEach((key) => {
    sessionStorage.removeItem(key);
  });
  // Also clean up legacy localStorage CSRF token from pre-cookie migration
  localStorage.removeItem('csrf_token');
};

// SEC: Proactively clear deprecated sensitive keys on module load
clearLegacySensitiveData();
