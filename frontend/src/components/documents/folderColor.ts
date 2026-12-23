/**
 * The icon colour for a document folder.
 *
 * A folder's stored colour was put straight into a class name. The default,
 * "#3B82F6", is not a class, and the `text-*-400` names the server gives its
 * built-in folders exist in the stylesheet only if some other screen uses
 * them, and are too pale on a light surface. The classes are written out here
 * so the stylesheet always has them, each at 3:1 or better on both themes.
 */

const DEFAULT = 'text-amber-700 dark:text-amber-400';
const BLUE = 'text-blue-700 dark:text-blue-400';

const FOLDER_COLORS: Record<string, string> = {
  '#3b82f6': BLUE,
  amber: DEFAULT,
  blue: BLUE,
  cyan: 'text-cyan-700 dark:text-cyan-400',
  emerald: 'text-emerald-700 dark:text-emerald-400',
  green: 'text-green-700 dark:text-green-400',
  indigo: 'text-indigo-700 dark:text-indigo-400',
  lime: 'text-lime-700 dark:text-lime-400',
  orange: 'text-orange-700 dark:text-orange-400',
  purple: 'text-purple-700 dark:text-purple-400',
  red: 'text-red-700 dark:text-red-400',
  rose: 'text-rose-700 dark:text-rose-400',
  sky: 'text-sky-700 dark:text-sky-400',
  slate: 'text-slate-600 dark:text-slate-300',
  stone: 'text-stone-600 dark:text-stone-300',
  teal: 'text-teal-700 dark:text-teal-400',
  yellow: 'text-yellow-700 dark:text-yellow-400',
};

export const folderColorClass = (color: string | null | undefined): string => {
  const key = (color ?? '').trim().toLowerCase();
  const name = /^text-([a-z]+)-\d+$/.exec(key)?.[1] ?? key;
  return FOLDER_COLORS[name] ?? DEFAULT;
};
