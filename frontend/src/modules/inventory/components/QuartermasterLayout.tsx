/**
 * The header the Quartermaster draws around each of its pages.
 *
 * Split out of Inventory Administration (owner decision, 2026-12-26): handing
 * gear out and taking it back is done at a counter with somebody waiting, and
 * it was filed two tabs deep in the pages about stock. The pages are their own
 * routes and kept their URLs, so the routes in `QUARTERMASTER_SHELL_PATHS`
 * wrap their element in this, inside their `ProtectedRoute`. Every one of
 * those routes requires `inventory.manage`, which is all this header needs.
 */

import React, { useMemo, useState } from 'react';
import { useLocation } from 'react-router';
import { RefreshCw, UserPlus } from 'lucide-react';
import { AdminHubFrame } from '../../../components/admin';
import type { AdminHubAction } from '../../../components/admin';
import { MemberPickerModal } from '../../../components/MemberPickerModal';
import { InventoryScanModal } from '../../../components/InventoryScanModal';
import { ReturnItemsModal } from '../../../components/ReturnItemsModal';
import { useAuthStore } from '../../../stores/authStore';
import { isStationPage } from '../../stations/stationPages';
import { INVENTORY_HUB_CARDS } from '../pages/inventoryHubCards';
import { quartermasterAreasFor, resolveInventoryAdminLocation } from '../pages/inventoryAdminAreas';
import { useQuartermasterData } from '../hooks/useQuartermasterData';
import { INVENTORY_ADMIN_AREA_ID_PREFIX, InventoryAdminNav } from './InventoryAdminNav';
import { QuartermasterShellContext } from './quartermasterShell';
import type { CounterMember, QuartermasterShell } from './quartermasterShell';

type CounterTask = 'handOut' | 'takeBack';

export const QuartermasterLayout: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const checkPermission = useAuthStore((s) => s.checkPermission);
  const stationAreas = useAuthStore((s) => s.user?.station?.areas);
  const { pathname, search } = useLocation();
  const data = useQuartermasterData({ enabled: true, withMembers: true, refreshKey: pathname });
  const { queues } = data;

  // Choosing a member first, and then the task for the member chosen.
  const [choosingFor, setChoosingFor] = useState<CounterTask | null>(null);
  const [serving, setServing] = useState<{
    task: CounterTask;
    member: CounterMember;
    recordId?: string | undefined;
  } | null>(null);

  const [completions, setCompletions] = useState(0);
  const handleComplete = () => {
    setCompletions((count) => count + 1);
    void data.reload();
  };

  const areas = useMemo(
    () =>
      quartermasterAreasFor(
        INVENTORY_HUB_CARDS.filter(
          (card) =>
            (!card.permission || checkPermission(card.permission)) &&
            (!stationAreas || isStationPage(stationAreas, card.path.split('?')[0] ?? ''))
        )
      ),
    [checkPermission, stationAreas]
  );
  const { areaId, destinationId } = resolveInventoryAdminLocation(pathname, search, areas);

  const attentionCounts: Record<string, number> = {
    requests: queues.requests.total,
    returns: queues.returns.total,
    checkouts: queues.overdueLoans.total,
    'write-offs': queues.writeOffs.total,
  };

  const shell: QuartermasterShell = {
    data,
    handOut: (member) => setServing({ task: 'handOut', member }),
    takeBack: (member, recordId) => setServing({ task: 'takeBack', member, recordId }),
    chooseTakeBack: () => setChoosingFor('takeBack'),
    completions,
  };

  // Every other page carries its own refresh for its own list.
  const actions: AdminHubAction[] =
    areaId === 'desk'
      ? [
          {
            key: 'refresh',
            label: 'Refresh the desk',
            icon: RefreshCw,
            busy: data.refreshing,
            onClick: () => void data.reload(),
          },
        ]
      : [];

  // A figure that did not load is a dash rather than a zero: "Overdue 0" is a
  // claim, and the Desk's banner says which source failed.
  const failed = new Set(data.failedSources);
  const figure = (value: number | undefined, unknown: boolean) => (data.loading ? undefined : unknown ? '–' : value);
  const queueFailed = data.failedSources.some((source) => source !== 'members');

  return (
    <QuartermasterShellContext.Provider value={shell}>
      <AdminHubFrame
        moduleKey="inventory"
        summary={false}
        title="Quartermaster"
        // Administration alone: the pages' addresses still sit under Inventory
        // Administration's, and a trail read from them would file this under it.
        breadcrumbs={[]}
        description="Hand out gear, take it back, and answer what members have asked for"
        stats={[
          // Current members, as Member Gear and the hub's issued tile count it. A
          // departed member's gear is in the clearance queue instead.
          { key: 'out', label: 'Out to current members', value: figure(data.itemsOut, failed.has('members')) },
          {
            key: 'overdue',
            label: 'Overdue',
            value: figure(queues.overdueLoans.total, failed.has('temporary loans')),
          },
          {
            key: 'waiting',
            label: 'Waiting for you',
            value: figure(data.waiting, queueFailed),
            hiddenOnPhone: true,
          },
        ]}
        actions={actions}
        primaryAction={{
          key: 'hand-out',
          label: 'Hand Out Gear',
          icon: UserPlus,
          onClick: () => setChoosingFor('handOut'),
        }}
        nav={
          <InventoryAdminNav
            label="Quartermaster areas"
            areas={areas}
            activeAreaId={areaId}
            activeDestinationId={destinationId}
            selectedAreaId={areaId}
            // Every tab opens on a page of its own, so there is no choice to
            // hold apart from the URL.
            onSelectArea={() => undefined}
            attentionCounts={attentionCounts}
          />
        }
        showAttentionQueue={false}
      >
        <div
          id={`${INVENTORY_ADMIN_AREA_ID_PREFIX}-panel-${areaId}`}
          role="tabpanel"
          aria-labelledby={`${INVENTORY_ADMIN_AREA_ID_PREFIX}-tab-${areaId}-label`}
          // The frame centres its header in a 7xl column and not its body.
          className="mx-auto max-w-7xl"
        >
          {children}
        </div>

        <MemberPickerModal
          isOpen={choosingFor !== null}
          onClose={() => setChoosingFor(null)}
          title={choosingFor === 'takeBack' ? 'Take Back Gear: Select a Member' : 'Hand Out Gear: Select a Member'}
          onSelect={(member) => {
            if (choosingFor) setServing({ task: choosingFor, member });
            setChoosingFor(null);
          }}
        />
        <InventoryScanModal
          isOpen={serving?.task === 'handOut'}
          onClose={() => setServing(null)}
          mode="distribute"
          userId={serving?.member.userId ?? ''}
          memberName={serving?.member.memberName ?? ''}
          onComplete={handleComplete}
        />
        <ReturnItemsModal
          isOpen={serving?.task === 'takeBack'}
          onClose={() => setServing(null)}
          selectedRecordId={serving?.recordId}
          userId={serving?.member.userId ?? ''}
          memberName={serving?.member.memberName ?? ''}
          onComplete={handleComplete}
        />
      </AdminHubFrame>
    </QuartermasterShellContext.Provider>
  );
};

export default QuartermasterLayout;
