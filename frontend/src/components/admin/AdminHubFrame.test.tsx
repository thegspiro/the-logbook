import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Plus, ScanLine, Settings } from 'lucide-react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mockGetSummary = vi.fn();
vi.mock('../../services/adminHubService', () => ({
  adminHubService: {
    getSummary: (...args: unknown[]) => mockGetSummary(...args) as unknown,
  },
}));

import { renderWithRouter } from '../../test/utils';
import { AdminHubFrame } from './AdminHubFrame';
import { FIRST_LOAD_HOLD_MS } from '../../hooks/useFirstLoadHold';
import type { AdminHubSummary } from '../../types/adminHub';

const summary: AdminHubSummary = {
  moduleKey: 'training',
  generatedAt: '2026-08-23T12:00:00Z',
  timezone: 'UTC',
  metrics: [
    { key: 'compliance_rate', label: 'Compliance', value: '87%', context: '124 of 142 members current', fixed: false },
    { key: 'hours_this_quarter', label: 'Hours this quarter', value: '1,840', context: 'Q3 2026', fixed: false },
    { key: 'active_programs', label: 'Active programs', value: '6', context: '32 enrolled', fixed: false },
    { key: 'needs_attention', label: 'Needs attention', value: '2', context: 'oldest waiting 9 days', fixed: true },
  ],
  attention: [
    {
      key: 'pending_submissions',
      title: '6 training submissions awaiting approval',
      detail: 'oldest waiting 9 days',
      actionLabel: 'Review queue',
      href: '/training/admin?page=records&tab=submissions',
      severity: 'critical',
      count: 6,
      oldestAgeDays: 9,
    },
  ],
};

describe('AdminHubFrame', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetSummary.mockResolvedValue(summary);
  });

  const renderFrame = (props: Partial<Parameters<typeof AdminHubFrame>[0]> = {}) =>
    renderWithRouter(
      <AdminHubFrame
        moduleKey="training"
        title="Training Administration"
        description="Approve hours, track certifications, run programs"
        {...props}
      >
        <p>Tab body</p>
      </AdminHubFrame>
    );

  it('asks the summary endpoint for its own module', async () => {
    renderFrame();

    await waitFor(() => {
      expect(mockGetSummary).toHaveBeenCalledWith('training');
    });
  });

  it('renders the title and the numbers on one line, with the queue folded away', async () => {
    renderFrame();

    expect(screen.getByRole('heading', { name: 'Training Administration' })).toBeInTheDocument();
    // Once: the trail opens with the word, so no line above the title repeats it.
    expect(screen.getAllByText('Administration')).toHaveLength(1);

    const metrics = await screen.findByRole('list', { name: 'Headline metrics' });
    expect(within(metrics).getAllByRole('listitem')).toHaveLength(3);
    expect(within(metrics).getByRole('button', { name: 'Compliance 87%' })).toHaveAccessibleDescription(
      '124 of 142 members current'
    );
    // The numbers take the description's line.
    expect(screen.queryByText('Approve hours, track certifications, run programs')).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Review queue' })).not.toBeInTheDocument();
    expect(screen.getByText('Tab body')).toBeInTheDocument();
  });

  it('opens and closes the queue from its count', async () => {
    const user = userEvent.setup();
    renderFrame();

    const toggle = await screen.findByRole('button', { name: '1 needs attention' });
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await user.click(toggle);
    const queue = screen.getByRole('region', { name: 'Needs attention' });
    expect(within(queue).getByRole('link', { name: 'Review queue' })).toBeInTheDocument();
    expect(toggle).toHaveAttribute('aria-expanded', 'true');

    await user.click(toggle);
    expect(screen.queryByRole('link', { name: 'Review queue' })).not.toBeInTheDocument();
  });

  // Settings promises the first two slots on a phone.
  it('keeps the first two numbers on a phone and drops the rest', async () => {
    renderFrame();

    const items = within(await screen.findByRole('list', { name: 'Headline metrics' })).getAllByRole('listitem');
    expect(items.map((item) => item.classList.contains('max-sm:hidden'))).toEqual([false, false, true]);
  });

  it('shows the count as a number when the page lists the work itself', async () => {
    renderFrame({ showAttentionQueue: false });

    const metrics = await screen.findByRole('list', { name: 'Headline metrics' });
    const tile = within(metrics)
      .getAllByRole('listitem')
      .find((item) => within(item).queryByText('2'));
    expect(tile).toHaveTextContent('Needs attention 2');
    expect(screen.queryByRole('button', { name: /needs? attention$/ })).not.toBeInTheDocument();
  });

  it('says nothing about attention when nothing needs it', async () => {
    mockGetSummary.mockResolvedValue({
      ...summary,
      metrics: summary.metrics.map((metric) => (metric.fixed ? { ...metric, value: '0' } : metric)),
      attention: [],
    });
    renderFrame();

    await screen.findByText('87%');
    expect(screen.queryByText(/attention/i)).not.toBeInTheDocument();
  });

  // "Never two red buttons" is the header's rule. Icon actions carry no fill,
  // so the single primary is the only thing competing for a first glance.
  it('gives the red treatment to the primary action alone', async () => {
    const onScan = vi.fn();
    const onCreate = vi.fn();
    renderFrame({
      actions: [{ key: 'scan', label: 'Scan a member ID', icon: ScanLine, onClick: onScan }],
      primaryAction: { key: 'create', label: 'Schedule Drill', icon: Plus, onClick: onCreate },
    });

    const primary = screen.getByRole('button', { name: 'Schedule Drill' });
    expect(primary).toHaveClass('btn-primary');
    expect(screen.getByRole('button', { name: 'Scan a member ID' })).not.toHaveClass('btn-primary');

    await userEvent.click(primary);
    expect(onCreate).toHaveBeenCalled();
  });

  // The frame summarises the work; it is not the work. A summary that cannot
  // load must not take the tab body down with it.
  it('survives a summary that arrives without an attention list', async () => {
    // `metrics` was defaulted with `?? []` and `attention` was not, and the
    // asymmetry cost the whole page: an object with no `attention` is still
    // truthy, so the queue rendered and threw on `items.length`, and the
    // ErrorBoundary replaced the entire hub. The field is required by the API
    // schema — this is defence against a shape surprise, not a case seen in
    // production — but a missing card is the right failure and a white screen
    // is not.
    mockGetSummary.mockResolvedValue({ ...summary, attention: undefined });

    renderFrame();

    expect(await screen.findByText('Tab body')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Training Administration' })).toBeInTheDocument();
  });

  it('keeps the tab body usable when the summary fails', async () => {
    mockGetSummary.mockRejectedValue(new Error('boom'));
    renderFrame();

    await screen.findByRole('button', { name: 'Try again' });
    expect(screen.getByText('Approve hours, track certifications, run programs')).toBeInTheDocument();
    expect(screen.getByText('Tab body')).toBeInTheDocument();

    mockGetSummary.mockResolvedValue(summary);
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await screen.findByText('87%');
  });

  it('hands the caller each summary it loads, and null when one fails', async () => {
    const onSummaryChange = vi.fn();
    renderFrame({ onSummaryChange });
    await waitFor(() => expect(onSummaryChange).toHaveBeenCalledWith(summary));

    mockGetSummary.mockRejectedValue(new Error('boom'));
    onSummaryChange.mockClear();
    renderFrame({ onSummaryChange });
    await waitFor(() => expect(onSummaryChange).toHaveBeenCalledWith(null));
  });

  it('reports null without fetching when the caller wants no summary', async () => {
    const onSummaryChange = vi.fn();
    renderFrame({ summary: false, onSummaryChange });

    await waitFor(() => expect(onSummaryChange).toHaveBeenCalledWith(null));
    expect(mockGetSummary).not.toHaveBeenCalled();
  });

  it('refetches when the caller bumps its refresh token', async () => {
    const { rerender } = renderFrame({ refreshToken: 0 });
    await waitFor(() => expect(mockGetSummary).toHaveBeenCalledTimes(1));

    rerender(
      <AdminHubFrame
        moduleKey="training"
        title="Training Administration"
        description="Approve hours, track certifications, run programs"
        refreshToken={1}
      >
        <p>Tab body</p>
      </AdminHubFrame>
    );

    await waitFor(() => expect(mockGetSummary).toHaveBeenCalledTimes(2));
  });

  it('shows the settings icon action it was given', async () => {
    const onSettings = vi.fn();
    renderFrame({ actions: [{ key: 'settings', label: 'Events settings', icon: Settings, onClick: onSettings }] });

    await userEvent.click(screen.getByRole('button', { name: 'Events settings' }));
    expect(onSettings).toHaveBeenCalled();
  });

  // The numbers line can grow a row when the summary settles, so what sits under
  // it is laid out but invisible until then, and appears already in place.
  describe('first load', () => {
    const body = () => screen.getByTestId('admin-hub-body');

    beforeEach(() => {
      mockGetSummary.mockReset();
      mockGetSummary.mockResolvedValue(summary);
    });

    afterEach(() => {
      vi.useRealTimers();
    });

    it('keeps the body invisible until the summary settles', async () => {
      let settle: (value: AdminHubSummary) => void = () => {};
      mockGetSummary.mockReturnValue(new Promise<AdminHubSummary>((resolve) => (settle = resolve)));
      renderFrame();

      expect(body()).toHaveAttribute('data-held');
      settle(summary);
      await screen.findByRole('button', { name: '1 needs attention' });
      expect(body()).not.toHaveAttribute('data-held');
    });

    it('shows the body once a failed summary settles', async () => {
      mockGetSummary.mockRejectedValue(new Error('down'));
      renderFrame();

      await waitFor(() => expect(body()).not.toHaveAttribute('data-held'));
    });

    it('stops waiting for a slow summary after a moment', async () => {
      vi.useFakeTimers();
      mockGetSummary.mockReturnValue(new Promise<AdminHubSummary>(() => {}));
      renderFrame();

      expect(body()).toHaveAttribute('data-held');
      await act(async () => {
        await vi.advanceTimersByTimeAsync(FIRST_LOAD_HOLD_MS);
      });
      expect(body()).not.toHaveAttribute('data-held');
    });

    it('does not hide anything when there is no queue to wait for', () => {
      mockGetSummary.mockReturnValue(new Promise<AdminHubSummary>(() => {}));
      const { unmount } = renderFrame({ showAttentionQueue: false });
      expect(body()).not.toHaveAttribute('data-held');
      unmount();

      renderFrame({ summary: false });
      expect(body()).not.toHaveAttribute('data-held');
    });

    it('waits for a nav the caller has not built yet', () => {
      const frame = (navPending: boolean) => (
        <AdminHubFrame
          moduleKey="training"
          title="Training Administration"
          description="Approve hours, track certifications, run programs"
          summary={false}
          navPending={navPending}
          nav={navPending ? undefined : <nav aria-label="Areas" />}
        >
          <p>Tab body</p>
        </AdminHubFrame>
      );
      const { rerender } = renderWithRouter(frame(true));
      expect(body()).toHaveAttribute('data-held');

      rerender(frame(false));
      expect(body()).not.toHaveAttribute('data-held');
    });

    it('keeps the page on screen through a refresh', async () => {
      const { rerender } = renderFrame({ refreshToken: 0 });
      await screen.findByRole('button', { name: '1 needs attention' });

      mockGetSummary.mockReturnValue(new Promise<AdminHubSummary>(() => {}));
      rerender(
        <AdminHubFrame
          moduleKey="training"
          title="Training Administration"
          description="Approve hours, track certifications, run programs"
          refreshToken={1}
        >
          <p>Tab body</p>
        </AdminHubFrame>
      );

      await waitFor(() => expect(mockGetSummary).toHaveBeenCalledTimes(2));
      expect(body()).not.toHaveAttribute('data-held');
    });
  });
});
