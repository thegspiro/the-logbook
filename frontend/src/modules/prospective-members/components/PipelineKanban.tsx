/**
 * Pipeline Kanban Board
 *
 * Kanban-style view where columns represent pipeline stages
 * and cards represent applicants. Supports drag-and-drop between adjacent
 * stages in both directions — forward runs the stage's completion gate,
 * backward reopens the previous stage, matching the drawer's Advance/Back.
 */

import React, { useState, useMemo } from 'react';
import { Users, AlertTriangle, HelpCircle } from 'lucide-react';
import toast from 'react-hot-toast';
import type { PipelineStage, ApplicantListItem } from '../types';
import { STAGE_TYPE_ICONS, STAGE_HEADER_COLORS } from '../constants';
import { useProspectiveMembersStore } from '../store/prospectiveMembersStore';
import { ApplicantCard } from './ApplicantCard';
import { isConvertStage } from '../utils';
import { ApplicantStatus as ApplicantStatusEnum } from '../../../constants/enums';
import { getErrorMessage } from '../../../utils/errorHandling';

interface PipelineKanbanProps {
  /**
   * The pipeline this board is showing. Required, and passed rather than read
   * off `stages`: a pipeline with no stages left — delete its last one and
   * `delete_step` nulls the stranded prospects' `current_step_id` — still has
   * applicants, and deriving the id from an empty stage list would exclude
   * every one of them and render a blank board under a non-zero total.
   */
  pipelineId: string;
  stages: PipelineStage[];
  applicants: ApplicantListItem[];
  /**
   * Total matching the current filters, which can exceed what was loaded.
   * The board groups client-side, so it says plainly when it is not showing
   * everything rather than rendering a silently partial picture.
   */
  totalApplicants?: number | undefined;
  onApplicantClick: (applicant: ApplicantListItem) => void;
  selectedApplicants?: Set<string> | undefined;
  onToggleSelect?: ((id: string) => void) | undefined;
}

export const PipelineKanban: React.FC<PipelineKanbanProps> = ({
  pipelineId,
  stages,
  applicants,
  totalApplicants,
  onApplicantClick,
  selectedApplicants,
  onToggleSelect,
}) => {
  const { advanceApplicant, regressApplicant, isAdvancing, isRegressing } = useProspectiveMembersStore();
  const [draggedApplicant, setDraggedApplicant] = useState<ApplicantListItem | null>(null);
  const [dropTargetStageId, setDropTargetStageId] = useState<string | null>(null);

  // Group applicants by current stage.
  //
  // Anyone whose stage id matches no column is collected rather than dropped.
  // This used to be a silent `if (stageGroup)` and it lost real people: the API
  // maps a null current_step_id to '', which is what a prospect is left with
  // when the stage they were on is deleted, and an id belonging to a stage that
  // has since gone matches nothing either. Either way they vanished from the
  // board with nothing on screen to say so — while the header count, which
  // comes from the server, still counted them.
  // A stage mismatch alone is not enough to call someone unassigned, because
  // the store hands this board other pipelines' applicants. `fetchApplicants`
  // only ever assigns `applicants` on success and its catch leaves the previous
  // list in place, so switching pipeline shows the old one's rows until the new
  // fetch lands — and permanently if it fails. Those rows match no stage here,
  // and collecting them would put a card for someone else's pipeline on this
  // board: opening it and pressing Advance moves them along a workflow the
  // coordinator is not even looking at. So the column is for this pipeline's
  // own strays only; a row from elsewhere is dropped, as it always was.
  //
  // `pipelineId` is a prop rather than `stages[0].pipeline_id` on purpose: a
  // pipeline whose last stage was deleted has no stages and still has
  // applicants, and deriving the id from an empty list would exclude all of
  // them and blank the board. See the prop's own comment.
  const { applicantsByStage, unassignedApplicants } = useMemo(() => {
    const grouped: Record<string, ApplicantListItem[]> = {};
    for (const stage of stages) {
      grouped[stage.id] = [];
    }
    const unassigned: ApplicantListItem[] = [];
    for (const applicant of applicants) {
      const stageGroup = grouped[applicant.current_stage_id];
      if (stageGroup) {
        stageGroup.push(applicant);
      } else if (applicant.pipeline_id === pipelineId) {
        unassigned.push(applicant);
      }
    }
    return { applicantsByStage: grouped, unassignedApplicants: unassigned };
  }, [stages, applicants, pipelineId]);

  const withheldCount = Math.max(0, (totalApplicants ?? applicants.length) - applicants.length);

  const sortedStages = useMemo(() => [...stages].sort((a, b) => a.sort_order - b.sort_order), [stages]);

  const handleDragStart = (e: React.DragEvent, applicant: ApplicantListItem) => {
    setDraggedApplicant(applicant);
    e.dataTransfer.effectAllowed = 'move';
  };

  const handleDragOver = (e: React.DragEvent, stageId: string) => {
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    setDropTargetStageId(stageId);
  };

  const handleDragLeave = () => {
    setDropTargetStageId(null);
  };

  const handleDrop = async (e: React.DragEvent, targetStageId: string) => {
    e.preventDefault();
    setDropTargetStageId(null);

    if (!draggedApplicant || isAdvancing || isRegressing) return;

    const currentStageIndex = sortedStages.findIndex((s) => s.id === draggedApplicant.current_stage_id);
    const targetStageIndex = sortedStages.findIndex((s) => s.id === targetStageId);
    const delta = targetStageIndex - currentStageIndex;

    // Dropping on the column you started in, or on something that is not a
    // stage, means nothing — no move, and nothing worth saying.
    if (targetStageIndex < 0 || delta === 0) {
      setDraggedApplicant(null);
      return;
    }

    // Dragged out of the Unassigned column. There is no stage to advance
    // *from*, so neither advance nor regress applies. This used to fall into
    // the guard above and do nothing at all — the card simply sprang back with
    // no explanation, which reads as a broken board rather than a refusal.
    if (currentStageIndex < 0) {
      // Dragging cannot place them — there is no stage to move *from*, so
      // neither advance nor regress applies — but the drawer now has a control
      // that can, so the refusal points at it instead of ending there.
      toast.error(`${draggedApplicant.first_name} is not on a stage yet — open them to place them on one.`);
      setDraggedApplicant(null);
      return;
    }

    // One stage at a time, in either direction. Forward is an advance, which
    // runs the stage's completion gate server-side; backward is a regress,
    // which reopens the previous stage. A multi-stage jump has no single
    // meaning — the stages in between would be neither completed nor skipped —
    // so it is refused here rather than guessed at; the drawer's Skip button
    // is the way past a stage that cannot be satisfied.

    if (Math.abs(delta) !== 1) {
      toast.error('Applicants move one stage at a time — drop on an adjacent stage.');
      setDraggedApplicant(null);
      return;
    }

    if (draggedApplicant.status !== ApplicantStatusEnum.ACTIVE) {
      toast.error('Only active applicants can be moved between stages');
      setDraggedApplicant(null);
      return;
    }

    // An applicant on the convert stage is converted through the Convert
    // dialog, which asks for the class, status and how the password is sent.
    // A drag forward either converted them on the pipeline's defaults (with
    // auto-transfer on) or moved them past the stage that offers Convert.
    if (delta > 0 && isConvertStage(sortedStages, draggedApplicant.current_stage_id)) {
      toast.error(`${draggedApplicant.first_name} is ready to convert — open them to convert to a member.`);
      setDraggedApplicant(null);
      return;
    }

    const targetStageName = sortedStages[targetStageIndex]?.name ?? (delta > 0 ? 'next stage' : 'previous stage');

    try {
      if (delta > 0) {
        await advanceApplicant(draggedApplicant.id);
        toast.success(`${draggedApplicant.first_name} advanced to ${targetStageName}`);
      } else {
        await regressApplicant(draggedApplicant.id);
        toast.success(`${draggedApplicant.first_name} moved back to ${targetStageName}`);
      }
    } catch (error: unknown) {
      // The stage gate's own reason ("All 4 checklist items must be
      // completed") is what tells the coordinator what to do next; a fixed
      // "Failed to advance" string threw it away.
      toast.error(getErrorMessage(error, delta > 0 ? 'Failed to advance applicant' : 'Failed to move applicant back'));
    }

    setDraggedApplicant(null);
  };

  const handleDragEnd = () => {
    setDraggedApplicant(null);
    setDropTargetStageId(null);
  };

  const renderCards = (columnApplicants: ApplicantListItem[], emptyLabel: string) => (
    <div className="max-h-[calc(100dvh-300px)] min-h-[100px] space-y-2 overflow-y-auto p-2" onDragEnd={handleDragEnd}>
      {columnApplicants.length === 0 ? (
        <div className="text-theme-text-muted flex h-20 items-center justify-center text-xs">{emptyLabel}</div>
      ) : (
        columnApplicants.map((applicant) => (
          <div key={applicant.id} className="relative">
            {onToggleSelect && (
              <div className="absolute top-2 left-2 z-10">
                <input
                  type="checkbox"
                  checked={selectedApplicants?.has(applicant.id) ?? false}
                  onChange={(e) => {
                    e.stopPropagation();
                    onToggleSelect(applicant.id);
                  }}
                  aria-label={`Select ${applicant.first_name} ${applicant.last_name}`}
                  className="form-checkbox h-6 w-6 text-red-700 dark:text-red-500"
                />
              </div>
            )}
            <ApplicantCard
              applicant={applicant}
              onClick={onApplicantClick}
              onDragStart={handleDragStart}
              isDragging={draggedApplicant?.id === applicant.id}
              hasSelectControl={!!onToggleSelect}
            />
          </div>
        ))
      )}
    </div>
  );

  return (
    <>
      {withheldCount > 0 && (
        <div
          role="status"
          className="mb-3 flex items-center gap-2 rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-sm text-amber-800 dark:text-amber-400"
        >
          <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>
            Showing {applicants.length} of {totalApplicants} applicants. Narrow the list with search or filters, or use
            the table view to page through all of them.
          </span>
        </div>
      )}
      <div className="-mx-4 flex min-h-[300px] gap-3 overflow-x-auto px-4 pb-4 sm:mx-0 sm:min-h-[400px] sm:gap-4 sm:px-0">
        {sortedStages.map((stage) => {
          const Icon = STAGE_TYPE_ICONS[stage.stage_type];
          const headerColor = STAGE_HEADER_COLORS[stage.stage_type];
          const stageApplicants = applicantsByStage[stage.id] ?? [];
          const isDropTarget = dropTargetStageId === stage.id;

          return (
            <div
              key={stage.id}
              onDragOver={(e) => handleDragOver(e, stage.id)}
              onDragLeave={handleDragLeave}
              onDrop={(e) => {
                void handleDrop(e, stage.id);
              }}
              // Named so the column is announced as a landing area rather
              // than an unlabelled div, and so a drop target is addressable
              // by the stage a coordinator sees.
              role="group"
              aria-label={`${stage.name} stage`}
              className={`drop-surface w-64 shrink-0 sm:w-72 ${isDropTarget ? 'drop-surface-active' : ''}`}
            >
              {/* Column Header */}
              <div className={`border-theme-surface-border border-t-2 border-b p-3 ${headerColor} rounded-t-lg`}>
                <div className="flex items-center justify-between">
                  <div className="flex min-w-0 items-center gap-2">
                    <Icon className="text-theme-text-muted h-4 w-4 shrink-0" />
                    <h3 className="text-theme-text-primary truncate text-sm font-medium">{stage.name}</h3>
                  </div>
                  <div className="text-theme-text-muted flex items-center gap-1 text-xs">
                    <Users className="h-3 w-3" />
                    {stageApplicants.length}
                  </div>
                </div>
              </div>

              {/* Cards */}
              {renderCards(stageApplicants, 'No applicants')}
            </div>
          );
        })}

        {/*
          Only when it has occupants, so a healthy board looks exactly as it
          always has. Not a drop target either: there is no "move to no stage"
          operation, so it takes no drag handlers and never highlights.
        */}
        {unassignedApplicants.length > 0 && (
          <div role="group" aria-label="Unassigned applicants" className="drop-surface w-64 shrink-0 sm:w-72">
            <div className="border-theme-surface-border rounded-t-lg border-t-2 border-b p-3">
              <div className="flex items-center justify-between">
                <div className="flex min-w-0 items-center gap-2">
                  <HelpCircle className="text-theme-text-muted h-4 w-4 shrink-0" />
                  <h3
                    className="text-theme-text-primary truncate text-sm font-medium"
                    title="These applicants are not on any stage of this pipeline, so they cannot be advanced. Open one to place them on a stage."
                  >
                    Unassigned
                  </h3>
                </div>
                <div className="text-theme-text-muted flex items-center gap-1 text-xs">
                  <Users className="h-3 w-3" />
                  {unassignedApplicants.length}
                </div>
              </div>
            </div>

            {renderCards(unassignedApplicants, 'No applicants')}
          </div>
        )}
      </div>
    </>
  );
};
