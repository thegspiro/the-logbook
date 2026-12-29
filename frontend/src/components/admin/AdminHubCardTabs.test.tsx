import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { CreditCard, LayoutDashboard, Settings } from 'lucide-react';
import { AdminHubCardTabs, type AdminHubCardTab } from './AdminHubCardTabs';

type Id = 'overview' | 'payments' | 'settings';

const tabs: AdminHubCardTab<Id>[] = [
  { id: 'overview', label: 'Overview', description: 'Store status', icon: LayoutDashboard },
  { id: 'payments', label: 'Payments', description: 'Payments to match', icon: CreditCard, count: 2 },
  { id: 'settings', label: 'Settings', description: 'Methods and pricing', icon: Settings, count: 0 },
];

const onTabChange = vi.fn();

const renderTabs = (activeTab: Id = 'overview') =>
  render(
    <AdminHubCardTabs<Id>
      tabs={tabs}
      activeTab={activeTab}
      onTabChange={onTabChange}
      label="Store sections"
      idPrefix="store"
    />
  );

describe('AdminHubCardTabs', () => {
  beforeEach(() => {
    onTabChange.mockReset();
  });

  it('names each card by its label and describes it by its line and count', () => {
    renderTabs();

    expect(screen.getByRole('tablist', { name: 'Store sections' })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Overview' })).toHaveAccessibleDescription('Store status');
    expect(screen.getByRole('tab', { name: 'Payments' })).toHaveAccessibleDescription(
      'Payments to match. 2 need attention'
    );
    // A count of zero draws nothing, so a quiet section is not badged "0".
    expect(screen.getByRole('tab', { name: 'Settings' })).toHaveAccessibleDescription('Methods and pricing');
    const tablist = within(screen.getByRole('tablist'));
    expect(tablist.getByText('2', { exact: true })).toBeVisible();
    expect(tablist.queryByText('0', { exact: true })).not.toBeInTheDocument();
  });

  // WCAG 2.5.3: every word visible inside the control is in its name, so a
  // voice-control user saying what they see reaches it. The description and
  // count are drawn on the card beside the button, not inside it.
  it('holds no visible text inside a card beyond its name', () => {
    renderTabs();

    for (const { label } of tabs) {
      expect(screen.getByRole('tab', { name: label })).toHaveTextContent(new RegExp(`^${label}$`));
    }
  });

  it('marks the selected card and keeps only it in the tab order', () => {
    renderTabs('payments');

    expect(screen.getByRole('tab', { name: 'Payments' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('tab', { name: 'Payments' })).toHaveAttribute('tabindex', '0');
    expect(screen.getByRole('tab', { name: 'Overview' })).toHaveAttribute('tabindex', '-1');
  });

  it('points only the selected tab at a panel, the only one in the document', () => {
    renderTabs('payments');
    expect(screen.getByRole('tab', { name: 'Payments' })).toHaveAttribute('aria-controls', 'store-panel-payments');
    expect(screen.getByRole('tab', { name: 'Overview' })).not.toHaveAttribute('aria-controls');
  });

  it('selects a card on click', async () => {
    const user = userEvent.setup();
    renderTabs();

    await user.click(screen.getByRole('tab', { name: 'Settings' }));

    expect(onTabChange).toHaveBeenCalledWith('settings');
  });

  it('moves and selects with the arrow, Home and End keys, wrapping at the ends', async () => {
    const user = userEvent.setup();
    renderTabs();

    screen.getByRole('tab', { name: 'Overview' }).focus();
    await user.keyboard('{ArrowLeft}');
    expect(onTabChange).toHaveBeenLastCalledWith('settings');
    expect(screen.getByRole('tab', { name: 'Settings' })).toHaveFocus();

    await user.keyboard('{Home}');
    expect(onTabChange).toHaveBeenLastCalledWith('overview');
    await user.keyboard('{ArrowRight}');
    expect(onTabChange).toHaveBeenLastCalledWith('payments');
    await user.keyboard('{End}');
    expect(onTabChange).toHaveBeenLastCalledWith('settings');
  });

  // A total is not work waiting: "12 need attention" over the rejected
  // applications would send an officer to do something about them.
  it('says what a plain total counts, without the red', () => {
    render(
      <AdminHubCardTabs<string>
        tabs={[
          {
            id: 'rejected',
            label: 'Rejected',
            description: 'Turned down',
            icon: Settings,
            count: 12,
            countLabel: 'applications',
          },
        ]}
        activeTab="rejected"
        onTabChange={onTabChange}
        label="Applicants"
        idPrefix="applicants"
      />
    );

    expect(screen.getByRole('tab', { name: 'Rejected' })).toHaveAccessibleDescription('Turned down. 12 applications');
    expect(screen.getByText('12')).not.toHaveClass('bg-red-800');
  });

  // Every section is on screen at once on a computer; only a phone scrolls.
  it('wraps the row from sm up', () => {
    renderTabs();

    expect(screen.getByRole('tablist', { name: 'Store sections' })).toHaveClass('sm:flex-wrap', 'sm:overflow-visible');
  });

  it('declares the row an intentional scroll region', () => {
    renderTabs();

    expect(screen.getByRole('tablist', { name: 'Store sections' })).toHaveAttribute('data-mobile-scroll-region');
  });
});
