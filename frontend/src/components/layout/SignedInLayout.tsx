import React, { Suspense } from 'react';
import { useAuthStore } from '../../stores/authStore';
import { lazyWithRetry } from '../../utils/lazyWithRetry';
import { AppLayout } from './AppLayout';

const StationLayout = lazyWithRetry(() =>
  import('../../modules/stations/components/StationLayout').then((m) => ({ default: m.StationLayout }))
);

/** The shell around every signed-in page: a shared station gets its own. */
export const SignedInLayout: React.FC = () => {
  const station = useAuthStore((s) => s.user?.station);
  if (!station) return <AppLayout />;
  return (
    <Suspense fallback={null}>
      <StationLayout station={station} />
    </Suspense>
  );
};
