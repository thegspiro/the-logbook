import { describe, expect, it } from 'vitest';

import { DEFAULTS, isArmInstanceType, readConfig } from '../lib/config.js';

const context = (values: Record<string, unknown>) => ({
  tryGetContext: (key: string) => values[key],
});

const minimal = { domainName: 'logbook.example.org', imageTag: '1.0.0-rc.2', ingressCidrs: '0.0.0.0/0' };

describe('readConfig', () => {
  it('fills every default from the two required values', () => {
    const config = readConfig(context(minimal));
    expect(config).toMatchObject({ ...minimal, ...DEFAULTS, ingressCidrs: ['0.0.0.0/0'] });
    expect(config.hostedZoneId).toBeUndefined();
    expect(config.certificateArn).toBeUndefined();
    expect(config.alarmEmail).toBeUndefined();
  });

  it('requires the domain name', () => {
    expect(() => readConfig(context({ imageTag: '1.0.0' }))).toThrow(/"domainName" is required/);
  });

  it('requires a release image tag and refuses latest', () => {
    expect(() => readConfig(context({ domainName: 'logbook.example.org' }))).toThrow(/"imageTag" is required/);
    expect(() => readConfig(context({ ...minimal, imageTag: 'latest' }))).toThrow(/release tag/);
  });

  it('refuses a domain that is not a lowercase hostname', () => {
    expect(() => readConfig(context({ ...minimal, domainName: 'https://logbook.example.org' }))).toThrow(/domain name/);
    expect(() => readConfig(context({ ...minimal, domainName: 'Logbook.Example.org' }))).toThrow(/domain name/);
  });

  it('takes a hosted zone only as an id and name pair that contains the domain', () => {
    expect(() => readConfig(context({ ...minimal, hostedZoneId: 'Z0123456789ABC' }))).toThrow(/together/);
    expect(() =>
      readConfig(context({ ...minimal, hostedZoneId: 'Z0123456789ABC', hostedZoneName: 'other.org' }))
    ).toThrow(/not inside the hosted zone/);
    const config = readConfig(context({ ...minimal, hostedZoneId: 'Z0123456789ABC', hostedZoneName: 'example.org' }));
    expect(config.hostedZoneName).toBe('example.org');
  });

  it('keeps the public website on its own hostname, inside the hosted zone', () => {
    expect(() => readConfig(context({ ...minimal, publicSiteDomainName: 'logbook.example.org' }))).toThrow(
      /must differ/
    );
    expect(() =>
      readConfig(
        context({
          ...minimal,
          hostedZoneId: 'Z0123456789ABC',
          hostedZoneName: 'example.org',
          publicSiteDomainName: 'www.other.org',
        })
      )
    ).toThrow(/not inside the hosted zone/);
    expect(readConfig(context({ ...minimal, publicSiteDomainName: 'www.example.org' })).publicSiteDomainName).toBe(
      'www.example.org'
    );
    expect(readConfig(context(minimal)).publicSiteDomainName).toBeUndefined();
  });

  it('requires the addresses allowed in, so a new install is not open before onboarding', () => {
    const { ingressCidrs: _omitted, ...withoutIngress } = minimal;
    expect(() => readConfig(context(withoutIngress))).toThrow(/"ingressCidrs" is required.*onboarding/);
    expect(readConfig(context({ ...minimal, ingressCidrs: ' 203.0.113.7/32, 198.51.100.0/24 ' })).ingressCidrs).toEqual(
      ['203.0.113.7/32', '198.51.100.0/24']
    );
    for (const bad of ['203.0.113.7', '203.0.113.300/32', '203.0.113.7/33', '::/0', 'anywhere']) {
      expect(() => readConfig(context({ ...minimal, ingressCidrs: bad })), bad).toThrow(/not an IPv4 CIDR/);
    }
  });

  it('leaves room for a rolling deployment', () => {
    expect(() => readConfig(context({ ...minimal, minInstances: '1', maxInstances: '1' }))).toThrow(
      /"maxInstances" must be a whole number from 2/
    );
  });

  it('parses numbers and flags given on the command line as strings', () => {
    const config = readConfig(
      context({ ...minimal, maxInstances: '4', dbMultiAz: 'true', dbBackupRetentionDays: '35' })
    );
    expect(config.maxInstances).toBe(4);
    expect(config.dbMultiAz).toBe(true);
    expect(config.dbBackupRetentionDays).toBe(35);
  });

  it('refuses values out of range', () => {
    expect(() => readConfig(context({ ...minimal, dbBackupRetentionDays: '36' }))).toThrow(/1 to 35/);
    expect(() => readConfig(context({ ...minimal, natGateways: '0' }))).toThrow(/1 to 2/);
    expect(() => readConfig(context({ ...minimal, minInstances: '3', maxInstances: '2' }))).toThrow(
      /at least "minInstances"/
    );
    expect(() => readConfig(context({ ...minimal, dbMultiAz: 'yes' }))).toThrow(/true or false/);
  });
});

describe('isArmInstanceType', () => {
  it.each(['t4g.large', 'm7g.xlarge', 'c7gn.large', 'm6gd.large', 'r8g.medium'])('%s is Graviton', (type) => {
    expect(isArmInstanceType(type)).toBe(true);
  });

  it.each(['t3.large', 'm6i.xlarge', 'g5.xlarge', 'm7a.large'])('%s is x86', (type) => {
    expect(isArmInstanceType(type)).toBe(false);
  });
});
