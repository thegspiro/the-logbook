import AdminHubCardTabs, { type AdminHubCardTab } from './AdminHubCardTabs';
import AdminHubNavCard from './AdminHubNavCard';

/**
 * The section tabs of an administration page that has one level of them (ID
 * Cards, Forms, Medical Screening), drawn exactly as a hub draws its areas.
 * An administration page never draws a tab bar of its own;
 * `adminHeaderIntegrity.test.ts` fails on one that does.
 *
 * The page spreads `adminTabPanelProps(idPrefix, activeTab)` on the element
 * holding the open tab's content.
 */

interface AdminPageTabsProps<K extends string> {
  tabs: AdminHubCardTab<K>[];
  activeTab: K;
  onTabChange: (tab: K) => void;
  /** Names the tablist ("ID card areas"). */
  label: string;
  /** Prefix for element ids, unique on the page. */
  idPrefix: string;
  className?: string;
}

export function AdminPageTabs<K extends string>({ className = '', ...tabs }: AdminPageTabsProps<K>) {
  const current = tabs.tabs.find((tab) => tab.id === tabs.activeTab);
  return (
    <AdminHubNavCard current={current && { label: current.label, hint: current.description }} className={className}>
      <AdminHubCardTabs<K> {...tabs} />
    </AdminHubNavCard>
  );
}

export default AdminPageTabs;
