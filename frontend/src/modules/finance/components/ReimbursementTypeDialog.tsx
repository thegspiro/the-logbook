/**
 * Set up or edit a reimbursement request type: what members may ask to be
 * paid back for, and the rules a request of it follows (owner decision,
 * 2026-12-16).
 *
 * - Cost lines are what a request is broken into (Tuition, Books). A type
 *   with none lets the member name their own.
 * - Preferred vendors, and documents asked only of a request naming another
 *   vendor, carry the department's "extra paperwork off the list" rule.
 * - Each gate is off unless ticked, and either blocks submission or only
 *   tells the approvers (`app/services/reimbursement_request_gates.py`).
 * - The approval chain is optional: without one, the request goes to the
 *   department's chain for reimbursement requests at its amount, or to a
 *   finance approver by hand.
 * - Completion questions are what the member answers once the course is done
 *   (`app/services/reimbursement_request_completion.py`); one may ask for a
 *   file as proof.
 * - The payout plan splits an approved request into stages, each a share of
 *   the total paid once approved or once completion is verified, to the
 *   member, the vendor or either (`app/services/reimbursement_request_payouts.py`).
 *   A type with no plan pays in one stage after completion; the shares are
 *   checked to add up to 100 here for a prompt answer, and again by the server.
 * - The completion deadline is days after the course end date to send the
 *   completion claim; blank means an approval never lapses
 *   (`app/services/reimbursement_request_expiry.py`).
 * - The training course, when one is chosen, gives the member a scheduled
 *   training record for it when a request is approved. The request never
 *   completes it; the training officer does
 *   (`app/services/reimbursement_request_training.py`).
 */

import React, { useId, useMemo, useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import toast from 'react-hot-toast';
import { Modal } from '../../../components/Modal';
import { FormField } from '../../../components/ux/FormField';
import { placeApiError, type FieldSpecs } from '../../../hooks/useFieldErrors';
import { useDiscardGuard } from '../../../hooks/useDiscardGuard';
import { getErrorMessage } from '../../../utils/errorHandling';
import { blankToNull } from '../../../utils/formValues';
import { saveExceptRefused } from '../../../utils/saveExceptRefused';
import { reimbursementTypeService } from '../services/reimbursementApi';
import {
  REIMBURSEMENT_COMPLETION_KIND_LABELS,
  REIMBURSEMENT_GATEABLE_STATUSES,
  ReimbursementCompletionKind,
  ReimbursementGateMode,
  REIMBURSEMENT_PAYOUT_AFTER_LABELS,
  REIMBURSEMENT_PAYOUT_PAYEE_LABELS,
  ReimbursementPayoutAfter,
  ReimbursementPayoutPayee,
  type ApprovalChain,
  type BudgetCategory,
  type ReimbursementCommitmentStart,
  type ReimbursementRepaymentRule,
  type ReimbursementGatesPayload,
  type ReimbursementRequestTypeRecord,
  type ReimbursementStoredGates,
  type ReimbursementTrainingCourseOption,
  type ReimbursementTypePayload,
} from '../types';

const NAME_MAX = 200;
const LINE_MAX = 100;
const DOC_MAX = 200;
const VENDOR_MAX = 300;
const MAX_LINES = 20;
const MAX_DOCS = 20;
const MAX_VENDORS = 50;
/** The server's bound (`MAX_WINDOW_DAYS`), checked here for a prompt answer. */
const MAX_WINDOW_DAYS = 730;
const QUESTION_MAX = 200;
const MAX_QUESTIONS = 20;
const AMOUNT_PATTERN = /^\d+(\.\d{1,2})?$/;
const STAGE_MAX = 200;
const MAX_STAGES = 10;

interface LineDraft {
  label: string;
  required: boolean;
}
interface DocDraft {
  label: string;
  required: boolean;
  nonPreferredOnly: boolean;
}
interface QuestionDraft {
  label: string;
  kind: ReimbursementCompletionKind;
  required: boolean;
  proofRequired: boolean;
}
interface StageDraft {
  label: string;
  share: string;
  after: ReimbursementPayoutAfter;
  payee: ReimbursementPayoutPayee;
}
interface GateDraft {
  on: boolean;
  mode: ReimbursementGateMode;
  value: string;
}
interface StatusGateDraft {
  on: boolean;
  mode: ReimbursementGateMode;
  value: string[];
}

/** Bounds the backend holds too (schemas/reimbursement_request.py). */
const MAX_COMMITMENT_MONTHS = 120;
const COMMITMENT_TEXT_MAX = 5000;
const MAX_REPAYMENT_TIERS = 12;
const PERCENT_PATTERN = /^\d{1,3}(\.\d{1,2})?$/;

interface TierDraft {
  throughMonth: string;
  percent: string;
}

interface CommitmentDraft {
  on: boolean;
  months: string;
  startsFrom: ReimbursementCommitmentStart;
  startQuestion: string;
  text: string;
  repayment: ReimbursementRepaymentRule;
  tiers: TierDraft[];
}

const startOf = (value: string): ReimbursementCommitmentStart =>
  value === 'course_end' || value === 'certification' ? value : 'last_payout';

const repaymentOf = (value: string | undefined): ReimbursementRepaymentRule =>
  value === 'prorated' || value === 'tiers' ? value : 'full';

/** Why the tiers cannot be saved, or null. The backend holds the same rules. */
function tierProblem(tiers: TierDraft[], months: number): string | null {
  if (tiers.length === 0) return 'Add at least one repayment tier.';
  let previous = 0;
  for (const tier of tiers) {
    const through = tier.throughMonth.trim();
    const percent = tier.percent.trim();
    if (!/^\d+$/.test(through) || Number(through) < 1) return 'Give each tier the month it ends in, such as 12.';
    if (!PERCENT_PATTERN.test(percent) || Number(percent) > 100)
      return 'Give each tier a percent from 0 to 100, such as 50.';
    if (Number(through) <= previous) return 'Each repayment tier must end later than the one before it.';
    previous = Number(through);
  }
  if (previous > months) return 'The last repayment tier cannot end after the commitment does.';
  return null;
}

type NumberGate = 'minMembershipMonths' | 'maxPerRequest' | 'maxPerMemberPerYear' | 'maxRequestsPerYear';

/**
 * The dialog's fields as the single-save rule refuses them, and the payload
 * key each one writes. Every gate writes the one `gates` object, so a gate
 * left wrong keeps all of the stored gates.
 */
type TypeField =
  | 'name'
  | 'lines'
  | 'vendors'
  | 'docs'
  | 'questions'
  | 'stages'
  | 'windowDays'
  | 'commitment'
  | 'allowedStatuses'
  | NumberGate;

const TYPE_FIELD_KEYS: Record<TypeField, readonly string[]> = {
  name: ['name'],
  lines: ['costLines'],
  vendors: ['preferredVendors'],
  docs: ['documents'],
  questions: ['completionQuestions'],
  stages: ['payoutStages'],
  windowDays: ['completionWindowDays'],
  commitment: ['serviceCommitment'],
  allowedStatuses: ['gates'],
  minMembershipMonths: ['gates'],
  maxPerRequest: ['gates'],
  maxPerMemberPerYear: ['gates'],
  maxRequestsPerYear: ['gates'],
};

/** For placing a server 422 on its field; the ids are not focused here. */
const TYPE_FIELD_SPECS: FieldSpecs<
  'name' | 'lines' | 'vendors' | 'docs' | 'questions' | 'stages' | 'windowDays' | 'commitment'
> = {
  name: { id: 'reimbursement-type-name', label: 'Name' },
  lines: { id: 'reimbursement-type-lines', label: 'Cost lines', apiKeys: ['costLines', 'cost_lines'] },
  vendors: {
    id: 'reimbursement-type-vendors',
    label: 'Preferred vendors',
    apiKeys: ['preferredVendors', 'preferred_vendors'],
  },
  docs: { id: 'reimbursement-type-docs', label: 'Documents', apiKeys: ['documents'] },
  questions: {
    id: 'reimbursement-type-questions',
    label: 'Completion questions',
    apiKeys: ['completionQuestions', 'completion_questions'],
  },
  stages: { id: 'reimbursement-type-stages', label: 'Payout plan', apiKeys: ['payoutStages', 'payout_stages'] },
  windowDays: {
    id: 'reimbursement-type-window',
    label: 'Completion deadline',
    apiKeys: ['completionWindowDays', 'completion_window_days'],
  },
  commitment: {
    id: 'reimbursement-type-commitment',
    label: 'Service commitment',
    apiKeys: ['serviceCommitment', 'service_commitment'],
  },
};

const NUMBER_GATES: {
  key: NumberGate;
  stored: Exclude<keyof ReimbursementStoredGates, 'allowed_statuses'>;
  label: string;
  unit: string;
  money: boolean;
  max: number;
}[] = [
  {
    key: 'minMembershipMonths',
    stored: 'min_membership_months',
    label: 'Months of membership before a member may ask',
    unit: 'months',
    money: false,
    max: 600,
  },
  {
    key: 'maxPerRequest',
    stored: 'max_per_request',
    label: 'Most one request may ask for',
    unit: 'dollars',
    money: true,
    max: 9_999_999_999.99,
  },
  {
    key: 'maxPerMemberPerYear',
    stored: 'max_per_member_per_year',
    label: 'Most one member may ask for in a budget year',
    unit: 'dollars',
    money: true,
    max: 9_999_999_999.99,
  },
  {
    key: 'maxRequestsPerYear',
    stored: 'max_requests_per_year',
    label: 'Most requests one member may file in a budget year',
    unit: 'requests',
    money: false,
    max: 100,
  },
];

function kindOf(value: unknown): ReimbursementCompletionKind {
  return value === ReimbursementCompletionKind.NUMBER || value === ReimbursementCompletionKind.DATE
    ? value
    : ReimbursementCompletionKind.YES_NO;
}

function afterOf(value: unknown): ReimbursementPayoutAfter {
  return value === ReimbursementPayoutAfter.APPROVAL ? value : ReimbursementPayoutAfter.COMPLETION;
}

function payeeOf(value: unknown): ReimbursementPayoutPayee {
  return value === ReimbursementPayoutPayee.MEMBER || value === ReimbursementPayoutPayee.VENDOR
    ? value
    : ReimbursementPayoutPayee.EITHER;
}

/** Hundredths of a percent, so 33.33 + 33.33 + 33.34 adds up exactly. */
const shareHundredths = (share: string): number => Math.round(Number(share) * 100);

function modeOf(value: unknown): ReimbursementGateMode {
  return value === ReimbursementGateMode.WARN ? ReimbursementGateMode.WARN : ReimbursementGateMode.BLOCK;
}

interface Props {
  existing?: ReimbursementRequestTypeRecord | undefined;
  categories: BudgetCategory[];
  chains: ApprovalChain[];
  /** Active training courses; empty when they could not be loaded. */
  courses?: ReimbursementTrainingCourseOption[] | undefined;
  /** The courses could not be loaded, so only the stored one is listed. */
  coursesUnavailable?: boolean | undefined;
  onClose: () => void;
  onSaved: () => void;
  /** An edit saved except a refused field; the dialog stays open on it. */
  onPartlySaved?: () => void;
}

export const ReimbursementTypeDialog: React.FC<Props> = ({
  existing,
  categories,
  chains,
  courses = [],
  coursesUnavailable = false,
  onClose,
  onSaved,
  onPartlySaved,
}) => {
  const uid = useId();
  const isEdit = Boolean(existing);
  const storedGates: ReimbursementStoredGates = existing?.gates ?? {};

  const [name, setName] = useState(existing?.name ?? '');
  const [description, setDescription] = useState(existing?.description ?? '');
  const [isActive, setIsActive] = useState(existing?.isActive ?? true);
  const [categoryId, setCategoryId] = useState(existing?.budgetCategoryId ?? '');
  const [chainId, setChainId] = useState(existing?.approvalChainId ?? '');
  const [courseId, setCourseId] = useState(existing?.trainingCourseId ?? '');
  const [lines, setLines] = useState<LineDraft[]>(
    (existing?.costLines ?? []).map((line) => ({ label: line.label, required: Boolean(line.required) }))
  );
  const [vendors, setVendors] = useState((existing?.preferredVendors ?? []).join('\n'));
  const [docs, setDocs] = useState<DocDraft[]>(
    (existing?.documents ?? []).map((doc) => ({
      label: doc.label,
      required: doc.required !== false,
      nonPreferredOnly: Boolean(doc.non_preferred_only),
    }))
  );
  const [questions, setQuestions] = useState<QuestionDraft[]>(
    (existing?.completionQuestions ?? []).map((question) => ({
      label: question.label,
      kind: kindOf(question.kind),
      required: question.required !== false,
      proofRequired: Boolean(question.proof_required),
    }))
  );
  const [stages, setStages] = useState<StageDraft[]>(
    (existing?.payoutStages ?? []).map((stage) => ({
      label: stage.label,
      share: String(Number(stage.share)),
      after: afterOf(stage.after),
      payee: payeeOf(stage.payee),
    }))
  );
  const statusStored = storedGates.allowed_statuses;
  const [windowDays, setWindowDays] = useState(
    existing?.completionWindowDays == null ? '' : String(existing.completionWindowDays)
  );
  const storedCommitment = existing?.serviceCommitment;
  const [commitment, setCommitment] = useState<CommitmentDraft>({
    on: Boolean(storedCommitment),
    months: storedCommitment ? String(storedCommitment.months) : '',
    startsFrom: storedCommitment?.starts_from ?? 'last_payout',
    startQuestion: storedCommitment?.start_question ?? '',
    text: storedCommitment?.text ?? '',
    repayment: repaymentOf(storedCommitment?.repayment),
    tiers: (storedCommitment?.tiers ?? []).map((t) => ({
      throughMonth: String(t.through_month),
      percent: String(Number(t.percent)),
    })),
  });
  const [statusGate, setStatusGate] = useState<StatusGateDraft>({
    on: Boolean(statusStored),
    mode: modeOf(statusStored?.mode),
    value: Array.isArray(statusStored?.value) ? statusStored.value.map(String) : ['active'],
  });
  const [numberGates, setNumberGates] = useState<Record<NumberGate, GateDraft>>(() => {
    const out = {} as Record<NumberGate, GateDraft>;
    for (const gate of NUMBER_GATES) {
      const stored = storedGates[gate.stored];
      out[gate.key] = {
        on: Boolean(stored),
        mode: modeOf(stored?.mode),
        value: stored ? String(stored.value) : '',
      };
    }
    return out;
  });
  const [errors, setErrors] = useState<Partial<Record<TypeField | 'form', string>>>({});
  const [saving, setSaving] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [savedExcept, setSavedExcept] = useState(false);

  const touch = () => setDirty(true);
  const requestClose = useDiscardGuard({ isDirty: dirty, onClose });

  // The type's stored chain stays listed after it is turned off: showing
  // Default would hide it, and the save would send it back all the same.
  const storedChainId = existing?.approvalChainId ?? null;
  const reimbursementChains = useMemo(
    () =>
      chains.filter(
        (chain) => chain.appliesTo === 'reimbursement_request' && (chain.isActive || chain.id === storedChainId)
      ),
    [chains, storedChainId]
  );

  // The stored course stays listed when it is turned off or the list could
  // not load, so the save sends it back rather than clearing it unseen.
  const storedCourseId = existing?.trainingCourseId ?? null;
  const courseOptions = useMemo(() => {
    if (!storedCourseId || courses.some((course) => course.id === storedCourseId)) return courses;
    const stored = existing?.trainingCourseName ?? 'The course chosen before';
    return [{ id: storedCourseId, name: `${stored} (turned off or not listed; starts nothing)` }, ...courses];
  }, [courses, storedCourseId, existing?.trainingCourseName]);

  const vendorList = vendors
    .split('\n')
    .map((v) => v.trim())
    .filter(Boolean);

  const validate = (): Partial<Record<TypeField, string>> => {
    const next: Partial<Record<TypeField, string>> = {};
    if (!name.trim()) next.name = 'Name the type, such as EMT school.';
    const seen = (labels: string[]) => new Set(labels.map((l) => l.toLowerCase())).size !== labels.length;
    const lineLabels = lines.map((l) => l.label.trim());
    if (lineLabels.some((l) => !l)) next.lines = 'Name every cost line, or remove the empty one.';
    else if (seen(lineLabels)) next.lines = 'A cost line is listed twice.';
    const docLabels = docs.map((d) => d.label.trim());
    if (docLabels.some((l) => !l)) next.docs = 'Name every document, or remove the empty one.';
    else if (seen(docLabels)) next.docs = 'A document is listed twice.';
    const questionLabels = questions.map((q) => q.label.trim());
    if (questionLabels.some((l) => !l)) next.questions = 'Word every question, or remove the empty one.';
    else if (seen(questionLabels)) next.questions = 'A question is asked twice.';
    const stageLabels = stages.map((st) => st.label.trim());
    if (stageLabels.some((l) => !l)) next.stages = 'Name every payout stage, or remove the empty one.';
    else if (seen(stageLabels)) next.stages = 'A payout stage is listed twice.';
    else if (stages.some((st) => !AMOUNT_PATTERN.test(st.share.trim()) || Number(st.share) <= 0))
      next.stages = 'Give each stage a share such as 50 or 33.33.';
    else if (stages.length > 0 && stages.reduce((sum, st) => sum + shareHundredths(st.share.trim()), 0) !== 10000)
      next.stages = 'The shares must add up to 100%.';
    const windowText = windowDays.trim();
    if (windowText && (!/^\d+$/.test(windowText) || Number(windowText) < 1 || Number(windowText) > MAX_WINDOW_DAYS))
      next.windowDays = `Enter a whole number of days from 1 to ${String(MAX_WINDOW_DAYS)}, or leave it blank.`;
    if (commitment.on) {
      const monthsText = commitment.months.trim();
      const dateQuestions = questions
        .filter((q) => q.kind === ReimbursementCompletionKind.DATE)
        .map((q) => q.label.trim().toLowerCase());
      if (!/^\d+$/.test(monthsText) || Number(monthsText) < 1 || Number(monthsText) > MAX_COMMITMENT_MONTHS)
        next.commitment = `Enter a whole number of months from 1 to ${String(MAX_COMMITMENT_MONTHS)}.`;
      else if (!commitment.text.trim()) next.commitment = 'Enter the commitment the member agrees to.';
      else if (
        commitment.startsFrom === 'certification' &&
        !dateQuestions.includes(commitment.startQuestion.trim().toLowerCase())
      )
        next.commitment = 'Choose the date question whose answer starts the commitment.';
      else if (commitment.repayment === 'tiers') {
        const problem = tierProblem(commitment.tiers, Number(monthsText));
        if (problem) next.commitment = problem;
      }
    }
    if (vendorList.length > MAX_VENDORS) next.vendors = `List up to ${String(MAX_VENDORS)} vendors.`;
    else if (vendorList.some((v) => v.length > VENDOR_MAX)) next.vendors = 'Keep each vendor to 300 characters.';
    else if (seen(vendorList)) next.vendors = 'A vendor is listed twice.';
    if (statusGate.on && statusGate.value.length === 0) next.allowedStatuses = 'Tick at least one status.';
    for (const gate of NUMBER_GATES) {
      const draft = numberGates[gate.key];
      if (!draft.on) continue;
      const value = draft.value.trim();
      const valid = gate.money ? AMOUNT_PATTERN.test(value) : /^\d+$/.test(value);
      const n = Number(value);
      if (!valid || n <= 0 || n > gate.max) {
        next[gate.key] = gate.money
          ? 'Enter an amount such as 1500.00.'
          : `Enter a whole number from 1 to ${String(gate.max)}.`;
      }
    }
    return next;
  };

  const gatesPayload = (): ReimbursementGatesPayload => {
    const gates: ReimbursementGatesPayload = {
      allowedStatuses: statusGate.on ? { value: statusGate.value, mode: statusGate.mode } : null,
    };
    for (const gate of NUMBER_GATES) {
      const draft = numberGates[gate.key];
      if (!draft.on) {
        gates[gate.key] = null;
      } else if (gate.money) {
        gates[gate.key as 'maxPerRequest' | 'maxPerMemberPerYear'] = {
          value: Number(draft.value).toFixed(2),
          mode: draft.mode,
        };
      } else {
        gates[gate.key as 'minMembershipMonths' | 'maxRequestsPerYear'] = {
          value: Number(draft.value),
          mode: draft.mode,
        };
      }
    }
    return gates;
  };

  const handleSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const problems = validate();
    setSavedExcept(false);
    // A new type is added only once nothing is refused. An edit is a single
    // save (owner rule 2026-11-05, docs/KNOWN_LIMITATIONS.md "Forms — Save
    // With an Error"): a refused field is left out, so the type keeps its
    // stored value, the rest saves, and the field stays flagged.
    if (!existing && Object.keys(problems).length > 0) {
      setErrors(problems);
      return;
    }
    // Every field the dialog owns, a cleared one as null (CLAUDE.md pitfall #1).
    const payload: ReimbursementTypePayload = {
      name: name.trim(),
      description: blankToNull(description),
      isActive,
      budgetCategoryId: categoryId || null,
      approvalChainId: chainId || null,
      trainingCourseId: courseId || null,
      costLines: lines.map((l) => ({ label: l.label.trim(), required: l.required })),
      preferredVendors: vendorList,
      documents: docs.map((d) => ({
        label: d.label.trim(),
        required: d.required,
        nonPreferredOnly: d.nonPreferredOnly,
      })),
      gates: gatesPayload(),
      completionQuestions: questions.map((q) => ({
        label: q.label.trim(),
        kind: q.kind,
        required: q.required,
        proofRequired: q.proofRequired,
      })),
      payoutStages: stages.map((st) => ({
        label: st.label.trim(),
        share: Number(st.share.trim()).toFixed(2),
        after: st.after,
        payee: st.payee,
      })),
      completionWindowDays: windowDays.trim() ? Number(windowDays.trim()) : null,
      serviceCommitment: commitment.on
        ? {
            months: Number(commitment.months.trim()),
            startsFrom: commitment.startsFrom,
            startQuestion: commitment.startsFrom === 'certification' ? commitment.startQuestion.trim() : null,
            text: commitment.text.trim(),
            repayment: commitment.repayment,
            tiers:
              commitment.repayment === 'tiers'
                ? commitment.tiers.map((t) => ({
                    throughMonth: Number(t.throughMonth.trim()),
                    percent: Number(t.percent.trim()).toFixed(2),
                  }))
                : null,
          }
        : null,
    };
    setErrors({});
    setSaving(true);
    try {
      if (!existing) {
        await reimbursementTypeService.create(payload);
        toast.success('Request type added');
        onSaved();
        return;
      }
      const { refused } = await saveExceptRefused<TypeField, unknown>({
        payload: { ...payload },
        refused: problems,
        keysFor: (field) => TYPE_FIELD_KEYS[field],
        send: (body) => reimbursementTypeService.update(existing.id, body),
        place: (err) => placeApiError(TYPE_FIELD_SPECS, err),
      });
      if (Object.keys(refused).length === 0) {
        toast.success('Request type saved');
        onSaved();
        return;
      }
      setErrors(refused);
      setSavedExcept(true);
      onPartlySaved?.();
    } catch (err: unknown) {
      setErrors({ ...problems, form: getErrorMessage(err, 'Could not save the request type') });
    } finally {
      setSaving(false);
    }
  };

  const fieldError = (key: TypeField | 'form') =>
    errors[key] ? (
      <p role="alert" className="mt-1 text-sm text-red-800 dark:text-red-300">
        {errors[key]}
      </p>
    ) : null;

  return (
    <Modal
      isOpen
      onClose={requestClose}
      title={isEdit ? `Edit ${existing?.name ?? 'request type'}` : 'Add a reimbursement type'}
      size="lg"
      onSubmit={(e) => void handleSubmit(e)}
      noValidate
      footer={
        <>
          <button type="submit" disabled={saving} className="btn-primary">
            {saving ? 'Saving...' : isEdit ? 'Save type' : 'Add type'}
          </button>
          <button type="button" onClick={requestClose} className="btn-secondary">
            Cancel
          </button>
        </>
      }
    >
      <div className="space-y-5" onChange={touch}>
        <FormField
          id={`${uid}-name`}
          label="Name"
          required
          error={errors.name}
          maxLength={NAME_MAX}
          count={name.length}
        >
          {(field) => (
            <input
              {...field}
              type="text"
              value={name}
              maxLength={NAME_MAX}
              onChange={(e) => setName(e.target.value)}
              className="form-input"
            />
          )}
        </FormField>

        <FormField id={`${uid}-description`} label="What it covers" hint="Shown to members on the request form.">
          {(field) => (
            <textarea
              {...field}
              rows={2}
              value={description}
              maxLength={5000}
              onChange={(e) => setDescription(e.target.value)}
              className="form-input"
            />
          )}
        </FormField>

        <label className="text-theme-text-primary touch:min-h-11 flex items-center gap-3 text-sm font-medium">
          <input
            type="checkbox"
            className="form-checkbox"
            checked={isActive}
            onChange={(e) => setIsActive(e.target.checked)}
          />
          Offered to members
        </label>

        <div className="grid gap-4 sm:grid-cols-2">
          <FormField id={`${uid}-category`} label="Budget category" hint="The category it is paid from.">
            {(field) => (
              <select
                {...field}
                value={categoryId}
                onChange={(e) => setCategoryId(e.target.value)}
                className="form-input"
              >
                <option value="">None</option>
                {categories
                  .filter((c) => c.isActive || c.id === categoryId)
                  .map((category) => (
                    <option key={category.id} value={category.id}>
                      {category.name}
                    </option>
                  ))}
              </select>
            )}
          </FormField>
          <FormField
            id={`${uid}-chain`}
            label="Approval chain"
            hint="Leave as Default to use the chain for reimbursement requests at the request's amount."
          >
            {(field) => (
              <select {...field} value={chainId} onChange={(e) => setChainId(e.target.value)} className="form-input">
                <option value="">Default</option>
                {reimbursementChains.map((chain) => (
                  <option key={chain.id} value={chain.id}>
                    {chain.isActive ? chain.name : `${chain.name} (turned off; Default is used)`}
                  </option>
                ))}
              </select>
            )}
          </FormField>
          <FormField
            id={`${uid}-course`}
            label="Training course"
            hint={
              coursesUnavailable
                ? 'The training courses could not be loaded, so none can be chosen now.'
                : 'Approval puts the member on this course as scheduled training. The training officer completes it as usual.'
            }
          >
            {(field) => (
              <select {...field} value={courseId} onChange={(e) => setCourseId(e.target.value)} className="form-input">
                <option value="">None</option>
                {courseOptions.map((course) => (
                  <option key={course.id} value={course.id}>
                    {course.name}
                  </option>
                ))}
              </select>
            )}
          </FormField>
        </div>

        <fieldset className="space-y-2">
          <legend className="form-label">Cost lines</legend>
          <p className="text-theme-text-secondary text-xs">
            What a request is broken into, such as Tuition and Books. Leave empty to let members name their own.
          </p>
          {lines.map((line, index) => (
            <div key={`line-${String(index)}`} className="flex flex-wrap items-center gap-3">
              <label htmlFor={`${uid}-line-${String(index)}`} className="sr-only">
                Cost line {index + 1}
              </label>
              <input
                id={`${uid}-line-${String(index)}`}
                type="text"
                value={line.label}
                maxLength={LINE_MAX}
                onChange={(e) =>
                  setLines((prev) => prev.map((l, i) => (i === index ? { ...l, label: e.target.value } : l)))
                }
                className="form-input min-w-0 flex-1 basis-48"
              />
              <label className="text-theme-text-primary touch:min-h-11 flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  className="form-checkbox"
                  checked={line.required}
                  onChange={(e) =>
                    setLines((prev) => prev.map((l, i) => (i === index ? { ...l, required: e.target.checked } : l)))
                  }
                />
                Required
              </label>
              <button
                type="button"
                onClick={() => {
                  touch();
                  setLines((prev) => prev.filter((_, i) => i !== index));
                }}
                className="btn-icon text-theme-text-secondary hover:text-theme-text-primary"
                aria-label={`Remove cost line ${line.label || String(index + 1)}`}
              >
                <Trash2 className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
          ))}
          {lines.length < MAX_LINES && (
            <button
              type="button"
              onClick={() => {
                touch();
                setLines((prev) => [...prev, { label: '', required: false }]);
              }}
              className="btn-secondary inline-flex items-center gap-1.5 text-sm"
            >
              <Plus className="h-4 w-4" aria-hidden="true" />
              Add a cost line
            </button>
          )}
          {fieldError('lines')}
        </fieldset>

        <FormField
          id={`${uid}-vendors`}
          label="Preferred vendors"
          hint="One per line. A request naming another vendor is asked for the documents marked below."
          error={errors.vendors}
        >
          {(field) => (
            <textarea
              {...field}
              rows={3}
              value={vendors}
              onChange={(e) => setVendors(e.target.value)}
              className="form-input"
            />
          )}
        </FormField>

        <fieldset className="space-y-2">
          <legend className="form-label">Documents</legend>
          <p className="text-theme-text-secondary text-xs">
            What a member attaches before submitting, such as a course syllabus or a price quote.
          </p>
          {docs.map((doc, index) => (
            <div key={`doc-${String(index)}`} className="flex flex-wrap items-center gap-3">
              <label htmlFor={`${uid}-doc-${String(index)}`} className="sr-only">
                Document {index + 1}
              </label>
              <input
                id={`${uid}-doc-${String(index)}`}
                type="text"
                value={doc.label}
                maxLength={DOC_MAX}
                onChange={(e) =>
                  setDocs((prev) => prev.map((d, i) => (i === index ? { ...d, label: e.target.value } : d)))
                }
                className="form-input min-w-0 flex-1 basis-48"
              />
              <label className="text-theme-text-primary touch:min-h-11 flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  className="form-checkbox"
                  checked={doc.required}
                  onChange={(e) =>
                    setDocs((prev) => prev.map((d, i) => (i === index ? { ...d, required: e.target.checked } : d)))
                  }
                />
                Required
              </label>
              <label className="text-theme-text-primary touch:min-h-11 flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  className="form-checkbox"
                  checked={doc.nonPreferredOnly}
                  onChange={(e) =>
                    setDocs((prev) =>
                      prev.map((d, i) => (i === index ? { ...d, nonPreferredOnly: e.target.checked } : d))
                    )
                  }
                />
                Only for other vendors
              </label>
              <button
                type="button"
                onClick={() => {
                  touch();
                  setDocs((prev) => prev.filter((_, i) => i !== index));
                }}
                className="btn-icon text-theme-text-secondary hover:text-theme-text-primary"
                aria-label={`Remove document ${doc.label || String(index + 1)}`}
              >
                <Trash2 className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
          ))}
          {docs.length < MAX_DOCS && (
            <button
              type="button"
              onClick={() => {
                touch();
                setDocs((prev) => [...prev, { label: '', required: true, nonPreferredOnly: false }]);
              }}
              className="btn-secondary inline-flex items-center gap-1.5 text-sm"
            >
              <Plus className="h-4 w-4" aria-hidden="true" />
              Add a document
            </button>
          )}
          {fieldError('docs')}
        </fieldset>

        <fieldset className="space-y-2">
          <legend className="form-label">Completion questions</legend>
          <p className="text-theme-text-secondary text-xs">
            What the member answers once the course is done, such as Passed the course or Attendance %. Proof asks for a
            file, such as a certificate.
          </p>
          {questions.map((question, index) => (
            <div key={`question-${String(index)}`} className="flex flex-wrap items-center gap-3">
              <label htmlFor={`${uid}-question-${String(index)}`} className="sr-only">
                Question {index + 1}
              </label>
              <input
                id={`${uid}-question-${String(index)}`}
                type="text"
                value={question.label}
                maxLength={QUESTION_MAX}
                onChange={(e) =>
                  setQuestions((prev) => prev.map((q, i) => (i === index ? { ...q, label: e.target.value } : q)))
                }
                className="form-input min-w-0 flex-1 basis-48"
              />
              <label htmlFor={`${uid}-question-kind-${String(index)}`} className="sr-only">
                Answer for question {index + 1}
              </label>
              <select
                id={`${uid}-question-kind-${String(index)}`}
                value={question.kind}
                onChange={(e) =>
                  setQuestions((prev) => prev.map((q, i) => (i === index ? { ...q, kind: kindOf(e.target.value) } : q)))
                }
                className="form-input w-36"
              >
                {Object.entries(REIMBURSEMENT_COMPLETION_KIND_LABELS).map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </select>
              <label className="text-theme-text-primary touch:min-h-11 flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  className="form-checkbox"
                  checked={question.required}
                  onChange={(e) =>
                    setQuestions((prev) => prev.map((q, i) => (i === index ? { ...q, required: e.target.checked } : q)))
                  }
                />
                Required
              </label>
              <label className="text-theme-text-primary touch:min-h-11 flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  className="form-checkbox"
                  checked={question.proofRequired}
                  onChange={(e) =>
                    setQuestions((prev) =>
                      prev.map((q, i) => (i === index ? { ...q, proofRequired: e.target.checked } : q))
                    )
                  }
                />
                Proof
              </label>
              <button
                type="button"
                onClick={() => {
                  touch();
                  setQuestions((prev) => prev.filter((_, i) => i !== index));
                }}
                className="btn-icon text-theme-text-secondary hover:text-theme-text-primary"
                aria-label={`Remove question ${question.label || String(index + 1)}`}
              >
                <Trash2 className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
          ))}
          {questions.length < MAX_QUESTIONS && (
            <button
              type="button"
              onClick={() => {
                touch();
                setQuestions((prev) => [
                  ...prev,
                  { label: '', kind: ReimbursementCompletionKind.YES_NO, required: true, proofRequired: false },
                ]);
              }}
              className="btn-secondary inline-flex items-center gap-1.5 text-sm"
            >
              <Plus className="h-4 w-4" aria-hidden="true" />
              Add a question
            </button>
          )}
          {fieldError('questions')}
        </fieldset>

        <FormField
          id={`${uid}-window`}
          label="Completion deadline (days)"
          hint="Days after the course end date to send the completion claim. The member is emailed 14 days before; after it the approval lapses and its budget hold is released. Leave blank for no deadline."
          error={errors.windowDays}
        >
          {(field) => (
            <input
              {...field}
              type="text"
              inputMode="numeric"
              value={windowDays}
              onChange={(e) => setWindowDays(e.target.value)}
              className="form-input w-28"
            />
          )}
        </FormField>

        <fieldset className="space-y-2">
          <legend className="form-label">Payout plan</legend>
          <p className="text-theme-text-secondary text-xs">
            How an approved request is paid, such as 50% to the school on enrollment and 50% to the member once
            certified. With no stages, it is paid in one payment once completion is verified.
          </p>
          {stages.map((stage, index) => (
            <div key={`stage-${String(index)}`} className="flex flex-wrap items-center gap-3">
              <label htmlFor={`${uid}-stage-${String(index)}`} className="sr-only">
                Stage {index + 1}
              </label>
              <input
                id={`${uid}-stage-${String(index)}`}
                type="text"
                value={stage.label}
                maxLength={STAGE_MAX}
                onChange={(e) =>
                  setStages((prev) => prev.map((st, i) => (i === index ? { ...st, label: e.target.value } : st)))
                }
                className="form-input min-w-0 flex-1 basis-40"
              />
              <label htmlFor={`${uid}-stage-share-${String(index)}`} className="sr-only">
                Share of the total for stage {index + 1}, in percent
              </label>
              <div className="flex items-center gap-1">
                <input
                  id={`${uid}-stage-share-${String(index)}`}
                  type="text"
                  inputMode="decimal"
                  value={stage.share}
                  onChange={(e) =>
                    setStages((prev) => prev.map((st, i) => (i === index ? { ...st, share: e.target.value } : st)))
                  }
                  className="form-input w-20"
                />
                <span className="text-theme-text-secondary text-sm" aria-hidden="true">
                  %
                </span>
              </div>
              <label htmlFor={`${uid}-stage-after-${String(index)}`} className="sr-only">
                When stage {index + 1} is paid
              </label>
              <select
                id={`${uid}-stage-after-${String(index)}`}
                value={stage.after}
                onChange={(e) =>
                  setStages((prev) =>
                    prev.map((st, i) => (i === index ? { ...st, after: afterOf(e.target.value) } : st))
                  )
                }
                className="form-input w-full sm:w-auto"
              >
                {Object.entries(REIMBURSEMENT_PAYOUT_AFTER_LABELS).map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </select>
              <label htmlFor={`${uid}-stage-payee-${String(index)}`} className="sr-only">
                Who stage {index + 1} pays
              </label>
              <select
                id={`${uid}-stage-payee-${String(index)}`}
                value={stage.payee}
                onChange={(e) =>
                  setStages((prev) =>
                    prev.map((st, i) => (i === index ? { ...st, payee: payeeOf(e.target.value) } : st))
                  )
                }
                className="form-input w-full sm:w-auto"
              >
                {Object.entries(REIMBURSEMENT_PAYOUT_PAYEE_LABELS).map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </select>
              <button
                type="button"
                onClick={() => {
                  touch();
                  setStages((prev) => prev.filter((_, i) => i !== index));
                }}
                className="btn-icon text-theme-text-secondary hover:text-theme-text-primary"
                aria-label={`Remove stage ${stage.label || String(index + 1)}`}
              >
                <Trash2 className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
          ))}
          {stages.length < MAX_STAGES && (
            <button
              type="button"
              onClick={() => {
                touch();
                setStages((prev) => [
                  ...prev,
                  {
                    label: '',
                    share: prev.length === 0 ? '100' : '',
                    after: ReimbursementPayoutAfter.COMPLETION,
                    payee: ReimbursementPayoutPayee.EITHER,
                  },
                ]);
              }}
              className="btn-secondary inline-flex items-center gap-1.5 text-sm"
            >
              <Plus className="h-4 w-4" aria-hidden="true" />
              Add a stage
            </button>
          )}
          {fieldError('stages')}
        </fieldset>

        <fieldset id={TYPE_FIELD_SPECS.commitment.id} className="space-y-2">
          <legend className="form-label">Service commitment</legend>
          <p className="text-theme-text-secondary text-xs">
            How long a member must stay once the department pays, in words they agree to when they submit. A request
            keeps the words it was agreed to, so a change here applies only to requests submitted after it.
          </p>
          <label className="text-theme-text-primary flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              className="form-checkbox"
              checked={commitment.on}
              onChange={(e) => {
                touch();
                setCommitment((c) => ({ ...c, on: e.target.checked }));
              }}
            />
            Ask for a service commitment
          </label>
          {commitment.on && (
            <div className="space-y-3 pl-6">
              <div className="flex flex-wrap gap-3">
                <div>
                  <label htmlFor={`${uid}-commitment-months`} className="form-label">
                    Months
                  </label>
                  <input
                    id={`${uid}-commitment-months`}
                    type="text"
                    inputMode="numeric"
                    value={commitment.months}
                    onChange={(e) => {
                      touch();
                      setCommitment((c) => ({ ...c, months: e.target.value }));
                    }}
                    className="form-input w-24"
                  />
                </div>
                <div>
                  <label htmlFor={`${uid}-commitment-start`} className="form-label">
                    Counted from
                  </label>
                  <select
                    id={`${uid}-commitment-start`}
                    value={commitment.startsFrom}
                    onChange={(e) => {
                      touch();
                      setCommitment((c) => ({ ...c, startsFrom: startOf(e.target.value) }));
                    }}
                    className="form-input"
                  >
                    <option value="last_payout">The last payment</option>
                    <option value="course_end">The course end date</option>
                    <option value="certification">A date on the completion claim</option>
                  </select>
                </div>
                {commitment.startsFrom === 'certification' && (
                  <div>
                    <label htmlFor={`${uid}-commitment-question`} className="form-label">
                      Date question
                    </label>
                    <select
                      id={`${uid}-commitment-question`}
                      value={commitment.startQuestion}
                      onChange={(e) => {
                        touch();
                        setCommitment((c) => ({ ...c, startQuestion: e.target.value }));
                      }}
                      className="form-input"
                    >
                      <option value="">Choose a question</option>
                      {questions
                        .filter((q) => q.kind === ReimbursementCompletionKind.DATE && q.label.trim())
                        .map((q) => (
                          <option key={q.label} value={q.label.trim()}>
                            {q.label.trim()}
                          </option>
                        ))}
                    </select>
                  </div>
                )}
              </div>
              <div>
                <label htmlFor={`${uid}-commitment-text`} className="form-label">
                  What the member agrees to
                </label>
                <textarea
                  id={`${uid}-commitment-text`}
                  rows={3}
                  maxLength={COMMITMENT_TEXT_MAX}
                  value={commitment.text}
                  onChange={(e) => {
                    touch();
                    setCommitment((c) => ({ ...c, text: e.target.value }));
                  }}
                  className="form-input"
                />
              </div>
              <div className="space-y-2">
                <div>
                  <label htmlFor={`${uid}-commitment-repayment`} className="form-label">
                    If they leave during the months, they repay
                  </label>
                  <select
                    id={`${uid}-commitment-repayment`}
                    value={commitment.repayment}
                    onChange={(e) => {
                      touch();
                      const repayment = repaymentOf(e.target.value);
                      setCommitment((c) => ({
                        ...c,
                        repayment,
                        tiers:
                          repayment === 'tiers' && c.tiers.length === 0 ? [{ throughMonth: '', percent: '' }] : c.tiers,
                      }));
                    }}
                    className="form-input"
                  >
                    <option value="full">Everything paid</option>
                    <option value="prorated">A share for the whole months left</option>
                    <option value="tiers">A percent by when they leave</option>
                  </select>
                </div>
                <p className="text-theme-text-secondary text-xs">
                  Leaving before the months start repays everything paid so far, and leaving after they end repays
                  nothing. The finance office can waive what is owed, with a reason.
                </p>
                {commitment.repayment === 'tiers' && (
                  <div className="space-y-2">
                    {commitment.tiers.map((tier, index) => (
                      <div key={index} className="flex flex-wrap items-center gap-2 text-sm">
                        <label htmlFor={`${uid}-tier-month-${String(index)}`} className="text-theme-text-primary">
                          Leaving before the end of month
                        </label>
                        <input
                          id={`${uid}-tier-month-${String(index)}`}
                          type="text"
                          inputMode="numeric"
                          value={tier.throughMonth}
                          onChange={(e) => {
                            touch();
                            setCommitment((c) => ({
                              ...c,
                              tiers: c.tiers.map((t, i) => (i === index ? { ...t, throughMonth: e.target.value } : t)),
                            }));
                          }}
                          className="form-input w-20"
                        />
                        <label htmlFor={`${uid}-tier-percent-${String(index)}`} className="text-theme-text-primary">
                          repays
                        </label>
                        <input
                          id={`${uid}-tier-percent-${String(index)}`}
                          type="text"
                          inputMode="decimal"
                          value={tier.percent}
                          onChange={(e) => {
                            touch();
                            setCommitment((c) => ({
                              ...c,
                              tiers: c.tiers.map((t, i) => (i === index ? { ...t, percent: e.target.value } : t)),
                            }));
                          }}
                          className="form-input w-20"
                        />
                        <span className="text-theme-text-primary">%</span>
                        <button
                          type="button"
                          onClick={() => {
                            touch();
                            setCommitment((c) => ({ ...c, tiers: c.tiers.filter((_, i) => i !== index) }));
                          }}
                          className="btn-icon text-theme-text-secondary hover:text-theme-text-primary"
                          aria-label={`Remove repayment tier ${String(index + 1)}`}
                        >
                          <Trash2 className="h-4 w-4" aria-hidden="true" />
                        </button>
                      </div>
                    ))}
                    <p className="text-theme-text-secondary text-xs">Months after the last tier repay nothing.</p>
                    {commitment.tiers.length < MAX_REPAYMENT_TIERS && (
                      <button
                        type="button"
                        onClick={() => {
                          touch();
                          setCommitment((c) => ({ ...c, tiers: [...c.tiers, { throughMonth: '', percent: '' }] }));
                        }}
                        className="btn-secondary inline-flex items-center gap-1.5 text-sm"
                      >
                        <Plus className="h-4 w-4" aria-hidden="true" />
                        Add a tier
                      </button>
                    )}
                  </div>
                )}
              </div>
            </div>
          )}
          {fieldError('commitment')}
        </fieldset>

        <fieldset className="space-y-3">
          <legend className="form-label">Eligibility</legend>
          <p className="text-theme-text-secondary text-xs">
            Each limit either stops the request being submitted, or lets it through and tells its approvers.
          </p>

          <div className="border-theme-surface-border space-y-2 rounded-lg border p-3">
            <label className="text-theme-text-primary touch:min-h-11 flex items-center gap-3 text-sm font-medium">
              <input
                type="checkbox"
                className="form-checkbox"
                checked={statusGate.on}
                onChange={(e) => setStatusGate((g) => ({ ...g, on: e.target.checked }))}
              />
              Only members with these statuses
            </label>
            {statusGate.on && (
              <>
                <div className="flex flex-wrap gap-3 pl-7">
                  {REIMBURSEMENT_GATEABLE_STATUSES.map((status) => (
                    <label
                      key={status.value}
                      className="text-theme-text-primary touch:min-h-11 flex items-center gap-2 text-sm"
                    >
                      <input
                        type="checkbox"
                        className="form-checkbox"
                        checked={statusGate.value.includes(status.value)}
                        onChange={(e) =>
                          setStatusGate((g) => ({
                            ...g,
                            value: e.target.checked
                              ? [...g.value, status.value]
                              : g.value.filter((v) => v !== status.value),
                          }))
                        }
                      />
                      {status.label}
                    </label>
                  ))}
                </div>
                <GateModeSelect
                  id={`${uid}-status-mode`}
                  value={statusGate.mode}
                  onChange={(mode) => setStatusGate((g) => ({ ...g, mode }))}
                />
                {fieldError('allowedStatuses')}
              </>
            )}
          </div>

          {NUMBER_GATES.map((gate) => {
            const draft = numberGates[gate.key];
            const set = (next: Partial<GateDraft>) =>
              setNumberGates((prev) => ({ ...prev, [gate.key]: { ...prev[gate.key], ...next } }));
            return (
              <div key={gate.key} className="border-theme-surface-border space-y-2 rounded-lg border p-3">
                <label className="text-theme-text-primary touch:min-h-11 flex items-center gap-3 text-sm font-medium">
                  <input
                    type="checkbox"
                    className="form-checkbox"
                    checked={draft.on}
                    onChange={(e) => set({ on: e.target.checked })}
                  />
                  {gate.label}
                </label>
                {draft.on && (
                  <div className="flex flex-wrap items-end gap-3 pl-7">
                    <div>
                      <label htmlFor={`${uid}-${gate.key}`} className="form-label">
                        {gate.money ? 'Amount' : 'Number'} ({gate.unit})
                      </label>
                      <input
                        id={`${uid}-${gate.key}`}
                        type="text"
                        inputMode={gate.money ? 'decimal' : 'numeric'}
                        value={draft.value}
                        onChange={(e) => set({ value: e.target.value })}
                        aria-invalid={errors[gate.key] ? true : undefined}
                        className="form-input w-40"
                      />
                    </div>
                    <GateModeSelect
                      id={`${uid}-${gate.key}-mode`}
                      value={draft.mode}
                      onChange={(mode) => set({ mode })}
                    />
                    <div className="basis-full">{fieldError(gate.key)}</div>
                  </div>
                )}
              </div>
            );
          })}
        </fieldset>

        {savedExcept && (
          <p role="status" className="alert-warning text-sm">
            Saved, except the fields flagged above, which keep their stored values. Fix them and save again.
          </p>
        )}
        {errors.form && (
          <p role="alert" className="text-sm text-red-800 dark:text-red-300">
            {errors.form}
          </p>
        )}
      </div>
    </Modal>
  );
};

const GateModeSelect: React.FC<{
  id: string;
  value: ReimbursementGateMode;
  onChange: (mode: ReimbursementGateMode) => void;
}> = ({ id, value, onChange }) => (
  <div className="pl-7 sm:pl-0">
    <label htmlFor={id} className="form-label">
      When a request is over it
    </label>
    <select id={id} value={value} onChange={(e) => onChange(modeOf(e.target.value))} className="form-input">
      <option value={ReimbursementGateMode.BLOCK}>Stop it being submitted</option>
      <option value={ReimbursementGateMode.WARN}>Let it through and tell the approvers</option>
    </select>
  </div>
);
