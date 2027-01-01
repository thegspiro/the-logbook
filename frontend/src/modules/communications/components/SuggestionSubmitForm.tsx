/**
 * Submit to a suggestion box.
 *
 * The follow-up key an anonymous submission receives is shown once and kept
 * only in this component's state — never localStorage: station computers are
 * shared, and a key left in one browser would hand the thread to whoever sits
 * down next.
 *
 * A box with intake questions asks them first, on a step of their own; the
 * title, details and screenshots follow once they are answered. The answers
 * decide where the submission goes and whether it can be anonymous, so the
 * member sees that before writing anything. A box with no questions keeps the
 * single page it always had.
 */

import React, { useEffect, useRef, useState } from 'react';
import toast from 'react-hot-toast';
import { ArrowLeft, ArrowRight, Copy, KeyRound, Loader2, Lightbulb } from 'lucide-react';
import { EmptyState, FileDropzone } from '../../../components/ux';
import { FIELD_ERROR_CLASS, FormField } from '../../../components/ux/FormField';
import { SuggestionAnonymityMode } from '../../../constants/suggestions';
import { useFieldErrors, type FieldErrors, type FieldSpecs } from '../../../hooks/useFieldErrors';
import { useUnsavedChanges } from '../../../hooks/useUnsavedChanges';
import { getErrorMessage } from '../../../utils/errorHandling';
import { suggestionsService } from '../services/suggestionsService';
import type { IntakeQuestion, SubmissionReceipt, SuggestionBoxPublic } from '../types/suggestions';
import {
  answersToSend,
  intakeInputId,
  resolveRoute,
  savedQuestions,
  visibleQuestionIds,
} from '../utils/suggestionRouting';
import IntakeQuestionsFields from './IntakeQuestionsFields';

// Mirrors the backend's screenshot rules in suggestion_service.py
// (ALLOWED_SCREENSHOT_MIME, MAX_SCREENSHOT_BYTES, SCREENSHOT_MAX_DIMENSIONS),
// which are what actually refuse or resize a file; these only describe them.
const MAX_SCREENSHOTS = 5;
const MAX_SCREENSHOT_MB = 10;
const SCREENSHOT_MAX_EDGE_PX = 2560;
const SCREENSHOT_ACCEPT = 'image/png,image/jpeg,image/webp,image/gif';
const MAX_TITLE_LENGTH = 200;
const MAX_DETAILS_LENGTH = 10000;

type SubmitField = 'title' | 'details' | 'screenshots';
const SUBMIT_FIELDS: FieldSpecs<SubmitField> = {
  title: { id: 'suggestion-title', label: 'Title' },
  details: { id: 'suggestion-details', label: 'Details' },
  screenshots: { id: 'suggestion-screenshots', label: 'Screenshots' },
};

/** Every shown required question left blank, as an error on that question. */
function unansweredQuestions(
  questions: readonly IntakeQuestion[] | undefined,
  answers: Readonly<Record<string, string>>
): Record<string, string> {
  const visible = visibleQuestionIds(questions, answers);
  const errors: Record<string, string> = {};
  for (const question of savedQuestions(questions)) {
    if (question.required && visible.has(question.id) && !(answers[question.id] ?? '').trim()) {
      errors[question.id] = `Answer “${question.label}”.`;
    }
  }
  return errors;
}

/**
 * The question a server refusal names, if any. suggestion_intake.py names a
 * question by its label in single quotes ("'Station' needs a number.",
 * "Please answer 'Station'."); the refusal is a 400 string, not a 422, so the
 * label is the only key there is.
 */
function questionNamedIn(message: string, questions: readonly IntakeQuestion[] | undefined): string | undefined {
  return savedQuestions(questions).find((q) => message.includes(`'${q.label}'`))?.id;
}

interface SuggestionSubmitFormProps {
  onSubmitted?: (() => void) | undefined;
}

function anonymityHint(box: SuggestionBoxPublic): string {
  if (box.anonymityMode === SuggestionAnonymityMode.REQUIRED) {
    return 'Submissions to this box are always anonymous. Your name is not recorded.';
  }
  if (box.anonymityMode === SuggestionAnonymityMode.DISABLED) {
    return 'Submissions to this box include your name.';
  }
  return 'You can submit with your name or anonymously.';
}

const SuggestionSubmitForm: React.FC<SuggestionSubmitFormProps> = ({ onSubmitted }) => {
  const [boxes, setBoxes] = useState<SuggestionBoxPublic[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [boxId, setBoxId] = useState('');
  const [title, setTitle] = useState('');
  const [details, setDetails] = useState('');
  const [anonymous, setAnonymous] = useState(false);
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [screenshots, setScreenshots] = useState<File[]>([]);
  const [dropzoneKey, setDropzoneKey] = useState(0);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [receipt, setReceipt] = useState<SubmissionReceipt | null>(null);
  const [step, setStep] = useState<'questions' | 'details'>('questions');
  const stepHeadingRef = useRef<HTMLHeadingElement>(null);
  const stepChanged = useRef(false);
  const fieldErrors = useFieldErrors(SUBMIT_FIELDS);
  const [answerErrors, setAnswerErrors] = useState<Record<string, string>>({});
  // Focus waits for the step's fields to render: a refused answer can send the
  // member back from the details step to a question that is not on screen yet.
  const focusAfterRender = useRef<string | null>(null);

  // A typed suggestion is kept from a reload or a closed tab (forms review
  // F-6); a box picked and nothing else typed is not worth a question.
  useUnsavedChanges({
    hasChanges:
      !isSubmitting &&
      (title.trim() !== '' ||
        details.trim() !== '' ||
        screenshots.length > 0 ||
        Object.values(answers).some((v) => v.trim() !== '')),
  });

  const flagAnswers = (errors: Record<string, string>) => {
    setAnswerErrors(errors);
    const first = savedQuestions(chosenBox?.intakeQuestions).find((q) => errors[q.id]);
    if (first) focusAfterRender.current = intakeInputId(first.id);
  };

  useEffect(() => {
    let cancelled = false;
    suggestionsService
      .listBoxes()
      .then((data) => {
        if (cancelled) return;
        setBoxes(data);
        setBoxId((current) => current || (data.length === 1 ? (data[0]?.id ?? '') : ''));
      })
      .catch(() => {
        if (!cancelled) setLoadError('Unable to load suggestion boxes. Try again.');
      })
      .finally(() => {
        if (!cancelled) setIsLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const chosenBox = boxes.find((b) => b.id === boxId);
  // An answer may send the submission to another box, whose anonymity and
  // follow-up rules then apply. The server makes the same decision; this
  // only shows the member where it is going before they send it.
  const routeId = chosenBox ? resolveRoute(chosenBox.intakeQuestions, answers) : null;
  const routedTo = routeId && routeId !== chosenBox?.id ? boxes.find((b) => b.id === routeId) : undefined;
  const box = routedTo ?? chosenBox;
  // A box that promised anonymity keeps the promise wherever an answer
  // sends the submission; the server applies the same rule.
  const anonymityPromised = chosenBox?.anonymityMode === SuggestionAnonymityMode.REQUIRED;
  const willBeAnonymous =
    box?.anonymityMode === SuggestionAnonymityMode.REQUIRED ||
    (box?.anonymityMode === SuggestionAnonymityMode.ALLOWED && (anonymous || anonymityPromised));
  // The member asked for anonymity in the box they chose, and their answers
  // now send it somewhere that records names. Say so before they submit.
  const losesAnonymity =
    Boolean(routedTo) &&
    anonymous &&
    chosenBox?.anonymityMode === SuggestionAnonymityMode.ALLOWED &&
    routedTo?.anonymityMode === SuggestionAnonymityMode.DISABLED;

  const questions = savedQuestions(chosenBox?.intakeQuestions);
  const hasQuestions = questions.length > 0;
  const onQuestionsStep = hasQuestions && step === 'questions';

  // Move focus to the new step's heading so a screen reader announces it and
  // keyboard focus is not left on a button that has just disappeared.
  // A step change made to show a refused answer focuses that answer instead.
  useEffect(() => {
    if (!stepChanged.current) return;
    stepChanged.current = false;
    if (!focusAfterRender.current) stepHeadingRef.current?.focus();
  }, [step]);

  // After the step effect above, which yields to this one when it is set.
  useEffect(() => {
    if (!focusAfterRender.current) return;
    document.getElementById(focusAfterRender.current)?.focus();
    focusAfterRender.current = null;
  });

  const goToStep = (next: 'questions' | 'details') => {
    stepChanged.current = true;
    setStep(next);
  };

  const handleBoxChange = (id: string) => {
    setBoxId(id);
    // Answers are keyed by another box's question ids; none carry over.
    setAnswers({});
    setAnswerErrors({});
    setStep('questions');
  };

  /**
   * Named on the field or the question it concerns (forms review F-3), not in
   * a toast and not by the browser's bubble: the form is noValidate. Continue
   * and Submit are never greyed out; pressing one says what is missing.
   */
  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    fieldErrors.setFormError(null);
    // Nothing offers a way to submit before a box is chosen: Continue and
    // Submit only appear once one is.
    if (!chosenBox || !box) return;
    if (onQuestionsStep) {
      const missing = unansweredQuestions(chosenBox.intakeQuestions, answers);
      if (Object.keys(missing).length > 0) {
        flagAnswers(missing);
        return;
      }
      setAnswerErrors({});
      goToStep('details');
      return;
    }
    const problems: FieldErrors<SubmitField> = {};
    if (!title.trim()) problems.title = 'Give your suggestion a title.';
    if (!details.trim()) problems.details = 'Describe your suggestion.';
    if (screenshots.length > MAX_SCREENSHOTS) {
      problems.screenshots = `Attach at most ${MAX_SCREENSHOTS} screenshots; remove ${screenshots.length - MAX_SCREENSHOTS}.`;
    }
    fieldErrors.setErrors(problems);
    if (Object.keys(problems).length > 0) {
      fieldErrors.focusFirst(problems);
      return;
    }
    setIsSubmitting(true);
    try {
      const result = await suggestionsService.submit(chosenBox.id, {
        title: title.trim(),
        details: details.trim(),
        anonymous: willBeAnonymous,
        screenshots,
        answers: answersToSend(chosenBox.intakeQuestions, answers),
      });
      setReceipt(result);
      setTitle('');
      setDetails('');
      setAnonymous(false);
      setAnswers({});
      setAnswerErrors({});
      setStep('questions');
      setScreenshots([]);
      setDropzoneKey((k) => k + 1);
      if (!result.followUpKey) {
        toast.success(
          result.boxName && result.boxName !== chosenBox.name
            ? `Thank you — your submission was sent to ${result.boxName}.`
            : 'Thank you — your submission was sent.'
        );
      }
      onSubmitted?.();
    } catch (err: unknown) {
      const message = getErrorMessage(err, 'Unable to submit. Try again.');
      const question = questionNamedIn(message, chosenBox.intakeQuestions);
      if (question) {
        // The answer is on the first step: go back to it, with the reason on
        // the question and everything typed on this step kept.
        goToStep('questions');
        flagAnswers({ [question]: message });
      } else {
        // Said in the form, by the button, rather than in a toast that leaves.
        fieldErrors.setFormError(message);
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  const copyKey = async (key: string) => {
    try {
      await navigator.clipboard.writeText(key);
      toast.success('Key copied');
    } catch {
      toast.error('Copy failed — select the key and copy it manually.');
    }
  };

  if (isLoading) {
    return <p className="text-theme-text-muted text-sm">Loading suggestion boxes…</p>;
  }
  if (loadError) {
    return (
      <p role="alert" className="alert-danger text-sm">
        {loadError}
      </p>
    );
  }
  if (boxes.length === 0) {
    return (
      <EmptyState
        icon={Lightbulb}
        title="No suggestion boxes yet"
        description="Your department has not opened any suggestion boxes."
      />
    );
  }

  const formErrorText = (
    <p role="alert" className={`text-sm ${FIELD_ERROR_CLASS}`}>
      {fieldErrors.formError}
    </p>
  );

  return (
    // A reading width, not the full content column: at desktop widths a
    // full-width title field and a wide, short details box are hard to scan.
    <div className="max-w-3xl space-y-6">
      {receipt?.followUpKey && (
        <div className="alert-warning space-y-2" role="status">
          <p className="text-theme-text-primary flex items-center gap-2 font-semibold">
            <KeyRound className="h-4 w-4" aria-hidden="true" />
            Save your follow-up key
          </p>
          <p className="text-theme-text-secondary text-sm">
            Your submission was sent anonymously
            {receipt.boxName && receipt.boxName !== chosenBox?.name ? ` to ${receipt.boxName}` : ''}. This key is the
            only way to see replies and respond. It is shown once and cannot be recovered — nobody, including the
            reviewers, can look it up for you.
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <code className="bg-theme-surface border-theme-surface-border rounded border px-2 py-1 text-sm break-all select-all">
              {receipt.followUpKey}
            </code>
            <button
              type="button"
              className="btn-secondary inline-flex items-center gap-1 px-3 py-1.5 text-sm"
              onClick={() => void copyKey(receipt.followUpKey ?? '')}
            >
              <Copy className="h-4 w-4" aria-hidden="true" />
              Copy
            </button>
            <button type="button" className="btn-secondary px-3 py-1.5 text-sm" onClick={() => setReceipt(null)}>
              I saved it
            </button>
          </div>
        </div>
      )}

      <form noValidate onSubmit={(e) => void handleSubmit(e)} className="card space-y-4 p-4 sm:p-6">
        {hasQuestions && (
          <h2
            ref={stepHeadingRef}
            tabIndex={-1}
            className="text-theme-text-primary text-base font-semibold focus:outline-none"
          >
            {onQuestionsStep ? 'Step 1 of 2: A few questions' : 'Step 2 of 2: Your suggestion'}
          </h2>
        )}

        {!hasQuestions || onQuestionsStep ? (
          <FormField id="suggestion-box" label="Suggestion box" required hint={chosenBox?.description}>
            {(field) => (
              <select {...field} className="form-input" value={boxId} onChange={(e) => handleBoxChange(e.target.value)}>
                <option value="">Choose a box…</option>
                {boxes.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
              </select>
            )}
          </FormField>
        ) : (
          <p className="text-theme-text-secondary text-sm">
            Suggestion box: <span className="text-theme-text-primary font-medium">{chosenBox?.name}</span>
          </p>
        )}

        {chosenBox && onQuestionsStep && (
          <IntakeQuestionsFields
            questions={chosenBox.intakeQuestions}
            values={answers}
            errors={answerErrors}
            onChange={(id, value) => {
              setAnswers((current) => ({ ...current, [id]: value }));
              // Answering a flagged question is the answer to its flag.
              setAnswerErrors((current) => {
                if (!(id in current)) return current;
                const rest = { ...current };
                delete rest[id];
                return rest;
              });
            }}
          />
        )}

        {routedTo && (
          <p className="alert-info text-theme-text-primary flex items-start gap-2 text-sm" role="status">
            <ArrowRight className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <span>
              Based on your answers, this will be sent to <strong>{routedTo.name}</strong> instead of {chosenBox?.name},
              and only its reviewers will read it.
            </span>
          </p>
        )}
        {losesAnonymity && (
          <p className="alert-warning text-theme-text-primary text-sm" role="alert">
            {routedTo?.name} does not accept anonymous submissions, so this will include your name. Change your answer
            if you want to stay anonymous.
          </p>
        )}

        {onQuestionsStep && fieldErrors.formError && formErrorText}

        {onQuestionsStep && (
          <button type="submit" className="btn-primary inline-flex items-center gap-2 px-4 py-2">
            Continue
            <ArrowRight className="h-4 w-4" aria-hidden="true" />
          </button>
        )}

        {box && !onQuestionsStep && (
          <>
            <div className="alert-info text-sm">
              <p className="text-theme-text-primary">
                {anonymityHint(anonymityPromised && chosenBox ? chosenBox : box)}
              </p>
              <p className="text-theme-text-secondary mt-1">
                {box.followUpEnabled
                  ? 'Reviewers may reply with questions, and you can follow the status of your submission.'
                  : 'This box is one-way: reviewers read submissions but do not reply.'}
              </p>
            </div>

            {box.anonymityMode === SuggestionAnonymityMode.ALLOWED && !anonymityPromised && (
              <label className="text-theme-text-primary touch:min-h-[44px] flex items-start gap-2 text-sm">
                <input
                  type="checkbox"
                  className="form-checkbox mt-0.5"
                  checked={anonymous}
                  onChange={(e) => setAnonymous(e.target.checked)}
                />
                <span>
                  Submit anonymously
                  <span className="text-theme-text-muted block text-xs">
                    Your name is not stored with the submission.
                    {box.followUpEnabled ? ' You will get a private key to follow up.' : ''}
                  </span>
                </span>
              </label>
            )}

            <FormField
              id={SUBMIT_FIELDS.title.id}
              label="Title"
              required
              error={fieldErrors.errors.title}
              maxLength={MAX_TITLE_LENGTH}
              count={title.length}
            >
              {(field) => (
                <input
                  {...field}
                  className="form-input"
                  value={title}
                  onChange={(e) => {
                    setTitle(e.target.value);
                    fieldErrors.setError('title', null);
                  }}
                />
              )}
            </FormField>

            <FormField
              id={SUBMIT_FIELDS.details.id}
              label="Details"
              required
              error={fieldErrors.errors.details}
              maxLength={MAX_DETAILS_LENGTH}
              count={details.length}
            >
              {(field) => (
                <textarea
                  {...field}
                  className="form-input"
                  rows={6}
                  value={details}
                  onChange={(e) => {
                    setDetails(e.target.value);
                    fieldErrors.setError('details', null);
                  }}
                />
              )}
            </FormField>

            <div id={SUBMIT_FIELDS.screenshots.id} tabIndex={-1} className="focus:outline-none">
              <span className="form-label">Screenshots (optional, up to {MAX_SCREENSHOTS})</span>
              <p className="text-theme-text-muted mb-2 text-xs">
                PNG, JPEG, WebP or GIF, up to {MAX_SCREENSHOT_MB} MB each. Larger images are scaled down to{' '}
                {SCREENSHOT_MAX_EDGE_PX} pixels on the longest side, and animated GIFs keep only their first frame.
              </p>
              <FileDropzone
                key={dropzoneKey}
                accept={SCREENSHOT_ACCEPT}
                multiple
                maxSizeMB={MAX_SCREENSHOT_MB}
                label="Drop screenshots here or click to browse"
                onFilesSelected={(files) => {
                  setScreenshots(files);
                  fieldErrors.setError('screenshots', null);
                }}
              />
              {/* Said as soon as the sixth lands, not only when Submit refuses it. */}
              {screenshots.length > MAX_SCREENSHOTS && (
                <p role="alert" className={`mt-1 text-sm ${FIELD_ERROR_CLASS}`}>
                  {screenshots.length} screenshots selected. Remove{' '}
                  {screenshots.length - MAX_SCREENSHOTS === 1 ? 'one' : screenshots.length - MAX_SCREENSHOTS} to submit;
                  at most {MAX_SCREENSHOTS} can be attached.
                </p>
              )}
              {willBeAnonymous && (
                <p className="text-theme-text-muted mt-1 text-xs">
                  Image metadata (such as location and device) is removed. Check the screenshots themselves do not show
                  your name.
                </p>
              )}
            </div>

            {fieldErrors.formError && formErrorText}

            <div className="flex flex-wrap items-center gap-2">
              {hasQuestions && (
                <button
                  type="button"
                  className="btn-secondary inline-flex items-center gap-2 px-4 py-2"
                  onClick={() => goToStep('questions')}
                  disabled={isSubmitting}
                >
                  <ArrowLeft className="h-4 w-4" aria-hidden="true" />
                  Back to the questions
                </button>
              )}
              <button
                type="submit"
                className="btn-primary inline-flex items-center gap-2 px-4 py-2 disabled:opacity-60"
                disabled={isSubmitting}
              >
                {isSubmitting && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
                {willBeAnonymous ? 'Submit anonymously' : 'Submit'}
              </button>
            </div>
          </>
        )}
      </form>
    </div>
  );
};

export default SuggestionSubmitForm;
