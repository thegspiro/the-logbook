/**
 * React hooks for Public Portal functionality
 */

import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { toast } from 'react-hot-toast';
import { getErrorMessage } from '../../../utils/errorHandling';
import * as api from '../services/publicPortalApi';
import type {
  PublicPortalConfig,
  PublicPortalAPIKey,
  PublicPortalAPIKeyCreated,
  PublicPortalAccessLog,
  PublicPortalUsageStats,
  PublicPortalDataWhitelist,
  CreateAPIKeyRequest,
  UpdateConfigRequest,
  AccessLogFilters,
} from '../types';

// ============================================================================
// usePortalConfig - Manage portal configuration
// ============================================================================

export const usePortalConfig = () => {
  const [config, setConfig] = useState<PublicPortalConfig | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const fetchConfig = useCallback(async () => {
    try {
      setLoading(true);
      setError(null);
      const data = await api.getConfig();
      setConfig(data);
    } catch (err: unknown) {
      const message = getErrorMessage(err, 'Failed to load configuration');
      setError(message);
      toast.error(message);
    } finally {
      setLoading(false);
    }
  }, []);

  const updateConfig = useCallback(async (updates: UpdateConfigRequest) => {
    try {
      const data = await api.updateConfig(updates);
      setConfig(data);
      toast.success('Configuration saved');
      return data;
    } catch (err: unknown) {
      const message = getErrorMessage(err, 'Failed to update configuration');
      toast.error(message);
      throw err;
    }
  }, []);

  const toggleEnabled = useCallback(
    async (enabled: boolean) => {
      return updateConfig({ enabled });
    },
    [updateConfig]
  );

  useEffect(() => {
    void fetchConfig();
  }, [fetchConfig]);

  return {
    config,
    loading,
    error,
    refetch: fetchConfig,
    updateConfig,
    toggleEnabled,
  };
};

// ============================================================================
// useAPIKeys - Manage API keys
// ============================================================================

export const useAPIKeys = (includeInactive = false) => {
  const [apiKeys, setApiKeys] = useState<PublicPortalAPIKey[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const fetchAPIKeys = useCallback(async () => {
    try {
      setLoading(true);
      setError(null);
      const data = await api.listAPIKeys(includeInactive);
      setApiKeys(data);
    } catch (err: unknown) {
      const message = getErrorMessage(err, 'Failed to load API keys');
      setError(message);
      toast.error(message);
    } finally {
      setLoading(false);
    }
  }, [includeInactive]);

  const createKey = useCallback(
    async (data: CreateAPIKeyRequest): Promise<PublicPortalAPIKeyCreated> => {
      try {
        const newKey = await api.createAPIKey(data);
        await fetchAPIKeys(); // Refresh list
        toast.success('API key created');
        return newKey;
      } catch (err: unknown) {
        const message = getErrorMessage(err, 'Failed to create API key');
        toast.error(message);
        throw err;
      }
    },
    [fetchAPIKeys]
  );

  const revokeKey = useCallback(
    async (keyId: string) => {
      try {
        await api.revokeAPIKey(keyId);
        await fetchAPIKeys(); // Refresh list
        toast.success('API key revoked');
      } catch (err: unknown) {
        const message = getErrorMessage(err, 'Failed to revoke API key');
        toast.error(message);
        throw err;
      }
    },
    [fetchAPIKeys]
  );

  useEffect(() => {
    void fetchAPIKeys();
  }, [fetchAPIKeys]);

  return {
    apiKeys,
    loading,
    error,
    refetch: fetchAPIKeys,
    createKey,
    revokeKey,
  };
};

// ============================================================================
// useAccessLogs - View access logs
// ============================================================================

export const useAccessLogs = (filters: AccessLogFilters = {}) => {
  const [logs, setLogs] = useState<PublicPortalAccessLog[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Stabilize filters reference to prevent infinite refetch loops.
  // JSON.stringify produces a stable dependency key so the callback
  // only changes when the filter *values* actually change.
  const filtersKey = JSON.stringify(filters);
  const filtersRef = useRef(filters);
  useMemo(() => {
    filtersRef.current = filters;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filtersKey]);

  // Only the latest request may write: filters change as an administrator
  // types, and an earlier, slower answer would otherwise replace a newer one.
  const requestSeq = useRef(0);

  const fetchLogs = useCallback(async () => {
    const seq = ++requestSeq.current;
    try {
      setLoading(true);
      setError(null);
      const data = await api.getAccessLogs(filtersRef.current);
      if (seq === requestSeq.current) setLogs(data);
    } catch (err: unknown) {
      if (seq !== requestSeq.current) return;
      const message = getErrorMessage(err, 'Failed to load access logs');
      setError(message);
      toast.error(message);
    } finally {
      if (seq === requestSeq.current) setLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filtersKey]);

  useEffect(() => {
    void fetchLogs();
  }, [fetchLogs]);

  return {
    logs,
    loading,
    error,
    refetch: fetchLogs,
  };
};

// ============================================================================
// useUsageStats - View usage statistics
// ============================================================================

export const useUsageStats = () => {
  const [stats, setStats] = useState<PublicPortalUsageStats | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const fetchStats = useCallback(async () => {
    try {
      setLoading(true);
      setError(null);
      const data = await api.getUsageStats();
      setStats(data);
    } catch (err: unknown) {
      const message = getErrorMessage(err, 'Failed to load usage statistics');
      setError(message);
      toast.error(message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void fetchStats();
  }, [fetchStats]);

  return {
    stats,
    loading,
    error,
    refetch: fetchStats,
  };
};

// ============================================================================
// useDataWhitelist - Manage data whitelist
// ============================================================================

export const useDataWhitelist = (category?: string) => {
  const [whitelist, setWhitelist] = useState<PublicPortalDataWhitelist[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // The re-read after a toggle must not raise `loading`: the tab swaps the
  // whole list for a spinner while it is set, so every switch flipped the page
  // to a spinner and back, reopened every section and moved the rows under
  // the pointer — a second tap then landed on a different field (W76-1).
  const loadWhitelist = useCallback(
    async (showSpinner: boolean) => {
      try {
        if (showSpinner) setLoading(true);
        setError(null);
        const data = await api.getWhitelist(category);
        setWhitelist(data);
      } catch (err: unknown) {
        const message = getErrorMessage(err, 'Failed to load data fields');
        // A failed re-read leaves the list as it is; only a first load that
        // failed has nothing to show.
        if (showSpinner) setError(message);
        toast.error(message);
      } finally {
        if (showSpinner) setLoading(false);
      }
    },
    [category]
  );

  const fetchWhitelist = useCallback(() => loadWhitelist(true), [loadWhitelist]);

  const toggleField = useCallback(
    async (entryId: string, isEnabled: boolean) => {
      try {
        await api.updateWhitelistEntry(entryId, isEnabled);
        setWhitelist((prev) =>
          prev.map((entry) => (entry.id === entryId ? { ...entry, is_enabled: isEnabled } : entry))
        );
        await loadWhitelist(false);
        toast.success(`Field ${isEnabled ? 'enabled' : 'disabled'}`);
      } catch (err: unknown) {
        const message = getErrorMessage(err, 'Failed to update field');
        toast.error(message);
        throw err;
      }
    },
    [loadWhitelist]
  );

  const bulkUpdate = useCallback(
    async (updates: Array<{ category: string; field: string; enabled: boolean }>) => {
      try {
        const result = await api.bulkUpdateWhitelist(updates);
        await loadWhitelist(false);
        toast.success(result.message);
      } catch (err: unknown) {
        const message = getErrorMessage(err, 'Failed to update fields');
        toast.error(message);
        throw err;
      }
    },
    [loadWhitelist]
  );

  useEffect(() => {
    void fetchWhitelist();
  }, [fetchWhitelist]);

  return {
    whitelist,
    loading,
    error,
    refetch: fetchWhitelist,
    toggleField,
    bulkUpdate,
  };
};
