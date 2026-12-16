import type { KnowledgeQuestionDelivered } from '@/types/knowledgeTest';

export const needsLockConfirmation = (question: KnowledgeQuestionDelivered) =>
  Boolean(question.scenario?.locked && !question.locked && question.question_type !== 'file_upload');
