# The Logbook on AWS: ECS on EC2

The recommended way to run The Logbook on Amazon Web Services _(owner
decisions, 2026-12-19 to 2026-12-21)_. An AWS CDK app in
[`infrastructure/aws/`](../../infrastructure/aws/) builds the whole
installation in one CloudFormation stack, and upgrades it by changing one
value. To run the Docker Compose stack on a single EC2 instance instead, see the
[EC2 guide](aws.md).

## What it builds

| Part            | AWS service                                           | Notes                                                                                                   |
| --------------- | ----------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| Network         | VPC across two Availability Zones                     | Public subnets for the load balancer, private ones for the servers, isolated ones for the data services |
| Entry point     | Application Load Balancer and an ACM certificate      | HTTPS only; HTTP redirects                                                                              |
| Servers         | ECS cluster on an EC2 Auto Scaling group              | Graviton `t4g.large` by default, 1 to 3 instances                                                       |
| App             | Three ECS services: frontend, backend, ClamAV         | Joined by ECS Service Connect                                                                           |
| Database        | RDS for MySQL 8.0                                     | Encrypted, TLS required, automated backups, deletion protection                                         |
| Cache           | ElastiCache for Redis 7.1                             | TLS and an AUTH token                                                                                   |
| Uploaded files  | EFS, plus an S3 bucket the department can switch to   | EFS is backed up by AWS Backup; the bucket is versioned                                                 |
| Secrets         | Secrets Manager                                       | Generated on the first deploy, never written into the template                                          |
| Logs and alarms | CloudWatch Logs, four CloudWatch alarms, an SNS topic | Optional email subscription                                                                             |

It does not build email sending (use the department's SMTP service, or set up
Amazon SES yourself), Elasticsearch, MinIO or Mailhog.

### What bills around the clock

The NAT gateway, the load balancer, the EC2 instances, the RDS instance and its
storage, the ElastiCache node, EFS storage, Secrets Manager secrets, CloudWatch
logs and backup storage. Price them for your Region in the
[AWS Pricing Calculator](https://calculator.aws/) before deploying. The
defaults suit a pilot: one NAT gateway, one instance, a single-AZ database and
cache.

## Before you start

- **An AWS account** and credentials for it in your shell (`aws configure`, an
  SSO profile, or environment variables). The CDK deploys with whatever
  account and Region those credentials name.
- **Node.js 22 or later** and a clone of this repository.
- **A domain name** the department controls, such as
  `logbook.example-fire.org`. If its DNS is in Route 53, note the hosted zone
  ID and zone name: the certificate then validates itself and the DNS record is
  created for you.
- **A published release**, such as `1.0.0-rc.2`. The stack pulls
  `ghcr.io/thegspiro/the-logbook-backend` and `-frontend` at that tag. It never
  uses `latest`.

**New AWS accounts organized into projects** work in one Region, chosen by AWS
(see [the EC2 guide](aws.md#new-aws-accounts-one-region-per-project)). Deploy
with credentials for that Region, and check that your plan includes ECS, RDS,
ElastiCache and EFS before you start.

## First deploy

From the repository root:

```bash
npm ci
cd infrastructure/aws

# Once per account and Region: creates the bucket and roles CDK deploys with.
npx cdk bootstrap

# With Route 53 hosting the domain's zone:
npm run deploy -- \
  -c domainName=logbook.example-fire.org \
  -c imageTag=1.0.0-rc.2 \
  -c ingressCidrs=203.0.113.7/32 \
  -c hostedZoneId=Z0123456789ABCDEFGHIJ \
  -c hostedZoneName=example-fire.org \
  -c alarmEmail=it@example-fire.org
```

**`ingressCidrs` is your own address on the first deploy**, not the whole
internet. Until onboarding has created the first System Owner, whoever reaches
the setup wizard first can claim the installation, so the load balancer admits
only the ranges named here (comma-separated IPv4 CIDRs). Find your address
with any "what is my IP" page and add `/32`.

**Without a Route 53 zone**, leave out `hostedZoneId` and `hostedZoneName`.
The deploy then pauses at the certificate: open **Certificate Manager** in the
console, copy the CNAME record it asks for into your DNS, and the deploy
continues once ACM sees it. When the stack finishes, point the domain at the
`LoadBalancerDnsName` output with a CNAME (or an alias record). With an
existing ACM certificate in the same Region, pass `-c certificateArn=…`
instead.

The first deploy takes 20 to 40 minutes, most of it the database. The backend
then needs several minutes on first start to create the schema, and ClamAV
needs a few minutes to download its signatures; uploads are refused until it
answers.

When it finishes, open the `Url` output and complete onboarding as on any
installation. **Then open the site to members** by deploying again with every
other value unchanged and `-c ingressCidrs=0.0.0.0/0` (or the department's
own ranges, if members only ever connect from known networks).

### Do these straight after

1. **Copy the encryption key out of AWS.** Losing `ENCRYPTION_KEY` makes every
   encrypted file and field unreadable, and onboarding asks you to confirm
   that a copy is kept apart from the data. The `EncryptionKeySecretArn`
   output names the secret:

   ```bash
   aws secretsmanager get-secret-value --secret-id <EncryptionKeySecretArn> \
     --query SecretString --output text
   ```

   Store it in the department's password manager or safe, not in AWS.

2. **Confirm the alarm email** if you gave `alarmEmail`: SNS sends a
   confirmation link, and nothing is delivered until it is clicked.

3. **Optional: keep files in S3.** Uploads go to EFS by default. To use the
   stack's bucket instead, open **Settings → File Storage**, choose Amazon S3,
   enter the `FilesBucketName` output and the Region, **leave both key fields
   blank**, then **Test and switch to S3**. The backend reaches the bucket
   through its own IAM role, so no access key exists anywhere. Files already
   uploaded move with the migration command described in
   [File Storage Hardening](../FILE_STORAGE_HARDENING.md).

## Options

Pass each with `-c name=value`.

| Option                  | Default             | Meaning                                                                 |
| ----------------------- | ------------------- | ----------------------------------------------------------------------- |
| `domainName`            | (required)          | The address members use                                                 |
| `imageTag`              | (required)          | The release to run, such as `1.0.0-rc.2`                                |
| `hostedZoneId`          | none                | Route 53 zone for the domain, given with `hostedZoneName`               |
| `hostedZoneName`        | none                | That zone's name, such as `example-fire.org`                            |
| `ingressCidrs`          | (required)          | Addresses allowed to reach the site; your own until onboarding is done  |
| `certificateArn`        | none                | An existing ACM certificate to use instead of requesting one            |
| `publicSiteDomainName`  | none                | The public website's address, sent to its own listener (see below)      |
| `alarmEmail`            | none                | Where alarm notifications go                                            |
| `stackName`             | `TheLogbook`        | The CloudFormation stack's name                                         |
| `instanceType`          | `t4g.large`         | EC2 type; a Graviton (`…g`) type runs the arm64 images, any other amd64 |
| `minInstances`          | `1`                 | Fewest EC2 instances                                                    |
| `maxInstances`          | `3`                 | Most EC2 instances, at least 2 so an upgrade has room to roll           |
| `natGateways`           | `1`                 | `2` keeps outbound access if one Availability Zone fails                |
| `dbInstanceType`        | `t4g.medium`        | RDS class without the `db.` prefix                                      |
| `dbMultiAz`             | `false`             | `true` adds a standby database and a second Redis node with failover    |
| `dbAllocatedStorageGiB` | `50`                | Database storage; grows on its own up to twice this                     |
| `dbBackupRetentionDays` | `14`                | RDS automated backups, 1 to 35 days                                     |
| `cacheNodeType`         | `cache.t4g.micro`   | ElastiCache node type                                                   |
| `backendTasks`          | `1`                 | Backend tasks                                                           |
| `frontendTasks`         | `1`                 | Frontend tasks                                                          |
| `imageRepository`       | `ghcr.io/thegspiro` | Where the release images are pulled from                                |

**The public website.** A department that publishes its community website
(see [the public website guide](../PUBLIC_WEBSITE.md)) gives it its own
hostname with `-c publicSiteDomainName=www.example-fire.org`. The load
balancer then sends that hostname to the frontend's separate website
listener, a requested certificate covers it, and with a hosted zone its DNS
record is created too. An existing certificate passed as `certificateArn`
must already cover both names. It must differ from `domainName`: the website
and the members' application never share an origin.

Use the same values on every later deploy: a value left out falls back to its
default, which can resize or replace a resource. Keeping them in a
`cdk.context.json` beside `cdk.json` (ignored by git) saves retyping them.

## Upgrading

1. Read the new release's notes and [Upgrading](../UPGRADING.md). Some
   migrations cannot be reversed.
2. Take a database snapshot, named so you can find it:

   ```bash
   aws rds create-db-snapshot \
     --db-instance-identifier <DatabaseInstanceIdentifier> \
     --db-snapshot-identifier logbook-before-1-0-0
   ```

3. Deploy with the new tag and the same other options:

   ```bash
   npm run deploy -- -c imageTag=1.0.0 -c domainName=… # and the rest
   ```

ECS starts the new tasks before stopping the old ones, and rolls back on its
own if the new backend never becomes healthy. The backend migrates the
database when it starts, holding a lock so that two tasks never migrate at
once. A rollback restarts the old release's image, not the old schema: if the
new release migrated and then failed, restore the snapshot from step 2.

## Backups and restore

- **Database:** RDS automated backups for `dbBackupRetentionDays`, restorable
  to any second in that window, plus the snapshots you take. Deleting the
  stack leaves a final snapshot.
- **Uploaded files on EFS:** daily AWS Backup recovery points, kept 35 days.
- **Files in S3:** versioning keeps a replaced or deleted file for 90 days.
- **Secrets:** kept in Secrets Manager. The encryption key also needs the
  copy outside AWS from [Do these straight after](#do-these-straight-after).

This replaces the backup sidecar the Docker installations run, and does not do
everything it does. There is **no automatic restore drill**: test a restore
yourself at least once a quarter, by restoring a snapshot to a new RDS instance
and checking that it opens. See [Backup](../BACKUP.md) for what the sidecar
covers.

## Logs and access

Every container logs to the `LogGroupName` output's log group, kept three
months. The EC2 instances have no SSH key and nothing on them is reachable from the
internet; use **Session Manager** in the console when you need a shell on
one.

## Removing it

```bash
npx cdk destroy
```

The database has deletion protection, so first turn it off in the RDS console.
Then `cdk destroy` removes the servers, load balancer and network, and
**keeps** the final database snapshot, the S3 bucket, the EFS file system, the
secrets and the log group, so a mistaken command cannot erase a department's
records. Delete those by hand, deliberately, when you are sure.

## Limitations

- One Region. Nothing is replicated to another.
- ClamAV is pulled from Docker Hub (`clamav/clamav-debian`), as the Docker
  installations do. A pull refused by Docker Hub's rate limit delays that task
  until a retry succeeds.
- The backend reaches the S3 bucket through its role only from a release that
  includes the `S3_ROLE_BUCKETS` setting. On an older one, enter an access key
  in File Storage settings as before.
