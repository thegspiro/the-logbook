import type { KnowledgeAttemptSummary } from '@/types/knowledgeTest';

export function formatAway(seconds: number): string {
  if (seconds < 60) return `${seconds} sec`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes} min ${seconds % 60} sec`;
  return `${Math.floor(minutes / 60)} hr ${minutes % 60} min`;
}

/** How a member's absences read on a result; an attempt with none says so. */
export function describeLeaves({
  leave_count: count,
  away_seconds: away,
  ended_by_leaving: ended,
}: Pick<KnowledgeAttemptSummary, 'leave_count' | 'away_seconds' | 'ended_by_leaving'>): string {
  if (!count) return 'Did not leave';
  const times = count === 1 ? 'Once' : `${count} times`;
  return `${times}, ${formatAway(away)} away${ended ? '; submitted for leaving' : ''}`;
}
