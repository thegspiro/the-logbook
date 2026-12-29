import React from 'react';
import { act, renderHook, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ConfirmProvider } from '../contexts/ConfirmContext';
import { onSignOut } from '../utils/unsavedEntries';

const skillsMayGo = vi.hoisted(() => vi.fn<() => Promise<boolean>>());
vi.mock('./useSkillsLogoutGuard', () => ({ useSkillsLogoutGuard: () => skillsMayGo }));

import { useSignOutGuard } from './useSignOutGuard';

const wrapper = ({ children }: { children: React.ReactNode }) => <ConfirmProvider>{children}</ConfirmProvider>;

describe('useSignOutGuard', () => {
  let cleanup: Array<() => void> = [];
  beforeEach(() => {
    skillsMayGo.mockReset();
    skillsMayGo.mockResolvedValue(true);
  });
  afterEach(() => {
    cleanup.forEach((undo) => undo());
    cleanup = [];
  });

  const ask = () => {
    const { result } = renderHook(() => useSignOutGuard(), { wrapper });
    let decision: Promise<boolean> = Promise.resolve(false);
    act(() => {
      decision = result.current();
    });
    return () => decision;
  };

  it('waits for the open page to save, then lets the sign-out through', async () => {
    let finish: (saved: boolean) => void = () => undefined;
    cleanup.push(onSignOut(() => new Promise((resolve) => (finish = resolve))));
    const decision = ask();
    await Promise.resolve();
    expect(skillsMayGo).not.toHaveBeenCalled();
    finish(true);
    await expect(decision()).resolves.toBe(true);
  });

  it.each([
    ['cannot save', () => Promise.resolve(false)],
    ['fails while saving', () => Promise.reject(new Error('Network Error'))],
  ])('asks when the open page %s', async (_what, saver) => {
    cleanup.push(onSignOut(saver));
    const decision = ask();
    await userEvent.click(await screen.findByRole('button', { name: 'Stay signed in' }));
    await expect(decision()).resolves.toBe(false);
    expect(skillsMayGo).not.toHaveBeenCalled();
  });

  it('asks about a form that would warn before being left, and signs out when told to', async () => {
    const warn = (event: Event) => event.preventDefault();
    window.addEventListener('beforeunload', warn);
    cleanup.push(() => window.removeEventListener('beforeunload', warn));
    const decision = ask();
    await userEvent.click(await screen.findByRole('button', { name: 'Sign out and discard' }));
    await expect(decision()).resolves.toBe(true);
  });

  it('forgets a page that has closed', async () => {
    onSignOut(() => Promise.resolve(false))();
    await expect(ask()()).resolves.toBe(true);
  });

  it('still asks about unsent skills evaluations', async () => {
    skillsMayGo.mockResolvedValue(false);
    await expect(ask()()).resolves.toBe(false);
  });
});
