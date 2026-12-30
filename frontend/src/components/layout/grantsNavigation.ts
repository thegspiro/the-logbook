/**
 * The Grants & Fundraising pages both navigations list, in the Administration
 * section: only officers who run fundraising open them (owner decision,
 * 2026-12-30). One list so the side and top navigation cannot drift apart.
 *
 * `fullLabel` is for the top navigation, whose Administration menu is one flat
 * list: "Dashboard" or "Reports" there would not say whose.
 */
export const GRANTS_NAV_ITEMS: ReadonlyArray<{ label: string; fullLabel: string; path: string }> = [
  { label: 'Dashboard', fullLabel: 'Grants & Fundraising', path: '/grants' },
  { label: 'Opportunities', fullLabel: 'Grant Opportunities', path: '/grants/opportunities' },
  { label: 'Applications', fullLabel: 'Grant Applications', path: '/grants/applications' },
  { label: 'Campaigns', fullLabel: 'Fundraising Campaigns', path: '/grants/campaigns' },
  { label: 'Donors', fullLabel: 'Donors', path: '/grants/donors' },
  { label: 'Donations', fullLabel: 'Donations', path: '/grants/donations' },
  { label: 'Pledges', fullLabel: 'Pledges', path: '/grants/pledges' },
  { label: 'Events', fullLabel: 'Fundraising Events', path: '/grants/events' },
  { label: 'Zeffy', fullLabel: 'Zeffy', path: '/grants/zeffy' },
  { label: 'Reports', fullLabel: 'Grants Reports', path: '/grants/reports' },
];
