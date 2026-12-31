# Encryption Key Rotation

How to rotate `ENCRYPTION_KEY` — the key protecting at-rest encrypted fields
(MFA secrets and backup codes, integration credentials, shift-evaluation
narratives, `enc:`-prefixed secrets in organization settings) and, since
2026-10-09, every stored file — without any downtime or data loss.

Rotate when: the key may have been exposed (leaked backup of `.env`, offboarded
administrator who held it, secret accidentally committed), or on your
department's scheduled cadence (annual is a reasonable default; ISO 27001
auditors ask for a defined one).

## How it works

Decryption uses a **key ring**: the current `ENCRYPTION_KEY` is tried first,
then each entry in `ENCRYPTION_KEYS_LEGACY` (comma-separated previous keys).
Encryption always uses the current key. AES-GCM authentication means only the
correct key can ever successfully decrypt a value — trying multiple keys never
weakens the fail-closed behavior.

So a rotation is safe at every intermediate step: the moment you deploy the
new key with the old one in the legacy list, everything still reads, and all
new writes already use the new key.

### Key-derivation work factor _(2026-08-01)_

The key is derived from `ENCRYPTION_KEY` with PBKDF2-HMAC-SHA256. New writes
use **600,000 iterations** and carry a `$gcm2$` marker; values written before
that carry `$gcm1$` and are derived at the previous **100,000**.

Both counts are permanent. The iteration count is part of a value's identity —
change it and the derived key changes — so raising it without keeping the old
one would have made every previously encrypted field unreadable. Decryption
picks the count from the value's own marker, and the legacy key ring works at
either.

The drain step below rewrites `$gcm1$` values at the new factor as a side
effect: `decrypts_with_current_key()` reports them as needing a rewrite, so no
separate migration is required.

Scope, stated honestly: iteration count defends a _low-entropy_ input. A
properly generated `ENCRYPTION_KEY` (64 hex characters) is not brute-forceable
at any count. This is defense in depth for installations that set a weak key
or fall back to the `SECRET_KEY`-derived salt, plus alignment with OWASP's
current recommendation, which auditors do check.

## Procedure

1. **Back up first** — database and your current `.env` secrets
   (see [BACKUP.md](./BACKUP.md)).
2. Generate a new key:
   ```bash
   python3 -c "import secrets; print(secrets.token_hex(32))"
   ```
3. Edit `.env`:
   ```bash
   ENCRYPTION_KEYS_LEGACY=<old ENCRYPTION_KEY value>   # append if rotating again
   ENCRYPTION_KEY=<new value>
   ```
   Do **not** change `ENCRYPTION_SALT` — it is installation-scoped, not
   key-scoped, and changing it invalidates every key in the ring. It also
   orphans every registered NFC tag and ID card: their UIDs are stored only
   as a hash peppered with the salt (`nfc_tag_service.hash_tag_uid`), a hash
   cannot be converted to a new salt, and every tag and card would have to be
   registered again. Warnings about an overdue screening are matched the same
   way (`clearance_lapses.screening_cause`), so members with one would be
   warned about it again. Key rotation never needs the salt to change.
4. Restart the stack. Verify sign-in with an MFA-enabled account (proves the
   ring reads old ciphertext).
5. Drain: re-encrypt everything under the new key. The same run recomputes
   the email fingerprints (`users.email_hash` and the others) under the new
   key. Until it has, members are found by email only through the old key in
   `ENCRYPTION_KEYS_LEGACY`, so removing that key early stops sign-in by
   email, password reset and every duplicate-address check.
   ```bash
   # Report only:
   docker exec -it intranet-backend python scripts/rotate_encryption_key.py
   # Apply:
   docker exec -it intranet-backend python scripts/rotate_encryption_key.py --commit
   ```
   The application stays up while this runs. A value someone edits after
   the run has read it (a field, a member's regenerated backup codes, or a
   change to the organization settings) is left as they saved it rather than
   overwritten with the value read, and the report counts it under "edited
   while this ran"; the next `--commit` run rotates it. An email address
   changed during the run keeps the fingerprint saved with it rather than one
   computed from the old address, so the member can still sign in by email.
6. Move stored files to the new key too. On the uploads volume this rewraps
   each file's own key, not its body, so it is quick. Files in a department's
   own S3 bucket or Google Shared Drive are covered by the same command: each
   one under the old key is downloaded, re-encrypted and uploaded again in one
   write, which takes as long as transferring it. The report lists the volume
   and the remote stores separately:
   ```bash
   # Report only:
   docker exec -it intranet-backend python scripts/encrypt_uploads.py --rewrap
   # Apply:
   docker exec -it intranet-backend python scripts/encrypt_uploads.py --rewrap --apply
   ```
   Then confirm the new key's safekeeping from the notice administrators see.
   It has a new fingerprint, so the old confirmation no longer counts.
7. When the field script reports zero rotated and zero unreadable values on a
   `--commit` run, and the file rewrap reports nothing left under a retired
   key (`under_a_retired_key` for the volume and
   `bucket_objects_under_a_retired_key` for buckets, both zero), remove the drained key from `ENCRYPTION_KEYS_LEGACY` and restart.
8. Update the offline copies of your secrets (see BACKUP.md) — an old backup
   restored later will need whichever key encrypted it, so keep retired keys
   where you keep the current one, labeled with the dates of the backups they
   open. Never keep them in the same place as the backups themselves.

## Troubleshooting

- **`unreadable with any key` in the script output** — some values were
  written under a key not present in the ring. Add the missing old key to
  `ENCRYPTION_KEYS_LEGACY` and re-run. The script never deletes or overwrites
  values it cannot read.
- **Sign-in by email stops working after step 7** — the drained key was
  removed before a `--commit` run recomputed the fingerprints. Put it back in
  `ENCRYPTION_KEYS_LEGACY`, restart, run step 5 with `--commit`, then remove
  it again.
- **Message-history search finds an old batch by fewer addresses after a
  rotation** — expected. Only the addresses kept in a batch's `to_email`
  summary can be fingerprinted again; the rest of its recipients are no
  longer searchable once the old key is removed.
- **MFA login fails after step 4** — the legacy list is missing or has a typo
  in the old key. Restore the previous `.env` values; nothing was rewritten
  yet.

## Scope notes

- This rotates the **data-encryption key** only. `SECRET_KEY` (JWT signing)
  rotation invalidates active sessions/tokens by design — do it separately
  and expect users to sign in again. `AUDIT_LOG_SIGNING_KEY` must NOT be
  casually rotated: historical audit rows verify under the key that wrote
  them (use the documented rehash procedure if it is ever compromised).
  Audit rows and ballots signed with `SECRET_KEY` before a dedicated
  `AUDIT_LOG_SIGNING_KEY` / `VOTE_SIGNING_KEY` took effect verify under
  `SECRET_KEY` (up to the first row signed with the dedicated key), so a
  `SECRET_KEY` rotation also makes them read as tampered. See
  `docs/UPGRADING.md`, "Every backend setting in `.env` now reaches the
  container (2026-10-06)".
