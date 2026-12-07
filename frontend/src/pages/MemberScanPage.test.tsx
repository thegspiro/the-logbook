import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithRouter } from '../test/utils';
import { MemberScanPage } from './MemberScanPage';

// Mock html5-qrcode
const mockStart = vi.fn().mockResolvedValue(undefined);
const mockStop = vi.fn().mockResolvedValue(undefined);
const mockClear = vi.fn();
const mockGetCameras = vi.fn().mockResolvedValue([{ id: 'cam-1', label: 'Front Camera' }]);
vi.mock('html5-qrcode', async (importOriginal) => {
  const actual = await importOriginal<typeof import('html5-qrcode')>();
  return {
    ...actual,
    Html5Qrcode: Object.assign(
      vi.fn().mockImplementation(function () {
        return { start: mockStart, stop: mockStop, clear: mockClear };
      }),
      { getCameras: (...args: unknown[]) => mockGetCameras(...args) as unknown }
    ),
  };
});

const mockResolve = vi.fn();
vi.mock('../services/memberBadgeService', () => ({
  memberBadgeService: {
    resolve: (...args: unknown[]) => mockResolve(...args) as unknown,
  },
}));

// Mock react-router
const mockNavigate = vi.fn();
vi.mock('react-router', async () => {
  const actual = await vi.importActual('react-router');
  return {
    ...actual,
    useNavigate: () => mockNavigate,
  };
});

describe('MemberScanPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockStart.mockResolvedValue(undefined);
    mockGetCameras.mockResolvedValue([{ id: 'cam-1', label: 'Front Camera' }]);
    mockResolve.mockReset();
    mockResolve.mockResolvedValue(null);
    // jsdom's URL outlives a test, and the trail this page now renders is
    // derived from it. Every test below states the route it runs at rather
    // than inheriting whichever one ran last (CLAUDE.md pitfall #28a).
    window.history.replaceState({}, '', '/');
  });

  it('renders a breadcrumb trail at its own route', () => {
    // The trail is opt-in per page: nothing but this fails if the component is
    // dropped from the page, and the trail is the only route back to Members
    // Administration, which is where the navigation files this page.
    window.history.replaceState({}, '', '/members/scan');
    renderWithRouter(<MemberScanPage />);

    expect(screen.getByRole('navigation', { name: /breadcrumb/i })).toBeInTheDocument();
  });

  it('should render the page title', () => {
    renderWithRouter(<MemberScanPage />);

    expect(screen.getByText('Scan Member ID')).toBeInTheDocument();
  });

  // The shared admin header's trail replaced the "Back to Members" link that
  // sat above the title; its Members crumb is the same way back.
  it('should link back to members from the breadcrumb trail', () => {
    window.history.pushState({}, '', '/members/scan');
    renderWithRouter(<MemberScanPage />);

    const trail = screen.getByRole('navigation', { name: 'Breadcrumb' });
    expect(within(trail).getByRole('link', { name: 'Members' })).toHaveAttribute('href', '/members');
  });

  it('should show the start scanning button initially', () => {
    renderWithRouter(<MemberScanPage />);

    expect(screen.getByRole('button', { name: /start scanning/i })).toBeInTheDocument();
  });

  it('should display instructions', () => {
    renderWithRouter(<MemberScanPage />);

    expect(screen.getByText('How to use')).toBeInTheDocument();
    expect(screen.getByText(/Point the camera at the QR code or barcode on the member/)).toBeInTheDocument();
  });

  it('should display the description text', () => {
    renderWithRouter(<MemberScanPage />);

    expect(screen.getByText(/Point your camera at a member/)).toBeInTheDocument();
  });

  it('should show the scanner viewport container', () => {
    renderWithRouter(<MemberScanPage />);

    expect(screen.getByTestId('scanner-viewport')).toBeInTheDocument();
  });

  it('should show stop button after starting scanner', async () => {
    const user = userEvent.setup();
    renderWithRouter(<MemberScanPage />);

    const startButton = screen.getByRole('button', {
      name: /start scanning/i,
    });
    await user.click(startButton);

    expect(await screen.findByRole('button', { name: /stop scanning/i })).toBeInTheDocument();
  });

  it('should prefer the rear camera even when only a front camera is initially enumerated', async () => {
    const user = userEvent.setup();
    renderWithRouter(<MemberScanPage />);

    await user.click(screen.getByRole('button', { name: /start scanning/i }));

    await waitFor(() => {
      expect(mockGetCameras).toHaveBeenCalledWith();
    });
    await waitFor(() => {
      expect(mockStart).toHaveBeenCalledWith(
        { facingMode: { ideal: 'environment' } },
        expect.any(Object),
        expect.any(Function),
        expect.any(Function)
      );
    });
  });

  it('should show error when no cameras are found', async () => {
    mockGetCameras.mockResolvedValue([]);

    const user = userEvent.setup();
    renderWithRouter(<MemberScanPage />);

    await user.click(screen.getByRole('button', { name: /start scanning/i }));

    await waitFor(() => {
      // The user-facing wording, not the thrown message: the point of
      // `describeCameraError` is that the browser's own text never
      // reaches the screen.
      expect(screen.getByText(/No camera was found on this device/i)).toBeInTheDocument();
    });
  });

  it('cleans up a partially-started scanner when camera startup fails', async () => {
    mockStart.mockRejectedValueOnce(new DOMException('Camera busy', 'NotReadableError'));

    const user = userEvent.setup();
    renderWithRouter(<MemberScanPage />);
    await user.click(screen.getByRole('button', { name: /start scanning/i }));

    expect(await screen.findByText(/in use by another app/i)).toBeInTheDocument();
    expect(mockStop).toHaveBeenCalledExactlyOnceWith();
    expect(mockClear).toHaveBeenCalledExactlyOnceWith();
  });

  it('looks up a manually entered badge code when no camera is available', async () => {
    mockGetCameras.mockResolvedValue([]);
    mockResolve.mockResolvedValue({
      user_id: '1996d34a-56fe-42b1-9848-c1404ae55992',
      name: 'Jo Avery',
      membership_number: null,
      is_active: true,
      matched: 'badge_code',
    });
    const user = userEvent.setup();
    renderWithRouter(<MemberScanPage />);

    await user.click(screen.getByRole('button', { name: /start scanning/i }));
    expect(await screen.findByText(/No camera was found on this device/i)).toBeVisible();
    await user.type(screen.getByRole('textbox', { name: 'Member ID code' }), '  MB-23456789AB  {Enter}');

    expect(mockResolve).toHaveBeenCalledExactlyOnceWith('MB-23456789AB');
    expect(mockNavigate).toHaveBeenCalledExactlyOnceWith('/members/1996d34a-56fe-42b1-9848-c1404ae55992');
  });

  it('falls back to a facingMode:environment constraint when no camera label identifies the rear camera', async () => {
    // Multiple cameras with unlabeled devices (labels are empty before
    // permission is granted on many phones) — the rear camera can't be
    // identified by label, so we must let the browser choose via facingMode
    // rather than defaulting to cameras[0] (typically the front camera).
    mockGetCameras.mockResolvedValue([
      { id: 'cam-a', label: '' },
      { id: 'cam-b', label: '' },
    ]);

    const user = userEvent.setup();
    renderWithRouter(<MemberScanPage />);

    await user.click(screen.getByRole('button', { name: /start scanning/i }));

    await waitFor(() => {
      expect(mockStart).toHaveBeenCalledWith(
        { facingMode: { ideal: 'environment' } },
        expect.any(Object),
        expect.any(Function),
        expect.any(Function)
      );
    });
  });

  async function scan(value: string) {
    const user = userEvent.setup();
    renderWithRouter(<MemberScanPage />);
    await user.click(screen.getByRole('button', { name: /start scanning/i }));
    await waitFor(() => expect(mockStart).toHaveBeenCalled());
    const onSuccess = mockStart.mock.calls[0]?.[2] as ((text: string) => void) | undefined;
    onSuccess?.(value);
  }

  it('asks the server who a badge names and opens that member', async () => {
    mockResolve.mockResolvedValue({
      user_id: '1996d34a-56fe-42b1-9848-c1404ae55992',
      name: 'Jo Avery',
      membership_number: null,
      is_active: true,
      matched: 'badge_code',
    });

    await scan('MB-23456789AB');

    expect(mockResolve).toHaveBeenCalledWith('MB-23456789AB');
    await waitFor(() => expect(mockNavigate).toHaveBeenCalledWith('/members/1996d34a-56fe-42b1-9848-c1404ae55992'));
  });

  it('does not open the member id written inside a QR the server does not recognise', async () => {
    const forged = JSON.stringify({ type: 'member_id', id: 'someone-else' });

    await scan(forged);

    expect(await screen.findByText(/No member found/)).toBeInTheDocument();
    expect(mockResolve).toHaveBeenCalledWith(forged);
    expect(mockNavigate).not.toHaveBeenCalled();
  });
});
