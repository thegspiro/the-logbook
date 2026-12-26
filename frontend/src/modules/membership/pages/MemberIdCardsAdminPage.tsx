/**
 * Member ID Cards — the department-wide view of NFC ID cards.
 *
 * Issuing one card still happens on a member's profile; this page is for the
 * work across the whole roster: finding a card, changing many at once, seeing
 * who has no card and which cards a leaver still holds, and answering "why
 * didn't my card work" from the tap log.
 *
 * URL: /members/admin/id-cards. Requires `members.manage_id_cards` alone — not
 * `members.manage` — so a card clerk who does not edit the roster can reach it
 * directly; the Members hub links here for those who do. The organization must
 * have the NFC ID Cards integration on; every endpoint refuses while it is
 * off, so the page says so rather than showing a wall of errors.
 */

import React, { useCallback, useState } from 'react';
import { useSearchParams } from 'react-router';
import { History, Nfc, Settings, Users } from 'lucide-react';
import AdminPageHeader from '../../../components/admin/AdminPageHeader';
import AdminPageTabs from '../../../components/admin/AdminPageTabs';
import type { AdminHubCardTab } from '../../../components/admin/AdminHubCardTabs';
import { adminTabPanelProps } from '../../../components/admin/adminTabPanel';
import { EmptyState } from '../../../components/ux/EmptyState';
import { useConnectedIntegrations } from '../../../hooks/useConnectedIntegrations';
import { NFC_ID_CARDS_INTEGRATION } from '../constants/idCards';
import { CardRosterTab } from '../components/idCardsAdmin/CardRosterTab';
import { CoverageTab } from '../components/idCardsAdmin/CoverageTab';
import { TapLogTab, type TapLogScope } from '../components/idCardsAdmin/TapLogTab';
import { IdCardSettingsTab } from '../components/idCardsAdmin/IdCardSettingsTab';
import type { NfcCard } from '../types/idCard';

type Tab = 'cards' | 'coverage' | 'taps' | 'settings';

const TABS: AdminHubCardTab<Tab>[] = [
  { id: 'cards', label: 'Cards', description: 'Every card issued, to find, change or turn off', icon: Nfc },
  {
    id: 'coverage',
    label: 'Coverage',
    description: 'Members with no card, and cards that former members still hold',
    icon: Users,
  },
  { id: 'taps', label: 'Tap log', description: 'Every tap, and why a card was refused', icon: History },
  { id: 'settings', label: 'Settings', description: 'How ID cards work for the department', icon: Settings },
];

const isTab = (value: string | null): value is Tab => TABS.some((tab) => tab.id === value);

const MemberIdCardsAdminPage: React.FC = () => {
  const { isConnected, loading: integrationsLoading } = useConnectedIntegrations();
  const cardsEnabled = isConnected(NFC_ID_CARDS_INTEGRATION);
  const [searchParams, setSearchParams] = useSearchParams();
  const requested = searchParams.get('tab');
  const active: Tab = isTab(requested) ? requested : 'cards';

  const [tapScope, setTapScope] = useState<TapLogScope | null>(null);
  // Bumped when one tab changes cards, so the others reload rather than show
  // a status the change just made stale.
  const [refreshToken, setRefreshToken] = useState(0);
  const bump = useCallback(() => setRefreshToken((t) => t + 1), []);

  const selectTab = useCallback((tab: Tab) => setSearchParams(tab === 'cards' ? {} : { tab }), [setSearchParams]);

  const showTapsFor = useCallback(
    (card: NfcCard) => {
      setTapScope({
        tagId: card.id,
        label: `${card.memberName || 'Unknown member'} · …${card.uidPreview}`,
      });
      selectTab('taps');
    },
    [selectTab]
  );

  const header = (
    <AdminPageHeader
      title="ID Cards"
      description="Every NFC ID card in the department, who is missing one, and every tap."
      underHub="/members/admin"
      className="mb-3"
    />
  );

  if (!integrationsLoading && !cardsEnabled) {
    return (
      <div className="mx-auto max-w-6xl space-y-6 p-4 sm:p-6">
        {header}
        <div className="card p-4 sm:p-6">
          <EmptyState
            compact
            icon={Nfc}
            title="NFC ID cards are turned off"
            description="An administrator can turn them on under Administration → Integrations. Until then no card can be issued or read."
          />
        </div>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-6xl space-y-6 p-4 sm:p-6">
      {header}

      <AdminPageTabs<Tab>
        tabs={TABS}
        activeTab={active}
        onTabChange={selectTab}
        label="ID card areas"
        idPrefix="id-cards"
      />

      <div {...adminTabPanelProps('id-cards', active)}>
        {!integrationsLoading && (
          <>
            {active === 'cards' && (
              <CardRosterTab onShowTaps={showTapsFor} refreshToken={refreshToken} onChanged={bump} />
            )}
            {active === 'coverage' && <CoverageTab refreshToken={refreshToken} onChanged={bump} />}
            {active === 'taps' && <TapLogTab scope={tapScope} onClearScope={() => setTapScope(null)} />}
            {active === 'settings' && <IdCardSettingsTab />}
          </>
        )}
      </div>
    </div>
  );
};

export default MemberIdCardsAdminPage;
