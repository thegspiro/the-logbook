import { act, renderHook, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import api from '../services/apiClient';
import { organizationService } from '../services/userServices';
import { useEnabledModules } from './useEnabledModules';

vi.mock('../services/apiClient', () => ({
  default: { get: vi.fn(), patch: vi.fn() },
}));

describe('useEnabledModules', () => {
  it('updates mounted consumers after an organization module save without remounting', async () => {
    vi.mocked(api.get).mockResolvedValue({
      data: { configured: true, enabled_modules: ['apparatus', 'facilities', 'integrations', 'scheduling'] },
    });
    const { result: navigation } = renderHook(() => useEnabledModules());
    const { result: routeGate } = renderHook(() => useEnabledModules());
    await waitFor(() => expect(navigation.current.isLoading).toBe(false));
    expect(routeGate.current.isModuleOn('integrations')).toBe(true);

    vi.mocked(api.patch).mockResolvedValue({
      data: { configured: true, enabled_modules: ['scheduling'] },
    });
    await act(async () => {
      await organizationService.updateModuleSettings({ apparatus: false, facilities: false, integrations: false });
    });

    for (const result of [navigation, routeGate]) {
      expect(result.current.isModuleOn('integrations')).toBe(false);
      expect(result.current.isModuleOn('apparatus')).toBe(false);
      expect(result.current.isModuleOn('facilities')).toBe(false);
      expect(result.current.isModuleOn('scheduling')).toBe(true);
    }
  });
});
