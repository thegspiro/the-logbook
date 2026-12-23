import type {
  KnowledgeChoiceType,
  KnowledgeItem,
  KnowledgeQuestionAdmin,
  KnowledgeQuestionConfigMap,
  KnowledgeQuestionType,
  KnowledgeQuestionWrite,
  KnowledgeRegion,
  KnowledgeScoringMode,
  KnowledgeTestStatus,
  KnowledgeZone,
} from '../types/knowledgeTest';

export const knowledgeQuestionLabels = {
  single_choice: 'Single choice',
  multiple_choice: 'Multiple choice',
  true_false: 'True / false',
  image_based: 'Image-based choice',
  rating_scale: 'Rating scale',
  open_ended: 'Open-ended text',
  short_text: 'Short text',
  matching: 'Matching',
  ordering: 'Ordering',
  fill_in_blank: 'Fill in the blank',
  numeric: 'Numeric',
  hotspot: 'Image hotspot',
  categorization: 'Categorization',
  options_grid: 'Options grid',
  calculated_numeric: 'Calculated numeric',
  image_labeling: 'Image labeling',
  inline_dropdown: 'Inline dropdown',
  highlight_text: 'Highlight text',
  file_upload: 'File or video upload',
} satisfies Record<KnowledgeQuestionType, string>;

export const KNOWLEDGE_TEST_STATUS_LABELS = {
  draft: 'Draft',
  published: 'Published',
  archived: 'Archived',
} satisfies Record<KnowledgeTestStatus, string>;

export function isChoiceQuestion(type: KnowledgeQuestionType): type is KnowledgeChoiceType {
  return type === 'single_choice' || type === 'multiple_choice' || type === 'true_false' || type === 'image_based';
}

export function needsQuestionImage(type: KnowledgeQuestionType): boolean {
  return type === 'image_based' || type === 'hotspot' || type === 'image_labeling';
}

interface QuestionFormFields {
  prompt: string;
  options: { id?: string | undefined; text: string; correct: boolean; image_url?: string }[];
  explanation: string;
  points: string;
  active: boolean;
  category_id: string | null;
  scenario_id: string | null;
  scenario_position: number;
  scoring_mode: KnowledgeScoringMode | null;
  locked_progression: boolean;
  image_url: string;
}

export type QuestionForm = {
  [K in KnowledgeQuestionType]: QuestionFormFields & { type: K; config: KnowledgeQuestionConfigMap[K] };
}[KnowledgeQuestionType];

export function defaultQuestionConfig<K extends KnowledgeQuestionType>(type: K): KnowledgeQuestionConfigMap[K] {
  const item = (id: string): KnowledgeItem => ({ id, text: '' });
  const numeric = { tolerance: 0, tolerance_type: 'absolute' as const, unit: null };
  const configs: KnowledgeQuestionConfigMap = {
    single_choice: {},
    multiple_choice: {},
    true_false: {},
    image_based: { multiple: false },
    rating_scale: {
      min: 1,
      max: 5,
      step: 1,
      min_label: null,
      max_label: null,
      graded: false,
      target: null,
      accept_min: null,
      accept_max: null,
    },
    open_ended: { max_length: 5000, rubric: null },
    short_text: {
      accepted_answers: [''],
      match: 'exact',
      case_sensitive: false,
      manual_review: false,
      max_length: 500,
    },
    matching: {
      premises: [item('p1'), item('p2')],
      responses: [item('r1'), item('r2')],
      pairs: { p1: 'r1', p2: 'r2' },
    },
    ordering: { items: [item('step1'), item('step2')] },
    fill_in_blank: { blanks: [{ id: 'blank1', accepted_answers: [''], case_sensitive: false }], manual_review: false },
    numeric: { ...numeric, answer: 0, manual_review: false },
    hotspot: {
      regions: [{ id: 'region1', shape: 'rect', x: 0.25, y: 0.25, width: 0.5, height: 0.5 }],
      max_clicks: null,
    },
    categorization: {
      categories: [item('category1'), item('category2')],
      items: [
        { ...item('item1'), category_id: 'category1' },
        { ...item('item2'), category_id: 'category2' },
      ],
    },
    options_grid: { rows: [{ ...item('row1'), column_id: 'column1' }], columns: [item('column1'), item('column2')] },
    calculated_numeric: {
      ...numeric,
      formula: 'x',
      variables: [{ name: 'x', min: 1, max: 10, decimals: 0 }],
      answer_decimals: 2,
    },
    image_labeling: {
      zones: [{ id: 'zone1', x: 0.25, y: 0.25, width: 0.5, height: 0.5, label_id: 'label1' }],
      labels: [item('label1')],
    },
    inline_dropdown: {
      dropdowns: [{ id: 'dropdown1', options: [item('option1'), item('option2')], correct_option_id: 'option1' }],
    },
    highlight_text: { passage: '', unit: 'word' },
    file_upload: { rubric: null, accepted_kinds: ['image', 'video'], max_files: 1 },
  };
  return configs[type];
}

export const trueFalseOptions = (correctIsTrue: boolean) => [
  { text: 'True', correct: correctIsTrue },
  { text: 'False', correct: !correctIsTrue },
];

export function newQuestion(): Extract<QuestionForm, { type: 'single_choice' }>;
export function newQuestion<K extends KnowledgeQuestionType>(type: K): Extract<QuestionForm, { type: K }>;
export function newQuestion(type: KnowledgeQuestionType = 'single_choice'): QuestionForm {
  return {
    prompt: '',
    type,
    config: defaultQuestionConfig(type),
    options:
      type === 'true_false'
        ? trueFalseOptions(true)
        : isChoiceQuestion(type)
          ? [
              { text: '', correct: true },
              { text: '', correct: false },
            ]
          : [],
    explanation: '',
    points: '1',
    active: true,
    category_id: null,
    scenario_id: null,
    scenario_position: 0,
    scoring_mode: null,
    locked_progression: false,
    image_url: '',
  } as QuestionForm;
}

export function questionFrom(q: KnowledgeQuestionAdmin): QuestionForm {
  return {
    prompt: q.prompt,
    type: q.question_type,
    config: structuredClone(q.config),
    options: q.options.map((o) => ({
      id: o.id,
      text: o.text,
      correct: o.correct,
      ...(o.image_url && { image_url: o.image_url }),
    })),
    explanation: q.explanation || '',
    points: String(q.points),
    active: q.active,
    category_id: q.category_id,
    scenario_id: q.scenario_id,
    scenario_position: q.scenario_position,
    scoring_mode: q.scoring_mode,
    locked_progression: q.locked_progression,
    image_url: q.image_url || '',
  } as QuestionForm;
}

export function questionPayload(form: QuestionForm): KnowledgeQuestionWrite {
  return {
    prompt: form.prompt.trim(),
    question_type: form.type,
    config: form.config,
    options: form.options.map((o) => ({
      ...o,
      text: o.text.trim(),
      image_url: o.image_url?.trim() || null,
    })),
    explanation: form.explanation.trim() || null,
    points: Number(form.points),
    active: form.active,
    category_id: form.category_id,
    scenario_id: form.scenario_id,
    scenario_position: form.scenario_position,
    scoring_mode: form.scoring_mode,
    locked_progression: form.locked_progression,
    image_url: form.image_url.trim() || null,
  } as KnowledgeQuestionWrite;
}

const validId = /^[A-Za-z0-9_-]{1,36}$/;
const variableName = /^[A-Za-z_][A-Za-z0-9_]{0,29}$/;
const inRange = (n: number, min: number, max: number) => Number.isFinite(n) && n >= min && n <= max;
const integerInRange = (n: number, min: number, max: number) => Number.isInteger(n) && inRange(n, min, max);
const unique = (values: readonly string[]) => new Set(values).size === values.length;
const idsValid = (values: { id: string }[]) =>
  values.every(({ id }) => validId.test(id)) && unique(values.map(({ id }) => id));
const hasId = (items: KnowledgeItem[], id: string | undefined) => items.some((item) => item.id === id);
const validItems = (items: KnowledgeItem[], min: number, max: number) =>
  inRange(items.length, min, max) && idsValid(items) && items.every(({ text }) => text.trim() && text.length <= 1000);
const validAnswers = (answers: string[], maxCount: number, maxLength: number) =>
  inRange(answers.length, 1, maxCount) &&
  answers.every((answer) => inRange(answer.trim().replace(/\s+/g, ' ').length, 1, maxLength));
const fits = (text: string | null, max: number) => text === null || text.length <= max;

export function questionPromptTokens(prompt: string): string[] {
  return [...prompt.matchAll(/\{\{\s*([A-Za-z0-9_-]{1,36})\s*\}\}/g)].flatMap((match) => match[1] ?? []);
}

function tokensMatch(prompt: string, ids: string[]): boolean {
  const tokens = questionPromptTokens(prompt);
  return tokens.length === ids.length && unique(tokens) && ids.every((id) => tokens.includes(id));
}

function validImageUrl(value: string): boolean {
  if (value.length > 2000 || !/^https?:\/\//i.test(value)) return false;
  try {
    const url = new URL(value);
    return Boolean(url.hostname) && !url.username && !url.password;
  } catch {
    return false;
  }
}

function validRect(rect: Omit<KnowledgeZone, 'id'>): boolean {
  return (
    inRange(rect.x, 0, 1) &&
    inRange(rect.y, 0, 1) &&
    rect.width > 0 &&
    rect.height > 0 &&
    inRange(rect.width, 0, 1) &&
    inRange(rect.height, 0, 1) &&
    rect.x + rect.width <= 1 + 1e-9 &&
    rect.y + rect.height <= 1 + 1e-9
  );
}

function validRegion(region: KnowledgeRegion): boolean {
  if (!fits(region.label ?? null, 200)) return false;
  switch (region.shape) {
    case 'rect':
      return validRect(region);
    case 'circle':
      return inRange(region.x, 0, 1) && inRange(region.y, 0, 1) && region.radius > 0 && region.radius <= 1;
    case 'polygon':
      return (
        inRange(region.points.length, 3, 50) && region.points.every(([x, y]) => inRange(x, 0, 1) && inRange(y, 0, 1))
      );
  }
}

function choiceProblem(form: QuestionForm): string | null {
  const texts = form.options.map((o) => o.text.trim());
  if (form.type === 'true_false' && texts.length !== 2) return 'A true/false question needs exactly two options';
  if (!inRange(texts.length, 2, 10)) return 'Enter 2 to 10 options';
  if (texts.some((t) => !t)) return 'Every option needs text';
  if (texts.some((t) => t.length > 1000)) return 'An option can contain up to 1,000 characters';
  if (!unique(texts.map((t) => t.toLowerCase()))) return 'Two options have the same text';
  const ids = form.options.flatMap((option) => option.id || []);
  if (!unique(ids) || ids.some((id) => id.length > 36)) return 'Option IDs must be distinct and at most 36 characters';
  if (form.options.some((option) => option.image_url?.trim() && !validImageUrl(option.image_url.trim())))
    return 'Enter a valid HTTP or HTTPS URL for every option image';
  const correct = form.options.filter((o) => o.correct).length;
  const multiple = form.type === 'multiple_choice' || (form.type === 'image_based' && form.config.multiple);
  if (multiple && correct < 1) return 'Mark at least one correct answer';
  if (!multiple && correct !== 1) return 'Mark the one correct answer';
  return null;
}

function configProblem(form: QuestionForm): string | null {
  switch (form.type) {
    case 'single_choice':
    case 'multiple_choice':
    case 'true_false':
    case 'image_based':
      return choiceProblem(form);
    case 'rating_scale': {
      const { min, max, step, min_label, max_label, graded, target, accept_min, accept_max } = form.config;
      if (
        !integerInRange(min, -100, 100) ||
        !integerInRange(max, -100, 100) ||
        min >= max ||
        step <= 0 ||
        !inRange(step, 0, 100) ||
        (max - min) / step > 100
      )
        return 'Set a rating range from -100 to 100 with at most 100 steps';
      if (!fits(min_label, 100) || !fits(max_label, 100)) return 'Rating labels can contain up to 100 characters';
      if (!graded) return null;
      if (target === null && (accept_min === null || accept_max === null))
        return 'Set a target value or an acceptable range';
      if (
        [target, accept_min, accept_max].some((n) => n !== null && !inRange(n, min, max)) ||
        (accept_min !== null && accept_max !== null && accept_min > accept_max)
      )
        return 'Set an answer within the rating scale';
      const choices = Array.from({ length: Math.min(101, Math.floor((max - min) / step + 1e-9) + 1) }, (_, index) =>
        Number((min + index * step).toFixed(10))
      );
      if (target !== null && !choices.some((choice) => Math.abs(choice - target) <= 1e-9))
        return 'Set a target value that members can select on the rating scale';
      if (
        accept_min !== null &&
        accept_max !== null &&
        !choices.some((choice) => choice >= accept_min - 1e-9 && choice <= accept_max + 1e-9)
      )
        return 'Include at least one selectable rating in the acceptable range';
      return null;
    }
    case 'open_ended':
      if (!integerInRange(form.config.max_length, 1, 20000)) return 'Set a response limit of 1 to 20,000 characters';
      return fits(form.config.rubric, 5000) ? null : 'The rubric can contain up to 5,000 characters';
    case 'short_text':
      if (!validAnswers(form.config.accepted_answers, 50, 500))
        return 'Enter 1 to 50 accepted answers of up to 500 characters each';
      return integerInRange(form.config.max_length, 1, 2000) ? null : 'Set a response limit of 1 to 2,000 characters';
    case 'matching': {
      const { premises, responses, pairs } = form.config;
      if (!validItems(premises, 2, 20) || !validItems(responses, 2, 30) || !idsValid([...premises, ...responses]))
        return 'Enter 2 to 20 prompts and 2 to 30 responses with distinct IDs and text';
      if (Object.keys(pairs).length !== premises.length || premises.some(({ id }) => !hasId(responses, pairs[id])))
        return 'Match every prompt to a response';
      return null;
    }
    case 'ordering':
      return validItems(form.config.items, 2, 20) ? null : 'Enter 2 to 20 steps with text and distinct IDs';
    case 'fill_in_blank': {
      const { blanks } = form.config;
      if (
        !inRange(blanks.length, 1, 20) ||
        !idsValid(blanks) ||
        blanks.some((blank) => !validAnswers(blank.accepted_answers, 20, 200))
      )
        return 'Enter 1 to 20 blanks with distinct IDs and accepted answers';
      return tokensMatch(
        form.prompt,
        blanks.map(({ id }) => id)
      )
        ? null
        : 'Put each blank in the question exactly once as {{id}}';
    }
    case 'numeric':
      if (!inRange(form.config.answer, -1e12, 1e12)) return 'Enter a numeric answer between −1 trillion and 1 trillion';
      return inRange(form.config.tolerance, 0, 1e12) && fits(form.config.unit, 30)
        ? null
        : 'Set a tolerance from 0 to 1 trillion and a unit of up to 30 characters';
    case 'hotspot': {
      const { regions, max_clicks } = form.config;
      if (!inRange(regions.length, 1, 20) || !idsValid(regions) || !regions.every(validRegion))
        return 'Enter 1 to 20 valid target regions with distinct IDs';
      return max_clicks === null || integerInRange(max_clicks, regions.length, 40)
        ? null
        : 'Allow at least one click per region, up to 40 clicks';
    }
    case 'categorization': {
      const { categories, items } = form.config;
      if (!validItems(categories, 2, 10) || !validItems(items, 2, 40))
        return 'Enter 2 to 10 categories and 2 to 40 items, with text and distinct IDs in each list';
      return items.every((item) => hasId(categories, item.category_id)) ? null : 'Assign every item to a category';
    }
    case 'options_grid': {
      const { rows, columns } = form.config;
      if (!validItems(rows, 1, 30) || !validItems(columns, 2, 10))
        return 'Enter 1 to 30 rows and 2 to 10 columns, with text and distinct IDs in each list';
      return rows.every((row) => hasId(columns, row.column_id)) ? null : 'Mark the correct column for each row';
    }
    case 'calculated_numeric': {
      const { variables, formula, tolerance, unit, answer_decimals } = form.config;
      if (!formula.trim() || formula.length > 500) return 'Enter a formula of up to 500 characters';
      if (
        !inRange(variables.length, 1, 10) ||
        !unique(variables.map(({ name }) => name)) ||
        variables.some(
          ({ name, min, max, decimals }) =>
            !variableName.test(name) ||
            !inRange(min, -1e9, 1e9) ||
            !inRange(max, min, 1e9) ||
            !integerInRange(decimals, 0, 4) ||
            (decimals === 0 && Math.ceil(min) > Math.floor(max))
        )
      )
        return 'Enter 1 to 10 uniquely named variables with valid ranges and 0 to 4 decimal places';
      const shown = questionPromptTokens(form.prompt);
      const unknown = shown.find((token) => !variables.some(({ name }) => name === token));
      if (unknown) return `The question uses {{${unknown}}}, which is not one of its variables`;
      const hidden = variables.find(({ name }) => !shown.includes(name));
      if (hidden) return `Put {{${hidden.name}}} in the question, or members cannot see its value`;
      return inRange(tolerance, 0, 1e12) && fits(unit, 30) && integerInRange(answer_decimals, 0, 6)
        ? null
        : 'Set a tolerance from 0 to 1 trillion, a unit of up to 30 characters and 0 to 6 answer decimals';
    }
    case 'image_labeling': {
      const { zones, labels } = form.config;
      if (!inRange(zones.length, 1, 30) || !idsValid(zones) || !zones.every(validRect) || !validItems(labels, 1, 40))
        return 'Enter 1 to 30 valid drop zones and 1 to 40 labels';
      if (zones.some((zone) => !hasId(labels, zone.label_id)) || !unique(zones.map(({ label_id }) => label_id)))
        return 'Choose a different label for every drop zone';
      return null;
    }
    case 'inline_dropdown': {
      const { dropdowns } = form.config;
      if (
        !inRange(dropdowns.length, 1, 20) ||
        !idsValid(dropdowns) ||
        dropdowns.some(
          ({ options, correct_option_id }) => !validItems(options, 2, 10) || !hasId(options, correct_option_id)
        )
      )
        return 'Enter 1 to 20 dropdowns with distinct IDs, 2 to 10 options each and a correct option';
      return tokensMatch(
        form.prompt,
        dropdowns.map(({ id }) => id)
      )
        ? null
        : 'Put each dropdown in the question exactly once as {{id}}';
    }
    case 'highlight_text':
      return form.config.passage.length <= 10000 && /\[\[[\s\S]+?\]\]/.test(form.config.passage)
        ? null
        : 'Enter a passage of up to 10,000 characters and mark a span with [[double brackets]]';
    case 'file_upload':
      if (form.config.accepted_kinds.length === 0) return 'Choose at least one accepted file kind';
      if (!integerInRange(form.config.max_files, 1, 5)) return 'Allow 1 to 5 files per response';
      return fits(form.config.rubric, 5000) ? null : 'The rubric can contain up to 5,000 characters';
  }
}

export function questionProblem(form: QuestionForm): string | null {
  if (!form.prompt.trim()) return 'Write the question';
  if (form.prompt.length > 10000) return 'The question can contain up to 10,000 characters';
  const image = form.image_url.trim();
  if (needsQuestionImage(form.type) && !image) return 'This question type needs an image';
  if (image && !validImageUrl(image)) return 'Enter a valid HTTP or HTTPS image URL';
  if (!isChoiceQuestion(form.type) && form.options.length) return 'Only choice questions can have options';
  const problem = configProblem(form);
  if (problem) return problem;
  const points = Number(form.points);
  if (!Number.isFinite(points) || points <= 0) return 'Points must be more than 0';
  if (points > 100) return 'Points must be at most 100';
  if (form.explanation.length > 5000) return 'The explanation can contain up to 5,000 characters';
  if (!integerInRange(form.scenario_position, 0, 1000))
    return 'The scenario position must be a whole number from 0 to 1,000';
  return null;
}
