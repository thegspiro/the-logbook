import React, { ReactElement } from 'react';
import { render, RenderOptions } from '@testing-library/react';
import { BrowserRouter } from 'react-router';
import { ConfirmProvider } from '../contexts/ConfirmContext';
import { vi } from 'vitest';
import type { RSVP, QRCheckInData } from '../types/event';

/**
 * Custom render function that wraps components with common providers
 */
export function renderWithRouter(ui: ReactElement, options?: Omit<RenderOptions, 'wrapper'>) {
  // ConfirmProvider is part of the app shell in App.tsx, so anything under test
  // that asks for a confirmation needs it here too — useConfirm throws without
  // one rather than hanging on a promise nothing will settle.
  const Wrapper = ({ children }: { children: React.ReactNode }) => {
    return (
      <BrowserRouter>
        <ConfirmProvider>{children}</ConfirmProvider>
      </BrowserRouter>
    );
  };

  return render(ui, { wrapper: Wrapper, ...options });
}

/**
 * The element at `index` of a query's results, failing the test when the query
 * found fewer — rather than handing `undefined` on to the next interaction.
 */
export function nth<T>(items: readonly T[], index: number): T {
  const item = items[index];
  if (item === undefined) {
    throw new Error(`Expected at least ${index + 1} match(es), found ${items.length}`);
  }
  return item;
}

/**
 * Mock event data for testing
 */
export const mockEvent = {
  id: '1',
  name: 'Test Event',
  description: 'Test event description',
  event_type: 'business_meeting',
  location: 'Test Location',
  start_datetime: '2026-01-25T18:00:00Z',
  end_datetime: '2026-01-25T20:00:00Z',
  organization_id: '1',
  created_by_id: '1',
  requires_rsvp: true,
  capacity: 50,
  is_mandatory: false,
  is_cancelled: false,
  allowed_rsvp_statuses: ['going', 'not_going'],
  created_at: '2026-01-20T10:00:00Z',
  updated_at: '2026-01-20T10:00:00Z',
};

/**
 * Mock QR check-in data
 */
export const mockQRCheckInData: QRCheckInData = {
  event_id: '1',
  event_name: 'Test Event',
  event_type: 'business_meeting',
  location: 'Test Location',
  start_datetime: '2026-01-25T18:00:00Z',
  end_datetime: '2026-01-25T20:00:00Z',
  check_in_start: '2026-01-25T17:00:00Z',
  check_in_end: '2026-01-25T20:00:00Z',
  is_valid: true,
  can_check_in: true,
  check_in_code: 'qShownNow',
  nfc_tag_key: 'eTagKey',
  check_in_pass: '1799999999.pass',
  actual_end_time: undefined,
  timezone: 'America/New_York',
};

/**
 * Mock RSVP data
 */
export const mockRSVP: RSVP = {
  id: '1',
  event_id: '1',
  user_id: '1',
  status: 'going',
  guest_count: 0,
  checked_in: true,
  checked_in_at: '2026-01-25T18:15:00Z',
  attendance_duration_minutes: undefined,
  responded_at: '2026-01-20T10:00:00Z',
  updated_at: '2026-01-25T18:15:00Z',
};

/**
 * Mock user data
 */
export const mockUser = {
  id: '1',
  email: 'test@example.com',
  first_name: 'Test',
  last_name: 'User',
  organization_id: '1',
  roles: [],
};

/**
 * Create a mock API response
 */
export function createMockApiResponse<T>(data: T, delay = 0) {
  return new Promise<T>((resolve) => {
    setTimeout(() => resolve(data), delay);
  });
}

/**
 * Create a mock API error
 */
export function createMockApiError(message: string, status = 400) {
  const error = new Error(message) as Error & { response: { data: { detail: string }; status: number } };
  error.response = {
    data: { detail: message },
    status,
  };
  return error;
}

/**
 * Mock navigation
 */
export const mockNavigate = vi.fn();
export const mockUseParams = vi.fn();

/**
 * Mock event service
 */
export const createMockEventService = () => ({
  getEvents: vi.fn(),
  getEvent: vi.fn(),
  createEvent: vi.fn(),
  updateEvent: vi.fn(),
  deleteEvent: vi.fn(),
  cancelEvent: vi.fn(),
  getQRCheckInData: vi.fn(),
  selfCheckIn: vi.fn(),
  checkInAttendee: vi.fn(),
  getEligibleMembers: vi.fn(),
  createOrUpdateRSVP: vi.fn(),
  recordActualTimes: vi.fn(),
});
