import { describe, it, expect } from 'vitest';
import { groupRecordsByPhase, requirementTarget, requirementAction } from './pipelineProgress';
import type {
  ProgramPhase,
  ProgramRequirement,
  RequirementProgressRecord,
  TrainingRequirementEnhanced,
} from '../types/training';

function record(
  requirement: Partial<TrainingRequirementEnhanced> | undefined,
  progress_value = 0
): RequirementProgressRecord {
  return {
    id: 'rp',
    enrollment_id: 'enr',
    requirement_id: 'req',
    status: 'in_progress',
    progress_value,
    progress_percentage: 0,
    created_at: '',
    updated_at: '',
    ...(requirement ? { requirement: requirement as TrainingRequirementEnhanced } : {}),
  };
}

describe('requirementTarget', () => {
  it('counts hours toward the required total', () => {
    expect(requirementTarget(record({ requirement_type: 'hours', required_hours: 24 }, 12))).toBe('12 / 24 hrs');
  });

  it('trims a whole-number decimal but keeps a fractional one', () => {
    expect(requirementTarget(record({ requirement_type: 'hours', required_hours: 24 }, 12.5))).toBe('12.5 / 24 hrs');
  });

  it('counts shifts and calls', () => {
    expect(requirementTarget(record({ requirement_type: 'shifts', required_shifts: 3 }, 2))).toBe('2 / 3 shifts');
    expect(requirementTarget(record({ requirement_type: 'calls', required_calls: 10 }, 4))).toBe('4 / 10 calls');
    expect(requirementTarget(record({ requirement_type: 'evaluated_shifts', required_shifts: 10 }, 3))).toBe(
      '3 / 10 evaluated shifts'
    );
    expect(requirementTarget(record({ requirement_type: 'transports', required_transports: 20 }, 4))).toBe(
      '4 / 20 transports'
    );
    expect(requirementTarget(record({ requirement_type: 'refusals', required_refusals: 5 }, 2))).toBe('2 / 5 refusals');
  });

  it('counts evaluated calls apart from the calls shift reports credit', () => {
    expect(requirementTarget(record({ requirement_type: 'evaluated_calls', required_calls: 25 }, 7))).toBe(
      '7 / 25 calls on evaluations'
    );
    expect(requirementAction(record({ requirement_type: 'evaluated_calls' }))).toMatch(/shift evaluations/);
  });

  it('counts completed courses over the required list length', () => {
    expect(requirementTarget(record({ requirement_type: 'courses', required_courses: ['a', 'b', 'c', 'd'] }, 1))).toBe(
      '1 / 4 courses'
    );
  });

  it('shows the passing threshold for a knowledge test', () => {
    expect(requirementTarget(record({ requirement_type: 'knowledge_test', passing_score: 70 }))).toBe('Pass ≥ 70%');
  });

  it('returns null for status-only types and when the target is missing', () => {
    expect(requirementTarget(record({ requirement_type: 'skills_evaluation' }))).toBeNull();
    expect(requirementTarget(record({ requirement_type: 'certification' }))).toBeNull();
    expect(requirementTarget(record({ requirement_type: 'checklist' }))).toBeNull();
    expect(requirementTarget(record({ requirement_type: 'hours' }))).toBeNull(); // no required_hours
    expect(requirementTarget(record(undefined))).toBeNull();
  });
});

describe('requirementAction', () => {
  it('gives an imperative hint per requirement type', () => {
    expect(requirementAction(record({ requirement_type: 'hours' }))).toMatch(/attend/i);
    expect(requirementAction(record({ requirement_type: 'skills_evaluation' }))).toMatch(/signed off/i);
    expect(requirementAction(record({ requirement_type: 'certification' }))).toMatch(/certification/i);
    expect(requirementAction(record({ requirement_type: 'knowledge_test' }))).toMatch(/test/i);
    expect(requirementAction(record({ requirement_type: 'checklist' }))).toMatch(/checklist/i);
  });

  it('returns null when the requirement is not loaded', () => {
    expect(requirementAction(record(undefined))).toBeNull();
  });
});

describe('groupRecordsByPhase', () => {
  it("lists each group in the program's own order, not the order the records arrive in", () => {
    const link = (requirement_id: string, phase_id?: string) =>
      ({ requirement_id, ...(phase_id ? { phase_id } : {}) }) as ProgramRequirement;
    const phase = { id: 'ph-1', phase_number: 1 } as ProgramPhase;
    const arrived = ['exam', 'extra-b', 'classes', 'extra-a'].map((requirement_id) => ({
      ...record(undefined),
      requirement_id,
    }));

    const groups = groupRecordsByPhase(
      arrived,
      [phase],
      [link('classes', 'ph-1'), link('exam', 'ph-1'), link('extra-a'), link('extra-b')]
    );

    expect(groups.map((g) => g.records.map((r) => r.requirement_id))).toEqual([
      ['classes', 'exam'],
      ['extra-a', 'extra-b'],
    ]);
  });
});
