import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { History, Inbox, Plus, ScanLine, Settings } from 'lucide-react';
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

  it('renders the header, the four metrics and the queue', async () => {
    renderFrame();

    expect(screen.getByRole('heading', { name: 'Training Administration' })).toBeInTheDocument();
    // Twice by design: the eyebrow, and the trail's first crumb.
    expect(screen.getByText('Administration', { selector: 'p' })).toBeInTheDocument();
    expect(
      within(screen.getByRole('navigation', { name: /breadcrumb/i })).getByText('Administration')
    ).toBeInTheDocument();

    await screen.findByText('Compliance');
    expect(screen.getByText('87%')).toBeInTheDocument();
    expect(screen.getByText('Needs attention', { selector: 'p' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Review queue' })).toBeInTheDocument();
    expect(screen.getByText('Tab body')).toBeInTheDocument();
  });

  // The queue is the only thing worth a phone visit, so it outranks the metrics
  // there. Both live in one flex column and swap by CSS `order`, so a resize
  // can never leave the page rendering an order neither breakpoint asked for.
  it('puts the queue above the metrics on a phone and below them at desk width', async () => {
    renderFrame();
    await screen.findByText('Compliance');

    // Both are flex items of one column, so the swap is a CSS `order` rather
    // than a second render path that could drift from the first.
    expect(screen.getByRole('region', { name: 'Headline metrics' })).toHaveClass('order-2', 'sm:order-1');
    const queue = screen.getByRole('region', { name: 'Needs attention' });
    expect(queue).toHaveClass('order-1', 'sm:order-2');
    expect(within(queue).getByRole('link', { name: 'Review queue' })).toBeInTheDocument();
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

  it('syncs the tab bar with the caller and keeps Settings last', async () => {
    const onTabChange = vi.fn();
    renderFrame({
      tabs: [
        { id: 'approvals', label: 'Approvals' },
        { id: 'settings', label: 'Settings' },
      ],
      activeTab: 'approvals',
      onTabChange,
    });

    const tabs = screen.getAllByRole('tab');
    expect(tabs.map((tab) => tab.textContent)).toEqual(['Approvals', 'Settings']);
    expect(tabs[0]).toHaveAttribute('aria-selected', 'true');
    expect(tabs[0]).toHaveClass('border-red-500');

    await userEvent.click(screen.getByRole('tab', { name: 'Settings' }));
    expect(onTabChange).toHaveBeenCalledWith('settings');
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
    expect(screen.getByText('Tab body')).toBeInTheDocument();

    mockGetSummary.mockResolvedValue(summary);
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await screen.findByText('87%');
  });

  describe('described tabs', () => {
    const describedTabs = [
      { id: 'past_events', label: 'Past Events', description: 'Events that have happened', icon: History },
      { id: 'requests', label: 'Requests', description: 'Community requests', icon: Inbox },
      { id: 'settings', label: 'Settings', description: 'Types and metrics', icon: Settings },
    ];

    const renderDescribed = (tabs = describedTabs) => {
      window.history.replaceState({}, '', '/events/admin');
      return renderFrame({ tabs, activeTab: 'requests', onTabChange: vi.fn() });
    };

    it('draws cards when every tab is described, and makes the body their panel', () => {
      renderDescribed();

      const requests = screen.getByRole('tab', { name: 'Requests' });
      expect(screen.getByRole('tablist', { name: 'Training Administration sections' })).toBeInTheDocument();
      expect(requests).toHaveAccessibleDescription('Community requests');
      expect(screen.getByRole('tabpanel', { name: 'Requests' })).toHaveTextContent('Tab body');
      expect(requests).toHaveAttribute('aria-controls', screen.getByRole('tabpanel').id);
    });

    it('keeps the underline bar when any tab is undescribed', () => {
      renderDescribed([...describedTabs.slice(0, 2), { id: 'settings', label: 'Settings' }] as typeof describedTabs);

      expect(screen.getByRole('tablist', { name: 'Training Administration tabs' })).toBeInTheDocument();
      expect(screen.queryByRole('tablist', { name: 'Training Administration sections' })).not.toBeInTheDocument();
      expect(screen.queryByRole('tabpanel')).not.toBeInTheDocument();
    });

    it('badges a card with the queue items that link to its tab on this page', async () => {
      mockGetSummary.mockResolvedValue({
        ...summary,
        attention: [
          { ...summary.attention[0], key: 'requests', href: '/events/admin?tab=requests', count: 4 },
          { ...summary.attention[0], key: 'elsewhere', href: '/events', count: 9 },
        ],
      });
      renderDescribed();

      await waitFor(() =>
        expect(screen.getByRole('tab', { name: 'Requests' })).toHaveAccessibleDescription(
          'Community requests. 4 need attention'
        )
      );
      expect(screen.getByRole('tab', { name: 'Past Events' })).toHaveAccessibleDescription('Events that have happened');
    });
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

  describe('tab strip on a phone', () => {
    // jsdom lays nothing out, so geometry is supplied: a 300px strip, with
    // Settings either past its right edge (a deep link to the last tab) or
    // inside it. Restored after each test so no other block inherits it.
    const layOut = (settingsLeft: number) =>
      vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
        const box = (left: number, width: number) => ({ left, width, right: left + width }) as DOMRect;
        if (this.getAttribute('role') === 'tablist') return box(0, 300);
        if (this.getAttribute('role') === 'tab' && this.textContent === 'Settings') return box(settingsLeft, 80);
        return box(0, 0);
      });

    const tabs = [
      { id: 'create', label: 'Create Event' },
      { id: 'community', label: 'Community Engagement' },
      { id: 'settings', label: 'Settings' },
    ];

    afterEach(() => {
      vi.restoreAllMocks();
    });

    it('scrolls the strip to centre an active tab that starts out of view', () => {
      layOut(500);
      renderFrame({ tabs, activeTab: 'settings', onTabChange: vi.fn() });

      // 500 from the strip's left edge, less half the space left around an 80px tab.
      expect(screen.getByRole('tablist').scrollLeft).toBe(500 - (300 - 80) / 2);
    });

    it('leaves the strip alone when the active tab is already visible', () => {
      layOut(200);
      renderFrame({ tabs, activeTab: 'settings', onTabChange: vi.fn() });

      expect(screen.getByRole('tablist').scrollLeft).toBe(0);
    });

    // The mobile overflow check treats tabs scrolled out of view as overflow
    // unless the strip says its scroll is intentional.
    it('declares the strip as an intentional scroll region without joining the tab order', () => {
      renderFrame({ tabs, activeTab: 'create', onTabChange: vi.fn() });

      const strip = screen.getByRole('tablist');
      expect(strip).toHaveAttribute('data-mobile-scroll-region');
      expect(strip).not.toHaveAttribute('tabindex');
    });
  });

  it('shows the settings icon action it was given', async () => {
    const onSettings = vi.fn();
    renderFrame({ actions: [{ key: 'settings', label: 'Events settings', icon: Settings, onClick: onSettings }] });

    await userEvent.click(screen.getByRole('button', { name: 'Events settings' }));
    expect(onSettings).toHaveBeenCalled();
  });

  // The queue's height is unknown until the summary settles, so what sits under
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
      await screen.findByRole('link', { name: 'Review queue' });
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
      await screen.findByRole('link', { name: 'Review queue' });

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
