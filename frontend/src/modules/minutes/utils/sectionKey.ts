import type { SectionEntry } from '../types/minutes';

/**
 * A key for a new section, made from its title and unlike every key in use.
 *
 * Everything about a section is found by its key, so two sections titled
 * "Old Business" sharing one had a single edit overwrite both and a single
 * delete remove both. A title in a script the key cannot hold left it empty,
 * with the same result.
 */
export const newSectionKey = (title: string, sections: SectionEntry[]): string => {
  const base =
    title
      .trim()
      .toLowerCase()
      .replace(/\s+/g, '_')
      .replace(/[^a-z0-9_]/g, '') || 'section';
  const taken = new Set(sections.map((s) => s.key));
  let key = base;
  for (let n = 2; taken.has(key); n += 1) key = `${base}_${n}`;
  return key;
};
