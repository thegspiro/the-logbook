/**
 * The fields of a request to be excused: reason category, explanation and
 * supporting documents, each shown only when the department asks for it.
 * Rendered by the RSVP form's "Ask to be excused" section and by the waiver
 * card's dialog, from one `useExcuseRequestForm`.
 */

import React from 'react';
import { ErrorSummary, FormField } from '../ux';
import { EXCUSE_REQUEST_FIELDS, type ExcuseRequestForm } from '../../hooks/useExcuseRequestForm';
import { WAIVER_TEXT_MAX_LENGTH } from '../../utils/attendanceWaivers';
import { WaiverAttachmentField } from '../waivers/WaiverAttachmentField';
import { WaiverAttachmentMode } from '../../services/waiverAttachmentService';

interface ExcuseRequestFieldsProps {
  form: ExcuseRequestForm;
  disabled: boolean;
}

export const ExcuseRequestFields: React.FC<ExcuseRequestFieldsProps> = ({ form, disabled }) => {
  const { eligibility } = form;
  if (!eligibility) return null;
  return (
    <>
      <ErrorSummary items={form.summary} formError={form.formError} focusKey={form.summaryFocus} />

      {form.showCategory && (
        <FormField
          id={EXCUSE_REQUEST_FIELDS.category.id}
          label={EXCUSE_REQUEST_FIELDS.category.label}
          required={form.categoryRequired}
          optional={!form.categoryRequired}
          error={form.errors.category}
        >
          {(field) => (
            <select
              {...field}
              className="form-input"
              value={form.category}
              onChange={(e) => form.setCategory(e.target.value)}
              disabled={disabled}
            >
              <option value="">{form.categoryRequired ? 'Choose a category' : 'No category'}</option>
              {eligibility.categories.map((label) => (
                <option key={label} value={label}>
                  {label}
                </option>
              ))}
            </select>
          )}
        </FormField>
      )}

      {form.showReason && (
        <FormField
          id={EXCUSE_REQUEST_FIELDS.reason.id}
          label={EXCUSE_REQUEST_FIELDS.reason.label}
          required={form.reasonRequired}
          optional={!form.reasonRequired}
          error={form.errors.reason}
          maxLength={WAIVER_TEXT_MAX_LENGTH}
          count={form.reason.length}
          hint="Seen only by you and the officers who decide requests."
        >
          {(field) => (
            <textarea
              {...field}
              className="form-input"
              rows={3}
              value={form.reason}
              onChange={(e) => form.setReason(e.target.value)}
              disabled={disabled}
            />
          )}
        </FormField>
      )}

      {form.attachmentMode !== WaiverAttachmentMode.OFF && (
        <WaiverAttachmentField
          mode={form.attachmentMode}
          onChange={form.chooseDocuments}
          showRequiredError={form.documentMissing}
        />
      )}
    </>
  );
};

export default ExcuseRequestFields;
