import React, { useCallback, useState } from 'react';
import { Loader2, Cloud, Database, HardDrive, Info, Eye, EyeOff } from 'lucide-react';
import type { FileStorageSettings, FileStorageStatus } from '../../types/user';
import { blankToNull } from '../../utils/formValues';
import StorageLocationPanel from './StorageLocationPanel';

/**
 * Only to pick which listed option a saved value is, so `http://minio:9000/`
 * selects the operator's `http://minio:9000`. Whether an endpoint is allowed
 * is the server's call (its exact rule also settles default ports); a saved
 * value matching none of the options is shown as saved, and the status panel
 * above reports the server's verdict on it.
 */
const endpointKey = (url: string): string => url.trim().replace(/\/+$/, '').toLowerCase();

interface StorageSettingsSectionProps {
  storageSettings: FileStorageSettings;
  onStorageSettingsChange: React.Dispatch<React.SetStateAction<FileStorageSettings>>;
  savingStorage: boolean;
  storageSecretVisible: boolean;
  onToggleSecretVisible: () => void;
  onSave: () => void;
}

const StorageSettingsSection: React.FC<StorageSettingsSectionProps> = ({
  storageSettings,
  onStorageSettingsChange,
  savingStorage,
  storageSecretVisible,
  onToggleSecretVisible,
  onSave,
}) => {
  // Null until the status panel has the server's answer, so a saved endpoint
  // is not labelled as unlisted before the list has even arrived.
  const [allowedEndpoints, setAllowedEndpoints] = useState<string[] | null>(null);
  const handleStatus = useCallback((status: FileStorageStatus) => {
    setAllowedEndpoints(status.allowed_s3_endpoints);
  }, []);

  const listedEndpoints = allowedEndpoints ?? [];
  const savedEndpoint = storageSettings.s3_endpoint_url?.trim() || '';
  const listedMatch = listedEndpoints.find((url) => endpointKey(url) === endpointKey(savedEndpoint));
  const selectedEndpoint = savedEndpoint ? (listedMatch ?? savedEndpoint) : '';
  const savedOffMenu = savedEndpoint !== '' && listedMatch === undefined;
  const savedButUnlisted = savedOffMenu && allowedEndpoints !== null;

  return (
    <div className="space-y-6">
      <div>
        <h3 className="text-theme-text-primary text-lg font-semibold">File Storage</h3>
        <p className="text-theme-text-muted mt-1 text-sm">Where department files, documents, and images are stored.</p>
      </div>

      {/* Info banner */}
      <div className="border-theme-accent-blue/20 bg-theme-accent-blue-muted flex items-start gap-3 rounded-lg border p-4">
        <Info className="text-theme-accent-blue mt-0.5 h-5 w-5 shrink-0" />
        <p className="text-theme-text-secondary text-sm">
          First set during onboarding. Choosing Amazon S3 takes effect only after the connection test below passes with
          the settings you saved.
        </p>
      </div>

      <StorageLocationPanel savingStorage={savingStorage} onStatus={handleStatus} />

      {/* Platform selection */}
      <div>
        <p id="storage-platform-heading" className="text-theme-text-primary mb-2 block text-sm font-medium">
          Storage Platform
        </p>
        <div role="group" aria-labelledby="storage-platform-heading" className="grid grid-cols-2 gap-2 sm:grid-cols-3">
          {(
            [
              { id: 'googledrive', label: 'Google Drive', icon: <Cloud className="h-4 w-4" /> },
              { id: 'onedrive', label: 'OneDrive', icon: <Cloud className="h-4 w-4" /> },
              { id: 's3', label: 'Amazon S3', icon: <Database className="h-4 w-4" /> },
              { id: 'local', label: 'Local Storage', icon: <HardDrive className="h-4 w-4" /> },
              { id: 'other', label: 'Other', icon: <HardDrive className="h-4 w-4" /> },
            ] as const
          ).map((p) => (
            <button
              key={p.id}
              type="button"
              aria-pressed={storageSettings.platform === p.id}
              onClick={() => onStorageSettingsChange((s) => ({ ...s, platform: p.id }))}
              className={`flex items-center gap-2 rounded-lg border-2 px-3 py-2.5 text-sm font-medium transition-colors ${
                storageSettings.platform === p.id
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

      {/* Google Drive config */}
      {storageSettings.platform === 'googledrive' && (
        <div className="border-theme-surface-border space-y-4 border-t pt-4">
          <p className="text-theme-text-primary text-sm font-medium">Google Drive (Shared Drive)</p>
          <p className="text-theme-text-muted text-xs">
            The server signs in as a service account and stores files in a Shared Drive. Add the service account to the
            drive as a Content manager. Shared Drives need Google Workspace.
          </p>
          <div>
            <label htmlFor="google-drive-key" className="text-theme-text-muted mb-1 block text-xs">
              Service account key (JSON)
            </label>
            <div className="relative">
              {storageSecretVisible ? (
                <textarea
                  id="google-drive-key"
                  rows={5}
                  spellCheck={false}
                  autoComplete="off"
                  value={storageSettings.google_drive_service_account_key || ''}
                  onChange={(e) =>
                    onStorageSettingsChange((s) => ({ ...s, google_drive_service_account_key: e.target.value }))
                  }
                  placeholder='{"type": "service_account", …}'
                  className="form-input pr-12 font-mono text-xs"
                />
              ) : (
                <input
                  id="google-drive-key"
                  type="password"
                  autoComplete="new-password"
                  value={storageSettings.google_drive_service_account_key || ''}
                  onChange={(e) =>
                    onStorageSettingsChange((s) => ({ ...s, google_drive_service_account_key: e.target.value }))
                  }
                  placeholder="Paste the key file’s contents"
                  className="form-input pr-12"
                />
              )}
              <button
                type="button"
                onClick={onToggleSecretVisible}
                aria-label={storageSecretVisible ? 'Hide the key' : 'Show the key'}
                className="text-theme-text-muted hover:text-theme-text-primary touch-target-phone absolute top-0 right-0 flex items-center justify-center p-2"
              >
                {storageSecretVisible ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
              </button>
            </div>
          </div>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="google-drive-shared-drive" className="text-theme-text-muted mb-1 block text-xs">
                Shared Drive ID
              </label>
              <input
                id="google-drive-shared-drive"
                type="text"
                value={storageSettings.google_drive_shared_drive_id || ''}
                onChange={(e) =>
                  onStorageSettingsChange((s) => ({ ...s, google_drive_shared_drive_id: e.target.value }))
                }
                placeholder="0AbCdEfGhIjKlMnOp"
                className="form-input"
              />
              <p className="text-theme-text-muted mt-1 text-xs">From the drive’s address: drive/folders/&lt;ID&gt;.</p>
            </div>
            <div>
              <label htmlFor="google-drive-folder" className="text-theme-text-muted mb-1 block text-xs">
                Folder ID (optional)
              </label>
              <input
                id="google-drive-folder"
                type="text"
                value={storageSettings.google_drive_folder_id || ''}
                onChange={(e) => onStorageSettingsChange((s) => ({ ...s, google_drive_folder_id: e.target.value }))}
                placeholder="Blank for the drive’s root"
                className="form-input"
              />
            </div>
          </div>
        </div>
      )}

      {/* OneDrive config */}
      {storageSettings.platform === 'onedrive' && (
        <div className="border-theme-surface-border space-y-4 border-t pt-4">
          <p className="text-theme-text-primary text-sm font-medium">OneDrive / SharePoint Configuration</p>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="storage-onedrive-tenant-id" className="text-theme-text-muted mb-1 block text-xs">
                Tenant ID
              </label>
              <input
                id="storage-onedrive-tenant-id"
                type="text"
                value={storageSettings.onedrive_tenant_id || ''}
                onChange={(e) => onStorageSettingsChange((s) => ({ ...s, onedrive_tenant_id: e.target.value }))}
                placeholder="xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx"
                className="form-input"
              />
            </div>
            <div>
              <label htmlFor="storage-onedrive-client-id" className="text-theme-text-muted mb-1 block text-xs">
                Client ID
              </label>
              <input
                id="storage-onedrive-client-id"
                type="text"
                value={storageSettings.onedrive_client_id || ''}
                onChange={(e) => onStorageSettingsChange((s) => ({ ...s, onedrive_client_id: e.target.value }))}
                placeholder="xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx"
                className="form-input"
              />
            </div>
          </div>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="storage-onedrive-client-secret" className="text-theme-text-muted mb-1 block text-xs">
                Client Secret
              </label>
              <div className="relative">
                <input
                  id="storage-onedrive-client-secret"
                  type={storageSecretVisible ? 'text' : 'password'}
                  value={storageSettings.onedrive_client_secret || ''}
                  onChange={(e) => onStorageSettingsChange((s) => ({ ...s, onedrive_client_secret: e.target.value }))}
                  className="form-input pr-12"
                />
                <button
                  type="button"
                  onClick={onToggleSecretVisible}
                  aria-label={storageSecretVisible ? 'Hide client secret' : 'Show client secret'}
                  className="text-theme-text-muted hover:text-theme-text-primary touch-target-phone absolute top-1/2 right-0 flex -translate-y-1/2 items-center justify-center px-2"
                >
                  {storageSecretVisible ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
            </div>
            <div>
              <label htmlFor="storage-sharepoint-site-url" className="text-theme-text-muted mb-1 block text-xs">
                SharePoint Site URL (optional)
              </label>
              <input
                id="storage-sharepoint-site-url"
                type="text"
                value={storageSettings.sharepoint_site_url || ''}
                onChange={(e) => onStorageSettingsChange((s) => ({ ...s, sharepoint_site_url: e.target.value }))}
                placeholder="https://your-org.sharepoint.com/sites/..."
                className="form-input"
              />
            </div>
          </div>
        </div>
      )}

      {/* S3 config */}
      {storageSettings.platform === 's3' && (
        <div className="border-theme-surface-border space-y-4 border-t pt-4">
          <p className="text-theme-text-primary text-sm font-medium">Amazon S3 / S3-Compatible Storage</p>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="storage-s3-access-key-id" className="text-theme-text-muted mb-1 block text-xs">
                Access Key ID
              </label>
              <input
                id="storage-s3-access-key-id"
                type="text"
                value={storageSettings.s3_access_key_id || ''}
                onChange={(e) => onStorageSettingsChange((s) => ({ ...s, s3_access_key_id: e.target.value }))}
                placeholder="AKIAIOSFODNN7EXAMPLE"
                className="form-input"
              />
            </div>
            <div>
              <label htmlFor="storage-s3-secret-access-key" className="text-theme-text-muted mb-1 block text-xs">
                Secret Access Key
              </label>
              <div className="relative">
                <input
                  id="storage-s3-secret-access-key"
                  type={storageSecretVisible ? 'text' : 'password'}
                  value={storageSettings.s3_secret_access_key || ''}
                  onChange={(e) => onStorageSettingsChange((s) => ({ ...s, s3_secret_access_key: e.target.value }))}
                  className="form-input pr-12"
                />
                <button
                  type="button"
                  onClick={onToggleSecretVisible}
                  aria-label={storageSecretVisible ? 'Hide secret access key' : 'Show secret access key'}
                  className="text-theme-text-muted hover:text-theme-text-primary touch-target-phone absolute top-1/2 right-0 flex -translate-y-1/2 items-center justify-center px-2"
                >
                  {storageSecretVisible ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
            </div>
          </div>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="storage-s3-bucket" className="text-theme-text-muted mb-1 block text-xs">
                Bucket Name
              </label>
              <input
                id="storage-s3-bucket"
                type="text"
                value={storageSettings.s3_bucket_name || ''}
                onChange={(e) => onStorageSettingsChange((s) => ({ ...s, s3_bucket_name: e.target.value }))}
                placeholder="my-department-files"
                className="form-input"
              />
            </div>
            <div>
              <label htmlFor="storage-s3-region" className="text-theme-text-muted mb-1 block text-xs">
                Region
              </label>
              <input
                id="storage-s3-region"
                type="text"
                value={storageSettings.s3_region || ''}
                onChange={(e) => onStorageSettingsChange((s) => ({ ...s, s3_region: e.target.value }))}
                placeholder="us-east-1"
                className="form-input"
              />
            </div>
          </div>
          {listedEndpoints.length > 0 || savedOffMenu ? (
            <div>
              <label htmlFor="s3-endpoint" className="text-theme-text-muted mb-1 block text-xs">
                Endpoint
              </label>
              <select
                id="s3-endpoint"
                value={selectedEndpoint}
                onChange={(e) =>
                  // An update: choosing Amazon S3 sends null so the saved endpoint is cleared.
                  onStorageSettingsChange((s) => ({ ...s, s3_endpoint_url: blankToNull(e.target.value) }))
                }
                className="form-input"
              >
                <option value="">Amazon S3 (the region’s own endpoint)</option>
                {listedEndpoints.map((url) => (
                  <option key={url} value={url}>
                    {url}
                  </option>
                ))}
                {savedOffMenu && (
                  <option value={savedEndpoint} disabled={savedButUnlisted}>
                    {savedButUnlisted ? `${savedEndpoint} (saved, not offered by this installation)` : savedEndpoint}
                  </option>
                )}
              </select>
              <p className="text-theme-text-muted mt-1 text-xs">
                Self-hosted S3 or MinIO endpoints are the ones whoever runs this installation has allowed.
              </p>
            </div>
          ) : (
            allowedEndpoints !== null && (
              <div>
                <p className="text-theme-text-muted mb-1 text-xs">Endpoint</p>
                <p className="text-theme-text-secondary text-sm">
                  Amazon S3, at the region’s own endpoint. A self-hosted S3 or MinIO endpoint is set by whoever runs
                  this installation, in the server’s <code>S3_ALLOWED_ENDPOINTS</code> setting — ask them to add yours.
                </p>
              </div>
            )
          )}
        </div>
      )}

      {/* Local storage config */}
      {storageSettings.platform === 'local' && (
        <div className="border-theme-surface-border space-y-4 border-t pt-4">
          <p className="text-theme-text-primary text-sm font-medium">Local Storage</p>
          <div>
            <label htmlFor="storage-local-path" className="text-theme-text-muted mb-1 block text-xs">
              Storage Path (not used yet)
            </label>
            <input
              id="storage-local-path"
              type="text"
              value={storageSettings.local_storage_path || ''}
              onChange={(e) => onStorageSettingsChange((s) => ({ ...s, local_storage_path: e.target.value }))}
              className="form-input"
            />
            <p className="text-theme-text-muted mt-1 text-xs">
              Leave blank. The server keeps files in its own upload folder (the uploads volume in Docker). To put them
              somewhere else, mount that volume there. Include it in your backups.
            </p>
          </div>
        </div>
      )}

      {/* Save */}
      <div className="flex justify-end pt-2">
        <button
          onClick={onSave}
          disabled={savingStorage}
          className="btn-info inline-flex items-center gap-2 rounded-md text-sm font-medium disabled:cursor-not-allowed disabled:opacity-50"
        >
          {savingStorage && <Loader2 className="h-4 w-4 animate-spin" />}
          {savingStorage ? 'Saving...' : 'Save Storage Settings'}
        </button>
      </div>
    </div>
  );
};

export default StorageSettingsSection;
