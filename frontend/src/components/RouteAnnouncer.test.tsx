import { act, fireEvent, render, screen } from '@testing-library/react';
import React, { useState } from 'react';
import { MemoryRouter, Route, Routes, useNavigate } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ANNOUNCE_MAX_WAIT_MS, ANNOUNCE_SETTLE_MS, RouteAnnouncer } from './RouteAnnouncer';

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
