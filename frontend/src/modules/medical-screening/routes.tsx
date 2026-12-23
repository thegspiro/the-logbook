/**
 * Medical Screening Module Routes
 */

import { Suspense } from 'react';
import { Route } from 'react-router';
import { ProtectedRoute } from '../../components/ProtectedRoute';
import { lazyWithRetry } from '../../utils/lazyWithRetry';

const MedicalScreeningPage = lazyWithRetry(() =>
  import('./pages/MedicalScreeningPage').then((m) => ({ default: m.MedicalScreeningPage }))
);
const FirstAnnualApprovalsPage = lazyWithRetry(() =>
  import('./pages/FirstAnnualApprovalsPage').then((m) => ({ default: m.FirstAnnualApprovalsPage }))
);
const PhysicalsInfoPage = lazyWithRetry(() =>
  import('./pages/PhysicalsInfoPage').then((m) => ({ default: m.PhysicalsInfoPage }))
);

const ApplicantPhysicalsPage = lazyWithRetry(() =>
  import('./pages/ApplicantPhysicalsPage').then((m) => ({ default: m.ApplicantPhysicalsPage }))
);

export function getMedicalScreeningRoutes() {
  return (
    <>
      <Route
        path="/medical-screening"
        element={
          <ProtectedRoute
            requiredPermission="medical_screening.view"
            requiredModule="medical_screening"
            moduleLabel="Medical Screening"
          >
            <MedicalScreeningPage />
          </ProtectedRoute>
        }
      />
      <Route
        path="/medical-screening/first-annuals"
        element={
          <ProtectedRoute
            requiredPermission="medical_screening.approve_gap"
            requiredModule="medical_screening"
            moduleLabel="Medical Screening"
          >
            <FirstAnnualApprovalsPage />
          </ProtectedRoute>
        }
      />
      {/* Every member: the page describes department policy, not anyone's
          screening, and the scheduled-screening email links here. */}
      <Route
        path="/medical-screening/info"
        element={
          <ProtectedRoute requiredModule="medical_screening" moduleLabel="Medical Screening">
            <PhysicalsInfoPage />
          </ProtectedRoute>
        }
      />
    </>
  );
}

/**
 * Public routes (no auth). Rendered OUTSIDE the ProtectedRoute/AppLayout
 * wrapper: an applicant has no account, and the link's token is the credential.
 */
export function getMedicalScreeningPublicRoutes() {
  return (
    <Route
      path="/physicals/:token"
      element={
        <Suspense fallback={null}>
          <ApplicantPhysicalsPage />
        </Suspense>
      }
    />
  );
}
