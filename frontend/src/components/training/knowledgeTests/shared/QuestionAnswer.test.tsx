import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { QuestionAnswer } from './QuestionAnswer';
import type { KnowledgeQuestionDelivered } from '@/types/knowledgeTest';

const question: KnowledgeQuestionDelivered = {
  id: 'q',
  prompt: 'Describe the scene',
  question_type: 'open_ended',
  options: [],
  points: 1,
  config: { max_length: 20_000 },
  image_url: null,
  scenario: null,
  locked: false,
};

it.each([
  ['a'.repeat(20_000), 'a'.repeat(19_998)],
  ['"'.repeat(10_000), '"'.repeat(9_999)],
  ['🙂'.repeat(2_000), '🙂'.repeat(1_666)],
])('limits input to the backend serialized answer budget', (typed, saved) => {
  const change = vi.fn();
  render(<QuestionAnswer question={question} answer={undefined} change={change} />);
  fireEvent.change(screen.getByRole('textbox', { name: 'Your answer' }), { target: { value: typed } });
  expect(change).toHaveBeenLastCalledWith(saved);
});

it('includes other blanks and the map overhead in the serialized answer budget', () => {
  const answer = Object.fromEntries(Array.from({ length: 16 }, (_, index) => [`b${index}`, 'é'.repeat(200)]));
  const change = vi.fn();
  render(
    <QuestionAnswer
      question={{
        ...question,
        question_type: 'fill_in_blank',
        prompt: '{{last}}',
        config: { blanks: [{ id: 'last' }] },
      }}
      answer={answer}
      change={change}
    />
  );
  fireEvent.change(screen.getByRole('textbox', { name: 'Blank 1' }), { target: { value: 'é'.repeat(200) } });
  expect(change).toHaveBeenLastCalledWith({ ...answer, last: 'é'.repeat(103) });
});
