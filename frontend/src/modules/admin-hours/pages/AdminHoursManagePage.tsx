/**
 * Admin Hours Management Page
 *
 * Thin orchestrator that manages active tab state, shows error toasts,
 * loads initial data on mount, and renders the tab bar with the active
 * tab component.
 */

import { BarChart3, ClipboardCheck, List, ListChecks, Tags, Timer } from 'lucide-react';
import React, { useEffect, useState, useCallback } from 'react';
import { useSearchParams } from 'react-router';
import { useAdminHoursStore } from '../store/adminHoursStore';
import CategoriesTab from '../components/CategoriesTab';
import ActiveSessionsTab from '../components/ActiveSessionsTab';
import PendingReviewTab from '../components/PendingReviewTab';
import AllEntriesTab from '../components/AllEntriesTab';
import SummaryTab from '../components/SummaryTab';
import ReviewRulesTab from '../components/ReviewRulesTab';
import toast from 'react-hot-toast';
import { AdminPageHeader } from '../../../components/admin/AdminPageHeader';
import AdminPageTabs from '../../../components/admin/AdminPageTabs';
import type { AdminHubCardTab } from '../../../components/admin/AdminHubCardTabs';
import { adminTabPanelProps } from '../../../components/admin/adminTabPanel';

type TabKey = 'categories' | 'active' | 'pending' | 'all' | 'summary' | 'rules';

const TABS: AdminHubCardTab<TabKey>[] = [
  {
    id: 'categories',
    label: 'Categories',
    description: 'The kinds of work members log hours against, and their QR codes',
    icon: Tags,
  },
  { id: 'active', label: 'Active Sessions', description: 'Members clocked in right now', icon: Timer },
  { id: 'pending', label: 'Pending Review', description: 'Hours waiting for approval', icon: ClipboardCheck },
  { id: 'all', label: 'All Entries', description: 'Every entry, with filters and an export', icon: List },
  { id: 'summary', label: 'Summary', description: 'Total hours by category', icon: BarChart3 },
  {
    id: 'rules',
    label: 'Review Rules',
    description: 'Which entries are approved automatically and who reviews the rest',
    icon: ListChecks,
  },
];

const AdminHoursManagePage: React.FC = () => {
  const activeSessions = useAdminHoursStore((s) => s.activeSessions);
  const pendingCount = useAdminHoursStore((s) => s.pendingCount);
  const error = useAdminHoursStore((s) => s.error);
  const fetchCategories = useAdminHoursStore((s) => s.fetchCategories);
  const fetchPendingCount = useAdminHoursStore((s) => s.fetchPendingCount);
  const fetchActiveSessions = useAdminHoursStore((s) => s.fetchActiveSessions);
  const clearError = useAdminHoursStore((s) => s.clearError);

  // The operations dashboard's Admin hours tile counts pending entries and
  // links here as ?status=pending; Pending Review lists exactly those, so that
  // tab is the one that opens. Any other value keeps today's default.
  const [searchParams, setSearchParams] = useSearchParams();
  const [activeTab, setActiveTab] = useState<TabKey>(() =>
    searchParams.get('status') === 'pending' ? 'pending' : 'categories'
  );
  // Written back so a refresh keeps the tab, and leaving Pending Review drops
  // the tile's filter from the URL rather than leaving it to contradict the tab.
  const selectTab = useCallback(
    (tab: TabKey) => {
      setActiveTab(tab);
      setSearchParams(
        (previous) => {
          const next = new URLSearchParams(previous);
          if (tab === 'pending') next.set('status', 'pending');
          else next.delete('status');
          return next;
        },
        { replace: true }
      );
    },
    [setSearchParams]
  );

  const loadData = useCallback(() => {
    void fetchCategories(true);
    void fetchPendingCount();
    void fetchActiveSessions();
  }, [fetchCategories, fetchPendingCount, fetchActiveSessions]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  useEffect(() => {
    if (error) {
      toast.error(error);
      clearError();
    }
  }, [error, clearError]);

  const tabs = TABS.map((tab) => {
    if (tab.id === 'active') return { ...tab, count: activeSessions.length, countLabel: 'in progress' };
    if (tab.id === 'pending') return { ...tab, count: pendingCount };
    return tab;
  });

  return (
    <div className="mx-auto max-w-6xl p-6">
      <AdminPageHeader
        title="Admin Hours"
        description="Manage categories, review entries, and view summaries"
        className="mb-3"
      />

      <AdminPageTabs<TabKey>
        tabs={tabs}
        activeTab={activeTab}
        onTabChange={selectTab}
        label="Admin hours sections"
        idPrefix="admin-hours"
        className="mb-6"
      />

      <div {...adminTabPanelProps('admin-hours', activeTab)}>
        {activeTab === 'categories' && <CategoriesTab onDataReload={loadData} />}
        {activeTab === 'active' && <ActiveSessionsTab />}
        {activeTab === 'pending' && <PendingReviewTab />}
        {activeTab === 'all' && <AllEntriesTab />}
        {activeTab === 'summary' && <SummaryTab onNavigate={selectTab} />}
        {activeTab === 'rules' && <ReviewRulesTab />}
      </div>
    </div>
  );
};

export default AdminHoursManagePage;
