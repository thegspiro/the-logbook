/**
 * Whether the member in a seat that needs medical clearance is cleared on the
 * shift's date (owner decisions, 2026-12-14).
 *
 * Rendered only from the clearance endpoint's answer, which only
 * `medical_screening.view` holders can read, so a viewer without that
 * permission has no state to pass and sees nothing. A member no duty
 * requirement applies to (`not_applicable`) can take the seat and gets no
 * badge.
 */

import React from 'react';
import { DutyClearance } from '../../modules/medical-screening/types';

interface SeatClearanceBadgeProps {
  state: DutyClearance | undefined;
}

export const SeatClearanceBadge: React.FC<SeatClearanceBadgeProps> = ({ state }) => {
  if (state === DutyClearance.CLEARED) {
    return (
      <span className="mt-0.5 mr-1 inline-block rounded-full border border-green-500/20 bg-green-500/10 px-1.5 py-0.5 text-[10px] font-medium text-green-800 dark:text-green-400">
        Medically cleared
      </span>
    );
  }
  if (state === DutyClearance.NOT_CLEARED) {
    return (
      <span className="mt-0.5 mr-1 inline-block rounded-full border border-red-500/20 bg-red-500/10 px-1.5 py-0.5 text-[10px] font-medium text-red-800 dark:text-red-400">
        Not medically cleared
      </span>
    );
  }
  return null;
};
