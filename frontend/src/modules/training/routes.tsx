/**
 * Training Module Routes
 *
 * This function returns route elements for the training module,
 * including member-facing pages, admin hub, skills testing,
 * and legacy redirects to the unified admin hub.
 *
 * To disable the training module, simply remove or comment out
 * the call to getTrainingRoutes() in App.tsx.
 */

import React from 'react';
import { Route, Navigate } from 'react-router';
import { ProtectedRoute } from '../../components/ProtectedRoute';
import { lazyWithRetry } from '../../utils/lazyWithRetry';
import { SkillsTestingRoute } from './components/SkillsTestingRoute';

// Training Module - Member-facing
const MyTrainingPage = lazyWithRetry(() => import('../../pages/MyTrainingPage'));
const SubmitTrainingPage = lazyWithRetry(() => import('../../pages/SubmitTrainingPage'));
// Gated by the backend (members who can serve as a shift officer), not by a
// permission the route could name; the page explains itself to anyone else.
const RecordCrewTrainingPage = lazyWithRetry(() => import('../../pages/RecordCrewTrainingPage'));
const TrainingProgramsPage = lazyWithRetry(() => import('../../pages/TrainingProgramsPage'));
const PipelineDetailPage = lazyWithRetry(() => import('../../pages/PipelineDetailPage'));
const MyProgramProgressPage = lazyWithRetry(() => import('../../pages/MyProgramProgressPage'));
const MySkillTestResultPage = lazyWithRetry(() => import('../../pages/MySkillTestResultPage'));
const MyKnowledgeTestsPage = lazyWithRetry(() => import('../../pages/training/MyKnowledgeTestsPage'));
const KnowledgeTestAttemptPage = lazyWithRetry(() => import('../../pages/training/KnowledgeTestAttemptPage'));

// Training Module - Course Cohorts (multi-class courses)
const CohortsPage = lazyWithRetry(() => import('../../pages/training/CohortsPage'));
const CohortDetailPage = lazyWithRetry(() => import('../../pages/training/CohortDetailPage'));

// Training Module - Officer approval of a Training event's credit (emailed link)
const TrainingApprovalPage = lazyWithRetry(() => import('../../pages/training/TrainingApprovalPage'));

// Training Module - Session waiver requests (approver queue and the decision
// page the approver's email links to)
const AttendanceWaiverQueuePage = lazyWithRetry(() => import('../../pages/training/AttendanceWaiverQueuePage'));
const AttendanceWaiverDecisionPage = lazyWithRetry(() => import('../../pages/training/AttendanceWaiverDecisionPage'));

// Training Module - Admin
const TrainingAdminPage = lazyWithRetry(() =>
  import('../../pages/TrainingAdminPage').then((m) => ({
    default: m.TrainingAdminPage,
  }))
);

// Compliance Requirements Configuration
const CourseLibraryPage = lazyWithRetry(() => import('../../pages/CourseLibraryPage'));
const MemberVisibilityPage = lazyWithRetry(() => import('../../pages/training/MemberVisibilityPage'));
const ComplianceRequirementsConfigPage = lazyWithRetry(() => import('../../pages/ComplianceRequirementsConfigPage'));

// Skills Testing Module
const SkillsTestingPage = lazyWithRetry(() =>
  import('../../pages/SkillsTestingPage').then((m) => ({
    default: m.SkillsTestingPage,
  }))
);
const SkillTemplateBuilderPage = lazyWithRetry(() => import('../../pages/SkillTemplateBuilderPage'));
const StartSkillTestPage = lazyWithRetry(() => import('../../pages/StartSkillTestPage'));
const ActiveSkillTestPage = lazyWithRetry(() => import('../../pages/ActiveSkillTestPage'));

// Training Module - Manual Shift Report (scheduling module disabled)
const ManualShiftReportPage = lazyWithRetry(() => import('../../pages/training/ManualShiftReportPage'));

// Training Module - Print Pages
const MemberTrainingPrintPage = lazyWithRetry(() => import('../../pages/training/MemberTrainingPrintPage'));
const ProgramPrintPage = lazyWithRetry(() => import('../../pages/training/ProgramPrintPage'));
const CompliancePrintPage = lazyWithRetry(() => import('../../pages/training/CompliancePrintPage'));
const SkillSheetPrintPage = lazyWithRetry(() => import('../../pages/training/SkillSheetPrintPage'));
const SkillTestScorecardPrintPage = lazyWithRetry(() => import('../../pages/training/SkillTestScorecardPrintPage'));

export const getTrainingRoutes = () => {
  return (
    <React.Fragment>
      {/* Training Module - Member-facing */}
      <Route
        path="/training"
        element={
          <ProtectedRoute requiredModule="training" moduleLabel="Training">
            <MyTrainingPage />
          </ProtectedRoute>
        }
      />
      <Route
        path="/training/my-training"
        element={
          <ProtectedRoute requiredModule="training" moduleLabel="Training">
            <MyTrainingPage />
          </ProtectedRoute>
        }
      />
      <Route
        path="/training/submit"
        element={
          <ProtectedRoute requiredModule="training" moduleLabel="Training">
            <SubmitTrainingPage />
          </ProtectedRoute>
        }
      />
      <Route
        path="/training/record-crew"
        element={
          <ProtectedRoute requiredModule="training" moduleLabel="Training">
            <RecordCrewTrainingPage />
          </ProtectedRoute>
        }
      />
      <Route
        path="/training/courses"
        element={
          <ProtectedRoute requiredModule="training" moduleLabel="Training">
            <CourseLibraryPage />
          </ProtectedRoute>
        }
      />
      <Route
        path="/training/programs"
        element={
          <ProtectedRoute requiredModule="training" moduleLabel="Training">
            <TrainingProgramsPage />
          </ProtectedRoute>
        }
      />
      <Route
        path="/training/programs/:programId"
        element={
          <ProtectedRoute requiredModule="training" moduleLabel="Training">
            <PipelineDetailPage />
          </ProtectedRoute>
        }
      />
      {/* Member-facing read-only progression view for one enrollment */}
      <Route
        path="/training/my-progress/:enrollmentId"
        element={
          <ProtectedRoute requiredModule="training" moduleLabel="Training">
            <MyProgramProgressPage />
          </ProtectedRoute>
        }
      />
      {/* Member-facing read-only skills-test result. No *permission* gate on
          purpose — the module gate is not one: the examiner routes below
          require training.manage, which is exactly why a candidate previously
          could not see their own result. The API scopes a non-officer to
          tests they are party to, so this cannot expose someone else's
          scorecard. */}
      <Route
        path="/training/my-skill-tests/:testId"
        element={
          <ProtectedRoute requiredModule="training" moduleLabel="Training">
            <MySkillTestResultPage />
          </ProtectedRoute>
        }
      />

      {/* Course Cohorts — scheduled runs of a multi-class course */}
      <Route
        path="/training/cohorts"
        element={
          <ProtectedRoute requiredModule="training" moduleLabel="Training" requiredPermission="training.manage">
            <CohortsPage />
          </ProtectedRoute>
        }
      />
      {/* No permission gate, like my-skill-tests: a member on the roster opens
          their own class timeline here from My Training. The API is the
          authority — it answers a member who is not on the roster with 404 and
          withholds the roster, progress and attendance from one who is — and
          the page draws the officer half only for training.manage. */}
      <Route
        path="/training/cohorts/:cohortId"
        element={
          <ProtectedRoute requiredModule="training" moduleLabel="Training">
            <CohortDetailPage />
          </ProtectedRoute>
        }
      />

      {/* Officer approval of a Training event's credit. Linked from the
          officer's email and from the event page. The token is not the
          authorization: the roster carries member names and emails, so the
          API requires training.manage in the approval's organization, and the
          route mirrors that gate. */}
      <Route
        path="/training/approve/:token"
        element={
          <ProtectedRoute requiredModule="training" moduleLabel="Training" requiredPermission="training.manage">
            <TrainingApprovalPage />
          </ProtectedRoute>
        }
      />

      {/* Session waiver requests. No permission gate, on purpose: who decides
          is the positions the department chose, the Chief and the
          training-manager fallback, not a permission the route could name.
          The API scopes the queue to the requests the caller may decide and
          answers 404 for a request they may not see, and the decision page
          shows the member their own request. The path is fixed by the
          backend's decider_action_url, which the approver's email links to. */}
      <Route
        path="/attendance-waivers"
        element={
          <ProtectedRoute requiredModule="training" moduleLabel="Training">
            <AttendanceWaiverQueuePage />
          </ProtectedRoute>
        }
      />
      <Route
        path="/attendance-waivers/:id"
        element={
          <ProtectedRoute requiredModule="training" moduleLabel="Training">
            <AttendanceWaiverDecisionPage />
          </ProtectedRoute>
        }
      />

      {/* Training Module - Admin Hub */}
      <Route
        path="/training/admin"
        element={
          <ProtectedRoute requiredModule="training" moduleLabel="Training" requiredPermission="training.manage">
            <TrainingAdminPage />
          </ProtectedRoute>
        }
      />

      {/* Compliance Requirements Configuration. compliance.manage owns it, page
          and endpoints alike: compliance officers and elected officers
          (President, VP, Secretary) set the member-requirement rules. */}
      <Route
        path="/training/compliance-config"
        element={
          <ProtectedRoute requiredModule="training" moduleLabel="Training" requiredPermission="compliance.manage">
            <ComplianceRequirementsConfigPage />
          </ProtectedRoute>
        }
      />

      {/* Member visibility settings for a training.configure holder who cannot
          open the hub; a training manager is redirected to the hub's tab. */}
      <Route
        path="/training/member-visibility"
        element={
          <ProtectedRoute
            requiredModule="training"
            moduleLabel="Training"
            requiredAnyPermission={['training.configure', 'training.manage']}
          >
            <MemberVisibilityPage />
          </ProtectedRoute>
        }
      />

      {/* Training Module - Legacy redirects to admin hub sub-pages */}
      <Route path="/training/officer" element={<Navigate to="/training/admin?page=dashboard&tab=overview" replace />} />
      <Route
        path="/training/submissions"
        element={<Navigate to="/training/admin?page=records&tab=submissions" replace />}
      />
      <Route
        path="/training/requirements"
        element={<Navigate to="/training/admin?page=setup&tab=requirements" replace />}
      />
      <Route
        path="/training/sessions/new"
        element={<Navigate to="/training/admin?page=records&tab=sessions" replace />}
      />
      <Route
        path="/training/programs/new"
        element={<Navigate to="/training/admin?page=curriculum&tab=pipelines&view=new" replace />}
      />
      <Route
        path="/training/shift-reports"
        element={<Navigate to="/training/admin?page=records&tab=shift-reports" replace />}
      />
      <Route
        path="/training/integrations"
        element={<Navigate to="/training/admin?page=setup&tab=integrations" replace />}
      />

      {/* Manual Shift Report — fallback for orgs without scheduling */}
      <Route
        path="/training/log-shift"
        element={
          <ProtectedRoute requiredModule="training" moduleLabel="Training" requiredPermission="training.manage">
            <ManualShiftReportPage />
          </ProtectedRoute>
        }
      />

      {/* Skills Testing Module.
          Template authoring stays officer-only (training.manage). Taking and
          running tests is auth-only: any member may drill on their own and any
          member may examine, because departments routinely use senior members
          as evaluators. The officer's authority is at validation, which the
          backend enforces — as it does per-record read access, so a member
          reaching a test they are not party to gets a 404 from the API rather
          than a route they should not have been able to open. */}
      {/* Online knowledge tests. Auth-only like skills testing: any member may
          sit a published test, and the API scopes each attempt to the member
          who sat it (or an officer). Authoring is in the admin hub. */}
      <Route
        path="/training/knowledge-tests"
        element={
          <ProtectedRoute requiredModule="training" moduleLabel="Training">
            <MyKnowledgeTestsPage />
          </ProtectedRoute>
        }
      />
      <Route
        path="/training/knowledge-tests/attempts/:attemptId"
        element={
          <ProtectedRoute requiredModule="training" moduleLabel="Training">
            <KnowledgeTestAttemptPage />
          </ProtectedRoute>
        }
      />
      <Route
        path="/training/skills-testing"
        element={
          <ProtectedRoute requiredModule="training" moduleLabel="Training">
            <SkillsTestingRoute>
              <SkillsTestingPage />
            </SkillsTestingRoute>
          </ProtectedRoute>
        }
      />
      <Route
        path="/training/skills-testing/templates/new"
        element={
          <ProtectedRoute requiredModule="training" moduleLabel="Training" requiredPermission="training.manage">
            <SkillsTestingRoute>
              <SkillTemplateBuilderPage />
            </SkillsTestingRoute>
          </ProtectedRoute>
        }
      />
      <Route
        path="/training/skills-testing/templates/:id"
        element={
          <ProtectedRoute requiredModule="training" moduleLabel="Training" requiredPermission="training.manage">
            <SkillsTestingRoute>
              <SkillTemplateBuilderPage readOnly />
            </SkillsTestingRoute>
          </ProtectedRoute>
        }
      />
      <Route
        path="/training/skills-testing/templates/:id/edit"
        element={
          <ProtectedRoute requiredModule="training" moduleLabel="Training" requiredPermission="training.manage">
            <SkillsTestingRoute>
              <SkillTemplateBuilderPage />
            </SkillsTestingRoute>
          </ProtectedRoute>
        }
      />
      <Route
        path="/training/skills-testing/test/new"
        element={
          <ProtectedRoute requiredModule="training" moduleLabel="Training">
            <SkillsTestingRoute>
              <StartSkillTestPage />
            </SkillsTestingRoute>
          </ProtectedRoute>
        }
      />
      <Route
        path="/training/skills-testing/test/:testId"
        element={
          <ProtectedRoute requiredModule="training" moduleLabel="Training">
            <SkillsTestingRoute>
              <ActiveSkillTestPage />
            </SkillsTestingRoute>
          </ProtectedRoute>
        }
      />
      <Route
        path="/training/skills-testing/test/:testId/active"
        element={
          <ProtectedRoute requiredModule="training" moduleLabel="Training">
            <SkillsTestingRoute>
              <ActiveSkillTestPage />
            </SkillsTestingRoute>
          </ProtectedRoute>
        }
      />
      {/* Training Module - Print Pages */}
      {/* Member/program print are auth-only (not training.manage) because
          members print their own history; per-record authorization is
          enforced by the backend, which scopes non-officers to their own
          records. */}
      <Route
        path="/training/print/member"
        element={
          <ProtectedRoute requiredModule="training" moduleLabel="Training">
            <React.Suspense fallback={null}>
              <MemberTrainingPrintPage />
            </React.Suspense>
          </ProtectedRoute>
        }
      />
      <Route
        path="/training/print/program"
        element={
          <ProtectedRoute requiredModule="training" moduleLabel="Training">
            <React.Suspense fallback={null}>
              <ProgramPrintPage />
            </React.Suspense>
          </ProtectedRoute>
        }
      />
      <Route
        path="/training/print/compliance"
        element={
          <ProtectedRoute requiredModule="training" moduleLabel="Training" requiredPermission="training.manage">
            <React.Suspense fallback={null}>
              <CompliancePrintPage />
            </React.Suspense>
          </ProtectedRoute>
        }
      />
      {/* A blank skill sheet carries no member data — it is the empty form, and
          the templates list that links to it is already visible to members
          under the template's own visibility rules. Auth-only, like the member
          and program prints; the backend's template fetch enforces visibility
          and org scoping. */}
      <Route
        path="/training/skills-testing/print/template"
        element={
          <ProtectedRoute requiredModule="training" moduleLabel="Training">
            <SkillsTestingRoute>
              <React.Suspense fallback={null}>
                <SkillSheetPrintPage />
              </React.Suspense>
            </SkillsTestingRoute>
          </ProtectedRoute>
        }
      />
      {/* Auth-only, like the member print: a candidate prints their own result
          for their file. What the page can show is decided by the backend,
          which redacts the test to the reader's disclosure level before it
          leaves the server — gating the route on training.manage would instead
          stop members printing results they are already allowed to read. */}
      <Route
        path="/training/skills-testing/print/scorecard"
        element={
          <ProtectedRoute requiredModule="training" moduleLabel="Training">
            <React.Suspense fallback={null}>
              <SkillTestScorecardPrintPage />
            </React.Suspense>
          </ProtectedRoute>
        }
      />
    </React.Fragment>
  );
};
