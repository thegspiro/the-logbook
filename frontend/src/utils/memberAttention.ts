/**
 * What is missing or running out on a member's record, for the list at the top
 * of their profile.
 *
 * Nothing here decides whether a requirement is met: `is_met`, the exemption
 * and the catch-up period are the server's, and the same requirements are left
 * out here as are left out of its "N of M met". A read that failed gives no
 * items, so the list never claims something is missing because it could not be
 * loaded.
 */

import type { ComplianceSummary, RequirementDetail, TrainingRecord } from '../types/training';
import { certificationStatusOf } from './certificationState';
import { formatCalendarDate } from './dateFormatting';
import { formatHoursTowardTarget } from './hoursFormatting';
import { requirementUnitSuffix } from './requirementUnits';

/** Where the viewer goes to deal with it. */
export type AttentionTarget = 'training' | 'equipment' | 'contact' | 'emergency-contacts';

export interface AttentionItem {
  key: string;
  title: string;
  detail: string;
  target: AttentionTarget;
}

/** Standings under which an unmet requirement is not held against the member. */
const UNGRADED: readonly ComplianceSummary['compliance_status'][] = ['exempt', 'not_applicable', 'not_current_member'];

const progressOf = (req: RequirementDetail): string => {
  // Withheld by the department: that it is unmet may be shown, but not why.
  if (req.requirement_type === 'certification' && req.certification_status_hidden) return 'Not met';
  const certification = certificationStatusOf(req);
  if (certification) {
    return certification.expiry ? `Expired ${formatCalendarDate(certification.expiry)}` : 'Not recorded';
  }
  const unit = requirementUnitSuffix(req.requirement_type, req.required_hours);
  if (!unit) return 'Not met';
  const isHours = !req.requirement_type || req.requirement_type === 'hours';
  const done = isHours ? formatHoursTowardTarget(req.completed_hours, req.required_hours) : req.completed_hours;
  return `${done} of ${req.required_hours}${unit}`;
};

export const requirementAttention = (
  requirements: RequirementDetail[],
  summary: ComplianceSummary | null
): AttentionItem[] => {
  // Without the summary there is no knowing whether the member is exempt.
  if (!summary || UNGRADED.includes(summary.compliance_status)) return [];
  return requirements
    .filter((req) => !req.is_met && !req.not_applicable && !req.catch_up_deadline)
    .map((req) => ({
      key: `requirement-${req.id}`,
      title: req.name,
      detail: [progressOf(req), req.due_date && `due ${formatCalendarDate(req.due_date)}`].filter(Boolean).join(', '),
      target: 'training',
    }));
};

/**
 * The server decides which certificate is current: a renewed one's old record
 * is not listed. The name comes from `records`, where it is masked for a viewer
 * outside the audience of the meeting that gave the certificate.
 */
export const expiringAttention = (records: TrainingRecord[], summary: ComplianceSummary | null): AttentionItem[] =>
  (summary?.expiring_certificate_ids ?? []).flatMap((id) => {
    const record = records.find((candidate) => candidate.id === id);
    if (!record) return [];
    return {
      key: `expiring-${id}`,
      title: record.course_name,
      detail: record.expiration_date ? `Expires ${formatCalendarDate(record.expiration_date)}` : 'Expires soon',
      target: 'training',
    };
  });

interface ReachableMember {
  phone?: string | null | undefined;
  mobile?: string | null | undefined;
  emergency_contacts?: unknown[] | null | undefined;
}

/** Only for a viewer sent the full record: on a redacted one, hidden reads as missing. */
export const contactAttention = (member: ReachableMember): AttentionItem[] => {
  const items: AttentionItem[] = [];
  if (!member.phone && !member.mobile) {
    items.push({ key: 'phone', title: 'Phone number', detail: 'None on file', target: 'contact' });
  }
  if (!member.emergency_contacts?.length) {
    items.push({
      key: 'emergency-contact',
      title: 'Emergency contact',
      detail: 'None on file',
      target: 'emergency-contacts',
    });
  }
  return items;
};
