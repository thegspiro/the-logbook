import { describe, expect, it, vi } from 'vitest';
import { screen } from '@testing-library/react';
import type { KnowledgeScenarioAdmin } from '@/types/knowledgeTest';
import { renderWithRouter } from '@/test/utils';
import { OwnedContentPanel } from './OwnedContentPanel';

const scenario = (id: string, title: string, questionIds: string[]): KnowledgeScenarioAdmin => ({
  id,
  test_id: 'test-1',
  bank_id: null,
  title,
  narrative: null,
  image_url: null,
  category_id: null,
  locked_progression: false,
  sort_order: 1,
  active: true,
  question_ids: questionIds,
});

describe('OwnedContentPanel scenario list', () => {
  it('counts one question in the singular and more in the plural', () => {
    renderWithRouter(
      <OwnedContentPanel
        questions={[]}
        scenarios={[scenario('s1', 'Basement fire', ['q1']), scenario('s2', 'Car fire', ['q2', 'q3'])]}
        categories={[]}
        saveQuestion={vi.fn()}
        deleteQuestion={vi.fn()}
        saveScenario={vi.fn()}
        deleteScenario={vi.fn()}
      />
    );
    expect(screen.getByText('1 question · Order 1')).toBeInTheDocument();
    expect(screen.getByText('2 questions · Order 1')).toBeInTheDocument();
  });
});
