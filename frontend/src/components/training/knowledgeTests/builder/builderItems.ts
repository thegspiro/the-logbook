import type { KnowledgeItem } from '@/types/knowledgeTest';

export function editItem<T>(items: readonly T[], index: number, item: T): T[] {
  return items.map((old, i) => (i === index ? item : old));
}

export const entryId = (prefix: string) => `${prefix}_${crypto.randomUUID().slice(0, 8)}`;
export const blankItem = (prefix: string): KnowledgeItem => ({ id: entryId(prefix), text: '' });
