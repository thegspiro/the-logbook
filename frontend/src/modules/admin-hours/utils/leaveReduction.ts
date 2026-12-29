import { formatHoursExact } from '@/utils/hoursFormatting';
import type { AdminHoursComplianceItem } from '../types';

/**
 * Why a target is lower than the one the department set, or null when leave
 * did not lower it. A period excused in full says so on its own line.
 */
export const leaveReductionNote = (
  item: Pick<AdminHoursComplianceItem, 'requiredHours' | 'baseRequiredHours' | 'waivedMonths' | 'excused'>
): string | null => {
  if (item.excused || !(item.waivedMonths > 0) || !(item.requiredHours < item.baseRequiredHours)) return null;
  const months = `${item.waivedMonths} ${item.waivedMonths === 1 ? 'month' : 'months'}`;
  return `Reduced from ${formatHoursExact(item.baseRequiredHours)} hrs for ${months} on leave`;
};
