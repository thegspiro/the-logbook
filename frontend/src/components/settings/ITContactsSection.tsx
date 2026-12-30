/**
 * Organization settings: the department's IT & Backup Contacts.
 *
 * Setup collects these once. Every contact is emailed whenever a member asks
 * to reset their password, so without this screen someone who had left the
 * department kept receiving those notices (ONB2-31).
 *
 * Explicit Save rather than autosave: a half-typed address on a debounce would
 * be the one the next notice went to.
 */

import React, { useCallback, useEffect, useRef, useState } from 'react';
import toast from 'react-hot-toast';
import { Plus, Trash2 } from 'lucide-react';
import { organizationService } from '../../services/api';
import type { ITTeamSettings } from '../../types/user';
import { getErrorMessage } from '../../utils/errorHandling';
import { isValidEmail, isValidPhoneNumber } from '../../modules/onboarding/utils/validation';
import { FormField } from '../ux/FormField';
import { SettingsPanelHead } from './SettingsPanelHead';

/** The most contacts the backend stores. */
const MAX_CONTACTS = 50;

interface ContactDraft {
  /** Identifies the row on screen only; never sent. */
  key: number;
  name: string;
  email: string;
  phone: string;
  role: string;
}

interface Draft {
  contacts: ContactDraft[];
  backupEmail: string;
  backupPhone: string;
  secondaryAdminEmail: string;
}

const EMPTY: Draft = { contacts: [], backupEmail: '', backupPhone: '', secondaryAdminEmail: '' };

const toDraft = (stored: ITTeamSettings, nextKey: () => number): Draft => ({
  contacts: stored.members.map((member) => ({
    key: nextKey(),
    name: member.name,
    email: member.email ?? '',
    phone: member.phone ?? '',
    role: member.role ?? '',
  })),
  backupEmail: stored.backup_access.email ?? '',
  backupPhone: stored.backup_access.phone ?? '',
  secondaryAdminEmail: stored.backup_access.secondary_admin_email ?? '',
});

// Blank recovery details are sent as null, so clearing one removes it rather
// than leaving the stored value in place.
const toPayload = (draft: Draft): ITTeamSettings => ({
  members: draft.contacts.map((contact) => ({
    name: contact.name.trim(),
    email: contact.email.trim(),
    phone: contact.phone.trim(),
    role: contact.role.trim(),
  })),
  backup_access: {
    email: draft.backupEmail.trim() || null,
    phone: draft.backupPhone.trim() || null,
    secondary_admin_email: draft.secondaryAdminEmail.trim() || null,
  },
});

const emailError = (value: string): string | null =>
  value.trim() && !isValidEmail(value.trim()) ? 'Enter a valid email address.' : null;

const phoneError = (value: string): string | null =>
  value.trim() && !isValidPhoneNumber(value.trim()) ? 'Enter a valid phone number.' : null;

const findErrors = (draft: Draft): Record<string, string> => {
  const errors: Record<string, string> = {};
  const add = (id: string, message: string | null) => {
    if (message) errors[id] = message;
  };
  for (const contact of draft.contacts) {
    add(`it-contact-${contact.key}-name`, contact.name.trim() ? null : 'Enter a name.');
    add(
      `it-contact-${contact.key}-email`,
      contact.email.trim() ? emailError(contact.email) : 'Enter an email address. Notices are sent to it.'
    );
    add(`it-contact-${contact.key}-phone`, phoneError(contact.phone));
  }
  add('it-backup-email', emailError(draft.backupEmail));
  add('it-backup-phone', phoneError(draft.backupPhone));
  add('it-secondary-admin-email', emailError(draft.secondaryAdminEmail));
  return errors;
};

const ITContactsSection: React.FC = () => {
  const [draft, setDraft] = useState<Draft>(EMPTY);
  const [saved, setSaved] = useState('');
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [saving, setSaving] = useState(false);
  // Errors appear once a save is tried, then follow what is typed.
  const [showErrors, setShowErrors] = useState(false);
  const lastKey = useRef(0);
  const nextKey = useCallback(() => {
    lastKey.current += 1;
    return lastKey.current;
  }, []);

  const apply = useCallback(
    (stored: ITTeamSettings) => {
      const next = toDraft(stored, nextKey);
      setDraft(next);
      setSaved(JSON.stringify(toPayload(next)));
      setShowErrors(false);
    },
    [nextKey]
  );

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setFailed(false);
    void (async () => {
      try {
        const stored = await organizationService.getITTeamSettings();
        if (!cancelled) apply(stored);
      } catch {
        if (!cancelled) setFailed(true);
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [attempt, apply]);

  const head = (
    <SettingsPanelHead
      title="IT & Backup Contacts"
      description="Who looks after The Logbook for your department, and how to reach the department if an administrator's own mailbox is lost."
    />
  );

  if (failed) {
    return (
      <div>
        {head}
        <div className="alert-warning flex flex-wrap items-center gap-2 text-sm" role="alert">
          <span className="min-w-0 flex-1">
            These contacts did not load. Retry to see who your department has listed.
          </span>
          <button
            type="button"
            className="mobile-touch-target px-2 font-semibold underline"
            onClick={() => setAttempt((n) => n + 1)}
          >
            Retry
          </button>
        </div>
      </div>
    );
  }

  if (loading) {
    return (
      <div aria-busy="true">
        {head}
        <p className="text-theme-text-muted text-sm" role="status">
          Loading contacts…
        </p>
      </div>
    );
  }

  const errors = showErrors ? findErrors(draft) : {};
  const dirty = JSON.stringify(toPayload(draft)) !== saved;

  const setContact = (key: number, field: Exclude<keyof ContactDraft, 'key'>, value: string) =>
    setDraft((prev) => ({
      ...prev,
      contacts: prev.contacts.map((contact) => (contact.key === key ? { ...contact, [field]: value } : contact)),
    }));

  const addContact = () => {
    const key = nextKey();
    setDraft((prev) => ({
      ...prev,
      contacts: [...prev.contacts, { key, name: '', email: '', phone: '', role: '' }],
    }));
  };

  const removeContact = (key: number) =>
    setDraft((prev) => ({ ...prev, contacts: prev.contacts.filter((contact) => contact.key !== key) }));

  const handleSave = async () => {
    const found = findErrors(draft);
    setShowErrors(true);
    const firstId = Object.keys(found)[0];
    if (firstId) {
      document.getElementById(firstId)?.focus();
      return;
    }
    setSaving(true);
    try {
      apply(await organizationService.updateITTeamSettings(toPayload(draft)));
      toast.success('IT contacts saved');
    } catch (err: unknown) {
      toast.error(getErrorMessage(err, 'Failed to save the IT contacts'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div>
      {head}
      <form
        noValidate
        className="space-y-6"
        onSubmit={(event) => {
          event.preventDefault();
          void handleSave();
        }}
      >
        <section aria-labelledby="it-contacts-heading" className="space-y-4">
          <div>
            <h3 id="it-contacts-heading" className="text-theme-text-primary text-base font-semibold">
              IT contacts
            </h3>
            <p className="text-theme-text-muted mt-1 text-sm">
              Everyone listed is emailed each time a member asks to reset their password. The first is the primary
              contact. Remove anyone who has left; adding someone here does not give them an account.
            </p>
          </div>

          {draft.contacts.length === 0 && (
            <p className="text-theme-text-secondary text-sm">
              No contacts are listed, so nobody is told when a member asks to reset their password.
            </p>
          )}

          {draft.contacts.map((contact, index) => {
            const heading = index === 0 ? 'Primary contact' : `Contact ${index + 1}`;
            const id = (field: string) => `it-contact-${contact.key}-${field}`;
            return (
              <fieldset key={contact.key} className="card-secondary p-4" disabled={saving}>
                <legend className="sr-only">{heading}</legend>
                <div className="mb-3 flex items-center justify-between gap-3">
                  <span aria-hidden="true" className="text-theme-text-primary text-sm font-semibold">
                    {heading}
                  </span>
                  <button
                    type="button"
                    className="btn-icon"
                    onClick={() => removeContact(contact.key)}
                    aria-label={`Remove ${contact.name.trim() || heading.toLowerCase()}`}
                  >
                    <Trash2 className="h-5 w-5" aria-hidden="true" />
                  </button>
                </div>
                <div className="grid gap-4 md:grid-cols-2">
                  <FormField label="Name" id={id('name')} required error={errors[id('name')]} maxLength={255}>
                    {(field) => (
                      <input
                        {...field}
                        className="form-input"
                        value={contact.name}
                        onChange={(event) => setContact(contact.key, 'name', event.target.value)}
                      />
                    )}
                  </FormField>
                  <FormField label="Role or title" id={id('role')} maxLength={100}>
                    {(field) => (
                      <input
                        {...field}
                        className="form-input"
                        value={contact.role}
                        onChange={(event) => setContact(contact.key, 'role', event.target.value)}
                      />
                    )}
                  </FormField>
                  <FormField label="Email" id={id('email')} required error={errors[id('email')]} maxLength={255}>
                    {(field) => (
                      <input
                        spellCheck={false}
                        {...field}
                        type="email"
                        className="form-input"
                        value={contact.email}
                        onChange={(event) => setContact(contact.key, 'email', event.target.value)}
                      />
                    )}
                  </FormField>
                  <FormField label="Phone" id={id('phone')} error={errors[id('phone')]} maxLength={20}>
                    {(field) => (
                      <input
                        {...field}
                        type="tel"
                        className="form-input"
                        value={contact.phone}
                        onChange={(event) => setContact(contact.key, 'phone', event.target.value)}
                      />
                    )}
                  </FormField>
                </div>
              </fieldset>
            );
          })}

          <button
            type="button"
            className="btn-secondary btn-md"
            onClick={addContact}
            disabled={saving || draft.contacts.length >= MAX_CONTACTS}
          >
            <Plus className="h-4 w-4" aria-hidden="true" />
            Add contact
          </button>
        </section>

        <section aria-labelledby="it-backup-heading" className="space-y-4">
          <div>
            <h3 id="it-backup-heading" className="text-theme-text-primary text-base font-semibold">
              Backup access
            </h3>
            <p className="text-theme-text-muted mt-1 text-sm">
              Kept on record for whoever has to recover access. The Logbook does not send anything to these.
            </p>
          </div>
          <fieldset className="grid gap-4 md:grid-cols-2" disabled={saving}>
            <legend className="sr-only">Backup access</legend>
            <FormField
              label="Recovery email"
              id="it-backup-email"
              error={errors['it-backup-email']}
              maxLength={255}
              hint="Use a different mailbox from the administrator's."
            >
              {(field) => (
                <input
                  spellCheck={false}
                  {...field}
                  type="email"
                  className="form-input"
                  value={draft.backupEmail}
                  onChange={(event) => setDraft((prev) => ({ ...prev, backupEmail: event.target.value }))}
                />
              )}
            </FormField>
            <FormField label="Recovery phone" id="it-backup-phone" error={errors['it-backup-phone']} maxLength={20}>
              {(field) => (
                <input
                  {...field}
                  type="tel"
                  className="form-input"
                  value={draft.backupPhone}
                  onChange={(event) => setDraft((prev) => ({ ...prev, backupPhone: event.target.value }))}
                />
              )}
            </FormField>
            <FormField
              label="Secondary administrator email"
              id="it-secondary-admin-email"
              error={errors['it-secondary-admin-email']}
              maxLength={255}
            >
              {(field) => (
                <input
                  spellCheck={false}
                  {...field}
                  type="email"
                  className="form-input"
                  value={draft.secondaryAdminEmail}
                  onChange={(event) => setDraft((prev) => ({ ...prev, secondaryAdminEmail: event.target.value }))}
                />
              )}
            </FormField>
          </fieldset>
        </section>

        <div className="flex justify-end">
          <button type="submit" className="btn-primary" disabled={saving || !dirty}>
            {saving ? 'Saving…' : 'Save'}
          </button>
        </div>
      </form>
    </div>
  );
};

export default ITContactsSection;
