/**
 * Training Admin Hub
 *
 * Consolidated admin page for training coordinators/officers. Its destinations
 * are grouped into seven areas — Overview, Records, Curriculum, Evaluations,
 * Program Management, Compliance Reporting, Settings & Data — declared in
 * `components/training/trainingAdminAreas.ts`, which also resolves the URL.
 *
 * URL structure: /training/admin?page=<area>&tab=<destination>
 * Older links (`?page=setup&tab=…`, `?page=skills-testing`, a bare `?tab=…`)
 * resolve to the area that now holds the destination.
 *
 * Requires: training.manage permission
 */

import React, { Suspense, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router';
import { Plus } from 'lucide-react';
import { HelpLink } from '../components/HelpLink';
import { AdminHubFrame, AdminMetricsSettings } from '../components/admin';
import { AdminHubAreaNav } from '../components/admin/AdminHubAreaNav';
import {
  areaPanelId,
  areaTabId,
  attentionCountsByTab,
  getTrainingAdminArea,
  PROGRAM_WIZARD_VIEW,
  resolveTrainingAdminLocation,
  tabId,
  tabPanelId,
  type TrainingAdminAreaId,
} from '../components/training/trainingAdminAreas';
import { trainingAdminAreasFor } from '../components/training/trainingAdminAreasFor';
import type { AdminHubSummary } from '../types/adminHub';
import { attendanceWaiverService } from '../services/attendanceWaiverService';
import { AttendanceWaiverStatus } from '../constants/enums';
import { useAuthStore } from '../stores/authStore';
import { usePracticalSkillsMethod } from '../stores/practicalSkillsStore';
import { lazyWithRetry } from '../utils/lazyWithRetry';

// Lazy-loaded tab components
const TrainingOfficerDashboard = lazyWithRetry(() => import('./TrainingOfficerDashboard'));
const ComplianceMatrixTab = lazyWithRetry(() => import('./ComplianceMatrixTab'));
const ExpiringCertsTab = lazyWithRetry(() => import('./ExpiringCertsTab'));
const TrainingWaiversTab = lazyWithRetry(() => import('./TrainingWaiversTab'));

const ReviewSubmissionsPage = lazyWithRetry(() => import('./ReviewSubmissionsPage'));
const AttendanceWaiverQueuePage = lazyWithRetry(() => import('./training/AttendanceWaiverQueuePage'));
const AttendanceWaiverReportPage = lazyWithRetry(() => import('./training/AttendanceWaiverReportPage'));
const CreateTrainingSessionPage = lazyWithRetry(() => import('./CreateTrainingSessionPage'));
const ShiftReportPage = lazyWithRetry(() => import('./ShiftReportPage'));
const ManualEntrySettingsPanel = lazyWithRetry(() => import('./training/ManualEntrySettingsPanel'));
const DepartmentQualificationsPanel = lazyWithRetry(() => import('./training/DepartmentQualificationsPanel'));
const TrainingCategoriesPanel = lazyWithRetry(() => import('./training/TrainingCategoriesPanel'));
const PracticalSkillsSettingsPanel = lazyWithRetry(() => import('./training/PracticalSkillsSettingsPanel'));
const ShiftEvaluationSettingsPanel = lazyWithRetry(() => import('./training/ShiftEvaluationSettingsPanel'));
const SessionWaiverSettingsPanel = lazyWithRetry(() => import('./training/SessionWaiverSettingsPanel'));
const MemberVisibilitySettingsPanel = lazyWithRetry(() => import('./training/MemberVisibilitySettingsPanel'));
const ComplianceSettingsPanel = lazyWithRetry(() => import('./training/ComplianceSettingsPanel'));
const RequirementsLinkPanel = lazyWithRetry(() => import('./training/RequirementsLinkPanel'));
const SkillEvaluationsTab = lazyWithRetry(() => import('./training/SkillEvaluationsTab'));
const KnowledgeTestsTab = lazyWithRetry(() => import('./training/KnowledgeTestsTab'));

const TrainingRequirementsPage = lazyWithRetry(() => import('./TrainingRequirementsPage'));
const CreatePipelinePage = lazyWithRetry(() => import('./CreatePipelinePage'));
const TrainingProgramsPage = lazyWithRetry(() => import('./TrainingProgramsPage'));
const ExternalTrainingPage = lazyWithRetry(() => import('./ExternalTrainingPage'));
const HistoricalImportPage = lazyWithRetry(() => import('./HistoricalImportPage'));

const SkillsTestingTemplatesTab = lazyWithRetry(() => import('./SkillsTestingTemplatesTab'));
const SkillsTestingTestRecordsTab = lazyWithRetry(() => import('./SkillsTestingTestRecordsTab'));
const TrainingEnhancementsTab = lazyWithRetry(() => import('./TrainingEnhancementsTab'));
const ComplianceOfficerDashboard = lazyWithRetry(() => import('./ComplianceOfficerDashboard'));
const CourseLibraryPage = lazyWithRetry(() => import('./CourseLibraryPage'));
const CourseLinksPanel = lazyWithRetry(() => import('./training/CourseLinksPanel'));
const DoubleCreditPanel = lazyWithRetry(() => import('./training/DoubleCreditPanel'));
const CohortsPage = lazyWithRetry(() => import('./training/CohortsPage'));
const MemberTrainingStatusPage = lazyWithRetry(() => import('./MemberTrainingStatusPage'));

const TabLoading = () => (
  <div className="flex h-64 items-center justify-center">
    <div className="text-theme-text-muted">Loading…</div>
  </div>
);

// ── Tab content renderer ────────────────────────────────────────

// The hub's content column already supplies the page's width and side
// padding, so a tab's root sets only vertical spacing. A tab that brings its
// own `px-4 sm:px-6 lg:px-8` container is indented twice, which on a 320px
// phone costs 32px of an already narrow column.

const TabContent: React.FC<{
  area: TrainingAdminAreaId;
  tab: string;
  view: string | null;
  onMetricsSaved: () => void;
  /** Re-reads the hub's attention queue after a tab resolves an item in it. */
  onQueueChanged: () => void;
}> = ({ area, tab, view, onMetricsSaved, onQueueChanged }) => {
  // These two areas are single components that switch on the destination themselves.
  if (area === 'enhancements') return <TrainingEnhancementsTab activeTab={tab} />;
  if (area === 'compliance') return <ComplianceOfficerDashboard activeTab={tab} />;

  switch (tab) {
    case 'overview':
      return <TrainingOfficerDashboard />;
    case 'compliance':
      return <ComplianceMatrixTab />;
    case 'expiring-certs':
      return <ExpiringCertsTab />;
    case 'waivers':
      return <TrainingWaiversTab />;
    case 'submissions':
      return <ReviewSubmissionsPage onQueueChanged={onQueueChanged} />;
    case 'waiver-requests':
      return <AttendanceWaiverQueuePage embedded />;
    case 'waiver-report':
      return <AttendanceWaiverReportPage embedded />;
    case 'sessions':
      return <CreateTrainingSessionPage />;
    case 'double-credit':
      return <DoubleCreditPanel onResolved={onQueueChanged} />;
    case 'cohorts':
      return <CohortsPage embedded />;
    case 'shift-reports':
      return <ShiftReportPage />;
    case 'member-status':
      return <MemberTrainingStatusPage />;
    case 'requirements':
      return <TrainingRequirementsPage />;
    case 'courses':
      return <CourseLibraryPage embedded />;
    case 'course-links':
      return <CourseLinksPanel onLinksChanged={onQueueChanged} />;
    case 'pipelines':
      return view === PROGRAM_WIZARD_VIEW ? <CreatePipelinePage /> : <TrainingProgramsPage embedded />;
    case 'qualifications':
      return <DepartmentQualificationsPanel />;
    case 'skill-evaluations':
      return <SkillEvaluationsTab />;
    case 'knowledge-tests':
      return <KnowledgeTestsTab />;
    case 'templates':
      return <SkillsTestingTemplatesTab />;
    case 'tests':
      return <SkillsTestingTestRecordsTab />;
    case 'manual-entry':
      return <ManualEntrySettingsPanel />;
    case 'practical-skills':
      return <PracticalSkillsSettingsPanel />;
    case 'shift-evaluations':
      return <ShiftEvaluationSettingsPanel />;
    case 'member-visibility':
      return <MemberVisibilitySettingsPanel />;
    case 'session-waivers':
      return <SessionWaiverSettingsPanel />;
    case 'categories':
      return <TrainingCategoriesPanel />;
    case 'requirements-link':
      return <RequirementsLinkPanel />;
    case 'compliance-settings':
      return <ComplianceSettingsPanel />;
    case 'integrations':
      return <ExternalTrainingPage />;
    case 'import':
      return <HistoricalImportPage />;
    case 'metrics':
      return (
        <div className="py-6">
          <AdminMetricsSettings
            moduleKey="training"
            moduleLabel="Training"
            permission="training.manage"
            onSaved={onMetricsSaved}
          />
        </div>
      );
    default:
      return null;
  }
};

// ── Main component ──────────────────────────────────────────────

export const TrainingAdminPage: React.FC = () => {
  const [searchParams, setSearchParams] = useSearchParams();
  // Refresh the summary when a tab saves metrics settings or changes its queue.
  const [frameToken, setFrameToken] = useState(0);
  const [attentionCounts, setAttentionCounts] = useState<Record<string, number>>({});

  // The practical-skills system the department does not run is left out, and
  // a link to one of its destinations lands on the area's first page instead.
  const practicalSkillsMethod = usePracticalSkillsMethod();
  // A destination needing more than `training.manage` is offered only to a
  // viewer who holds it. Reading `user` here is what recomputes the list when
  // the signed-in user reloads; with no user loaded, nothing extra is granted.
  const user = useAuthStore((s) => s.user);
  const checkPermission = useAuthStore((s) => s.checkPermission);
  const canManageEvents = user ? checkPermission('events.manage') : false;
  const areas = useMemo(
    () => trainingAdminAreasFor(practicalSkillsMethod, user ? checkPermission : () => false, Boolean(user?.station)),
    [practicalSkillsMethod, checkPermission, user]
  );

  // Derived from the URL on every render rather than mirrored into state, so
  // browser back/forward and in-app links can never leave the two disagreeing.
  const { area: activeAreaId, tab: activeTab } = resolveTrainingAdminLocation(
    searchParams.get('page'),
    searchParams.get('tab'),
    areas
  );
  const activeArea = getTrainingAdminArea(activeAreaId, areas);

  const navigateTo = (area: TrainingAdminAreaId, tab: string) => setSearchParams({ page: area, tab });

  const handleAreaChange = (areaId: TrainingAdminAreaId) => {
    const area = getTrainingAdminArea(areaId, areas);
    navigateTo(areaId, area.destinations[0]?.id ?? '');
  };

  const handleSummaryChange = (summary: AdminHubSummary | null) =>
    setAttentionCounts(attentionCountsByTab(summary?.attention ?? []));

  // Waiver requests are decided by whoever holds the positions the
  // department routes them to, not by training.manage, so the hub summary
  // (an org-wide count for the module's managers) is not the right number.
  // The badge is the caller's own pending queue, as the list endpoint scopes
  // it; it is re-read on each move between destinations so a decision made
  // in the queue clears it.
  const atStation = Boolean(user?.station);
  const [pendingWaivers, setPendingWaivers] = useState(0);
  useEffect(() => {
    // A shared station leaves the queue out, and is refused it.
    if (atStation) return undefined;
    let cancelled = false;
    attendanceWaiverService
      .list({ status: AttendanceWaiverStatus.PENDING, limit: 1 })
      .then((page) => {
        if (!cancelled) setPendingWaivers(page.total);
      })
      .catch(() => {
        // A badge, not a page: with no answer it is simply not shown.
        if (!cancelled) setPendingWaivers(0);
      });
    return () => {
      cancelled = true;
    };
  }, [activeTab, atStation]);
  const navCounts = useMemo(
    () => (pendingWaivers > 0 ? { ...attentionCounts, 'waiver-requests': pendingWaivers } : attentionCounts),
    [attentionCounts, pendingWaivers]
  );

  return (
    <AdminHubFrame
      moduleKey="training"
      title="Training Administration"
      description="Manage training submissions, requirements, sessions, and more"
      // The sessions tab creates through the events endpoints, which need
      // events.manage. A training manager without it would be led to a notice
      // saying so, so the button is left out for them rather than shown.
      primaryAction={
        canManageEvents && !atStation
          ? {
              key: 'create-session',
              label: 'Create Session',
              icon: Plus,
              onClick: () => navigateTo('records', 'sessions'),
            }
          : undefined
      }
      headerAside={
        <HelpLink
          topic="training"
          tooltip="Track NFPA compliance, manage training requirements, review submissions, and set up certification pipelines. The compliance matrix shows department-wide training status."
        />
      }
      nav={
        <AdminHubAreaNav
          areas={areas}
          activeArea={activeArea}
          activeTab={activeTab}
          onAreaChange={handleAreaChange}
          onTabChange={(tab) => navigateTo(activeAreaId, tab)}
          attentionCounts={navCounts}
          hintOf={(destination) => destination.hint}
          // The sessions tab is the Create Training Session form, and the strip
          // is where that form's title is drawn. A viewer who cannot create one
          // sees a notice instead, so the strip stays on the tab's own name.
          titleOf={(destination) =>
            destination.id === 'sessions' && canManageEvents ? 'Create Training Session' : destination.label
          }
          label="Training admin areas"
          // Matches `areaTabId` / `areaPanelId`, under which the page renders the area's panel.
          idPrefix="training-admin-area"
          tabId={tabId}
          tabPanelId={tabPanelId}
        />
      }
      refreshToken={frameToken}
      onSummaryChange={handleSummaryChange}
    >
      <div id={areaPanelId(activeAreaId)} role="tabpanel" aria-labelledby={`${areaTabId(activeAreaId)}-label`}>
        <div className="mx-auto max-w-7xl">
          {/*
            One panel per destination, not one for the selected destination.
            Every destination tab advertises its panel through `aria-controls`,
            and rendering only the active one left every inactive tab pointing
            at an ID that was not in the document — so assistive technology
            could not resolve the panel a tab claimed to control. Only the
            selected panel holds content: mounting all of them would have each
            destination fetch its data on arrival at the area.
          */}
          {activeArea.destinations.map((destination) => {
            const isActive = activeTab === destination.id;
            return (
              <div
                key={destination.id}
                id={tabPanelId(activeAreaId, destination.id)}
                role="tabpanel"
                aria-labelledby={tabId(activeAreaId, destination.id)}
                hidden={!isActive}
              >
                {isActive && (
                  <Suspense fallback={<TabLoading />}>
                    <TabContent
                      area={activeAreaId}
                      tab={destination.id}
                      view={searchParams.get('view')}
                      onMetricsSaved={() => setFrameToken((token) => token + 1)}
                      onQueueChanged={() => setFrameToken((token) => token + 1)}
                    />
                  </Suspense>
                )}
              </div>
            );
          })}
        </div>
      </div>
    </AdminHubFrame>
  );
};

export default TrainingAdminPage;
