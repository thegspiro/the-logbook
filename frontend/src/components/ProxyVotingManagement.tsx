/**
 * Proxy Voting Management Component
 *
 * Secretary tool for managing proxy voting authorizations in elections.
 * Allows authorizing one member to vote on behalf of another absent member.
 */

import React, { useEffect, useId, useState, useCallback } from 'react';
import toast from 'react-hot-toast';
import { electionService } from '../services/api';
import type { ProxyAuthorization, ProxyAuthorizationCreate } from '../types/election';
import { getErrorMessage } from '../utils/errorHandling';
import { formatDate } from '../utils/dateFormatting';
import { useTimezone } from '../hooks/useTimezone';
import { useConfirm } from '../contexts/ConfirmContext';

interface ProxyVotingManagementProps {
  electionId: string;
  canManage: boolean;
}

interface ProxyFormState {
  delegating_user_id: string;
  proxy_user_id: string;
  proxy_type: 'single_election' | 'regular';
  reason: string;
  anonymity_acknowledged: boolean;
}

const emptyForm: ProxyFormState = {
  delegating_user_id: '',
  proxy_user_id: '',
  proxy_type: 'single_election',
  reason: '',
  anonymity_acknowledged: false,
};

/**
 * A proxy ballot stores whom it was cast for, and the holder sees every
 * choice. On an anonymous election the owner allowed it only with the
 * delegating member's acknowledgement (W50-2 / ELEC-43); the server refuses
 * the authorization without it.
 */
const PROXY_ANONYMITY_WARNING =
  'This is an anonymous election, but a proxy ballot is not anonymous: the proxy holder will see how the member votes, and the ballot cast for them is stored linked to their name.';

export const ProxyVotingManagement: React.FC<ProxyVotingManagementProps> = ({ electionId, canManage }) => {
  const tz = useTimezone();
  const { confirm } = useConfirm();
  const [authorizations, setAuthorizations] = useState<ProxyAuthorization[]>([]);
  const [proxyVotingEnabled, setProxyVotingEnabled] = useState(false);
  const [anonymousVoting, setAnonymousVoting] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [showForm, setShowForm] = useState(false);
  const [formData, setFormData] = useState<ProxyFormState>(emptyForm);
  const [submitting, setSubmitting] = useState(false);
  const [revokingId, setRevokingId] = useState<string | null>(null);
  const [members, setMembers] = useState<{ id: string; label: string }[]>([]);
  const fieldId = useId();

  const fetchAuthorizations = useCallback(async () => {
    try {
      setLoading(true);
      setError(null);
      const data = await electionService.getProxyAuthorizations(electionId);
      setAuthorizations(data.authorizations);
      setProxyVotingEnabled(data.proxy_voting_enabled);
      setAnonymousVoting(Boolean(data.anonymous_voting));
    } catch (err: unknown) {
      setError(getErrorMessage(err, 'Failed to load proxy authorizations'));
    } finally {
      setLoading(false);
    }
  }, [electionId]);

  useEffect(() => {
    void fetchAuthorizations();
  }, [fetchAuthorizations]);

  // Both members used to be typed in as user IDs, which no screen shows a
  // secretary; they are chosen by name instead. The names come from the
  // election's eligibility roster rather than the member directory: the
  // roster needs elections.manage, the grant the authorization itself needs,
  // while the directory needs a roster grant an election secretary may not
  // hold. Two members who share a name get their email beside it, so the
  // secretary cannot authorize the wrong one.
  useEffect(() => {
    if (!showForm || members.length > 0) return;
    electionService
      .getEligibilityRoster(electionId)
      .then((data) => {
        // Counted as the option shows the name: a native option label
        // collapses runs of whitespace, so "Mary  Ann" reads as "Mary Ann".
        const shown = (name: string) => name.replace(/\s+/g, ' ').trim();
        const counts = new Map<string, number>();
        for (const m of data.roster) counts.set(shown(m.full_name), (counts.get(shown(m.full_name)) ?? 0) + 1);
        setMembers(
          data.roster.map((m) => ({
            id: m.user_id,
            label:
              (counts.get(shown(m.full_name)) ?? 0) > 1
                ? `${m.full_name} (${m.email || m.user_id.slice(0, 8)})`
                : m.full_name,
          }))
        );
      })
      .catch((err: unknown) => toast.error(getErrorMessage(err, 'Failed to load members')));
  }, [showForm, members.length, electionId]);

  const handleAdd = async () => {
    if (!formData.delegating_user_id.trim() || !formData.proxy_user_id.trim() || !formData.reason.trim()) {
      toast.error('All fields are required');
      return;
    }

    if (formData.delegating_user_id.trim() === formData.proxy_user_id.trim()) {
      toast.error('Delegating member and proxy member must be different');
      return;
    }

    if (anonymousVoting && !formData.anonymity_acknowledged) {
      toast.error("Confirm the member's acknowledgement before authorizing");
      return;
    }

    try {
      setSubmitting(true);
      const createData: ProxyAuthorizationCreate = {
        delegating_user_id: formData.delegating_user_id.trim(),
        proxy_user_id: formData.proxy_user_id.trim(),
        proxy_type: formData.proxy_type,
        reason: formData.reason.trim(),
        ...(anonymousVoting ? { anonymity_acknowledged: formData.anonymity_acknowledged } : {}),
      };
      const newAuth = await electionService.addProxyAuthorization(electionId, createData);
      setAuthorizations((prev) => [...prev, newAuth]);
      setFormData(emptyForm);
      setShowForm(false);
      toast.success('Proxy authorization added');
    } catch (err: unknown) {
      toast.error(getErrorMessage(err, 'Failed to add proxy authorization'));
    } finally {
      setSubmitting(false);
    }
  };

  const handleRevoke = async (authId: string, delegatingName?: string) => {
    const label = delegatingName || 'this member';
    if (
      !(await confirm({
        title: 'Revoke proxy authorization',
        message: `Revoke the proxy authorization for ${label}? Their proxy will no longer be able to vote on their behalf.`,
        confirmLabel: 'Revoke',
        cancelLabel: 'Keep it',
      }))
    )
      return;

    try {
      setRevokingId(authId);
      await electionService.revokeProxyAuthorization(electionId, authId);
      setAuthorizations((prev) =>
        prev.map((a) => (a.id === authId ? { ...a, revoked_at: new Date().toISOString() } : a))
      );
      toast.success('Proxy authorization revoked');
    } catch (err: unknown) {
      toast.error(getErrorMessage(err, 'Failed to revoke proxy authorization'));
    } finally {
      setRevokingId(null);
    }
  };

  const activeAuthorizations = authorizations.filter((a) => !a.revoked_at);
  const revokedAuthorizations = authorizations.filter((a) => a.revoked_at);

  if (loading) {
    return (
      <div className="bg-theme-surface rounded-lg p-6 backdrop-blur-xs">
        <div className="text-theme-text-muted py-4 text-center">Loading proxy authorizations...</div>
      </div>
    );
  }

  if (error) {
    return (
      <div className="bg-theme-surface rounded-lg p-6 backdrop-blur-xs">
        <div className="mb-4 rounded-sm border border-red-500/30 bg-red-500/10 p-3">
          <p role="alert" className="text-sm text-red-700 dark:text-red-300">
            {error}
          </p>
        </div>
        <button
          type="button"
          onClick={() => {
            void fetchAuthorizations();
          }}
          className="btn-info rounded-md text-sm"
        >
          Retry
        </button>
      </div>
    );
  }

  return (
    <div className="bg-theme-surface rounded-lg p-6 backdrop-blur-xs">
      {/* Header */}
      <div className="mb-4 flex items-center justify-between">
        <h3 className="text-theme-text-primary text-lg font-medium">
          Proxy Voting ({activeAuthorizations.length} active)
        </h3>
        {canManage && proxyVotingEnabled && (
          <button
            type="button"
            onClick={() => {
              setShowForm(!showForm);
              setFormData(emptyForm);
            }}
            className="btn-info rounded-md text-sm"
          >
            {showForm ? 'Cancel' : '+ Add Authorization'}
          </button>
        )}
      </div>

      {/* Proxy voting status */}
      <div
        className={`mb-4 rounded p-3 text-sm ${
          proxyVotingEnabled
            ? 'border border-green-500/30 bg-green-500/10 text-green-800 dark:text-green-300'
            : 'border border-yellow-500/30 bg-yellow-500/10 text-yellow-800 dark:text-yellow-300'
        }`}
        role="status"
        aria-live="polite"
      >
        {proxyVotingEnabled
          ? 'Proxy voting is enabled for this organization.'
          : 'Proxy voting is not enabled for this organization. Contact an administrator to enable it.'}
      </div>

      {/* Add Authorization Form */}
      {showForm && canManage && (
        <div className="card-secondary mb-6 p-4">
          <h4 className="text-theme-text-primary mb-3 text-sm font-semibold">New Proxy Authorization</h4>
          <div className="space-y-3">
            <div>
              <label htmlFor={`${fieldId}-delegating`} className="text-theme-text-primary block text-sm font-medium">
                Delegating Member (Absent) *
              </label>
              <select
                id={`${fieldId}-delegating`}
                value={formData.delegating_user_id}
                onChange={(e) => setFormData((prev) => ({ ...prev, delegating_user_id: e.target.value }))}
                className="form-input mt-1 shadow-xs"
              >
                <option value="">Select the absent member…</option>
                {members
                  .filter((m) => m.id !== formData.proxy_user_id)
                  .map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.label}
                    </option>
                  ))}
              </select>
            </div>
            <div>
              <label htmlFor={`${fieldId}-proxy`} className="text-theme-text-primary block text-sm font-medium">
                Proxy Member (Voting on behalf) *
              </label>
              <select
                id={`${fieldId}-proxy`}
                value={formData.proxy_user_id}
                onChange={(e) => setFormData((prev) => ({ ...prev, proxy_user_id: e.target.value }))}
                className="form-input mt-1 shadow-xs"
              >
                <option value="">Select who votes for them…</option>
                {members
                  .filter((m) => m.id !== formData.delegating_user_id)
                  .map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.label}
                    </option>
                  ))}
              </select>
            </div>
            <div>
              <label htmlFor={`${fieldId}-type`} className="text-theme-text-primary block text-sm font-medium">
                Type *
              </label>
              <select
                id={`${fieldId}-type`}
                aria-describedby={`${fieldId}-type-hint`}
                value={formData.proxy_type}
                onChange={(e) =>
                  setFormData((prev) => ({
                    ...prev,
                    proxy_type: e.target.value as 'single_election' | 'regular',
                  }))
                }
                className="form-input mt-1 shadow-xs"
              >
                <option value="single_election">Single Election</option>
                <option value="regular">Standing Proxy</option>
              </select>
              <p id={`${fieldId}-type-hint`} className="text-theme-text-muted mt-1 text-xs">
                Either way it is recorded on this election only. Add a standing proxy again on each later election.
              </p>
            </div>
            <div>
              <label htmlFor={`${fieldId}-reason`} className="text-theme-text-primary block text-sm font-medium">
                Reason *
              </label>
              <textarea
                id={`${fieldId}-reason`}
                value={formData.reason}
                onChange={(e) => setFormData((prev) => ({ ...prev, reason: e.target.value }))}
                rows={2}
                className="form-input mt-1 shadow-xs"
                placeholder="Reason for proxy authorization (e.g., medical leave, out of town)"
              />
            </div>
            {anonymousVoting && (
              <div className="alert-warning rounded-md p-3 text-sm" role="note">
                <p>{PROXY_ANONYMITY_WARNING}</p>
                <label className="mt-2 flex items-start gap-2">
                  <input
                    type="checkbox"
                    className="form-checkbox mt-0.5"
                    checked={formData.anonymity_acknowledged}
                    onChange={(e) => setFormData((prev) => ({ ...prev, anonymity_acknowledged: e.target.checked }))}
                  />
                  <span>
                    The delegating member has been told this and accepts it. They will also be emailed this warning.
                  </span>
                </label>
              </div>
            )}
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowForm(false)}
                className="border-theme-surface-border text-theme-text-secondary hover:bg-theme-surface-secondary rounded-md border px-3 py-2 text-sm"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => {
                  void handleAdd();
                }}
                disabled={
                  submitting ||
                  !formData.delegating_user_id.trim() ||
                  !formData.proxy_user_id.trim() ||
                  !formData.reason.trim() ||
                  (anonymousVoting && !formData.anonymity_acknowledged)
                }
                className="btn-info rounded-md text-sm"
              >
                {submitting ? 'Adding...' : 'Add Authorization'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Authorizations List */}
      {activeAuthorizations.length === 0 && revokedAuthorizations.length === 0 ? (
        <div className="text-theme-text-muted py-8 text-center">
          <p>No proxy authorizations for this election.</p>
          {canManage && proxyVotingEnabled && (
            <p className="mt-1 text-sm">Select Add Authorization to let a member vote for an absent member.</p>
          )}
        </div>
      ) : (
        <div className="space-y-2">
          {activeAuthorizations.map((auth) => (
            <div key={auth.id} className="card-secondary p-4">
              <div className="flex items-center justify-between">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-theme-text-primary font-medium">
                      {auth.delegating_user_name || auth.delegating_user_id}
                    </span>
                    <span className="text-theme-text-muted text-sm">via</span>
                    <span className="text-theme-text-primary font-medium">
                      {auth.proxy_user_name || auth.proxy_user_id}
                    </span>
                    <span
                      className={`rounded px-2 py-0.5 text-xs ${
                        auth.proxy_type === 'single_election'
                          ? 'bg-blue-500/20 text-blue-700 dark:text-blue-300'
                          : 'bg-purple-500/20 text-purple-700 dark:text-purple-300'
                      }`}
                    >
                      {auth.proxy_type === 'single_election' ? 'Single Election' : 'Standing Proxy'}
                    </span>
                    <span className="rounded-sm bg-green-500/20 px-2 py-0.5 text-xs text-green-800 dark:text-green-300">
                      Active
                    </span>
                  </div>
                  <p className="text-theme-text-muted mt-1 truncate text-sm">{auth.reason}</p>
                  <p className="text-theme-text-muted mt-1 text-xs">
                    Authorized {formatDate(auth.authorized_at, tz)}
                    {auth.authorized_by_name ? ` by ${auth.authorized_by_name}` : ''}
                  </p>
                </div>
                {canManage && (
                  <button
                    type="button"
                    onClick={() => {
                      void handleRevoke(auth.id, auth.delegating_user_name);
                    }}
                    disabled={revokingId === auth.id}
                    aria-label={`Revoke proxy authorization for ${auth.delegating_user_name || auth.delegating_user_id}`}
                    className="ml-4 rounded-sm bg-red-500/20 px-3 py-1 text-xs text-red-800 hover:bg-red-500/30 disabled:opacity-50 dark:text-red-300"
                  >
                    {revokingId === auth.id ? 'Revoking...' : 'Revoke'}
                  </button>
                )}
              </div>
            </div>
          ))}

          {/* Revoked Authorizations */}
          {revokedAuthorizations.length > 0 && (
            <>
              <h4 className="text-theme-text-muted mt-6 mb-2 text-sm font-semibold tracking-wider uppercase">
                Revoked ({revokedAuthorizations.length})
              </h4>
              {revokedAuthorizations.map((auth) => (
                <div key={auth.id} className="card-secondary p-4 opacity-50">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-theme-text-muted font-medium">
                      {auth.delegating_user_name || auth.delegating_user_id}
                    </span>
                    <span className="text-theme-text-muted text-sm">via</span>
                    <span className="text-theme-text-muted font-medium">
                      {auth.proxy_user_name || auth.proxy_user_id}
                    </span>
                    <span
                      className={`rounded px-2 py-0.5 text-xs ${
                        auth.proxy_type === 'single_election'
                          ? 'bg-blue-500/20 text-blue-700 dark:text-blue-300'
                          : 'bg-purple-500/20 text-purple-700 dark:text-purple-300'
                      }`}
                    >
                      {auth.proxy_type === 'single_election' ? 'Single Election' : 'Standing Proxy'}
                    </span>
                    <span className="rounded-sm bg-red-500/20 px-2 py-0.5 text-xs text-red-800 dark:text-red-300">
                      Revoked
                    </span>
                  </div>
                  <p className="text-theme-text-muted mt-1 truncate text-sm">{auth.reason}</p>
                  <p className="text-theme-text-muted mt-1 text-xs">
                    Revoked {auth.revoked_at ? formatDate(auth.revoked_at, tz) : ''}
                  </p>
                </div>
              ))}
            </>
          )}
        </div>
      )}
    </div>
  );
};

export default ProxyVotingManagement;
