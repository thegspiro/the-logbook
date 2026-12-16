import type { KnowledgeAnswer, KnowledgeIdMap } from '@/types/knowledgeTest';

export const idsOf = (answer: KnowledgeAnswer | undefined) =>
  Array.isArray(answer) ? answer.filter((value): value is string => typeof value === 'string') : [];
export const mapOf = (answer: KnowledgeAnswer | undefined): KnowledgeIdMap =>
  answer && typeof answer === 'object' && !Array.isArray(answer) ? answer : {};
export const pointsOf = (answer: KnowledgeAnswer | undefined) =>
  Array.isArray(answer) ? answer.filter((value) => typeof value !== 'string') : [];

export function hasAnswer(answer: KnowledgeAnswer | undefined): answer is KnowledgeAnswer {
  if (typeof answer === 'number') return Number.isFinite(answer);
  if (typeof answer === 'string') return Boolean(answer.trim());
  if (Array.isArray(answer)) return answer.length > 0;
  return Boolean(answer && Object.values(answer).some((value) => value.trim()));
}
