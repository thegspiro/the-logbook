import React from 'react';
import { UserPlus } from 'lucide-react';
import type { EventFormModel } from '../useEventFormModel';
import { StaffingRolesEditor } from '../../staffing/StaffingRolesEditor';

interface StaffingSectionProps {
  model: Pick<
    EventFormModel,
    | 'formData'
    | 'outreachRoles'
    | 'canPlanStaffing'
    | 'seriesSkipsStaffing'
    | 'plannedRoles'
    | 'droppedPlannedRoles'
    | 'setPlannedRoles'
  >;
}

/**
 * The volunteer signup sheet a new outreach event opens (owner request,
 * 2026-12-11): the roles the day needs, set here or carried by a template, so
 * the sheet opens with the event rather than in a second step on its page.
 * Drawn only for a type that can open one; the model decides which.
 */
export const StaffingSection: React.FC<StaffingSectionProps> = ({ model }) => {
  const { formData, outreachRoles, canPlanStaffing, seriesSkipsStaffing, plannedRoles, droppedPlannedRoles } = model;
  if (!canPlanStaffing) return null;
  return (
    <>
      <section className="space-y-3" aria-labelledby="event-form-staffing-heading">
        <h2
          id="event-form-staffing-heading"
          className="text-theme-text-primary flex items-center space-x-2 text-lg font-bold"
        >
          <UserPlus className="h-5 w-5 text-red-700" aria-hidden="true" />
          <span>Volunteer Sign-Up</span>
        </h2>
        {seriesSkipsStaffing ? (
          <p className="text-theme-text-muted text-sm">
            A recurring series opens no signup sheets. Open one from each event&apos;s page, under Staffing &amp;
            outreach.
          </p>
        ) : (
          <>
            <p className="text-theme-text-muted text-sm">
              {plannedRoles.length === 0
                ? 'Need members to help run this event? Add the roles and a signup sheet opens with it.'
                : formData.is_draft
                  ? 'Members can sign up for these roles once the event is published.'
                  : 'Members can sign up for these roles as soon as the event is created.'}
            </p>
            {droppedPlannedRoles > 0 && (
              <p className="text-theme-text-secondary text-sm" role="status">
                {droppedPlannedRoles === 1
                  ? 'One role from the template is no longer in your outreach roles and was left out.'
                  : `${droppedPlannedRoles} roles from the template are no longer in your outreach roles and were left out.`}
              </p>
            )}
            <StaffingRolesEditor roles={outreachRoles} needs={plannedRoles} onChange={model.setPlannedRoles} />
          </>
        )}
      </section>
      <hr className="border-theme-surface-border" />
    </>
  );
};
