/**
 * Owner decisions 2026-12-02: the RSVP form starts with the member's saved
 * needs, sends accessibility needs (and dietary restrictions, where the event
 * asks) only when the member is going, and leaves stored values alone when
 * the saved ones could not be loaded.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, renderHook, waitFor } from '@testing-library/react';
import type React from 'react';

const mockCreateOrUpdateRSVP = vi.fn();
const mockGetMyEventNeeds = vi.fn();

vi.mock('../services/api', () => ({
  eventService: {
    createOrUpdateRSVP: (...a: unknown[]) => mockCreateOrUpdateRSVP(...a) as unknown,
  },
  userService: {
    getMyEventNeeds: (...a: unknown[]) => mockGetMyEventNeeds(...a) as unknown,
  },
}));

vi.mock('../contexts/ConfirmContext', () => ({ useConfirm: () => ({ confirm: vi.fn() }) }));
vi.mock('./useTimezone', () => ({ useTimezone: () => 'America/Chicago' }));
vi.mock('react-hot-toast', () => ({ default: { success: vi.fn(), error: vi.fn() } }));

import { useRSVPForm } from './useRSVPForm';
import { useAuthStore } from '../stores/authStore';
import type { CurrentUser } from '../types/auth';
import type { Event } from '../types/event';

const event = (ask: boolean) =>
  ({ id: 'e1', is_recurring: false, recurrence_parent_id: null, ask_dietary_restrictions: ask }) as unknown as Event;

const open = async (ask: boolean) => {
  const onSuccess = vi.fn().mockResolvedValue(undefined);
  const { result } = renderHook(() => useRSVPForm({ eventId: 'e1', event: event(ask), onSuccess }));
  act(() => result.current.openModal());
  return result;
};

const submit = async (result: Awaited<ReturnType<typeof open>>) => {
  await act(async () => {
    await result.current.handleSubmit({ preventDefault: vi.fn() } as unknown as React.FormEvent);
  });
  return mockCreateOrUpdateRSVP.mock.calls[0]?.[1] as Record<string, unknown>;
};

describe('useRSVPForm saved needs', () => {
  beforeEach(() => {
    useAuthStore.setState({ user: null });
    mockCreateOrUpdateRSVP.mockReset();
    mockCreateOrUpdateRSVP.mockResolvedValue({});
    mockGetMyEventNeeds.mockReset();
    mockGetMyEventNeeds.mockResolvedValue({ dietary_restrictions: 'Vegetarian', accessibility_needs: 'Ramp access' });
  });

  it('starts with the saved needs and sends both where the event serves food', async () => {
    const result = await open(true);
    await waitFor(() => expect(result.current.rsvpAccessibilityNeeds).toBe('Ramp access'));
    expect(result.current.rsvpDietaryRestrictions).toBe('Vegetarian');

    const payload = await submit(result);

    expect(payload).toMatchObject({
      status: 'going',
      dietary_restrictions: 'Vegetarian',
      accessibility_needs: 'Ramp access',
    });
  });

  it('neither reads nor sends the saved needs at a shared station', async () => {
    useAuthStore.setState({
      user: { id: 'u1', station: { id: 's1', name: 'Lobby', areas: ['events'] } } as CurrentUser,
    });
    const result = await open(true);

    const payload = await submit(result);

    expect(mockGetMyEventNeeds).not.toHaveBeenCalled();
    expect(payload).not.toHaveProperty('dietary_restrictions');
    expect(payload).not.toHaveProperty('accessibility_needs');
  });

  it('leaves dietary restrictions out where the event does not ask', async () => {
    const result = await open(false);
    await waitFor(() => expect(result.current.rsvpAccessibilityNeeds).toBe('Ramp access'));

    const payload = await submit(result);

    expect(payload).not.toHaveProperty('dietary_restrictions');
    expect(payload).toHaveProperty('accessibility_needs', 'Ramp access');
  });

  it('sends neither for a member who is not going', async () => {
    const result = await open(true);
    await waitFor(() => expect(result.current.rsvpAccessibilityNeeds).toBe('Ramp access'));
    act(() => result.current.setRsvpStatus('not_going'));

    const payload = await submit(result);

    expect(payload).not.toHaveProperty('dietary_restrictions');
    expect(payload).not.toHaveProperty('accessibility_needs');
  });

  it('leaves stored values alone when the saved needs cannot be loaded', async () => {
    mockGetMyEventNeeds.mockRejectedValue(new Error('offline'));
    const result = await open(true);
    await waitFor(() => expect(mockGetMyEventNeeds).toHaveBeenCalled());

    const payload = await submit(result);

    expect(result.current.rsvpAccessibilityNeeds).toBe('');
    expect(payload).not.toHaveProperty('dietary_restrictions');
    expect(payload).not.toHaveProperty('accessibility_needs');
  });

  /**
   * App review B27, FE2-16. A member with nothing saved on the profile, which
   * is every member who answered before 2026-12-02, had both boxes marked as
   * touched by the load anyway. Reopening an existing RSVP to change the guest
   * count then sent explicit nulls and erased the accommodation stored on it.
   * An empty saved value is now no reason to send the field.
   */
  it('leaves stored values alone when nothing is saved on the profile', async () => {
    mockGetMyEventNeeds.mockResolvedValue({ dietary_restrictions: null, accessibility_needs: null });
    const result = await open(true);
    await waitFor(() => expect(mockGetMyEventNeeds).toHaveBeenCalled());
    await act(async () => {
      await Promise.resolve();
    });

    const payload = await submit(result);

    expect(payload).not.toHaveProperty('dietary_restrictions');
    expect(payload).not.toHaveProperty('accessibility_needs');
  });

  it('sends only the need that is saved', async () => {
    mockGetMyEventNeeds.mockResolvedValue({ dietary_restrictions: null, accessibility_needs: 'Ramp access' });
    const result = await open(true);
    await waitFor(() => expect(result.current.rsvpAccessibilityNeeds).toBe('Ramp access'));

    const payload = await submit(result);

    expect(payload).not.toHaveProperty('dietary_restrictions');
    expect(payload).toHaveProperty('accessibility_needs', 'Ramp access');
  });
});
