import React from 'react';
import { ChevronDown, ShieldAlert } from 'lucide-react';
import type { AdminMetric } from '../../types/adminHub';
import AdminStatLine from './AdminStatLine';
import { PHONE_METRIC_SLOTS } from './metricSlots';

/**
 * A hub's headline metrics on one line, ending in the attention count.
 *
 * With a queue to show, the count is a button that opens it: the queue is
 * ~150px and more on every page of the hub, and the badges on the tabs already
 * say where the work is. A count of zero draws nothing. On a phone only the
 * first two metrics show, which is what the settings screen promises when it
 * labels those slots "phone".
 */

interface AdminMetricsLineProps {
  metrics: AdminMetric[];
  /** Items in the hub's attention queue; 0 when it has none to open. */
  queueCount: number;
  queueOpen: boolean;
  onToggleQueue: () => void;
  /** Id of the queue the button opens. */
  queueId: string;
}

export const AdminMetricsLine: React.FC<AdminMetricsLineProps> = ({
  metrics,
  queueCount,
  queueOpen,
  onToggleQueue,
  queueId,
}) => {
  const attention = metrics.find((metric) => metric.fixed);
  const stats = metrics
    .filter((metric) => !metric.fixed)
    .map(({ key, label, value, context }, index) => ({
      key,
      label,
      value,
      context,
      hiddenOnPhone: index >= PHONE_METRIC_SLOTS,
    }));
  // A module that lists its own work in its page (Inventory) opens no queue
  // here, so its count is a number like the others.
  if (queueCount === 0 && attention && attention.value !== '0') {
    stats.push({ ...attention, hiddenOnPhone: false });
  }

  return (
    <AdminStatLine stats={stats}>
      {queueCount > 0 && (
        <button
          type="button"
          onClick={onToggleQueue}
          aria-expanded={queueOpen}
          aria-controls={queueOpen ? queueId : undefined}
          title={attention?.context}
          className="bg-theme-alert-danger-bg border-theme-alert-danger-border text-theme-alert-danger-title focus:ring-theme-focus-ring touch:min-h-11 inline-flex items-center gap-1.5 rounded-full border px-3 py-0.5 font-semibold focus:ring-2 focus:outline-hidden"
        >
          <ShieldAlert className="h-4 w-4 shrink-0" aria-hidden="true" />
          {queueCount} {queueCount === 1 ? 'needs' : 'need'} attention
          <ChevronDown
            className={`h-4 w-4 shrink-0 transition-transform ${queueOpen ? 'rotate-180' : ''}`}
            aria-hidden="true"
          />
        </button>
      )}
    </AdminStatLine>
  );
};

export default AdminMetricsLine;
