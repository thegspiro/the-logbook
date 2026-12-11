/**
 * Where the shown applicant's stage sits in their own pipeline.
 *
 * Back, Skip and Advance/Convert are offered by that position, and the
 * pipeline that decides it is the applicant's, not whichever board is open: an
 * applicant reached from a duplicate-email check, or kept in the drawer across
 * a pipeline switch, can belong to another one. Judged against the board's
 * stages, their convert stage read as an ordinary stage and the drawer offered
 * Advance, which moves past the Convert dialog.
 *
 * The board's pipeline is used when it is theirs; otherwise theirs is loaded.
 * Until it is known `stagesKnown` is false, and the drawer offers no stage
 * move rather than one decided by the wrong stages.
 */

import { useEffect, useMemo, useState } from 'react';
import { pipelineService } from '../services/api';
import type { Applicant, Pipeline } from '../types';
import { isConvertStage } from '../utils';

export interface ApplicantStagePosition {
  isLastStage: boolean;
  isFirstStage: boolean;
  stagesKnown: boolean;
}

const UNKNOWN: ApplicantStagePosition = { isLastStage: false, isFirstStage: true, stagesKnown: false };

export function useApplicantStagePosition(
  applicant: Applicant | null,
  boardPipeline: Pipeline | null,
  enabled: boolean
): ApplicantStagePosition {
  const pipelineId = enabled ? applicant?.pipeline_id : undefined;
  const boardIsTheirs = !!pipelineId && boardPipeline?.id === pipelineId;
  const [loaded, setLoaded] = useState<Pipeline | null>(null);

  useEffect(() => {
    if (!pipelineId || boardIsTheirs) return undefined;
    let cancelled = false;
    pipelineService
      .getPipeline(pipelineId)
      .then((result) => {
        if (!cancelled) setLoaded(result);
      })
      .catch(() => {
        if (!cancelled) setLoaded(null);
      });
    return () => {
      cancelled = true;
    };
  }, [pipelineId, boardIsTheirs]);

  // A pipeline loaded for an applicant shown earlier is not this one's.
  const own = boardIsTheirs ? boardPipeline : loaded?.id === pipelineId ? loaded : null;

  return useMemo(() => {
    if (!applicant || !own) return UNKNOWN;
    const stages = [...own.stages].sort((a, b) => a.sort_order - b.sort_order);
    return {
      isLastStage: isConvertStage(stages, applicant.current_stage_id),
      isFirstStage: stages[0]?.id === applicant.current_stage_id,
      stagesKnown: true,
    };
  }, [applicant, own]);
}
