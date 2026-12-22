import React, { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router';
import { HardDrive, ShieldCheck } from 'lucide-react';
import toast from 'react-hot-toast';
import { apiClient } from '../services/api-client';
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
import { nextStepPath, stepPath } from '../config/steps';

const inputClass = 'form-input px-3';
const labelClass = 'form-label-sm';

interface FileStorageConfig {
  googleDriveServiceAccountKey?: string;
  googleDriveSharedDriveId?: string;
  googleDriveFolderId?: string;

  oneDriveTenantId?: string;
  oneDriveClientId?: string;
  oneDriveClientSecret?: string;
  sharePointSiteUrl?: string;

  s3AccessKeyId?: string;
  s3SecretAccessKey?: string;
  s3BucketName?: string;
  s3Region?: string;
  s3EndpointUrl?: string;

  localStoragePath?: string;
}

type FieldSpec = {
  key: keyof FileStorageConfig;
  label: string;
  placeholder?: string;
  secret?: boolean;
  /** Pasted rather than typed (a JSON key file), so a text area. */
  multiline?: boolean;
  required?: boolean;
  help?: string;
  fullWidth?: boolean;
};

interface PlatformSpec {
  title: string;
  /** What the platform does with these settings, under the heading. */
  summary: string;
  /** A caveat the operator must read before relying on the platform. */
  notice?: string;
  fields: FieldSpec[];
}

/**
 * Per-platform credential fields. Keys are camelCase and map to the snake_case
 * FileStorageSettings fields when the session is persisted at completion.
 */
const PLATFORM_FIELDS: Record<string, PlatformSpec> = {
  googledrive: {
    title: 'Google Drive',
    summary:
      'New documents, photos and attachments go to this Shared Drive once the connection test in Settings → Storage passes. Until then they are kept on the server.',
    fields: [
      {
        key: 'googleDriveServiceAccountKey',
        label: 'Service account key (JSON)',
        secret: true,
        multiline: true,
        required: true,
        fullWidth: true,
        help: 'Paste the whole key file Google Cloud downloaded for the service account.',
      },
      {
        key: 'googleDriveSharedDriveId',
        label: 'Shared Drive ID',
        required: true,
        fullWidth: true,
        help: 'From the drive’s address: drive.google.com/drive/folders/<ID>. Add the service account to it as a Content manager.',
      },
      {
        key: 'googleDriveFolderId',
        label: 'Folder ID (optional)',
        help: 'A folder in that Shared Drive for the department’s files. Leave blank to use the drive’s root.',
        fullWidth: true,
      },
    ],
  },
  onedrive: {
    title: 'OneDrive / SharePoint',
    summary: 'These details are saved for when OneDrive / SharePoint is connected.',
    notice:
      'OneDrive / SharePoint is not connected yet: every file stays in the server’s upload folder whatever is entered here. Include that folder in your backups.',
    fields: [
      { key: 'oneDriveTenantId', label: 'Tenant ID', required: true },
      { key: 'oneDriveClientId', label: 'Client ID', required: true },
      { key: 'oneDriveClientSecret', label: 'Client Secret', secret: true, required: true, fullWidth: true },
      {
        key: 'sharePointSiteUrl',
        label: 'SharePoint Site URL',
        placeholder: 'https://contoso.sharepoint.com/sites/fire',
        help: 'Only needed if documents live in a SharePoint document library.',
        fullWidth: true,
      },
    ],
  },
  s3: {
    title: 'Amazon S3',
    summary:
      'New documents, photos and attachments go to this bucket once the connection test in Settings → Storage passes. Until then they are kept on the server.',
    fields: [
      { key: 's3BucketName', label: 'Bucket Name', required: true },
      { key: 's3Region', label: 'Region', placeholder: 'us-east-1', required: true },
      { key: 's3AccessKeyId', label: 'Access Key ID', required: true, fullWidth: true },
      { key: 's3SecretAccessKey', label: 'Secret Access Key', secret: true, required: true, fullWidth: true },
      {
        key: 's3EndpointUrl',
        label: 'Custom Endpoint',
        placeholder: 'https://minio.example.org',
        help: 'Leave blank for AWS. A self-hosted S3-compatible store such as MinIO works only at an endpoint whoever runs this installation has listed in S3_ALLOWED_ENDPOINTS; anything else is refused.',
        fullWidth: true,
      },
    ],
  },
  local: {
    title: 'Local Storage',
    summary: 'Documents, photos and attachments are kept in the server’s upload folder.',
    // The path is stored but nothing reads it (KNOWN_LIMITATIONS, as above):
    // uploads always go to the server's upload folder. Said here rather than
    // left to look like it moved them.
    notice:
      'The server always uses its own upload folder (the uploads volume in Docker). A path entered here is recorded but not used yet — to put files somewhere else, mount that volume there. Include it in your backups.',
    fields: [
      {
        key: 'localStoragePath',
        label: 'Storage Path (not used yet)',
        placeholder: '/var/lib/logbook/uploads',
        help: 'Leave blank. The server keeps files in its own upload folder.',
        fullWidth: true,
      },
    ],
  },
};

/**
 * File storage configuration step.
 *
 * This replaced a placeholder that showed a green checkmark, said
 * "configuration can be done later in Settings", and redirected after two
 * seconds — while discarding the choice entirely. A department that picked S3
 * during setup silently ran on local disk.
 */
const FileStorageConfiguration: React.FC = () => {
  const navigate = useNavigate();
  const departmentName = useOnboardingStore((state) => state.departmentName);
  const logoPreview = useOnboardingStore((state) => state.logoData);
  const lastSaved = useOnboardingStore((state) => state.lastSaved);
  const storedPlatform = useOnboardingStore((state) => state.fileStoragePlatform);

  const [config, setConfig] = useState<FileStorageConfig>({});
  const { execute, isLoading, error, canRetry, clearError } = useApiRequest();
  // Which action the error banner's Retry repeats. A failed Skip retried as
  // Continue saved whatever credentials were typed, or refused for the blank ones.
  const lastAction = useRef<'continue' | 'skip'>('continue');

  const platform = storedPlatform || 'local';
  const spec = PLATFORM_FIELDS[platform];

  // The secrets never come back from the server, so a saved configuration
  // opens as an empty form; saving that again, or "add these later", would
  // overwrite it (ONB2-10). 'checking' holds the form until that is known.
  const [stored, setStored] = useState<'checking' | 'none' | 'saved' | 'unknown'>('checking');
  const [replacing, setReplacing] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setStored('checking');
    setReplacing(false);
    void (async () => {
      const { data, error: loadError } = await apiClient.getSessionData();
      if (cancelled) return;
      const saved = data?.data.file_storage;
      if (loadError || !data) setStored('unknown');
      else setStored(saved?.platform === platform && saved.has_credentials ? 'saved' : 'none');
    })();
    return () => {
      cancelled = true;
    };
  }, [platform]);

  useEffect(() => {
    if (!departmentName) {
      void navigate('/onboarding/start');
    }
  }, [departmentName, navigate]);

  // A platform with no credential form has nothing to ask for.
  useEffect(() => {
    if (departmentName && !spec) {
      void navigate(nextStepPath('file_storage'));
    }
  }, [departmentName, spec, navigate]);

  const missingRequired = (spec?.fields ?? [])
    .filter((field) => field.required)
    // `||` not `??`: an untouched field is '', which must count as missing.
    .filter((field) => !(config[field.key] || '').trim());

  const save = async (payload: FileStorageConfig) => {
    const { error: apiError } = await execute(
      async () => {
        const response = await apiClient.saveFileStorageConfig({
          platform,
          config: payload as Record<string, unknown>,
        });
        if (response.error) {
          throw new Error(response.error);
        }
        return response;
      },
      {
        step: 'File Storage Configuration',
        action: 'Save file storage credentials',
        userContext: `Platform: ${platform}`,
      }
    );
    return !apiError;
  };

  const handleContinue = async () => {
    clearError();
    lastAction.current = 'continue';
    if (missingRequired.length > 0) {
      toast.error(`Fill in ${missingRequired.map((f) => f.label).join(', ')}`);
      return;
    }

    // Trim and drop empties so optional fields aren't stored as ''.
    const cleaned: FileStorageConfig = {};
    for (const field of spec?.fields ?? []) {
      const trimmed = (config[field.key] || '').trim();
      if (trimmed) {
        cleaned[field.key] = trimmed;
      }
    }

    if (!(await save(cleaned))) return;
    toast.success(`${spec?.title} configured`);
    void navigate(nextStepPath('file_storage'));
  };

  const handleSkip = async () => {
    clearError();
    lastAction.current = 'skip';
    // Record the platform choice with no credentials rather than dropping the
    // step: an admin who skips still gets their platform saved, and the
    // Settings page shows exactly what is missing.
    if (!(await save({}))) return;
    if (platform === 'local') {
      toast.success('Using the server’s default storage folder');
    } else {
      toast('Saved without credentials — finish in Settings before uploading files.', {
        icon: '⚠️',
      });
    }
    void navigate(nextStepPath('file_storage'));
  };

  // Moves on without writing, so what is stored stays as it is.
  const handleKeep = () => {
    clearError();
    void navigate(nextStepPath('file_storage'));
  };

  if (!spec) return null;

  const hasSecrets = spec.fields.some((field) => field.secret);
  const showForm = stored === 'none' || stored === 'unknown' || replacing;
  const savedNoun = hasSecrets ? 'credentials' : 'settings';

  return (
    <div className="from-theme-bg-from via-theme-bg-via to-theme-bg-to safe-top flex min-h-screen flex-col bg-linear-to-br">
      <OnboardingHeader
        departmentName={departmentName}
        logoPreview={logoPreview}
        icon={<HardDrive aria-hidden="true" className="h-6 w-6 text-white" />}
      />

      <main id="main-content" tabIndex={-1} className="flex flex-1 items-start justify-center p-4 py-8">
        <div className="w-full max-w-2xl">
          <div className="mb-6 text-center">
            <div className="mx-auto mb-3 flex h-14 w-14 items-center justify-center rounded-2xl bg-red-500/10">
              <HardDrive className="h-7 w-7 text-red-500" aria-hidden="true" />
            </div>
            <h2 className="text-theme-text-primary text-2xl font-bold">Configure {spec.title}</h2>
            <p className="text-theme-text-secondary mx-auto mt-2 max-w-lg text-sm">{spec.summary}</p>
          </div>

          {spec.notice && (
            <div role="note" className="alert-warning mb-4 text-sm">
              {spec.notice}
            </div>
          )}

          {error && (
            <div className="mb-4">
              <ErrorAlert
                message={error}
                canRetry={canRetry}
                onRetry={() => void (lastAction.current === 'skip' ? handleSkip() : handleContinue())}
                onDismiss={clearError}
              />
            </div>
          )}

          {stored === 'checking' && (
            <p role="status" className="text-theme-text-secondary text-center text-sm">
              Checking what is already saved…
            </p>
          )}

          {stored === 'unknown' && (
            <div role="alert" className="alert-warning mb-4 text-sm">
              We could not check whether {spec.title} {savedNoun} are already saved. Continuing from here replaces any
              that are.
            </div>
          )}

          {stored === 'saved' && !replacing && (
            <>
              <section aria-labelledby="storage-saved-heading" className="card p-6">
                <h3
                  id="storage-saved-heading"
                  className="text-theme-text-primary flex items-center gap-2 text-lg font-semibold"
                >
                  <ShieldCheck className="h-5 w-5 shrink-0 text-emerald-500" aria-hidden="true" />
                  {hasSecrets ? 'Credentials already saved' : 'Settings already saved'}
                </h3>
                <p className="text-theme-text-secondary mt-2 text-sm">
                  {hasSecrets
                    ? `Your ${spec.title} credentials were saved earlier. They are never sent back to the browser, so they cannot be shown here.`
                    : `Your ${spec.title} settings were saved earlier.`}{' '}
                  Keep them, or replace them by entering them all again.
                </p>
              </section>
              <div className="mt-6 flex flex-col gap-3 sm:flex-row">
                <button type="button" onClick={handleKeep} className="btn-primary flex-1">
                  Keep saved {savedNoun}
                </button>
                <button type="button" onClick={() => setReplacing(true)} className="btn-secondary flex-1">
                  Replace them
                </button>
              </div>
            </>
          )}

          {showForm && (
            <>
              <div className="card p-6">
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  {spec.fields.map((field) => (
                    <div key={field.key} className={field.fullWidth ? 'sm:col-span-2' : ''}>
                      <label className={labelClass} htmlFor={field.key}>
                        {field.label}
                        {field.required && <span className="text-red-500"> *</span>}
                      </label>
                      {field.multiline ? (
                        <textarea
                          id={field.key}
                          {...(field.help ? { 'aria-describedby': `${field.key}-help` } : {})}
                          rows={5}
                          spellCheck={false}
                          autoComplete="off"
                          className={`${inputClass} font-mono text-xs`}
                          value={config[field.key] || ''}
                          onChange={(e) => setConfig((prev) => ({ ...prev, [field.key]: e.target.value }))}
                          {...(field.placeholder ? { placeholder: field.placeholder } : {})}
                        />
                      ) : (
                        <input
                          id={field.key}
                          {...(field.help ? { 'aria-describedby': `${field.key}-help` } : {})}
                          type={field.secret ? 'password' : 'text'}
                          autoComplete={field.secret ? 'new-password' : 'off'}
                          className={inputClass}
                          value={config[field.key] || ''}
                          onChange={(e) => setConfig((prev) => ({ ...prev, [field.key]: e.target.value }))}
                          {...(field.placeholder ? { placeholder: field.placeholder } : {})}
                        />
                      )}
                      {field.help && (
                        <p id={`${field.key}-help`} className="text-theme-text-muted mt-1 text-[11px]">
                          {field.help}
                        </p>
                      )}
                    </div>
                  ))}
                </div>

                {/* Only where there is a secret to encrypt — Local Storage has none. */}
                {hasSecrets && (
                  <div className="border-theme-surface-border mt-5 flex items-start gap-2 border-t pt-4">
                    <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-emerald-500" aria-hidden="true" />
                    <p className="text-theme-text-muted text-xs">
                      Secrets are encrypted with AES-256 before they are stored, and are never sent back to the browser
                      once saved.
                    </p>
                  </div>
                )}
              </div>

              <div className="mt-6 flex flex-col gap-3 sm:flex-row">
                <button
                  onClick={() => void handleContinue()}
                  disabled={isLoading}
                  className="btn-primary flex-1 disabled:opacity-50"
                >
                  {isLoading ? 'Saving...' : 'Save & Continue'}
                </button>
                <button
                  onClick={() => (replacing ? handleKeep() : void handleSkip())}
                  disabled={isLoading}
                  className="border-theme-surface-border text-theme-text-secondary hover:bg-theme-surface-hover mobile-touch-target flex-1 rounded-lg border px-4 py-3 transition-colors disabled:opacity-50"
                >
                  {replacing
                    ? `Keep saved ${savedNoun}`
                    : platform === 'local'
                      ? 'Use the default folder'
                      : 'I’ll add these later'}
                </button>
              </div>
            </>
          )}

          <div className="mt-6 flex items-center justify-between">
            <BackButton to={stepPath('file_storage')} />
            <ResetProgressButton />
          </div>

          <ProgressIndicator step="file_storage" className="border-theme-nav-border mt-6 border-t pt-6" />
        </div>
      </main>

      <AutoSaveNotification showTimestamp lastSaved={lastSaved} className="mb-4" />
    </div>
  );
};

export default FileStorageConfiguration;
