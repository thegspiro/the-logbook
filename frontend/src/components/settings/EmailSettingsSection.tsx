import React from 'react';
import { SettingsToggle as Toggle } from './SettingsToggle';
import EmailLinkDomainCard from './EmailLinkDomainCard';
import { Loader2, Mail, Server, Cloud, Info, Eye, EyeOff, AlertTriangle } from 'lucide-react';
import { GoogleAuthMethod, MicrosoftAuthMethod } from '../../constants/enums';
import { GMAIL_SENDING_NOTES, GMAIL_SERVICE_ACCOUNT_NOTES } from '../../constants/gmailSendingGuidance';
import { SMTP_PROVIDER_PRESETS, findSmtpProviderPreset } from '../../constants/smtpProviders';
import type { EmailServiceSettings } from '../../types/user';

interface EmailSettingsSectionProps {
  emailSettings: EmailServiceSettings;
  onEmailSettingsChange: React.Dispatch<React.SetStateAction<EmailServiceSettings>>;
  savingEmail: boolean;
  testingEmail: boolean;
  emailPasswordVisible: boolean;
  onTogglePasswordVisible: () => void;
  onSave: () => void;
  onTest: () => void;
  profileName: string | undefined;
  /**
   * The viewer holds `admin.access`. Setting up Gmail sending through a
   * service account needs it as well as the settings grant, because the key
   * can send as anyone in the domain; the backend refuses the save without
   * it, and this keeps the screen from offering what the save will refuse.
   */
  canConfigureServiceAccount?: boolean;
  /**
   * The viewer holds `system.manage_mail_server`. Every reset link and ballot
   * travels through the server chosen here, so without it the platform,
   * server and account are shown and not editable; the backend refuses the
   * same change. A new password for the same account stays editable.
   */
  canChangeMailServer?: boolean;
}

/** Mirrors `REDACTED_SECRET` in `app/utils/email_providers.py`: a saved secret as the API returns it. */
const REDACTED_SECRET = '••••••••';

const GMAIL_SEND_SCOPE = 'https://www.googleapis.com/auth/gmail.send';

/**
 * The client ID from a service-account key file, or why the file is not one.
 * The backend validates the key again on save; this only answers early, while
 * the administrator still has the file to hand.
 */
function readServiceAccountKey(text: string): { clientId: string } | { error: string } {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return { error: 'That file is not JSON. Choose the JSON key file downloaded from Google Cloud.' };
  }
  if (typeof parsed !== 'object' || parsed === null) {
    return { error: 'That file is not a service account key.' };
  }
  const key = parsed as Record<string, unknown>;
  if (key.type !== 'service_account') {
    return { error: 'That file is not a service account key (its type is not service_account).' };
  }
  if (typeof key.client_id !== 'string' || !key.client_id || typeof key.private_key !== 'string') {
    return { error: 'That key is incomplete. Download a new JSON key from Google Cloud.' };
  }
  return { clientId: key.client_id };
}

/**
 * The hosted platforms are plain SMTP submission behind an App Password. The
 * account that signs in is the account the mail is sent from, so the From
 * address doubles as the login and the only platform-specific field is the
 * password. Host, port and encryption are fixed by the provider and resolved
 * on the backend.
 */
const APP_PASSWORD_PLATFORMS: Record<
  'gmail' | 'microsoft',
  {
    heading: string;
    passwordField: 'google_app_password' | 'microsoft_app_password';
    passwordLabel: string;
    placeholder: string;
    help: string;
    helpHref: string;
    helpLinkLabel: string;
  }
> = {
  gmail: {
    heading: 'Gmail / Google Workspace',
    passwordField: 'google_app_password',
    passwordLabel: 'Google App Password',
    placeholder: 'xxxx xxxx xxxx xxxx',
    help: 'Signs in to smtp.gmail.com as the From address. Turn on 2-Step Verification for that Google account, then create an App Password for "Mail".',
    helpHref: 'https://myaccount.google.com/apppasswords',
    helpLinkLabel: 'Create a Google App Password',
  },
  microsoft: {
    heading: 'Microsoft 365',
    passwordField: 'microsoft_app_password',
    passwordLabel: 'Microsoft 365 App Password',
    placeholder: 'App password for the sending mailbox',
    help: 'Signs in to smtp.office365.com as the From address. SMTP AUTH must be enabled for that mailbox in Exchange Online; if the account uses multi-factor sign-in, create an App Password for it.',
    helpHref: 'https://account.microsoft.com/security',
    helpLinkLabel: 'Microsoft account security settings',
  },
};

const EmailSettingsSection: React.FC<EmailSettingsSectionProps> = ({
  emailSettings,
  onEmailSettingsChange,
  savingEmail,
  testingEmail,
  emailPasswordVisible,
  onTogglePasswordVisible,
  onSave,
  onTest,
  profileName,
  canConfigureServiceAccount = false,
  canChangeMailServer = false,
}) => {
  const appPasswordPlatform =
    emailSettings.platform === 'gmail' || emailSettings.platform === 'microsoft'
      ? APP_PASSWORD_PLATFORMS[emailSettings.platform]
      : null;
  const isMicrosoft = emailSettings.platform === 'microsoft';
  // A stored row written before OAuth existed carries no method and signs in
  // with a password, so absence has to read as App Password here exactly as
  // it does on the backend.
  const microsoftAuthMethod: MicrosoftAuthMethod =
    emailSettings.microsoft_auth_method || MicrosoftAuthMethod.APP_PASSWORD;
  const showMicrosoftOAuth = isMicrosoft && microsoftAuthMethod === MicrosoftAuthMethod.OAUTH;
  const isGmail = emailSettings.platform === 'gmail';
  // Absent means App Password, as it does on the backend.
  const googleAuthMethod: GoogleAuthMethod = emailSettings.google_auth_method || GoogleAuthMethod.APP_PASSWORD;
  const showGoogleServiceAccount = isGmail && googleAuthMethod === GoogleAuthMethod.SERVICE_ACCOUNT;
  // A department already on the service account, viewed by someone without
  // admin.access: they may save the rest of the form or switch away, but the
  // key and the address it sends as stay as an administrator set them.
  const serviceAccountLocked = showGoogleServiceAccount && !canConfigureServiceAccount;
  const busy = savingEmail || testingEmail;

  const [keyFileError, setKeyFileError] = React.useState<string | null>(null);
  const freshKey =
    emailSettings.google_service_account_key && emailSettings.google_service_account_key !== REDACTED_SECRET
      ? emailSettings.google_service_account_key
      : null;
  const freshKeyRead = freshKey ? readServiceAccountKey(freshKey) : null;
  const serviceAccountClientId =
    freshKeyRead && 'clientId' in freshKeyRead
      ? freshKeyRead.clientId
      : emailSettings.google_service_account_key === REDACTED_SECRET
        ? emailSettings.google_service_account_client_id || null
        : null;

  const handleKeyFile = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    // Cleared so choosing the same file again after a fix still fires.
    event.target.value = '';
    if (!file) return;
    void file
      .text()
      .then((text) => {
        const read = readServiceAccountKey(text);
        if ('error' in read) {
          setKeyFileError(read.error);
          return;
        }
        setKeyFileError(null);
        onEmailSettingsChange((s) => ({ ...s, google_service_account_key: text }));
      })
      .catch(() => setKeyFileError('The key file could not be read.'));
  };

  // Which quick-fill provider was last chosen, so its credential guidance
  // stays on screen. It is a hint about a choice just made, not part of the
  // configuration — the stored settings only ever hold the host, port and
  // encryption it filled in, which the administrator can then edit freely.
  const [quickFillPreset, setQuickFillPreset] = React.useState<string>('');
  const quickFill = quickFillPreset ? findSmtpProviderPreset(quickFillPreset) : undefined;

  // Saving this combination is refused by the backend, which is right — an
  // enabled section with no platform has no host to send through, and it
  // suppresses whatever server-wide SMTP settings the deployment has. Say so
  // here rather than letting Save be the thing that explains it.
  const enabledWithoutPlatform = emailSettings.enabled && emailSettings.platform === 'other';

  return (
    <div className="space-y-6">
      <div>
        <h3 className="text-theme-text-primary text-lg font-semibold">Email Configuration</h3>
        <p className="text-theme-text-muted mt-1 text-sm">
          Choose the email service the department sends notifications and alerts through.
        </p>
      </div>

      {/* Info banner */}
      <div className="border-theme-accent-blue/20 bg-theme-accent-blue-muted flex items-start gap-3 rounded-lg border p-4">
        <Info className="text-theme-accent-blue mt-0.5 h-5 w-5 shrink-0" />
        <p className="text-theme-text-secondary text-sm">
          First set during onboarding. Changes here affect every notification, reminder, and alert the system emails.
        </p>
      </div>

      <EmailLinkDomainCard />

      {/* Enable toggle */}
      <div className="border-theme-surface-border flex items-center justify-between border-b py-3">
        <div>
          <p className="text-theme-text-primary text-sm font-medium">Enable Email Notifications</p>
          <p className="text-theme-text-muted text-xs">Send email notifications, reminders, and alerts</p>
        </div>
        <Toggle
          label="Enable Email Notifications"
          checked={emailSettings.enabled}
          onChange={() => onEmailSettingsChange((s) => ({ ...s, enabled: !s.enabled }))}
        />
      </div>

      {!canChangeMailServer && (
        <p className="text-theme-text-secondary text-sm">
          Only the IT Manager can change the mail server or the account that sends. You can turn email on or off, change
          the From name, and save a new password for the same account.
        </p>
      )}

      {/* Platform selection */}
      <fieldset disabled={!canChangeMailServer} className="min-w-0">
        <p id="email-platform-heading" className="text-theme-text-primary mb-2 block text-sm font-medium">
          Email Platform
        </p>
        <div role="group" aria-labelledby="email-platform-heading" className="grid grid-cols-2 gap-2 sm:grid-cols-5">
          {(
            [
              { id: 'gmail', label: 'Gmail', icon: <Mail className="h-4 w-4" /> },
              { id: 'microsoft', label: 'Microsoft 365', icon: <Mail className="h-4 w-4" /> },
              { id: 'selfhosted', label: 'SMTP (any provider)', icon: <Server className="h-4 w-4" /> },
              { id: 'cloudflare', label: 'Cloudflare', icon: <Cloud className="h-4 w-4" /> },
              { id: 'other', label: 'Not configured', icon: <Mail className="h-4 w-4" /> },
            ] as const
          ).map((p) => (
            <button
              key={p.id}
              type="button"
              aria-pressed={emailSettings.platform === p.id}
              onClick={() =>
                onEmailSettingsChange((s) => ({
                  ...s,
                  platform: p.id,
                  // Basic auth is on its way out, so a Microsoft setup being
                  // made now starts on OAuth. A department that already has
                  // an App Password saved keeps the method it is working
                  // with — the redacted marker counts as saved.
                  ...(p.id === 'microsoft' && s.platform !== 'microsoft' && !s.microsoft_app_password
                    ? { microsoft_auth_method: MicrosoftAuthMethod.OAUTH }
                    : {}),
                }))
              }
              className={`flex items-center gap-2 rounded-lg border-2 px-3 py-2.5 text-left text-sm font-medium transition-colors ${
                emailSettings.platform === p.id
                  ? 'border-theme-accent-blue bg-theme-accent-blue-muted text-theme-accent-blue'
                  : 'border-theme-surface-border text-theme-text-secondary hover:border-theme-surface-hover'
              }`}
            >
              {p.icon}
              {p.label}
            </button>
          ))}
        </div>
      </fieldset>

      {/* Common fields */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div>
          <label htmlFor="email-from-address" className="text-theme-text-muted mb-1 block text-xs">
            {appPasswordPlatform ? 'Account Email Address (sends from and signs in as)' : 'From Email Address'}
          </label>
          <input
            autoComplete="off"
            spellCheck={false}
            id="email-from-address"
            type="email"
            value={emailSettings.from_email || ''}
            onChange={(e) => onEmailSettingsChange((s) => ({ ...s, from_email: e.target.value }))}
            placeholder="notifications@yourdomain.com"
            disabled={!canChangeMailServer || serviceAccountLocked}
            className="form-input"
          />
        </div>
        <div>
          <label htmlFor="email-from-name" className="text-theme-text-muted mb-1 block text-xs">
            From Name
          </label>
          <input
            id="email-from-name"
            type="text"
            value={emailSettings.from_name || ''}
            onChange={(e) => onEmailSettingsChange((s) => ({ ...s, from_name: e.target.value }))}
            placeholder={profileName || 'Department Name'}
            className="form-input"
          />
        </div>
      </div>

      {/* Platform-specific fields */}
      <div className="space-y-6">
        {appPasswordPlatform && (
          <div className="border-theme-surface-border space-y-4 border-t pt-4">
            <p className="text-theme-text-primary text-sm font-medium">{appPasswordPlatform.heading}</p>

            {isMicrosoft && (
              <div>
                <p id="email-microsoft-auth-heading" className="text-theme-text-muted mb-2 block text-xs">
                  Authentication
                </p>
                <div
                  role="group"
                  aria-labelledby="email-microsoft-auth-heading"
                  className="grid grid-cols-1 gap-2 sm:grid-cols-2"
                >
                  {(
                    [
                      {
                        id: MicrosoftAuthMethod.OAUTH,
                        label: 'App registration (OAuth)',
                        hint: 'Recommended',
                      },
                      {
                        id: MicrosoftAuthMethod.APP_PASSWORD,
                        label: 'App Password',
                        hint: 'Basic auth — retiring',
                      },
                    ] as const
                  ).map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      aria-pressed={microsoftAuthMethod === m.id}
                      disabled={!canChangeMailServer}
                      onClick={() => onEmailSettingsChange((s) => ({ ...s, microsoft_auth_method: m.id }))}
                      className={`flex flex-col items-start gap-0.5 rounded-lg border-2 px-3 py-2.5 text-left text-sm font-medium transition-colors ${
                        microsoftAuthMethod === m.id
                          ? 'border-theme-accent-blue bg-theme-accent-blue-muted text-theme-accent-blue'
                          : 'border-theme-surface-border text-theme-text-secondary hover:border-theme-surface-hover'
                      }`}
                    >
                      {m.label}
                      <span className="text-theme-text-muted text-xs font-normal">{m.hint}</span>
                    </button>
                  ))}
                </div>
              </div>
            )}

            {isGmail && (
              <div>
                <p id="email-google-auth-heading" className="text-theme-text-muted mb-2 block text-xs">
                  Authentication
                </p>
                <div
                  role="group"
                  aria-labelledby="email-google-auth-heading"
                  className="grid grid-cols-1 gap-2 sm:grid-cols-2"
                >
                  {(
                    [
                      {
                        id: GoogleAuthMethod.APP_PASSWORD,
                        label: 'App Password',
                        hint: 'Any Gmail account',
                      },
                      {
                        id: GoogleAuthMethod.SERVICE_ACCOUNT,
                        label: 'Service account',
                        hint: 'Google Workspace — not tied to a password',
                      },
                    ] as const
                  ).map((m) => {
                    const unavailable =
                      m.id === GoogleAuthMethod.SERVICE_ACCOUNT &&
                      !canConfigureServiceAccount &&
                      googleAuthMethod !== GoogleAuthMethod.SERVICE_ACCOUNT;
                    return (
                      <button
                        key={m.id}
                        type="button"
                        aria-pressed={googleAuthMethod === m.id}
                        disabled={!canChangeMailServer || unavailable}
                        onClick={() => onEmailSettingsChange((s) => ({ ...s, google_auth_method: m.id }))}
                        className={`flex flex-col items-start gap-0.5 rounded-lg border-2 px-3 py-2.5 text-left text-sm font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-60 ${
                          googleAuthMethod === m.id
                            ? 'border-theme-accent-blue bg-theme-accent-blue-muted text-theme-accent-blue'
                            : 'border-theme-surface-border text-theme-text-secondary hover:border-theme-surface-hover'
                        }`}
                      >
                        {m.label}
                        <span className="text-theme-text-muted text-xs font-normal">{m.hint}</span>
                      </button>
                    );
                  })}
                </div>
                {!canConfigureServiceAccount && (
                  <p className="text-theme-text-muted mt-2 text-xs">
                    Only an organization administrator can set up or change sending with a service account, because its
                    key can send as anyone in the domain.
                  </p>
                )}
              </div>
            )}

            {showGoogleServiceAccount ? (
              <>
                <div>
                  <label htmlFor="gmail-service-account-key" className="text-theme-text-muted mb-1 block text-xs">
                    Service account key (JSON)
                  </label>
                  <input
                    id="gmail-service-account-key"
                    type="file"
                    accept="application/json,.json"
                    disabled={serviceAccountLocked}
                    onChange={handleKeyFile}
                    className="form-input sm:w-1/2"
                  />
                  <p className="text-theme-text-muted mt-1 text-xs" aria-live="polite">
                    {freshKey
                      ? `Key chosen for client ID ${serviceAccountClientId ?? 'unknown'}. Save to keep it.`
                      : emailSettings.google_service_account_key === REDACTED_SECRET
                        ? `A key is saved${serviceAccountClientId ? ` (client ID ${serviceAccountClientId})` : ''}. Choose a file only to replace it.`
                        : 'No key saved.'}
                  </p>
                  {keyFileError && (
                    <p role="alert" className="text-theme-accent-red mt-1 text-xs">
                      {keyFileError}
                    </p>
                  )}
                </div>
                <div className="text-theme-text-muted flex items-start gap-2 text-xs">
                  <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                  <ol className="list-inside list-decimal space-y-1">
                    <li>
                      In Google Cloud, enable the <span className="font-medium">Gmail API</span>, create a service
                      account and download a JSON key for it.
                    </li>
                    <li>
                      In the Google Admin console, open{' '}
                      <span className="font-medium">Security → API controls → Domain-wide delegation</span> and add
                      client ID{' '}
                      <span className="font-medium">
                        {serviceAccountClientId ?? '(shown here once a key is chosen)'}
                      </span>{' '}
                      with the scope <code className="break-all">{GMAIL_SEND_SCOPE}</code> and nothing broader.
                    </li>
                    <li>
                      Use an active user in your Workspace domain as the address above, then select{' '}
                      <span className="font-medium">Test Connection</span>. It sends nothing.
                    </li>
                  </ol>
                </div>
                <div className="alert-warning text-theme-text-secondary text-xs">
                  Google cannot limit this key to one mailbox: it can send as anyone in your domain. Keep it in a Google
                  Cloud project used only for this, and delete it there if it may have been copied.
                </div>
                <div className="alert-info text-theme-text-secondary text-xs">
                  <p className="text-theme-text-primary mb-1 font-medium">Before you rely on it:</p>
                  <ul className="list-inside list-disc space-y-1">
                    {GMAIL_SERVICE_ACCOUNT_NOTES.map((note) => (
                      <li key={note}>{note}</li>
                    ))}
                  </ul>
                </div>
              </>
            ) : showMicrosoftOAuth ? (
              <>
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <div>
                    <label htmlFor="ms-tenant-id" className="text-theme-text-muted mb-1 block text-xs">
                      Directory (tenant) ID
                    </label>
                    <input
                      id="ms-tenant-id"
                      disabled={!canChangeMailServer}
                      type="text"
                      autoComplete="off"
                      value={emailSettings.microsoft_tenant_id || ''}
                      onChange={(e) => onEmailSettingsChange((s) => ({ ...s, microsoft_tenant_id: e.target.value }))}
                      placeholder="00000000-0000-0000-0000-000000000000"
                      className="form-input"
                    />
                  </div>
                  <div>
                    <label htmlFor="ms-client-id" className="text-theme-text-muted mb-1 block text-xs">
                      Application (client) ID
                    </label>
                    <input
                      id="ms-client-id"
                      disabled={!canChangeMailServer}
                      type="text"
                      autoComplete="off"
                      value={emailSettings.microsoft_client_id || ''}
                      onChange={(e) => onEmailSettingsChange((s) => ({ ...s, microsoft_client_id: e.target.value }))}
                      placeholder="00000000-0000-0000-0000-000000000000"
                      className="form-input"
                    />
                  </div>
                </div>
                <div>
                  <label htmlFor="ms-client-secret" className="text-theme-text-muted mb-1 block text-xs">
                    Client secret
                  </label>
                  <div className="relative sm:w-1/2">
                    <input
                      id="ms-client-secret"
                      type={emailPasswordVisible ? 'text' : 'password'}
                      autoComplete="off"
                      value={emailSettings.microsoft_client_secret || ''}
                      onChange={(e) =>
                        onEmailSettingsChange((s) => ({ ...s, microsoft_client_secret: e.target.value }))
                      }
                      placeholder="Secret value from Entra ID"
                      className="form-input pr-12"
                    />
                    <button
                      type="button"
                      onClick={onTogglePasswordVisible}
                      aria-label={emailPasswordVisible ? 'Hide client secret' : 'Show client secret'}
                      className="text-theme-text-muted hover:text-theme-text-primary touch-target-phone absolute top-1/2 right-0 flex -translate-y-1/2 items-center justify-center px-2"
                    >
                      {emailPasswordVisible ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                    </button>
                  </div>
                </div>
                <div className="text-theme-text-muted flex items-start gap-2 text-xs">
                  <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                  <span>
                    Register an application in Entra ID and give it the{' '}
                    <span className="font-medium">SMTP.SendAsApp</span> application permission for Office 365 Exchange
                    Online, with admin consent. Your Exchange administrator then registers that application&apos;s{' '}
                    <span className="font-medium">service principal</span> in Exchange Online PowerShell — an Entra ID
                    registration alone is not visible to Exchange, and skipping this yields a token that still fails to
                    sign in — and grants it <span className="font-medium">SendAs</span> on this mailbox. Copy the secret{' '}
                    <span className="font-medium">value</span> — not its ID — into the field above.{' '}
                    <a
                      href="https://entra.microsoft.com/"
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-theme-accent-blue underline"
                    >
                      Open Entra ID
                    </a>
                  </span>
                </div>
              </>
            ) : (
              <>
                <div>
                  <label htmlFor="email-app-password" className="text-theme-text-muted mb-1 block text-xs">
                    {appPasswordPlatform.passwordLabel}
                  </label>
                  <div className="relative sm:w-1/2">
                    <input
                      id="email-app-password"
                      type={emailPasswordVisible ? 'text' : 'password'}
                      autoComplete="off"
                      value={emailSettings[appPasswordPlatform.passwordField] || ''}
                      onChange={(e) =>
                        onEmailSettingsChange((s) => ({ ...s, [appPasswordPlatform.passwordField]: e.target.value }))
                      }
                      placeholder={appPasswordPlatform.placeholder}
                      className="form-input pr-12"
                    />
                    <button
                      type="button"
                      onClick={onTogglePasswordVisible}
                      aria-label={emailPasswordVisible ? 'Hide password' : 'Show password'}
                      className="text-theme-text-muted hover:text-theme-text-primary touch-target-phone absolute top-1/2 right-0 flex -translate-y-1/2 items-center justify-center px-2"
                    >
                      {emailPasswordVisible ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                    </button>
                  </div>
                </div>
                <div className="text-theme-text-muted flex items-start gap-2 text-xs">
                  <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                  <span>
                    {appPasswordPlatform.help}{' '}
                    <a
                      href={appPasswordPlatform.helpHref}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-theme-accent-blue underline"
                    >
                      {appPasswordPlatform.helpLinkLabel}
                    </a>
                  </span>
                </div>
                {emailSettings.platform === 'gmail' && (
                  <div className="alert-info text-theme-text-secondary text-xs">
                    <p className="text-theme-text-primary mb-1 font-medium">Before you rely on it:</p>
                    <ul className="list-inside list-disc space-y-1">
                      {GMAIL_SENDING_NOTES.map((note) => (
                        <li key={note}>{note}</li>
                      ))}
                    </ul>
                  </div>
                )}
                {isMicrosoft && (
                  <div className="alert-warning text-theme-text-secondary text-xs">
                    An App Password is Basic authentication. Microsoft disables it by default for existing tenants at
                    the end of December 2026 and does not offer it to tenants created after that, so this mailbox will
                    stop sending unless it moves to an app registration. Switch to{' '}
                    <span className="font-medium">App registration (OAuth)</span> above when your Entra ID administrator
                    can set one up.
                  </div>
                )}
              </>
            )}
          </div>
        )}

        {emailSettings.platform === 'selfhosted' && (
          <div className="border-theme-surface-border space-y-4 border-t pt-4">
            <div>
              <p className="text-theme-text-primary text-sm font-medium">SMTP Server</p>
              <p className="text-theme-text-muted mt-1 text-xs">
                Your own mail server, or any provider that sends over SMTP — Yahoo, iCloud, Zoho, Fastmail, SendGrid,
                Amazon SES and others. Most of them issue an app password rather than accepting your account password.
              </p>
            </div>

            <div>
              <label htmlFor="smtp-quick-fill" className="text-theme-text-muted mb-1 block text-xs">
                Fill in settings for a known provider
              </label>
              <select
                id="smtp-quick-fill"
                disabled={!canChangeMailServer}
                value=""
                onChange={(e) => {
                  const preset = findSmtpProviderPreset(e.target.value);
                  if (!preset) return;
                  setQuickFillPreset(preset.id);
                  // Server details only. The username and password are the
                  // department's own credentials and are never touched.
                  onEmailSettingsChange((s) => ({
                    ...s,
                    smtp_host: preset.host,
                    smtp_port: preset.port,
                    smtp_encryption: preset.encryption,
                  }));
                }}
                className="form-input sm:w-1/2"
              >
                <option value="">Choose a provider…</option>
                {SMTP_PROVIDER_PRESETS.map((preset) => (
                  <option key={preset.id} value={preset.id}>
                    {preset.label}
                  </option>
                ))}
              </select>
              {quickFill && (
                <div className="text-theme-text-muted mt-2 flex items-start gap-2 text-xs">
                  <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                  <span>
                    <span className="font-medium">{quickFill.label}</span> — Username: {quickFill.usernameHint}.{' '}
                    {quickFill.credentialHint}{' '}
                    {quickFill.helpUrl && (
                      <a
                        href={quickFill.helpUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-theme-accent-blue underline"
                      >
                        Open provider settings
                      </a>
                    )}
                  </span>
                </div>
              )}
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
              <div>
                <label htmlFor="email-smtp-host" className="text-theme-text-muted mb-1 block text-xs">
                  SMTP Host
                </label>
                <input
                  spellCheck={false}
                  id="email-smtp-host"
                  disabled={!canChangeMailServer}
                  type="text"
                  value={emailSettings.smtp_host || ''}
                  onChange={(e) => onEmailSettingsChange((s) => ({ ...s, smtp_host: e.target.value }))}
                  placeholder="mail.yourdomain.com"
                  className="form-input"
                />
              </div>
              <div>
                <label htmlFor="email-smtp-port" className="text-theme-text-muted mb-1 block text-xs">
                  Port
                </label>
                <input
                  inputMode="decimal"
                  id="email-smtp-port"
                  disabled={!canChangeMailServer}
                  type="number"
                  min={1}
                  max={65535}
                  // 0 stands for the empty box while it is being retyped.
                  value={emailSettings.smtp_port || ''}
                  onChange={(e) => {
                    const port = parseInt(e.target.value, 10) || 0;
                    onEmailSettingsChange((s) => ({ ...s, smtp_port: port }));
                  }}
                  onBlur={() => {
                    if (!emailSettings.smtp_port) onEmailSettingsChange((s) => ({ ...s, smtp_port: 587 }));
                  }}
                  className="form-input"
                />
              </div>
              <div>
                <label htmlFor="email-smtp-encryption" className="text-theme-text-muted mb-1 block text-xs">
                  Encryption
                </label>
                <select
                  id="email-smtp-encryption"
                  disabled={!canChangeMailServer}
                  value={emailSettings.smtp_encryption}
                  onChange={(e) => onEmailSettingsChange((s) => ({ ...s, smtp_encryption: e.target.value }))}
                  className="form-input"
                >
                  <option value="tls">TLS (STARTTLS)</option>
                  <option value="ssl">SSL</option>
                  <option value="none">None</option>
                </select>
              </div>
            </div>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label htmlFor="email-smtp-user" className="text-theme-text-muted mb-1 block text-xs">
                  Username <span className="font-normal">(leave blank for an unauthenticated relay)</span>
                </label>
                <input
                  spellCheck={false}
                  id="email-smtp-user"
                  disabled={!canChangeMailServer}
                  type="text"
                  value={emailSettings.smtp_user || ''}
                  onChange={(e) => onEmailSettingsChange((s) => ({ ...s, smtp_user: e.target.value }))}
                  placeholder="notifications@yourdomain.com"
                  className="form-input"
                />
              </div>
              <div>
                <label htmlFor="email-smtp-password" className="text-theme-text-muted mb-1 block text-xs">
                  Password
                </label>
                <div className="relative">
                  <input
                    id="email-smtp-password"
                    type={emailPasswordVisible ? 'text' : 'password'}
                    value={emailSettings.smtp_password || ''}
                    onChange={(e) => onEmailSettingsChange((s) => ({ ...s, smtp_password: e.target.value }))}
                    className="form-input pr-12"
                  />
                  <button
                    type="button"
                    onClick={onTogglePasswordVisible}
                    aria-label={emailPasswordVisible ? 'Hide password' : 'Show password'}
                    className="text-theme-text-muted hover:text-theme-text-primary touch-target-phone absolute top-1/2 right-0 flex -translate-y-1/2 items-center justify-center px-2"
                  >
                    {emailPasswordVisible ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}

        {emailSettings.platform === 'cloudflare' && (
          <div className="border-theme-surface-border space-y-4 border-t pt-4">
            <p className="text-theme-text-primary text-sm font-medium">Cloudflare Email Service</p>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label htmlFor="email-cloudflare-account-id" className="text-theme-text-muted mb-1 block text-xs">
                  Account ID
                </label>
                <input
                  spellCheck={false}
                  id="email-cloudflare-account-id"
                  disabled={!canChangeMailServer}
                  type="text"
                  value={emailSettings.cloudflare_account_id || ''}
                  onChange={(e) => onEmailSettingsChange((s) => ({ ...s, cloudflare_account_id: e.target.value }))}
                  placeholder="xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx"
                  className="form-input"
                />
              </div>
              <div>
                <label htmlFor="email-cloudflare-api-token" className="text-theme-text-muted mb-1 block text-xs">
                  API Token
                </label>
                <div className="relative">
                  <input
                    id="email-cloudflare-api-token"
                    type={emailPasswordVisible ? 'text' : 'password'}
                    value={emailSettings.cloudflare_api_token || ''}
                    onChange={(e) => onEmailSettingsChange((s) => ({ ...s, cloudflare_api_token: e.target.value }))}
                    placeholder="API token with email sending permission"
                    className="form-input pr-12"
                  />
                  <button
                    type="button"
                    onClick={onTogglePasswordVisible}
                    aria-label={emailPasswordVisible ? 'Hide API token' : 'Show API token'}
                    className="text-theme-text-muted hover:text-theme-text-primary touch-target-phone absolute top-1/2 right-0 flex -translate-y-1/2 items-center justify-center px-2"
                  >
                    {emailPasswordVisible ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </button>
                </div>
              </div>
            </div>
            <div className="text-theme-text-muted flex items-start gap-2 text-xs">
              <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <span>
                Domain DNS must be managed by Cloudflare. Emails are sent via REST API — no SMTP server required.
              </span>
            </div>
          </div>
        )}
      </div>

      {enabledWithoutPlatform && (
        <div className="alert-warning flex items-start gap-3" role="alert">
          <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0" />
          <p className="text-theme-text-secondary text-sm">
            Email notifications are switched on but no platform is selected, so nothing can be sent. Choose Gmail,
            Microsoft 365, SMTP or Cloudflare above, or switch email notifications off.
          </p>
        </div>
      )}

      {/* Test + Save */}
      <div className="flex flex-wrap justify-end gap-2 pt-2">
        <button
          type="button"
          onClick={onTest}
          disabled={busy || emailSettings.platform === 'other'}
          className="btn-secondary inline-flex items-center gap-2 rounded-md text-sm font-medium disabled:cursor-not-allowed disabled:opacity-50"
        >
          {testingEmail && <Loader2 className="h-4 w-4 animate-spin" />}
          {testingEmail ? 'Testing...' : 'Test Connection'}
        </button>
        <button
          type="button"
          onClick={onSave}
          disabled={busy}
          className="btn-info inline-flex items-center gap-2 rounded-md text-sm font-medium disabled:cursor-not-allowed disabled:opacity-50"
        >
          {savingEmail && <Loader2 className="h-4 w-4 animate-spin" />}
          {savingEmail ? 'Saving...' : 'Save Email Settings'}
        </button>
      </div>
    </div>
  );
};

export default EmailSettingsSection;
