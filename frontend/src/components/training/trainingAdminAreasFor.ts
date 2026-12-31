/**
 * The Training Administration hub cut down to one department and viewer.
 *
 * Apart from `trainingAdminAreas`, which the command palette brings into the
 * first page load: only the hub itself needs this.
 */
import { PracticalSkillsMethod } from '../../constants/enums';
import {
  TRAINING_ADMIN_AREAS,
  isHiddenByPracticalSkills,
  isPermittedDestination,
  type TrainingAdminArea,
} from './trainingAdminAreas';

/** The Evaluations card's line under each method, so it names only what the area holds. */
const EVALUATIONS_DESCRIPTION: Record<PracticalSkillsMethod, string> = {
  [PracticalSkillsMethod.SKILLS_TESTING]: 'Skills tests and knowledge tests',
  [PracticalSkillsMethod.SHIFT_SIGNOFFS]: 'Skill sign-offs and knowledge tests',
};

/**
 * What the server refuses from a shared station
 * (backend/app/core/station_areas.py): department settings, the answers to
 * knowledge tests, setting up a session, the reasons members gave for being excused, which can be
 * medical, the review of training they logged, imported training, credit for
 * courses, who is qualified, what the department requires and the programs and
 * cohorts members follow, the attestations signed in an officer's name, and
 * every list of how all the members stand or what they said of a course.
 */
const CLOSED_AT_STATION: readonly string[] = [
  'manual-entry',
  'practical-skills',
  'member-visibility',
  'knowledge-tests',
  'session-waivers',
  'sessions',
  'compliance-settings',
  'integrations',
  'metrics',
  'waivers',
  'waiver-requests',
  'waiver-report',
  'submissions',
  'attestations',
  'qualifications',
  'instructors',
  'import',
  'course-links',
  'double-credit',
  'cohorts',
  'requirements',
  'requirements-link',
  'categories',
  'pipelines',
  'skill-evaluations',
  'templates',
  'recertification',
  'competency',
  'effectiveness',
  'multi-agency',
  'overview',
  'compliance',
  'expiring-certs',
  'member-status',
  'reports',
  'annual-report',
  'iso-readiness',
  'record-completeness',
  'forecast',
];

/** The hub as this department and this viewer see it, at a shared station or not. */
export const trainingAdminAreasFor = (
  method: PracticalSkillsMethod | null,
  checkPermission: (permission: string) => boolean,
  atStation = false
): TrainingAdminArea[] =>
  TRAINING_ADMIN_AREAS.map((area) => ({
    ...area,
    description: area.id === 'evaluations' && method !== null ? EVALUATIONS_DESCRIPTION[method] : area.description,
    destinations: area.destinations.filter(
      (destination) =>
        !(atStation && CLOSED_AT_STATION.includes(destination.id)) &&
        !isHiddenByPracticalSkills(destination.id, method) &&
        isPermittedDestination(destination, checkPermission)
    ),
  })).filter((area) => area.destinations.length > 0);
