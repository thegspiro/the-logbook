import { describe, it, expect } from 'vitest';
import type { AdminAttentionItem } from '../../types/adminHub';
import { PracticalSkillsMethod } from '../../constants/enums';
import {
  TRAINING_ADMIN_AREAS,
  attentionCountsByTab,
  isHiddenByPracticalSkills,
  isPermittedDestination,
  REQUIREMENTS_HREF,
  resolveTrainingAdminLocation,
} from './trainingAdminAreas';
import { trainingAdminAreasFor } from './trainingAdminAreasFor';

const grantsAll = () => true;
const grantsOnly =
  (...held: string[]) =>
  (permission: string) =>
    held.includes(permission);

const attention = (href: string, count: number): AdminAttentionItem => ({
  key: href,
  title: 't',
  detail: '',
  actionLabel: 'Open',
  href,
  severity: 'warning',
  count,
  oldestAgeDays: null,
});

describe('TRAINING_ADMIN_AREAS', () => {
  // Older links carry only a destination id, so two areas sharing one would
  // make those links ambiguous.
  it('gives every destination an id unique across the hub', () => {
    const ids = TRAINING_ADMIN_AREAS.flatMap((area) => area.destinations.map((destination) => destination.id));
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('describes every area and destination', () => {
    for (const area of TRAINING_ADMIN_AREAS) {
      expect(area.description).not.toBe('');
      expect(area.destinations.length).toBeGreaterThan(0);
      for (const destination of area.destinations) expect(destination.hint).not.toBe('');
    }
  });
});

describe('resolveTrainingAdminLocation', () => {
  it('honours a current area and destination', () => {
    expect(resolveTrainingAdminLocation('curriculum', 'courses')).toEqual({ area: 'curriculum', tab: 'courses' });
  });

  it('opens an area on its first destination when none is named', () => {
    expect(resolveTrainingAdminLocation('settings', null)).toEqual({ area: 'settings', tab: 'manual-entry' });
  });

  // Every one of these is a link still written somewhere: dashboard widgets,
  // onboarding steps, redirects in routes.tsx, the backend's attention queue.
  it.each([
    ['setup', 'requirements', 'curriculum'],
    ['setup', 'pipelines', 'curriculum'],
    ['setup', 'skill-evaluations', 'evaluations'],
    ['setup', 'integrations', 'settings'],
    ['setup', 'metrics', 'settings'],
    ['skills-testing', 'tests', 'evaluations'],
    ['records', 'submissions', 'records'],
    ['dashboard', 'expiring-certs', 'dashboard'],
    ['enhancements', 'reports', 'enhancements'],
  ])('sends the older ?page=%s&tab=%s to %s', (page, tab, area) => {
    expect(resolveTrainingAdminLocation(page, tab)).toEqual({ area, tab });
  });

  it('resolves a destination paired with the wrong area by the destination', () => {
    expect(resolveTrainingAdminLocation('records', 'requirements')).toEqual({
      area: 'curriculum',
      tab: 'requirements',
    });
  });

  it('resolves the flat ?tab= links that predate areas', () => {
    expect(resolveTrainingAdminLocation(null, 'tests')).toEqual({ area: 'evaluations', tab: 'tests' });
  });

  it.each([
    ['setup', 'curriculum', 'requirements'],
    ['skills-testing', 'evaluations', 'skill-evaluations'],
  ])('opens the retired ?page=%s alone on %s', (page, area, tab) => {
    expect(resolveTrainingAdminLocation(page, null)).toEqual({ area, tab });
  });

  it('falls back to the dashboard for anything unknown', () => {
    expect(resolveTrainingAdminLocation('nope', 'nope')).toEqual({ area: 'dashboard', tab: 'overview' });
    expect(resolveTrainingAdminLocation(null, null)).toEqual({ area: 'dashboard', tab: 'overview' });
  });
});

describe('attentionCountsByTab', () => {
  it('sums the queue by the destination each item links to', () => {
    expect(
      attentionCountsByTab([
        attention('/training/admin?page=records&tab=submissions', 3),
        attention('/training/admin?page=dashboard&tab=expiring-certs', 2),
        attention('/training/admin?page=dashboard&tab=expiring-certs', 1),
      ])
    ).toEqual({ submissions: 3, 'expiring-certs': 3 });
  });

  // The backend's unlinked_course_names row links here; the badge is that link.
  it('badges Course Links from the unlinked course names row', () => {
    expect(attentionCountsByTab([attention('/training/admin?page=curriculum&tab=course-links', 5)])).toEqual({
      'course-links': 5,
    });
  });

  it('ignores links that name no destination of this hub', () => {
    expect(
      attentionCountsByTab([
        attention('/inventory/admin?tab=requests', 4),
        attention('/training/admin', 1),
        attention('/training/admin?page=records', 1),
        attention('/training/admin?page=records&tab=nope', 1),
      ])
    ).toEqual({});
  });
});

describe('the practical-skills method', () => {
  const evaluationIds = (method: PracticalSkillsMethod | null) =>
    trainingAdminAreasFor(method, grantsAll)
      .find((area) => area.id === 'evaluations')
      ?.destinations.map((destination) => destination.id);

  it('leaves out the sign-off catalog for a Skills Testing department', () => {
    expect(evaluationIds(PracticalSkillsMethod.SKILLS_TESTING)).toEqual(['knowledge-tests', 'templates', 'tests']);
  });

  it('leaves out the skills-test screens for a shift sign-off department', () => {
    expect(evaluationIds(PracticalSkillsMethod.SHIFT_SIGNOFFS)).toEqual(['skill-evaluations', 'knowledge-tests']);
  });

  // An unknown answer must not hide a system the department may be running.
  it('hides nothing while the method is unknown', () => {
    expect(evaluationIds(null)).toEqual(['skill-evaluations', 'knowledge-tests', 'templates', 'tests']);
    expect(isHiddenByPracticalSkills('tests', null)).toBe(false);
  });

  it('describes the Evaluations area by what it holds under each method', () => {
    const description = (method: PracticalSkillsMethod | null) =>
      trainingAdminAreasFor(method, grantsAll).find((area) => area.id === 'evaluations')?.description;

    expect(description(PracticalSkillsMethod.SKILLS_TESTING)).toBe('Skills tests and knowledge tests');
    expect(description(PracticalSkillsMethod.SHIFT_SIGNOFFS)).toBe('Skill sign-offs and knowledge tests');
    expect(description(null)).toBe('Skill sign-offs, skills tests and knowledge tests');
  });

  it('touches no destination outside the two systems', () => {
    const all = (areas: typeof TRAINING_ADMIN_AREAS) => areas.flatMap((area) => area.destinations).length;
    expect(all(trainingAdminAreasFor(PracticalSkillsMethod.SKILLS_TESTING, grantsAll))).toBe(
      all(TRAINING_ADMIN_AREAS) - 1
    );
    expect(all(trainingAdminAreasFor(PracticalSkillsMethod.SHIFT_SIGNOFFS, grantsAll))).toBe(
      all(TRAINING_ADMIN_AREAS) - 2
    );
  });

  // A bookmark or attention link to a hidden destination must not open a
  // screen the department switched off.
  it('sends a link to a hidden destination to its area instead', () => {
    const areas = trainingAdminAreasFor(PracticalSkillsMethod.SHIFT_SIGNOFFS, grantsAll);
    expect(resolveTrainingAdminLocation('evaluations', 'tests', areas)).toEqual({
      area: 'evaluations',
      tab: 'skill-evaluations',
    });
    expect(resolveTrainingAdminLocation(null, 'templates', areas)).toEqual({ area: 'dashboard', tab: 'overview' });
  });

  it('offers the setting itself under Settings & Data', () => {
    expect(resolveTrainingAdminLocation('settings', 'practical-skills')).toEqual({
      area: 'settings',
      tab: 'practical-skills',
    });
  });
});

describe('destinations needing more than training.manage', () => {
  const settingsIds = (check: (permission: string) => boolean) =>
    trainingAdminAreasFor(null, check)
      .find((area) => area.id === 'settings')
      ?.destinations.map((destination) => destination.id);

  // The compliance configuration takes compliance.manage; anyone without it
  // would be turned away by the page the link opens.
  it('offers Compliance Settings to a viewer who may change it', () => {
    expect(settingsIds(grantsOnly('training.manage', 'compliance.manage'))).toContain('compliance-settings');
    expect(settingsIds(grantsOnly('training.manage', 'settings.manage'))).not.toContain('compliance-settings');
  });

  it('leaves Compliance Settings out for training.manage alone', () => {
    expect(settingsIds(grantsOnly('training.manage'))).toEqual([
      'manual-entry',
      'practical-skills',
      'member-visibility',
      'session-waivers',
      'shift-evaluations',
      'categories',
      'requirements-link',
      'integrations',
      'import',
      'metrics',
    ]);
  });

  it('sends a link to a destination the viewer may not open to its area instead', () => {
    const areas = trainingAdminAreasFor(null, grantsOnly('training.manage'));
    expect(resolveTrainingAdminLocation('settings', 'compliance-settings', areas)).toEqual({
      area: 'settings',
      tab: 'manual-entry',
    });
  });

  it('gates nothing that declares no extra permission', () => {
    const ungated = TRAINING_ADMIN_AREAS.flatMap((area) => area.destinations).filter((d) => !d.anyPermission);
    expect(ungated.every((destination) => isPermittedDestination(destination, () => false))).toBe(true);
    expect(ungated).toHaveLength(TRAINING_ADMIN_AREAS.flatMap((area) => area.destinations).length - 1);
  });
});

describe('at a shared station', () => {
  // The server refuses department settings there, whoever is signed in.
  it('leaves out settings, knowledge test answers and other members’ waivers, and keeps the rest', () => {
    const areas = trainingAdminAreasFor(null, grantsAll, true);
    expect(areas.find((area) => area.id === 'settings')?.destinations.map((d) => d.id)).toEqual(['shift-evaluations']);
    const closed = [
      'knowledge-tests',
      'waivers',
      'waiver-requests',
      'waiver-report',
      'submissions',
      // A session is an event, and creating one tells everybody it is for.
      'sessions',
      'attestations',
      'qualifications',
      'instructors',
      // Credit for a course can grant a qualification.
      'course-links',
      'double-credit',
      // What members must do, and an officer's decisions about them.
      'cohorts',
      'requirements',
      'pipelines',
      'skill-evaluations',
      'templates',
      'recertification',
      'competency',
      'multi-agency',
      // What members said of a course, and how they scored in it.
      'effectiveness',
      // How every member stands, on one screen.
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
    const others = (list: typeof areas) =>
      list
        .filter((area) => area.id !== 'settings')
        .flatMap((area) => area.destinations.map((destination) => destination.id));
    expect(others(areas)).toEqual(others(trainingAdminAreasFor(null, grantsAll)).filter((id) => !closed.includes(id)));
  });

  it('opens on the first page left when the one asked for is closed', () => {
    const areas = trainingAdminAreasFor(null, grantsAll, true);
    expect(areas.map((area) => area.id)).not.toContain('dashboard');
    const landing = { area: 'records', tab: 'shift-reports' };
    expect(resolveTrainingAdminLocation(null, null, areas)).toEqual(landing);
    expect(resolveTrainingAdminLocation('dashboard', 'overview', areas)).toEqual(landing);
    expect(resolveTrainingAdminLocation('compliance', 'annual-report', areas)).toEqual(landing);
  });
});

describe('the Requirements link under Settings & Data', () => {
  // Officers look for setup under Settings & Data; the requirements are
  // managed under Curriculum, so that is where the link must land.
  it('is offered on the hub permission alone', () => {
    const settings = trainingAdminAreasFor(null, grantsOnly('training.manage')).find((area) => area.id === 'settings');
    expect(settings?.destinations.map((destination) => destination.id)).toContain('requirements-link');
  });

  it('links to Curriculum → Requirements', () => {
    const params = new URLSearchParams(REQUIREMENTS_HREF.split('?')[1] ?? '');
    expect(REQUIREMENTS_HREF.split('?')[0]).toBe('/training/admin');
    expect(resolveTrainingAdminLocation(params.get('page'), params.get('tab'))).toEqual({
      area: 'curriculum',
      tab: 'requirements',
    });
  });

  it('keeps Curriculum’s own Requirements destination where it was', () => {
    expect(resolveTrainingAdminLocation(null, 'requirements')).toEqual({ area: 'curriculum', tab: 'requirements' });
    expect(resolveTrainingAdminLocation(null, 'requirements-link')).toEqual({
      area: 'settings',
      tab: 'requirements-link',
    });
  });
});
