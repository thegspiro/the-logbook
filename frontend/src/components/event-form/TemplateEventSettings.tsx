/**
 * The event form's own settings on the template form: the department's event
 * category, who a mandatory event is mandatory for, the RSVP answers offered
 * and guest sign-in. Worded as the event form words them, because an event
 * made from the template opens with what is chosen here.
 */

import React from 'react';
import type { RSVPStatus } from '../../types/event';
import { RSVPStatus as RSVPStatusEnum } from '../../constants/enums';
import type { TemplateEventChoices } from '../../hooks/useTemplateEventChoices';
import { FIELD_ERROR_CLASS } from '../ux/FormField';
import type { MandatoryScope } from './eventFormTypes';

export const TEMPLATE_CATEGORY_ID = 'template-custom-category';
export const TEMPLATE_MANDATORY_TYPE_FIRST_ID = 'template-mandatory-type-first';
const MANDATORY_ERROR_ID = 'template-mandatory-for-error';

const ROW_CLASS = 'touch:min-h-11 flex items-center gap-3';
const ROW_LABEL_CLASS = 'text-theme-text-primary text-sm';

interface TemplateCategoryFieldProps {
  value: string;
  /** The stored category, which stays on offer after another is picked. */
  saved?: string | null | undefined;
  onChange: (value: string) => void;
  choices: TemplateEventChoices;
  labelClass: string;
  selectClass: string;
}

/** Drawn only where there is a category to choose, as on the event form. */
export const TemplateCategoryField: React.FC<TemplateCategoryFieldProps> = ({
  value,
  saved,
  onChange,
  choices,
  labelClass,
  selectClass,
}) => {
  const unlisted = saved && !choices.categories.some((c) => c.value === saved) ? saved : null;
  if (choices.categories.length === 0 && !unlisted) return null;
  return (
    <div>
      <label htmlFor={TEMPLATE_CATEGORY_ID} className={labelClass}>
        Event Category
      </label>
      <select
        id={TEMPLATE_CATEGORY_ID}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className={selectClass}
      >
        <option value="">None</option>
        {unlisted && (
          <option value={unlisted}>{choices.loaded ? `${unlisted} (no longer an event category)` : unlisted}</option>
        )}
        {choices.categories.map((category) => (
          <option key={category.value} value={category.value}>
            {category.label}
          </option>
        ))}
      </select>
    </div>
  );
};

interface TemplateMandatoryForProps {
  scope: MandatoryScope;
  onScopeChange: (scope: MandatoryScope) => void;
  types: readonly string[];
  /** The stored member types: one the department has removed keeps its box. */
  saved: readonly string[];
  onTypesChange: (types: string[]) => void;
  choices: TemplateEventChoices;
  error?: string | undefined;
  labelClass: string;
  checkboxClass: string;
}

export const TemplateMandatoryFor: React.FC<TemplateMandatoryForProps> = ({
  scope,
  onScopeChange,
  types,
  saved,
  onTypesChange,
  choices,
  error,
  labelClass,
  checkboxClass,
}) => {
  const boxes = [
    ...choices.membershipTypes,
    ...saved
      .filter((type) => !choices.membershipTypes.some((listed) => listed.value === type))
      .map((type) => ({ value: type, label: choices.loaded ? `${type} (not a current member type)` : type })),
  ];
  return (
    <fieldset className="space-y-1 pl-7" aria-describedby={error ? MANDATORY_ERROR_ID : undefined}>
      <legend className={labelClass}>Mandatory for</legend>
      {(
        [
          ['all', 'All members'],
          ['some', 'Only these member types'],
        ] as const
      ).map(([value, label]) => (
        <label key={value} className={ROW_CLASS}>
          <input
            type="radio"
            name="template-mandatory-scope"
            className={checkboxClass}
            checked={scope === value}
            onChange={() => onScopeChange(value)}
          />
          <span className={ROW_LABEL_CLASS}>{label}</span>
        </label>
      ))}
      {scope === 'some' && (
        <div className="flex flex-wrap gap-x-6 gap-y-1 pl-7">
          {boxes.map((type, index) => (
            <label key={type.value} className={ROW_CLASS}>
              <input
                type="checkbox"
                id={index === 0 ? TEMPLATE_MANDATORY_TYPE_FIRST_ID : `template-mandatory-type-${type.value}`}
                className={checkboxClass}
                checked={types.includes(type.value)}
                aria-invalid={error ? true : undefined}
                aria-describedby={error ? MANDATORY_ERROR_ID : undefined}
                onChange={(e) =>
                  onTypesChange(e.target.checked ? [...types, type.value] : types.filter((t) => t !== type.value))
                }
              />
              <span className={ROW_LABEL_CLASS}>{type.label}</span>
            </label>
          ))}
        </div>
      )}
      {error && (
        <p id={MANDATORY_ERROR_ID} className={`mt-1 text-sm ${FIELD_ERROR_CLASS}`}>
          {error}
        </p>
      )}
    </fieldset>
  );
};

const ANSWERS: { value: RSVPStatus; label: string }[] = [
  { value: RSVPStatusEnum.GOING, label: 'Going' },
  { value: RSVPStatusEnum.NOT_GOING, label: 'Not Going' },
  { value: RSVPStatusEnum.MAYBE, label: 'Maybe' },
];

interface TemplateRsvpAnswersProps {
  value: readonly RSVPStatus[];
  onChange: (value: RSVPStatus[]) => void;
  labelClass: string;
  checkboxClass: string;
}

export const TemplateRsvpAnswers: React.FC<TemplateRsvpAnswersProps> = ({
  value,
  onChange,
  labelClass,
  checkboxClass,
}) => (
  <fieldset>
    <legend className={labelClass}>RSVP Status Options</legend>
    <div className="flex flex-wrap gap-x-6 gap-y-1">
      {ANSWERS.map((answer) => (
        <label key={answer.value} className={ROW_CLASS}>
          <input
            type="checkbox"
            className={checkboxClass}
            checked={value.includes(answer.value)}
            // The last one stays: members need some way to answer.
            disabled={value.length === 1 && value[0] === answer.value}
            onChange={(e) =>
              onChange(e.target.checked ? [...value, answer.value] : value.filter((v) => v !== answer.value))
            }
          />
          <span className={ROW_LABEL_CLASS}>{answer.label}</span>
        </label>
      ))}
    </div>
  </fieldset>
);

interface TemplateGuestSignInProps {
  allowed: boolean;
  createsProspects: boolean;
  onChange: (allowed: boolean, createsProspects: boolean) => void;
  checkboxClass: string;
}

export const TemplateGuestSignIn: React.FC<TemplateGuestSignInProps> = ({
  allowed,
  createsProspects,
  onChange,
  checkboxClass,
}) => (
  <div className="space-y-2">
    <label className={ROW_CLASS}>
      <input
        type="checkbox"
        className={checkboxClass}
        checked={allowed}
        // Off clears the pipeline follow-up too, which cannot run without it.
        onChange={(e) => onChange(e.target.checked, e.target.checked && createsProspects)}
      />
      <span className={ROW_LABEL_CLASS}>Allow guest (non-member) sign-in</span>
    </label>
    {allowed && (
      <div className="space-y-2 pl-7">
        <p className="text-theme-text-muted text-sm">
          Anyone who scans the event&apos;s guest QR code can record their attendance without an account. Use this for
          interest nights and open houses, not internal meetings.
        </p>
        <label className={ROW_CLASS}>
          <input
            type="checkbox"
            className={checkboxClass}
            checked={createsProspects}
            onChange={(e) => onChange(true, e.target.checked)}
          />
          <span className={ROW_LABEL_CLASS}>Add guests to the prospective members pipeline</span>
        </label>
      </div>
    )}
  </div>
);
