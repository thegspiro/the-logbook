/**
 * API Keys Management Tab
 *
 * Allows admins to create, view, and revoke API keys for the public portal.
 * CRITICAL: Full API key is shown ONLY ONCE on creation.
 */

import React, { useRef, useState } from 'react';
import { useAPIKeys } from '../hooks/usePublicPortal';
import type { CreateAPIKeyRequest, PublicPortalAPIKey } from '../types';
import { useTimezone } from '../../../hooks/useTimezone';
import { formatDateTime, localToUTC } from '../../../utils/dateFormatting';
import DateTimeQuarterHour from '../../../components/ux/DateTimeQuarterHour';
import { Modal } from '../../../components/Modal';
import { useConfirmRequest } from '../../../contexts/confirmRequest';

interface CreateKeyModalProps {
  isOpen: boolean;
  onClose: () => void;
  onCreate: (data: CreateAPIKeyRequest) => Promise<void>;
}

const CreateKeyModal: React.FC<CreateKeyModalProps> = ({ isOpen, onClose, onCreate }) => {
  const tz = useTimezone();
  const [formData, setFormData] = useState<CreateAPIKeyRequest>({
    name: '',
    rate_limit_override: undefined,
    expires_at: undefined,
  });
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [nameError, setNameError] = useState<string | null>(null);
  const [expiryError, setExpiryError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    // The backend's min_length counts spaces, so a name of only spaces would
    // be accepted and listed as a blank row.
    const name = formData.name.trim();
    if (!name) {
      setNameError('Enter a name for the key.');
      return;
    }
    setNameError(null);
    const expiresAt = (formData.expires_at && localToUTC(formData.expires_at, tz)) || undefined;
    if (expiresAt && new Date(expiresAt).getTime() <= Date.now()) {
      setExpiryError('Choose a time that is still to come, or leave this blank for a key that never expires.');
      return;
    }
    setExpiryError(null);
    setIsSubmitting(true);
    try {
      const submitData = {
        ...formData,
        name,
        expires_at: expiresAt,
      };
      await onCreate(submitData);
      setFormData({ name: '', rate_limit_override: undefined, expires_at: undefined });
      onClose();
    } catch (_error) {
      // Error is handled by the hook
    } finally {
      setIsSubmitting(false);
    }
  };

  const footer = (
    <>
      <button
        type="submit"
        form="create-api-key-form"
        disabled={isSubmitting}
        className="btn-info rounded-md text-center"
      >
        {isSubmitting ? 'Creating…' : 'Create API Key'}
      </button>
      <button
        type="button"
        onClick={onClose}
        disabled={isSubmitting}
        className="text-theme-text-secondary bg-theme-surface-secondary hover:bg-theme-surface-hover rounded-md px-4 py-2 disabled:opacity-50 sm:mr-3"
      >
        Cancel
      </button>
    </>
  );

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title="Create API Key"
      size="sm"
      closeOnEscape={!isSubmitting}
      footer={footer}
    >
      <form
        id="create-api-key-form"
        onSubmit={(e) => {
          void handleSubmit(e);
        }}
      >
        <div className="space-y-4">
          <div>
            <label htmlFor="api-key-name" className="text-theme-text-secondary mb-1 block text-sm font-medium">
              Key Name <span aria-hidden="true">*</span>
            </label>
            <input
              id="api-key-name"
              type="text"
              value={formData.name}
              onChange={(e) => {
                setFormData({ ...formData, name: e.target.value });
                setNameError(null);
              }}
              placeholder="e.g., Department website"
              required
              aria-required="true"
              aria-invalid={nameError ? 'true' : undefined}
              aria-describedby={nameError ? 'api-key-name-error' : undefined}
              className="form-input"
            />
            {nameError && (
              <p id="api-key-name-error" role="alert" className="mt-1 text-xs text-red-700 dark:text-red-400">
                {nameError}
              </p>
            )}
            <p className="text-theme-text-muted mt-1 text-xs">Name it after the website or app that will use it</p>
          </div>

          <div>
            <label htmlFor="api-key-rate-limit" className="text-theme-text-secondary mb-1 block text-sm font-medium">
              Rate Limit (requests/hour)
            </label>
            <input
              inputMode="decimal"
              id="api-key-rate-limit"
              type="number"
              min="1"
              max="100000"
              value={formData.rate_limit_override || ''}
              onChange={(e) =>
                setFormData({
                  ...formData,
                  rate_limit_override: e.target.value ? parseInt(e.target.value) : undefined,
                })
              }
              placeholder="Leave blank to use the default"
              className="form-input"
            />
            <p className="text-theme-text-muted mt-1 text-xs">
              Optional. Overrides the default set on the Configuration tab
            </p>
          </div>

          <div>
            <label htmlFor="api-key-expiration" className="text-theme-text-secondary mb-1 block text-sm font-medium">
              Expiration Date
            </label>
            <DateTimeQuarterHour
              id="api-key-expiration"
              value={formData.expires_at || ''}
              onChange={(val) => {
                setFormData({
                  ...formData,
                  expires_at: val || undefined,
                });
                setExpiryError(null);
              }}
              aria-invalid={expiryError ? true : undefined}
              aria-describedby={expiryError ? 'api-key-expiration-error' : undefined}
              className="form-input"
            />
            {expiryError && (
              <p id="api-key-expiration-error" role="alert" className="mt-1 text-xs text-red-700 dark:text-red-400">
                {expiryError}
              </p>
            )}
            <p className="text-theme-text-muted mt-1 text-xs">Optional. Leave blank for a key that never expires</p>
          </div>
        </div>
      </form>
    </Modal>
  );
};

interface KeyDisplayModalProps {
  isOpen: boolean;
  apiKey: string;
  onClose: () => void;
}

const KeyDisplayModal: React.FC<KeyDisplayModalProps> = ({ isOpen, apiKey, onClose }) => {
  const [copyState, setCopyState] = useState<'idle' | 'copied' | 'failed'>('idle');
  const copied = copyState === 'copied';
  // Not useConfirm: this dialog is always mounted, and only asks once open.
  const { confirm } = useConfirmRequest();
  const asking = useRef(false);

  // "Copied!" only once the clipboard has the key. The write is refused
  // without permission, and the Clipboard API is missing altogether on a page
  // served over plain HTTP; saying "Copied!" then sent the administrator away
  // from the only showing of a key they had not saved.
  const copyToClipboard = async () => {
    try {
      await navigator.clipboard.writeText(apiKey);
      setCopyState('copied');
      setTimeout(() => setCopyState((state) => (state === 'copied' ? 'idle' : state)), 2000);
    } catch {
      setCopyState('failed');
    }
  };

  // Escape and the header X ask first: closing loses the secret for good.
  // "I've Saved the Key" is the deliberate way out and closes at once.
  const requestClose = async () => {
    if (asking.current) return;
    asking.current = true;
    try {
      const close = await confirm({
        title: 'Close without saving the key?',
        message: "This key is shown only this once. Once this closes it can't be viewed again, only revoked.",
        confirmLabel: 'Close',
        cancelLabel: 'Keep it open',
        variant: 'warning',
      });
      if (close) onClose();
    } finally {
      asking.current = false;
    }
  };

  const footer = (
    <button
      onClick={onClose}
      className="bg-theme-nav-bg text-theme-text-primary hover:bg-theme-surface-hover rounded-md px-4 py-2"
    >
      I've Saved the Key
    </button>
  );

  return (
    <Modal
      isOpen={isOpen}
      onClose={() => {
        void requestClose();
      }}
      title="API Key Created"
      size="lg"
      footer={footer}
    >
      <div className="mb-4 border-l-4 border-yellow-400 bg-yellow-500/10 p-4">
        <div className="flex">
          <div className="shrink-0">
            <svg
              className="h-5 w-5 text-yellow-700 dark:text-yellow-400"
              fill="currentColor"
              viewBox="0 0 20 20"
              aria-hidden="true"
            >
              <path
                fillRule="evenodd"
                d="M8.257 3.099c.765-1.36 2.722-1.36 3.486 0l5.58 9.92c.75 1.334-.213 2.98-1.742 2.98H4.42c-1.53 0-2.493-1.646-1.743-2.98l5.58-9.92zM11 13a1 1 0 11-2 0 1 1 0 012 0zm-1-8a1 1 0 00-1 1v3a1 1 0 002 0V6a1 1 0 00-1-1z"
                clipRule="evenodd"
              />
            </svg>
          </div>
          <div className="ml-3">
            <p className="text-sm text-yellow-700 dark:text-yellow-300">
              <strong>Copy this key now and store it somewhere safe.</strong> This is the only time it is shown; you
              can't view it again.
            </p>
          </div>
        </div>
      </div>

      <div className="card-secondary mb-4 p-4">
        <div className="flex items-center justify-between">
          <code className="text-theme-text-primary flex-1 font-mono text-sm break-all">{apiKey}</code>
          <button
            type="button"
            onClick={() => {
              void copyToClipboard();
            }}
            className="btn-info ml-4 shrink-0 rounded-sm px-3 py-1 text-sm"
            aria-label={copied ? 'Copied to clipboard' : 'Copy API key to clipboard'}
          >
            {copied ? (
              <>
                <svg className="mr-1 inline h-4 w-4" fill="currentColor" viewBox="0 0 20 20" aria-hidden="true">
                  <path
                    fillRule="evenodd"
                    d="M16.707 5.293a1 1 0 010 1.414l-8 8a1 1 0 01-1.414 0l-4-4a1 1 0 011.414-1.414L8 12.586l7.293-7.293a1 1 0 011.414 0z"
                    clipRule="evenodd"
                  />
                </svg>
                Copied!
              </>
            ) : (
              'Copy'
            )}
          </button>
        </div>
        {copyState === 'failed' && (
          <p role="alert" className="mt-2 text-sm text-red-700 dark:text-red-400">
            Couldn't copy the key. Select it above and copy it yourself before closing this.
          </p>
        )}
      </div>

      <div className="rounded-md border border-blue-500/30 bg-blue-500/10 p-4">
        <h4 className="mb-2 text-sm font-semibold text-blue-700 dark:text-blue-300">Usage Instructions</h4>
        <p className="mb-2 text-sm text-blue-700 dark:text-blue-300">
          Include this API key in the <code className="rounded-sm bg-blue-500/20 px-1 py-0.5">X-API-Key</code> header
          when making requests to the public API:
        </p>
        <pre className="overflow-x-auto rounded-sm bg-blue-500/20 p-2 text-xs">
          {/* This server's own address: the public API is served beside the
              app, and a placeholder host left every example to be rewritten
              before it would run. */}
          {`curl -H "X-API-Key: ${apiKey}" \\
  ${window.location.origin}/api/public/v1/organization/info`}
        </pre>
      </div>
    </Modal>
  );
};

interface RevokeConfirmModalProps {
  isOpen: boolean;
  keyName: string;
  revoking: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

const RevokeConfirmModal: React.FC<RevokeConfirmModalProps> = ({ isOpen, keyName, revoking, onConfirm, onCancel }) => {
  const footer = (
    <>
      <button onClick={onConfirm} disabled={revoking} className="btn-primary rounded-md text-center">
        {revoking ? 'Revoking…' : 'Revoke Key'}
      </button>
      <button
        onClick={onCancel}
        disabled={revoking}
        className="text-theme-text-secondary bg-theme-surface-secondary hover:bg-theme-surface-hover rounded-md px-4 py-2 sm:mr-3"
      >
        Keep Key
      </button>
    </>
  );

  return (
    <Modal isOpen={isOpen} onClose={onCancel} title="Revoke API Key?" size="sm" footer={footer}>
      <p className="text-theme-text-secondary mb-4">
        Anything using <strong>&ldquo;{keyName}&rdquo;</strong> loses access immediately.
      </p>
      <p className="text-theme-text-muted text-sm">You can't undo this.</p>
    </Modal>
  );
};

export const APIKeysTab: React.FC = () => {
  const tz = useTimezone();
  // No expiry means the key never expires, and no last use means nothing has
  // used it yet; the formatter's "N/A" would read as missing data.
  const neverIfUnset = (value: string | null): string => (value ? formatDateTime(value, tz) : 'Never');
  const { apiKeys, loading, error, refetch, createKey, revokeKey } = useAPIKeys(true);
  const [isCreateModalOpen, setIsCreateModalOpen] = useState(false);
  const [newApiKey, setNewApiKey] = useState<string | null>(null);
  const [revokeTarget, setRevokeTarget] = useState<{ id: string; name: string } | null>(null);
  const [revoking, setRevoking] = useState(false);

  const handleCreateKey = async (data: CreateAPIKeyRequest) => {
    const result = await createKey(data);
    setNewApiKey(result.api_key);
  };

  const handleRevokeKey = async () => {
    if (!revokeTarget || revoking) return;
    setRevoking(true);
    try {
      await revokeKey(revokeTarget.id);
      setRevokeTarget(null);
    } catch {
      // revokeKey has already toasted the reason; the dialog stays open so
      // the administrator can try again or keep the key.
    } finally {
      setRevoking(false);
    }
  };

  const getStatusBadge = (key: PublicPortalAPIKey) => {
    if (!key.is_active) {
      return (
        <span className="rounded-sm bg-red-100 px-2 py-1 text-xs font-semibold text-red-800 dark:bg-red-500/20 dark:text-red-400">
          Revoked
        </span>
      );
    }
    if (key.is_expired) {
      return (
        <span className="rounded-sm bg-orange-100 px-2 py-1 text-xs font-semibold text-orange-800 dark:bg-orange-500/20 dark:text-orange-400">
          Expired
        </span>
      );
    }
    return (
      <span className="rounded-sm bg-green-100 px-2 py-1 text-xs font-semibold text-green-800 dark:bg-green-500/20 dark:text-green-400">
        Active
      </span>
    );
  };

  // The dialogs render in every state. Creating a key refreshes the list,
  // and a refresh that failed swapped the tab for the error box; the new
  // key's secret, shown once and only in its dialog, was then never seen,
  // leaving a live key nobody could read.
  const modals = (
    <>
      <CreateKeyModal
        isOpen={isCreateModalOpen}
        onClose={() => setIsCreateModalOpen(false)}
        onCreate={handleCreateKey}
      />

      {/* Keyed by the secret so one key's copy state never carries to the next. */}
      <KeyDisplayModal
        key={newApiKey ?? 'none'}
        isOpen={!!newApiKey}
        apiKey={newApiKey || ''}
        onClose={() => setNewApiKey(null)}
      />

      <RevokeConfirmModal
        isOpen={!!revokeTarget}
        keyName={revokeTarget?.name || ''}
        revoking={revoking}
        onConfirm={() => {
          void handleRevokeKey();
        }}
        onCancel={() => {
          if (!revoking) setRevokeTarget(null);
        }}
      />
    </>
  );

  if (loading) {
    return (
      <>
        <div className="flex items-center justify-center py-12" role="status" aria-live="polite">
          <div className="h-12 w-12 animate-spin rounded-full border-b-2 border-blue-600"></div>
          <span className="sr-only">Loading API keys…</span>
        </div>
        {modals}
      </>
    );
  }

  if (error) {
    return (
      <>
        <div
          role="alert"
          className="rounded-md border border-red-200 bg-red-50 p-4 dark:border-red-500/30 dark:bg-red-500/10"
        >
          <p className="text-red-800 dark:text-red-400">Couldn't load API keys: {error}</p>
          <button
            type="button"
            onClick={() => {
              void refetch();
            }}
            className="btn-secondary mt-3"
          >
            Try again
          </button>
        </div>
        {modals}
      </>
    );
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div>
          <h3 className="text-theme-text-primary text-lg font-semibold">API Keys</h3>
          <p className="text-theme-text-muted mt-1 text-sm">
            Websites and apps use these keys to read your public data
          </p>
        </div>
        <button onClick={() => setIsCreateModalOpen(true)} className="btn-info flex items-center rounded-md">
          <svg className="mr-2 h-5 w-5" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 4v16m8-8H4" />
          </svg>
          Create API Key
        </button>
      </div>

      {/* API Keys Table */}
      {apiKeys.length === 0 ? (
        <div className="card-secondary p-8 text-center">
          <svg
            className="text-theme-text-muted mx-auto h-12 w-12"
            fill="none"
            stroke="currentColor"
            viewBox="0 0 24 24"
            aria-hidden="true"
          >
            <path
              strokeLinecap="round"
              strokeLinejoin="round"
              strokeWidth={2}
              d="M15 7a2 2 0 012 2m4 0a6 6 0 01-7.743 5.743L11 17H9v2H7v2H4a1 1 0 01-1-1v-2.586a1 1 0 01.293-.707l5.964-5.964A6 6 0 1121 9z"
            />
          </svg>
          <h3 className="text-theme-text-primary mt-2 text-sm font-medium">No API keys</h3>
          <p className="text-theme-text-muted mt-1 text-sm">Create one to let a website or app read your public data</p>
          <button onClick={() => setIsCreateModalOpen(true)} className="btn-info mt-4 rounded-md">
            Create API Key
          </button>
        </div>
      ) : (
        <>
          {/* Mobile cards */}
          <div className="space-y-3 sm:hidden">
            {apiKeys.map((key) => (
              <div key={key.id} className="card space-y-2 p-4">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-theme-text-primary truncate text-sm font-medium">{key.name}</span>
                  {getStatusBadge(key)}
                </div>
                <code className="bg-theme-surface-secondary block rounded-sm px-2 py-1 font-mono text-xs">
                  {key.key_prefix}...
                </code>
                <div className="text-theme-text-muted flex flex-wrap gap-x-4 gap-y-1 text-xs">
                  <span>{key.rate_limit_override ?? key.effective_rate_limit}/hour</span>
                  <span>Created: {formatDateTime(key.created_at, tz)}</span>
                  <span>Expires: {neverIfUnset(key.expires_at)}</span>
                  <span>Last used: {neverIfUnset(key.last_used_at)}</span>
                </div>
                {key.is_active && (
                  <button
                    type="button"
                    onClick={() => setRevokeTarget({ id: key.id, name: key.name })}
                    aria-label={`Revoke ${key.name}`}
                    className="touch:min-h-11 mt-1 text-xs font-medium text-red-700 hover:text-red-900 dark:text-red-400 dark:hover:text-red-300"
                  >
                    Revoke
                  </button>
                )}
              </div>
            ))}
          </div>

          {/* Desktop table */}
          <div className="card rwd-table-container hidden overflow-x-auto sm:block">
            <table
              className="rwd-table rwd-table-2xwide divide-theme-surface-border min-w-full divide-y"
              aria-label="API keys list"
            >
              <thead className="bg-theme-surface-secondary">
                <tr>
                  <th
                    scope="col"
                    className="text-theme-text-muted px-6 py-3 text-left text-xs font-medium tracking-wider uppercase"
                  >
                    Name
                  </th>
                  <th
                    scope="col"
                    className="text-theme-text-muted px-6 py-3 text-left text-xs font-medium tracking-wider uppercase"
                  >
                    Key Prefix
                  </th>
                  <th
                    scope="col"
                    className="text-theme-text-muted px-6 py-3 text-left text-xs font-medium tracking-wider uppercase"
                  >
                    Status
                  </th>
                  <th
                    scope="col"
                    className="text-theme-text-muted px-6 py-3 text-left text-xs font-medium tracking-wider uppercase"
                  >
                    Rate Limit
                  </th>
                  <th
                    scope="col"
                    className="text-theme-text-muted px-6 py-3 text-left text-xs font-medium tracking-wider uppercase"
                  >
                    Last Used
                  </th>
                  <th
                    scope="col"
                    className="text-theme-text-muted px-6 py-3 text-left text-xs font-medium tracking-wider uppercase"
                  >
                    Expires
                  </th>
                  <th
                    scope="col"
                    className="text-theme-text-muted px-6 py-3 text-left text-xs font-medium tracking-wider uppercase"
                  >
                    Created
                  </th>
                  <th
                    scope="col"
                    className="text-theme-text-muted px-6 py-3 text-right text-xs font-medium tracking-wider uppercase"
                  >
                    Actions
                  </th>
                </tr>
              </thead>
              <tbody className="bg-theme-surface divide-theme-surface-border divide-y">
                {apiKeys.map((key) => (
                  <tr key={key.id} className="hover:bg-theme-surface-hover">
                    <td data-label="Name" className="px-6 py-4">
                      <div className="text-theme-text-primary text-sm font-medium">{key.name}</div>
                    </td>
                    <td data-label="Key Prefix" className="px-6 py-4 whitespace-nowrap">
                      <code className="bg-theme-surface-secondary rounded-sm px-2 py-1 font-mono text-xs">
                        {key.key_prefix}...
                      </code>
                    </td>
                    <td data-label="Status" className="px-6 py-4 whitespace-nowrap">
                      {getStatusBadge(key)}
                    </td>
                    <td data-label="Rate Limit" className="text-theme-text-muted px-6 py-4 text-sm whitespace-nowrap">
                      {key.rate_limit_override ?? key.effective_rate_limit}/hour
                    </td>
                    <td data-label="Last Used" className="text-theme-text-muted px-6 py-4 text-sm whitespace-nowrap">
                      {neverIfUnset(key.last_used_at)}
                    </td>
                    <td data-label="Expires" className="text-theme-text-muted px-6 py-4 text-sm whitespace-nowrap">
                      {neverIfUnset(key.expires_at)}
                    </td>
                    <td data-label="Created" className="text-theme-text-muted px-6 py-4 text-sm whitespace-nowrap">
                      {formatDateTime(key.created_at, tz)}
                    </td>
                    <td data-label="Actions" className="px-6 py-4 text-right text-sm font-medium whitespace-nowrap">
                      {key.is_active && (
                        <button
                          type="button"
                          onClick={() => setRevokeTarget({ id: key.id, name: key.name })}
                          aria-label={`Revoke ${key.name}`}
                          className="touch:min-h-11 text-red-700 hover:text-red-900 dark:text-red-400 dark:hover:text-red-300"
                        >
                          Revoke
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}

      {modals}
    </div>
  );
};
