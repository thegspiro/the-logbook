import React from 'react';
import {
  Loader2,
  Plus,
  Pencil,
  Trash2,
  GripVertical,
  ChevronUp,
  ChevronDown,
  X,
  Check,
  AlertTriangle,
} from 'lucide-react';
import type { OperationalRankResponse, RankValidationIssue } from '../../services/api';
import type { PositionOption } from '../../modules/scheduling/types/shiftSettings';
import { positionLabel } from '../../modules/scheduling/utils/positionLabels';
import { useConfirm } from '../../contexts/ConfirmContext';

interface RankForm {
  rank_code: string;
  display_name: string;
  retired?: boolean;
}

interface RanksSettingsSectionProps {
  ranks: OperationalRankResponse[];
  ranksLoading: boolean;
  editingRank: OperationalRankResponse | null;
  addingRank: boolean;
  rankForm: RankForm;
  rankSaving: boolean;
  deletingRankId: string | null;
  editingPositionsRankId: string | null;
  rankValidationIssues: RankValidationIssue[];
  /**
   * Crew seats a rank may be made eligible for.
   *
   * Supplied rather than assembled here, and by `useRankEditor` rather than by
   * either screen, because the department's own seats live behind an async
   * shift-settings load: a component reading that cache during render would
   * show a custom seat only when some other screen happened to have warmed it.
   */
  seatOptions: PositionOption[];
  /**
   * Whether the code field is shown.
   *
   * A rank code is the runtime key the backend resolves default permissions
   * against. Settings shows it — a chief changing one is making a considered
   * change, and the backend enforces a grant ceiling on it. The setup wizard
   * withholds it: a department is describing a ladder it already uses, and a
   * seeded rank that quietly stops conferring permissions is the accident the
   * step exists to prevent. Defaults to shown, so the Settings screen reads
   * unchanged.
   */
  allowCodeEdit?: boolean;
  /**
   * Whether a rank can be retired here. The setup wizard withholds it: nobody
   * holds a rank yet, so a rank the department does not use is deleted.
   */
  allowRetire?: boolean;
  onSetEditingRank: (rank: OperationalRankResponse | null) => void;
  onSetAddingRank: (adding: boolean) => void;
  onSetRankForm: React.Dispatch<React.SetStateAction<RankForm>>;
  onSetEditingPositionsRankId: (rankId: string | null) => void;
  onAddRank: () => void;
  onUpdateRank: () => void;
  onDeleteRank: (rankId: string) => void;
  onMoveRank: (index: number, direction: 'up' | 'down') => void;
  /**
   * Whether the viewer may reorder the ladder — `settings.manage`, which is not
   * what the rest of this screen needs.
   *
   * A rank's `sort_order` is read by the inventory rule as a predicate, so
   * placing a rank decides who sees restricted stock. That kept the higher grant
   * when the ladder's contents moved to `members.manage`, and the controls have
   * to follow the endpoint or they are a promise it will refuse.
   */
  canReorder: boolean;
  onToggleEligiblePosition: (rank: OperationalRankResponse, position: string) => void;
}

/**
 * The seats this rank's picker offers.
 *
 * The department's seats, plus any this rank already holds that are no longer
 * among them — a seat retired from Position Names, or `paramedic` set before
 * the picker stopped offering it. Without the union the badge shows in display
 * mode with no button to clear it, so the rank keeps conferring a seat nobody
 * can see how to take back. A retired seat has no admin-chosen label left to
 * read, so it falls back to `positionLabel`.
 */
const seatChoicesFor = (rank: OperationalRankResponse, seatOptions: PositionOption[]): PositionOption[] => {
  const choices = [...seatOptions];
  for (const held of rank.eligible_positions ?? []) {
    if (!choices.some((choice) => choice.value === held)) {
      choices.push({ value: held, label: positionLabel(held) });
    }
  }
  return choices;
};

const RanksSettingsSection: React.FC<RanksSettingsSectionProps> = ({
  ranks,
  ranksLoading,
  editingRank,
  addingRank,
  rankForm,
  rankSaving,
  deletingRankId,
  editingPositionsRankId,
  rankValidationIssues,
  seatOptions,
  allowCodeEdit = true,
  allowRetire = true,
  onSetEditingRank,
  onSetAddingRank,
  onSetRankForm,
  onSetEditingPositionsRankId,
  onAddRank,
  onUpdateRank,
  onDeleteRank,
  onMoveRank,
  canReorder,
  onToggleEligiblePosition,
}) => {
  const { confirm } = useConfirm();

  // The delete is permanent (the row is removed, not deactivated), and it sat
  // on a trash icon that fired on a single tap. The server refuses a rank any
  // member holds, so what this guards is an unheld rung and its seat list.
  const confirmDelete = async (rank: OperationalRankResponse) => {
    const ok = await confirm({
      title: 'Delete rank',
      message: `Delete the ${rank.display_name} rank? Its place in the ladder and its eligible positions go with it, and this cannot be undone.`,
      confirmLabel: 'Delete',
      cancelLabel: 'Keep it',
    });
    if (ok) onDeleteRank(rank.id);
  };

  const codeLocked = editingRank?.is_built_in === true;

  return (
    <div className="space-y-4">
      {/* Title and description come from the page's SettingsPanelHead, which
          renders them as the <h2> every settings section uses. This carried its
          own <h3> while the global settings page mounted it bare; keeping both
          showed the heading twice, and keeping only the <h3> left it with no
          <h2> above it — a heading-order jump the accessibility pass counts. */}
      <div className="flex items-center justify-end">
        {!addingRank && !editingRank && (
          <button
            type="button"
            onClick={() => {
              onSetAddingRank(true);
              onSetRankForm({ rank_code: '', display_name: '' });
            }}
            className="btn-info inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-sm font-medium"
          >
            <Plus className="h-4 w-4" />
            Add Rank
          </button>
        )}
      </div>

      {/* Add / Edit form */}
      {(addingRank || editingRank) && (
        <div className="border-theme-surface-border bg-theme-surface-secondary/50 rounded-lg border p-4">
          <p className="text-theme-text-primary mb-3 text-sm font-medium">{editingRank ? 'Edit Rank' : 'New Rank'}</p>
          <div className={`grid grid-cols-1 gap-3 ${allowCodeEdit ? 'sm:grid-cols-2' : ''}`}>
            <div>
              <label htmlFor="rank-display-name" className="text-theme-text-muted mb-1 block text-xs font-medium">
                Display Name
              </label>
              <input
                id="rank-display-name"
                type="text"
                value={rankForm.display_name}
                onChange={(e) => {
                  const display = e.target.value;
                  onSetRankForm((prev) => ({
                    ...prev,
                    display_name: display,
                    ...(!editingRank
                      ? {
                          rank_code: display
                            .toLowerCase()
                            .replace(/\s+/g, '_')
                            .replace(/[^a-z0-9_]/g, ''),
                        }
                      : {}),
                  }));
                }}
                placeholder="e.g. Captain"
                className="form-input"
                autoFocus
              />
            </div>
            {allowCodeEdit && (
              <div>
                <label htmlFor="rank-code" className="text-theme-text-muted mb-1 block text-xs font-medium">
                  Code (internal identifier)
                </label>
                <input
                  spellCheck={false}
                  id="rank-code"
                  type="text"
                  value={rankForm.rank_code}
                  // A built-in rank's default permissions are keyed by this
                  // code; the server refuses a change, so the field says so
                  // up front rather than after Save.
                  readOnly={codeLocked}
                  aria-describedby={codeLocked ? 'rank-code-locked' : undefined}
                  onChange={(e) =>
                    onSetRankForm((prev) => ({
                      ...prev,
                      rank_code: e.target.value
                        .toLowerCase()
                        .replace(/\s+/g, '_')
                        .replace(/[^a-z0-9_]/g, ''),
                    }))
                  }
                  placeholder="e.g. captain"
                  className={`form-input ${codeLocked ? 'bg-theme-surface-secondary cursor-not-allowed' : ''}`}
                />
                {codeLocked && (
                  <p id="rank-code-locked" className="text-theme-text-muted mt-1 text-xs">
                    Built-in rank: the code is fixed because its default permissions are tied to it. Change the display
                    name instead.
                  </p>
                )}
              </div>
            )}
          </div>
          {editingRank && allowRetire && (
            <div className="mt-3 flex items-start justify-between gap-4">
              <div>
                <p id="rank-retired-label" className="text-theme-text-primary text-sm font-medium">
                  Retired
                </p>
                <p id="rank-retired-hint" className="text-theme-text-muted mt-0.5 text-xs">
                  A retired rank can no longer be given to a member. Members who already hold it keep it, along with its
                  permissions and shift positions.
                </p>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={rankForm.retired === true}
                aria-labelledby="rank-retired-label"
                aria-describedby="rank-retired-hint"
                onClick={() => onSetRankForm((prev) => ({ ...prev, retired: !prev.retired }))}
                className={`toggle-track-sm ${rankForm.retired ? 'bg-theme-accent-blue' : 'bg-theme-surface-hover'}`}
              >
                <span className={`toggle-knob-sm ${rankForm.retired ? 'translate-x-6' : 'translate-x-1'}`} />
              </button>
            </div>
          )}
          <div className="mt-3 flex justify-end gap-2">
            <button
              type="button"
              onClick={() => {
                onSetEditingRank(null);
                onSetAddingRank(false);
                onSetRankForm({ rank_code: '', display_name: '' });
              }}
              className="border-theme-surface-border text-theme-text-muted hover:text-theme-text-primary inline-flex items-center gap-1 rounded-md border px-3 py-1.5 text-sm font-medium"
            >
              <X className="h-3.5 w-3.5" /> Cancel
            </button>
            <button
              type="button"
              onClick={editingRank ? onUpdateRank : onAddRank}
              disabled={rankSaving || !rankForm.display_name.trim() || (allowCodeEdit && !rankForm.rank_code.trim())}
              className="btn-info inline-flex items-center gap-1 rounded-md px-3 py-1.5 text-sm font-medium disabled:cursor-not-allowed disabled:opacity-50"
            >
              {rankSaving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Check className="h-3.5 w-3.5" />}
              {editingRank ? 'Save' : 'Add'}
            </button>
          </div>
        </div>
      )}

      {/* Rank list */}
      {ranksLoading ? (
        <div className="flex justify-center py-8" role="status" aria-live="polite">
          <Loader2 className="text-theme-text-muted h-5 w-5 animate-spin" />
        </div>
      ) : ranks.length === 0 ? (
        <p className="text-theme-text-muted py-8 text-center text-sm">
          No ranks yet. Use Add Rank to create the first one.
        </p>
      ) : (
        <div className="space-y-1">
          {ranks.map((rank, idx) => (
            <div
              key={rank.id}
              className="hover:bg-theme-surface-secondary/50 group flex items-center gap-2 rounded-lg px-3 py-2 transition-colors"
            >
              {/* Absent, not disabled, when the officer cannot reorder. The
                  endpoint refuses them outright, so every click optimistically
                  moved the row, failed, and snapped back — and a disabled
                  control still says "you could do this", which this officer
                  never will. The grip goes with them: it advertises a drag that
                  is not on offer either. */}
              {canReorder && (
                <>
                  <div className="flex shrink-0 flex-row md:flex-col">
                    <button
                      type="button"
                      onClick={() => {
                        void onMoveRank(idx, 'up');
                      }}
                      disabled={idx === 0}
                      className="text-theme-text-muted hover:text-theme-text-primary touch-target-phone inline-flex items-center justify-center p-0.5 disabled:cursor-not-allowed disabled:opacity-20 md:pointer-fine:min-h-6 md:pointer-fine:min-w-6"
                      aria-label="Move up"
                    >
                      <ChevronUp className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        void onMoveRank(idx, 'down');
                      }}
                      disabled={idx === ranks.length - 1}
                      className="text-theme-text-muted hover:text-theme-text-primary touch-target-phone inline-flex items-center justify-center p-0.5 disabled:cursor-not-allowed disabled:opacity-20 md:pointer-fine:min-h-6 md:pointer-fine:min-w-6"
                      aria-label="Move down"
                    >
                      <ChevronDown className="h-3.5 w-3.5" />
                    </button>
                  </div>
                  <GripVertical className="text-theme-text-muted/40 h-4 w-4 shrink-0" />
                </>
              )}
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <p className="text-theme-text-primary text-sm font-medium">{rank.display_name}</p>
                  <p className="text-theme-text-muted text-xs">({rank.rank_code})</p>
                  {!rank.is_active && (
                    <span
                      title="Members who hold this rank keep it. It cannot be given to anyone else."
                      className="bg-theme-surface border-theme-surface-border text-theme-text-muted rounded border px-1.5 py-0.5 text-[10px] font-medium"
                    >
                      Retired
                    </span>
                  )}
                  {/* Rank defaults resolve from a code-level registry keyed by
                      rank_code, so a rank a department adds itself confers no
                      permissions. That is the intended design — positions are
                      the primary source — but it used to be invisible here,
                      which left admins to discover it from a member who could
                      not see anything. */}
                  {rank.default_permission_count === 0 && (
                    <span
                      title="This rank grants no permissions on its own. Assign a position to give these members access."
                      className="bg-theme-surface border-theme-surface-border text-theme-text-muted rounded border px-1.5 py-0.5 text-[10px] font-medium"
                    >
                      No default permissions
                    </span>
                  )}
                </div>
                {/* Eligible shift positions — display mode */}
                {editingPositionsRankId !== rank.id && (
                  <div className="mt-1 flex flex-wrap items-center gap-1">
                    {(rank.eligible_positions ?? []).length > 0 ? (
                      <>
                        {(rank.eligible_positions ?? []).map((pos) => (
                          <span
                            key={pos}
                            className="bg-theme-accent-blue-muted text-theme-accent-blue rounded px-1.5 py-0.5 text-[10px] font-medium"
                          >
                            {seatOptions.find((seat) => seat.value === pos)?.label ?? positionLabel(pos)}
                          </span>
                        ))}
                        <button
                          type="button"
                          onClick={() => onSetEditingPositionsRankId(rank.id)}
                          className="text-theme-text-muted hover:text-theme-accent-blue hover:bg-theme-accent-blue-muted touch-target-phone rounded px-1.5 py-0.5 text-[10px] transition-colors"
                        >
                          Edit
                        </button>
                      </>
                    ) : (
                      <button
                        type="button"
                        onClick={() => onSetEditingPositionsRankId(rank.id)}
                        className="text-theme-text-muted hover:text-theme-accent-blue touch-target-phone text-[11px] transition-colors"
                      >
                        + Choose shift positions this rank can fill
                      </button>
                    )}
                  </div>
                )}
                {/* Eligible shift positions — edit mode */}
                {editingPositionsRankId === rank.id && (
                  <div className="bg-theme-surface-secondary/60 border-theme-surface-border mt-1.5 rounded-md border p-2">
                    <div className="mb-1.5 flex items-center justify-between">
                      <p className="text-theme-text-secondary text-[11px] font-medium">
                        Select the shift positions this rank can fill:
                      </p>
                      <button
                        type="button"
                        onClick={() => onSetEditingPositionsRankId(null)}
                        className="text-theme-text-muted hover:text-theme-text-primary touch-target-phone text-[10px]"
                      >
                        Done
                      </button>
                    </div>
                    <div className="flex flex-wrap gap-1">
                      {seatChoicesFor(rank, seatOptions).map((seat) => {
                        const isEligible = (rank.eligible_positions ?? []).includes(seat.value);
                        return (
                          <button
                            key={seat.value}
                            type="button"
                            aria-pressed={isEligible}
                            onClick={() => {
                              void onToggleEligiblePosition(rank, seat.value);
                            }}
                            className={`touch-target-phone rounded-md px-2 py-1 text-[11px] font-medium transition ${
                              isEligible
                                ? 'bg-theme-accent-blue text-white shadow-sm dark:text-slate-950'
                                : 'bg-theme-surface border-theme-surface-border text-theme-text-muted hover:text-theme-accent-blue border'
                            }`}
                          >
                            {seat.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>
              <div className="flex items-center gap-1 transition-opacity pointer-fine:opacity-0 pointer-fine:group-focus-within:opacity-100 pointer-fine:group-hover:opacity-100">
                <button
                  type="button"
                  onClick={() => {
                    onSetEditingRank(rank);
                    onSetAddingRank(false);
                    onSetRankForm({
                      rank_code: rank.rank_code,
                      display_name: rank.display_name,
                      retired: !rank.is_active,
                    });
                  }}
                  className="text-theme-text-muted hover:text-theme-accent-blue hover:bg-theme-accent-blue-muted touch-target-phone rounded-sm p-1.5"
                  aria-label={`Edit ${rank.display_name}`}
                >
                  <Pencil className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => {
                    void confirmDelete(rank);
                  }}
                  disabled={deletingRankId === rank.id}
                  className="text-theme-text-muted touch-target-phone rounded-sm p-1.5 hover:bg-red-500/10 hover:text-red-500 disabled:opacity-50"
                  aria-label={`Delete ${rank.display_name}`}
                >
                  {deletingRankId === rank.id ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Trash2 className="h-3.5 w-3.5" />
                  )}
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Rank validation issues */}
      {rankValidationIssues.length > 0 && (
        <div className="mt-4 rounded-lg border border-amber-500/30 bg-amber-500/5 p-4">
          <div className="flex items-start gap-3">
            <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-amber-500" />
            <div className="min-w-0 flex-1">
              <p className="text-sm font-medium text-amber-700 dark:text-amber-400">
                {rankValidationIssues.length} active member{rankValidationIssues.length !== 1 ? 's' : ''} with
                unrecognized rank{rankValidationIssues.length !== 1 ? 's' : ''}
              </p>
              <p className="text-theme-text-muted mt-1 text-xs">
                These members hold a rank that is no longer on the ladder. Update each member’s profile, or add the rank
                back.
              </p>
              <ul className="mt-3 space-y-1.5">
                {rankValidationIssues.map((issue) => (
                  <li key={issue.member_id} className="flex items-center gap-2 text-sm">
                    <span className="text-theme-text-primary font-medium">{issue.member_name}</span>
                    <span className="text-theme-text-muted text-xs">&mdash;</span>
                    <code className="bg-theme-surface-secondary rounded-sm px-1.5 py-0.5 text-xs text-amber-700 dark:text-amber-400">
                      {issue.rank_code}
                    </code>
                  </li>
                ))}
              </ul>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default RanksSettingsSection;
