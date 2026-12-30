import { AlertTriangle, CalendarX, ClipboardList, Network, Vote } from 'lucide-react';
import type { SectionNavItem } from './sectionNavigation';
import type { AttendanceWaiverAttention } from '../../types/attendanceWaiver';

/**
 * The Governance destinations, in one list for the side navigation, the top
 * navigation and the section strip every Governance page draws at its top.
 * See `SectionNavItem` for the rule every gate here must keep.
 *
 * The org chart is behind no module flag: it is the one governance screen
 * written for the general membership, so the group is unconditional rather
 * than following elections or minutes. Legal Documents is an officer's page and
 * is listed under Administration (owner decision, 2026-12-30).
 *
 * Waiver Requests (business meetings) is offered with the minutes module, to
 * the members who decide meeting waiver requests, which the server answers
 * (`meetingWaivers`, from `useWaiverAttention`): most decide by holding a
 * chosen position or an office, not a permission the menu could check. Its
 * route has no permission gate; the count is the requests waiting on them now.
 */
export function governanceNavItems(
  isModuleOn: (module: string) => boolean,
  meetingWaivers?: AttendanceWaiverAttention | null
): SectionNavItem[] {
  return [
    { label: 'Org Chart', path: '/governance/org-chart', icon: Network },
    ...(isModuleOn('elections') ? [{ label: 'Elections', path: '/elections', icon: Vote }] : []),
    ...(isModuleOn('minutes')
      ? [
          { label: 'Minutes', path: '/minutes', icon: ClipboardList },
          { label: 'Action Items', path: '/action-items', icon: AlertTriangle },
          ...(meetingWaivers?.decides
            ? [
                {
                  label: 'Waiver Requests',
                  path: '/meetings/waiver-requests',
                  icon: CalendarX,
                  count: meetingWaivers.pending,
                  countLabel: 'waiting on you',
                },
              ]
            : []),
        ]
      : []),
  ];
}
