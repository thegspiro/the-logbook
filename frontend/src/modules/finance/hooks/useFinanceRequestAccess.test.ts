/**
 * A suspended member who may sign in keeps `finance.request` so they can read
 * the requests they submitted (owner decision 2026-12-18), but every change
 * they try is refused by the server. `/auth/me` reports them `is_active:
 * false`, so the hook offers them nothing to do: no New, Edit, Submit,
 * Cancel or claim, while the lists and details stay open.
 */

import { describe, it, expect, beforeEach } from 'vitest';
import { renderHook } from '@testing-library/react';
import { useAuthStore } from '../../../stores/authStore';
import type { CurrentUser } from '../../../types/auth';
import { useFinanceRequestAccess } from './useFinanceRequestAccess';

const member = (permissions: string[], isActive: boolean): CurrentUser => ({
  id: 'u-1',
  username: 'alex',
  email: 'alex@example.test',
  organization_id: 'org-1',
  timezone: 'UTC',
  roles: [],
  positions: [],
  rank: null,
  membership_type: null,
  permissions,
  is_active: isActive,
  email_verified: true,
  mfa_enabled: false,
  password_expired: false,
  must_change_password: false,
});

const access = () => renderHook(() => useFinanceRequestAccess()).result.current;

describe('useFinanceRequestAccess', () => {
  beforeEach(() => {
    useAuthStore.setState({ user: null });
  });

  it('lets a current member raise and act on their own requests', () => {
    useAuthStore.setState({ user: member(['finance.request'], true) });
    const a = access();
    expect(a.readOnly).toBe(false);
    expect(a.canRaise).toBe(true);
    expect(a.canActAsRequester('u-1')).toBe(true);
    expect(a.canActAsRequester('u-2')).toBe(false);
    expect(a.isOwn('u-1')).toBe(true);
  });

  it('offers a suspended member nothing to change, their own requests included', () => {
    useAuthStore.setState({ user: member(['finance.request'], false) });
    const a = access();
    expect(a.readOnly).toBe(true);
    expect(a.canRaise).toBe(false);
    expect(a.canActAsRequester('u-1')).toBe(false);
    expect(a.isOwn('u-1')).toBe(false);
    expect(a.seesAllRequests).toBe(false);
  });
});
