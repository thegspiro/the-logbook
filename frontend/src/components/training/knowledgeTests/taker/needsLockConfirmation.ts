import type { KnowledgeQuestionDelivered } from '@/types/knowledgeTest';

export const needsLockConfirmation = (question: KnowledgeQuestionDelivered) =>
  Boolean(
    (question.locked_progression || question.scenario?.locked) &&
    !question.locked &&
    question.question_type !== 'file_upload'
  );
