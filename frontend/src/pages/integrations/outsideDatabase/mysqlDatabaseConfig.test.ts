import { describe, expect, it } from 'vitest';
import { MysqlTlsMode, mysqlConfigFromForm, mysqlFormFrom, mysqlNeedsPassword } from './mysqlDatabaseConfig';

const stored = {
  host: 'db.example.org',
  port: 3306,
  database: 'rescue_app',
  username: 'reader',
  tls_mode: 'verify_ca',
  ca_certificate: 'PEM',
};

describe('the MySQL connection form', () => {
  it('opens on what is stored, with the password blank', () => {
    expect(mysqlFormFrom({ ...stored, password: '••••' })).toEqual({
      host: 'db.example.org',
      port: '3306',
      database: 'rescue_app',
      username: 'reader',
      password: '',
      tlsMode: MysqlTlsMode.VERIFY_CA,
      caCertificate: 'PEM',
    });
  });

  it('starts a new connection on the strictest encryption setting', () => {
    const form = mysqlFormFrom({});
    expect(form.tlsMode).toBe(MysqlTlsMode.VERIFY);
    expect(form.port).toBe('3306');
  });

  it('leaves a blank password out and sends an emptied certificate', () => {
    const config = mysqlConfigFromForm({ ...mysqlFormFrom(stored), caCertificate: ' ' });
    expect(config['password']).toBeUndefined();
    expect(config['ca_certificate']).toBe('');
  });

  it.each([{ host: 'other.example.org' }, { port: '3307' }, { username: 'root' }])(
    'asks for the password again when %o changes',
    (change) => {
      const form = { ...mysqlFormFrom(stored), ...change };
      expect(mysqlNeedsPassword(form, stored)).toBe(true);
      expect(mysqlNeedsPassword({ ...form, password: 'typed' }, stored)).toBe(false);
    }
  );

  it('does not ask when only the spelling or another setting changes', () => {
    const form = { ...mysqlFormFrom(stored), host: ' DB.example.org ', database: 'other' };
    expect(mysqlNeedsPassword(form, stored)).toBe(false);
  });
});
