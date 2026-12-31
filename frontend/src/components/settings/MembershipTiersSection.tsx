import React, { useEffect, useState } from 'react';
import { AlertTriangle, ChevronDown, ChevronUp, Loader2, Plus, Trash2, Users } from 'lucide-react';
import { Link } from 'react-router';
import type { MembershipTier } from '../../types/user';
import { MEMBER_STATUS_LABELS, MemberStatus, RejoinServiceCredit } from '../../constants/enums';
import { isBuiltinStatus } from '../../utils/membership';
import { describeTierCriteria } from '../../utils/tierCriteria';

interface MembershipTiersSectionProps {
  tiers: MembershipTier[];
  autoAdvance: boolean;
  /** Default for how a returning member's earlier service counts. */
  rejoinServiceCredit: RejoinServiceCredit;
  loading: boolean;
  saving: boolean;
  dirty: boolean;
  memberCount: (tierId: string) => number;
  onSetAutoAdvance: (value: boolean) => void;
  onSetRejoinServiceCredit: (value: RejoinServiceCredit) => void;
  onUpdateTier: (tierId: string, changes: Partial<MembershipTier>) => void;
  onUpdateBenefits: (tierId: string, changes: Record<string, unknown>) => void;
  onAddTier: (name: string) => void;
  onRemoveTier: (tierId: string) => void;
  onMoveTier: (index: number, direction: 'up' | 'down') => void;
  /**
   * Told while `newTierName` holds something that has not been added.
   *
   * The field's value lives here, so it is in neither `dirty` nor the config a
   * Save would write — a caller that unmounts this section on a Continue would
   * discard it silently. Setup guards on it; the settings screen has no such
   * moment and does not pass one.
   */
  onPendingTierChange?: ((pending: boolean) => void) | undefined;
  /**
   * True when the ladder shown has never been stored — the backend synthesized
   * it, so nothing reads it yet.
   *
   * There is nothing to discard back to in that state, and reloading re-proposes
   * the same defaults, so offering Discard names a way out that does not exist.
   */
  nothingStored?: boolean | undefined;
  /**
   * False when the viewer may not decide who pays dues: the server refuses a
   * changed "No dues" without finance.manage.
   */
  canExcuseDues?: boolean | undefined;
  onSave: () => void;
  onReset: () => void;
}

/**
 * The department's membership ladder.
 *
 * Fully controlled, like `RanksSettingsSection`, so the Members Administration
 * screen and the setup wizard render the same editor and `useTierEditor` is the
 * only thing that talks to the API.
 *
 * The screen states the consequences on the rung itself rather than in help
 * text somewhere else. Each tier's benefits decide who is in the ballot
 * electorate, who may stand for office and who is graded for training, and the
 * shipped ladder answers all three before anybody has looked at it — so the
 * answer has to be visible at the point of editing, not discovered at an
 * election.
 */
const MembershipTiersSection: React.FC<MembershipTiersSectionProps> = ({
  tiers,
  autoAdvance,
  rejoinServiceCredit,
  loading,
  saving,
  dirty,
  memberCount,
  onSetAutoAdvance,
  onSetRejoinServiceCredit,
  onUpdateTier,
  onUpdateBenefits,
  onAddTier,
  onRemoveTier,
  onMoveTier,
  onPendingTierChange,
  nothingStored,
  canExcuseDues = true,
  onSave,
  onReset,
}) => {
  const [newTierName, setNewTierName] = useState('');
  const [expanded, setExpanded] = useState<string | null>(null);

  const tierNamePending = newTierName.trim().length > 0;
  // Declared above the loading early-return, or the hook order changes between
  // renders. Reported on every change so a cleared field retracts the guard.
  useEffect(() => {
    onPendingTierChange?.(tierNamePending);
  }, [tierNamePending, onPendingTierChange]);

  if (loading) {
    return (
      <div className="flex justify-center py-8" role="status" aria-live="polite">
        <Loader2 className="text-theme-text-muted h-5 w-5 animate-spin" />
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="alert-warning">
        <div className="flex items-start">
          <AlertTriangle className="text-theme-alert-warning-icon mt-0.5 mr-3 h-5 w-5 shrink-0" aria-hidden="true" />
          <div>
            <p className="text-theme-alert-warning-title mb-1 font-semibold">Check this ladder against your bylaws</p>
            <p className="text-theme-text-secondary text-sm">
              A tier&apos;s settings decide whether its members may hold office and whether they are graded for
              training. Who may vote, and the meeting attendance it takes, is set for each member type in Election
              Settings. The values we ship are a common arrangement, not a recommendation.
            </p>
          </div>
        </div>
      </div>

      {/* Everything a save would submit is sealed while the PUT is in flight.
          The endpoint takes the whole ladder in one write, so an edit made
          after Save is pressed is not part of what was sent — and the hook
          clears `dirty` when that write returns, which marked the newer draft
          clean and then let the read-back overwrite it. A native fieldset is
          what disables the whole region rather than twenty controls that each
          have to remember. */}
      <fieldset disabled={saving} className="m-0 min-w-0 space-y-4 border-0 p-0">
        <label className="border-theme-surface-border flex items-start gap-3 rounded-lg border p-4">
          <input
            type="checkbox"
            className="form-checkbox mt-0.5"
            checked={autoAdvance}
            onChange={(e) => onSetAutoAdvance(e.target.checked)}
          />
          <span>
            <span className="text-theme-text-primary block text-sm font-medium">Advance members automatically</span>
            <span className="text-theme-text-muted block text-sm">
              {/* Monthly, not nightly: `membership_tier_advance` is registered
                with cron `0 8 1 * *`. Saying "nightly" would have a member
                sitting on the wrong tier — and so with the wrong voting and
                training treatment — for up to a month after their anniversary,
                with the screen insisting it had already happened. */}
              On the first of each month, a scheduled job promotes every member to the highest tier their service
              qualifies them for, so someone reaching a threshold mid-month moves at the start of the next one. It stops
              below any tier marked An officer confirms each member. Turn this off if no tier should be reached
              automatically.
            </span>
          </span>
        </label>

        <fieldset className="border-theme-surface-border m-0 min-w-0 space-y-2 rounded-lg border p-4">
          <legend className="text-theme-text-primary px-1 text-sm font-medium">When a former member rejoins</legend>
          <p className="text-theme-text-muted text-sm">
            Years of service count only the time a member was in the department. This sets what happens to a returning
            member&apos;s earlier service by default. The officer reinstating them can still choose the other option.
          </p>
          <label className="flex items-start gap-2 text-sm">
            <input
              type="radio"
              name="rejoin-service-credit-default"
              className="mt-1"
              checked={rejoinServiceCredit === RejoinServiceCredit.CONTINUE}
              onChange={() => onSetRejoinServiceCredit(RejoinServiceCredit.CONTINUE)}
            />
            <span>
              <span className="text-theme-text-primary block font-medium">Continue prior service</span>
              <span className="text-theme-text-muted block">
                Earlier service keeps counting toward tiers. Only the time away is left out.
              </span>
            </span>
          </label>
          <label className="flex items-start gap-2 text-sm">
            <input
              type="radio"
              name="rejoin-service-credit-default"
              className="mt-1"
              checked={rejoinServiceCredit === RejoinServiceCredit.RESTART}
              onChange={() => onSetRejoinServiceCredit(RejoinServiceCredit.RESTART)}
            />
            <span>
              <span className="text-theme-text-primary block font-medium">Restart at zero</span>
              <span className="text-theme-text-muted block">
                Service counts from the return date. Earlier service is kept on record as prior service but does not
                count toward tiers. A life member comes back without Life status.
              </span>
            </span>
          </label>
        </fieldset>

        {tiers.length === 0 ? (
          <p className="text-theme-text-muted py-8 text-center text-sm">No tiers yet. Add the first one below.</p>
        ) : (
          <div className="space-y-2">
            {tiers.map((tier, index) => {
              const held = memberCount(tier.id);
              const isOpen = expanded === tier.id;
              // The server refuses these too: they decide who pays no dues.
              const entryLocked = !canExcuseDues && tier.benefits.dues_exempt === true;
              const removalBlock =
                held > 0
                  ? 'Members hold this tier. Move them to another tier first.'
                  : entryLocked
                    ? 'This tier pays no dues. Removing it takes the Manage finances permission.'
                    : undefined;
              return (
                <div key={tier.id} className="border-theme-surface-border rounded-lg border">
                  <div className="flex flex-wrap items-center gap-3 p-3">
                    {/* Side by side on a phone, stacked on a laptop. Both arrows
                      carry the 44px phone minimum, and two stacked 44px buttons
                      would make every rung 88px tall on the width where the list
                      is longest. */}
                    <div className="flex shrink-0 flex-row md:flex-col">
                      <button
                        type="button"
                        onClick={() => onMoveTier(index, 'up')}
                        disabled={index === 0}
                        aria-label={`Move ${tier.name} up`}
                        className="text-theme-text-muted hover:text-theme-text-primary touch-target-phone inline-flex items-center justify-center p-0.5 disabled:cursor-not-allowed disabled:opacity-20 md:pointer-fine:min-h-6 md:pointer-fine:min-w-6"
                      >
                        <ChevronUp className="h-4 w-4" aria-hidden="true" />
                      </button>
                      <button
                        type="button"
                        onClick={() => onMoveTier(index, 'down')}
                        disabled={index === tiers.length - 1}
                        aria-label={`Move ${tier.name} down`}
                        className="text-theme-text-muted hover:text-theme-text-primary touch-target-phone inline-flex items-center justify-center p-0.5 disabled:cursor-not-allowed disabled:opacity-20 md:pointer-fine:min-h-6 md:pointer-fine:min-w-6"
                      >
                        <ChevronDown className="h-4 w-4" aria-hidden="true" />
                      </button>
                    </div>

                    <div className="min-w-[10rem] flex-1">
                      <label
                        className="text-theme-text-muted mb-1 block text-xs font-medium"
                        htmlFor={`name-${tier.id}`}
                      >
                        Tier name
                      </label>
                      <input
                        id={`name-${tier.id}`}
                        type="text"
                        className="form-input"
                        value={tier.name}
                        onChange={(e) => onUpdateTier(tier.id, { name: e.target.value })}
                      />
                    </div>

                    <div className="w-32">
                      <label
                        className="text-theme-text-muted mb-1 block text-xs font-medium"
                        htmlFor={`years-${tier.id}`}
                      >
                        Years of service
                      </label>
                      <input
                        inputMode="decimal"
                        id={`years-${tier.id}`}
                        type="number"
                        min={0}
                        className="form-input"
                        disabled={entryLocked}
                        aria-describedby={`years-help-${tier.id}`}
                        value={tier.years_required}
                        onChange={(e) => onUpdateTier(tier.id, { years_required: Number(e.target.value) || 0 })}
                      />
                      <p id={`years-help-${tier.id}`} className="text-theme-text-muted mt-1 text-[11px]">
                        {entryLocked
                          ? 'This tier pays no dues, so changing its years takes the Manage finances permission.'
                          : 'Credited years to reach this tier; set it to match your bylaws.'}
                      </p>
                    </div>

                    {/* "Counts as". A rung named for a built-in status (the
                        shipped probationary, active and life) is that status
                        and needs nothing here. Any other rung counts as
                        nothing — matches no ballot restricted by status — until
                        the department says what it stands in for. The shipped
                        senior rung arrives from the server set to regular. */}
                    {!isBuiltinStatus(tier.id) && tier.id !== 'active' && (
                      <div className="w-40">
                        <label
                          className="text-theme-text-muted mb-1 block text-xs font-medium"
                          htmlFor={`ranks-as-${tier.id}`}
                        >
                          Counts as
                        </label>
                        <select
                          id={`ranks-as-${tier.id}`}
                          className="form-input"
                          value={tier.ranks_as ?? ''}
                          onChange={(e) =>
                            onUpdateTier(tier.id, {
                              ranks_as: (e.target.value || null) as MemberStatus | null,
                            })
                          }
                        >
                          <option value="">Nothing (no status rules apply)</option>
                          {(Object.values(MemberStatus) as MemberStatus[]).map((status) => (
                            <option key={status} value={status}>
                              {MEMBER_STATUS_LABELS[status]}
                            </option>
                          ))}
                        </select>
                      </div>
                    )}

                    <div className="flex items-center gap-2">
                      {/* The count is what makes removal safe to offer: a rung
                        somebody is standing on cannot be taken away, and the
                        screen says why before the button is pressed. */}
                      <span className="text-theme-text-muted inline-flex items-center gap-1 text-xs">
                        <Users className="h-3.5 w-3.5" aria-hidden="true" />
                        {held} {held === 1 ? 'member' : 'members'}
                      </span>
                      <button
                        type="button"
                        onClick={() => setExpanded(isOpen ? null : tier.id)}
                        aria-expanded={isOpen}
                        className="text-theme-text-secondary hover:text-theme-text-primary touch-target-phone rounded-md px-2 py-1 text-xs font-medium"
                      >
                        {isOpen ? 'Hide details' : 'Show details'}
                      </button>
                      <button
                        type="button"
                        onClick={() => onRemoveTier(tier.id)}
                        disabled={removalBlock !== undefined}
                        aria-label={`Remove ${tier.name}`}
                        title={removalBlock}
                        className="text-theme-accent-red touch-target-phone p-1 hover:opacity-80 disabled:cursor-not-allowed disabled:opacity-30"
                      >
                        <Trash2 className="h-4 w-4" aria-hidden="true" />
                      </button>
                    </div>
                  </div>

                  {isOpen && (
                    <div className="border-theme-surface-border space-y-3 border-t p-4">
                      <fieldset disabled={entryLocked} className="m-0 min-w-0 space-y-2 border-0 p-0">
                        <legend className="text-theme-text-primary text-sm font-medium">
                          What it takes to get here
                        </legend>
                        <p id={`criteria-help-${tier.id}`} className="text-theme-text-muted text-xs">
                          Beside the years above, you can ask for total hours, total calls or both. They are counted as
                          the Hours Board counts them, over the member&apos;s whole time in the department. Leave a box
                          empty to not ask.
                          {entryLocked && ' Changing this takes the Manage finances permission.'}
                        </p>
                        <div className="flex flex-wrap items-end gap-3">
                          {(
                            [
                              ['hours_required', 'Total hours'],
                              ['calls_required', 'Total calls'],
                            ] as const
                          ).map(([field, label]) => (
                            <div key={field} className="w-32">
                              <label
                                className="text-theme-text-muted mb-1 block text-xs font-medium"
                                htmlFor={`${field}-${tier.id}`}
                              >
                                {label}
                              </label>
                              <input
                                id={`${field}-${tier.id}`}
                                type="number"
                                inputMode="numeric"
                                min={1}
                                step={1}
                                className="form-input"
                                aria-describedby={`criteria-help-${tier.id}`}
                                value={tier[field] ?? ''}
                                onChange={(e) => {
                                  const asked = Math.trunc(Number(e.target.value));
                                  onUpdateTier(tier.id, { [field]: asked > 0 ? asked : null });
                                }}
                              />
                            </div>
                          ))}
                          {(tier.hours_required || tier.calls_required) && (
                            <div className="w-56">
                              <label
                                className="text-theme-text-muted mb-1 block text-xs font-medium"
                                htmlFor={`criteria-match-${tier.id}`}
                              >
                                A member needs
                              </label>
                              <select
                                id={`criteria-match-${tier.id}`}
                                className="form-input"
                                value={tier.criteria_match ?? 'all'}
                                onChange={(e) =>
                                  onUpdateTier(tier.id, { criteria_match: e.target.value === 'any' ? 'any' : 'all' })
                                }
                              >
                                <option value="all">All of these</option>
                                <option value="any">Any one of these</option>
                              </select>
                            </div>
                          )}
                        </div>
                        <p className="text-theme-text-secondary text-sm" data-testid={`criteria-summary-${tier.id}`}>
                          {describeTierCriteria(tier)}
                        </p>
                      </fieldset>

                      {/* Who may vote, and the meeting attendance it takes, is set per
                        member type in Election Settings. A tier's stored voting
                        benefits are left as they are: they only seed a department's
                        first per-type rules (voter_rules.rules_from_v1). */}
                      <p className="text-theme-text-secondary text-sm">
                        Who may vote, and the meeting attendance it takes, is set for each member type in{' '}
                        <Link
                          to="/elections/settings?tab=eligibility"
                          className="text-theme-text-primary font-medium underline"
                        >
                          Election Settings
                        </Link>
                        .
                      </p>

                      <label className="flex items-start gap-2">
                        <input
                          type="checkbox"
                          className="form-checkbox mt-0.5"
                          disabled={entryLocked}
                          checked={tier.requires_confirmation === true}
                          onChange={(e) => onUpdateTier(tier.id, { requires_confirmation: e.target.checked })}
                        />
                        <span className="text-theme-text-secondary text-sm">
                          An officer confirms each member
                          <span className="text-theme-text-muted block text-xs">
                            Members who meet it are listed under Members Administration, Tier Confirmations, until an
                            officer confirms them. When cleared, the monthly job moves them up.
                            {entryLocked && ' Changing this takes the Manage finances permission.'}
                          </span>
                        </span>
                      </label>

                      <label className="flex items-start gap-2">
                        <input
                          type="checkbox"
                          className="form-checkbox mt-0.5"
                          checked={tier.benefits.can_hold_office !== false}
                          onChange={(e) => onUpdateBenefits(tier.id, { can_hold_office: e.target.checked })}
                        />
                        <span className="text-theme-text-secondary text-sm">
                          Can hold elected office
                          <span className="text-theme-text-muted block text-xs">
                            When cleared, members at this tier cannot be nominated, accept a nomination or be added as a
                            candidate.
                          </span>
                        </span>
                      </label>

                      <label className="flex items-start gap-2">
                        <input
                          type="checkbox"
                          className="form-checkbox mt-0.5"
                          disabled={!canExcuseDues}
                          checked={tier.benefits.dues_exempt === true}
                          onChange={(e) => onUpdateBenefits(tier.id, { dues_exempt: e.target.checked })}
                        />
                        <span className="text-theme-text-secondary text-sm">
                          No dues
                          <span className="text-theme-text-muted block text-xs">
                            When dues are generated, on any schedule, these members&apos; dues read Exempt. Dues already
                            generated do not change.
                            {!canExcuseDues && ' Changing this takes the Manage finances permission.'}
                          </span>
                        </span>
                      </label>

                      <label className="flex items-start gap-2">
                        <input
                          type="checkbox"
                          className="form-checkbox mt-0.5"
                          checked={tier.benefits.training_exempt === true}
                          onChange={(e) => onUpdateBenefits(tier.id, { training_exempt: e.target.checked })}
                        />
                        <span className="text-theme-text-secondary text-sm">
                          Exempt from training requirements
                          <span className="text-theme-text-muted block text-xs">
                            These members stop being graded for compliance entirely.
                          </span>
                        </span>
                      </label>

                      {/* Also narrows `training_exempt_types`, so it is offered
                        while either exemption is in effect. */}
                      {(tier.benefits.training_exempt === true ||
                        (tier.benefits.training_exempt_types?.length ?? 0) > 0) && (
                        <label className="ml-6 flex items-start gap-2">
                          <input
                            type="checkbox"
                            className="form-checkbox mt-0.5"
                            checked={tier.benefits.training_exempt_non_riding_only === true}
                            onChange={(e) =>
                              onUpdateBenefits(tier.id, { training_exempt_non_riding_only: e.target.checked })
                            }
                          />
                          <span className="text-theme-text-secondary text-sm">
                            Only members who don&apos;t ride
                            <span className="text-theme-text-muted block text-xs">
                              Administrative and social members, and anyone marked No longer rides. Members at this tier
                              who still ride are graded.
                            </span>
                          </span>
                        </label>
                      )}

                      {/* `training_exempt_types` is a separate, narrower list that
                        `TrainingService.get_training_report` honours on its own:
                        a tier with `training_exempt: false` and a non-empty list
                        still has those requirement types counted as met. The
                        checkbox above reads unchecked in that state, so without
                        this an officer believes the tier is fully graded while
                        it is not — and toggling the box on and off again leaves
                        the list untouched. Shown rather than edited: adding a
                        type picker is a larger change than saying what is
                        already in effect. */}
                      {tier.benefits.training_exempt !== true &&
                        (tier.benefits.training_exempt_types?.length ?? 0) > 0 && (
                          <p className="alert-warning text-theme-text-secondary ml-6 text-xs">
                            Not fully exempt, but these requirement types are still counted as met for this tier:{' '}
                            <strong>{(tier.benefits.training_exempt_types ?? []).join(', ')}</strong>. This screen
                            cannot change that list yet.
                          </p>
                        )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}

        <div className="border-theme-surface-border flex flex-wrap items-end gap-2 border-t pt-4">
          <div className="min-w-[12rem] flex-1">
            <label className="text-theme-text-muted mb-1 block text-xs font-medium" htmlFor="new-tier-name">
              Add a tier
            </label>
            <input
              id="new-tier-name"
              type="text"
              className="form-input"
              placeholder="e.g. Life Member"
              value={newTierName}
              onChange={(e) => setNewTierName(e.target.value)}
            />
          </div>
          <button
            type="button"
            className="btn-info mobile-touch-target inline-flex items-center gap-1 rounded-md px-3 text-sm font-medium disabled:cursor-not-allowed disabled:opacity-50"
            disabled={!newTierName.trim()}
            onClick={() => {
              onAddTier(newTierName);
              setNewTierName('');
            }}
          >
            <Plus className="h-4 w-4" aria-hidden="true" />
            Add
          </button>
        </div>
      </fieldset>

      {dirty && (
        <div className="action-bar-safe flex flex-wrap items-center justify-end gap-2">
          {nothingStored && (
            <p className="text-theme-text-muted mr-auto text-sm">
              These tiers have not been saved yet — nothing reads them until you do.
            </p>
          )}
          {!nothingStored && (
            <button
              type="button"
              className="btn-secondary mobile-touch-target px-4 text-sm font-medium"
              disabled={saving}
              onClick={onReset}
            >
              Discard changes
            </button>
          )}
          <button
            type="button"
            className="btn-primary mobile-touch-target inline-flex items-center gap-1 px-4 text-sm font-medium"
            disabled={saving}
            onClick={onSave}
          >
            {saving && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
            Save tiers
          </button>
        </div>
      )}
    </div>
  );
};

export default MembershipTiersSection;
