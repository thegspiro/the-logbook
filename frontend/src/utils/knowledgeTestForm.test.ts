import { describe, expect, it } from 'vitest';
import {
  defaultQuestionConfig,
  knowledgeQuestionLabels,
  newQuestion,
  questionPayload,
  questionProblem,
} from './knowledgeTestForm';
import type { QuestionForm } from './knowledgeTestForm';

function withPrompt<T extends QuestionForm>(form: T): T {
  return { ...form, prompt: 'Question' };
}

describe('knowledge test question forms', () => {
  it('creates independent defaults and a label for all 19 types', () => {
    const types = Object.keys(knowledgeQuestionLabels) as QuestionForm['type'][];
    expect(types).toHaveLength(19);
    for (const type of types) {
      const form = newQuestion(type);
      expect(form.config).toEqual(defaultQuestionConfig(type));
      expect(form.config).not.toBe(newQuestion(type).config);
      expect(questionProblem(form)).toBe('Write the question');
    }
  });

  it('serializes creation settings without fabricating choices or an answer key', () => {
    const form = {
      ...newQuestion('file_upload'),
      prompt: '  Upload a video  ',
      scenario_id: 'scene-1',
      scenario_position: 2,
      scoring_mode: 'partial' as const,
    };
    expect(questionProblem(form)).toBeNull();
    expect(questionPayload(form)).toMatchObject({
      prompt: 'Upload a video',
      question_type: 'file_upload',
      options: [],
      config: { accepted_kinds: ['image', 'video'], max_files: 1, rubric: null },
      scenario_id: 'scene-1',
      scenario_position: 2,
      scoring_mode: 'partial',
    });
  });

  it('requires each inline blank to appear exactly once', () => {
    const form = newQuestion('fill_in_blank');
    form.config.blanks = [{ id: 'agent', accepted_answers: ['water'], case_sensitive: false }];
    expect(questionProblem({ ...form, prompt: 'Use {{ agent }}.' })).toBeNull();
    expect(questionProblem({ ...form, prompt: 'Use {{agent}} or {{agent}}.' })).toBe(
      'Put each blank in the question exactly once as {{id}}'
    );
  });

  it('requires a selectable target and a range containing at least one selectable rating', () => {
    const form = withPrompt(newQuestion('rating_scale'));
    form.config = { ...form.config, min: 1, max: 5, step: 2, graded: true, target: 4 };
    expect(questionProblem(form)).toBe('Set a target value that members can select on the rating scale');
    form.config.target = 3;
    expect(questionProblem(form)).toBeNull();
    form.config = { ...form.config, target: null, accept_min: 3.1, accept_max: 4.9 };
    expect(questionProblem(form)).toBe('Include at least one selectable rating in the acceptable range');
    form.config.accept_min = 2.9;
    expect(questionProblem(form)).toBeNull();
    form.config = { ...form.config, step: 0.1, target: 1.3, accept_min: null, accept_max: null };
    expect(questionProblem(form)).toBeNull();
  });

  it('validates hotspot images and normalized geometry', () => {
    const form = withPrompt(newQuestion('hotspot'));
    expect(questionProblem(form)).toBe('This question type needs an image');
    form.image_url = 'https://example.org/truck.jpg';
    expect(questionProblem(form)).toBeNull();
    form.config.regions = [{ id: 'target', shape: 'rect', x: 0.9, y: 0.5, width: 0.2, height: 0.2 }];
    expect(questionProblem(form)).toBe('Enter 1 to 20 valid target regions with distinct IDs');
  });

  it('checks calculated number ranges without evaluating author formulas in the browser', () => {
    const form = withPrompt(newQuestion('calculated_numeric'));
    // Without it a member is asked to calculate from a number they never see.
    expect(questionProblem(form)).toBe('Put {{x}} in the question, or members cannot see its value');
    form.prompt = 'Friction loss for {{x}} feet and {{y}} gpm?';
    expect(questionProblem(form)).toBe('The question uses {{y}}, which is not one of its variables');
    form.prompt = 'Friction loss for {{x}} feet?';
    expect(questionProblem(form)).toBeNull();
    form.config.variables = [{ name: 'x', min: 1.1, max: 1.9, decimals: 0 }];
    expect(questionProblem(form)).toMatch(/valid ranges/);
  });

  it('rejects a highlight question with no marked span and evidence with no accepted kind', () => {
    expect(questionProblem(withPrompt(newQuestion('highlight_text')))).toMatch(/mark a span/);
    const form = withPrompt(newQuestion('file_upload'));
    form.config.accepted_kinds = [];
    expect(questionProblem(form)).toBe('Choose at least one accepted file kind');
  });
});
