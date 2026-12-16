import { act, fireEvent, render, screen } from '@testing-library/react';
import React, { useState } from 'react';
import { MemoryRouter, Route, Routes, useNavigate } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { LoadingSpinner } from './LoadingSpinner';
import { ANNOUNCE_MAX_WAIT_MS, ANNOUNCE_SETTLE_MS, NO_HEADING_ANNOUNCEMENT, RouteAnnouncer } from './RouteAnnouncer';

function NavButton({ to, label }: { to: string; label: string }) {
  const navigate = useNavigate();
  return (
    <button type="button" onClick={() => void navigate(to)}>
      {label}
    </button>
  );
}

function Page({ heading, children }: { heading: string; children?: React.ReactNode }) {
  return (
    <main id="main-content" tabIndex={-1}>
      <h1>{heading}</h1>
      {children}
    </main>
  );
}

/** A heading that reads "Loading" first and is refilled a moment later. */
function SlowHeadingPage() {
  const [loaded, setLoaded] = useState(false);
  return (
    <main id="main-content" tabIndex={-1}>
      <h1>{loaded ? 'Training records' : 'Loading'}</h1>
      <button type="button" onClick={() => setLoaded(true)}>
        finish loading
      </button>
    </main>
  );
}

/** A record page: a generic title beside a spinner until the record arrives. */
function RecordPage() {
  const [loaded, setLoaded] = useState(false);
  return (
    <main id="main-content" tabIndex={-1}>
      <h1>{loaded ? 'Pump Training' : 'Event'}</h1>
      {!loaded && <LoadingSpinner message="Loading event details..." />}
      <button type="button" onClick={() => setLoaded(true)}>
        finish loading
      </button>
    </main>
  );
}

/** An emailed ballot: the election's name is the h1, above main. */
function BallotPage() {
  return (
    <>
      <header>
        <h1>Annual Officer Election</h1>
      </header>
      <main id="main-content" tabIndex={-1}>
        <h2>Treasurer</h2>
      </main>
    </>
  );
}

/** An onboarding step: the brand is the h1, the step title an h2 in main. */
function OnboardingStep() {
  return (
    <>
      <header>
        <h1 data-brand-heading="">River Fire</h1>
      </header>
      <main id="main-content" tabIndex={-1}>
        <h2>Sign-In Method</h2>
      </main>
    </>
  );
}

function harness(initial = '/dashboard') {
  return render(
    <MemoryRouter initialEntries={[initial]}>
      <RouteAnnouncer />
      <Routes>
        <Route
          path="/dashboard"
          element={
            <Page heading="Dashboard">
              <NavButton to="/events" label="go to events" />
              <NavButton to="/dashboard?tab=week" label="switch tab" />
              <NavButton to="/slow" label="go to slow" />
              <NavButton to="/same-heading" label="go to same heading" />
              <NavButton to="/record" label="go to record" />
              <NavButton to="/onboarding" label="go to onboarding" />
              <NavButton to="/ballot" label="go to ballot" />
              <NavButton to="/no-heading" label="go to no heading" />
            </Page>
          }
        />
        <Route
          path="/events"
          element={
            <Page heading="Events">
              <NavButton to="/dashboard" label="back to dashboard" />
            </Page>
          }
        />
        <Route path="/same-heading" element={<Page heading="Dashboard" />} />
        <Route path="/slow" element={<SlowHeadingPage />} />
        <Route path="/record" element={<RecordPage />} />
        <Route path="/onboarding" element={<OnboardingStep />} />
        <Route path="/ballot" element={<BallotPage />} />
        <Route
          path="/no-heading"
          element={
            <main id="main-content" tabIndex={-1}>
              <p>No heading here</p>
            </main>
          }
        />
      </Routes>
    </MemoryRouter>
  );
}

const announcer = () => screen.getByTestId('route-announcer');

describe('RouteAnnouncer', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('is a polite, atomic live region that says nothing on the first load', () => {
    harness();
    act(() => {
      vi.advanceTimersByTime(ANNOUNCE_MAX_WAIT_MS);
    });
    expect(announcer()).toHaveAttribute('role', 'status');
    expect(announcer()).toHaveAttribute('aria-live', 'polite');
    expect(announcer()).toHaveAttribute('aria-atomic', 'true');
    expect(announcer()).toBeEmptyDOMElement();
  });

  it('reads the new page heading once it has settled', () => {
    harness();
    fireEvent.click(screen.getByRole('button', { name: 'go to events' }));
    act(() => {
      vi.advanceTimersByTime(ANNOUNCE_SETTLE_MS - 1);
    });
    expect(announcer()).toBeEmptyDOMElement();
    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(announcer()).toHaveTextContent('Events');
  });

  it('does not read a placeholder heading the page goes on to replace', async () => {
    harness();
    fireEvent.click(screen.getByRole('button', { name: 'go to slow' }));
    act(() => {
      vi.advanceTimersByTime(ANNOUNCE_SETTLE_MS - 100);
    });
    fireEvent.click(screen.getByRole('button', { name: 'finish loading' }));
    // A MutationObserver reports on a microtask, which a browser runs at once
    // and fake timers do not; flush it before time moves on.
    await act(async () => {
      await Promise.resolve();
    });
    act(() => {
      vi.advanceTimersByTime(ANNOUNCE_SETTLE_MS - 1);
    });
    expect(announcer()).toBeEmptyDOMElement();
    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(announcer()).toHaveTextContent('Training records');
  });

  it('waits out a placeholder title that sits beside a loading spinner', async () => {
    harness();
    fireEvent.click(screen.getByRole('button', { name: 'go to record' }));
    act(() => {
      vi.advanceTimersByTime(ANNOUNCE_SETTLE_MS + 300);
    });
    expect(announcer()).toBeEmptyDOMElement();
    fireEvent.click(screen.getByRole('button', { name: 'finish loading' }));
    await act(async () => {
      await Promise.resolve();
    });
    act(() => {
      vi.advanceTimersByTime(ANNOUNCE_SETTLE_MS);
    });
    expect(announcer()).toHaveTextContent('Pump Training');
  });

  it('names an onboarding step by its title, not the department in the header', () => {
    harness();
    fireEvent.click(screen.getByRole('button', { name: 'go to onboarding' }));
    act(() => {
      vi.advanceTimersByTime(ANNOUNCE_SETTLE_MS);
    });
    expect(announcer()).toHaveTextContent('Sign-In Method');
  });

  it('keeps a page title that sits above main over a section heading inside it', () => {
    harness();
    fireEvent.click(screen.getByRole('button', { name: 'go to ballot' }));
    act(() => {
      vi.advanceTimersByTime(ANNOUNCE_SETTLE_MS);
    });
    expect(announcer()).toHaveTextContent('Annual Officer Election');
  });

  it('says the page loaded when it never shows a heading', () => {
    harness();
    fireEvent.click(screen.getByRole('button', { name: 'go to no heading' }));
    act(() => {
      vi.advanceTimersByTime(ANNOUNCE_MAX_WAIT_MS - 1);
    });
    expect(announcer()).toBeEmptyDOMElement();
    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(announcer()).toHaveTextContent(NO_HEADING_ANNOUNCEMENT);
  });

  it('clears the last announcement as soon as the user leaves the page', () => {
    harness();
    fireEvent.click(screen.getByRole('button', { name: 'go to events' }));
    act(() => {
      vi.advanceTimersByTime(ANNOUNCE_SETTLE_MS);
    });
    expect(announcer()).toHaveTextContent('Events');
    fireEvent.click(screen.getByRole('button', { name: 'back to dashboard' }));
    expect(announcer()).toBeEmptyDOMElement();
  });

  it('stays quiet for a query-string change on the same page', () => {
    harness();
    fireEvent.click(screen.getByRole('button', { name: 'switch tab' }));
    act(() => {
      vi.advanceTimersByTime(ANNOUNCE_MAX_WAIT_MS);
    });
    expect(announcer()).toBeEmptyDOMElement();
  });

  it('still announces a page whose heading matches the one just left', () => {
    harness();
    fireEvent.click(screen.getByRole('button', { name: 'go to same heading' }));
    act(() => {
      vi.advanceTimersByTime(ANNOUNCE_MAX_WAIT_MS);
    });
    expect(announcer()).toHaveTextContent('Dashboard');
  });

  it('announces the return to a page visited before', () => {
    harness();
    fireEvent.click(screen.getByRole('button', { name: 'go to events' }));
    act(() => {
      vi.advanceTimersByTime(ANNOUNCE_SETTLE_MS);
    });
    fireEvent.click(screen.getByRole('button', { name: 'back to dashboard' }));
    act(() => {
      vi.advanceTimersByTime(ANNOUNCE_SETTLE_MS);
    });
    expect(announcer()).toHaveTextContent('Dashboard');
  });

  it('moves focus to the main region when the focused control left with the old page', () => {
    harness();
    const link = screen.getByRole('button', { name: 'go to events' });
    link.focus();
    fireEvent.click(link);
    // The button belonged to the page just left, so focus has fallen to <body>.
    expect(document.body).toHaveFocus();
    act(() => {
      vi.advanceTimersByTime(ANNOUNCE_SETTLE_MS);
    });
    expect(screen.getByRole('main')).toHaveFocus();
  });

  it('leaves focus where it is when it is still on the page', () => {
    render(
      <MemoryRouter initialEntries={['/dashboard']}>
        <RouteAnnouncer />
        <nav>
          <NavButton to="/events" label="sidebar events" />
        </nav>
        <Routes>
          <Route path="/dashboard" element={<Page heading="Dashboard" />} />
          <Route path="/events" element={<Page heading="Events" />} />
        </Routes>
      </MemoryRouter>
    );
    const link = screen.getByRole('button', { name: 'sidebar events' });
    link.focus();
    fireEvent.click(link);
    act(() => {
      vi.advanceTimersByTime(ANNOUNCE_SETTLE_MS);
    });
    expect(announcer()).toHaveTextContent('Events');
    expect(link).toHaveFocus();
  });
});
