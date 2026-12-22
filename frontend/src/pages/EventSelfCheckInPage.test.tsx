import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithRouter, mockQRCheckInData, mockRSVP, createMockApiError } from '../test/utils';
import EventSelfCheckInPage from './EventSelfCheckInPage';
import * as apiModule from '../services/api';

// Mock the API module
vi.mock('../services/api', () => ({
  eventService: {
    getQRCheckInData: vi.fn(),
    selfCheckIn: vi.fn(),
  },
}));

// Mock the useTimezone hook
vi.mock('../hooks/useTimezone', () => ({
  useTimezone: () => 'America/New_York',
}));

// Track the useParams return value so we can override it per test
let mockCode = 'qScanned';
let mockParamsValue: Record<string, string | undefined> = { id: '1' };

// Mock react-router
const mockNavigate = vi.fn();
vi.mock('react-router', async () => {
  const actual = await vi.importActual('react-router');
  return {
    ...actual,
    useNavigate: () => mockNavigate,
    useParams: () => mockParamsValue,
    useSearchParams: () => [new URLSearchParams({ code: mockCode }), vi.fn()],
  };
});

// The camera: `scan(text)` is what it reads.
let scan: (text: string) => void = () => {};
const mockStart = vi.fn();
vi.mock('../hooks/useHtml5Scanner', () => ({
  useHtml5Scanner: ({ onScan }: { onScan: (text: string) => void }) => {
    scan = onScan;
    return {
      scanning: false,
      startScanner: () => mockStart() as Promise<void>,
      stopScanner: () => Promise.resolve(),
      flashlightSupported: false,
      flashlightOn: false,
      toggleFlashlight: () => Promise.resolve(),
    };
  },
}));

describe('EventSelfCheckInPage', () => {
  const { eventService } = apiModule;

  it('tells a member still checked in after the event that there is nothing to do', async () => {
    vi.mocked(eventService.getQRCheckInData).mockResolvedValue({
      ...mockQRCheckInData,
      user_checked_in_at: '2026-01-25T18:15:00Z',
      user_checked_out_at: null,
      has_ended: true,
    });
    renderWithRouter(<EventSelfCheckInPage />);

    expect(await screen.findByText(/This event has ended, so there is no need to check out/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Check Out of This Event' })).not.toBeInTheDocument();
  });

  beforeEach(() => {
    vi.clearAllMocks();
    mockParamsValue = { id: '1' };
    mockCode = 'qScanned';
  });

  describe('Loading State', () => {
    it('should display loading message initially', () => {
      vi.mocked(eventService.getQRCheckInData).mockImplementation(
        () => new Promise(() => {}) // Never resolves
      );

      renderWithRouter(<EventSelfCheckInPage />);

      expect(screen.getByText('Loading event...')).toBeInTheDocument();
    });
  });

  describe('Error State - Loading Event', () => {
    it('should display error message when API call fails', async () => {
      vi.mocked(eventService.getQRCheckInData).mockRejectedValue(createMockApiError('Event not found', 404));

      renderWithRouter(<EventSelfCheckInPage />);

      await waitFor(() => {
        expect(screen.getByText('Unable to Load Event')).toBeInTheDocument();
        expect(screen.getByText('Event not found')).toBeInTheDocument();
      });
    });

    it('should display generic error message when error has no detail', async () => {
      vi.mocked(eventService.getQRCheckInData).mockRejectedValue(new Error('Network error'));

      renderWithRouter(<EventSelfCheckInPage />);

      await waitFor(() => {
        expect(screen.getByText('Failed to load event information')).toBeInTheDocument();
      });
    });

    it('should show link to all events when error occurs', async () => {
      vi.mocked(eventService.getQRCheckInData).mockRejectedValue(createMockApiError('Event not found', 404));

      renderWithRouter(<EventSelfCheckInPage />);

      let link!: HTMLElement;
      await waitFor(() => {
        link = screen.getByRole('link', { name: /view all events/i });
        expect(link).toBeInTheDocument();
      });
      expect(link).toHaveAttribute('href', '/events');
    });
  });

  describe('QR analytics (RPT2-3)', () => {
    it('asks the server to record the scan on its first load', async () => {
      vi.mocked(eventService.getQRCheckInData).mockResolvedValue(mockQRCheckInData);

      renderWithRouter(<EventSelfCheckInPage />);

      await waitFor(() =>
        expect(eventService.getQRCheckInData).toHaveBeenCalledWith('1', { scan: true, code: 'qScanned' })
      );
    });
  });

  describe('Without a good code (EV2-10)', () => {
    const noPass = { ...mockQRCheckInData, check_in_pass: null };

    beforeEach(() => {
      vi.mocked(eventService.getQRCheckInData).mockReset();
      vi.mocked(eventService.getQRCheckInData).mockResolvedValue(noPass);
      vi.mocked(eventService.selfCheckIn).mockReset();
      mockStart.mockReset();
      mockStart.mockResolvedValue(undefined);
      mockCode = '';
    });

    it('asks for a scan instead of offering check-in', async () => {
      renderWithRouter(<EventSelfCheckInPage />);

      expect(await screen.findByRole('button', { name: "Scan the Event's Code" })).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Check In to This Event' })).not.toBeInTheDocument();
      expect(screen.queryByText(/no longer good/)).not.toBeInTheDocument();
    });

    it('says an old code is no longer good', async () => {
      mockCode = 'qLastWeek';
      renderWithRouter(<EventSelfCheckInPage />);

      expect(await screen.findByText(/That code is no longer good/)).toBeInTheDocument();
    });

    it('checks the member in with a code scanned on the page', async () => {
      const user = userEvent.setup();
      vi.mocked(eventService.selfCheckIn).mockResolvedValue(mockRSVP);
      renderWithRouter(<EventSelfCheckInPage />);
      await user.click(await screen.findByRole('button', { name: "Scan the Event's Code" }));

      vi.mocked(eventService.getQRCheckInData).mockResolvedValue(mockQRCheckInData);
      act(() => scan(`${window.location.origin}/events/1/check-in?code=qNow`));
      await user.click(await screen.findByRole('button', { name: 'Check In to This Event' }));

      expect(eventService.getQRCheckInData).toHaveBeenLastCalledWith('1', { scan: true, code: 'qNow' });
      expect(eventService.selfCheckIn).toHaveBeenCalledWith('1', { checkInPass: '1799999999.pass' });
      expect(await screen.findByText("You're Checked In")).toBeInTheDocument();
    });

    it("turns away another event's code and anything that is not one", async () => {
      const user = userEvent.setup();
      renderWithRouter(<EventSelfCheckInPage />);
      await user.click(await screen.findByRole('button', { name: "Scan the Event's Code" }));

      act(() => scan(`${window.location.origin}/events/2/check-in?code=qNow`));
      expect(screen.getByRole('alert')).toHaveTextContent('That code is for a different event');
      act(() => scan('0012345'));
      expect(screen.getByRole('alert')).toHaveTextContent('not an event check-in code');
      expect(eventService.getQRCheckInData).toHaveBeenCalledTimes(1);
    });

    it('says why the camera would not start', async () => {
      mockStart.mockRejectedValue(new DOMException('no', 'NotAllowedError'));
      const user = userEvent.setup();
      renderWithRouter(<EventSelfCheckInPage />);
      await user.click(await screen.findByRole('button', { name: "Scan the Event's Code" }));

      expect(await screen.findByRole('alert')).toHaveTextContent('Camera access was blocked');
    });

    it('goes back to scanning when the pass has run out', async () => {
      vi.mocked(eventService.getQRCheckInData).mockResolvedValue(mockQRCheckInData);
      vi.mocked(eventService.selfCheckIn).mockRejectedValue(createMockApiError('Scan the code on display', 403));
      const user = userEvent.setup();
      renderWithRouter(<EventSelfCheckInPage />);
      await user.click(await screen.findByRole('button', { name: 'Check In to This Event' }));

      expect(await screen.findByRole('button', { name: "Scan the Event's Code" })).toBeInTheDocument();
      expect(screen.getByText('Scan the code on display')).toBeInTheDocument();
    });
  });

  describe('Event Display Before Check-In', () => {
    it('should display event details correctly', async () => {
      vi.mocked(eventService.getQRCheckInData).mockResolvedValue(mockQRCheckInData);

      renderWithRouter(<EventSelfCheckInPage />);

      await waitFor(() => {
        expect(screen.getByText('Test Event')).toBeInTheDocument();
        expect(screen.getByText(/Test Location/)).toBeInTheDocument();
        expect(screen.getByText(/business meeting/i)).toBeInTheDocument();
      });
    });

    it('should display event time formatted correctly', async () => {
      vi.mocked(eventService.getQRCheckInData).mockResolvedValue(mockQRCheckInData);

      renderWithRouter(<EventSelfCheckInPage />);

      await waitFor(() => {
        // Check that "When:" label exists
        expect(screen.getByText(/When:/)).toBeInTheDocument();
      });
    });

    it('should show check-in button when event is valid', async () => {
      vi.mocked(eventService.getQRCheckInData).mockResolvedValue(mockQRCheckInData);

      renderWithRouter(<EventSelfCheckInPage />);

      await waitFor(() => {
        const checkInButton = screen.getByRole('button', { name: /check in to this event/i });
        expect(checkInButton).toBeInTheDocument();
        expect(checkInButton).not.toBeDisabled();
      });
    });

    it('should display confirmation message before check-in', async () => {
      vi.mocked(eventService.getQRCheckInData).mockResolvedValue(mockQRCheckInData);

      renderWithRouter(<EventSelfCheckInPage />);

      await waitFor(() => {
        expect(screen.getByText(/By checking in, you confirm your attendance/)).toBeInTheDocument();
      });
    });
  });

  describe('Training record notice (workflow review W20-1)', () => {
    // The success screen said "Training Record Created" for every training
    // event, including ones with no session to record against.
    beforeEach(() => {
      // clearAllMocks leaves queued *Once values in place (CLAUDE.md #28).
      vi.mocked(eventService.getQRCheckInData).mockReset();
      vi.mocked(eventService.selfCheckIn).mockReset();
    });

    const checkIn = async (recordsTraining: boolean, requiresApproval = false) => {
      vi.mocked(eventService.getQRCheckInData).mockResolvedValue({
        ...mockQRCheckInData,
        event_type: 'training',
        records_training: recordsTraining,
        training_requires_approval: requiresApproval,
      });
      vi.mocked(eventService.selfCheckIn).mockResolvedValue(mockRSVP);
      const user = userEvent.setup();
      renderWithRouter(<EventSelfCheckInPage />);
      await user.click(await screen.findByRole('button', { name: /check in to this event/i }));
      await screen.findByText("You're Checked In");
    };

    it('says attendance is credited when attendance is finalized', async () => {
      await checkIn(true);
      expect(screen.getByText('Training Record')).toBeInTheDocument();
      expect(
        screen.getByText(
          "Your attendance will be added to your training record when the event's attendance is finalized."
        )
      ).toBeInTheDocument();
      expect(screen.queryByText(/training officer approves/)).not.toBeInTheDocument();
    });

    it('says credit waits for a training officer when the session requires approval', async () => {
      await checkIn(true, true);
      expect(screen.getByText('Training Record')).toBeInTheDocument();
      expect(
        screen.getByText(
          "Your attendance will be added to your training record after a training officer approves the event's attendance."
        )
      ).toBeInTheDocument();
      expect(screen.queryByText(/when the event's attendance is finalized/)).not.toBeInTheDocument();
    });

    it('makes no training-record claim for a training event that records nothing', async () => {
      await checkIn(false);
      expect(screen.queryByText(/Training Record/)).not.toBeInTheDocument();
    });
  });

  describe('Successful Check-In Flow', () => {
    it('should disable button and show loading text during check-in', async () => {
      vi.mocked(eventService.getQRCheckInData).mockResolvedValue(mockQRCheckInData);
      vi.mocked(eventService.selfCheckIn).mockImplementation(
        () => new Promise(() => {}) // Never resolves to keep loading state
      );

      const user = userEvent.setup();
      renderWithRouter(<EventSelfCheckInPage />);

      await waitFor(async () => {
        const checkInButton = screen.getByRole('button', { name: /check in to this event/i });
        await user.click(checkInButton);
      });

      let loadingButton!: HTMLElement;
      await waitFor(() => {
        loadingButton = screen.getByRole('button', { name: /checking in\.\.\./i });
        expect(loadingButton).toBeInTheDocument();
      });
      expect(loadingButton).toBeDisabled();
    });

    it('should display success message after successful check-in', async () => {
      vi.mocked(eventService.getQRCheckInData).mockResolvedValue(mockQRCheckInData);
      vi.mocked(eventService.selfCheckIn).mockResolvedValue(mockRSVP);

      const user = userEvent.setup();
      renderWithRouter(<EventSelfCheckInPage />);

      await waitFor(async () => {
        const checkInButton = screen.getByRole('button', { name: /check in to this event/i });
        await user.click(checkInButton);
      });

      await waitFor(() => {
        expect(screen.getByText("You're Checked In")).toBeInTheDocument();
        expect(screen.getByText(/You've been checked in to:/)).toBeInTheDocument();
      });
    });

    it('should display the early-check-in notice when the API returns one', async () => {
      vi.mocked(eventService.getQRCheckInData).mockResolvedValue(mockQRCheckInData);
      vi.mocked(eventService.selfCheckIn).mockResolvedValue({
        ...mockRSVP,
        notice: "You're a bit early. The official check-in window for this event opens at 07:00 PM EDT.",
      });

      const user = userEvent.setup();
      renderWithRouter(<EventSelfCheckInPage />);

      await waitFor(async () => {
        const checkInButton = screen.getByRole('button', { name: /check in to this event/i });
        await user.click(checkInButton);
      });

      await waitFor(() => {
        expect(screen.getByText("You're Checked In")).toBeInTheDocument();
        expect(screen.getByText(/official check-in window/i)).toBeInTheDocument();
      });
    });

    it('should display check-in timestamp after successful check-in', async () => {
      vi.mocked(eventService.getQRCheckInData).mockResolvedValue(mockQRCheckInData);
      vi.mocked(eventService.selfCheckIn).mockResolvedValue(mockRSVP);

      const user = userEvent.setup();
      renderWithRouter(<EventSelfCheckInPage />);

      await waitFor(async () => {
        const checkInButton = screen.getByRole('button', { name: /check in to this event/i });
        await user.click(checkInButton);
      });

      await waitFor(() => {
        expect(screen.getByText(/Checked In At:/)).toBeInTheDocument();
      });
    });

    it('should show navigation links after successful check-in', async () => {
      vi.mocked(eventService.getQRCheckInData).mockResolvedValue(mockQRCheckInData);
      vi.mocked(eventService.selfCheckIn).mockResolvedValue(mockRSVP);

      const user = userEvent.setup();
      renderWithRouter(<EventSelfCheckInPage />);

      await waitFor(async () => {
        const checkInButton = screen.getByRole('button', { name: /check in to this event/i });
        await user.click(checkInButton);
      });

      await waitFor(() => {
        const eventDetailsLink = screen.getByRole('link', { name: /view event details/i });
        const allEventsLink = screen.getByRole('link', { name: /view all events/i });

        expect(eventDetailsLink).toHaveAttribute('href', '/events/1');
        expect(allEventsLink).toHaveAttribute('href', '/events');
      });
    });

    it('should call selfCheckIn API with correct event ID', async () => {
      vi.mocked(eventService.getQRCheckInData).mockResolvedValue(mockQRCheckInData);
      vi.mocked(eventService.selfCheckIn).mockResolvedValue(mockRSVP);

      const user = userEvent.setup();
      renderWithRouter(<EventSelfCheckInPage />);

      await waitFor(async () => {
        const checkInButton = screen.getByRole('button', { name: /check in to this event/i });
        await user.click(checkInButton);
      });

      await waitFor(() => {
        expect(eventService.selfCheckIn).toHaveBeenCalledWith('1', { checkInPass: '1799999999.pass' });
      });
    });
  });

  describe('Scanning again after checking in', () => {
    const checkedInData = {
      ...mockQRCheckInData,
      user_checked_in_at: '2026-01-25T18:15:00Z',
      user_checked_out_at: null,
    };

    // States its own mocks: an unconsumed one from another block must not decide
    // what these see.
    beforeEach(() => {
      vi.mocked(eventService.getQRCheckInData).mockReset();
      vi.mocked(eventService.selfCheckIn).mockReset();
    });

    it('opens on the check-out screen, with no check-in button', async () => {
      vi.mocked(eventService.getQRCheckInData).mockResolvedValue(checkedInData);

      renderWithRouter(<EventSelfCheckInPage />);

      expect(await screen.findByText('Already Checked In')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Check Out of This Event' })).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /check in to this event/i })).not.toBeInTheDocument();
    });

    it('checks the member out, then shows when they left and for how long', async () => {
      vi.mocked(eventService.getQRCheckInData).mockResolvedValue(checkedInData);
      vi.mocked(eventService.selfCheckIn).mockResolvedValue({
        ...mockRSVP,
        checked_out_at: '2026-01-25T20:00:00Z',
        attendance_duration_minutes: 105,
      });

      const user = userEvent.setup();
      renderWithRouter(<EventSelfCheckInPage />);

      await user.click(await screen.findByRole('button', { name: 'Check Out of This Event' }));

      expect(await screen.findByText("You're Checked Out")).toBeInTheDocument();
      expect(screen.getByText(/Duration:/)).toBeInTheDocument();
      expect(eventService.selfCheckIn).toHaveBeenCalledWith('1', { isCheckout: true });
    });

    it('shows a zero-minute stay as a duration, not a bare "0"', async () => {
      // Workflow review, training events: checking out within a minute rendered
      // a lone "0" under "Checked Out At", because the duration was tested for
      // truthiness and React prints a falsy number.
      vi.mocked(eventService.getQRCheckInData).mockResolvedValue(checkedInData);
      vi.mocked(eventService.selfCheckIn).mockResolvedValue({
        ...mockRSVP,
        checked_out_at: '2026-01-25T18:15:30Z',
        attendance_duration_minutes: 0,
      });

      const user = userEvent.setup();
      renderWithRouter(<EventSelfCheckInPage />);

      await user.click(await screen.findByRole('button', { name: 'Check Out of This Event' }));

      expect(await screen.findByText("You're Checked Out")).toBeInTheDocument();
      expect(
        screen.getByText((_, el) => el?.tagName === 'P' && el.textContent === 'Duration: 0h 0m')
      ).toBeInTheDocument();
      expect(screen.queryByText(/^0$/)).not.toBeInTheDocument();
    });

    it('shows the refusal when check-out is not accepted', async () => {
      vi.mocked(eventService.getQRCheckInData).mockResolvedValue(checkedInData);
      vi.mocked(eventService.selfCheckIn).mockRejectedValue(
        createMockApiError('You have already checked out of this event', 400)
      );

      const user = userEvent.setup();
      renderWithRouter(<EventSelfCheckInPage />);

      await user.click(await screen.findByRole('button', { name: 'Check Out of This Event' }));

      expect(await screen.findByText('You have already checked out of this event')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Check Out of This Event' })).toBeEnabled();
    });

    it('tells a member who already left that they are checked out', async () => {
      vi.mocked(eventService.getQRCheckInData).mockResolvedValue({
        ...checkedInData,
        user_checked_out_at: '2026-01-25T20:00:00Z',
      });

      renderWithRouter(<EventSelfCheckInPage />);

      expect(await screen.findByText("You're Checked Out")).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Check Out of This Event' })).not.toBeInTheDocument();
    });

    it('still offers check-in to a member who has not checked in', async () => {
      vi.mocked(eventService.getQRCheckInData).mockResolvedValue({
        ...mockQRCheckInData,
        user_checked_in_at: null,
        user_checked_out_at: null,
      });

      renderWithRouter(<EventSelfCheckInPage />);

      expect(await screen.findByRole('button', { name: /check in to this event/i })).toBeInTheDocument();
      expect(screen.queryByText('Already Checked In')).not.toBeInTheDocument();
    });
  });

  describe('Failed Check-In Flow', () => {
    it('should display error message when check-in fails', async () => {
      vi.mocked(eventService.getQRCheckInData).mockResolvedValue(mockQRCheckInData);
      vi.mocked(eventService.selfCheckIn).mockRejectedValue(createMockApiError('You are already checked in', 400));

      const user = userEvent.setup();
      renderWithRouter(<EventSelfCheckInPage />);

      await waitFor(async () => {
        const checkInButton = screen.getByRole('button', { name: /check in to this event/i });
        await user.click(checkInButton);
      });

      await waitFor(() => {
        expect(screen.getByText('You are already checked in')).toBeInTheDocument();
      });
    });

    it('should display generic error message when error has no detail', async () => {
      vi.mocked(eventService.getQRCheckInData).mockResolvedValue(mockQRCheckInData);
      vi.mocked(eventService.selfCheckIn).mockRejectedValue(new Error('Network error'));

      const user = userEvent.setup();
      renderWithRouter(<EventSelfCheckInPage />);

      await waitFor(async () => {
        const checkInButton = screen.getByRole('button', { name: /check in to this event/i });
        await user.click(checkInButton);
      });

      await waitFor(() => {
        expect(screen.getByText('Failed to check in')).toBeInTheDocument();
      });
    });

    it('should keep check-in button enabled after error', async () => {
      vi.mocked(eventService.getQRCheckInData).mockResolvedValue(mockQRCheckInData);
      vi.mocked(eventService.selfCheckIn).mockRejectedValue(createMockApiError('You are already checked in', 400));

      const user = userEvent.setup();
      renderWithRouter(<EventSelfCheckInPage />);

      await waitFor(async () => {
        const checkInButton = screen.getByRole('button', { name: /check in to this event/i });
        await user.click(checkInButton);
      });

      await waitFor(() => {
        const checkInButton = screen.getByRole('button', { name: /check in to this event/i });
        expect(checkInButton).not.toBeDisabled();
      });
    });

    it('should allow retry after failed check-in', async () => {
      let callCount = 0;
      vi.mocked(eventService.getQRCheckInData).mockResolvedValue(mockQRCheckInData);
      vi.mocked(eventService.selfCheckIn).mockImplementation(() => {
        callCount++;
        if (callCount === 1) {
          return Promise.reject(createMockApiError('Network error', 500));
        }
        return Promise.resolve(mockRSVP);
      });

      const user = userEvent.setup();
      renderWithRouter(<EventSelfCheckInPage />);

      // First attempt - fails
      await waitFor(async () => {
        const checkInButton = screen.getByRole('button', { name: /check in to this event/i });
        await user.click(checkInButton);
      });

      await waitFor(() => {
        expect(screen.getByText('Network error')).toBeInTheDocument();
      });

      // Second attempt - succeeds
      await waitFor(async () => {
        const checkInButton = screen.getByRole('button', { name: /check in to this event/i });
        await user.click(checkInButton);
      });

      await waitFor(() => {
        expect(screen.getByText("You're Checked In")).toBeInTheDocument();
      });
    });
  });

  describe('Time Window Validation', () => {
    it('should show warning when check-in is not available', async () => {
      const invalidQRData = {
        ...mockQRCheckInData,
        is_valid: false,
        can_check_in: false,
      };

      vi.mocked(eventService.getQRCheckInData).mockResolvedValue(invalidQRData);

      renderWithRouter(<EventSelfCheckInPage />);

      await waitFor(() => {
        expect(screen.getByText('Check-in Not Available')).toBeInTheDocument();
        expect(screen.getByText(/Check-in is only available during the following time window/)).toBeInTheDocument();
      });
    });

    it('should not show check-in button when outside time window', async () => {
      const invalidQRData = {
        ...mockQRCheckInData,
        is_valid: false,
        can_check_in: false,
      };

      vi.mocked(eventService.getQRCheckInData).mockResolvedValue(invalidQRData);

      renderWithRouter(<EventSelfCheckInPage />);

      await waitFor(() => {
        expect(screen.queryByRole('button', { name: /check in to this event/i })).not.toBeInTheDocument();
      });
    });

    it('should show note when event was ended early', async () => {
      const earlyEndData = {
        ...mockQRCheckInData,
        is_valid: false,
        can_check_in: false,
        actual_end_time: '2026-01-25T19:00:00Z',
      };

      vi.mocked(eventService.getQRCheckInData).mockResolvedValue(earlyEndData);

      renderWithRouter(<EventSelfCheckInPage />);

      await waitFor(() => {
        expect(screen.getByText(/This event was ended early\./)).toBeInTheDocument();
      });
    });

    it("should show the check-in button during a Flexible event's early-arrival grace period", async () => {
      // is_valid is strictly the on-time window and is false here, the same
      // as a member arriving before a Flexible event's official window --
      // but can_check_in (what a tap would actually be allowed to do,
      // including the one-hour early grace) is true. The button must render
      // on can_check_in, not is_valid, or an early-but-permitted member sees
      // "Check-in Not Available" for a tap the backend would accept.
      const earlyFlexibleData = {
        ...mockQRCheckInData,
        is_valid: false,
        can_check_in: true,
      };

      vi.mocked(eventService.getQRCheckInData).mockResolvedValue(earlyFlexibleData);

      renderWithRouter(<EventSelfCheckInPage />);

      await waitFor(() => {
        expect(screen.getByRole('button', { name: /check in to this event/i })).toBeInTheDocument();
        expect(screen.queryByText('Check-in Not Available')).not.toBeInTheDocument();
      });
    });

    it('should display time window correctly', async () => {
      const invalidQRData = {
        ...mockQRCheckInData,
        is_valid: false,
        can_check_in: false,
      };

      vi.mocked(eventService.getQRCheckInData).mockResolvedValue(invalidQRData);

      renderWithRouter(<EventSelfCheckInPage />);

      await waitFor(() => {
        // Check that time window information is displayed
        const timeWindow = screen.getByText(/Check-in is only available during the following time window/);
        expect(timeWindow).toBeInTheDocument();
      });
    });
  });

  describe('Navigation Links', () => {
    it('should display footer links when event is loaded', async () => {
      vi.mocked(eventService.getQRCheckInData).mockResolvedValue(mockQRCheckInData);

      renderWithRouter(<EventSelfCheckInPage />);

      await waitFor(() => {
        const links = screen.getAllByRole('link', { name: /view event details/i });
        expect(links.length).toBeGreaterThan(0);
      });
    });

    it('should have correct href for event details link', async () => {
      vi.mocked(eventService.getQRCheckInData).mockResolvedValue(mockQRCheckInData);

      renderWithRouter(<EventSelfCheckInPage />);

      await waitFor(() => {
        const links = screen.getAllByRole('link', { name: /view event details/i });
        expect(links[links.length - 1]).toHaveAttribute('href', '/events/1');
      });
    });

    it('should have correct href for all events link', async () => {
      vi.mocked(eventService.getQRCheckInData).mockResolvedValue(mockQRCheckInData);

      renderWithRouter(<EventSelfCheckInPage />);

      await waitFor(() => {
        const links = screen.getAllByRole('link', { name: /view all events/i });
        expect(links[links.length - 1]).toHaveAttribute('href', '/events');
      });
    });
  });

  describe('Edge Cases', () => {
    it('should handle missing event ID gracefully', () => {
      mockParamsValue = { id: undefined };

      renderWithRouter(<EventSelfCheckInPage />);

      // Should not call API without event ID
      expect(eventService.getQRCheckInData).not.toHaveBeenCalled();
    });

    it('should handle missing location in event data', async () => {
      const dataWithoutLocation = {
        ...mockQRCheckInData,
        location: undefined,
      };

      vi.mocked(eventService.getQRCheckInData).mockResolvedValue(dataWithoutLocation);

      renderWithRouter(<EventSelfCheckInPage />);

      await waitFor(() => {
        expect(screen.getByText('Test Event')).toBeInTheDocument();
        expect(screen.queryByText(/Location:/)).not.toBeInTheDocument();
      });
    });

    it('should handle missing event type in event data', async () => {
      const dataWithoutType = {
        ...mockQRCheckInData,
        event_type: undefined,
      };

      vi.mocked(eventService.getQRCheckInData).mockResolvedValue(dataWithoutType);

      renderWithRouter(<EventSelfCheckInPage />);

      await waitFor(() => {
        expect(screen.getByText('Test Event')).toBeInTheDocument();
        expect(screen.queryByText(/Type:/)).not.toBeInTheDocument();
      });
    });

    it('should handle missing checked_in_at in RSVP response', async () => {
      const rsvpWithoutTimestamp = {
        ...mockRSVP,
        checked_in_at: undefined,
      };

      vi.mocked(eventService.getQRCheckInData).mockResolvedValue(mockQRCheckInData);
      vi.mocked(eventService.selfCheckIn).mockResolvedValue(rsvpWithoutTimestamp);

      const user = userEvent.setup();
      renderWithRouter(<EventSelfCheckInPage />);

      await waitFor(async () => {
        const checkInButton = screen.getByRole('button', { name: /check in to this event/i });
        await user.click(checkInButton);
      });

      await waitFor(() => {
        expect(screen.getByText("You're Checked In")).toBeInTheDocument();
        // Should not crash when timestamp is missing
        expect(screen.queryByText(/Checked In At:/)).not.toBeInTheDocument();
      });
    });
  });

  describe('Accessibility', () => {
    it('should have proper heading hierarchy', async () => {
      vi.mocked(eventService.getQRCheckInData).mockResolvedValue(mockQRCheckInData);

      renderWithRouter(<EventSelfCheckInPage />);

      await waitFor(() => {
        const mainHeading = screen.getByRole('heading', { level: 2 });
        expect(mainHeading).toHaveTextContent('Event Check-In');
      });
    });

    it('should have accessible button labels', async () => {
      vi.mocked(eventService.getQRCheckInData).mockResolvedValue(mockQRCheckInData);

      renderWithRouter(<EventSelfCheckInPage />);

      await waitFor(() => {
        const checkInButton = screen.getByRole('button', { name: /check in to this event/i });
        expect(checkInButton).toHaveAccessibleName();
      });
    });

    it('should have proper ARIA attributes for success icon', async () => {
      vi.mocked(eventService.getQRCheckInData).mockResolvedValue(mockQRCheckInData);
      vi.mocked(eventService.selfCheckIn).mockResolvedValue(mockRSVP);

      const user = userEvent.setup();
      renderWithRouter(<EventSelfCheckInPage />);

      await waitFor(async () => {
        const checkInButton = screen.getByRole('button', { name: /check in to this event/i });
        await user.click(checkInButton);
      });

      await waitFor(() => {
        // Success state should be visually indicated
        expect(screen.getByText("You're Checked In")).toBeInTheDocument();
      });
    });
  });
});
