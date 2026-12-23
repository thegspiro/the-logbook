/**
 * FieldRenderer - Renders a single form field based on its type.
 *
 * Reusable across modules: Forms, Scheduling (shift checkout),
 * Training (updates), Inventory (equipment checks), etc.
 *
 * Supports all 16 field types: text, textarea, email, phone, number,
 * date, time, datetime, select, multiselect, checkbox, radio,
 * file, signature, section_header, member_lookup.
 */
import { useState, useRef } from 'react';
import { Search, User, Lock } from 'lucide-react';
import { formsService } from '../../services/api';
import type { MemberLookupResult } from '../../services/api';
import { FieldType } from '../../constants/enums';
import { useRanks } from '../../hooks/useRanks';
import { displayNameOf } from '../../utils/memberName';
import TimeQuarterHour from '../ux/TimeQuarterHour';
import DateTimeQuarterHour from '../ux/DateTimeQuarterHour';
import FileAnswerInput from './FileAnswerInput';
import SignaturePad from './SignaturePad';

/**
 * Field types rendered as several controls (or a control with its own label),
 * which are named by the field label through `aria-labelledby` rather than a
 * `<label htmlFor>`. Every other type renders one control with id
 * `field-<id>`, which the label names directly.
 */
const GROUPED_FIELD_TYPES: readonly string[] = [
  FieldType.CHECKBOX,
  FieldType.MULTISELECT,
  FieldType.RADIO,
  FieldType.FILE,
  FieldType.SIGNATURE,
];

export interface FieldDefinition {
  id: string;
  label: string;
  field_type: string;
  placeholder?: string | undefined;
  help_text?: string | undefined;
  default_value?: string | undefined;
  required: boolean;
  min_length?: number | undefined;
  max_length?: number | undefined;
  min_value?: number | undefined;
  max_value?: number | undefined;
  validation_pattern?: string | undefined;
  options?: { value: string; label: string }[] | undefined;
  condition_field_id?: string | undefined;
  condition_operator?: string | undefined;
  condition_value?: string | undefined;
  sort_order: number;
  width: string;
  is_sensitive?: boolean | undefined;
  applicant_field?: string | null | undefined;
}

export interface FieldRendererProps {
  field: FieldDefinition;
  value: string;
  onChange: (fieldId: string, value: string) => void;
  /** Called when the field loses focus. */
  onBlur?: (fieldId: string) => void;
  /** Use dark theme (internal app) or light theme (public forms). Default: dark */
  theme?: 'dark' | 'light';
  disabled?: boolean;
  error?: string | undefined;
}

const FieldRenderer = ({
  field,
  value,
  onChange,
  onBlur,
  theme = 'dark',
  disabled = false,
  error,
}: FieldRendererProps) => {
  // Only a member lookup shows ranks (on each match), and only it may ask for
  // them: these fields also render on the applicant's follow-up form, opened
  // signed out from an emailed link, where the request answers 401 and the
  // shared client sends the applicant to /login.
  const { formatRank } = useRanks(true, { enabled: field.field_type === FieldType.MEMBER_LOOKUP });
  const [memberResults, setMemberResults] = useState<MemberLookupResult[]>([]);
  const [memberQuery, setMemberQuery] = useState('');
  const [searchingMembers, setSearchingMembers] = useState(false);
  const latestMemberSearch = useRef(0);

  const isDark = theme === 'dark';
  const errorId = `field-error-${field.id}`;
  const labelId = `field-label-${field.id}`;
  const ariaProps = {
    ...(error ? { 'aria-describedby': errorId, 'aria-invalid': true as const } : {}),
    ...(field.required ? { 'aria-required': true as const } : {}),
  };

  const inputClass = isDark
    ? `w-full px-4 py-3 bg-theme-input-bg border rounded-lg text-theme-text-primary placeholder-theme-text-muted focus:ring-2 focus:ring-theme-focus-ring focus:border-theme-focus-ring ${
        error ? 'border-red-500/50' : 'border-theme-input-border'
      } ${disabled ? 'opacity-50 cursor-not-allowed' : ''}`
    : `w-full px-4 py-3 bg-theme-input-bg border rounded-lg text-theme-text-primary placeholder-theme-text-muted focus:ring-2 focus:ring-theme-focus-ring focus:border-theme-focus-ring ${
        error ? 'border-red-300 dark:border-red-500/50' : 'border-theme-input-border'
      } ${disabled ? 'opacity-50 cursor-not-allowed' : ''}`;

  const labelClass = isDark ? 'text-theme-text-secondary' : 'text-theme-text-primary';
  const radioTextClass = 'text-theme-text-secondary';
  const sectionHeaderClass = 'text-theme-text-primary';
  const sectionSubClass = 'text-theme-text-muted';

  const handleBlur = () => {
    onBlur?.(field.id);
  };

  const handleMemberSearch = async (query: string) => {
    setMemberQuery(query);
    // Editing the name after choosing a member un-chooses them: otherwise the
    // box reads "Jane" while the answer sent is still John's id.
    if (value) onChange(field.id, '');
    const request = ++latestMemberSearch.current;
    if (query.length < 2) {
      setMemberResults([]);
      setSearchingMembers(false);
      return;
    }
    try {
      setSearchingMembers(true);
      const result = await formsService.memberLookup(query);
      if (request !== latestMemberSearch.current) return;
      setMemberResults(result.members);
    } catch {
      if (request !== latestMemberSearch.current) return;
      setMemberResults([]);
    } finally {
      if (request === latestMemberSearch.current) setSearchingMembers(false);
    }
  };

  const selectMember = (member: MemberLookupResult) => {
    onChange(field.id, member.id);
    setMemberQuery(displayNameOf(member));
    setMemberResults([]);
  };

  // Section headers are purely visual dividers
  if (field.field_type === FieldType.SECTION_HEADER) {
    return (
      <div className="border-theme-surface-border border-b pt-2 pb-2">
        <h3 className={`text-lg font-semibold ${sectionHeaderClass}`}>{field.label}</h3>
        {field.help_text && <p className={`mt-1 text-sm ${sectionSubClass}`}>{field.help_text}</p>}
      </div>
    );
  }

  const renderInput = () => {
    switch (field.field_type) {
      case FieldType.TEXT:
      case FieldType.EMAIL:
      case FieldType.PHONE:
        return (
          <>
            <input
              id={`field-${field.id}`}
              type={field.field_type === FieldType.PHONE ? 'tel' : field.field_type}
              className={inputClass}
              placeholder={field.placeholder || ''}
              value={value}
              onChange={(e) => onChange(field.id, e.target.value)}
              onBlur={handleBlur}
              required={field.required}
              disabled={disabled}
              minLength={field.min_length ?? undefined}
              maxLength={field.max_length ?? undefined}
              pattern={field.validation_pattern ?? undefined}
              {...ariaProps}
            />
            {field.max_length && (
              <p className="text-theme-text-muted mt-1 text-right text-[11px]">
                {value.length} / {field.max_length}
              </p>
            )}
          </>
        );

      case FieldType.NUMBER:
        return (
          <input
            id={`field-${field.id}`}
            type="number"
            inputMode="decimal"
            className={inputClass}
            placeholder={field.placeholder || ''}
            value={value}
            onChange={(e) => onChange(field.id, e.target.value)}
            onBlur={handleBlur}
            required={field.required}
            disabled={disabled}
            min={field.min_value ?? undefined}
            max={field.max_value ?? undefined}
            {...ariaProps}
          />
        );

      case FieldType.TEXTAREA:
        return (
          <>
            <textarea
              id={`field-${field.id}`}
              className={`${inputClass} min-h-[100px] resize-y`}
              placeholder={field.placeholder || ''}
              value={value}
              onChange={(e) => onChange(field.id, e.target.value)}
              onBlur={handleBlur}
              required={field.required}
              disabled={disabled}
              minLength={field.min_length ?? undefined}
              maxLength={field.max_length ?? undefined}
              {...ariaProps}
            />
            {field.max_length && (
              <p className="text-theme-text-muted mt-1 text-right text-[11px]">
                {value.length} / {field.max_length}
              </p>
            )}
          </>
        );

      case FieldType.DATE:
        return (
          <input
            id={`field-${field.id}`}
            type="date"
            className={inputClass}
            value={value}
            onChange={(e) => onChange(field.id, e.target.value)}
            onBlur={handleBlur}
            required={field.required}
            disabled={disabled}
            {...ariaProps}
          />
        );

      case FieldType.TIME:
        return (
          <TimeQuarterHour
            id={`field-${field.id}`}
            aria-label={field.label}
            className={inputClass}
            value={value}
            onChange={(e) => onChange(field.id, e.target.value)}
            required={field.required}
            disabled={disabled}
            {...ariaProps}
          />
        );

      case FieldType.DATETIME:
        return (
          <DateTimeQuarterHour
            id={`field-${field.id}`}
            timeLabel={field.label}
            className={inputClass}
            value={value}
            onChange={(val) => onChange(field.id, val)}
            required={field.required}
            disabled={disabled}
            {...ariaProps}
          />
        );

      case FieldType.SELECT:
        return (
          <select
            id={`field-${field.id}`}
            className={inputClass}
            value={value}
            onChange={(e) => onChange(field.id, e.target.value)}
            onBlur={handleBlur}
            required={field.required}
            disabled={disabled}
            {...ariaProps}
          >
            <option value="">{field.placeholder || 'Select an option...'}</option>
            {field.options?.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>
        );

      case FieldType.MULTISELECT: {
        const selected = value ? value.split(',').filter(Boolean) : [];
        return (
          <div
            id={`field-${field.id}`}
            role="group"
            aria-labelledby={labelId}
            tabIndex={-1}
            className="card bg-theme-input-bg border-theme-input-border space-y-2 p-3"
          >
            {field.options?.map((opt) => {
              const checked = selected.includes(opt.value);
              return (
                <label key={opt.value} className="flex cursor-pointer items-center gap-3">
                  <input
                    type="checkbox"
                    checked={checked}
                    disabled={disabled}
                    onChange={(e) => {
                      const updated = e.target.checked
                        ? [...selected, opt.value]
                        : selected.filter((v) => v !== opt.value);
                      onChange(field.id, updated.join(','));
                    }}
                    className="h-4 w-4 rounded-sm text-red-600"
                  />
                  <span className={radioTextClass}>{opt.label}</span>
                </label>
              );
            })}
          </div>
        );
      }

      case FieldType.CHECKBOX: {
        const checkedValues = value ? value.split(',').filter(Boolean) : [];
        return (
          <div id={`field-${field.id}`} role="group" aria-labelledby={labelId} tabIndex={-1} className="space-y-2">
            {field.options?.map((opt) => {
              const checked = checkedValues.includes(opt.value);
              return (
                <label key={opt.value} className="flex cursor-pointer items-center gap-3">
                  <input
                    type="checkbox"
                    checked={checked}
                    disabled={disabled}
                    onChange={(e) => {
                      const updated = e.target.checked
                        ? [...checkedValues, opt.value]
                        : checkedValues.filter((v) => v !== opt.value);
                      onChange(field.id, updated.join(','));
                    }}
                    className="h-4 w-4 rounded-sm text-red-600"
                  />
                  <span className={radioTextClass}>{opt.label}</span>
                </label>
              );
            })}
          </div>
        );
      }

      case FieldType.RADIO:
        return (
          <fieldset className="space-y-2">
            <legend className="sr-only">{field.label}</legend>
            {field.options?.map((opt) => (
              <label key={opt.value} className="flex cursor-pointer items-center gap-3">
                <input
                  type="radio"
                  name={`field-${field.id}`}
                  value={opt.value}
                  checked={value === opt.value}
                  disabled={disabled}
                  onChange={(e) => onChange(field.id, e.target.value)}
                  className="h-4 w-4 text-red-600"
                />
                <span className={radioTextClass}>{opt.label}</span>
              </label>
            ))}
          </fieldset>
        );

      case FieldType.MEMBER_LOOKUP:
        return (
          <div className="relative">
            <div className="relative">
              <Search className="text-theme-text-muted absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2" />
              <input
                id={`field-${field.id}`}
                type="text"
                className={`${inputClass} pl-10`}
                placeholder={field.placeholder || 'Search members...'}
                value={memberQuery}
                onChange={(e) => {
                  void handleMemberSearch(e.target.value);
                }}
                disabled={disabled}
                {...ariaProps}
              />
              {searchingMembers && (
                <div
                  className={`absolute top-1/2 right-3 h-4 w-4 -translate-y-1/2 animate-spin rounded-full border-2 border-t-transparent ${isDark ? 'border-red-500' : 'border-blue-500 dark:border-blue-400'}`}
                />
              )}
            </div>
            {memberResults.length > 0 && (
              <div className="popover-panel absolute z-10 mt-1 max-h-48 w-full overflow-y-auto">
                {memberResults.map((member) => (
                  <button
                    key={member.id}
                    type="button"
                    onClick={() => selectMember(member)}
                    className="hover:bg-theme-surface-hover text-theme-text-primary flex w-full items-center gap-3 px-4 py-2 text-left"
                  >
                    <User className="h-4 w-4 shrink-0" />
                    <div>
                      <p className="text-sm font-medium">{displayNameOf(member)}</p>
                      {member.rank && <p className="text-theme-text-muted text-xs">{formatRank(member.rank)}</p>}
                    </div>
                  </button>
                ))}
              </div>
            )}
            {value && !memberQuery && (
              <p className="text-theme-text-muted mt-1 text-xs">Member selected (ID: {value.slice(0, 8)}...)</p>
            )}
          </div>
        );

      case FieldType.FILE:
        return (
          <FileAnswerInput
            id={`file-input-${field.id}`}
            labelledBy={labelId}
            value={value}
            onChange={(next) => onChange(field.id, next)}
            className={inputClass}
            disabled={disabled}
          />
        );

      case FieldType.SIGNATURE:
        return (
          <SignaturePad
            labelledBy={labelId}
            value={value}
            onChange={(dataUrl) => onChange(field.id, dataUrl)}
            className={inputClass}
            disabled={disabled}
          />
        );

      default:
        return (
          <input
            id={`field-${field.id}`}
            type="text"
            className={inputClass}
            placeholder={field.placeholder || ''}
            value={value}
            onChange={(e) => onChange(field.id, e.target.value)}
            onBlur={handleBlur}
            required={field.required}
            disabled={disabled}
            {...ariaProps}
          />
        );
    }
  };

  return (
    <div
      className={
        field.width === 'half'
          ? 'inline-block w-full align-top sm:w-1/2 sm:pr-2'
          : field.width === 'third'
            ? 'inline-block w-full align-top sm:w-1/3 sm:pr-2'
            : ''
      }
    >
      <label
        id={labelId}
        {...(GROUPED_FIELD_TYPES.includes(field.field_type) ? {} : { htmlFor: `field-${field.id}` })}
        className={`mb-1 block text-sm font-medium ${labelClass}`}
      >
        {field.label}
        {field.required && <span className="ml-1 text-red-700 dark:text-red-400">*</span>}
      </label>
      {field.help_text && <p className={`mb-2 text-xs ${sectionSubClass}`}>{field.help_text}</p>}
      {field.is_sensitive && (
        <p className={`mb-2 flex items-center gap-1 text-xs ${sectionSubClass}`}>
          <Lock className="h-3 w-3 shrink-0" aria-hidden="true" />
          This answer is stored encrypted and is visible only to authorized staff.
        </p>
      )}
      {renderInput()}
      {error && (
        <p id={errorId} className="mt-1 text-xs text-red-700 dark:text-red-400" role="alert" aria-live="assertive">
          {error}
        </p>
      )}
    </div>
  );
};

export default FieldRenderer;
