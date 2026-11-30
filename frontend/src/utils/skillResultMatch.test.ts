import { describe, expect, it } from 'vitest';
import type { CriterionResult, SectionResult } from '../types/skillsTesting';
import { findCriterionResult, findSectionResult } from './skillResultMatch';

describe('findCriterionResult', () => {
  const results: CriterionResult[] = [
    { criterion_id: 'c-1', criterion_label: 'Check seal', passed: true },
    { criterion_id: 'c-2', criterion_label: 'Check seal', passed: false },
  ];

  it('reads a step sharing its label from its own result', () => {
    expect(findCriterionResult(results, { id: 'c-2', label: 'Check seal' })?.passed).toBe(false);
  });

  it('falls back to the label only for a result with no id', () => {
    const legacy: CriterionResult[] = [{ criterion_id: '', criterion_label: 'Step', passed: false }];
    expect(findCriterionResult(legacy, { id: 'c-9', label: 'Step' })?.passed).toBe(false);
    expect(findCriterionResult(results, { id: 'c-9', label: 'Check seal' })).toBeUndefined();
  });
});

describe('findSectionResult', () => {
  it('reads a section sharing its name from its own result', () => {
    const results: SectionResult[] = [
      { section_id: 's-1', section_name: 'Part', criteria_results: [] },
      { section_id: 's-2', section_name: 'Part', criteria_results: [] },
    ];
    expect(findSectionResult(results, { id: 's-2', name: 'Part' })?.section_id).toBe('s-2');
  });
});
