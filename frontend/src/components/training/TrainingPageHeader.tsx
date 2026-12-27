import React from 'react';
import { offersSkillsTesting, usePracticalSkillsMethod } from '../../stores/practicalSkillsStore';
import { trainingNavItems } from '../layout/trainingNavigation';
import { useWaiverAttentionAnswer, WaiverAttentionKey } from '../../hooks/useWaiverAttention';
import { SectionPageHeader } from '../layout/SectionPageHeader';
import type { PageHeaderProps } from '../layout/SectionPageHeader';

/**
 * The header every Training page shares — `SectionPageHeader` with the
 * Training sections. Rows come from `trainingNavItems`, the same list the side
 * and top navigation draw, so the strip cannot offer a section the navigation
 * hides.
 */
/** The Training sections this viewer is offered, as the side and top navigation offer them. */
function useTrainingSections() {
  const practicalSkillsMethod = usePracticalSkillsMethod();
  // Asked for by the side or top navigation, which every page mounts.
  const waivers = { training: useWaiverAttentionAnswer(WaiverAttentionKey.TRAINING_SESSION) };
  return trainingNavItems(offersSkillsTesting(practicalSkillsMethod), waivers.training);
}

export const TrainingPageHeader: React.FC<PageHeaderProps> = (props) => (
  <SectionPageHeader {...props} sections={useTrainingSections()} stripLabel="Training sections" />
);

export default TrainingPageHeader;
