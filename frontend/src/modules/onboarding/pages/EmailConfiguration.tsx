import React, { useState, useEffect, useRef } from 'react';
import { useNavigate } from 'react-router';
import { Mail, Check, AlertCircle, Loader } from 'lucide-react';
import toast from 'react-hot-toast';
import { apiClient } from '../services/api-client';
import { isValidPort, isValidEmail } from '../utils/validation';
import {
  OnboardingHeader,
  ProgressIndicator,
  BackButton,
  ResetProgressButton,
  ErrorAlert,
  AutoSaveNotification,
} from '../components';
import { useApiRequest } from '../hooks';
import { useOnboardingStore } from '../store';
import { getErrorMessage } from '@/utils/errorHandling';
import { MicrosoftAuthMethod } from '@/constants/enums';
import { GMAIL_SENDING_NOTES } from '@/constants/gmailSendingGuidance';
import { SMTP_PROVIDER_PRESETS, findSmtpProviderPreset } from '@/constants/smtpProviders';
import { nextStepPath, stepPath } from '../config/steps';
import { useConfirm } from '../../../contexts/ConfirmContext';

interface EmailConfig {
  // Cloudflare Email Service
  cloudflareAccountId?: string;
  cloudflareApiToken?: string;

  // Gmail/Google Workspace — signs in to smtp.gmail.com as fromEmail
  googleAppPassword?: string;

  // Microsoft 365 — signs in to smtp.office365.com as fromEmail, with an App
  // Password (Basic auth, retiring) or an Entra ID app registration.
  microsoftAuthMethod?: MicrosoftAuthMethod;
  microsoftAppPassword?: string;
  microsoftTenantId?: string;
  microsoftClientId?: string;
  microsoftClientSecret?: string;

  // Self-hosted SMTP
  smtpHost?: string;
  smtpPort?: string;
  smtpUsername?: string;
  smtpPassword?: string;
  smtpEncryption?: 'none' | 'tls' | 'ssl';

  // Common
  fromEmail?: string;
  fromName?: string;
}

/**
 * The Microsoft credential the chosen authentication method needs, or null.
 *
 * Basic auth is being retired by Exchange Online, so a setup made here
 * starts on the app registration; the method still travels with the config
 * because the backend reads an absent method as App Password, which is what
 * every row written before OAuth existed means by it.
 */
/**
 * Why a self-hosted / provider SMTP configuration cannot be used yet, or null.
 *
 * Mirrors `missing_for_enabled` on the backend, which is what actually decides
 * whether the configuration saves. A username is optional there — a relay that
 * accepts unauthenticated submission is a complete configuration — so
 * demanding one here only blocked departments whose server does not want one.
 * A username with no password is still refused, by both: the connection test
 * reads a missing password as "no authentication" and reports any reachable
 * server as a success, so a half-entered login would test green and then fail
 * to sign in.
 */
const smtpCredentialProblem = (config: EmailConfig): string | null => {
  if (!config.smtpHost?.trim()) return 'Enter the SMTP server address';
  if (!config.smtpPort?.trim()) return 'Enter the SMTP port';
  if (!isValidPort(parseInt(config.smtpPort, 10))) return 'Enter a valid port number (1-65535)';
  if (config.smtpUsername?.trim() && !config.smtpPassword) {
    return 'Enter the password for this username, or clear the username if the server needs no sign-in';
  }
  return null;
};

const microsoftCredentialProblem = (config: EmailConfig, method: MicrosoftAuthMethod): string | null => {
  if (method === MicrosoftAuthMethod.OAUTH) {
    if (!config.microsoftTenantId?.trim()) return 'Enter your Microsoft 365 directory (tenant) ID';
    if (!config.microsoftClientId?.trim()) return 'Enter your Microsoft 365 application (client) ID';
    if (!config.microsoftClientSecret?.trim()) return 'Enter your Microsoft 365 client secret';
    return null;
  }
  return config.microsoftAppPassword?.trim() ? null : 'Enter your Microsoft 365 App Password';
};

const EmailConfiguration: React.FC = () => {
  const navigate = useNavigate();

  // Zustand store
  const departmentName = useOnboardingStore((state) => state.departmentName);
  const logoPreview = useOnboardingStore((state) => state.logoData);
  const emailPlatform = useOnboardingStore((state) => state.emailPlatform);
  const setEmailPlatform = useOnboardingStore((state) => state.setEmailPlatform);
  // Set while Skip for Now records "set up later": the guard below sends a
  // stored 'other' back to the start, and this page is already leaving.
  const skipping = useRef(false);
  // Which action the error banner's Retry repeats. A failed Skip retried as
  // Continue demanded the From address and credentials being skipped.
  const lastAction = useRef<'continue' | 'skip'>('continue');
  const lastSaved = useOnboardingStore((state) => state.lastSaved);

  // Local state for email configuration
  const [config, setConfig] = useState<EmailConfig>({
    smtpEncryption: 'tls',
    smtpPort: '587',
    fromName: departmentName,
  });
  const [testingConnection, setTestingConnection] = useState(false);
  const [connectionTested, setConnectionTested] = useState(false);
  // Why the last connection test failed, kept on the page until the settings
  // change. Owner decision 2026-11-01 (W01-27): warn when the test fails, but
  // let the settings be saved — the mail server may simply not be reachable
  // from here yet. The result used to live only in a toast that vanished.
  const [testFailure, setTestFailure] = useState<string | null>(null);
  const { confirm } = useConfirm();
  // The provider whose guidance is on screen. A hint about the choice just
  // made, not configuration — only the host, port and encryption it filled in
  // are saved, and those stay editable.
  const [quickFillPreset, setQuickFillPreset] = useState<string>('');
  const quickFill = quickFillPreset ? findSmtpProviderPreset(quickFillPreset) : undefined;

  // API request hooks - separate instances for test and save
  const {
    execute: executeSave,
    isLoading: isSaving,
    error: saveError,
    canRetry: canRetrySave,
    clearError: clearSaveError,
  } = useApiRequest();

  useEffect(() => {
    // Redirect if missing data or they chose to skip
    if (skipping.current) return;
    if (!departmentName || !emailPlatform || emailPlatform === 'other') {
      void navigate('/onboarding/start');
      return;
    }

    // Set default from name if not already set
    if (!config.fromName) {
      setConfig((prev) => ({
        ...prev,
        fromName: departmentName,
      }));
    }
  }, [departmentName, emailPlatform, navigate, config.fromName]);

  const handleInputChange = (field: keyof EmailConfig, value: string) => {
    setConfig((prev) => ({ ...prev, [field]: value }));
    setConnectionTested(false); // Reset test status when config changes
    setTestFailure(null);
  };

  // Onboarding is always a new setup, so Microsoft starts on the app
  // registration rather than on the Basic auth Microsoft is retiring.
  const microsoftAuthMethod = config.microsoftAuthMethod || MicrosoftAuthMethod.OAUTH;

  // Sent rather than the raw config so the method the form is showing is the
  // method the backend stores — an omitted key would be read as App Password.
  const outboundConfig = (): Record<string, unknown> =>
    emailPlatform === 'microsoft' ? { ...config, microsoftAuthMethod } : { ...config };

  const handleTestConnection = async () => {
    // Validate required fields before testing
    if (!config.fromEmail) {
      toast.error('Enter the From email address');
      return;
    }

    if (!isValidEmail(config.fromEmail)) {
      toast.error('Enter a valid email address');
      return;
    }

    if (emailPlatform === 'cloudflare') {
      const missingFields = [];
      if (!config.cloudflareAccountId) missingFields.push('Account ID');
      if (!config.cloudflareApiToken) missingFields.push('API Token');
      if (missingFields.length > 0) {
        toast.error(`Missing required Cloudflare fields: ${missingFields.join(', ')}`);
        return;
      }
    }

    if (emailPlatform === 'selfhosted') {
      const problem = smtpCredentialProblem(config);
      if (problem) {
        toast.error(problem);
        return;
      }
    }

    if (emailPlatform === 'gmail' && !config.googleAppPassword?.trim()) {
      toast.error('Enter your Google App Password');
      return;
    }

    if (emailPlatform === 'microsoft') {
      const problem = microsoftCredentialProblem(config, microsoftAuthMethod);
      if (problem) {
        toast.error(problem);
        return;
      }
    }

    setTestingConnection(true);
    setConnectionTested(false);
    setTestFailure(null);

    try {
      // Test email connection with real API call
      const response = await apiClient.testEmailConnection({
        platform: emailPlatform || 'other',
        config: outboundConfig(),
      });

      setTestingConnection(false);

      if (response.error) {
        setTestFailure(response.error);
        toast.error(`Connection test failed: ${response.error}`);
        return;
      }

      if (response.data?.success) {
        setConnectionTested(true);
        toast.success(response.data.message || 'Connection test passed');
      } else {
        const message = response.data?.message || 'Connection test failed';
        setTestFailure(message);
        toast.error(message);
      }
    } catch (err: unknown) {
      setTestingConnection(false);
      const errorMessage = getErrorMessage(err, 'Could not test the email connection');
      setTestFailure(errorMessage);
      toast.error(errorMessage);
    }
  };

  const handleContinue = async () => {
    lastAction.current = 'continue';
    // Validate required fields
    if (!config.fromEmail) {
      toast.error('Enter the From email address');
      return;
    }

    if (!isValidEmail(config.fromEmail)) {
      toast.error('Enter a valid email address');
      return;
    }

    if (emailPlatform === 'cloudflare') {
      const missingFields = [];
      if (!config.cloudflareAccountId) missingFields.push('Account ID');
      if (!config.cloudflareApiToken) missingFields.push('API Token');
      if (missingFields.length > 0) {
        toast.error(`Missing required Cloudflare fields: ${missingFields.join(', ')}`);
        return;
      }
    }

    if (emailPlatform === 'selfhosted') {
      const problem = smtpCredentialProblem(config);
      if (problem) {
        toast.error(problem);
        return;
      }
    }

    if (emailPlatform === 'gmail' && !config.googleAppPassword?.trim()) {
      toast.error('Enter your Google App Password');
      return;
    }

    if (emailPlatform === 'microsoft') {
      const problem = microsoftCredentialProblem(config, microsoftAuthMethod);
      if (problem) {
        toast.error(problem);
        return;
      }
    }

    if (
      testFailure &&
      !(await confirm({
        title: 'Save settings that failed the test?',
        message: (
          <>
            These settings failed their connection test: {testFailure} You can save them and fix them later in Settings
            → Email, but no email will be sent until the connection works.
          </>
        ),
        confirmLabel: 'Save anyway',
        cancelLabel: 'Fix the settings',
        variant: 'warning',
      }))
    ) {
      return;
    }

    const { data, error: _apiError } = await executeSave(
      async () => {
        // SECURITY CRITICAL: Send email config to server (NOT sessionStorage!)
        // Passwords, API keys, and secrets will be encrypted server-side
        const response = await apiClient.saveEmailConfig({
          platform: emailPlatform || 'other',
          config: outboundConfig(),
        });

        if (response.error) {
          throw new Error(response.error);
        }

        return response;
      },
      {
        step: 'Email Configuration',
        action: 'Save email configuration',
        userContext: `Platform: ${emailPlatform}, From: ${config.fromEmail}`,
      }
    );

    if (data) {
      // SECURITY: Clear sensitive data from memory
      setConfig({
        smtpEncryption: 'tls',
        smtpPort: '587',
      });

      toast.success('Email settings saved');

      // Navigate to next step (file storage selection)
      void navigate(nextStepPath('email'));
    }
  };

  const handleSkip = async () => {
    lastAction.current = 'skip';
    // Record "set up later", as the platform page's own Skip card does. This
    // used to navigate only, leaving the provider just chosen as the wizard's
    // answer, so the send-off reported "SMTP" for email nobody had set up.
    const { data } = await executeSave(
      async () => {
        const response = await apiClient.saveEmailConfig({ platform: 'other', config: {} });
        if (response.error) throw new Error(response.error);
        return response;
      },
      { step: 'Email Configuration', action: 'Skip email configuration' }
    );
    if (!data) return;
    skipping.current = true;
    setEmailPlatform('other');
    toast.success('Email skipped. You can set it up later in Settings.');
    void navigate(nextStepPath('email'));
  };

  const currentYear = new Date().getFullYear();

  // Render different forms based on platform
  const renderPlatformFields = () => {
    switch (emailPlatform) {
      case 'gmail':
        return (
          <>
            <div className="alert-info mb-6">
              <div className="flex items-start space-x-3">
                <AlertCircle aria-hidden="true" className="text-theme-alert-info-icon mt-0.5 h-5 w-5 shrink-0" />
                <div>
                  <p className="text-theme-alert-info-title mb-1 text-sm font-medium">Gmail / Google Workspace</p>
                  <p className="text-theme-alert-info-text text-sm">
                    The Logbook signs in to smtp.gmail.com as the From address above using a Google App Password. 2-Step
                    Verification must be turned on for that account.
                  </p>
                </div>
              </div>
            </div>

            <div>
              <label
                htmlFor="email-google-app-password"
                className="text-theme-text-secondary mb-2 block text-sm font-semibold"
              >
                Google App Password <span className="text-theme-accent-red">*</span>
              </label>
              <input
                id="email-google-app-password"
                type="password"
                autoComplete="off"
                value={config.googleAppPassword || ''}
                onChange={(e) => handleInputChange('googleAppPassword', e.target.value)}
                placeholder="xxxx xxxx xxxx xxxx"
                className="form-input placeholder-theme-text-muted py-3"
              />
            </div>

            <div className="bg-theme-surface-secondary text-theme-text-secondary mt-4 rounded-lg p-4 text-sm">
              <p className="text-theme-text-primary mb-2 font-medium">How to create an App Password:</p>
              <ol className="list-inside list-decimal space-y-1">
                <li>Enable 2-Step Verification on the Google account</li>
                <li>Go to Google Account Security settings</li>
                <li>Select &ldquo;App passwords&rdquo;</li>
                <li>Generate a new app password for &ldquo;Mail&rdquo;</li>
                <li>Copy the 16-character password here</li>
              </ol>
              <a
                href="https://myaccount.google.com/apppasswords"
                target="_blank"
                rel="noopener noreferrer"
                className="text-theme-alert-info-icon hover:text-theme-alert-info-title mt-2 inline-block underline"
              >
                Create App Password →
              </a>
            </div>

            <div className="bg-theme-surface-secondary text-theme-text-secondary mt-4 rounded-lg p-4 text-sm">
              <p className="text-theme-text-primary mb-2 font-medium">Before you rely on it:</p>
              <ul className="list-inside list-disc space-y-1">
                {GMAIL_SENDING_NOTES.map((note) => (
                  <li key={note}>{note}</li>
                ))}
              </ul>
            </div>
          </>
        );

      case 'microsoft':
        return (
          <>
            <div className="alert-info mb-6">
              <div className="flex items-start space-x-3">
                <AlertCircle aria-hidden="true" className="text-theme-alert-info-icon mt-0.5 h-5 w-5 shrink-0" />
                <div>
                  <p className="text-theme-alert-info-title mb-1 text-sm font-medium">Microsoft 365 / Outlook</p>
                  <p className="text-theme-alert-info-text text-sm">
                    The Logbook signs in to smtp.office365.com as the From address above. SMTP AUTH must be enabled for
                    that mailbox in Exchange Online either way.
                  </p>
                </div>
              </div>
            </div>

            <div className="mb-6">
              <p id="email-microsoft-auth-label" className="text-theme-text-secondary mb-2 block text-sm font-semibold">
                Authentication
              </p>
              <div
                role="group"
                aria-labelledby="email-microsoft-auth-label"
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
                    onClick={() => handleInputChange('microsoftAuthMethod', m.id)}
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

            {microsoftAuthMethod === MicrosoftAuthMethod.OAUTH ? (
              <>
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <div>
                    <label
                      htmlFor="email-microsoft-tenant-id"
                      className="text-theme-text-secondary mb-2 block text-sm font-semibold"
                    >
                      Directory (tenant) ID <span className="text-theme-accent-red">*</span>
                    </label>
                    <input
                      spellCheck={false}
                      id="email-microsoft-tenant-id"
                      type="text"
                      autoComplete="off"
                      value={config.microsoftTenantId || ''}
                      onChange={(e) => handleInputChange('microsoftTenantId', e.target.value)}
                      placeholder="00000000-0000-0000-0000-000000000000"
                      className="form-input placeholder-theme-text-muted py-3"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="email-microsoft-client-id"
                      className="text-theme-text-secondary mb-2 block text-sm font-semibold"
                    >
                      Application (client) ID <span className="text-theme-accent-red">*</span>
                    </label>
                    <input
                      spellCheck={false}
                      id="email-microsoft-client-id"
                      type="text"
                      autoComplete="off"
                      value={config.microsoftClientId || ''}
                      onChange={(e) => handleInputChange('microsoftClientId', e.target.value)}
                      placeholder="00000000-0000-0000-0000-000000000000"
                      className="form-input placeholder-theme-text-muted py-3"
                    />
                  </div>
                </div>

                <div className="mt-4">
                  <label
                    htmlFor="email-microsoft-client-secret"
                    className="text-theme-text-secondary mb-2 block text-sm font-semibold"
                  >
                    Client secret <span className="text-theme-accent-red">*</span>
                  </label>
                  <input
                    id="email-microsoft-client-secret"
                    type="password"
                    autoComplete="off"
                    value={config.microsoftClientSecret || ''}
                    onChange={(e) => handleInputChange('microsoftClientSecret', e.target.value)}
                    placeholder="Secret value from Entra ID"
                    className="form-input placeholder-theme-text-muted py-3"
                  />
                </div>

                <div className="bg-theme-surface-secondary text-theme-text-secondary mt-4 rounded-lg p-4 text-sm">
                  <p className="text-theme-text-primary mb-2 font-medium">How to register the application:</p>
                  <ol className="list-inside list-decimal space-y-1">
                    <li>In Entra ID, register a new application and copy its tenant and client IDs</li>
                    <li>Add the SMTP.SendAsApp application permission for Office 365 Exchange Online</li>
                    <li>Grant admin consent for that permission</li>
                    <li>Create a client secret and copy its value — it is shown only once</li>
                    <li>
                      In Exchange Online PowerShell, have your Exchange administrator register the application&apos;s
                      service principal — an Entra ID registration on its own is not visible to Exchange, and without
                      this step the token is issued but sign-in still fails
                    </li>
                    <li>Have that administrator grant the application SendAs on this mailbox</li>
                  </ol>
                  <a
                    href="https://entra.microsoft.com/"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-theme-alert-info-icon hover:text-theme-alert-info-title mt-2 inline-block underline"
                  >
                    Open Entra ID →
                  </a>
                </div>
              </>
            ) : (
              <>
                <div>
                  <label
                    htmlFor="email-microsoft-app-password"
                    className="text-theme-text-secondary mb-2 block text-sm font-semibold"
                  >
                    Microsoft 365 App Password <span className="text-theme-accent-red">*</span>
                  </label>
                  <input
                    id="email-microsoft-app-password"
                    type="password"
                    autoComplete="off"
                    value={config.microsoftAppPassword || ''}
                    onChange={(e) => handleInputChange('microsoftAppPassword', e.target.value)}
                    placeholder="App password for the sending mailbox"
                    className="form-input placeholder-theme-text-muted py-3"
                  />
                </div>

                <div className="alert-warning text-theme-text-secondary mt-4 text-sm">
                  An App Password is Basic authentication. Microsoft disables it by default for existing tenants at the
                  end of December 2026 and does not offer it to tenants created after that, so this mailbox will stop
                  sending unless it moves to an app registration.
                </div>

                <div className="bg-theme-surface-secondary text-theme-text-secondary mt-4 rounded-lg p-4 text-sm">
                  <p className="text-theme-text-primary mb-2 font-medium">How to set up the mailbox:</p>
                  <ol className="list-inside list-decimal space-y-1">
                    <li>In the Microsoft 365 admin center, open the sending mailbox</li>
                    <li>Under Mail → Email apps, make sure &ldquo;Authenticated SMTP&rdquo; is enabled</li>
                    <li>If the account uses multi-factor sign-in, create an App Password from its security settings</li>
                    <li>Paste that password here</li>
                  </ol>
                  <a
                    href="https://account.microsoft.com/security"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-theme-alert-info-icon hover:text-theme-alert-info-title mt-2 inline-block underline"
                  >
                    Microsoft account security →
                  </a>
                </div>
              </>
            )}
          </>
        );

      case 'selfhosted':
        return (
          <>
            <div className="space-y-4">
              <div>
                <label
                  htmlFor="onboarding-smtp-quick-fill"
                  className="text-theme-text-secondary mb-2 block text-sm font-semibold"
                >
                  Fill in settings for a known provider
                </label>
                <select
                  id="onboarding-smtp-quick-fill"
                  // Shows the provider whose settings were filled in. It was
                  // pinned to "", so after choosing iCloud the box read "My own
                  // mail server" above iCloud's host and iCloud's hint.
                  value={quickFillPreset}
                  onChange={(e) => {
                    const preset = findSmtpProviderPreset(e.target.value);
                    if (!preset) {
                      // Back to "my own server": drop the provider's hint, and
                      // leave the typed server details for the operator to edit.
                      setQuickFillPreset('');
                      return;
                    }
                    setQuickFillPreset(preset.id);
                    // Server details only — the credentials below are the
                    // department's own and are never filled in for them.
                    setConfig((prev) => ({
                      ...prev,
                      smtpHost: preset.host,
                      smtpPort: String(preset.port),
                      smtpEncryption: preset.encryption,
                    }));
                    setConnectionTested(false);
                    setTestFailure(null);
                  }}
                  className="form-input py-3"
                >
                  <option value="">My own mail server, or a provider not listed…</option>
                  {SMTP_PROVIDER_PRESETS.map((preset) => (
                    <option key={preset.id} value={preset.id}>
                      {preset.label}
                    </option>
                  ))}
                </select>
                {quickFill && (
                  <div className="alert-info mt-3 text-sm">
                    <p className="mb-1 font-medium">{quickFill.label}</p>
                    <p>Username: {quickFill.usernameHint}</p>
                    <p className="mt-1">{quickFill.credentialHint}</p>
                    {quickFill.helpUrl && (
                      <a
                        href={quickFill.helpUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-theme-accent-blue mt-1 inline-block underline"
                      >
                        Open provider settings
                      </a>
                    )}
                  </div>
                )}
              </div>

              <div>
                <label htmlFor="email-smtp-host" className="text-theme-text-secondary mb-2 block text-sm font-semibold">
                  SMTP Host <span className="text-theme-accent-red">*</span>
                </label>
                <input
                  spellCheck={false}
                  id="email-smtp-host"
                  type="text"
                  value={config.smtpHost || ''}
                  onChange={(e) => handleInputChange('smtpHost', e.target.value)}
                  placeholder="mail.yourdomain.com"
                  className="form-input placeholder-theme-text-muted py-3"
                />
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label
                    htmlFor="email-smtp-port"
                    className="text-theme-text-secondary mb-2 block text-sm font-semibold"
                  >
                    Port <span className="text-theme-accent-red">*</span>
                  </label>
                  <input
                    id="email-smtp-port"
                    type="number"
                    inputMode="numeric"
                    value={config.smtpPort || ''}
                    onChange={(e) => handleInputChange('smtpPort', e.target.value)}
                    placeholder="587"
                    className="form-input placeholder-theme-text-muted py-3"
                  />
                </div>

                <div>
                  <label
                    htmlFor="email-smtp-encryption"
                    className="text-theme-text-secondary mb-2 block text-sm font-semibold"
                  >
                    Encryption <span className="text-theme-accent-red">*</span>
                  </label>
                  <select
                    id="email-smtp-encryption"
                    value={config.smtpEncryption || 'tls'}
                    onChange={(e) => handleInputChange('smtpEncryption', e.target.value)}
                    className="form-input py-3"
                  >
                    <option value="tls">TLS (STARTTLS)</option>
                    <option value="ssl">SSL</option>
                    <option value="none">None</option>
                  </select>
                </div>
              </div>

              <div>
                <label
                  htmlFor="email-smtp-username"
                  className="text-theme-text-secondary mb-2 block text-sm font-semibold"
                >
                  Username{' '}
                  <span className="text-theme-text-muted font-normal">
                    (leave blank if the server needs no sign-in)
                  </span>
                </label>
                <input
                  spellCheck={false}
                  id="email-smtp-username"
                  type="text"
                  value={config.smtpUsername || ''}
                  onChange={(e) => handleInputChange('smtpUsername', e.target.value)}
                  placeholder="notifications@yourdomain.com"
                  className="form-input placeholder-theme-text-muted py-3"
                />
              </div>

              <div>
                <label
                  htmlFor="email-smtp-password"
                  className="text-theme-text-secondary mb-2 block text-sm font-semibold"
                >
                  Password{' '}
                  <span className="text-theme-text-muted font-normal">(required when a username is entered)</span>
                </label>
                <input
                  autoComplete="new-password"
                  id="email-smtp-password"
                  type="password"
                  value={config.smtpPassword || ''}
                  onChange={(e) => handleInputChange('smtpPassword', e.target.value)}
                  placeholder="••••••••"
                  className="form-input placeholder-theme-text-muted py-3"
                />
              </div>
            </div>

            <div className="bg-theme-surface-secondary text-theme-text-secondary mt-4 rounded-lg p-4 text-sm">
              <p className="text-theme-text-primary mb-2 font-medium">Common SMTP Ports:</p>
              <ul className="space-y-1">
                <li>
                  • <span className="text-theme-accent-green">587</span> - TLS/STARTTLS (recommended)
                </li>
                <li>
                  • <span className="text-theme-accent-blue">465</span> - SSL
                </li>
                <li>
                  • <span className="text-theme-accent-yellow">25</span> - Unencrypted (not recommended)
                </li>
              </ul>
            </div>
          </>
        );

      case 'cloudflare':
        return (
          <>
            <div className="alert-info mb-6">
              <div className="flex items-start space-x-3">
                <AlertCircle aria-hidden="true" className="text-theme-alert-info-icon mt-0.5 h-5 w-5 shrink-0" />
                <div>
                  <p className="text-theme-alert-info-title mb-1 text-sm font-medium">Cloudflare Email Service</p>
                  <p className="text-theme-alert-info-text text-sm">
                    Sends transactional email via Cloudflare's REST API. Your domain's DNS must be managed by
                    Cloudflare.
                  </p>
                </div>
              </div>
            </div>

            <div className="space-y-4">
              <div>
                <label
                  htmlFor="email-cloudflare-account-id"
                  className="text-theme-text-secondary mb-2 block text-sm font-semibold"
                >
                  Account ID <span className="text-theme-accent-red">*</span>
                </label>
                <input
                  spellCheck={false}
                  id="email-cloudflare-account-id"
                  type="text"
                  value={config.cloudflareAccountId || ''}
                  onChange={(e) => handleInputChange('cloudflareAccountId', e.target.value)}
                  placeholder="xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx"
                  className="form-input placeholder-theme-text-muted py-3"
                />
              </div>

              <div>
                <label
                  htmlFor="email-cloudflare-api-token"
                  className="text-theme-text-secondary mb-2 block text-sm font-semibold"
                >
                  API Token <span className="text-theme-accent-red">*</span>
                </label>
                <input
                  autoComplete="new-password"
                  id="email-cloudflare-api-token"
                  type="password"
                  value={config.cloudflareApiToken || ''}
                  onChange={(e) => handleInputChange('cloudflareApiToken', e.target.value)}
                  placeholder="API token with email sending permission"
                  className="form-input placeholder-theme-text-muted py-3"
                />
              </div>
            </div>

            <div className="bg-theme-surface-secondary text-theme-text-secondary mt-4 rounded-lg p-4 text-sm">
              <p className="text-theme-text-primary mb-2 font-medium">How to get Cloudflare credentials:</p>
              <ol className="list-inside list-decimal space-y-1">
                <li>Sign in to the Cloudflare dashboard</li>
                <li>Copy your Account ID from the Overview page sidebar</li>
                <li>Go to My Profile → API Tokens → Create Token</li>
                <li>Create a token with the Email Sending permission</li>
                <li>Enable Email Routing on your domain</li>
              </ol>
            </div>
          </>
        );

      default:
        return null;
    }
  };

  return (
    <div className="from-theme-bg-from via-theme-bg-via to-theme-bg-to safe-top flex min-h-screen flex-col bg-linear-to-br">
      <OnboardingHeader
        departmentName={departmentName}
        logoPreview={logoPreview}
        icon={<Mail aria-hidden="true" className="h-6 w-6 text-white" />}
      />

      {/* Main Content */}
      <main id="main-content" tabIndex={-1} className="flex flex-1 items-center justify-center p-4 py-8">
        <div className="w-full max-w-3xl">
          {/* Navigation Buttons */}
          <div className="mb-6 flex items-center justify-between">
            <BackButton to={stepPath('email')} />
            <ResetProgressButton />
          </div>

          {/* Page Header */}
          <div className="mb-8 text-center">
            <div className="mb-4 inline-flex h-16 w-16 items-center justify-center rounded-full bg-blue-600">
              <Mail aria-hidden="true" className="h-8 w-8 text-white" />
            </div>
            <h2 className="text-theme-text-primary mb-3 text-4xl font-bold md:text-5xl">
              Configure{' '}
              {emailPlatform === 'gmail'
                ? 'Gmail'
                : emailPlatform === 'microsoft'
                  ? 'Microsoft 365'
                  : emailPlatform === 'cloudflare'
                    ? 'Cloudflare'
                    : 'SMTP'}{' '}
              Email
            </h2>
            <p className="text-theme-text-secondary text-xl">Set up email notifications for your department</p>
          </div>

          {/* Configuration Form */}
          <div className="card space-y-6 p-8">
            {/* Common Fields */}
            <div>
              <label htmlFor="email-from-email" className="text-theme-text-secondary mb-2 block text-sm font-semibold">
                From Email Address <span className="text-theme-accent-red">*</span>
              </label>
              <input
                autoComplete="off"
                spellCheck={false}
                id="email-from-email"
                type="email"
                value={config.fromEmail || ''}
                onChange={(e) => handleInputChange('fromEmail', e.target.value)}
                placeholder="notifications@yourdomain.com"
                className="form-input placeholder-theme-text-muted py-3"
                aria-describedby="email-from-email-help"
              />
              <p id="email-from-email-help" className="text-theme-text-muted mt-1 text-xs">
                The address notifications are sent from
              </p>
            </div>

            <div>
              <label htmlFor="email-from-name" className="text-theme-text-secondary mb-2 block text-sm font-semibold">
                From Name
              </label>
              <input
                id="email-from-name"
                type="text"
                value={config.fromName || ''}
                onChange={(e) => handleInputChange('fromName', e.target.value)}
                placeholder={departmentName}
                className="form-input placeholder-theme-text-muted py-3"
                aria-describedby="email-from-name-help"
              />
              <p id="email-from-name-help" className="text-theme-text-muted mt-1 text-xs">
                The name members see on outgoing emails. Defaults to your department name.
              </p>
            </div>

            {/* Platform-specific fields */}
            {renderPlatformFields()}

            {/* Test Connection Button */}
            <div className="border-theme-nav-border border-t pt-4">
              <button
                onClick={() => {
                  void handleTestConnection();
                }}
                disabled={testingConnection || !config.fromEmail}
                className={`flex w-full items-center justify-center rounded-lg px-6 py-3 font-semibold transition duration-300 ${
                  connectionTested
                    ? 'bg-green-700 text-white hover:bg-green-800'
                    : 'disabled:bg-theme-surface disabled:text-theme-text-muted bg-red-800 text-white hover:bg-red-900'
                }`}
              >
                {testingConnection ? (
                  <>
                    <Loader aria-hidden="true" className="mr-2 h-5 w-5 animate-spin" />
                    Testing Connection…
                  </>
                ) : connectionTested ? (
                  <>
                    <Check className="mr-2 h-5 w-5" />
                    Connection Test Passed
                  </>
                ) : (
                  'Test Email Connection'
                )}
              </button>
              <p className="text-theme-text-muted mt-2 text-center text-sm">
                Checks that The Logbook can connect and sign in. No email is sent.
              </p>
              {testFailure && (
                <div role="alert" className="alert-warning mt-3 text-sm">
                  <p className="font-semibold">The connection test failed</p>
                  <p className="mt-1">{testFailure}</p>
                  <p className="mt-1">
                    You can still save these settings and fix them later in Settings → Email, but no email will be sent
                    until the connection works.
                  </p>
                </div>
              )}
            </div>
          </div>

          {/* Error Alert */}
          {saveError && (
            <div className="mt-6">
              <ErrorAlert
                message={saveError}
                canRetry={canRetrySave}
                onRetry={() => void (lastAction.current === 'skip' ? handleSkip() : handleContinue())}
                onDismiss={clearSaveError}
              />
            </div>
          )}

          {/* Action Buttons */}
          <div className="mt-8 flex gap-4">
            <button
              onClick={() => void handleSkip()}
              disabled={isSaving}
              className="bg-theme-surface hover:bg-theme-surface-hover text-theme-text-primary flex-1 rounded-lg px-6 py-3 font-semibold transition duration-300 disabled:cursor-not-allowed disabled:opacity-50"
            >
              Skip for Now
            </button>
            <button
              onClick={() => {
                void handleContinue();
              }}
              disabled={isSaving}
              className="flex-1 transform rounded-lg bg-linear-to-r from-red-700 to-orange-700 px-6 py-3 font-semibold text-white shadow-lg transition duration-300 hover:scale-105 hover:from-red-800 hover:to-orange-800 hover:shadow-xl disabled:transform-none disabled:cursor-not-allowed disabled:opacity-50"
            >
              {isSaving ? 'Saving…' : 'Continue'}
            </button>
          </div>

          {/* Progress Indicator */}
          <ProgressIndicator step="email" className="border-theme-nav-border mt-6 border-t pt-6" />

          {/* Auto-Save Notification */}
          <AutoSaveNotification showTimestamp lastSaved={lastSaved} className="mt-4" />
        </div>
      </main>

      {/* Footer */}
      <footer className="bg-theme-nav-bg border-theme-nav-border border-t px-6 py-4 backdrop-blur-xs">
        <div className="mx-auto max-w-7xl text-center">
          <p className="text-theme-text-secondary text-sm">
            © {currentYear} {departmentName}. All rights reserved.
          </p>
          <p className="text-theme-text-muted mt-1 text-xs">Powered by The Logbook</p>
        </div>
      </footer>
    </div>
  );
};

export default EmailConfiguration;
