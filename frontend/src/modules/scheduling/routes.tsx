/**
 * Scheduling Module Routes
 *
 * Returns route elements for the scheduling/shifts module.
 *
 * Everything an administrator does lives under `/scheduling/admin`, reached
 * from the Administration section of the nav like Training Admin and Inventory
 * Admin — not from a row of cards on the member-facing page, where an officer
 * had to open the schedule to find the settings. `/scheduling` itself is the
 * member's page: the board, their shifts, open shifts, requests.
 *
 * Each settings section is its own route rather than a `?tab=` on one page, so
 * a hub card, a link from another module and a bookmark all address the same
 * screen. The paths are written down once in `schedulingSettingsSections.ts`.
 */

import React, { Suspense } from 'react';
import { Route } from 'react-router';
import { lazyWithRetry } from '../../utils/lazyWithRetry';
import { ProtectedRoute } from '../../components/ProtectedRoute';

const SchedulingPage = lazyWithRetry(() => import('../../pages/SchedulingPage'));

// The header every page in `SCHEDULING_ADMIN_SHELL_PATHS` is drawn inside. The
// hub draws it itself; the routes below wrap their page in it, inside their
// ProtectedRoute so each keeps exactly its own gate.
const SchedulingAdminLayout = lazyWithRetry(() => import('../../pages/scheduling/admin/SchedulingAdminLayout'));

const SchedulingAdminHub = lazyWithRetry(() => import('../../pages/scheduling/admin/SchedulingAdminHub'));

const SchedulingPlanningPage = lazyWithRetry(
  () => import('../../pages/scheduling/admin/planning/SchedulingPlanningPage')
);

const SchedulingCloseoutPage = lazyWithRetry(
  () => import('../../pages/scheduling/admin/closeout/SchedulingCloseoutPage')
);

const ShiftHistoryImportPage = lazyWithRetry(
  () => import('../../pages/scheduling/admin/historyImport/ShiftHistoryImportPage')
);

const ShiftHistoryImportReviewPage = lazyWithRetry(
  () => import('../../pages/scheduling/admin/historyImport/ShiftHistoryImportReviewPage')
);

const SignupReviewsPage = lazyWithRetry(() => import('../../pages/scheduling/admin/SignupReviewsPage'));

const SchedulingAdminReportsPage = lazyWithRetry(() => import('../../pages/scheduling/SchedulingAdminReportsPage'));

const SchedulingSettingsPage = lazyWithRetry(() => import('../../pages/scheduling/SchedulingSettingsPage'));

const SchedulingSettingsRedirect = lazyWithRetry(
  () => import('../../pages/scheduling/admin/SchedulingSettingsRedirect')
);

const SchedulingPlatoonsPage = lazyWithRetry(() => import('../../pages/scheduling/SchedulingPlatoonsPage'));

const PositionRosterPage = lazyWithRetry(() => import('../../pages/scheduling/PositionRosterPage'));

const ShiftCheckInPage = lazyWithRetry(() => import('../../pages/scheduling/ShiftCheckInPage'));

const ShiftCheckInPrintPage = lazyWithRetry(() => import('../../pages/scheduling/ShiftCheckInPrintPage'));
const ShiftReportPrintPage = lazyWithRetry(() => import('../../pages/scheduling/ShiftReportPrintPage'));
const ShiftEvaluationPage = lazyWithRetry(() => import('../../pages/scheduling/ShiftEvaluationPage'));
const ShiftEvaluationPrintPage = lazyWithRetry(() => import('../../pages/scheduling/ShiftEvaluationPrintPage'));

export const getSchedulingRoutes = () => {
  return (
    <React.Fragment>
      <Route
        path="/scheduling"
        element={
          <ProtectedRoute requiredModule="scheduling" moduleLabel="Scheduling">
            <Suspense fallback={null}>
              <SchedulingPage />
            </Suspense>
          </ProtectedRoute>
        }
      />
      {/* One grant runs this whole area. The hub admitted the training grants
          for a while, because the position roster inside it did — but a hub
          gate wider than every card behind it only ever opens an empty page,
          and administering the schedule is what `scheduling.manage` is for. */}
      <Route
        path="/scheduling/admin"
        element={
          <Suspense fallback={null}>
            <ProtectedRoute requiredModule="scheduling" moduleLabel="Scheduling" requiredPermission="scheduling.manage">
              <SchedulingAdminHub />
            </ProtectedRoute>
          </Suspense>
        }
      />
      {/* Templates and patterns are sections of planning, not screens beside it:
          the reason to open a template is a shift that keeps coming up short,
          and that is on the gaps view one tab away. */}
      <Route
        path="/scheduling/admin/planning"
        element={
          <Suspense fallback={null}>
            <ProtectedRoute requiredModule="scheduling" moduleLabel="Scheduling" requiredPermission="scheduling.manage">
              <SchedulingAdminLayout>
                <Suspense fallback={null}>
                  <SchedulingPlanningPage section="gaps" />
                </Suspense>
              </SchedulingAdminLayout>
            </ProtectedRoute>
          </Suspense>
        }
      />
      <Route
        path="/scheduling/admin/planning/templates"
        element={
          <Suspense fallback={null}>
            <ProtectedRoute requiredModule="scheduling" moduleLabel="Scheduling" requiredPermission="scheduling.manage">
              <SchedulingAdminLayout>
                <Suspense fallback={null}>
                  <SchedulingPlanningPage section="templates" />
                </Suspense>
              </SchedulingAdminLayout>
            </ProtectedRoute>
          </Suspense>
        }
      />
      <Route
        path="/scheduling/admin/planning/patterns"
        element={
          <Suspense fallback={null}>
            <ProtectedRoute requiredModule="scheduling" moduleLabel="Scheduling" requiredPermission="scheduling.manage">
              <SchedulingAdminLayout>
                <Suspense fallback={null}>
                  <SchedulingPlanningPage section="patterns" />
                </Suspense>
              </SchedulingAdminLayout>
            </ProtectedRoute>
          </Suspense>
        }
      />
      {/* Department-wide, so it stands on `scheduling.manage` like the rest of
          this area. The named shift officer's own route to closing their shift
          is unchanged and does not come through here: the shift panel grants
          them that authority per shift, mirroring the backend. */}
      <Route
        path="/scheduling/admin/closeout"
        element={
          <Suspense fallback={null}>
            <ProtectedRoute requiredModule="scheduling" moduleLabel="Scheduling" requiredPermission="scheduling.manage">
              <SchedulingAdminLayout>
                <Suspense fallback={null}>
                  <SchedulingCloseoutPage />
                </Suspense>
              </SchedulingAdminLayout>
            </ProtectedRoute>
          </Suspense>
        }
      />
      {/* Shift history import: a department's shifts from before it used this
          system, uploaded as a draft, reviewed, then committed. The review page
          is addressable so a long clean-up can be resumed from a bookmark. */}
      <Route
        path="/scheduling/admin/history-import"
        element={
          <Suspense fallback={null}>
            <ProtectedRoute requiredModule="scheduling" moduleLabel="Scheduling" requiredPermission="scheduling.manage">
              <SchedulingAdminLayout>
                <Suspense fallback={null}>
                  <ShiftHistoryImportPage />
                </Suspense>
              </SchedulingAdminLayout>
            </ProtectedRoute>
          </Suspense>
        }
      />
      <Route
        path="/scheduling/admin/history-import/:importId"
        element={
          <Suspense fallback={null}>
            <ProtectedRoute requiredModule="scheduling" moduleLabel="Scheduling" requiredPermission="scheduling.manage">
              <SchedulingAdminLayout>
                <Suspense fallback={null}>
                  <ShiftHistoryImportReviewPage />
                </Suspense>
              </SchedulingAdminLayout>
            </ProtectedRoute>
          </Suspense>
        }
      />
      <Route
        path="/scheduling/admin/signup-reviews"
        element={
          <Suspense fallback={null}>
            <ProtectedRoute requiredModule="scheduling" moduleLabel="Scheduling" requiredPermission="scheduling.manage">
              <SchedulingAdminLayout>
                <Suspense fallback={null}>
                  <SignupReviewsPage />
                </Suspense>
              </SchedulingAdminLayout>
            </ProtectedRoute>
          </Suspense>
        }
      />
      <Route
        path="/scheduling/admin/reports"
        element={
          <Suspense fallback={null}>
            {/* The grant every report on the page is read with, so nobody opens
                it to a refusal (SCH2-12). */}
            <ProtectedRoute requiredModule="scheduling" moduleLabel="Scheduling" requiredPermission="scheduling.report">
              <SchedulingAdminLayout>
                <Suspense fallback={null}>
                  <SchedulingAdminReportsPage />
                </Suspense>
              </SchedulingAdminLayout>
            </ProtectedRoute>
          </Suspense>
        }
      />
      <Route
        path="/scheduling/admin/platoons"
        element={
          <Suspense fallback={null}>
            <ProtectedRoute requiredModule="scheduling" moduleLabel="Scheduling" requiredPermission="scheduling.manage">
              <SchedulingAdminLayout>
                <Suspense fallback={null}>
                  <SchedulingPlatoonsPage />
                </Suspense>
              </SchedulingAdminLayout>
            </ProtectedRoute>
          </Suspense>
        }
      />
      {/* This page used to accept `training.view_all` / `training.manage` as
          well, on the grounds that it reads as a training-compliance view. It
          no longer does: nothing in the app ever linked a training officer to
          it, so the wider gate bought a page reachable only by typing its URL
          while making every gate above it wider to match. Scheduling
          administration is one grant. */}
      <Route
        path="/scheduling/admin/positions"
        element={
          <Suspense fallback={null}>
            <ProtectedRoute requiredModule="scheduling" moduleLabel="Scheduling" requiredPermission="scheduling.manage">
              <SchedulingAdminLayout>
                <Suspense fallback={null}>
                  <PositionRosterPage />
                </Suspense>
              </SchedulingAdminLayout>
            </ProtectedRoute>
          </Suspense>
        }
      />
      {/* Sections are routes, so the bare path names none. It forwards to the
          one its `?tab=` names, which is what keeps every link written against
          the older query-parameter contract landing somewhere real instead of
          on the "Page not found" screen. */}
      <Route
        path="/scheduling/admin/settings"
        element={
          <Suspense fallback={null}>
            <ProtectedRoute requiredModule="scheduling" moduleLabel="Scheduling" requiredPermission="scheduling.manage">
              <SchedulingSettingsRedirect />
            </ProtectedRoute>
          </Suspense>
        }
      />
      <Route
        path="/scheduling/admin/settings/general"
        element={
          <Suspense fallback={null}>
            <ProtectedRoute requiredModule="scheduling" moduleLabel="Scheduling" requiredPermission="scheduling.manage">
              <SchedulingAdminLayout>
                <Suspense fallback={null}>
                  <SchedulingSettingsPage section="general" />
                </Suspense>
              </SchedulingAdminLayout>
            </ProtectedRoute>
          </Suspense>
        }
      />
      <Route
        path="/scheduling/admin/settings/apparatus"
        element={
          <Suspense fallback={null}>
            <ProtectedRoute requiredModule="scheduling" moduleLabel="Scheduling" requiredPermission="scheduling.manage">
              <SchedulingAdminLayout>
                <Suspense fallback={null}>
                  <SchedulingSettingsPage section="apparatus" />
                </Suspense>
              </SchedulingAdminLayout>
            </ProtectedRoute>
          </Suspense>
        }
      />
      <Route
        path="/scheduling/admin/settings/platoons"
        element={
          <Suspense fallback={null}>
            <ProtectedRoute requiredModule="scheduling" moduleLabel="Scheduling" requiredPermission="scheduling.manage">
              <SchedulingAdminLayout>
                <Suspense fallback={null}>
                  <SchedulingSettingsPage section="platoons" />
                </Suspense>
              </SchedulingAdminLayout>
            </ProtectedRoute>
          </Suspense>
        }
      />
      <Route
        path="/scheduling/admin/settings/eligibility"
        element={
          <Suspense fallback={null}>
            <ProtectedRoute requiredModule="scheduling" moduleLabel="Scheduling" requiredPermission="scheduling.manage">
              <SchedulingAdminLayout>
                <Suspense fallback={null}>
                  <SchedulingSettingsPage section="eligibility" />
                </Suspense>
              </SchedulingAdminLayout>
            </ProtectedRoute>
          </Suspense>
        }
      />
      <Route
        path="/scheduling/admin/settings/notifications"
        element={
          <Suspense fallback={null}>
            <ProtectedRoute requiredModule="scheduling" moduleLabel="Scheduling" requiredPermission="scheduling.manage">
              <SchedulingAdminLayout>
                <Suspense fallback={null}>
                  <SchedulingSettingsPage section="notifications" />
                </Suspense>
              </SchedulingAdminLayout>
            </ProtectedRoute>
          </Suspense>
        }
      />
      <Route
        path="/scheduling/admin/settings/shift-reports"
        element={
          <Suspense fallback={null}>
            <ProtectedRoute requiredModule="scheduling" moduleLabel="Scheduling" requiredPermission="scheduling.manage">
              <SchedulingAdminLayout>
                <Suspense fallback={null}>
                  <SchedulingSettingsPage section="shift-reports" />
                </Suspense>
              </SchedulingAdminLayout>
            </ProtectedRoute>
          </Suspense>
        }
      />
      <Route
        path="/scheduling/admin/settings/outside-apparatus"
        element={
          <Suspense fallback={null}>
            <ProtectedRoute requiredModule="scheduling" moduleLabel="Scheduling" requiredPermission="scheduling.manage">
              <SchedulingAdminLayout>
                <Suspense fallback={null}>
                  <SchedulingSettingsPage section="outside-apparatus" />
                </Suspense>
              </SchedulingAdminLayout>
            </ProtectedRoute>
          </Suspense>
        }
      />
      <Route
        path="/scheduling/checkin"
        element={
          <ProtectedRoute requiredModule="scheduling" moduleLabel="Scheduling">
            <Suspense fallback={null}>
              <ShiftCheckInPage />
            </Suspense>
          </ProtectedRoute>
        }
      />
      <Route
        path="/scheduling/checkin/print"
        element={
          <ProtectedRoute requiredModule="scheduling" moduleLabel="Scheduling">
            <Suspense fallback={null}>
              <ShiftCheckInPrintPage />
            </Suspense>
          </ProtectedRoute>
        }
      />
      <Route
        path="/scheduling/shift-reports/print"
        element={
          <ProtectedRoute requiredModule="scheduling" moduleLabel="Scheduling">
            <Suspense fallback={null}>
              <ShiftReportPrintPage />
            </Suspense>
          </ProtectedRoute>
        }
      />
      {/* The server decides who may fill an evaluation out (the shift's officer
          or training.manage) and who may read one, so these gate on the module
          only, like the shift report's print page. */}
      <Route
        path="/scheduling/shift-reports/:shiftId/evaluations/:memberId/:scopeKey"
        element={
          <ProtectedRoute requiredModule="scheduling" moduleLabel="Scheduling">
            <Suspense fallback={null}>
              <ShiftEvaluationPage />
            </Suspense>
          </ProtectedRoute>
        }
      />
      {/* An outside preceptor's evaluation, entered by a training officer.
          The server requires training.manage. */}
      <Route
        path="/scheduling/outside-shifts/:entryId/evaluations/:scopeKey"
        element={
          <ProtectedRoute requiredModule="scheduling" moduleLabel="Scheduling">
            <Suspense fallback={null}>
              <ShiftEvaluationPage />
            </Suspense>
          </ProtectedRoute>
        }
      />
      <Route
        path="/scheduling/shift-evaluations/print"
        element={
          <ProtectedRoute requiredModule="scheduling" moduleLabel="Scheduling">
            <Suspense fallback={null}>
              <ShiftEvaluationPrintPage />
            </Suspense>
          </ProtectedRoute>
        }
      />
    </React.Fragment>
  );
};
