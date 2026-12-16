import { render, screen, within } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import type { KnowledgeQuestionReviewed } from '@/types/knowledgeTest';
import { ReviewQuestion } from './ReviewQuestion';

const question: KnowledgeQuestionReviewed = {
  id: 'q',
  prompt: 'Describe your assessment.',
  question_type: 'open_ended',
  options: [],
  points: 1,
  config: { max_length: 500 },
  image_url: null,
  locked: true,
  scenario: {
    id: 's',
    title: 'Arrival',
    narrative: 'The scene is secure.',
    image_url: 'https://example.org/scene.jpg',
    locked: true,
  },
  answer_key: { rubric: 'Explain the approach.' },
  correct: null,
  points_awarded: null,
  grading_status: 'pending',
  feedback: null,
  correct_option_ids: [],
  explanation: null,
};

it('shows the scenario narrative and reference image with the question being graded', () => {
  render(
    <ol>
      <ReviewQuestion
        q={question}
        index={0}
        answer="Approach from the south."
        files={[]}
        attemptId="a"
        editable
        autoPoints={undefined}
        draft={undefined}
        change={vi.fn()}
      />
    </ol>
  );
  const scenario = within(screen.getByRole('region', { name: 'Scenario context' }));
  expect(scenario.getByText('Scenario: Arrival')).toBeInTheDocument();
  expect(scenario.getByText('The scene is secure.')).toBeInTheDocument();
  expect(scenario.getByRole('img', { name: 'Scenario reference' })).toHaveAttribute(
    'src',
    'https://example.org/scene.jpg'
  );
});
