# HIPAA Security Features

The Logbook includes security features designed with HIPAA (Health Insurance Portability and Accountability Act) requirements in mind. However, **HIPAA compliance requires an external audit and cannot be self-declared by a software project alone.** Organizations handling Protected Health Information (PHI) must conduct their own risk assessments and engage qualified assessors to verify compliance.

> **Important:** The presence of these features does not constitute a claim of HIPAA compliance. Compliance is a shared responsibility between the software, the implementing organization, and qualified external reviewers.

---

## Security Features Aligned with HIPAA Security Rule

### Access Control (§ 164.312(a))

| HIPAA Requirement          | Feature                                                                                                                                                                                                   |
| -------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Unique user identification | Every user has a unique ID and username                                                                                                                                                                   |
| Emergency access procedure | System owner bypass for emergency situations                                                                                                                                                              |
| Automatic logoff           | 15-minute inactivity timeout (`HIPAA_SESSION_TIMEOUT_MINUTES`), enforced in the browser and on the server, and a 12-hour absolute session lifetime (`SESSION_ABSOLUTE_MAX_HOURS`), enforced on the server |
| Encryption and decryption  | AES-256-GCM authenticated encryption for PHI at rest (legacy Fernet values still readable)                                                                                                                |

### Audit Controls (§ 164.312(b))

| HIPAA Requirement                  | Feature                                                                                                               |
| ---------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| Audit log recording                | All access to PHI is logged with user, timestamp, and action                                                          |
| Tamper-proof storage               | Keyed HMAC-SHA256 hash chain prevents modification                                                                    |
| Log retention                      | 7-year retention (2555 days), exceeds 6-year HIPAA minimum                                                            |
| Periodic verification              | Weekly integrity checkpoints (`audit_log_archival`), plus on-demand chain verification                                |
| Export capability                  | JSON export for compliance reporting                                                                                  |
| Retention of audit records         | 7 years, **enforced** — expired entries are exported to signed archives before purge, with an attested chain hand-off |
| Protection against log destruction | Optional off-host shipping of every entry to an external collector/SIEM as HMAC-signed batches                        |

### Integrity (§ 164.312(c))

| HIPAA Requirement      | Feature                                                                 |
| ---------------------- | ----------------------------------------------------------------------- |
| Data integrity         | Hash chain verification for audit logs                                  |
| Transmission integrity | TLS 1.2 or 1.3 for all data in transit (the bundled nginx accepts both) |
| Modification tracking  | Before/after values recorded in audit log                               |

### Person or Entity Authentication (§ 164.312(d))

| HIPAA Requirement           | Feature                                                                                                                                                               |
| --------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Strong passwords            | Argon2id hashing, 12+ character minimum                                                                                                                               |
| Multi-factor authentication | TOTP-based 2FA. Required for members with privileged access after a grace period (`MFA_GRACE_DAYS`, 14 days by default); an administrator can require it for everyone |
| Account lockout             | 5 failed attempts (`MAX_LOGIN_ATTEMPTS`) = 15-minute lockout by default (`ACCOUNT_LOCKOUT_DURATION_MINUTES`); wrong MFA codes count toward it                         |
| Session management          | JWT tokens with configurable expiration                                                                                                                               |

### Transmission Security (§ 164.312(e))

| HIPAA Requirement  | Feature                                                               |
| ------------------ | --------------------------------------------------------------------- |
| Encryption         | TLS required in production; the bundled nginx accepts TLS 1.2 and 1.3 |
| Integrity controls | Message authentication codes (MAC)                                    |

---

## Administrative Safeguards

### Risk Assessment

- Regular security monitoring via `/api/v1/security/status`
- Intrusion detection with configurable alert thresholds
- Data exfiltration monitoring and prevention

### Workforce Security

- Role-Based Access Control (RBAC) with granular permissions
- Built-in system positions for ranks, offices and committees, each with only the permissions its work needs
- Audit trail for all permission changes

### Security Awareness Training

- The Training module can be used to track HIPAA-related training
- Create training requirements with annual frequency
- Track completion through the Compliance Matrix

### Contingency Plan

- Automated database backups
- Docker volume persistence
- Documented restore procedures

---

## Physical Safeguards

### Facility Access

- Docker containerization isolates the application
- Network segmentation via Docker networks
- No direct database port exposure in production

### Workstation Security

- Session inactivity timeout
- Concurrent session limits
- IP-based session monitoring

---

## Security Monitoring

### Security Dashboard

While signed in with the `audit.view` permission, open these addresses in the
same browser (from a script, [sign in first](API-Reference#signing-in)):

| Address                                                      | Shows                               |
| ------------------------------------------------------------ | ----------------------------------- |
| `https://<your address>/api/v1/security/status`              | Security status                     |
| `https://<your address>/api/v1/security/audit-log/integrity` | Whether the audit log is intact     |
| `https://<your address>/api/v1/security/alerts`              | Security alerts for your department |

### Security Checklist

- [ ] All users have unique accounts (no shared logins)
- [ ] MFA enabled for users with PHI access
- [ ] HTTPS enabled in production
- [ ] Audit logging verified working
- [ ] Audit log integrity check passing
- [ ] Encryption keys generated (not defaults)
- [ ] Regular backups configured
- [ ] Session timeout configured (≤30 minutes)
- [ ] Access permissions reviewed quarterly
- [ ] Security incident response plan documented

---

## Business Associate Agreement (BAA)

If The Logbook is hosted by a third party (cloud provider), ensure you have a signed BAA with:

- Your cloud hosting provider (AWS, Azure, GCP, etc.)
- Any third-party integrations that access PHI

For self-hosted deployments (Unraid, on-premises), the BAA requirement applies to any external services you integrate.

---

## Individual Rights (Privacy Rule)

| Right                           | Implementation                                                                                                               |
| ------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| Right of access                 | Members download a complete personal-data export, including their medical screening records, from Settings → Security        |
| Accounting of disclosures       | Access to PHI is recorded in the tamper-evident audit log                                                                    |
| Minimum necessary               | Medical screening carries dedicated permissions; holding a general admin role does not imply medical access                  |
| Consent for optional processing | Photo use, public roster listing, and SMS notifications are consent-gated, with an immutable consent ledger in the audit log |

Full detail: [Privacy & Data Rights](Security-Privacy).

---

## Disclaimer

This software includes security features designed with HIPAA requirements in mind. However, **no software can self-certify HIPAA compliance.** Organizations must:

1. Conduct a formal risk assessment
2. Engage a qualified external assessor
3. Implement administrative, physical, and technical safeguards beyond software alone
4. Maintain ongoing compliance through regular audits

**See also:** [Security Overview](Security-Overview) | [Audit Logging](Security-Audit-Logging) | [Encryption](Security-Encryption)
