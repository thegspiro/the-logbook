import { Award, Contact, IdCard, KeyRound, User, Vote } from 'lucide-react';
import type { AdminHubCardTab } from '../components/admin/AdminHubCardTabs';

/** The sections of the officer's Edit Member page, in the order they are shown. */
export type MemberEditTab = 'personal' | 'contact' | 'membership' | 'staffing' | 'account' | 'voting';

const LABELS: Record<MemberEditTab, string> = {
  personal: 'Personal',
  contact: 'Contact',
  membership: 'Membership',
  staffing: 'Staffing',
  account: 'Account',
  voting: 'Voting',
};

export const tabLabel = (tab: MemberEditTab): string => LABELS[tab];

/** What this department uses and this officer may open. */
interface MemberEditTabsShown {
  idCards: boolean;
  directoryAccount: boolean;
  voting: boolean;
}

const listed = (parts: string[]): string =>
  parts.length < 2 ? parts.join('') : `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1] ?? ''}`;

export function memberEditTabs(shown: MemberEditTabsShown): AdminHubCardTab<MemberEditTab>[] {
  const account = [
    'account status',
    shown.idCards && 'ID cards',
    shown.directoryAccount && 'linked Google or Microsoft account',
  ].filter((part): part is string => Boolean(part));
  const tabs: Omit<AdminHubCardTab<MemberEditTab>, 'label'>[] = [
    { id: 'personal', icon: User, description: 'Name, preferred name, date of birth and personal email.' },
    {
      id: 'contact',
      icon: Contact,
      description: 'How to reach this member, where they live, and who to call in an emergency.',
    },
    {
      id: 'membership',
      icon: IdCard,
      description:
        'Number, rank, station, class and standing, years of service, earlier positions, and who they report to.',
    },
    {
      id: 'staffing',
      icon: Award,
      description:
        'Whether they are cleared to staff, and the qualifications that decide which seats they are offered.',
    },
    { id: 'account', icon: KeyRound, description: `The member's ${listed(account)}.` },
  ];
  if (shown.voting) {
    tabs.push({
      id: 'voting',
      icon: Vote,
      description: 'When this member can vote, and any override made for them.',
    });
  }
  return tabs.map((tab) => ({ ...tab, label: LABELS[tab.id] }));
}
