import { App } from 'aws-cdk-lib';
import { Match, Template } from 'aws-cdk-lib/assertions';
import { beforeAll, describe, expect, it } from 'vitest';

import { readConfig } from '../lib/config.js';
import { LogbookStack } from '../lib/logbook-stack.js';

type Json = Record<string, unknown>;

function synth(values: Record<string, unknown> = {}): Template {
  const app = new App();
  const config = readConfig({
    tryGetContext: (key: string) =>
      ({ domainName: 'logbook.example.org', imageTag: '1.0.0-rc.2', ingressCidrs: '0.0.0.0/0', ...values })[key],
  });
  const stack = new LogbookStack(app, 'Test', {
    config,
    env: { account: '123456789012', region: 'us-east-1' },
  });
  return Template.fromStack(stack);
}

function containers(template: Template, family: string): Json[] {
  const tasks = template.findResources('AWS::ECS::TaskDefinition');
  const match = Object.entries(tasks).find(([id]) => id.startsWith(family));
  expect(match, `task definition ${family}`).toBeDefined();
  const props = (match?.[1] as { Properties: { ContainerDefinitions: Json[] } }).Properties;
  return props.ContainerDefinitions;
}

function container(template: Template, family: string, name: string): Json {
  const found = containers(template, family).find((c) => c['Name'] === name);
  expect(found, `container ${name}`).toBeDefined();
  return found as Json;
}

function envOf(definition: Json): Record<string, unknown> {
  const entries = (definition['Environment'] as { Name: string; Value: unknown }[] | undefined) ?? [];
  return Object.fromEntries(entries.map((e) => [e.Name, e.Value]));
}

function secretNames(definition: Json): string[] {
  return ((definition['Secrets'] as { Name: string }[] | undefined) ?? []).map((s) => s.Name).sort();
}

describe('LogbookStack', () => {
  let template: Template;
  beforeAll(() => {
    template = synth();
  });

  it('runs three services on EC2 capacity, none on Fargate', () => {
    template.resourceCountIs('AWS::ECS::Service', 3);
    const services = Object.values(template.findResources('AWS::ECS::Service')) as {
      Properties: Json;
    }[];
    for (const service of services) {
      expect(service.Properties['LaunchType']).toBeUndefined();
      expect(service.Properties['CapacityProviderStrategy']).toHaveLength(1);
    }
    template.hasResourceProperties('AWS::ECS::TaskDefinition', {
      RequiresCompatibilities: ['EC2'],
      NetworkMode: 'bridge',
    });
    template.resourceCountIs('AWS::ECS::CapacityProvider', 1);
  });

  it('gives every task the task-level memory Service Connect needs on EC2', () => {
    const tasks = Object.entries(template.findResources('AWS::ECS::TaskDefinition')) as [
      string,
      { Properties: Json & { ContainerDefinitions: Json[] } },
    ][];
    expect(tasks).toHaveLength(3);
    for (const [id, task] of tasks) {
      const memory = Number(task.Properties['Memory']);
      expect(memory, id).toBeGreaterThan(0);
      const reserved = task.Properties.ContainerDefinitions.reduce(
        (sum, c) => sum + Number(c['MemoryReservation'] ?? 0),
        0
      );
      // Room for the injected proxy, which AWS puts at 64 MiB or more.
      expect(memory - reserved, id).toBeGreaterThanOrEqual(64);
      for (const c of task.Properties.ContainerDefinitions) {
        // A container memory limit is not supported with Service Connect.
        expect(c['Memory'], id).toBeUndefined();
      }
    }
  });

  it('deploys ClamAV before the backend, and the backend before the frontend', () => {
    const services = template.findResources('AWS::ECS::Service') as Record<string, { DependsOn?: string[] }>;
    const id = (prefix: string) => Object.keys(services).find((k) => k.startsWith(prefix)) ?? '';
    expect(services[id('BackendService')]?.DependsOn ?? []).toContain(id('ClamavService'));
    expect(services[id('FrontendService')]?.DependsOn ?? []).toContain(id('BackendService'));
  });

  it('accepts only the members hostname when there is no public website', () => {
    expect(envOf(container(template, 'BackendTask', 'backend'))['TRUSTED_HOSTS']).toBe('logbook.example.org');
  });

  it('names the HTTPS OAuth callbacks, since nginx forwards plain HTTP', () => {
    const env = envOf(container(template, 'BackendTask', 'backend'));
    expect(env).toMatchObject({
      GOOGLE_CALENDAR_REDIRECT_URI: 'https://logbook.example.org/api/v1/integrations/google-calendar/oauth/callback',
      MICROSOFT_CALENDAR_REDIRECT_URI: 'https://logbook.example.org/api/v1/integrations/outlook/oauth/callback',
      SALESFORCE_OAUTH_REDIRECT_URI: 'https://logbook.example.org/api/v1/integrations/salesforce/oauth/callback',
    });
  });

  it('has no public website route unless one is configured', () => {
    template.resourceCountIs('AWS::ElasticLoadBalancingV2::ListenerRule', 0);
    const ports = (container(template, 'FrontendTask', 'frontend')['PortMappings'] as Json[]).map(
      (m) => m['ContainerPort']
    );
    expect(ports).toEqual([80]);
  });

  it('pulls the release images by tag', () => {
    expect(container(template, 'BackendTask', 'backend')['Image']).toBe(
      'ghcr.io/thegspiro/the-logbook-backend:1.0.0-rc.2'
    );
    expect(container(template, 'FrontendTask', 'frontend')['Image']).toBe(
      'ghcr.io/thegspiro/the-logbook-frontend:1.0.0-rc.2'
    );
  });

  it('publishes backend and clamav under the names the images already use', () => {
    template.hasResourceProperties('AWS::ECS::Service', {
      ServiceConnectConfiguration: Match.objectLike({
        Enabled: true,
        Services: [Match.objectLike({ PortName: 'backend', ClientAliases: [{ DnsName: 'backend', Port: 3001 }] })],
      }),
    });
    template.hasResourceProperties('AWS::ECS::Service', {
      ServiceConnectConfiguration: Match.objectLike({
        Services: [Match.objectLike({ PortName: 'clamav', ClientAliases: [{ DnsName: 'clamav', Port: 3310 }] })],
      }),
    });
  });

  it('gives the backend every secret from Secrets Manager and none in plain text', () => {
    const backend = container(template, 'BackendTask', 'backend');
    expect(secretNames(backend)).toEqual([
      'AUDIT_LOG_SIGNING_KEY',
      'DB_PASSWORD',
      'DB_USER',
      'ENCRYPTION_KEY',
      'ENCRYPTION_SALT',
      'REDIS_PASSWORD',
      'SECRET_KEY',
      'VOTE_SIGNING_KEY',
    ]);
    const env = envOf(backend);
    for (const name of secretNames(backend)) expect(env).not.toHaveProperty(name);
  });

  it('starts the backend in production with verified TLS to MySQL and Redis', () => {
    const env = envOf(container(template, 'BackendTask', 'backend'));
    expect(env).toMatchObject({
      ENVIRONMENT: 'production',
      DEBUG: 'false',
      ENABLE_DOCS: 'false',
      SECURITY_ENFORCE_HTTPS: 'true',
      SECURITY_REQUIRE_TLS: 'true',
      DB_SSL: 'true',
      DB_SSL_CA: '/rds-ca/rds-global-bundle.pem',
      REDIS_SSL: 'true',
      REDIS_SSL_CA: '/etc/ssl/certs/ca-certificates.crt',
      FRONTEND_URL: 'https://logbook.example.org',
      ALLOWED_ORIGINS: 'https://logbook.example.org',
      CLAMAV_ENABLED: 'true',
      CLAMAV_HOST: 'clamav',
    });
    template.hasResourceProperties('AWS::RDS::DBParameterGroup', {
      Parameters: Match.objectLike({ require_secure_transport: 'ON' }),
    });
    template.hasResourceProperties('AWS::ElastiCache::ReplicationGroup', {
      TransitEncryptionEnabled: true,
      AtRestEncryptionEnabled: true,
    });
  });

  it('fetches the RDS bundle before the backend starts', () => {
    const rdsCa = container(template, 'BackendTask', 'rds-ca');
    expect(rdsCa['Essential']).toBe(false);
    expect(JSON.stringify(rdsCa['Command'])).toContain('truststore.pki.rds.amazonaws.com/global/global-bundle.pem');
    const backend = container(template, 'BackendTask', 'backend');
    expect(backend['DependsOn']).toEqual([{ ContainerName: 'rds-ca', Condition: 'SUCCESS' }]);
    expect(backend['MountPoints']).toContainEqual({
      SourceVolume: 'rds-ca',
      ContainerPath: '/rds-ca',
      ReadOnly: true,
    });
  });

  it('lets the backend use the files bucket through its role, with no access key anywhere', () => {
    const env = envOf(container(template, 'BackendTask', 'backend'));
    expect(env['S3_ROLE_BUCKETS']).toEqual({ Ref: expect.stringMatching(/^Files/) as unknown });
    template.resourceCountIs('AWS::IAM::AccessKey', 0);
    template.resourceCountIs('AWS::IAM::User', 0);
    template.hasResourceProperties('AWS::S3::Bucket', {
      PublicAccessBlockConfiguration: {
        BlockPublicAcls: true,
        BlockPublicPolicy: true,
        IgnorePublicAcls: true,
        RestrictPublicBuckets: true,
      },
      VersioningConfiguration: { Status: 'Enabled' },
    });
  });

  it('keeps uploads on encrypted EFS through access points owned by appuser', () => {
    template.hasResourceProperties('AWS::EFS::FileSystem', { Encrypted: true });
    template.hasResourceProperties('AWS::EFS::AccessPoint', {
      PosixUser: { Uid: '1000', Gid: '1000' },
      RootDirectory: Match.objectLike({ Path: '/uploads' }),
    });
    const backend = container(template, 'BackendTask', 'backend');
    expect(backend['MountPoints']).toContainEqual({
      SourceVolume: 'uploads',
      ContainerPath: '/app/uploads',
      ReadOnly: false,
    });
  });

  it('keeps the data when the stack is deleted', () => {
    template.hasResource('AWS::RDS::DBInstance', {
      DeletionPolicy: 'Snapshot',
      Properties: Match.objectLike({ DeletionProtection: true, StorageEncrypted: true }),
    });
    template.hasResource('AWS::S3::Bucket', { DeletionPolicy: 'Retain' });
    template.hasResource('AWS::EFS::FileSystem', { DeletionPolicy: 'Retain' });
    const secrets = Object.values(template.findResources('AWS::SecretsManager::Secret')) as {
      DeletionPolicy?: string;
    }[];
    expect(secrets.length).toBeGreaterThanOrEqual(6);
    for (const s of secrets) expect(s.DeletionPolicy).toBe('Retain');
  });

  it('generates hex keys where the backend expects hex', () => {
    template.hasResourceProperties('AWS::SecretsManager::Secret', {
      Description: Match.stringLikeRegexp('^The Logbook ENCRYPTION_KEY'),
      GenerateSecretString: Match.objectLike({
        PasswordLength: 64,
        ExcludeUppercase: true,
        ExcludePunctuation: true,
        ExcludeCharacters: 'ghijklmnopqrstuvwxyz',
      }),
    });
  });

  it('blocks containers from the instance role and requires IMDSv2', () => {
    template.hasResourceProperties('AWS::EC2::LaunchTemplate', {
      LaunchTemplateData: Match.objectLike({
        MetadataOptions: Match.objectLike({ HttpTokens: 'required', HttpPutResponseHopLimit: 1 }),
      }),
    });
  });

  it('serves HTTPS only, redirecting HTTP', () => {
    template.hasResourceProperties('AWS::ElasticLoadBalancingV2::Listener', {
      Port: 443,
      Protocol: 'HTTPS',
      SslPolicy: 'ELBSecurityPolicy-TLS13-1-2-2021-06',
    });
    template.hasResourceProperties('AWS::ElasticLoadBalancingV2::Listener', {
      Port: 80,
      DefaultActions: [Match.objectLike({ Type: 'redirect', RedirectConfig: Match.objectLike({ Protocol: 'HTTPS' }) })],
    });
  });

  it('keeps MySQL and Redis off the internet', () => {
    template.hasResourceProperties('AWS::RDS::DBInstance', { PubliclyAccessible: false });
    const groups = Object.values(template.findResources('AWS::EC2::SecurityGroup')) as {
      Properties: { GroupDescription: string; SecurityGroupIngress?: { CidrIp?: string; FromPort?: number }[] };
    }[];
    const open = groups.flatMap((g) =>
      (g.Properties.SecurityGroupIngress ?? [])
        .filter((rule) => rule.CidrIp === '0.0.0.0/0')
        .map((rule) => `${g.Properties.GroupDescription}:${rule.FromPort}`)
    );
    expect(open.sort()).toEqual(['The Logbook load balancer:443', 'The Logbook load balancer:80']);
  });

  it('never outputs a secret value', () => {
    const outputs = JSON.stringify(template.findOutputs('*'));
    expect(outputs).not.toMatch(/SecretString|resolve:secretsmanager/);
  });
});

describe('LogbookStack options', () => {
  it('validates the certificate and points the domain at the load balancer when given a hosted zone', () => {
    const template = synth({ hostedZoneId: 'Z0123456789ABC', hostedZoneName: 'example.org' });
    template.hasResourceProperties('AWS::Route53::RecordSet', { Name: 'logbook.example.org.', Type: 'A' });
    template.hasResourceProperties('AWS::CertificateManager::Certificate', {
      DomainValidationOptions: [Match.objectLike({ HostedZoneId: 'Z0123456789ABC' })],
    });
  });

  it('uses an existing certificate and requests none', () => {
    const template = synth({
      certificateArn: 'arn:aws:acm:us-east-1:123456789012:certificate/0f1e2d3c-4b5a-6978-8796-a5b4c3d2e1f0',
    });
    template.resourceCountIs('AWS::CertificateManager::Certificate', 0);
  });

  it('chooses the AMI architecture from the instance type', () => {
    const arm = JSON.stringify(synth().toJSON());
    expect(arm).toContain('amazon-linux-2023/arm64');
    const x86 = JSON.stringify(synth({ instanceType: 'm7i.large' }).toJSON());
    expect(x86).not.toContain('amazon-linux-2023/arm64');
    expect(x86).toContain('amazon-linux-2023/recommended');
  });

  it('runs Redis on two nodes with failover when Multi-AZ is on', () => {
    const template = synth({ dbMultiAz: 'true' });
    template.hasResourceProperties('AWS::RDS::DBInstance', { MultiAZ: true });
    template.hasResourceProperties('AWS::ElastiCache::ReplicationGroup', {
      NumCacheClusters: 2,
      AutomaticFailoverEnabled: true,
    });
  });

  it('routes the public website hostname to its own listener, on its own certificate name', () => {
    const template = synth({
      publicSiteDomainName: 'www.example.org',
      hostedZoneId: 'Z0123456789ABC',
      hostedZoneName: 'example.org',
    });
    template.hasResourceProperties('AWS::ElasticLoadBalancingV2::ListenerRule', {
      Conditions: [{ Field: 'host-header', HostHeaderConfig: { Values: ['www.example.org'] } }],
    });
    template.hasResourceProperties('AWS::ElasticLoadBalancingV2::TargetGroup', {
      Port: 8080,
      Matcher: { HttpCode: '200,400,404' },
    });
    template.hasResourceProperties('AWS::CertificateManager::Certificate', {
      DomainName: 'logbook.example.org',
      SubjectAlternativeNames: ['www.example.org'],
    });
    template.hasResourceProperties('AWS::Route53::RecordSet', { Name: 'www.example.org.', Type: 'A' });
    const env = envOf(container(template, 'BackendTask', 'backend'));
    expect(env['TRUSTED_HOSTS']).toBe('logbook.example.org,www.example.org');
    expect(env['ALLOWED_ORIGINS']).toBe('https://logbook.example.org');
    const ports = (container(template, 'FrontendTask', 'frontend')['PortMappings'] as Json[]).map(
      (m) => m['ContainerPort']
    );
    expect(ports).toEqual([80, 8080]);
  });

  it('admits only the given addresses while the install is being set up', () => {
    const template = synth({ ingressCidrs: '203.0.113.7/32' });
    const groups = Object.values(template.findResources('AWS::EC2::SecurityGroup')) as {
      Properties: { GroupDescription: string; SecurityGroupIngress?: { CidrIp?: string; FromPort?: number }[] };
    }[];
    const lb = groups.find((g) => g.Properties.GroupDescription === 'The Logbook load balancer');
    const rules = (lb?.Properties.SecurityGroupIngress ?? []).map((r) => `${r.CidrIp}:${r.FromPort}`).sort();
    expect(rules).toEqual(['203.0.113.7/32:443', '203.0.113.7/32:80']);
  });

  it('subscribes the alarm email when one is given', () => {
    const template = synth({ alarmEmail: 'alerts@example.org' });
    template.hasResourceProperties('AWS::SNS::Subscription', { Protocol: 'email', Endpoint: 'alerts@example.org' });
  });
});
