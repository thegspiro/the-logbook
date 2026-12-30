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
 * Destinations that only change department settings, which the server refuses
 * from a shared station (backend/app/core/station_areas.py).
 */
const CLOSED_AT_STATION: readonly string[] = [
  'manual-entry',
  'practical-skills',
  'session-waivers',
  'compliance-settings',
  'integrations',
  'metrics',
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
  }));
