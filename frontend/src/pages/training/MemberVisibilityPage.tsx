/**
 * Member Visibility on a page of its own, for someone who may change what
 * members see of their training (`training.configure`, as a Membership
 * Coordinator holds) but cannot open Training Administration
 * (`training.manage`). A training manager is sent to the hub's destination,
 * so the settings have one place there.
 */

import React from 'react';
import { Navigate } from 'react-router';
import { AdminPageHeader } from '../../components/admin/AdminPageHeader';
import { MEMBER_VISIBILITY_HREF } from '../../components/training/trainingAdminAreas';
import { useAuthStore } from '../../stores/authStore';
import MemberVisibilitySettingsPanel from './MemberVisibilitySettingsPanel';

const MemberVisibilityPage: React.FC = () => {
  const canOpenHub = useAuthStore((state) => state.checkPermission('training.manage'));
  if (canOpenHub) return <Navigate to={MEMBER_VISIBILITY_HREF} replace />;

  return (
    <div className="mx-auto max-w-7xl px-4 py-8 sm:px-6 lg:px-8">
      <AdminPageHeader
        title="Training Visibility"
        description="What members can see of their own training on My Training"
        breadcrumbs={[]}
      />
      <MemberVisibilitySettingsPanel />
    </div>
  );
};

export default MemberVisibilityPage;
