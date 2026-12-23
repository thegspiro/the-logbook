import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import OnboardingCheck from './OnboardingCheck';

function renderCheck(body: Record<string, unknown>, status = 200) {
  const fetchStatus = vi.fn(() => Promise.resolve(Response.json({ needs_onboarding: true })));
  vi.stubGlobal('fetch', (url: string) =>
    url.endsWith('/health') ? Promise.resolve(Response.json(body, { status })) : fetchStatus()
  );
  render(
    <MemoryRouter initialEntries={['/onboarding']}>
      <Routes>
        <Route path="/onboarding" element={<OnboardingCheck />} />
        <Route path="/onboarding/prepare" element={<h1>Setup prerequisites</h1>} />
      </Routes>
    </MemoryRouter>
  );
  return { fetchStatus };
}

describe('OnboardingCheck', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('shows a redacted degradation without blaming Redis or blocking setup', async () => {
    const { fetchStatus } = renderCheck({ status: 'degraded', ready: true });

    expect(await screen.findByText('Service health is degraded')).toBeInTheDocument();
    expect(screen.getAllByText('Not reported')).toHaveLength(2);
    expect(screen.queryByText('3/3 ready')).not.toBeInTheDocument();
    expect(fetchStatus).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    expect(await screen.findByRole('heading', { name: 'Setup prerequisites' })).toBeInTheDocument();
  });

  it('can name a degraded cache when startup details actually report the failure', async () => {
    const { fetchStatus } = renderCheck({
      status: 'degraded',
      ready: false,
      checks: { database: 'connected', redis: 'disconnected' },
    });

    expect(await screen.findByText('Cache unavailable')).toBeInTheDocument();
    expect(screen.getByText('Degraded')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Continue' })).not.toBeInTheDocument();
    expect(fetchStatus).not.toHaveBeenCalled();
  });

  it('waits on an unhealthy response from a reachable backend', async () => {
    const { fetchStatus } = renderCheck({ status: 'unhealthy', ready: false }, 503);

    expect(await screen.findByText('Backend is not ready (1/20)')).toBeInTheDocument();
    expect(screen.getByText('1/3 ready')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Continue' })).not.toBeInTheDocument();
    expect(fetchStatus).not.toHaveBeenCalled();
  });

  it('does not treat a proxy error as a backend health result', async () => {
    const { fetchStatus } = renderCheck({ detail: 'Service unavailable' }, 503);

    expect(await screen.findByText('Health check failed')).toBeInTheDocument();
    expect(screen.getByText('0/3 ready')).toBeInTheDocument();
    expect(fetchStatus).not.toHaveBeenCalled();
  });

  it('continues automatically for a healthy, ready backend', async () => {
    renderCheck({ status: 'healthy', ready: true });

    expect(await screen.findByRole('heading', { name: 'Setup prerequisites' })).toBeInTheDocument();
  });

  it('forgets a schema problem once Try Again finds a different one', async () => {
    let health: Record<string, unknown> = { status: 'unhealthy', ready: false, schema_error: 'missing table' };
    vi.stubGlobal('fetch', (url: string) =>
      Promise.resolve(
        url.endsWith('/health')
          ? Response.json(health)
          : Response.json({ detail: 'Setup status is unavailable' }, { status: 500 })
      )
    );
    render(
      <MemoryRouter>
        <OnboardingCheck />
      </MemoryRouter>
    );
    expect(await screen.findByRole('heading', { name: 'Database Recovery Needed' })).toBeInTheDocument();

    health = { status: 'healthy', ready: true };
    fireEvent.click(screen.getByRole('button', { name: 'Try Again' }));

    expect(await screen.findByRole('heading', { name: 'Connection Error' })).toBeInTheDocument();
    expect(screen.queryByText('Preserve Your Data')).not.toBeInTheDocument();
  });
});
