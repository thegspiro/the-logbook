import React, { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, CheckCircle2, Loader2, Shield, Key, Lock, Info } from 'lucide-react';
import { organizationService } from '../../services/api';
import type { AuthServerStatus, AuthSettings } from '../../types/user';

/** What the server's .env needs for each provider, as the backend checks it. */
const SSO_PROVIDERS: Record<keyof AuthServerStatus, { name: string; env: string[] }> = {
  google: {
    name: 'Google',
    env: ['GOOGLE_OAUTH_ENABLED', 'GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET', 'GOOGLE_REDIRECT_URI'],
  },
  microsoft: {
    name: 'Microsoft',
    env: [
      'AZURE_AD_ENABLED',
      'AZURE_AD_TENANT_ID',
      'AZURE_AD_CLIENT_ID',
      'AZURE_AD_CLIENT_SECRET',
      'AZURE_AD_REDIRECT_URI',
    ],
  },
  authentik: {
    name: 'Authentik',
    env: [
      'AUTHENTIK_ENABLED',
      'AUTHENTIK_ISSUER_URL',
      'AUTHENTIK_CLIENT_ID',
      'AUTHENTIK_CLIENT_SECRET',
      'AUTHENTIK_REDIRECT_URI',
    ],
  },
};

const isSsoProvider = (provider: string): provider is keyof AuthServerStatus =>
  provider === 'google' || provider === 'microsoft' || provider === 'authentik';

const ServerSetupStatus: React.FC<{ provider: keyof AuthServerStatus }> = ({ provider }) => {
  const [status, setStatus] = useState<AuthServerStatus | 'loading' | 'failed'>('loading');

  const load = useCallback(async () => {
    setStatus('loading');
    try {
      setStatus(await organizationService.getAuthServerStatus());
    } catch {
      setStatus('failed');
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const { name, env } = SSO_PROVIDERS[provider];

  if (status === 'loading') {
    return (
      <p role="status" className="text-theme-text-muted flex items-center gap-2 text-sm">
        <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
        Checking whether the server is set up for {name}...
      </p>
    );
  }

  if (status === 'failed') {
    return (
      <div role="alert" className="alert-danger flex flex-wrap items-center justify-between gap-3 text-sm">
        <p>Could not check whether the server is set up for {name}.</p>
        <button type="button" className="btn-secondary btn-sm" onClick={() => void load()}>
          Try again
        </button>
      </div>
    );
  }

  if (status[provider]) {
    return (
      <div role="status" className="alert-success flex items-start gap-3">
        <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0" aria-hidden="true" />
        <div className="text-sm">
          <p className="font-medium">The server is set up for {name}</p>
          <p className="mt-1">
            All of its {name} settings are filled in. They have not been tested with {name}, so try the button on the
            sign-in page after you save.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div role="status" className="alert-warning flex items-start gap-3">
      <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0" aria-hidden="true" />
      <div className="min-w-0 text-sm">
        <p className="font-medium">The server is not set up for {name} yet</p>
        <p className="mt-1">
          The server administrator sets these in the server&apos;s .env file, then runs{' '}
          <code>docker compose up -d</code> to apply them. Until all of them are set, members keep signing in with their
          passwords and can reset them.
        </p>
        <ul className="mt-2 space-y-1">
          {env.map((key) => (
            <li key={key}>
              <code className="break-all">{key}</code>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
};

interface AuthSettingsSectionProps {
  authSettings: AuthSettings;
  onAuthSettingsChange: React.Dispatch<React.SetStateAction<AuthSettings>>;
  savingAuth: boolean;
  onSave: () => void;
}

const AuthSettingsSection: React.FC<AuthSettingsSectionProps> = ({
  authSettings,
  onAuthSettingsChange,
  savingAuth,
  onSave,
}) => {
  return (
    <div className="space-y-6">
      <div>
        <h3 className="text-theme-text-primary text-lg font-semibold">Authentication</h3>
        <p className="text-theme-text-muted mt-1 text-sm">Choose how members sign in.</p>
      </div>

      {/* Info banner */}
      <div className="border-theme-accent-blue/20 bg-theme-accent-blue-muted flex items-start gap-3 rounded-lg border p-4">
        <Info className="text-theme-accent-blue mt-0.5 h-5 w-5 shrink-0" />
        <p className="text-theme-text-secondary text-sm">
          First set during onboarding. Choosing a single sign-on provider adds its button to the sign-in page once the
          server is set up for it. From then on members reset their password with that provider, not here.
        </p>
      </div>

      {/* Provider selection */}
      <div>
        <p id="auth-provider-heading" className="text-theme-text-primary mb-2 block text-sm font-medium">
          Authentication Provider
        </p>
        <div role="group" aria-labelledby="auth-provider-heading" className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          {(
            [
              { id: 'google', label: 'Google OAuth', icon: <Shield className="h-4 w-4" /> },
              { id: 'microsoft', label: 'Microsoft AD', icon: <Shield className="h-4 w-4" /> },
              { id: 'authentik', label: 'Authentik SSO', icon: <Key className="h-4 w-4" /> },
              { id: 'local', label: 'Local Passwords', icon: <Lock className="h-4 w-4" /> },
            ] as const
          ).map((p) => (
            <button
              key={p.id}
              type="button"
              aria-pressed={authSettings.provider === p.id}
              onClick={() => onAuthSettingsChange((s) => ({ ...s, provider: p.id }))}
              className={`flex items-center gap-2 rounded-lg border-2 px-3 py-2.5 text-sm font-medium transition-colors ${
                authSettings.provider === p.id
                  ? 'border-theme-accent-blue bg-theme-accent-blue-muted text-theme-accent-blue'
                  : 'border-theme-surface-border text-theme-text-secondary hover:border-theme-surface-hover'
              }`}
            >
              {p.icon}
              {p.label}
            </button>
          ))}
        </div>
      </div>

      {isSsoProvider(authSettings.provider) && <ServerSetupStatus provider={authSettings.provider} />}

      {/* Local passwords info */}
      {authSettings.provider === 'local' && (
        <div className="border-theme-surface-border border-t pt-4">
          <div className="border-theme-accent-green/20 bg-theme-accent-green-muted flex items-start gap-3 rounded-lg border p-4">
            <Lock className="text-theme-accent-green mt-0.5 h-5 w-5 shrink-0" />
            <div>
              <p className="text-theme-text-primary text-sm font-medium">Local Password Authentication</p>
              <p className="text-theme-text-secondary mt-1 text-sm">
                Passwords are securely hashed with Argon2id and stored internally. No external authentication services
                are required. Admins manage user accounts directly in the system.
              </p>
            </div>
          </div>
        </div>
      )}

      {/* Save */}
      <div className="flex justify-end pt-2">
        <button
          onClick={onSave}
          disabled={savingAuth}
          className="btn-info inline-flex items-center gap-2 rounded-md text-sm font-medium disabled:cursor-not-allowed disabled:opacity-50"
        >
          {savingAuth && <Loader2 className="h-4 w-4 animate-spin" />}
          {savingAuth ? 'Saving...' : 'Save Authentication Settings'}
        </button>
      </div>
    </div>
  );
};

export default AuthSettingsSection;
