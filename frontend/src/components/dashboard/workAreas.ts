import {
  Banknote,
  Building2,
  CalendarDays,
  Clock,
  GraduationCap,
  Landmark,
  Megaphone,
  Package,
  Truck,
  Users,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import type { WorkAreaId } from '../../services/communicationsServices';

export interface WorkAreaStyle {
  label: string;
  icon: LucideIcon;
  /** Tint and text for the area's icon tile and chips; every pair clears 7:1. */
  tint: string;
}

/**
 * One color per part of the department's work, used wherever the dashboard names
 * it, so a color always means the same thing. Red and amber are left out: they
 * mean urgent and waiting.
 */
export const WORK_AREAS: Record<WorkAreaId, WorkAreaStyle> = {
  scheduling: {
    label: 'Shifts',
    icon: Clock,
    tint: 'bg-blue-100 text-blue-900 dark:bg-blue-900 dark:text-blue-100',
  },
  apparatus: {
    label: 'Apparatus',
    icon: Truck,
    tint: 'bg-slate-200 text-slate-800 dark:bg-slate-700 dark:text-slate-100',
  },
  training: {
    label: 'Training',
    icon: GraduationCap,
    tint: 'bg-violet-100 text-violet-900 dark:bg-violet-900 dark:text-violet-100',
  },
  events: {
    label: 'Events and meetings',
    icon: CalendarDays,
    tint: 'bg-teal-100 text-teal-900 dark:bg-teal-900 dark:text-teal-100',
  },
  members: {
    label: 'Members',
    icon: Users,
    tint: 'bg-pink-100 text-pink-900 dark:bg-pink-900 dark:text-pink-100',
  },
  gear: {
    label: 'Gear and supplies',
    icon: Package,
    tint: 'bg-stone-200 text-stone-800 dark:bg-stone-700 dark:text-stone-100',
  },
  facilities: {
    label: 'Facilities',
    icon: Building2,
    tint: 'bg-cyan-100 text-cyan-950 dark:bg-cyan-900 dark:text-cyan-100',
  },
  finance: {
    label: 'Finance',
    icon: Banknote,
    tint: 'bg-green-100 text-green-900 dark:bg-green-900 dark:text-green-100',
  },
  grants: {
    label: 'Grants and fundraising',
    icon: Landmark,
    tint: 'bg-lime-100 text-lime-950 dark:bg-lime-900 dark:text-lime-100',
  },
  communications: {
    label: 'Messages',
    icon: Megaphone,
    tint: 'bg-indigo-100 text-indigo-900 dark:bg-indigo-900 dark:text-indigo-100',
  },
};
