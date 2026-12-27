# The Logbook - AWS Deployment Guide

Deploy The Logbook on Amazon Web Services using EC2, or with managed RDS and ElastiCache for production environments.

## Overview

| Method                                   | Cost        | Best For                                         |
| ---------------------------------------- | ----------- | ------------------------------------------------ |
| **EC2 + Docker Compose** (Simple)        | ~$15-40/mo  | Small teams, testing, self-contained             |
| **EC2 + RDS + ElastiCache** (Production) | ~$50-100/mo | Production, automated backups, high availability |

Both methods run the Docker Compose stack on an EC2 instance. **The
recommended AWS deployment is now ECS on EC2**, built by the CDK app in
`infrastructure/aws/` with RDS, ElastiCache, EFS and S3: see
[The Logbook on AWS: ECS on EC2](aws-ecs.md) _(2026-12-21)_. Fargate and EKS
are still not supported targets.

### New AWS Accounts: One Region per Project

An account created through AWS's newer sign-up ("Sign up for AWS (new)") is
organized into **projects**, and each project works in a single Region that AWS
chooses from the country of the contact address — **US East (Ohio),
`us-east-2`, for a United States address**. The console has no Region selector,
and changing the address later does not move the project. You can see the
Region in AWS Settings (`https://settings.aws.com`) under the project's
**Additional info**. See
[AWS Regions for your projects](https://docs.aws.amazon.com/accounts/latest/reference/project-regions.html).

What that means for this guide:

- **Use the Region you were given.** The examples below say `us-east-1`;
  substitute your project's Region wherever one appears (the S3 `AWS_REGION`,
  an RDS or ElastiCache endpoint). Nothing in The Logbook depends on which
  Region it is.
- **You can set a hard monthly spend limit** for the project in AWS Settings →
  **Billing** (a paid plan is required). Reaching it pauses the project and
  stops its resources — the site goes offline until the limit is raised; data
  is kept. Leave headroom above the costs in the table above.
- **"Activate advanced features" cannot be undone.** It brings back the Region
  selector, and it removes spend limits for good. Do not activate it only to
  change Region.

A classic account (root user, Region selector at the top right) is unaffected:
choose the Region nearest your members before launching anything, because
instances, key pairs, security groups and Elastic IPs all belong to the Region
they were created in.

---

## Method 1: EC2 with Docker Compose (Simple)

Everything runs on a single EC2 instance — the application, database, and Redis cache.

### Step 1: Launch an EC2 Instance

1. Open the [EC2 Console](https://console.aws.amazon.com/ec2/)
2. Click **Launch Instance**
3. Configure:

| Setting           | Value                     | Notes                   |
| ----------------- | ------------------------- | ----------------------- |
| **Name**          | `the-logbook`             |                         |
| **AMI**           | Ubuntu Server 24.04 LTS   | Or Amazon Linux 2023    |
| **Instance type** | `t3.medium` (4 GB)        | See sizing table below  |
| **Key pair**      | Create or select existing | Required for SSH access |
| **Storage**       | 30 GB gp3 minimum         | 50 GB recommended       |

> **Pick the plain Ubuntu image.** The one you want is named exactly
> **"Ubuntu Server 24.04 LTS (HVM), SSD Volume Type"**, published by Canonical.
> Searching the AMI catalog for an Ubuntu release can return only
> **"… with SQL Server 2022 Standard"**, which bills a Microsoft SQL Server
> license by the hour and opens port 1433 (MSSQL) to the internet in the
> suggested security group. The Logbook runs MySQL in a container and needs
> neither.

> **Encrypt the volume.** Under **Configure storage → Advanced**, set
> **Encrypted** to yes with the default `aws/ebs` key. The disk will hold the
> database, the uploads and the local backup archives, and encryption cannot
> be switched on for a volume after it is created.

4. **Network settings** — Create or select a security group with these rules:

| Type  | Port | Source    | Purpose                         |
| ----- | ---- | --------- | ------------------------------- |
| SSH   | 22   | Your IP   | Administration                  |
| HTTP  | 80   | 0.0.0.0/0 | Web access (redirects to HTTPS) |
| HTTPS | 443  | 0.0.0.0/0 | Secure web access               |

> **Note**: Do NOT open ports 3000, 3001, 3306, or 6379 to the public. Use a reverse proxy (Nginx) on ports 80/443 instead.

> **SSH from "My IP"** pins the rule to the address you have at that moment.
> If SSH later times out from another network, or after your provider changes
> your address, update the rule's source in the security group.

5. **After the instance is running, give it an Elastic IP** — see
   [Elastic IP](#elastic-ip-recommended) below. Do this now, not later: the
   DNS record in Step 5 and the certificate both point at this address, and the
   address an instance is launched with changes when it is stopped and started.

### Recommended Instance Types

| Instance    | vCPUs | RAM  | Profile    | Monthly Cost (approx.) |
| ----------- | ----- | ---- | ---------- | ---------------------- |
| `t3.micro`  | 2     | 1 GB | not enough | ~$8                    |
| `t3.small`  | 2     | 2 GB | not enough | ~$15                   |
| `t3.medium` | 2     | 4 GB | standard   | ~$30                   |
| `t3.large`  | 2     | 8 GB | full       | ~$60                   |

> **Under 4 GB is not enough.** The low-memory override shrinks the application
> to about 1 GB, but ClamAV alone uses 1.5–3 GB, so plan for at least 3 GB in
> total (see [Memory Profiles](../../wiki/Deployment-Docker.md#memory-profiles)).

> **Tip**: Use `t3.medium` for most fire department deployments. Enable **T3 Unlimited** if you expect occasional traffic spikes during incidents.

### Step 2: Connect and Install

```bash
# SSH into your instance
ssh -i your-key.pem ubuntu@YOUR-EC2-PUBLIC-IP

# Update the system
sudo apt update && sudo apt upgrade -y

# Install Docker
curl -fsSL https://get.docker.com | sh
sudo usermod -aG docker $USER

# Log out and back in so Docker group takes effect
exit
ssh -i your-key.pem ubuntu@YOUR-EC2-PUBLIC-IP

# Verify Docker
docker --version
docker compose version

# Verify the group change took effect. `docker --version` passes without it;
# this prints a header row, or "permission denied" if you have not logged out
# and back in
docker ps
```

If the login banner says `*** System restart required ***`, run `sudo reboot`
now, wait a minute and connect again. Nothing is running yet, so this is the
cheapest moment to finish the updates.

> **Connecting from Windows.** `ssh` is built into PowerShell. Give the key's
> full path in quotes, since a downloaded key usually sits in a folder with a
> space in its name:
>
> ```powershell
> ssh -i "$env:USERPROFILE\Downloads\your-key.pem" ubuntu@YOUR-EC2-PUBLIC-IP
> ```
>
> `Permission denied (publickey)` after a warning that the identity file is
> "not accessible" means the path is wrong, not that the key was rejected.

### Step 3: Deploy The Logbook

```bash
# /opt belongs to root, so create the directory and hand it to your user first;
# cloning straight into /opt fails with "Permission denied"
sudo mkdir -p /opt/the-logbook
sudo chown "$(id -un):$(id -gn)" /opt/the-logbook

# Clone the repository
git clone https://github.com/thegspiro/the-logbook.git /opt/the-logbook
cd /opt/the-logbook

# On a 4 GB instance, add swap before building: the frontend is built on the
# instance and the build can run out of memory. Skip this on 8 GB or more.
# The steps are chained so that /etc/fstab is written only once the swap is
# active: a second run stops at "Text file busy" and changes nothing
sudo fallocate -l 4G /swapfile && sudo chmod 600 /swapfile \
  && sudo mkswap /swapfile && sudo swapon /swapfile \
  && echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab

# Copy and configure environment. The file holds every secret below, so only
# your user may read it
cp .env.example .env
chmod 600 .env

# Generate secure keys
SECRET_KEY=$(openssl rand -hex 32)
ENCRYPTION_KEY=$(openssl rand -hex 32)
ENCRYPTION_SALT=$(openssl rand -hex 16)
DB_PASSWORD=$(openssl rand -base64 24 | tr -d "=+/" | cut -c1-20)
REDIS_PASSWORD=$(openssl rand -base64 24 | tr -d "=+/" | cut -c1-20)
MYSQL_ROOT_PASSWORD=$(openssl rand -base64 24 | tr -d "=+/" | cut -c1-20)

# Update .env with generated values
sed -i "s|^SECRET_KEY=.*|SECRET_KEY=${SECRET_KEY}|" .env
sed -i "s|^ENCRYPTION_KEY=.*|ENCRYPTION_KEY=${ENCRYPTION_KEY}|" .env
sed -i "s|^ENCRYPTION_SALT=.*|ENCRYPTION_SALT=${ENCRYPTION_SALT}|" .env
sed -i "s|^DB_PASSWORD=.*|DB_PASSWORD=${DB_PASSWORD}|" .env
sed -i "s|^REDIS_PASSWORD=.*|REDIS_PASSWORD=${REDIS_PASSWORD}|" .env
sed -i "s|^MYSQL_ROOT_PASSWORD=.*|MYSQL_ROOT_PASSWORD=${MYSQL_ROOT_PASSWORD}|" .env

# Set ALLOWED_ORIGINS (use your domain or EC2 public IP)
# For domain:
sed -i "s|^ALLOWED_ORIGINS=.*|ALLOWED_ORIGINS=https://logbook.yourdomain.com|" .env
# Or for IP access:
# sed -i "s|^ALLOWED_ORIGINS=.*|ALLOWED_ORIGINS=http://YOUR-EC2-PUBLIC-IP|" .env

# Set FRONTEND_URL to the same public address — every link in outgoing
# email is built from it, and the default points at localhost
sed -i "s|^FRONTEND_URL=.*|FRONTEND_URL=https://logbook.yourdomain.com|" .env

# Set production mode
sed -i "s|^ENVIRONMENT=.*|ENVIRONMENT=production|" .env
sed -i "s|^DEBUG=.*|DEBUG=false|" .env

# The bundled MySQL and Redis containers speak plaintext on the stack's private
# Docker network. Production refuses to start without TLS to both unless this
# is recorded (see the note below; Method 2 uses TLS instead)
echo "SECURITY_REQUIRE_TLS=false" >> .env

# Pin the production override, so every later `docker compose ...` command
# (ps, logs, up after an update) applies it without the -f flags
echo "COMPOSE_FILE=docker-compose.yml:docker-compose.prod.yml" >> .env

# Start the application (production override layered on the base file).
# The first run builds the images, which takes 10-25 minutes on a t3.medium
docker compose -f docker-compose.yml -f docker-compose.prod.yml up -d

# Verify all containers are running and healthy (allow a few minutes on the
# first start for ClamAV's signatures and the database migrations)
docker compose ps
```

> **Run the key-generation lines once, and save the keys before going on.**
> Running them again after the first start replaces the database passwords and
> the encryption keys in `.env` while the database still holds the old ones.
> Copy `SECRET_KEY`, `ENCRYPTION_KEY`, `ENCRYPTION_SALT`, `DB_PASSWORD`,
> `REDIS_PASSWORD` and `MYSQL_ROOT_PASSWORD` out of `.env` into a password
> manager now. Backups deliberately leave `.env` out, and without
> `ENCRYPTION_KEY` and `ENCRYPTION_SALT` a restored database and its uploads
> cannot be read — see "Secrets are NOT in the backup" in
> [BACKUP.md](../BACKUP.md).

> **Production hardening.** Step 3 set `ENVIRONMENT=production`, so you must layer
> the production override — the base `docker-compose.yml` alone is a development
> configuration (uvicorn `--reload`, backend port published, API docs enabled, no
> HTTPS enforcement) and skips the startup security gate. The override forces
> `ENVIRONMENT=production`, disables `--reload` and API docs, enforces HTTPS,
> requires DB/Redis TLS unless `SECURITY_REQUIRE_TLS=false` records that the
> bundled services run without it, and does not publish the backend port. Step 3
> pins `COMPOSE_FILE=docker-compose.yml:docker-compose.prod.yml` in `.env` so
> every later `docker compose ...` command stays hardened. In production the app
> **refuses to start** if required secrets are missing or weak, if `DEBUG` or API
> docs are enabled, or if HTTPS isn't enforced — TLS is terminated at the Nginx
> reverse proxy set up in the next step.

### Step 4: Set Up Nginx Reverse Proxy

```bash
sudo apt install -y nginx

sudo tee /etc/nginx/sites-available/logbook > /dev/null << 'EOF'
# Anonymous suggestion-box submissions and follow-ups, and ballot submissions,
# are never access-logged:
# a line holding the client IP and the exact second would identify the member.
map $request_uri $access_loggable {
    "~^/api/v1/suggestions/(boxes/[^/?]+/submissions(\?|$)|follow-up/)" 0;
    # Includes /ballot/vote and /ballot/vote/bulk for emailed links.
    "~^/api/v1/elections/[^/?]+/(ballot|vote(/bulk)?|proxy-vote)/?([?]|$)" 0;
    default 1;
}

server {
    listen 80;
    server_name logbook.yourdomain.com;

    access_log /var/log/nginx/access.log combined if=$access_loggable;

    # The backend's own ceiling (MAX_REQUEST_BODY_SIZE)
    client_max_body_size 60M;

    location / {
        proxy_pass http://localhost:3000;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection 'upgrade';
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_cache_bypass $http_upgrade;
    }

    # No separate /api/ block: the production override does not publish the
    # backend's port 3001, and the frontend container already forwards /api to
    # the backend over the stack's private network.
}
EOF

sudo ln -s /etc/nginx/sites-available/logbook /etc/nginx/sites-enabled/
sudo rm -f /etc/nginx/sites-enabled/default
sudo nginx -t && sudo systemctl reload nginx
```

### Step 5: Enable HTTPS with Let's Encrypt

First point the name at the instance. Where your domain's DNS is managed, add
an **A record** for the hostname (`logbook` for `logbook.yourdomain.com`) with
the instance's Elastic IP as its value. On Cloudflare, set the record to
**DNS only** (grey cloud) so the certificate request below reaches this server.
Then confirm it from the instance before asking for a certificate — Let's
Encrypt limits failed attempts:

```bash
# Prints the Elastic IP followed by the name. No output means the record is
# not published yet; a different address usually means it is still proxied
getent hosts logbook.yourdomain.com
```

```bash
sudo apt install -y certbot python3-certbot-nginx

# --redirect sends plain-HTTP visitors to HTTPS
sudo certbot --nginx -d logbook.yourdomain.com --redirect

# Verify auto-renewal
sudo certbot renew --dry-run
```

For quantum-resistant key exchange on this nginx — it depends on the host's
OpenSSL version — or on an AWS load balancer in front of it, see
[POST_QUANTUM_TLS.md](../POST_QUANTUM_TLS.md).

### Step 6: Access The Logbook

Open your browser: `https://logbook.yourdomain.com`

Complete the onboarding wizard to set up your organization.

> **Run the wizard straight away, and finish it in one sitting.** Its
> endpoints need no sign-in, because no account exists yet, so until setup is
> completed anyone who opens the address can start it — and a new
> certificate's hostname is published in public certificate-transparency
> logs. Only **Organization Setup** and **System Owner Creation** are
> required; every other step has a Skip and can be filled in later from
> Settings. Once onboarding is completed it cannot be run again. See
> [ONBOARDING.md](../../ONBOARDING.md).

---

## Method 2: EC2 + RDS + ElastiCache (Production)

Use AWS managed database and cache services for automated backups, high availability, and easier scaling.

### Step 1: Set Up Networking (VPC)

If you don't already have a VPC configured:

1. Use the **default VPC** (simplest), or
2. Create a new VPC with public and private subnets

Key networking requirements:

- EC2 instance in a **public subnet** (for web access)
- RDS and ElastiCache in **private subnets** (not publicly accessible)
- All three in the **same VPC** so they can communicate

### Step 2: Create an RDS MySQL Instance

1. Open the [RDS Console](https://console.aws.amazon.com/rds/)
2. Click **Create database**
3. Configure:

| Setting                  | Value                                                 |
| ------------------------ | ----------------------------------------------------- |
| **Engine**               | MySQL 8.0 (see the Extended Support note below)       |
| **Template**             | Free Tier (testing) or Production                     |
| **Instance**             | `db.t3.micro` (testing) or `db.t3.small` (production) |
| **Storage**              | 20 GB gp3, enable auto-scaling to 100 GB              |
| **Master username**      | `admin`                                               |
| **Master password**      | Generate a strong password                            |
| **Public access**        | No                                                    |
| **VPC security group**   | Create new — allow port 3306 from EC2 security group  |
| **Database name**        | `the_logbook`                                         |
| **DB parameter group**   | A custom group with the values below                  |
| **Backup retention**     | 7 days (recommended)                                  |
| **Encryption** (storage) | Enabled                                               |

> **RDS charges extra for MySQL 8.0.** RDS standard support for 8.0 ended on
> 31 July 2026, so an 8.0 instance runs under **RDS Extended Support**, which
> AWS bills per vCPU-hour on top of the instance price since 1 August 2026
> ([RDS for MySQL versions](https://docs.aws.amazon.com/AmazonRDS/latest/UserGuide/MySQL.Concepts.VersionMgmt.html)).
> This repository's CI and bundled stack run 8.0. MySQL 8.4 avoids the charge
> but is not tested here, so try it on a copy before relying on it.

The bundled MySQL container starts with these server settings (see `mysql:`
in `docker-compose.yml`). Give RDS the same ones through a custom DB parameter
group. Create the group **first** and choose it in the form above: the
database named there takes the server's character set and collation when RDS
creates it, and every table the app creates later takes the database's.

| Parameter              | Value                |
| ---------------------- | -------------------- |
| `character_set_server` | `utf8mb4`            |
| `collation_server`     | `utf8mb4_unicode_ci` |
| `max_allowed_packet`   | `268435456` (256 MB) |

Set `require_secure_transport` to `1` in the same group if you want RDS itself
to refuse an unencrypted connection; the app connects over TLS either way once
Step 5 is done.

> **Important**: Select the same VPC as your EC2 instance. RDS should NOT be publicly accessible.

### Step 3: Create an ElastiCache Redis Cluster

1. Open the [ElastiCache Console](https://console.aws.amazon.com/elasticache/)
2. Click **Create cluster** → **Redis OSS**
3. Configure:

| Setting                   | Value                                         |
| ------------------------- | --------------------------------------------- |
| **Name**                  | `logbook-redis`                               |
| **Cluster mode**          | Disabled                                      |
| **Node type**             | `cache.t3.micro`                              |
| **Replicas**              | 0 (testing) or 1 (production)                 |
| **Subnet group**          | Same VPC as EC2/RDS                           |
| **Security group**        | Allow port 6379 from EC2 security group       |
| **Encryption in transit** | Enabled                                       |
| **Access control**        | Redis AUTH, with a strong AUTH token you keep |

The app talks to a single Redis endpoint, so leave cluster mode disabled and
use the cluster's **primary endpoint**. The AUTH token becomes `REDIS_PASSWORD`
in Step 5: the stack refuses to start without one, and ElastiCache accepts an
AUTH token only with encryption in transit turned on.

### Step 4: Create Security Groups

You need three security groups in the same VPC:

**EC2 Security Group** (`logbook-ec2-sg`):

| Inbound | Port | Source    |
| ------- | ---- | --------- |
| SSH     | 22   | Your IP   |
| HTTP    | 80   | 0.0.0.0/0 |
| HTTPS   | 443  | 0.0.0.0/0 |

**RDS Security Group** (`logbook-rds-sg`):

| Inbound | Port | Source           |
| ------- | ---- | ---------------- |
| MySQL   | 3306 | `logbook-ec2-sg` |

**ElastiCache Security Group** (`logbook-redis-sg`):

| Inbound | Port | Source           |
| ------- | ---- | ---------------- |
| Redis   | 6379 | `logbook-ec2-sg` |

### Step 5: Launch EC2 and Deploy

Follow Method 1 Steps 1-2 to launch an EC2 instance and install Docker, and
clone the repository as in Step 3 — but do not start the stack from there.
Method 2 starts it with one more compose file,
`docker-compose.external-services.yml`, which:

- points the backend at the `DB_HOST`, `DB_PORT`, `REDIS_HOST` and
  `REDIS_PORT` you set in `.env`. There is no default: if any of the four is
  missing, `docker compose` stops with a message naming it;
- drops the backend's dependency on the bundled `mysql` and `redis`;
- keeps `mysql`, `redis` and the production `backup` sidecar from starting
  (see [Backups](#method-2-rds) for what replaces the sidecar).

Everything else — `docker-compose.prod.yml`'s hardening, the TLS settings, the
`clamav` malware scanner — works as it does in Method 1.

**Fetch the CA certificates.** The production stack refuses to start unless
both connections use TLS with a verified certificate, and both managed
services offer it. The backend reads CA files from `/etc/ssl/logbook`, which
is `./infrastructure/certs` on the host (or `SSL_CERTS_DIR`, if you set it):

```bash
cd /opt/the-logbook

# RDS: the global bundle covers every region
curl -fsSL -o infrastructure/certs/rds-global-bundle.pem \
  https://truststore.pki.rds.amazonaws.com/global/global-bundle.pem

# ElastiCache: its certificates are issued by Amazon and chain to the Amazon
# Trust Services roots
curl -fsSL -o infrastructure/certs/amazon-root-ca-1.pem \
  https://www.amazontrust.com/repository/AmazonRootCA1.pem
```

If the Redis connection later fails certificate verification, see which root
the endpoint presents with
`openssl s_client -connect <primary-endpoint>:6379 -showcerts </dev/null` and
put that root's PEM in the same directory instead.

**Configure `.env`:**

```bash
cp .env.example .env

# Generate application secrets (same as Method 1)
SECRET_KEY=$(openssl rand -hex 32)
ENCRYPTION_KEY=$(openssl rand -hex 32)
ENCRYPTION_SALT=$(openssl rand -hex 16)

sed -i "s|^SECRET_KEY=.*|SECRET_KEY=${SECRET_KEY}|" .env
sed -i "s|^ENCRYPTION_KEY=.*|ENCRYPTION_KEY=${ENCRYPTION_KEY}|" .env
sed -i "s|^ENCRYPTION_SALT=.*|ENCRYPTION_SALT=${ENCRYPTION_SALT}|" .env

# Point to RDS (replace with your actual RDS endpoint)
sed -i "s|^DB_HOST=.*|DB_HOST=your-rds-instance.xxxx.us-east-1.rds.amazonaws.com|" .env
sed -i "s|^DB_PORT=.*|DB_PORT=3306|" .env
sed -i "s|^DB_NAME=.*|DB_NAME=the_logbook|" .env
sed -i "s|^DB_USER=.*|DB_USER=admin|" .env
sed -i "s|^DB_PASSWORD=.*|DB_PASSWORD=your-rds-password|" .env

# Point to ElastiCache (replace with your primary endpoint and AUTH token)
sed -i "s|^REDIS_HOST=.*|REDIS_HOST=logbook-redis.xxxx.ng.0001.use1.cache.amazonaws.com|" .env
sed -i "s|^REDIS_PORT=.*|REDIS_PORT=6379|" .env
sed -i "s|^REDIS_PASSWORD=.*|REDIS_PASSWORD=your-elasticache-auth-token|" .env

# The bundled mysql service never starts with this override, but compose still
# reads its definition, which requires a value here. It is used for nothing.
sed -i "s|^MYSQL_ROOT_PASSWORD=.*|MYSQL_ROOT_PASSWORD=$(openssl rand -hex 24)|" .env

# Production settings
sed -i "s|^ENVIRONMENT=.*|ENVIRONMENT=production|" .env
sed -i "s|^DEBUG=.*|DEBUG=false|" .env
sed -i "s|^ALLOWED_ORIGINS=.*|ALLOWED_ORIGINS=https://logbook.yourdomain.com|" .env
sed -i "s|^FRONTEND_URL=.*|FRONTEND_URL=https://logbook.yourdomain.com|" .env

# TLS to RDS and ElastiCache, verified against the CAs fetched above
# (container paths, not host paths)
cat >> .env <<'EOF'
DB_SSL=true
DB_SSL_CA=/etc/ssl/logbook/rds-global-bundle.pem
REDIS_SSL=true
REDIS_SSL_CA=/etc/ssl/logbook/amazon-root-ca-1.pem
SECURITY_REQUIRE_TLS=true
COMPOSE_FILE=docker-compose.yml:docker-compose.prod.yml:docker-compose.external-services.yml
EOF
```

The `COMPOSE_FILE` line applies all three files to every later
`docker compose ...` command (`ps`, `logs`, `pull`, `up -d` after an update),
so none of them can quietly fall back to the bundled database. Its first start
spelled out:

```bash
docker compose -f docker-compose.yml -f docker-compose.prod.yml \
  -f docker-compose.external-services.yml up -d

# backend, frontend and clamav — no mysql, redis or backup
docker compose ps
```

To check which services a set of files will start before starting anything,
run `docker compose config --services`; with the three files above it prints
`backend`, `clamav` and `frontend`.

Never run `docker compose up -d mysql` (or `redis`) against this stack: compose
starts a service you name even when its profile is off, and nothing would use
it.

**Migrations.** There is no separate migration step. On every start the
backend applies pending migrations to `DB_HOST` itself — on a new RDS database
it creates every table in one pass — under the same `DB_SSL` / `DB_SSL_CA`
settings as the rest of its traffic. Follow the first start with
`docker compose logs -f backend` until it logs that the database schema is up
to date. To apply them by hand, run `docker compose exec backend alembic
upgrade head`; it uses the same settings.

### Step 6: Set Up Nginx and SSL

Follow Method 1 Steps 4-5 for Nginx and Let's Encrypt setup.

If you would rather terminate TLS in a container than in a host-installed
nginx, use the bundled proxy instead: add `docker-compose.proxy.yml` before the
external-services file (in both the `-f` list and `COMPOSE_FILE`), and see
"Docker Compose production profile" in [DEPLOYMENT.md](../DEPLOYMENT.md) for
its certificates. It needs no database of its own.

---

## AWS-Specific Configuration

### Elastic IP (Recommended)

Assign an Elastic IP so your instance keeps the same public IP after restarts:

```bash
# Via AWS CLI
aws ec2 allocate-address --domain vpc
aws ec2 associate-address --instance-id i-YOUR-INSTANCE-ID --allocation-id eipalloc-YOUR-ALLOCATION-ID
```

Or assign via the EC2 Console: **Elastic IPs → Allocate → Associate**.

### IAM Role for S3 Backups (Optional)

If you want to store backups in S3:

1. Create an S3 bucket: `your-org-logbook-backups`
2. Create an IAM role with S3 access and attach it to your EC2 instance
3. Configure in `.env`:

```bash
AWS_S3_BUCKET=your-org-logbook-backups
AWS_REGION=us-east-1
# If using IAM role (recommended), leave these blank:
# AWS_ACCESS_KEY_ID=
# AWS_SECRET_ACCESS_KEY=
```

### Malware Scanning

Every uploaded file is scanned with ClamAV before it is stored. The bundled
`clamav` service starts with the rest of the stack — there is no profile to
turn on — and `CLAMAV_ENABLED` defaults to `true`. Setting it to `false`
accepts files unscanned behind a standing warning to administrators; see
[Security Configuration → Malware scanning](../../wiki/Configuration-Security.md#malware-scanning-of-uploads)
first.

clamd holds its signature database in memory — allow 1.5–3 GB of RAM on top of
the stack, so a `t3.small` is too small for it; use `t3.medium` or larger, or
point `CLAMAV_HOST` at a clamd running elsewhere in the VPC (port 3310 open to
the app instance only). Once enabled, an unreachable scanner refuses uploads
rather than storing them unscanned.

### CloudWatch Monitoring (Optional)

Install the CloudWatch agent for detailed monitoring:

```bash
# Install CloudWatch agent
sudo apt install -y amazon-cloudwatch-agent

# Basic monitoring is already included with EC2
# For custom metrics (Docker container stats), configure the agent:
sudo /opt/aws/amazon-cloudwatch-agent/bin/amazon-cloudwatch-agent-config-wizard
```

Set up CloudWatch Alarms for:

- **CPU utilization** > 80% for 5 minutes
- **Disk usage** > 85%
- **Status check failed** (instance health)

### Route 53 DNS (Optional)

If using Route 53 for DNS:

1. Create a hosted zone for your domain
2. Add an **A record** pointing to your EC2 Elastic IP (or an alias to an ALB)
3. Use the domain name in your `.env` `ALLOWED_ORIGINS` and Nginx config

---

## Backups

### Method 1 (EC2 + Docker Compose)

The database runs locally, and the production stack already backs it up: the
`backup` sidecar service in `docker-compose.prod.yml` takes a nightly
`mysqldump` + uploads archive (at `BACKUP_TIME`, default 02:00 UTC), prunes
archives older than `BACKUP_RETENTION_DAYS` except one a month, which it keeps
for `BACKUP_RETENTION_MONTHS`, and runs an automated
restore-verification drill every `VERIFY_EVERY_N_BACKUPS` runs.

Create the backup encryption keys first with `./scripts/backup-keygen.sh`.
Until they exist every archive is written unencrypted, and
`./scripts/backup.sh` refuses to upload one. Keep the private key it prints
off the instance (see [Encrypted backups](../BACKUP.md#encrypted-backups)).

> **"Belongs to another user" or `Operation not permitted`.** Step 3 started
> the containers before the keys existed, so Docker created `backup-keys/` as
> root. Take ownership of the folder, then run the script again:
>
> ```bash
> sudo chown "$(id -u):$(id -g)" /opt/the-logbook/backup-keys
> ```

```bash
# Confirm the sidecar is running and healthy
docker compose logs backup

# Archives land in the `backups` docker volume — find it on disk with:
docker volume inspect the-logbook_backups -f '{{ .Mountpoint }}'

# Manual backup (run on the host from the install directory; backup.sh is a
# host-side script — it is not shipped inside the backend image)
cd /opt/the-logbook && ./scripts/backup.sh

# Sync the encrypted archives off the instance (a backup that dies with the
# host is not a backup). Run it as root: the volume is under Docker's data
# directory. The patterns leave a plaintext archive (.tar.gz) behind
aws s3 sync "$(docker volume inspect the-logbook_backups -f '{{ .Mountpoint }}')" \
  s3://your-org-logbook-backups/sidecar/ --exclude "*" \
  --include "*.tar.gz.enc" --include "*.tar.gz.enc.key" --include "*.tar.gz.enc.sha256"
```

Also consider **EBS snapshots** for full disk backup:

```bash
# Create a snapshot of the instance's EBS volume
aws ec2 create-snapshot --volume-id vol-YOUR-VOLUME-ID --description "Logbook backup"
```

### Method 2 (RDS)

The `backup` sidecar does not run in Method 2:
`docker-compose.external-services.yml` keeps it off, because it dumps the
bundled MySQL and runs its restore drills there. RDS takes over the database
half of its job:

- **Automated backups**: Configured during RDS setup (7-35 day retention)
- **Manual snapshots**: Create anytime from the RDS Console
- **Point-in-time restore**: Restore to any second within the retention period

The sidecar also archived two Docker volumes on the EC2 instance, and nothing
else backs them up now:

- `uploads` — documents, photos and attachments (always written to local disk
  under `/app/uploads`; there is no S3 upload storage);
- `audit_archives` — audit rows exported before a retention purge. They are
  the **only** remaining copy of that history once the purge has run.

Sync both off the instance, nightly from cron (as root, since the volumes live
under Docker's data directory):

```bash
for volume in uploads audit_archives; do
  aws s3 sync "$(docker volume inspect "the-logbook_${volume}" -f '{{ .Mountpoint }}')" \
    "s3://your-org-logbook-backups/${volume}/"
done
```

**EBS snapshots** of the instance's volume (see Method 1) cover both as well.
Restore drills are yours to run in Method 2: restore an RDS snapshot to a new
instance from time to time and point a test stack at it.

---

## Updating

Read [UPGRADING.md](../UPGRADING.md) first, starting with "Before every
upgrade": back up the database, and keep `ENCRYPTION_KEY` and `ENCRYPTION_SALT`
somewhere other than the backup. On EC2, an
[EBS snapshot](#backups) of the instance's volume taken
just before the update captures the code, `.env`, the database and the uploads
together.

```bash
cd /opt/the-logbook

# Stop services. Never add -v: it deletes the database and the uploads
docker compose down

# Pull latest code
git pull

# Rebuild containers
docker compose build

# Start services. The backend applies database migrations itself as it
# starts, so there is no separate migration command to run
docker compose up -d

# Watch the migrations finish and the containers turn healthy
docker compose ps
docker compose logs --tail=50 backend
```

If the backend does not come up, do not delete volumes and do not downgrade to
repair it — several migrations do not reverse. Follow
[Recover from a failed upgrade](../BACKUP.md#recover-from-a-failed-upgrade).

These commands are the same for Method 2. Its `COMPOSE_FILE` line in `.env`
applies `docker-compose.external-services.yml` to each of them, so `up -d`
starts only the app containers and the migrations run against RDS.

---

## Troubleshooting

### Cannot Connect to RDS

```bash
# Verify the RDS endpoint is reachable from EC2, over verified TLS, with the
# CA file the backend uses (no MySQL client needed on the host)
cd /opt/the-logbook
docker run --rm -it -v "$PWD/infrastructure/certs:/certs:ro" mysql:8.0 \
  mysql -h your-rds-endpoint.rds.amazonaws.com -u admin -p \
  --ssl-mode=VERIFY_IDENTITY --ssl-ca=/certs/rds-global-bundle.pem \
  -e "SELECT 1"

# If connection times out, check:
# 1. RDS and EC2 are in the same VPC
# 2. RDS security group allows port 3306 from EC2's security group
# 3. RDS is not set to "Publicly Accessible: No" while EC2 is in a different VPC
```

### Cannot Connect to ElastiCache

```bash
# Test Redis connectivity from EC2 the way the backend connects: TLS verified
# against the CA file, authenticated with the AUTH token (prints PONG)
cd /opt/the-logbook
docker run --rm -it -v "$PWD/infrastructure/certs:/certs:ro" redis:7-alpine \
  redis-cli --tls --cacert /certs/amazon-root-ca-1.pem \
  -h logbook-redis.xxxx.ng.0001.use1.cache.amazonaws.com -p 6379 \
  --askpass ping

# If connection fails:
# 1. Ensure ElastiCache and EC2 are in the same VPC
# 2. Check ElastiCache security group allows port 6379 from EC2
# 3. ElastiCache is never publicly accessible — must connect from within the VPC
```

### EC2 Instance Runs Out of Memory

```bash
# Check memory usage
free -h
docker stats --no-stream

# Option 1: Add swap space. See what is already active first — Method 1's
# Step 3 creates /swapfile on a 4 GB instance, so this adds a second file
# instead of reusing that path, and writes /etc/fstab only once it is active
swapon --show
sudo fallocate -l 2G /swapfile2 && sudo chmod 600 /swapfile2 \
  && sudo mkswap /swapfile2 && sudo swapon /swapfile2 \
  && echo '/swapfile2 none swap sw 0 0' | sudo tee -a /etc/fstab

# Option 2: Use the minimal profile. Append it to the COMPOSE_FILE line in .env
# rather than passing -f: an explicit -f list replaces COMPOSE_FILE, which would
# drop docker-compose.prod.yml (and, for Method 2, the external-services file)
sed -i '/^COMPOSE_FILE=/ s/$/:docker-compose.minimal.yml/' .env
docker compose up -d

# Option 3: Upgrade the instance type
# Stop instance → Change instance type → Start instance
```

### Docker Containers Keep Restarting

```bash
# Check container logs
docker compose logs --tail=100 backend
docker compose logs --tail=100 frontend

# Check if the database is ready (common on first start)
docker compose logs mysql | grep "ready for connections"

# If MySQL is still initializing, wait 1-2 minutes and check again
docker compose ps
```

### SSL Certificate Won't Renew

```bash
# Check certificate status
sudo certbot certificates

# Ensure port 80 is open in the security group
# Certbot needs port 80 for HTTP-01 challenge

# Force renewal
sudo certbot renew --force-renewal

# Check Nginx config
sudo nginx -t
```

---

## Cost Optimization

### Method 1 (EC2 Only)

- Use **Reserved Instances** or **Savings Plans** for 30-60% savings on long-running instances
- Stay on **t3.medium**. A smaller instance has too little memory for ClamAV
  beside the stack (see [Recommended Instance Types](#recommended-instance-types))
- Consider **Spot Instances** only for development/testing (they can be interrupted)

### Method 2 (EC2 + RDS + ElastiCache)

| Service     | Dev/Test                | Production              |
| ----------- | ----------------------- | ----------------------- |
| EC2         | t3.medium ($30/mo)      | t3.medium ($30/mo)      |
| RDS         | db.t3.micro ($13/mo)    | db.t3.small ($25/mo)    |
| ElastiCache | cache.t3.micro ($12/mo) | cache.t3.micro ($12/mo) |
| EBS Storage | 30 GB gp3 ($2.40/mo)    | 50 GB gp3 ($4/mo)       |
| **Total**   | **~$57/mo**             | **~$71/mo**             |

The totals leave out the RDS Extended Support charge for MySQL 8.0 described in
Method 2, Step 2, and all prices are approximate.

> **Tip**: an AWS account created after 15 July 2025 starts with sign-up credits
> (up to $200) instead of twelve free months of selected instances. See
> [AWS Free Tier](https://aws.amazon.com/free/).

---

## Security Best Practices

- **Never expose database ports** (3306, 6379) to the internet
- Use **IAM roles** instead of access keys when possible
- Enable **RDS encryption at rest** and **in-transit** (SSL)
- Enable **VPC Flow Logs** to monitor network traffic
- Use **AWS Secrets Manager** for sensitive environment variables in production
- Enable **CloudTrail** for API audit logging
- Keep the EC2 instance updated: `sudo apt update && sudo apt upgrade -y`
- Rotate `SECRET_KEY` and `ENCRYPTION_KEY` on a schedule. `ENCRYPTION_KEY` must
  be rotated by the procedure in [KEY_ROTATION.md](../KEY_ROTATION.md):
  replacing it by hand leaves everything encrypted under the old key
  unreadable. Never change `ENCRYPTION_SALT` — it belongs to the installation,
  not to a key, and changing it makes existing records and uploads unreadable
  and orphans every registered NFC tag and ID card

---

## Summary

| Step | EC2 Simple                      | EC2 + RDS Production                                      |
| ---- | ------------------------------- | --------------------------------------------------------- |
| 1    | Launch EC2 with security group  | Set up VPC, security groups                               |
| 2    | Install Docker                  | Create RDS MySQL 8.0 instance                             |
| 3    | Clone repo, configure .env      | Create ElastiCache Redis cluster                          |
| 4    | `docker compose up -d`          | Launch EC2, install Docker                                |
| 5    | Set up Nginx reverse proxy      | Clone repo, configure .env with RDS/ElastiCache endpoints |
| 6    | Enable SSL with Let's Encrypt   | `up -d` with `docker-compose.external-services.yml`       |
| 7    | Access at `https://your-domain` | Set up Nginx + SSL                                        |
| 8    | Configure backups               | Access at `https://your-domain`                           |

**Need help?** See the [Troubleshooting Guide](../TROUBLESHOOTING.md) or open a [GitHub Issue](https://github.com/thegspiro/the-logbook/issues).
