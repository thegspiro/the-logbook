/**
 * Reimbursement Request Form Page
 *
 * Starts a draft, or edits one. The member picks one of the department's
 * request types, breaks the total into the type's cost lines and names the
 * vendor; the files the type asks for are attached on the draft's page, and
 * the draft is submitted from there once nothing is missing.
 *
 * A type that lists its cost lines takes only those labels, and the server
 * refuses any other (`ReimbursementRequestService._check_lines`); a type that
 * lists none lets the member name their own.
 */

import React, { useEffect, useMemo, useState } from 'react';
import { useNavigate, useParams } from 'react-router';
import { GraduationCap, Plus, Save, Trash2 } from 'lucide-react';
import { useFieldArray, useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import toast from 'react-hot-toast';
import { budgetService, fiscalYearService } from '../services/api';
import { budgetOptionLabel, selectableBudgetOptions } from '../hooks/useRequestFormOptions';
import { useLeaveForm } from '../hooks/useLeaveForm';
import { fiscalYearOptionLabel } from '../utils/fiscalYearLabel';
import { reimbursementRequestService, reimbursementTypeService } from '../services/reimbursementApi';
import { MAX_MONEY_AMOUNT, MAX_MONEY_MESSAGE } from '../utils/moneyLimits';
import { Skeleton } from '@/components/ux/Skeleton';
import { Breadcrumbs } from '@/components/ux/Breadcrumbs';
import { EmptyState } from '@/components/ux/EmptyState';
import { FormField } from '@/components/ux/FormField';
import { mapServerFieldErrors, type ServerFieldSpec } from '@/utils/serverFieldErrors';
import { getErrorMessage, getSaveFailureMessage } from '@/utils/errorHandling';
import { blankToNull } from '@/utils/formValues';
import { formatCurrency } from '@/utils/currencyFormatting';
import {
  ReimbursementRequestStatus,
  type BudgetOption,
  type FiscalYearOption,
  type ReimbursementRequestRecord,
  type ReimbursementRequestTypeRecord,
} from '../types';

/** `ReimbursementRequestCreate`'s limits in schemas/reimbursement_request.py. */
const TITLE_MAX = 300;
const VENDOR_MAX = 300;
const DESCRIPTION_MAX = 10000;
const LINE_LABEL_MAX = 100;
const MAX_LINES = 50;

const AMOUNT_PATTERN = /^\d+(\.\d{1,2})?$/;

const lineSchema = z.object({
  label: z.string().trim().min(1, 'Name the cost').max(LINE_LABEL_MAX),
  amount: z
    .string()
    .trim()
    .refine((value) => value === '' || AMOUNT_PATTERN.test(value), 'Enter an amount such as 1250.00')
    .refine((value) => value === '' || Number(value) <= MAX_MONEY_AMOUNT, MAX_MONEY_MESSAGE),
  required: z.boolean(),
  // A saved cost the type no longer lists: shown so the member removes it
  // deliberately rather than losing its amount on the next save.
  retired: z.boolean(),
});

const formSchema = z
  .object({
    requestTypeId: z.string().min(1, 'Choose a request type'),
    fiscalYearId: z.string().min(1, 'Choose the budget year'),
    budgetId: z.string(),
    title: z.string().trim().min(1, 'Title is required').max(TITLE_MAX),
    description: z.string().max(DESCRIPTION_MAX),
    vendor: z.string().max(VENDOR_MAX),
    startDate: z.string(),
    endDate: z.string(),
    costLines: z.array(lineSchema).min(1, 'Add at least one cost').max(MAX_LINES),
  })
  .refine((data) => !data.startDate || !data.endDate || data.endDate >= data.startDate, {
    path: ['endDate'],
    message: 'The end date cannot be before the start date',
  });

type FormData = z.infer<typeof formSchema>;

const SERVER_FIELDS: Record<Exclude<keyof FormData, 'costLines'> | 'costLines', ServerFieldSpec> = {
  requestTypeId: { label: 'Request type' },
  fiscalYearId: { label: 'Budget year' },
  budgetId: { label: 'Budget line' },
  title: { label: 'Title', maxLength: TITLE_MAX },
  description: { label: 'Description', maxLength: DESCRIPTION_MAX },
  vendor: { label: 'Vendor or school', maxLength: VENDOR_MAX },
  startDate: { label: 'Start date' },
  endDate: { label: 'End date' },
  costLines: { label: 'Costs' },
};

const EMPTY: FormData = {
  requestTypeId: '',
  fiscalYearId: '',
  budgetId: '',
  title: '',
  description: '',
  vendor: '',
  startDate: '',
  endDate: '',
  costLines: [{ label: '', amount: '', required: false, retired: false }],
};

/** The cost rows a type starts a request with. */
function linesFor(type: ReimbursementRequestTypeRecord | undefined): FormData['costLines'] {
  const defined = type?.costLines ?? [];
  if (defined.length === 0) return [{ label: '', amount: '', required: false, retired: false }];
  return defined.map((line) => ({ label: line.label, amount: '', required: Boolean(line.required), retired: false }));
}

/**
 * A saved draft's rows: the type's lines in its order, with the amounts filed,
 * then any filed cost the type has since dropped or renamed, marked retired.
 */
function linesFrom(
  type: ReimbursementRequestTypeRecord | undefined,
  request: ReimbursementRequestRecord
): FormData['costLines'] {
  const filed = new Map(request.costLines.map((line) => [line.label.trim().toLowerCase(), String(line.amount)]));
  const defined = type?.costLines ?? [];
  if (defined.length === 0) {
    return request.costLines.map((line) => ({
      label: line.label,
      amount: String(line.amount),
      required: false,
      retired: false,
    }));
  }
  const current = new Set(defined.map((line) => line.label.trim().toLowerCase()));
  const kept = defined.map((line) => ({
    label: line.label,
    amount: filed.get(line.label.trim().toLowerCase()) ?? '',
    required: Boolean(line.required),
    retired: false,
  }));
  const retired = request.costLines
    .filter((line) => !current.has(line.label.trim().toLowerCase()))
    .map((line) => ({ label: line.label, amount: String(line.amount), required: false, retired: true }));
  return [...kept, ...retired];
}

const ReimbursementRequestFormPage: React.FC = () => {
  const navigate = useNavigate();
  const { id } = useParams<{ id: string }>();
  const isEdit = Boolean(id);

  const [types, setTypes] = useState<ReimbursementRequestTypeRecord[]>([]);
  const [years, setYears] = useState<FiscalYearOption[]>([]);
  const [existing, setExisting] = useState<ReimbursementRequestRecord | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);

  const {
    register,
    control,
    handleSubmit,
    watch,
    reset,
    setValue,
    setError,
    setFocus,
    formState: { errors, isSubmitting, isDirty },
  } = useForm<FormData>({ resolver: zodResolver(formSchema), defaultValues: EMPTY });
  const { fields, append, remove, replace } = useFieldArray({ control, name: 'costLines' });

  useEffect(() => {
    let current = true;
    Promise.all([
      reimbursementTypeService.list(),
      fiscalYearService.options(),
      id ? reimbursementRequestService.get(id) : Promise.resolve(null),
    ])
      .then(([typeRows, yearRows, request]) => {
        if (!current) return;
        setTypes(typeRows);
        setYears(yearRows);
        setExisting(request);
        if (request) {
          const type = typeRows.find((t) => t.id === request.requestTypeId);
          reset({
            requestTypeId: request.requestTypeId,
            fiscalYearId: request.fiscalYearId,
            budgetId: request.budgetId ?? '',
            title: request.title,
            description: request.description ?? '',
            vendor: request.vendor ?? '',
            startDate: request.startDate ?? '',
            endDate: request.endDate ?? '',
            costLines: linesFrom(type, request),
          });
        }
      })
      .catch((err: unknown) => {
        if (current) setLoadError(getErrorMessage(err, 'Could not load the form'));
      })
      .finally(() => {
        if (current) setLoaded(true);
      });
    const stop = () => {
      current = false;
    };
    return stop;
  }, [id, reset]);

  const requestTypeId = watch('requestTypeId');
  // Active types only: a draft whose type was turned off since keeps the
  // lines it was filed with, and the server still checks them.
  const selectedType = useMemo(() => types.find((t) => t.id === requestTypeId), [types, requestTypeId]);
  const fixedLines = (selectedType?.costLines.length ?? 0) > 0;
  const costLines = watch('costLines');
  const total = costLines.reduce(
    (sum, line) => sum + (AMOUNT_PATTERN.test(line.amount.trim()) ? Number(line.amount) : 0),
    0
  );

  // The lines a request of this type may come out of in the chosen year
  // (the server's rule, reimbursement_request_budget.lines_for). With one or
  // none there is nothing to choose: submitting uses the one line.
  const fiscalYearId = watch('fiscalYearId');
  const budgetId = watch('budgetId');
  const [lineOptions, setLineOptions] = useState<BudgetOption[]>([]);
  useEffect(() => {
    if (!requestTypeId || !fiscalYearId) {
      setLineOptions([]);
      return undefined;
    }
    let current = true;
    budgetService
      .options(fiscalYearId, requestTypeId)
      .then((options) => {
        if (current) setLineOptions(options);
      })
      .catch(() => {
        // The line is settled at submission when there is one; a failed
        // list leaves the choice to that rather than blocking the draft.
        if (current) setLineOptions([]);
      });
    const stop = () => {
      current = false;
    };
    return stop;
  }, [requestTypeId, fiscalYearId]);
  const savedBudgetId = existing?.budgetId ?? null;
  const offeredLines = selectableBudgetOptions(lineOptions, savedBudgetId);
  // A saved line under a category made inactive since is still listed, so
  // the member sees it and can move off it: submitting on it is refused.
  const savedLineClosed = offeredLines.some((option) => option.categoryActive === false);
  useEffect(() => {
    if (budgetId && lineOptions.length > 0 && !lineOptions.some((option) => option.id === budgetId)) {
      setValue('budgetId', '');
    }
  }, [budgetId, lineOptions, setValue]);

  const chooseType = (typeId: string) => {
    replace(linesFor(types.find((t) => t.id === typeId)));
  };

  const listPath = '/finance/reimbursement-requests';
  const leave = useLeaveForm(isDirty, id ? `${listPath}/${id}` : listPath);

  const onSubmit = async (data: FormData) => {
    setFormError(null);
    if (data.costLines.some((line) => line.retired)) {
      setError('costLines', {
        type: 'manual',
        message:
          'Remove the costs this request type no longer lists, or move their amounts to another cost, before saving',
      });
      return;
    }
    const lines = data.costLines
      .filter((line) => !fixedLines || line.amount.trim() !== '')
      .map((line) => ({ label: line.label.trim(), amount: Number(line.amount.trim() || '0').toFixed(2) }));
    if (lines.length === 0) {
      setError('costLines', { type: 'manual', message: 'Enter an amount for at least one cost' });
      return;
    }
    try {
      let saved: ReimbursementRequestRecord;
      if (existing) {
        // Every field the form owns, with a cleared box sent as null (pitfall #1).
        saved = await reimbursementRequestService.update(existing.id, {
          fiscalYearId: data.fiscalYearId,
          budgetId: blankToNull(data.budgetId),
          title: data.title.trim(),
          description: blankToNull(data.description),
          vendor: blankToNull(data.vendor),
          startDate: blankToNull(data.startDate),
          endDate: blankToNull(data.endDate),
          costLines: lines,
        });
        toast.success('Request saved');
      } else {
        saved = await reimbursementRequestService.create({
          requestTypeId: data.requestTypeId,
          fiscalYearId: data.fiscalYearId,
          budgetId: data.budgetId || undefined,
          title: data.title.trim(),
          description: data.description.trim() || undefined,
          vendor: data.vendor.trim() || undefined,
          startDate: data.startDate || undefined,
          endDate: data.endDate || undefined,
          costLines: lines,
        });
        toast.success('Draft saved. Attach any documents, then submit it.');
      }
      void navigate(`${listPath}/${saved.id}`);
    } catch (err: unknown) {
      const mapped = mapServerFieldErrors(err, SERVER_FIELDS);
      const keys = Object.keys(mapped?.fieldErrors ?? {}) as (keyof typeof SERVER_FIELDS)[];
      for (const key of keys) setError(key, { type: 'server', message: mapped?.fieldErrors[key] ?? '' });
      const first = keys.find((key) => key !== 'costLines');
      if (first) setFocus(first);
      if (keys.length > 0 && !mapped?.unmatched.length) return;
      setFormError(mapped?.unmatched.join(' ') || getSaveFailureMessage(err, 'save the request'));
    }
  };

  if (!loaded) {
    return (
      <div className="space-y-6">
        <Breadcrumbs />
        <Skeleton className="h-8 w-48" />
        <Skeleton className="h-96 w-full" rounded="lg" />
      </div>
    );
  }

  if (loadError) {
    return (
      <div className="space-y-6">
        <Breadcrumbs />
        <div role="alert" className="alert-danger">
          {loadError}
        </div>
      </div>
    );
  }

  if (existing && (!existing.canEdit || existing.status !== ReimbursementRequestStatus.DRAFT)) {
    return (
      <div className="space-y-6">
        <Breadcrumbs />
        <EmptyState
          icon={GraduationCap}
          title="This request can no longer be edited"
          description="Only a draft can be changed. Open the request to see where it stands."
          actions={[{ label: 'Open the request', onClick: () => void navigate(`${listPath}/${existing.id}`) }]}
        />
      </div>
    );
  }

  if (!isEdit && types.length === 0) {
    return (
      <div className="space-y-6">
        <Breadcrumbs />
        <EmptyState
          icon={GraduationCap}
          title="No reimbursement types are set up yet"
          description="The finance office sets up the kinds of reimbursement members may ask for. Ask them to add one."
        />
      </div>
    );
  }

  const vendors = selectedType?.preferredVendors ?? [];
  const otherVendorDocs = (selectedType?.documents ?? []).filter((doc) => doc.non_preferred_only && doc.required);

  return (
    <div className="space-y-6">
      <Breadcrumbs />
      <div className="card p-6">
        <h1 className="text-theme-text-primary mb-6 text-xl font-bold">
          {existing ? `Edit ${existing.requestNumber}` : 'New Reimbursement Request'}
        </h1>

        <form onSubmit={(e) => void handleSubmit(onSubmit)(e)} className="space-y-4" noValidate>
          <FormField
            id="requestTypeId"
            label="Request type"
            required
            error={errors.requestTypeId?.message}
            hint={selectedType?.description ?? undefined}
          >
            {(field) =>
              existing ? (
                <input
                  {...field}
                  type="text"
                  readOnly
                  value={selectedType?.name ?? existing.requestTypeName ?? ''}
                  className="form-input"
                />
              ) : (
                <select
                  {...field}
                  {...register('requestTypeId', {
                    onChange: (e: React.ChangeEvent<HTMLSelectElement>) => chooseType(e.target.value),
                  })}
                  className="form-input"
                >
                  <option value="">Choose a type</option>
                  {types.map((type) => (
                    <option key={type.id} value={type.id}>
                      {type.name}
                    </option>
                  ))}
                </select>
              )
            }
          </FormField>

          <FormField
            id="fiscalYearId"
            label="Budget year"
            required
            error={errors.fiscalYearId?.message}
            hint="The year whose budget pays it back. Choose next year's for a course that will be paid for then."
          >
            {(field) => (
              <select
                {...field}
                {...register('fiscalYearId', {
                  // A line belongs to one year: a choice made for the old
                  // year is cleared, and the new year's picker asks again.
                  onChange: () => setValue('budgetId', ''),
                })}
                className="form-input"
              >
                <option value="">Choose a year</option>
                {years.map((fy) => (
                  <option key={fy.id} value={fy.id}>
                    {fiscalYearOptionLabel(fy)}
                  </option>
                ))}
              </select>
            )}
          </FormField>

          {(offeredLines.length > 1 || savedLineClosed) && (
            <FormField
              id="budgetId"
              label="Budget line"
              error={errors.budgetId?.message}
              hint={
                savedLineClosed
                  ? "This request's line is under a category that no longer takes new charges. Choose another line before you submit."
                  : 'This year has more than one line for this kind of request. Choose the one it comes out of before you submit.'
              }
            >
              {(field) => (
                <select {...field} {...register('budgetId')} className="form-input">
                  <option value="">Choose a line</option>
                  {offeredLines.map((option) => (
                    <option key={option.id} value={option.id}>
                      {budgetOptionLabel(option)}
                    </option>
                  ))}
                </select>
              )}
            </FormField>
          )}

          <FormField
            id="title"
            label="Title"
            required
            error={errors.title?.message}
            maxLength={TITLE_MAX}
            count={watch('title').length}
            hint="For example, EMT-Basic course, spring term."
          >
            {(field) => (
              <input {...field} type="text" autoComplete="off" {...register('title')} className="form-input" />
            )}
          </FormField>

          <FormField
            id="vendor"
            label="Vendor or school"
            error={errors.vendor?.message}
            maxLength={VENDOR_MAX}
            count={watch('vendor').length}
            hint={
              vendors.length > 0
                ? `Preferred: ${vendors.join(', ')}.${
                    otherVendorDocs.length > 0
                      ? ` Choosing another asks for ${otherVendorDocs.map((doc) => doc.label).join(', ')}.`
                      : ''
                  }`
                : undefined
            }
          >
            {(field) => (
              <>
                <input
                  {...field}
                  type="text"
                  autoComplete="off"
                  list={vendors.length > 0 ? 'reimbursement-vendors' : undefined}
                  {...register('vendor')}
                  className="form-input"
                />
                {vendors.length > 0 && (
                  <datalist id="reimbursement-vendors">
                    {vendors.map((vendor) => (
                      <option key={vendor} value={vendor} />
                    ))}
                  </datalist>
                )}
              </>
            )}
          </FormField>

          <div className="grid gap-4 sm:grid-cols-2">
            <FormField id="startDate" label="Starts" error={errors.startDate?.message}>
              {(field) => <input {...field} type="date" {...register('startDate')} className="form-input" />}
            </FormField>
            <FormField id="endDate" label="Ends" error={errors.endDate?.message} hint="The course or event's last day.">
              {(field) => <input {...field} type="date" {...register('endDate')} className="form-input" />}
            </FormField>
          </div>

          <fieldset className="space-y-3">
            <legend className="form-label">Costs</legend>
            {fields.map((line, index) => {
              const lineError = errors.costLines?.[index];
              return (
                <div key={line.id} className="flex flex-wrap items-start gap-3">
                  <div className="min-w-0 flex-1 basis-48">
                    {fixedLines && line.retired ? (
                      <>
                        <label
                          htmlFor={`cost-${String(index)}`}
                          className="text-theme-text-primary text-sm font-medium"
                        >
                          {line.label}
                        </label>
                        <p id={`cost-retired-${String(index)}`} className="text-theme-text-secondary mt-1 text-xs">
                          No longer a cost of this request type. Remove it, or move its amount to another cost.
                        </p>
                      </>
                    ) : fixedLines ? (
                      <label htmlFor={`cost-${String(index)}`} className="text-theme-text-primary text-sm font-medium">
                        {line.label}
                        {line.required && (
                          <span className="text-red-800 dark:text-red-300" aria-hidden="true">
                            {' '}
                            *
                          </span>
                        )}
                      </label>
                    ) : (
                      <>
                        <label htmlFor={`cost-label-${String(index)}`} className="sr-only">
                          Cost {index + 1} name
                        </label>
                        <input
                          id={`cost-label-${String(index)}`}
                          type="text"
                          placeholder="What it is for, such as Tuition"
                          autoComplete="off"
                          aria-invalid={lineError?.label ? true : undefined}
                          {...register(`costLines.${index}.label`)}
                          className="form-input"
                        />
                        {lineError?.label && (
                          <p className="mt-1 text-xs text-red-800 dark:text-red-300">{lineError.label.message}</p>
                        )}
                      </>
                    )}
                  </div>
                  <div className="w-40">
                    {!fixedLines && (
                      <label htmlFor={`cost-${String(index)}`} className="sr-only">
                        Cost {index + 1} amount
                      </label>
                    )}
                    <input
                      id={`cost-${String(index)}`}
                      type="text"
                      inputMode="decimal"
                      placeholder="0.00"
                      aria-required={line.required || undefined}
                      aria-invalid={lineError?.amount ? true : undefined}
                      aria-describedby={fixedLines && line.retired ? `cost-retired-${String(index)}` : undefined}
                      readOnly={fixedLines && line.retired}
                      {...register(`costLines.${index}.amount`)}
                      className="form-input text-right"
                    />
                    {lineError?.amount && (
                      <p className="mt-1 text-xs text-red-800 dark:text-red-300">{lineError.amount.message}</p>
                    )}
                  </div>
                  {((!fixedLines && fields.length > 1) || (fixedLines && line.retired)) && (
                    <button
                      type="button"
                      onClick={() => remove(index)}
                      className="btn-icon text-theme-text-secondary hover:text-theme-text-primary"
                      aria-label={line.retired ? `Remove ${line.label}` : `Remove cost ${String(index + 1)}`}
                    >
                      <Trash2 className="h-4 w-4" aria-hidden="true" />
                    </button>
                  )}
                </div>
              );
            })}
            {!fixedLines && fields.length < MAX_LINES && (
              <button
                type="button"
                onClick={() => append({ label: '', amount: '', required: false, retired: false })}
                className="btn-secondary inline-flex items-center gap-1.5 text-sm"
              >
                <Plus className="h-4 w-4" aria-hidden="true" />
                Add a cost
              </button>
            )}
            {errors.costLines?.message && (
              <p role="alert" className="text-sm text-red-800 dark:text-red-300">
                {errors.costLines.message}
              </p>
            )}
            {errors.costLines?.root?.message && (
              <p role="alert" className="text-sm text-red-800 dark:text-red-300">
                {errors.costLines.root.message}
              </p>
            )}
            <p className="text-theme-text-primary text-sm font-semibold" aria-live="polite">
              Total {formatCurrency(total)}
            </p>
          </fieldset>

          <FormField
            id="description"
            label="Why it is needed"
            error={errors.description?.message}
            maxLength={DESCRIPTION_MAX}
            count={watch('description').length}
          >
            {(field) => <textarea {...field} rows={4} {...register('description')} className="form-input" />}
          </FormField>

          {formError && (
            <p role="alert" className="text-sm text-red-800 dark:text-red-300">
              {formError}
            </p>
          )}

          <div className="border-theme-surface-border flex justify-end gap-3 border-t pt-4">
            <button type="button" onClick={leave} className="btn-secondary text-sm">
              Cancel
            </button>
            <button
              type="submit"
              disabled={isSubmitting}
              className="btn-primary inline-flex items-center gap-2 text-sm"
            >
              <Save className="h-4 w-4" aria-hidden="true" />
              {isSubmitting ? 'Saving...' : 'Save draft'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

export default ReimbursementRequestFormPage;
