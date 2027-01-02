/**
 * The connection settings for another application's MySQL database.
 */

import React from 'react';
import { MysqlTlsMode, type MysqlFormValues } from './mysqlDatabaseConfig';

interface MySQLDatabaseFormProps {
  value: MysqlFormValues;
  onChange: (next: MysqlFormValues) => void;
  /** Settings on a live connection, where a password is already saved. */
  editing: boolean;
}

const TLS_OPTIONS: { value: MysqlTlsMode; label: string; help: string }[] = [
  {
    value: MysqlTlsMode.VERIFY,
    label: 'Check certificate and server name',
    help: 'Safest. For a server with a certificate from a public authority, or from a hosting company whose certificate you paste below.',
  },
  {
    value: MysqlTlsMode.VERIFY_CA,
    label: 'Check the certificate only',
    help: 'For a server that made its own certificate, as MySQL does by default. Paste its ca.pem file below.',
  },
  {
    value: MysqlTlsMode.ENCRYPT_ONLY,
    label: 'Encrypt without checking',
    help: 'Use only if you cannot get the certificate. The password is encrypted, but The Logbook cannot tell whether it reached the right server.',
  },
];

export const MySQLDatabaseForm: React.FC<MySQLDatabaseFormProps> = ({ value, onChange, editing }) => {
  const set = <K extends keyof MysqlFormValues>(key: K, next: MysqlFormValues[K]) =>
    onChange({ ...value, [key]: next });
  const tls = TLS_OPTIONS.find((option) => option.value === value.tlsMode);

  return (
    <div className="space-y-3">
      <p className="text-theme-text-secondary text-sm">
        Use a login that can only read, if you can get one. The Logbook never changes the other database, whatever the
        login allows. For the steps to give to whoever runs that server, use the Open button on this card.
      </p>
      <div className="grid gap-3 sm:grid-cols-[1fr_7rem]">
        <div>
          <label htmlFor="mysql-host" className="form-label">
            Server address
          </label>
          <input
            id="mysql-host"
            type="text"
            className="form-input"
            value={value.host}
            onChange={(e) => set('host', e.target.value)}
            placeholder="db.example.org"
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
          />
        </div>
        <div>
          <label htmlFor="mysql-port" className="form-label">
            Port
          </label>
          <input
            id="mysql-port"
            type="text"
            inputMode="numeric"
            className="form-input"
            value={value.port}
            onChange={(e) => set('port', e.target.value)}
            autoComplete="off"
          />
        </div>
      </div>
      <div>
        <label htmlFor="mysql-database" className="form-label">
          Database name
        </label>
        <input
          id="mysql-database"
          type="text"
          className="form-input"
          value={value.database}
          onChange={(e) => set('database', e.target.value)}
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
        />
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <label htmlFor="mysql-username" className="form-label">
            Username
          </label>
          <input
            id="mysql-username"
            type="text"
            className="form-input"
            value={value.username}
            onChange={(e) => set('username', e.target.value)}
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
          />
        </div>
        <div>
          <label htmlFor="mysql-password" className="form-label">
            Password
          </label>
          <input
            id="mysql-password"
            type="password"
            className="form-input"
            value={value.password}
            onChange={(e) => set('password', e.target.value)}
            placeholder={editing ? 'Leave blank to keep it' : undefined}
            aria-describedby="mysql-password-help"
            autoComplete="new-password"
          />
        </div>
      </div>
      <p id="mysql-password-help" className="text-theme-text-muted text-xs">
        Stored encrypted and never shown again.
        {editing
          ? ' Enter it again if you change the server address, port or username.'
          : ' When connecting again after a disconnect, leave it blank to keep the saved one.'}
      </p>
      <div>
        <label htmlFor="mysql-tls" className="form-label">
          Encryption
        </label>
        <select
          id="mysql-tls"
          className="form-input"
          value={value.tlsMode}
          onChange={(e) => {
            const chosen = TLS_OPTIONS.find((option) => option.value === e.target.value);
            if (chosen) set('tlsMode', chosen.value);
          }}
          aria-describedby="mysql-tls-help"
        >
          {TLS_OPTIONS.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
        <p id="mysql-tls-help" className="text-theme-text-muted mt-1 text-xs">
          {tls?.help} A server that offers no encryption is refused.
        </p>
      </div>
      {value.tlsMode !== MysqlTlsMode.ENCRYPT_ONLY && (
        <div>
          <label htmlFor="mysql-ca" className="form-label">
            CA certificate{value.tlsMode === MysqlTlsMode.VERIFY ? ' (optional)' : ''}
          </label>
          <textarea
            id="mysql-ca"
            rows={4}
            className="form-input font-mono text-xs"
            value={value.caCertificate}
            onChange={(e) => set('caCertificate', e.target.value)}
            placeholder="-----BEGIN CERTIFICATE-----"
            spellCheck={false}
          />
        </div>
      )}
    </div>
  );
};
