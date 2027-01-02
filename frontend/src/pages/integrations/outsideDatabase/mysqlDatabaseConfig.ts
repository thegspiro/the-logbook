/**
 * The MySQL Database connection form's values, and how they travel.
 *
 * Kept beside the form rather than in IntegrationsPage so the rule about the
 * saved password (`mysqlNeedsPassword`) has one home and its own test. The
 * backend enforces the same rule in `_require_password_for_server_change`.
 */

export const MYSQL_DATABASE_TYPE = 'mysql-database';
export const DEFAULT_MYSQL_PORT = '3306';

export const MysqlTlsMode = {
  VERIFY: 'verify',
  VERIFY_CA: 'verify_ca',
  ENCRYPT_ONLY: 'encrypt_only',
} as const;
export type MysqlTlsMode = (typeof MysqlTlsMode)[keyof typeof MysqlTlsMode];

export interface MysqlFormValues {
  host: string;
  port: string;
  database: string;
  username: string;
  password: string;
  tlsMode: MysqlTlsMode;
  caCertificate: string;
}

const text = (value: unknown): string => (typeof value === 'string' ? value : '');

const tlsModeFrom = (value: unknown): MysqlTlsMode =>
  Object.values(MysqlTlsMode).find((mode) => mode === value) ?? MysqlTlsMode.VERIFY;

const portFrom = (value: unknown): string => (typeof value === 'number' ? String(value) : DEFAULT_MYSQL_PORT);

/** The form as it opens. The saved password is never sent back, so it is blank. */
export const mysqlFormFrom = (stored: Record<string, unknown>): MysqlFormValues => ({
  host: text(stored['host']),
  port: portFrom(stored['port']),
  database: text(stored['database']),
  username: text(stored['username']),
  password: '',
  tlsMode: tlsModeFrom(stored['tls_mode']),
  caCertificate: text(stored['ca_certificate']),
});

export const mysqlConfigFromForm = (form: MysqlFormValues): Record<string, unknown> => ({
  // A required box left blank is left out, so the refusal names it.
  host: form.host.trim() || undefined,
  port: form.port.trim() || undefined,
  database: form.database.trim() || undefined,
  username: form.username.trim() || undefined,
  // Blank means "keep the saved one". Not trimmed: a space can be part of it.
  password: form.password || undefined,
  tls_mode: form.tlsMode,
  // Sent even when blank, so emptying the box removes the certificate.
  ca_certificate: form.caCertificate.trim(),
});

/** Whether a save would send the saved password somewhere it was not entered for. */
export const mysqlNeedsPassword = (
  form: MysqlFormValues,
  stored: Record<string, unknown> | null | undefined
): boolean => {
  if (form.password || !stored) return false;
  const saved = mysqlFormFrom(stored);
  return (
    form.host.trim().toLowerCase() !== saved.host ||
    (form.port.trim() || DEFAULT_MYSQL_PORT) !== saved.port ||
    form.username.trim() !== saved.username
  );
};
