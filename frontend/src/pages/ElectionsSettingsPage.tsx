/**
 * Elections Settings Page
 *
 * Centralised configuration for voter eligibility, proxy voting, optional
 * election features, test ballots, and security posture.
 * Requires `elections.manage` permission.
 *
 * Voter Eligibility holds the department's defaults: one set for regular
 * business meetings and, optionally, one each for the annual meeting, a
 * bylaws amendment and a special meeting (a kind without its own uses the
 * regular set). Each has a reader: the election-wide rules and position voter types are copied
 * onto an election when it is created (backend `create_election`, choosing
 * the set by the election's kind of vote), and the ballot-item defaults seed
 * new items in the ballot builder. Nothing here changes an election that
 * already exists.
 *
 * Defaults are the values the create-election form starts from (ELEC2-9).
 * Only that form reads them: an election created straight through the API
 * still takes the schema's own defaults.
 */

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router';
import { Link } from 'react-router';
import {
  Loader2,
  Settings as SettingsIcon,
  UserCheck,
  ToggleRight,
  Send,
  ShieldCheck,
  SlidersHorizontal,
  Vote,
} from 'lucide-react';
import toast from 'react-hot-toast';
import { electionService } from '../services/api';
import type { ElectionSettings, ElectionListItem, EligibilityDefaults } from '../types/election';
import { MeetingKind } from '../constants/enums';
import {
  DEFAULT_ELIGIBILITY,
  MEETING_KIND_LABELS,
  MEETING_KINDS,
  OWN_DEFAULTS_FIELD,
  meetingTypesPhrase,
  type OwnDefaultsKind,
} from '../modules/elections/eligibilityRules';
import { EligibilityDefaultsEditor } from '../modules/elections/components/EligibilityDefaultsEditor';
import { useConfirm } from '../contexts/ConfirmContext';
import { getErrorMessage } from '../utils/errorHandling';
import { SettingsLayout, type SettingsSection } from '../components/settings/SettingsLayout';
import SettingsPanelHead from '../components/settings/SettingsPanelHead';
import { GovernancePageHeader } from '../components/governance/GovernancePageHeader';
import { ElectionsAreaNav } from '../modules/elections/components/ElectionsAreaNav';
import { SettingsToggle as Toggle } from '../components/settings/SettingsToggle';
import { useSettingsAutosave } from '../hooks/useSettingsAutosave';
import { ElectionDefaultsSection } from '../modules/elections/components/ElectionDefaultsSection';

type SectionKey = 'proxy' | 'eligibility' | 'features' | 'defaults' | 'test' | 'security';

const SECTIONS: SettingsSection<SectionKey>[] = [
  { key: 'proxy', label: 'Proxy Voting', icon: UserCheck, description: 'Voting on behalf of an absent member' },
  { key: 'eligibility', label: 'Voter Eligibility', icon: Vote, description: 'Who may vote, by default' },
  { key: 'features', label: 'Features', icon: ToggleRight, description: 'Optional election workflows' },
  { key: 'defaults', label: 'Defaults', icon: SlidersHorizontal, description: 'Where a new election starts' },
  { key: 'test', label: 'Test Ballot', icon: Send, description: 'Preview the voting experience' },
  { key: 'security', label: 'Security', icon: ShieldCheck, description: 'Integrity guarantees in force' },
];

const isSectionKey = (value: string | null): value is SectionKey =>
  value !== null && SECTIONS.some((section) => section.key === value);

/** The section a bare /elections/settings opens on, and so carries no ?tab=. */
const DEFAULT_SECTION: SectionKey = 'proxy';

/** How the section speaks of each kind that may carry rules of its own. */
const OWN_RULES_WORDING: Record<
  OwnDefaultsKind,
  { toggle: string; description: string; uses: string; at: string; own: string; elections: string; discard: string }
> = {
  [MeetingKind.ANNUAL]: {
    toggle: 'Use different rules at the annual meeting',
    description:
      'Elections held at the annual meeting — usually officer elections — can carry stricter or different rules. They start as a copy of the regular-meeting rules.',
    uses: 'The annual meeting uses the regular business meeting rules.',
    at: 'at the annual meeting',
    own: "annual meeting's own rules",
    elections: 'annual-meeting elections',
    discard: 'Discard annual rules',
  },
  [MeetingKind.BYLAWS]: {
    toggle: 'Use different rules for bylaws amendments',
    description:
      'A vote on amending the bylaws can follow the rules the bylaws set for it. They start as a copy of the regular-meeting rules.',
    uses: 'Bylaws amendments use the regular business meeting rules.',
    at: 'for bylaws amendments',
    own: "bylaws amendments' own rules",
    elections: 'bylaws-amendment votes',
    discard: 'Discard bylaws rules',
  },
  [MeetingKind.SPECIAL]: {
    toggle: 'Use different rules at special meetings',
    description:
      'Elections held at a special meeting can carry their own rules. They start as a copy of the regular-meeting rules.',
    uses: 'Special meetings use the regular business meeting rules.',
    at: 'at special meetings',
    own: "special meetings' own rules",
    elections: 'special-meeting elections',
    discard: 'Discard special-meeting rules',
  },
};

const inputClass = 'form-input';
const selectClass = inputClass;
const labelClass = 'form-label';

// Mirrors `ElectionSettingsUpdate.max_proxies_per_person` (ge=1, le=10). The
// API answers 422 outside this range, so the box never sends a value the
// server would refuse.
const MAX_PROXIES_MIN = 1;
const MAX_PROXIES_MAX = 10;

const parseMaxProxies = (raw: string): number | null => {
  if (!/^\d+$/.test(raw.trim())) return null;
  const value = Number(raw);
  return value >= MAX_PROXIES_MIN && value <= MAX_PROXIES_MAX ? value : null;
};

interface ToggleRowProps {
  /** The switch's accessible name, also rendered as the row's visible title. */
  label: string;
  description?: string;
  checked: boolean;
  onChange: (next: boolean) => void;
}

/**
 * A switch with its name printed beside it. The switches here used to carry
 * their whole description in `aria-label` only, so a sighted member saw five
 * bare toggles with nothing to say which was which (workflow review W50-46).
 */
const ToggleRow: React.FC<ToggleRowProps> = ({ label, description, checked, onChange }) => (
  <div className="flex items-center justify-between gap-4">
    <div>
      <p className="text-theme-text-primary text-sm font-medium">{label}</p>
      {description && <p className="text-theme-text-muted text-xs">{description}</p>}
    </div>
    <Toggle checked={checked} onChange={onChange} label={label} />
  </div>
);

export const ElectionsSettingsPage: React.FC = () => {
  const [searchParams, setSearchParams] = useSearchParams();
  const [loading, setLoading] = useState(true);
  // Every control below writes the whole settings object, so showing built-in
  // values after a failed load would overwrite the department's own.
  const [loadError, setLoadError] = useState<string | null>(null);
  const [settings, setSettings] = useState<ElectionSettings>({});
  const [elections, setElections] = useState<ElectionListItem[]>([]);
  const [selectedTestElection, setSelectedTestElection] = useState('');
  const { saveState, save, saveDebounced, retry } = useSettingsAutosave();
  const [sendingTest, setSendingTest] = useState(false);
  /**
   * What the member has typed into "Max Proxies Per Person" while it is not a
   * whole number from 1 to 10, or `null` when the box shows the saved value.
   * `parseInt(...) || 1` used to turn a cleared box back into "1" before the
   * second digit could be typed, so "11" came out as "111", and the value was
   * then written whatever the range said (workflow review W50-49). A draft
   * stays in the box and nothing is sent until it is valid.
   */
  const [maxProxiesDraft, setMaxProxiesDraft] = useState<string | null>(null);
  /** Which set of eligibility defaults the section is showing. */
  const [eligibilityKind, setEligibilityKind] = useState<MeetingKind>(MeetingKind.REGULAR);
  const { confirm } = useConfirm();

  const loadData = useCallback(async () => {
    try {
      setLoading(true);
      setLoadError(null);
      const [settingsData, electionsData] = await Promise.all([
        electionService.getSettings(),
        electionService.getElections('draft'),
      ]);
      setSettings(settingsData);
      // The savers read this ref, so the loaded values have to land in both.
      settingsRef.current = settingsData;
      setElections(electionsData);
    } catch (err: unknown) {
      setLoadError(getErrorMessage(err, 'Failed to load settings'));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const handleSendTestBallot = async () => {
    // The button is disabled until a draft is chosen and says so beneath it
    // (W50-77), so this is only a guard: the toast it once raised was never
    // reachable.
    if (!selectedTestElection) return;
    try {
      setSendingTest(true);
      const result = await electionService.sendTestBallot(selectedTestElection);
      if (result.success) {
        toast.success(result.message);
      } else {
        toast.error(result.message);
      }
    } catch (err: unknown) {
      toast.error(getErrorMessage(err, 'Failed to send test ballot'));
    } finally {
      setSendingTest(false);
    }
  };

  // Every control writes on change; the header pill carries the outcome. The
  // page previously held one Save button at the top-right for five screens'
  // worth of fields, so a member who changed a value near the bottom had no
  // indication that anything still needed saving.
  /**
   * Mirrors `settings` so a write sends the object as it stands when the
   * request goes out. These writes send the whole settings object, so a
   * debounced save closing over its scheduled snapshot would undo any switch
   * flipped while it was pending.
   */
  const settingsRef = useRef<ElectionSettings>(settings);

  const updateField = <K extends keyof ElectionSettings>(
    key: K,
    value: ElectionSettings[K],
    options: { immediate?: boolean } = {}
  ) => updateFields({ [key]: value }, options);

  function updateFields(patch: Partial<ElectionSettings>, { immediate = true }: { immediate?: boolean } = {}) {
    const next = { ...settingsRef.current, ...patch };
    settingsRef.current = next;
    setSettings(next);
    const write = () => electionService.updateSettings(settingsRef.current);
    if (immediate) {
      void save(write, { key: 'election-settings', errorMessage: 'Failed to save settings' });
    } else {
      saveDebounced('election-settings', write, { errorMessage: 'Failed to save settings' });
    }
  }

  const activeSection: SectionKey = isSectionKey(searchParams.get('tab'))
    ? (searchParams.get('tab') as SectionKey)
    : DEFAULT_SECTION;

  const switchSection = (key: SectionKey) => {
    setSearchParams(key === DEFAULT_SECTION ? {} : { tab: key }, { replace: true });
  };

  const eligibility: EligibilityDefaults = settings.eligibility ?? DEFAULT_ELIGIBILITY;

  // Debounced: the rule editor reports each valid keystroke, and the
  // position names are typed. One write lands once the typing stops.
  const updateEligibility = (kind: MeetingKind, next: EligibilityDefaults) => {
    updateField(kind === MeetingKind.REGULAR ? 'eligibility' : OWN_DEFAULTS_FIELD[kind], next, { immediate: false });
  };

  const setOwnRules = async (kind: OwnDefaultsKind, own: boolean) => {
    const field = OWN_DEFAULTS_FIELD[kind];
    if (own) {
      // Starts as a copy, so only what differs for this kind needs changing.
      updateField(field, structuredClone(settingsRef.current.eligibility ?? DEFAULT_ELIGIBILITY));
      return;
    }
    const wording = OWN_RULES_WORDING[kind];
    const discard = await confirm({
      title: `Use the regular rules ${wording.at}?`,
      message: `The ${wording.own} will be discarded, and ${wording.elections} created from now on will copy the regular-meeting rules. Elections that already exist keep the rules they have.`,
      confirmLabel: wording.discard,
      cancelLabel: 'Keep them',
      variant: 'warning',
    });
    if (discard) updateField(field, null);
  };

  const renderContent = () => {
    if (loading) {
      return (
        <div className="flex items-center justify-center py-20" role="status" aria-live="polite">
          <Loader2 className="text-theme-text-muted h-8 w-8 animate-spin" />
        </div>
      );
    }

    if (loadError) {
      return (
        <div className="alert-danger flex flex-wrap items-center gap-2" role="alert">
          <p className="text-theme-alert-danger-text flex-1 text-sm">
            We couldn&apos;t load the election settings, so they cannot be changed yet. {loadError}
          </p>
          <button type="button" onClick={() => void loadData()} className="btn-secondary btn-sm">
            Try again
          </button>
        </div>
      );
    }

    switch (activeSection) {
      case 'eligibility': {
        const tierRules = settings.tier_voting_rules ?? [];
        const voterRows = settings.voter_rows ?? [];
        const kindsWithOwnRules = MEETING_KINDS.filter(
          (kind): kind is OwnDefaultsKind => kind !== MeetingKind.REGULAR && Boolean(settings[OWN_DEFAULTS_FIELD[kind]])
        );
        const ownEligibility =
          eligibilityKind === MeetingKind.REGULAR ? null : (settings[OWN_DEFAULTS_FIELD[eligibilityKind]] ?? null);
        // Tier voting rules apply only beside version 1 rules; version 2 rows replace them.
        const showTierRules = [eligibility, ownEligibility].some((set) => set && set.rules.version !== 2);
        return (
          <div className="space-y-8">
            <div>
              <SettingsPanelHead
                title="Voter Eligibility"
                description="The department's default rules for who may vote. They are copied onto each election when it is created, where they can still be changed until voting opens. Changing them here does not change an election that already exists."
              />
              <p className="text-theme-text-muted text-sm">
                A secretary&apos;s voter override on an election still lets a member vote who fails these rules.
              </p>
            </div>

            <div role="group" aria-label="Which meetings these rules are for" className="flex flex-wrap gap-2">
              {MEETING_KINDS.map((kind) => (
                <button
                  key={kind}
                  type="button"
                  aria-pressed={eligibilityKind === kind}
                  onClick={() => setEligibilityKind(kind)}
                  className={
                    eligibilityKind === kind
                      ? 'btn-primary rounded-md px-3 py-2 text-sm'
                      : 'btn-secondary rounded-md px-3 py-2 text-sm'
                  }
                >
                  {MEETING_KIND_LABELS[kind]}
                </button>
              ))}
            </div>

            {eligibilityKind === MeetingKind.REGULAR ? (
              <div className="space-y-2">
                <p className="text-theme-text-muted text-sm">
                  Used by every election held at a regular business meeting
                  {kindsWithOwnRules.length === MEETING_KINDS.length - 1
                    ? '.'
                    : ', and by every other kind of vote until it is given rules of its own.'}
                </p>
                <EligibilityDefaultsEditor
                  key="regular"
                  idPrefix="regular-eligibility"
                  value={eligibility}
                  voterRows={voterRows}
                  onChange={(next) => updateEligibility(MeetingKind.REGULAR, next)}
                />
              </div>
            ) : (
              <div className="space-y-6">
                <ToggleRow
                  checked={ownEligibility !== null}
                  onChange={(next) => void setOwnRules(eligibilityKind, next)}
                  label={OWN_RULES_WORDING[eligibilityKind].toggle}
                  description={OWN_RULES_WORDING[eligibilityKind].description}
                />
                {ownEligibility ? (
                  <EligibilityDefaultsEditor
                    key={eligibilityKind}
                    idPrefix={`${eligibilityKind}-eligibility`}
                    value={ownEligibility}
                    voterRows={voterRows}
                    onChange={(next) => updateEligibility(eligibilityKind, next)}
                  />
                ) : (
                  <p className="text-theme-text-secondary text-sm">{OWN_RULES_WORDING[eligibilityKind].uses}</p>
                )}
              </div>
            )}

            {showTierRules && (
              <section aria-labelledby="eligibility-tiers-heading" className="space-y-3">
                <div>
                  <h3 id="eligibility-tiers-heading" className="text-theme-text-primary text-base font-semibold">
                    Membership tier rules
                  </h3>
                  <p className="text-theme-text-muted text-sm">
                    Each membership tier carries its own voting rules, which apply at every meeting alongside the rules
                    above. They are changed in{' '}
                    <Link to="/members/admin/settings/tiers" className="text-theme-text-primary font-medium underline">
                      membership tier settings
                    </Link>
                    .
                  </p>
                </div>
                {tierRules.length === 0 ? (
                  <p className="text-theme-text-secondary text-sm">No membership tiers are configured.</p>
                ) : (
                  <table className="rwd-table w-full text-left text-sm">
                    <thead>
                      <tr className="text-theme-text-secondary">
                        <th scope="col" className="py-2 pr-4 font-medium">
                          Tier
                        </th>
                        <th scope="col" className="py-2 pr-4 font-medium">
                          May vote
                        </th>
                        <th scope="col" className="py-2 font-medium">
                          Tier attendance rule
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {tierRules.map((tier) => (
                        <tr key={tier.tier_id} className="border-theme-surface-border border-t">
                          <td data-label="Tier" className="text-theme-text-primary py-2 pr-4">
                            {tier.name}
                          </td>
                          <td data-label="May vote" className="text-theme-text-primary py-2 pr-4">
                            {tier.voting_eligible ? 'Yes' : 'No'}
                          </td>
                          <td data-label="Tier attendance rule" className="text-theme-text-primary py-2">
                            {tier.voting_eligible && tier.requires_meeting_attendance && tier.min_attendance_pct > 0
                              ? `${tier.min_attendance_pct}% of ${meetingTypesPhrase(tier.meeting_types)} over ${tier.attendance_period_months} months`
                              : 'None'}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </section>
            )}
          </div>
        );
      }

      case 'defaults':
        return (
          <div>
            <SettingsPanelHead
              title="Defaults"
              description="Where the Create Election form starts. Officers can still change any of these for one election, and elections already created are not affected."
            />
            <ElectionDefaultsSection settings={settings} onChange={updateFields} />
          </div>
        );

      case 'proxy':
        return (
          <div>
            <SettingsPanelHead
              title="Proxy Voting"
              description="When enabled, a secretary can authorize one member to vote on behalf of another absent member."
            />
            <div className="space-y-4">
              <ToggleRow
                checked={settings.proxy_voting_enabled ?? false}
                onChange={(next) => updateField('proxy_voting_enabled', next)}
                label="Allow proxy voting"
                description="A secretary can authorize one member to vote on behalf of another absent member."
              />

              {settings.proxy_voting_enabled && (
                <div className="max-w-xs">
                  <label htmlFor="election-max-proxies" className={labelClass}>
                    Max Proxies Per Person
                  </label>
                  <input
                    id="election-max-proxies"
                    type="number"
                    inputMode="numeric"
                    className={inputClass}
                    min={MAX_PROXIES_MIN}
                    max={MAX_PROXIES_MAX}
                    step={1}
                    value={maxProxiesDraft ?? settings.max_proxies_per_person ?? 1}
                    onChange={(e) => {
                      const raw = e.target.value;
                      const parsed = parseMaxProxies(raw);
                      if (parsed === null) {
                        setMaxProxiesDraft(raw);
                        return;
                      }
                      setMaxProxiesDraft(null);
                      updateField('max_proxies_per_person', parsed, { immediate: false });
                    }}
                    aria-invalid={maxProxiesDraft !== null}
                    aria-describedby={
                      maxProxiesDraft !== null ? 'election-max-proxies-error' : 'election-max-proxies-hint'
                    }
                  />
                  <p id="election-max-proxies-hint" className="text-theme-text-muted mt-1 text-xs">
                    Maximum number of members one person can vote on behalf of, from {MAX_PROXIES_MIN} to{' '}
                    {MAX_PROXIES_MAX}.
                  </p>
                  {maxProxiesDraft !== null && (
                    <p
                      id="election-max-proxies-error"
                      role="alert"
                      className="mt-1 text-sm text-red-700 dark:text-red-400"
                    >
                      Enter a whole number from {MAX_PROXIES_MIN} to {MAX_PROXIES_MAX}. It is still saved as{' '}
                      {settings.max_proxies_per_person ?? 1}.
                    </p>
                  )}
                </div>
              )}
            </div>
          </div>
        );

      case 'features':
        return (
          <div>
            <SettingsPanelHead
              title="Features"
              description="Optional election workflows for your department. All features are on by default. Automatic closing at the end date is always on — it finalizes results and runs the anonymity purge."
            />
            <div className="space-y-3">
              <ToggleRow
                checked={settings.nominations_enabled ?? true}
                onChange={(next) => updateField('nominations_enabled', next)}
                label="Nomination phase"
                description="Members nominate candidates (with accept/decline) before the ballot opens."
              />

              <ToggleRow
                checked={settings.paper_ballots_enabled ?? true}
                onChange={(next) => updateField('paper_ballots_enabled', next)}
                label="Paper-ballot entry"
                description="Officers record in-room paper tallies into the results."
              />

              <div className="flex flex-wrap items-center gap-3 pl-4">
                <label htmlFor="paper_ballot_attestations_required" className="text-theme-text-secondary text-sm">
                  Officers who must confirm each paper batch before it counts (besides the recorder):
                </label>
                <select
                  id="paper_ballot_attestations_required"
                  value={settings.paper_ballot_attestations_required ?? 2}
                  onChange={(e) => updateField('paper_ballot_attestations_required', parseInt(e.target.value, 10))}
                  className="form-input-sm"
                >
                  <option value={0}>None — counts immediately</option>
                  <option value={1}>1 attestation</option>
                  <option value={2}>2 attestations (recommended)</option>
                  <option value={3}>3 attestations</option>
                </select>
              </div>

              <ToggleRow
                checked={settings.reminders_enabled ?? true}
                onChange={(next) => updateField('reminders_enabled', next)}
                label="Non-voter reminders"
                description="Manual and automatic reminder emails with fresh ballot links."
              />

              <ToggleRow
                checked={settings.auto_open_enabled ?? true}
                onChange={(next) => updateField('auto_open_enabled', next)}
                label="Scheduled opening"
                description='Elections flagged "open automatically" open themselves at their start time and email the ballots.'
              />
            </div>
          </div>
        );

      case 'test':
        return (
          <div>
            <SettingsPanelHead
              title="Test Ballot"
              description="Send yourself a test ballot to preview the voting experience. Test votes are clearly marked and excluded from real results."
            />
            <label htmlFor="test-ballot-election" className="text-theme-text-primary mb-1 block text-sm font-medium">
              Draft election
            </label>
            <div className="flex flex-col gap-3 sm:flex-row">
              <select
                id="test-ballot-election"
                className={selectClass + ' flex-1'}
                value={selectedTestElection}
                onChange={(e) => setSelectedTestElection(e.target.value)}
                aria-describedby="test-ballot-help"
              >
                <option value="">Select a draft election...</option>
                {elections.map((e) => (
                  <option key={e.id} value={e.id}>
                    {e.title}
                  </option>
                ))}
              </select>
              <button
                onClick={() => {
                  void handleSendTestBallot();
                }}
                disabled={sendingTest || !selectedTestElection}
                className="btn-info flex items-center gap-2 rounded-md px-4 py-2 text-sm whitespace-nowrap"
              >
                {sendingTest && <Loader2 className="h-4 w-4 animate-spin" />}
                Send Test Ballot
              </button>
            </div>
            {!selectedTestElection && (
              <p id="test-ballot-help" className="text-theme-text-muted mt-2 text-xs">
                {elections.length === 0
                  ? 'There is no draft election to preview. Create one, then send its test ballot from here.'
                  : 'Choose a draft election to send yourself its test ballot.'}
              </p>
            )}
          </div>
        );

      case 'security': {
        const posture = settings.security;
        // The rows used to be static markup, so "HMAC-SHA256" printed as a
        // guarantee on installations where the API reported
        // `vote_signing_key_configured: false` (workflow review W50-50). A
        // missing object means the server reported nothing, not "on".
        const reported = (flag: boolean | undefined): 'on' | 'off' | 'unknown' =>
          posture == null || flag === undefined ? 'unknown' : flag ? 'on' : 'off';
        const signing = reported(posture?.vote_signing_key_configured);
        const salt = reported(posture?.anonymity_salt_auto_destroy);
        const chain = reported(posture?.vote_chain_hashing);
        const statusClass = {
          on: 'font-medium text-green-700 dark:text-green-400',
          off: 'font-medium text-amber-800 dark:text-amber-400',
          unknown: 'text-theme-text-muted font-medium',
        } as const;
        const onOff = (state: 'on' | 'off' | 'unknown') =>
          state === 'on' ? 'Enabled' : state === 'off' ? 'Off' : 'Not reported';
        return (
          <div>
            <SettingsPanelHead
              title="Security & Integrity"
              description="Integrity measures the platform applies to every ballot, as reported by the server. These are not configurable here."
            />
            <div className="space-y-3 text-sm">
              <div className="border-theme-surface-border border-b py-2">
                <div className="flex items-center justify-between gap-4">
                  <span className="text-theme-text-secondary">Vote Signatures</span>
                  <span className={statusClass[signing]} data-testid="security-vote-signatures">
                    {signing === 'on'
                      ? 'HMAC-SHA256, dedicated signing key'
                      : signing === 'off'
                        ? 'HMAC-SHA256, signing key not configured'
                        : 'Not reported'}
                  </span>
                </div>
                {signing === 'off' && (
                  <p role="status" className="mt-1 text-xs text-amber-800 dark:text-amber-400">
                    VOTE_SIGNING_KEY is not set on this server, so vote signatures fall back to SECRET_KEY. Rotating
                    SECRET_KEY will invalidate every existing vote signature. Ask your administrator to set
                    VOTE_SIGNING_KEY.
                  </p>
                )}
              </div>
              <div className="border-theme-surface-border flex items-center justify-between gap-4 border-b py-2">
                <span className="text-theme-text-secondary">Anonymity Salt Rotation</span>
                <span className={statusClass[salt]} data-testid="security-salt-rotation">
                  {salt === 'on' ? 'Auto-destroyed on close' : onOff(salt)}
                </span>
              </div>
              <div className="border-theme-surface-border flex items-center justify-between gap-4 border-b py-2">
                <span className="text-theme-text-secondary">Vote Chain Hashing</span>
                <span className={statusClass[chain]} data-testid="security-chain-hashing">
                  {onOff(chain)}
                </span>
              </div>
              <div className="border-theme-surface-border flex items-center justify-between gap-4 border-b py-2">
                <span className="text-theme-text-secondary">Double-Vote Prevention</span>
                <span className={statusClass.on}>DB-level unique constraint</span>
              </div>
              <div className="flex items-center justify-between gap-4 py-2">
                <span className="text-theme-text-secondary">Voter Receipt Hashes</span>
                <span className={statusClass.on}>Enabled</span>
              </div>
            </div>
          </div>
        );
      }
    }
  };

  return (
    <SettingsLayout<SectionKey>
      sections={SECTIONS}
      activeSection={activeSection}
      onSectionChange={switchSection}
      navLabel="Election settings sections"
      title="Election Settings"
      subtitle="Voter eligibility, proxy voting, election features, and ballot integrity"
      saveState={saveState}
      onRetrySave={retry}
      pageHeader={(controls) => (
        <>
          <GovernancePageHeader
            icon={SettingsIcon}
            title="Election Settings"
            breadcrumbLabel="Settings"
            adminHeader
            subtitle="Voter eligibility, proxy voting, election features, and ballot integrity"
            actions={controls}
          />
          <ElectionsAreaNav />
        </>
      )}
    >
      {renderContent()}
    </SettingsLayout>
  );
};

export default ElectionsSettingsPage;
