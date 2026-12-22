import { describe, expect, it } from 'vitest';
import { STARTER_TEMPLATES } from './formConstants';

describe('Membership Interest starter template', () => {
  const fields = STARTER_TEMPLATES.find(({ id }) => id === 'membership-interest')?.fields;

  it('offers yes and no for the required Previous Fire/EMS Experience question', () => {
    expect(fields?.find(({ label }) => label === 'Previous Fire/EMS Experience')).toMatchObject({
      field_type: 'radio',
      required: true,
      options: [
        { value: 'yes', label: 'Yes' },
        { value: 'no', label: 'No' },
      ],
    });
  });

  it('offers multiple labeled choices for the required Availability question', () => {
    expect(fields?.find(({ label }) => label === 'Availability')).toMatchObject({
      field_type: 'select',
      required: true,
      options: [
        { value: 'weekdays', label: 'Weekdays' },
        { value: 'weekday_evenings', label: 'Weekday evenings' },
        { value: 'weekends', label: 'Weekends' },
        { value: 'flexible', label: 'Flexible' },
        { value: 'other', label: 'Other' },
      ],
    });
  });
});

// A choice question with no options renders nothing to choose, so a required
// one can never be answered and the form made from the template cannot be
// submitted until an officer finds and fills in each one.
describe('every starter template choice question', () => {
  const choiceQuestions = STARTER_TEMPLATES.flatMap(({ id, fields }) =>
    fields
      .filter(({ field_type }) => ['select', 'radio', 'checkbox', 'multiselect'].includes(field_type))
      .map((field) => ({ template: id, ...field }))
  );

  it.each(choiceQuestions.map((q) => [`${q.template}: ${q.label}`, q] as const))('%s offers options', (_, question) => {
    const minimum = question.field_type === 'checkbox' ? 1 : 2;
    expect(question.options?.length ?? 0).toBeGreaterThanOrEqual(minimum);
  });

  it('gives each option of a question its own value', () => {
    for (const question of choiceQuestions) {
      const values = (question.options ?? []).map(({ value }) => value);
      expect(new Set(values).size).toBe(values.length);
    }
  });
});

// A signed-in member's name is saved with their answers, and the description
// is printed at the top of the form, so a template must not promise anonymity.
describe('every starter template description', () => {
  it.each(STARTER_TEMPLATES.map(({ id, description }) => [id, description] as const))(
    '%s does not promise anonymity',
    (_, description) => {
      expect(description).not.toMatch(/anonym/i);
    }
  );
});
