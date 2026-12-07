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
