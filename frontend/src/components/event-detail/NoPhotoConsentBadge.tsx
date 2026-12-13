/**
 * "Do not publish photos" on an outreach event whose close-out recorded photos
 * taken without the host's consent (owner decision, 2026-12-12).
 *
 * A warning, not a block: whoever handles the department's photos sees it on
 * the event and in the outreach report, which is where photos get picked out
 * for a newsletter or a post. Nothing in the app publishes photos, so there is
 * nothing to stop.
 */

import React from 'react';
import { CameraOff } from 'lucide-react';

const NoPhotoConsentBadge: React.FC = () => (
  <span
    className="bg-theme-alert-warning-bg inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-medium text-amber-800 dark:text-amber-300"
    title="Photos were taken here without the host's consent"
  >
    <CameraOff className="h-3 w-3" aria-hidden="true" />
    Do not publish photos
  </span>
);

export default NoPhotoConsentBadge;
