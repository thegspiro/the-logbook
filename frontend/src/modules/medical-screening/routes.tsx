/**
 * Medical Screening Module Routes
 */

import { Route } from 'react-router';
import { ProtectedRoute } from '../../components/ProtectedRoute';
import { lazyWithRetry } from '../../utils/lazyWithRetry';

const MedicalScreeningPage = lazyWithRetry(() =>
  import('./pages/MedicalScreeningPage').then((m) => ({ default: m.MedicalScreeningPage }))
);
const PhysicalsInfoPage = lazyWithRetry(() =>
  import('./pages/PhysicalsInfoPage').then((m) => ({ default: m.PhysicalsInfoPage }))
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
