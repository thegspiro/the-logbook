import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { ReactElement } from 'react';
import { render, screen, fireEvent } from '@testing-library/react';

// Mock the error tracking service
vi.mock('../services/errorTracking', () => ({
  errorTracker: {
    logError: vi.fn(),
  },
}));

import { ErrorBoundary, MAX_COMPONENT_STACK_LENGTH } from './ErrorBoundary';
import { errorTracker } from '../services/errorTracking';

const mockedLogError = vi.mocked(errorTracker.logError);

// A component that throws an error on demand
function ThrowingChild({ shouldThrow }: { shouldThrow: boolean }) {
  if (shouldThrow) {
    throw new Error('Test error from child');
  }
  return <div>Child content rendered successfully</div>;
}

// A stateful wrapper that lets us toggle the throwing behavior via a ref callback
// so we can test the "Try Again" recovery path.
function TogglableThrowingChild({ shouldThrowRef }: { shouldThrowRef: { current: boolean } }) {
  if (shouldThrowRef.current) {
    throw new Error('Test error from child');
  }
  return <div>Child content rendered successfully</div>;
}

describe('ErrorBoundary', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.restoreAllMocks();
    // Re-apply the mock after restoreAllMocks clears it
    mockedLogError.mockReturnValue({
      id: 'mock-id',
      timestamp: new Date(),
      errorType: 'REACT_ERROR_BOUNDARY',
      errorMessage: 'Test error from child',
      userMessage: 'Test error from child',
      troubleshootingSteps: [],
      context: {},
    });
    // Suppress console.error output from React error boundary logging
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  it('renders children when there is no error', () => {
    render(
      <ErrorBoundary>
        <div>Hello World</div>
      </ErrorBoundary>
    );

    expect(screen.getByText('Hello World')).toBeInTheDocument();
  });

  it('catches errors and displays fallback UI with "Something went wrong" message', () => {
    render(
      <ErrorBoundary>
        <ThrowingChild shouldThrow={true} />
      </ErrorBoundary>
    );

    expect(screen.queryByText('Child content rendered successfully')).not.toBeInTheDocument();
    expect(screen.getByText(/Something went wrong/i)).toBeInTheDocument();
  });

  it('shows "Try Again", "Reload Page", and "Go to Dashboard" buttons', () => {
    render(
      <ErrorBoundary>
        <ThrowingChild shouldThrow={true} />
      </ErrorBoundary>
    );

    expect(screen.getByRole('button', { name: /Try Again/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Reload Page/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Go to Dashboard/i })).toBeInTheDocument();
  });

  it('Try Again button resets error state and re-renders children', () => {
    // Use a ref so we can toggle throwing behavior after the error is caught
    const shouldThrowRef = { current: true };

    render(
      <ErrorBoundary>
        <TogglableThrowingChild shouldThrowRef={shouldThrowRef} />
      </ErrorBoundary>
    );

    // Verify fallback UI is showing
    expect(screen.getByText(/Something went wrong/i)).toBeInTheDocument();

    // Stop throwing before clicking Try Again
    shouldThrowRef.current = false;

    fireEvent.click(screen.getByRole('button', { name: /Try Again/i }));

    // After reset, children should render successfully
    expect(screen.getByText('Child content rendered successfully')).toBeInTheDocument();
    expect(screen.queryByText(/Something went wrong/i)).not.toBeInTheDocument();
  });

  it('offers only a reload when a page of an old version is missing', () => {
    // React.lazy keeps the failed import, so rendering again fails the same way.
    const MissingChunk = () => {
      throw new TypeError('Failed to fetch dynamically imported module: /assets/Events-abc.js');
    };
    render(
      <ErrorBoundary>
        <MissingChunk />
      </ErrorBoundary>
    );

    expect(screen.getByRole('heading', { name: 'New Version Available' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Try Again/i })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Reload Page/i })).toBeInTheDocument();
  });

  it('shows the page again when the member goes back from it', () => {
    const shouldThrowRef = { current: true };
    render(
      <ErrorBoundary>
        <TogglableThrowingChild shouldThrowRef={shouldThrowRef} />
      </ErrorBoundary>
    );
    expect(screen.getByText(/Something went wrong/i)).toBeInTheDocument();

    shouldThrowRef.current = false;
    fireEvent.popState(window);

    expect(screen.getByText('Child content rendered successfully')).toBeInTheDocument();
  });

  it('Copy error button calls navigator.clipboard.writeText and shows feedback', async () => {
    const writeTextMock = vi.fn().mockResolvedValue(undefined);
    Object.assign(navigator, {
      clipboard: { writeText: writeTextMock },
    });

    render(
      <ErrorBoundary>
        <ThrowingChild shouldThrow={true} />
      </ErrorBoundary>
    );

    const copyButton = screen.getByRole('button', { name: /Copy error details/i });
    fireEvent.click(copyButton);

    expect(writeTextMock).toHaveBeenCalledTimes(1);
    // The copied text should contain the error message
    expect(writeTextMock).toHaveBeenCalledWith(expect.stringContaining('Test error from child'));

    // Should show feedback text after copying
    await screen.findByText('Copied to clipboard!');
  });

  it('Copy error button uses fallback when clipboard API is unavailable', async () => {
    // Remove clipboard API to test fallback
    Object.assign(navigator, { clipboard: undefined });

    const execCommandMock = vi.fn().mockReturnValue(true);
    document.execCommand = execCommandMock;

    render(
      <ErrorBoundary>
        <ThrowingChild shouldThrow={true} />
      </ErrorBoundary>
    );

    const copyButton = screen.getByRole('button', { name: /Copy error details/i });
    fireEvent.click(copyButton);

    expect(execCommandMock).toHaveBeenCalledWith('copy');

    await screen.findByText('Copied to clipboard!');
  });

  it('calls errorTracker.logError when error is caught', () => {
    render(
      <ErrorBoundary>
        <ThrowingChild shouldThrow={true} />
      </ErrorBoundary>
    );

    expect(mockedLogError).toHaveBeenCalledTimes(1);
    expect(mockedLogError).toHaveBeenCalledWith(
      expect.any(Error) as unknown,
      expect.objectContaining({
        errorType: 'REACT_ERROR_BOUNDARY',
        additionalContext: expect.objectContaining({
          componentStack: expect.any(String) as unknown,
        }) as unknown,
      }) as unknown
    );
  });

  it('sends at most MAX_COMPONENT_STACK_LENGTH characters of a deep component stack', () => {
    const DeeplyNestedComponentWithALongName = ({ depth }: { depth: number }): ReactElement =>
      depth === 0 ? <ThrowingChild shouldThrow={true} /> : <DeeplyNestedComponentWithALongName depth={depth - 1} />;
    render(
      <ErrorBoundary>
        <DeeplyNestedComponentWithALongName depth={200} />
      </ErrorBoundary>
    );

    expect(mockedLogError).toHaveBeenCalledTimes(1);
    const context = mockedLogError.mock.calls[0]?.[1];
    const stack = context?.additionalContext?.['componentStack'];
    expect(typeof stack).toBe('string');
    expect(String(stack).length).toBe(MAX_COMPONENT_STACK_LENGTH);
    expect(String(stack)).toContain('ThrowingChild');
  });

  it('Reload Page button calls window.location.reload', () => {
    // Mock window.location.reload
    const reloadMock = vi.fn();
    Object.defineProperty(window, 'location', {
      writable: true,
      value: { ...window.location, reload: reloadMock },
    });

    render(
      <ErrorBoundary>
        <ThrowingChild shouldThrow={true} />
      </ErrorBoundary>
    );

    fireEvent.click(screen.getByRole('button', { name: /Reload Page/i }));
    expect(reloadMock).toHaveBeenCalledTimes(1);
  });

  it('copies the URL and time of the crash, not of the copy', async () => {
    const writeTextMock = vi.fn().mockResolvedValue(undefined);
    Object.assign(navigator, {
      clipboard: { writeText: writeTextMock },
    });

    // An earlier case in this file swaps window.location for a plain object, so
    // set the address directly rather than going through history.pushState.
    const setUrl = (href: string): void => {
      Object.defineProperty(window, 'location', {
        writable: true,
        value: { ...window.location, href },
      });
    };
    setUrl('http://localhost:3000/scheduling/templates?tab=templates');

    render(
      <ErrorBoundary>
        <ThrowingChild shouldThrow={true} />
      </ErrorBoundary>
    );

    // The fallback stays mounted while the member keeps navigating, so by the
    // time they hit Copy the address bar names a different page entirely.
    setUrl('http://localhost:3000/scheduling?view=week');

    fireEvent.click(screen.getByRole('button', { name: /Copy error details/i }));

    expect(writeTextMock).toHaveBeenCalledWith(expect.stringContaining('/scheduling/templates'));
    expect(writeTextMock).toHaveBeenCalledWith(expect.not.stringContaining('tab=templates'));
    expect(writeTextMock).toHaveBeenCalledWith(expect.not.stringContaining('view=week'));

    await screen.findByText('Copied to clipboard!');
  });

  it('redacts credentials and URL parameters from copied crash details', async () => {
    const writeTextMock = vi.fn().mockResolvedValue(undefined);
    Object.assign(navigator, {
      clipboard: { writeText: writeTextMock },
    });

    const token = 'FINTOK_0123456789abcdefghijklmnopqrstuvwxyz';
    Object.defineProperty(window, 'location', {
      writable: true,
      value: {
        ...window.location,
        href: `https://logbook.example/finance/approvals/${token}?member=17#approval`,
      },
    });

    render(
      <ErrorBoundary>
        <ThrowingChild shouldThrow={true} />
      </ErrorBoundary>
    );

    fireEvent.click(screen.getByRole('button', { name: /Copy error details/i }));

    expect(writeTextMock).toHaveBeenCalledWith(
      expect.stringContaining('URL: https://logbook.example/finance/approvals/[REDACTED]')
    );
    expect(writeTextMock).toHaveBeenCalledWith(expect.not.stringContaining(token));
    expect(writeTextMock).toHaveBeenCalledWith(expect.not.stringContaining('member=17'));
    expect(writeTextMock).toHaveBeenCalledWith(expect.not.stringContaining('#approval'));

    await screen.findByText('Copied to clipboard!');
  });

  it.each([
    ['Chrome', 'Failed to fetch dynamically imported module: https://example.test/assets/Page.js'],
    ['Safari', 'Importing a module script failed.'],
    ['Firefox', 'error loading dynamically imported module: https://example.test/assets/Page.js'],
  ])('offers the new version for a %s chunk-load failure', (_browser, message) => {
    function ThrowsChunkError(): ReactElement {
      throw new TypeError(message);
    }

    render(
      <ErrorBoundary>
        <ThrowsChunkError />
      </ErrorBoundary>
    );

    expect(screen.getByText('New Version Available')).toBeInTheDocument();
  });

  it('Go to Dashboard button navigates to /dashboard', () => {
    // Set up a writable location mock
    const locationMock = { ...window.location, href: '' };
    Object.defineProperty(window, 'location', {
      writable: true,
      value: locationMock,
    });

    render(
      <ErrorBoundary>
        <ThrowingChild shouldThrow={true} />
      </ErrorBoundary>
    );

    fireEvent.click(screen.getByRole('button', { name: /Go to Dashboard/i }));
    expect(locationMock.href).toBe('/dashboard');
  });
});
