/**
 * What one deployment of The Logbook on AWS is configured with, read from CDK
 * context (`cdk.json`, or `-c key=value` on the command line) and checked
 * before any resource is defined, so a typo stops `cdk synth` with a message
 * instead of producing a stack that fails halfway through a deploy.
 */

export interface LogbookConfig {
  /** The address members use, e.g. `logbook.example-fire.org`. */
  readonly domainName: string;
  /** Route 53 hosted zone for `domainName`; when given, the certificate validates itself and the DNS record is created. */
  readonly hostedZoneId?: string | undefined;
  readonly hostedZoneName?: string | undefined;
  /** An existing ACM certificate to use instead of requesting one. */
  readonly certificateArn?: string | undefined;
  /**
   * The address of the department's public website, e.g. `www.example-fire.org`.
   * When given, the load balancer sends that hostname to the frontend's
   * separate public-website listener, and a requested certificate covers it.
   */
  readonly publicSiteDomainName?: string | undefined;
  /**
   * The IPv4 ranges allowed to reach the load balancer. Required: until the
   * setup wizard has created the first System Owner, whoever reaches it first
   * owns the installation, so a first deploy names the operator's own
   * address, and `0.0.0.0/0` is given once onboarding is finished.
   */
  readonly ingressCidrs: readonly string[];
  /** The release image tag, e.g. `1.0.0-rc.2`. Never `latest`: an upgrade is a deliberate change of this value. */
  readonly imageTag: string;
  readonly imageRepository: string;
  readonly instanceType: string;
  readonly minInstances: number;
  readonly maxInstances: number;
  readonly natGateways: number;
  readonly dbInstanceType: string;
  readonly dbMultiAz: boolean;
  readonly dbAllocatedStorageGiB: number;
  readonly dbBackupRetentionDays: number;
  readonly cacheNodeType: string;
  readonly backendTasks: number;
  readonly frontendTasks: number;
  /** Email for CloudWatch alarm notifications; no topic subscription when omitted. */
  readonly alarmEmail?: string | undefined;
}

export const DEFAULTS = {
  imageRepository: 'ghcr.io/thegspiro',
  // Graviton: the release images are published for arm64 as well as amd64.
  // 8 GiB holds ClamAV (about 3 GiB once its signatures load), the backend
  // and the frontend with room for one more backend task during a rolling
  // deployment.
  instanceType: 't4g.large',
  minInstances: 1,
  maxInstances: 3,
  natGateways: 1,
  dbInstanceType: 't4g.medium',
  dbMultiAz: false,
  dbAllocatedStorageGiB: 50,
  dbBackupRetentionDays: 14,
  cacheNodeType: 'cache.t4g.micro',
  backendTasks: 1,
  frontendTasks: 1,
} as const;

/** Anything that can answer `tryGetContext`, so tests need no CDK App. */
export interface ContextSource {
  tryGetContext(key: string): unknown;
}

const DOMAIN = /^(?=.{1,253}$)(?!-)[a-z0-9-]{1,63}(?<!-)(\.(?!-)[a-z0-9-]{1,63}(?<!-))+$/;
// A release tag as release-image.yml publishes it: 1.0.0, 1.0.0-rc.2.
const IMAGE_TAG = /^\d+\.\d+\.\d+(-[0-9a-z.]+)?$/;
const INSTANCE_TYPE = /^[a-z][a-z0-9-]*\.[a-z0-9]+$/;
const EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
const ACM_ARN = /^arn:aws[a-z-]*:acm:[a-z0-9-]+:\d{12}:certificate\/[0-9a-f-]+$/;
const ZONE_ID = /^Z[A-Z0-9]+$/;
const IPV4_CIDR = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})\/(\d{1,2})$/;

function cidrs(source: ContextSource, key: string): string[] {
  const value = text(source, key);
  if (value === undefined) {
    throw new Error(
      `Context "${key}" is required: the addresses allowed to reach the site. ` +
        'Until onboarding has created the first System Owner, anyone who reaches the setup wizard can claim the ' +
        `installation, so deploy first with your own address (-c ${key}=203.0.113.7/32), finish onboarding, then ` +
        `deploy again with -c ${key}=0.0.0.0/0.`
    );
  }
  const list = value.split(',').map((part) => part.trim());
  for (const cidr of list) {
    const match = IPV4_CIDR.exec(cidr);
    const octetsOk = match?.slice(1, 5).every((octet) => Number(octet) <= 255) ?? false;
    if (match === null || !octetsOk || Number(match[5]) > 32) {
      throw new Error(`Context "${key}" has "${cidr}", which is not an IPv4 CIDR such as 203.0.113.7/32.`);
    }
  }
  return [...new Set(list)];
}

function text(source: ContextSource, key: string): string | undefined {
  const value = source.tryGetContext(key);
  if (value === undefined || value === null) return undefined;
  if (typeof value !== 'string') throw new Error(`Context "${key}" must be a string.`);
  const trimmed = value.trim();
  return trimmed === '' ? undefined : trimmed;
}

function integer(source: ContextSource, key: string, fallback: number, min: number, max: number): number {
  const value = source.tryGetContext(key);
  if (value === undefined || value === null || value === '') return fallback;
  const parsed = typeof value === 'number' ? value : Number(String(value).trim());
  if (!Number.isInteger(parsed) || parsed < min || parsed > max) {
    throw new Error(`Context "${key}" must be a whole number from ${min} to ${max}.`);
  }
  return parsed;
}

function flag(source: ContextSource, key: string, fallback: boolean): boolean {
  const value = source.tryGetContext(key);
  if (value === undefined || value === null || value === '') return fallback;
  if (value === true || value === 'true') return true;
  if (value === false || value === 'false') return false;
  throw new Error(`Context "${key}" must be true or false.`);
}

function matching(source: ContextSource, key: string, pattern: RegExp, what: string): string | undefined {
  const value = text(source, key);
  if (value !== undefined && !pattern.test(value)) {
    throw new Error(`Context "${key}" is not ${what}.`);
  }
  return value;
}

export function readConfig(source: ContextSource): LogbookConfig {
  const domainName = matching(source, 'domainName', DOMAIN, 'a lowercase domain name such as logbook.example.org');
  if (domainName === undefined) {
    throw new Error(
      'Context "domainName" is required: the address members will use, e.g. -c domainName=logbook.example.org'
    );
  }
  const imageTag = matching(source, 'imageTag', IMAGE_TAG, 'a release tag such as 1.0.0-rc.2');
  if (imageTag === undefined) {
    throw new Error('Context "imageTag" is required: the release to run, e.g. -c imageTag=1.0.0-rc.2');
  }
  const hostedZoneId = matching(source, 'hostedZoneId', ZONE_ID, 'a Route 53 hosted zone ID');
  const hostedZoneName = matching(source, 'hostedZoneName', DOMAIN, 'a lowercase domain name');
  if ((hostedZoneId === undefined) !== (hostedZoneName === undefined)) {
    throw new Error('Context "hostedZoneId" and "hostedZoneName" are given together or not at all.');
  }
  if (hostedZoneName !== undefined && domainName !== hostedZoneName && !domainName.endsWith(`.${hostedZoneName}`)) {
    throw new Error(`Context "domainName" (${domainName}) is not inside the hosted zone ${hostedZoneName}.`);
  }
  const publicSiteDomainName = matching(
    source,
    'publicSiteDomainName',
    DOMAIN,
    'a lowercase domain name such as www.example.org'
  );
  if (publicSiteDomainName === domainName) {
    // The website and the members' application must stay separate origins:
    // the website shares no cookie with the application.
    throw new Error('Context "publicSiteDomainName" must differ from "domainName".');
  }
  if (
    publicSiteDomainName !== undefined &&
    hostedZoneName !== undefined &&
    publicSiteDomainName !== hostedZoneName &&
    !publicSiteDomainName.endsWith(`.${hostedZoneName}`)
  ) {
    throw new Error(
      `Context "publicSiteDomainName" (${publicSiteDomainName}) is not inside the hosted zone ${hostedZoneName}.`
    );
  }
  const minInstances = integer(source, 'minInstances', DEFAULTS.minInstances, 1, 20);
  // A rolling deployment starts the new task before stopping the old one, and
  // every service at its usual size already fills most of one instance, so an
  // upgrade needs room to add a second.
  const maxInstances = integer(source, 'maxInstances', DEFAULTS.maxInstances, 2, 20);
  if (maxInstances < minInstances) {
    throw new Error('Context "maxInstances" must be at least "minInstances".');
  }
  return {
    domainName,
    hostedZoneId,
    hostedZoneName,
    publicSiteDomainName,
    ingressCidrs: cidrs(source, 'ingressCidrs'),
    certificateArn: matching(source, 'certificateArn', ACM_ARN, 'an ACM certificate ARN'),
    imageTag,
    imageRepository: text(source, 'imageRepository') ?? DEFAULTS.imageRepository,
    instanceType:
      matching(source, 'instanceType', INSTANCE_TYPE, 'an EC2 instance type such as t4g.large') ??
      DEFAULTS.instanceType,
    minInstances,
    maxInstances,
    natGateways: integer(source, 'natGateways', DEFAULTS.natGateways, 1, 2),
    dbInstanceType:
      matching(
        source,
        'dbInstanceType',
        INSTANCE_TYPE,
        'an RDS instance class without the db. prefix, such as t4g.medium'
      ) ?? DEFAULTS.dbInstanceType,
    dbMultiAz: flag(source, 'dbMultiAz', DEFAULTS.dbMultiAz),
    dbAllocatedStorageGiB: integer(source, 'dbAllocatedStorageGiB', DEFAULTS.dbAllocatedStorageGiB, 20, 16384),
    dbBackupRetentionDays: integer(source, 'dbBackupRetentionDays', DEFAULTS.dbBackupRetentionDays, 1, 35),
    cacheNodeType:
      matching(
        source,
        'cacheNodeType',
        /^cache\.[a-z0-9]+\.[a-z0-9]+$/,
        'an ElastiCache node type such as cache.t4g.micro'
      ) ?? DEFAULTS.cacheNodeType,
    backendTasks: integer(source, 'backendTasks', DEFAULTS.backendTasks, 1, 10),
    frontendTasks: integer(source, 'frontendTasks', DEFAULTS.frontendTasks, 1, 10),
    alarmEmail: matching(source, 'alarmEmail', EMAIL, 'an email address'),
  };
}

/** Whether an EC2 instance type is Graviton (arm64), from its family name. */
export function isArmInstanceType(instanceType: string): boolean {
  const family = instanceType.split('.')[0] ?? '';
  return /^[a-z]+\d+[a-z]*g[a-z]*$/.test(family);
}
