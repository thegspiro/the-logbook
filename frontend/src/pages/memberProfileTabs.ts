import { Clock, GraduationCap, IdCard, LayoutDashboard, Package, Vote } from 'lucide-react';
import type { AdminHubCardTab } from '../components/admin/AdminHubCardTabs';

/** The sections of a member's profile, in the order they are shown. */
export type MemberProfileTab = 'overview' | 'training' | 'hours' | 'equipment' | 'membership' | 'voting';

/** Which sections have something in them for this viewer. The overview always does. */
export type MemberProfileTabsShown = Record<Exclude<MemberProfileTab, 'overview'>, boolean>;

const TABS: AdminHubCardTab<MemberProfileTab>[] = [
  {
    id: 'overview',
    label: 'Overview',
    icon: LayoutDashboard,
    description: 'What needs attention, how to reach this member, and where they stand.',
  },
  {
    id: 'training',
    label: 'Training',
    icon: GraduationCap,
    description: 'Compliance, certifications, recent training and qualifications.',
  },
  {
    id: 'hours',
    label: 'Shifts and hours',
    icon: Clock,
    description: 'Shifts and calls, administrative hours and event attendance.',
  },
  { id: 'equipment', label: 'Equipment', icon: Package, description: 'Everything this member has signed for.' },
  {
    id: 'membership',
    label: 'Membership',
    icon: IdCard,
    description: 'Account status, length of service, who they report to, and their cards and accounts.',
  },
  { id: 'voting', label: 'Voting', icon: Vote, description: 'When this member can vote, and why.' },
];

/**
 * The tabs this viewer gets. A section with nothing in it for them is left
 * out, so a colleague reading a directory card has the overview alone.
 */
export const memberProfileTabs = (shown: MemberProfileTabsShown): AdminHubCardTab<MemberProfileTab>[] =>
  TABS.filter((tab) => tab.id === 'overview' || shown[tab.id]);
