import {
  CfnOutput,
  Duration,
  RemovalPolicy,
  Stack,
  type StackProps,
  aws_autoscaling as autoscaling,
  aws_certificatemanager as acm,
  aws_cloudwatch as cloudwatch,
  aws_cloudwatch_actions as cloudwatchActions,
  aws_ec2 as ec2,
  aws_ecs as ecs,
  aws_efs as efs,
  aws_elasticache as elasticache,
  aws_elasticloadbalancingv2 as elbv2,
  aws_iam as iam,
  aws_logs as logs,
  aws_rds as rds,
  aws_route53 as route53,
  aws_route53_targets as route53Targets,
  aws_s3 as s3,
  aws_secretsmanager as secretsmanager,
  aws_sns as sns,
  aws_sns_subscriptions as snsSubscriptions,
} from 'aws-cdk-lib';
import type { Construct } from 'constructs';

import { isArmInstanceType, type LogbookConfig } from './config.js';

export interface LogbookStackProps extends StackProps {
  readonly config: LogbookConfig;
}

/** The uid and gid of `appuser` in backend/Dockerfile, which owns /app/uploads. */
const APP_UID = '1000';
const DB_NAME = 'logbook';
const DB_USER = 'logbook';
const BACKEND_PORT = 3001;
const FRONTEND_PORT = 80;
const CLAMAV_PORT = 3310;
const PUBLIC_SITE_PORT = 8080;
// Service Connect on EC2 needs a task-level memory limit, which covers the
// injected proxy as well as the containers (AWS asks for at least 64 MiB
// more than the application). ClamAV holds two copies of its signatures
// while it reloads them, about 3 GiB together.
const CLAMAV_TASK_MEMORY_MIB = 4096;
const BACKEND_TASK_MEMORY_MIB = 2048;
const FRONTEND_TASK_MEMORY_MIB = 512;
const REDIS_PORT = 6379;
/** Where the init container leaves the RDS certificate bundle for DB_SSL_CA. */
const RDS_CA_DIR = '/rds-ca';
const RDS_CA_FILE = `${RDS_CA_DIR}/rds-global-bundle.pem`;
const RDS_CA_URL = 'https://truststore.pki.rds.amazonaws.com/global/global-bundle.pem';
// ElastiCache presents a certificate from a public CA, which the Debian
// ca-certificates bundle in the backend image already trusts.
const SYSTEM_CA_FILE = '/etc/ssl/certs/ca-certificates.crt';

/**
 * The Logbook on ECS on EC2: an ALB in front of the frontend service, which
 * proxies /api to the backend over ECS Service Connect, with RDS MySQL,
 * ElastiCache Redis, S3 and EFS behind them.
 *
 * One stack rather than several: cross-stack references become CloudFormation
 * exports, which cannot be changed while anything imports them, and that
 * would make ordinary upgrades (a new database parameter, a resized cache)
 * fail on the export rather than apply.
 */
export class LogbookStack extends Stack {
  constructor(scope: Construct, id: string, props: LogbookStackProps) {
    super(scope, id, props);
    const { config } = props;
    const origin = `https://${config.domainName}`;

    // ------------------------------------------------------------------
    // Network
    // ------------------------------------------------------------------
    const vpc = new ec2.Vpc(this, 'Vpc', {
      maxAzs: 2,
      natGateways: config.natGateways,
      subnetConfiguration: [
        { name: 'Public', subnetType: ec2.SubnetType.PUBLIC, cidrMask: 24 },
        { name: 'App', subnetType: ec2.SubnetType.PRIVATE_WITH_EGRESS, cidrMask: 22 },
        { name: 'Data', subnetType: ec2.SubnetType.PRIVATE_ISOLATED, cidrMask: 24 },
      ],
    });
    const appSubnets = { subnetType: ec2.SubnetType.PRIVATE_WITH_EGRESS };
    const dataSubnets = { subnetType: ec2.SubnetType.PRIVATE_ISOLATED };

    const albSecurityGroup = new ec2.SecurityGroup(this, 'LoadBalancerSecurityGroup', {
      vpc,
      description: 'The Logbook load balancer',
      allowAllOutbound: false,
    });
    for (const cidr of config.ingressCidrs) {
      const peer = cidr === '0.0.0.0/0' ? ec2.Peer.anyIpv4() : ec2.Peer.ipv4(cidr);
      albSecurityGroup.addIngressRule(peer, ec2.Port.tcp(443), 'HTTPS');
      albSecurityGroup.addIngressRule(peer, ec2.Port.tcp(80), 'HTTP, redirected to HTTPS');
    }

    const instanceSecurityGroup = new ec2.SecurityGroup(this, 'InstanceSecurityGroup', {
      vpc,
      description: 'The Logbook ECS container instances',
      allowAllOutbound: true,
    });
    // Bridge networking maps container ports to the instance's ephemeral
    // range, so the load balancer and Service Connect reach tasks there.
    const ephemeralPorts = ec2.Port.tcpRange(32768, 65535);
    instanceSecurityGroup.addIngressRule(albSecurityGroup, ephemeralPorts, 'Load balancer to the frontend');
    albSecurityGroup.addEgressRule(instanceSecurityGroup, ephemeralPorts, 'Load balancer to the frontend');
    instanceSecurityGroup.addIngressRule(instanceSecurityGroup, ephemeralPorts, 'Service Connect between tasks');

    // ------------------------------------------------------------------
    // Secrets the application needs. RETAIN throughout: a lost
    // ENCRYPTION_KEY makes every encrypted file and field unreadable.
    // ------------------------------------------------------------------
    const secret = (id: string, description: string, generate: secretsmanager.SecretStringGenerator) =>
      new secretsmanager.Secret(this, id, {
        description,
        generateSecretString: generate,
        removalPolicy: RemovalPolicy.RETAIN,
      });
    // Secrets Manager has no hex alphabet, so hex is lowercase letters a-f
    // and digits: everything else excluded.
    const hex = (length: number): secretsmanager.SecretStringGenerator => ({
      passwordLength: length,
      excludePunctuation: true,
      excludeUppercase: true,
      includeSpace: false,
      excludeCharacters: 'ghijklmnopqrstuvwxyz',
      requireEachIncludedType: false,
    });
    const token = (length: number): secretsmanager.SecretStringGenerator => ({
      passwordLength: length,
      excludePunctuation: true,
      includeSpace: false,
    });
    const secretKey = secret('SecretKey', 'The Logbook SECRET_KEY (JWT signing)', token(86));
    const encryptionKey = secret(
      'EncryptionKey',
      'The Logbook ENCRYPTION_KEY. Keep a copy outside AWS: losing it loses every encrypted file.',
      hex(64)
    );
    const encryptionSalt = secret('EncryptionSalt', 'The Logbook ENCRYPTION_SALT', hex(32));
    const voteSigningKey = secret('VoteSigningKey', 'The Logbook VOTE_SIGNING_KEY', token(64));
    const auditLogSigningKey = secret('AuditLogSigningKey', 'The Logbook AUDIT_LOG_SIGNING_KEY', token(64));
    const redisAuthToken = secret('RedisAuthToken', 'The Logbook ElastiCache AUTH token', token(64));

    // ------------------------------------------------------------------
    // Data
    // ------------------------------------------------------------------
    const dbSecurityGroup = new ec2.SecurityGroup(this, 'DatabaseSecurityGroup', {
      vpc,
      description: 'The Logbook database',
      allowAllOutbound: false,
    });
    dbSecurityGroup.addIngressRule(instanceSecurityGroup, ec2.Port.tcp(3306), 'Backend to MySQL');

    // Its own resource rather than Credentials.fromGeneratedSecret, so it can
    // be kept with the snapshot the database leaves behind: a restore then
    // still has the credentials the backend was using.
    const databaseCredentials = new rds.DatabaseSecret(this, 'DatabaseCredentials', { username: DB_USER });
    databaseCredentials.applyRemovalPolicy(RemovalPolicy.RETAIN);

    const engine = rds.DatabaseInstanceEngine.mysql({ version: rds.MysqlEngineVersion.VER_8_0 });
    const database = new rds.DatabaseInstance(this, 'Database', {
      engine,
      instanceType: new ec2.InstanceType(config.dbInstanceType),
      vpc,
      vpcSubnets: dataSubnets,
      securityGroups: [dbSecurityGroup],
      credentials: rds.Credentials.fromSecret(databaseCredentials),
      databaseName: DB_NAME,
      multiAz: config.dbMultiAz,
      allocatedStorage: config.dbAllocatedStorageGiB,
      maxAllocatedStorage: config.dbAllocatedStorageGiB * 2,
      storageType: rds.StorageType.GP3,
      storageEncrypted: true,
      caCertificate: rds.CaCertificate.RDS_CA_RSA2048_G1,
      backupRetention: Duration.days(config.dbBackupRetentionDays),
      deletionProtection: true,
      removalPolicy: RemovalPolicy.SNAPSHOT,
      autoMinorVersionUpgrade: true,
      cloudwatchLogsExports: ['error', 'slowquery'],
      cloudwatchLogsRetention: logs.RetentionDays.THREE_MONTHS,
      parameterGroup: new rds.ParameterGroup(this, 'DatabaseParameters', {
        engine,
        parameters: {
          // The backend sets DB_SSL; this makes a plaintext connection
          // impossible rather than merely unused.
          require_secure_transport: 'ON',
          character_set_server: 'utf8mb4',
          collation_server: 'utf8mb4_unicode_ci',
        },
      }),
    });
    const databaseSecret = database.secret;
    if (databaseSecret === undefined) {
      throw new Error('The database was created without its generated secret.');
    }

    const cacheSecurityGroup = new ec2.SecurityGroup(this, 'CacheSecurityGroup', {
      vpc,
      description: 'The Logbook Redis',
      allowAllOutbound: false,
    });
    cacheSecurityGroup.addIngressRule(instanceSecurityGroup, ec2.Port.tcp(REDIS_PORT), 'Backend to Redis');
    const cacheSubnets = new elasticache.CfnSubnetGroup(this, 'CacheSubnets', {
      description: 'The Logbook Redis',
      subnetIds: vpc.selectSubnets(dataSubnets).subnetIds,
    });
    const cache = new elasticache.CfnReplicationGroup(this, 'Cache', {
      replicationGroupDescription: 'The Logbook Redis',
      engine: 'redis',
      engineVersion: '7.1',
      cacheNodeType: config.cacheNodeType,
      numCacheClusters: config.dbMultiAz ? 2 : 1,
      automaticFailoverEnabled: config.dbMultiAz,
      multiAzEnabled: config.dbMultiAz,
      port: REDIS_PORT,
      cacheSubnetGroupName: cacheSubnets.ref,
      securityGroupIds: [cacheSecurityGroup.securityGroupId],
      transitEncryptionEnabled: true,
      atRestEncryptionEnabled: true,
      // A CloudFormation dynamic reference, resolved by CloudFormation at
      // deploy time: the token itself never appears in the template.
      authToken: redisAuthToken.secretValue.unsafeUnwrap(),
      snapshotRetentionLimit: 7,
    });

    const filesBucket = new s3.Bucket(this, 'Files', {
      encryption: s3.BucketEncryption.S3_MANAGED,
      blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL,
      enforceSSL: true,
      versioned: true,
      objectOwnership: s3.ObjectOwnership.BUCKET_OWNER_ENFORCED,
      removalPolicy: RemovalPolicy.RETAIN,
      lifecycleRules: [{ noncurrentVersionExpiration: Duration.days(90) }],
    });

    const fileSystem = new efs.FileSystem(this, 'Uploads', {
      vpc,
      vpcSubnets: appSubnets,
      encrypted: true,
      enableAutomaticBackups: true,
      removalPolicy: RemovalPolicy.RETAIN,
    });
    fileSystem.connections.allowDefaultPortFrom(instanceSecurityGroup, 'Backend to EFS');
    const accessPoint = (id: string, path: string) =>
      fileSystem.addAccessPoint(id, {
        path,
        posixUser: { uid: APP_UID, gid: APP_UID },
        createAcl: { ownerUid: APP_UID, ownerGid: APP_UID, permissions: '750' },
      });
    const uploadsAccessPoint = accessPoint('UploadsAccessPoint', '/uploads');
    const auditAccessPoint = accessPoint('AuditArchivesAccessPoint', '/audit_archives');

    // ------------------------------------------------------------------
    // Compute
    // ------------------------------------------------------------------
    const cluster = new ecs.Cluster(this, 'Cluster', {
      vpc,
      defaultCloudMapNamespace: { name: 'logbook.internal', useForServiceConnect: true },
    });

    const arm = isArmInstanceType(config.instanceType);
    const instanceRole = new iam.Role(this, 'InstanceRole', {
      assumedBy: new iam.ServicePrincipal('ec2.amazonaws.com'),
      managedPolicies: [iam.ManagedPolicy.fromAwsManagedPolicyName('AmazonSSMManagedInstanceCore')],
    });
    const launchTemplate = new ec2.LaunchTemplate(this, 'InstanceTemplate', {
      instanceType: new ec2.InstanceType(config.instanceType),
      machineImage: ecs.EcsOptimizedImage.amazonLinux2023(arm ? ecs.AmiHardwareType.ARM : ecs.AmiHardwareType.STANDARD),
      userData: ec2.UserData.forLinux(),
      role: instanceRole,
      securityGroup: instanceSecurityGroup,
      requireImdsv2: true,
      // One hop: a container on the bridge network is a second hop, so it
      // cannot read the instance role's credentials from instance metadata.
      // Tasks get their own role from ECS instead.
      httpPutResponseHopLimit: 1,
      blockDevices: [
        {
          deviceName: '/dev/xvda',
          volume: ec2.BlockDeviceVolume.ebs(40, { encrypted: true, volumeType: ec2.EbsDeviceVolumeType.GP3 }),
        },
      ],
    });
    const instances = new autoscaling.AutoScalingGroup(this, 'Instances', {
      vpc,
      vpcSubnets: appSubnets,
      launchTemplate,
      minCapacity: config.minInstances,
      maxCapacity: config.maxInstances,
    });
    const capacityProvider = new ecs.AsgCapacityProvider(this, 'Capacity', {
      autoScalingGroup: instances,
      enableManagedTerminationProtection: false,
    });
    cluster.addAsgCapacityProvider(capacityProvider);
    const serviceConnectTask = (id: string, memoryMiB: number) =>
      new ecs.TaskDefinition(this, id, {
        compatibility: ecs.Compatibility.EC2,
        networkMode: ecs.NetworkMode.BRIDGE,
        memoryMiB: String(memoryMiB),
      });
    const capacityProviderStrategies = [{ capacityProvider: capacityProvider.capacityProviderName, weight: 1 }];

    const logGroup = new logs.LogGroup(this, 'Logs', {
      retention: logs.RetentionDays.THREE_MONTHS,
      removalPolicy: RemovalPolicy.RETAIN,
    });
    const logging = (streamPrefix: string) => ecs.LogDrivers.awsLogs({ logGroup, streamPrefix });
    const image = (name: string) =>
      ecs.ContainerImage.fromRegistry(`${config.imageRepository}/${name}:${config.imageTag}`);

    // ClamAV: uploads are refused while it is unreachable (malware scanning
    // is on by default), so it runs before anything accepts a file.
    const clamavTask = serviceConnectTask('ClamavTask', CLAMAV_TASK_MEMORY_MIB);
    clamavTask.addContainer('clamav', {
      image: ecs.ContainerImage.fromRegistry('clamav/clamav-debian:1.4.3'),
      memoryReservationMiB: 3072,
      portMappings: [{ containerPort: CLAMAV_PORT, name: 'clamav' }],
      environment: { CLAMD_CONF_StreamMaxLength: '60M' },
      logging: logging('clamav'),
      healthCheck: {
        command: ['CMD', 'clamdcheck.sh'],
        interval: Duration.seconds(60),
        timeout: Duration.seconds(10),
        retries: 3,
        startPeriod: Duration.seconds(300),
      },
    });
    const clamavService = new ecs.Ec2Service(this, 'ClamavService', {
      cluster,
      taskDefinition: clamavTask,
      desiredCount: 1,
      capacityProviderStrategies,
      minHealthyPercent: 100,
      maxHealthyPercent: 200,
      circuitBreaker: { rollback: true },
      serviceConnectConfiguration: {
        services: [{ portMappingName: 'clamav', dnsName: 'clamav', port: CLAMAV_PORT }],
      },
    });

    // Backend
    const backendTask = serviceConnectTask('BackendTask', BACKEND_TASK_MEMORY_MIB);
    filesBucket.grantReadWrite(backendTask.taskRole);
    fileSystem.grant(backendTask.taskRole, 'elasticfilesystem:ClientMount', 'elasticfilesystem:ClientWrite');
    const efsVolume = (name: string, accessPointId: string): ecs.Volume => ({
      name,
      efsVolumeConfiguration: {
        fileSystemId: fileSystem.fileSystemId,
        transitEncryption: 'ENABLED',
        authorizationConfig: { accessPointId, iam: 'ENABLED' },
      },
    });
    backendTask.addVolume(efsVolume('uploads', uploadsAccessPoint.accessPointId));
    backendTask.addVolume(efsVolume('audit-archives', auditAccessPoint.accessPointId));
    // A Docker volume that lives as long as the task: the init container
    // writes the RDS bundle and the backend reads it.
    backendTask.addVolume({ name: 'rds-ca' });

    const rdsCa = backendTask.addContainer('rds-ca', {
      image: image('the-logbook-backend'),
      essential: false,
      memoryReservationMiB: 64,
      // root only to write into the fresh volume; the backend reads it as appuser.
      user: '0',
      command: [
        'python',
        '-c',
        [
          'import os, urllib.request',
          `urllib.request.urlretrieve(${JSON.stringify(RDS_CA_URL)}, ${JSON.stringify(RDS_CA_FILE)})`,
          `os.chmod(${JSON.stringify(RDS_CA_FILE)}, 0o644)`,
        ].join('; '),
      ],
      logging: logging('rds-ca'),
    });
    rdsCa.addMountPoints({ sourceVolume: 'rds-ca', containerPath: RDS_CA_DIR, readOnly: false });

    const backend = backendTask.addContainer('backend', {
      image: image('the-logbook-backend'),
      memoryReservationMiB: 1536,
      portMappings: [{ containerPort: BACKEND_PORT, name: 'backend' }],
      logging: logging('backend'),
      environment: {
        ENVIRONMENT: 'production',
        DEBUG: 'false',
        ENABLE_DOCS: 'false',
        SECURITY_ENFORCE_HTTPS: 'true',
        SECURITY_REQUIRE_TLS: 'true',
        FRONTEND_URL: origin,
        // nginx sits behind the load balancer on plain HTTP and forwards its
        // own scheme, so a callback derived from the request would read
        // http://. These must match what the provider has registered.
        GOOGLE_CALENDAR_REDIRECT_URI: `${origin}/api/v1/integrations/google-calendar/oauth/callback`,
        MICROSOFT_CALENDAR_REDIRECT_URI: `${origin}/api/v1/integrations/outlook/oauth/callback`,
        SALESFORCE_OAUTH_REDIRECT_URI: `${origin}/api/v1/integrations/salesforce/oauth/callback`,
        ALLOWED_ORIGINS: origin,
        // The Host allowlist is otherwise derived from ALLOWED_ORIGINS, which
        // must not name the public website (it shares no origin with the app).
        TRUSTED_HOSTS: [
          config.domainName,
          ...(config.publicSiteDomainName !== undefined ? [config.publicSiteDomainName] : []),
        ].join(','),
        // Requests arrive from the frontend's nginx through the Service
        // Connect proxy: loopback, the Docker bridge, or the VPC.
        TRUSTED_PROXY_IPS: ['127.0.0.1', '172.16.0.0/12', vpc.vpcCidrBlock].join(','),
        DB_HOST: database.dbInstanceEndpointAddress,
        DB_PORT: database.dbInstanceEndpointPort,
        DB_NAME,
        DB_SSL: 'true',
        DB_SSL_CA: RDS_CA_FILE,
        REDIS_HOST: cache.attrPrimaryEndPointAddress,
        REDIS_PORT: String(REDIS_PORT),
        REDIS_SSL: 'true',
        REDIS_SSL_CA: SYSTEM_CA_FILE,
        CLAMAV_ENABLED: 'true',
        CLAMAV_HOST: 'clamav',
        CLAMAV_PORT: String(CLAMAV_PORT),
        AUDIT_ARCHIVE_DIR: '/app/audit_archives',
        AWS_REGION: this.region,
        // Lets the department's File Storage settings use this bucket with
        // the task role and no access key (backend S3_ROLE_BUCKETS).
        S3_ROLE_BUCKETS: filesBucket.bucketName,
      },
      secrets: {
        DB_USER: ecs.Secret.fromSecretsManager(databaseSecret, 'username'),
        DB_PASSWORD: ecs.Secret.fromSecretsManager(databaseSecret, 'password'),
        REDIS_PASSWORD: ecs.Secret.fromSecretsManager(redisAuthToken),
        SECRET_KEY: ecs.Secret.fromSecretsManager(secretKey),
        ENCRYPTION_KEY: ecs.Secret.fromSecretsManager(encryptionKey),
        ENCRYPTION_SALT: ecs.Secret.fromSecretsManager(encryptionSalt),
        VOTE_SIGNING_KEY: ecs.Secret.fromSecretsManager(voteSigningKey),
        AUDIT_LOG_SIGNING_KEY: ecs.Secret.fromSecretsManager(auditLogSigningKey),
      },
      healthCheck: {
        command: [
          'CMD',
          'python',
          '-c',
          "import requests; r = requests.get('http://localhost:3001/health', timeout=5); exit(0 if r.status_code == 200 else 1)",
        ],
        interval: Duration.seconds(30),
        timeout: Duration.seconds(10),
        retries: 3,
        startPeriod: Duration.seconds(300),
      },
    });
    backend.addMountPoints(
      { sourceVolume: 'uploads', containerPath: '/app/uploads', readOnly: false },
      { sourceVolume: 'audit-archives', containerPath: '/app/audit_archives', readOnly: false },
      { sourceVolume: 'rds-ca', containerPath: RDS_CA_DIR, readOnly: true }
    );
    backend.addContainerDependencies({ container: rdsCa, condition: ecs.ContainerDependencyCondition.SUCCESS });

    const backendService = new ecs.Ec2Service(this, 'BackendService', {
      cluster,
      taskDefinition: backendTask,
      desiredCount: config.backendTasks,
      capacityProviderStrategies,
      minHealthyPercent: 100,
      maxHealthyPercent: 200,
      circuitBreaker: { rollback: true },
      serviceConnectConfiguration: {
        services: [{ portMappingName: 'backend', dnsName: 'backend', port: BACKEND_PORT }],
      },
    });
    // A Service Connect client sees only the endpoints that existed when its
    // tasks started, so ClamAV must be published before the backend deploys
    // or uploads are refused until the backend is redeployed.
    backendService.node.addDependency(clamavService);

    // Frontend: nginx serving the app and proxying /api to backend:3001,
    // the name Service Connect publishes above.
    const frontendTask = serviceConnectTask('FrontendTask', FRONTEND_TASK_MEMORY_MIB);
    frontendTask.addContainer('frontend', {
      image: image('the-logbook-frontend'),
      memoryReservationMiB: 256,
      portMappings: [
        { containerPort: FRONTEND_PORT, name: 'frontend' },
        // The department's public website, a separate nginx listener.
        ...(config.publicSiteDomainName !== undefined
          ? [{ containerPort: PUBLIC_SITE_PORT, name: 'public-site' }]
          : []),
      ],
      logging: logging('frontend'),
      healthCheck: {
        command: ['CMD-SHELL', 'wget --quiet --tries=1 --spider http://127.0.0.1/ || exit 1'],
        interval: Duration.seconds(30),
        timeout: Duration.seconds(5),
        retries: 3,
        startPeriod: Duration.seconds(30),
      },
    });
    const frontendService = new ecs.Ec2Service(this, 'FrontendService', {
      cluster,
      taskDefinition: frontendTask,
      desiredCount: config.frontendTasks,
      capacityProviderStrategies,
      minHealthyPercent: 100,
      maxHealthyPercent: 200,
      circuitBreaker: { rollback: true },
      // Client only: it calls the backend and publishes nothing itself.
      serviceConnectConfiguration: {},
    });
    frontendService.node.addDependency(backendService);

    // ------------------------------------------------------------------
    // Edge
    // ------------------------------------------------------------------
    const zone =
      config.hostedZoneId !== undefined && config.hostedZoneName !== undefined
        ? route53.HostedZone.fromHostedZoneAttributes(this, 'Zone', {
            hostedZoneId: config.hostedZoneId,
            zoneName: config.hostedZoneName,
          })
        : undefined;
    const certificate =
      config.certificateArn !== undefined
        ? acm.Certificate.fromCertificateArn(this, 'Certificate', config.certificateArn)
        : new acm.Certificate(this, 'Certificate', {
            domainName: config.domainName,
            subjectAlternativeNames:
              config.publicSiteDomainName !== undefined ? [config.publicSiteDomainName] : undefined,
            // Without a hosted zone the deploy waits until the validation
            // record ACM asks for is added to the domain's DNS by hand.
            validation: acm.CertificateValidation.fromDns(zone),
          });

    const loadBalancer = new elbv2.ApplicationLoadBalancer(this, 'LoadBalancer', {
      vpc,
      internetFacing: true,
      vpcSubnets: { subnetType: ec2.SubnetType.PUBLIC },
      securityGroup: albSecurityGroup,
      dropInvalidHeaderFields: true,
      // Large uploads (up to the backend's 60 MB limit) on slow links.
      idleTimeout: Duration.seconds(120),
    });
    loadBalancer.addListener('Http', {
      port: 80,
      open: false,
      defaultAction: elbv2.ListenerAction.redirect({ protocol: 'HTTPS', port: '443', permanent: true }),
    });
    const https = loadBalancer.addListener('Https', {
      port: 443,
      open: false,
      certificates: [certificate],
      sslPolicy: elbv2.SslPolicy.RECOMMENDED_TLS,
    });
    const frontendTargets = https.addTargets('Frontend', {
      port: FRONTEND_PORT,
      protocol: elbv2.ApplicationProtocol.HTTP,
      targets: [frontendService.loadBalancerTarget({ containerName: 'frontend', containerPort: FRONTEND_PORT })],
      healthCheck: { path: '/', healthyHttpCodes: '200', interval: Duration.seconds(30) },
      deregistrationDelay: Duration.seconds(30),
    });

    if (config.publicSiteDomainName !== undefined) {
      https.addTargets('PublicSite', {
        priority: 10,
        conditions: [elbv2.ListenerCondition.hostHeaders([config.publicSiteDomainName])],
        port: PUBLIC_SITE_PORT,
        protocol: elbv2.ApplicationProtocol.HTTP,
        targets: [frontendService.loadBalancerTarget({ containerName: 'frontend', containerPort: PUBLIC_SITE_PORT })],
        // The probe carries the target's private IP as its Host, which the
        // backend's Host allowlist answers with 400, and every path is 404
        // until the department publishes its website. Either answer means
        // nginx reached a running backend; nginx itself answers 502 to 504
        // when it cannot. The listener has no path of its own to probe.
        healthCheck: { path: '/', healthyHttpCodes: '200,400,404', interval: Duration.seconds(30) },
        deregistrationDelay: Duration.seconds(30),
      });
    }

    if (zone !== undefined) {
      new route53.ARecord(this, 'AliasRecord', {
        zone,
        recordName: config.domainName,
        target: route53.RecordTarget.fromAlias(new route53Targets.LoadBalancerTarget(loadBalancer)),
      });
      if (config.publicSiteDomainName !== undefined) {
        new route53.ARecord(this, 'PublicSiteAliasRecord', {
          zone,
          recordName: config.publicSiteDomainName,
          target: route53.RecordTarget.fromAlias(new route53Targets.LoadBalancerTarget(loadBalancer)),
        });
      }
    }

    // ------------------------------------------------------------------
    // Alarms
    // ------------------------------------------------------------------
    const alarmTopic = new sns.Topic(this, 'Alarms', { displayName: 'The Logbook alarms' });
    if (config.alarmEmail !== undefined) {
      alarmTopic.addSubscription(new snsSubscriptions.EmailSubscription(config.alarmEmail));
    }
    const notify = new cloudwatchActions.SnsAction(alarmTopic);
    const alarms: cloudwatch.Alarm[] = [
      new cloudwatch.Alarm(this, 'UnhealthyFrontend', {
        alarmDescription: 'A frontend task is failing its load balancer health check.',
        metric: frontendTargets.metrics.unhealthyHostCount({ period: Duration.minutes(1) }),
        threshold: 1,
        evaluationPeriods: 5,
        comparisonOperator: cloudwatch.ComparisonOperator.GREATER_THAN_OR_EQUAL_TO_THRESHOLD,
        treatMissingData: cloudwatch.TreatMissingData.NOT_BREACHING,
      }),
      new cloudwatch.Alarm(this, 'ServerErrors', {
        alarmDescription: 'The app answered with more than 10 server errors in 5 minutes.',
        metric: frontendTargets.metrics.httpCodeTarget(elbv2.HttpCodeTarget.TARGET_5XX_COUNT, {
          period: Duration.minutes(5),
          statistic: 'Sum',
        }),
        threshold: 10,
        evaluationPeriods: 1,
        comparisonOperator: cloudwatch.ComparisonOperator.GREATER_THAN_THRESHOLD,
        treatMissingData: cloudwatch.TreatMissingData.NOT_BREACHING,
      }),
      new cloudwatch.Alarm(this, 'DatabaseStorageLow', {
        alarmDescription: 'The database has less than 5 GiB of free storage.',
        metric: database.metricFreeStorageSpace({ period: Duration.minutes(5) }),
        threshold: 5 * 1024 ** 3,
        evaluationPeriods: 1,
        comparisonOperator: cloudwatch.ComparisonOperator.LESS_THAN_THRESHOLD,
      }),
      new cloudwatch.Alarm(this, 'DatabaseCpuHigh', {
        alarmDescription: 'Database CPU has been above 80% for 15 minutes.',
        metric: database.metricCPUUtilization({ period: Duration.minutes(5) }),
        threshold: 80,
        evaluationPeriods: 3,
        comparisonOperator: cloudwatch.ComparisonOperator.GREATER_THAN_THRESHOLD,
      }),
    ];
    for (const alarm of alarms) alarm.addAlarmAction(notify);

    // ------------------------------------------------------------------
    // Outputs. Names, never secret values.
    // ------------------------------------------------------------------
    new CfnOutput(this, 'Url', { value: origin });
    new CfnOutput(this, 'LoadBalancerDnsName', {
      value: loadBalancer.loadBalancerDnsName,
      description: 'Point the domain here (CNAME or alias) when no hosted zone was given.',
    });
    new CfnOutput(this, 'FilesBucketName', {
      value: filesBucket.bucketName,
      description: 'Enter in File Storage settings with both key fields blank.',
    });
    new CfnOutput(this, 'EncryptionKeySecretArn', {
      value: encryptionKey.secretArn,
      description: 'Copy this secret somewhere outside AWS: losing it loses every encrypted file.',
    });
    new CfnOutput(this, 'DatabaseInstanceIdentifier', {
      value: database.instanceIdentifier,
      description: 'For the snapshot taken before an upgrade.',
    });
    new CfnOutput(this, 'LogGroupName', { value: logGroup.logGroupName });
    new CfnOutput(this, 'AlarmTopicArn', { value: alarmTopic.topicArn });
  }
}
