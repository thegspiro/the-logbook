/**
 * A custom position's name is trimmed and bounded before it becomes an id
 * (app review B25, ONB7-4).
 *
 * The id was derived from the name as typed, so " Safety Officer " and
 * "Safety Officer" became two positions with different slugs, and the name was
 * stored with its spaces. The backend refuses a name over 100 characters, which
 * the field did not stop, so the department only learned of it at Continue.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';

const savePositionsConfig = vi.fn();
vi.mock('../services/api-client', () => ({
  apiClient: {
    savePositionsConfig: (...args: unknown[]) => savePositionsConfig(...args) as unknown,
  },
}));

const toastError = vi.fn();
vi.mock('react-hot-toast', () => ({
  default: { success: vi.fn(), error: (...args: unknown[]) => toastError(...args) as unknown },
}));

// The two ladders each own an API of their own; this file is about the step's
// Continue, so they are stubbed down to what it needs to know.
let ladderDirty = false;
let ladderNeverSaved = false;
let ladderLoading = false;
let tierNamePending = false;
let rankFormPending = false;
vi.mock('../components', async () => {
  const actual = await vi.importActual<typeof import('../components')>('../components');
  const React = await import('react');
  return {
    ...actual,
    RankLadderSection: ({ onPendingChange }: { onPendingChange?: (p: boolean) => void }) => {
      React.useEffect(() => onPendingChange?.(rankFormPending), [onPendingChange]);
      return null;
    },
    MembershipLadderSection: ({
      onDirtyChange,
      onLoadingChange,
      onPendingTierChange,
    }: {
      onDirtyChange?: (d: boolean, neverSaved: boolean) => void;
      onLoadingChange?: (l: boolean) => void;
      onPendingTierChange?: (p: boolean) => void;
    }) => {
      React.useEffect(() => onDirtyChange?.(ladderDirty, ladderNeverSaved), [onDirtyChange]);
      React.useEffect(() => onLoadingChange?.(ladderLoading), [onLoadingChange]);
      React.useEffect(() => onPendingTierChange?.(tierNamePending), [onPendingTierChange]);
      return null;
    },
  };
});

import RoleSetup from './RoleSetup';
import { useOnboardingStore } from '../store';
import { ThemeProvider } from '../../../contexts/ThemeContext';

const renderStep = () =>
  render(
    <ThemeProvider>
      <MemoryRouter>
        <RoleSetup />
      </MemoryRouter>
    </ThemeProvider>
  );

beforeEach(() => {
  vi.clearAllMocks();
  ladderDirty = false;
  ladderNeverSaved = false;
  ladderLoading = false;
  tierNamePending = false;
  rankFormPending = false;
  savePositionsConfig.mockResolvedValue({ data: { created: [], updated: [], removed: [] } });
  useOnboardingStore.setState({
    departmentName: 'Falls Church VFD',
    organizationType: 'fire_department',
    positionsConfig: null,
    reconciledSeededSlugs: [],
  });
});

const createCustom = async (user: ReturnType<typeof userEvent.setup>, name: string) => {
  await user.click(screen.getAllByRole('button', { name: /create custom position/i })[0] as HTMLElement);
  const field = screen.getByLabelText(/position name/i);
  await user.clear(field);
  // Pasted, not typed: a keystroke per character re-renders this whole step
  // each time, which took the case past the 5s timeout on a loaded CI runner.
  // The padded value still arrives padded, which is what the cases test.
  await user.click(field);
  await user.paste(name);
  await user.click(screen.getByRole('button', { name: 'Create Position' }));
};

describe('custom position name', () => {
  it('treats a padded name as the same position', async () => {
    const user = userEvent.setup();
    renderStep();

    await createCustom(user, '  Social Media Manager  ');
    await createCustom(user, 'Social Media Manager');

    expect(toastError).toHaveBeenCalledWith('A position with this name already exists');
  });

  it('submits the trimmed name and a slug with no stray separators', async () => {
    const user = userEvent.setup();
    renderStep();

    await createCustom(user, '  Social Media Manager  ');
    await user.click(screen.getByRole('button', { name: /continue to stations/i }));

    await waitFor(() => expect(savePositionsConfig).toHaveBeenCalled());
    const payload = savePositionsConfig.mock.calls[0]?.[0] as { positions: { id: string; name: string }[] };
    const custom = payload.positions.find((p) => p.name.includes('Social Media Manager'));
    expect(custom).toMatchObject({ id: 'social_media_manager', name: 'Social Media Manager' });
  });

  it('gives a name with punctuation the id the Positions screen would', async () => {
    const user = userEvent.setup();
    renderStep();

    await createCustom(user, "Chief's Aide / Driver");
    await user.click(screen.getByRole('button', { name: /continue to stations/i }));

    await waitFor(() => expect(savePositionsConfig).toHaveBeenCalled());
    const payload = savePositionsConfig.mock.calls[0]?.[0] as { positions: { id: string; name: string }[] };
    expect(payload.positions.find((p) => p.name === "Chief's Aide / Driver")?.id).toBe('chief_s_aide_driver');
  });

  it('refuses a name with nothing an id can be made from', async () => {
    const user = userEvent.setup();
    renderStep();

    await createCustom(user, '---');

    expect(toastError).toHaveBeenCalledWith('Use at least one letter or number in the position name');
  });

  it('stops at the lengths the backend accepts', async () => {
    const user = userEvent.setup();
    renderStep();

    await user.click(screen.getAllByRole('button', { name: /create custom position/i })[0] as HTMLElement);
    expect(screen.getByLabelText(/position name/i)).toHaveAttribute('maxLength', '100');
    expect(screen.getByLabelText(/description/i)).toHaveAttribute('maxLength', '500');
  });

  it('removes a position from the keyboard, not only with a mouse', async () => {
    const user = userEvent.setup();
    renderStep();
    await createCustom(user, 'Social Media Manager');

    screen.getByRole('button', { name: 'Remove Social Media Manager position' }).focus();
    await user.keyboard('{Enter}');

    expect(screen.queryByRole('button', { name: 'Remove Social Media Manager position' })).not.toBeInTheDocument();
  });
});
