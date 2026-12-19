/**
 * The completion claim on an approved reimbursement request: the member
 * answers the type's questions once the course is done, and the finance
 * office verifies the claim or sends it back with a reason (owner decisions,
 * 2026-12-16; `app/services/reimbursement_request_completion.py`).
 *
 * Who may do what is the server's answer (`canClaim`, `canVerify`), and the
 * proof still missing is its list (`missingProof`), not a rule worked out
 * here (CLAUDE.md pitfall #29). The server also reads each answer against
 * its question's kind; the form only shapes the input for it.
 */

import React, { useId, useState } from 'react';
import { CheckCircle, ClipboardCheck, Undo2 } from 'lucide-react';
import toast from 'react-hot-toast';
import { PromptDialog } from '@/components/ux/PromptDialog';
import { useSubmitGuard } from '@/hooks/useSubmitGuard';
import { useTimezone } from '@/hooks/useTimezone';
import { formatCalendarDate, formatDateTime } from '@/utils/dateFormatting';
import { getErrorMessage } from '@/utils/errorHandling';
import { reimbursementRequestService } from '../services/reimbursementApi';
import {
  ReimbursementCompletionKind,
  ReimbursementCompletionState,
  ReimbursementRequestStatus,
  type ReimbursementCompletionAnswer,
  type ReimbursementRequestRecord,
} from '../types';

interface Props {
  request: ReimbursementRequestRecord;
  onChanged: (next: ReimbursementRequestRecord) => void;
}

const answerText = (answer: ReimbursementCompletionAnswer): string => {
  if (answer.value === null) return 'Not answered';
  if (answer.kind === ReimbursementCompletionKind.YES_NO) return answer.value === 'yes' ? 'Yes' : 'No';
  if (answer.kind === ReimbursementCompletionKind.DATE) return formatCalendarDate(answer.value);
  return answer.value;
};

export const ReimbursementCompletionPanel: React.FC<Props> = ({ request: r, onChanged }) => {
  const uid = useId();
  const tz = useTimezone();
  const { busy, run } = useSubmitGuard();
  // Seeded only from an answer to the same question as it stands now: an
  // answer kept from before the type changed a question's kind would sit
  // hidden behind a blank field and fail the server's check.
  const [values, setValues] = useState<Record<string, string>>(() =>
    Object.fromEntries(
      r.completionQuestions.map((question) => [
        question.label,
        r.completionAnswers.find((answer) => answer.label === question.label && answer.kind === question.kind)?.value ??
          '',
      ])
    )
  );
  const [returning, setReturning] = useState(false);
  const [returnError, setReturnError] = useState<string | null>(null);

  // A paid request keeps its verified claim on show: it is paid only once the
  // claim is verified, and the answers are its record.
  if (r.status !== ReimbursementRequestStatus.APPROVED && r.status !== ReimbursementRequestStatus.PAID) return null;
  const claimed = r.completionState === ReimbursementCompletionState.CLAIMED;
  const verified = r.completionState === ReimbursementCompletionState.VERIFIED;
  const sentBack = r.completionState == null && Boolean(r.completionReturnReason);
  if (!r.canClaim && !claimed && !verified && !sentBack) return null;

  const blankRequired = r.completionQuestions.filter((q) => q.required !== false && !(values[q.label] ?? '').trim());
  const claimBlocked = r.missingProof.length > 0 || blankRequired.length > 0;

  const handleClaim = () =>
    run(async () => {
      try {
        const answers = r.completionQuestions.map((q) => ({
          label: q.label,
          value: (values[q.label] ?? '').trim() || null,
        }));
        onChanged(await reimbursementRequestService.claimCompletion(r.id, answers));
        toast.success('Completion claim sent');
      } catch (err: unknown) {
        toast.error(getErrorMessage(err, 'Could not send the claim'));
      }
    });

  const handleVerify = () =>
    run(async () => {
      try {
        onChanged(await reimbursementRequestService.verifyCompletion(r.id, r.completionClaimNumber));
        toast.success('Completion verified');
      } catch (err: unknown) {
        toast.error(getErrorMessage(err, 'Could not verify the claim'));
      }
    });

  const handleReturn = (reason: string) =>
    run(async () => {
      setReturnError(null);
      try {
        onChanged(await reimbursementRequestService.returnCompletion(r.id, reason, r.completionClaimNumber));
        setReturning(false);
        toast.success('Claim sent back to the member');
      } catch (err: unknown) {
        setReturnError(getErrorMessage(err, 'Could not send the claim back'));
      }
    });

  return (
    <section className="card p-6" aria-labelledby={`${uid}-heading`}>
      <h2 id={`${uid}-heading`} className="text-theme-text-primary text-lg font-semibold">
        Completion
      </h2>

      {verified && (
        <p className="text-theme-text-primary mt-2 flex items-center gap-2 text-sm">
          <CheckCircle className="h-4 w-4 shrink-0 text-green-700 dark:text-green-400" aria-hidden="true" />
          Verified{r.completionVerifiedAt ? ` ${formatDateTime(r.completionVerifiedAt, tz)}` : ''}.
        </p>
      )}
      {claimed && (
        <p className="text-theme-text-secondary mt-2 text-sm">
          Claimed{r.completionClaimedAt ? ` ${formatDateTime(r.completionClaimedAt, tz)}` : ''}; waiting for the finance
          office to verify it.
        </p>
      )}

      {(claimed || verified) && r.completionAnswers.length > 0 && (
        <dl className="mt-3 space-y-2">
          {r.completionAnswers.map((answer) => (
            <div key={answer.label} className="flex flex-wrap justify-between gap-x-4 text-sm">
              <dt className="text-theme-text-secondary min-w-0 wrap-break-word">{answer.label}</dt>
              <dd className="text-theme-text-primary font-medium">{answerText(answer)}</dd>
            </div>
          ))}
        </dl>
      )}

      {sentBack && !r.canClaim && (
        <div className="alert-warning mt-3 text-sm" role="note">
          <p className="font-medium">The last claim was sent back:</p>
          <p className="mt-0.5 whitespace-pre-line">{r.completionReturnReason}</p>
        </div>
      )}

      {r.canVerify && (
        <div className="mt-4 flex flex-wrap gap-2">
          <button
            type="button"
            disabled={busy}
            onClick={() => void handleVerify()}
            className="btn-primary inline-flex items-center gap-1.5 text-sm"
          >
            <CheckCircle className="h-3.5 w-3.5" aria-hidden="true" />
            Verify claim
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => {
              setReturnError(null);
              setReturning(true);
            }}
            className="btn-secondary inline-flex items-center gap-1.5 text-sm"
          >
            <Undo2 className="h-3.5 w-3.5" aria-hidden="true" />
            Send back
          </button>
        </div>
      )}

      {r.canClaim && (
        <form
          className="mt-3 space-y-4"
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            void handleClaim();
          }}
        >
          {r.completionReturnReason && (
            <div className="alert-warning text-sm" role="note">
              <p className="font-medium">Your last claim was sent back:</p>
              <p className="mt-0.5 whitespace-pre-line">{r.completionReturnReason}</p>
            </div>
          )}
          <p className="text-theme-text-secondary text-sm">
            Once the course is done, answer these and send the claim. The finance office checks it before you are paid.
          </p>
          {r.completionQuestions.map((question, index) => {
            const id = `${uid}-q-${String(index)}`;
            const value = values[question.label] ?? '';
            const set = (next: string) => setValues((prev) => ({ ...prev, [question.label]: next }));
            const required = question.required !== false;
            return (
              <div key={question.label}>
                <label htmlFor={id} className="form-label">
                  {question.label}
                  {required && <span className="text-red-800 dark:text-red-300"> *</span>}
                </label>
                {question.kind === ReimbursementCompletionKind.YES_NO ? (
                  <select id={id} value={value} onChange={(e) => set(e.target.value)} className="form-input w-40">
                    <option value="">Choose</option>
                    <option value="yes">Yes</option>
                    <option value="no">No</option>
                  </select>
                ) : question.kind === ReimbursementCompletionKind.DATE ? (
                  <input
                    id={id}
                    type="date"
                    value={value}
                    onChange={(e) => set(e.target.value)}
                    className="form-input w-48"
                  />
                ) : (
                  <input
                    id={id}
                    type="text"
                    inputMode="decimal"
                    maxLength={40}
                    value={value}
                    onChange={(e) => set(e.target.value)}
                    className="form-input w-40"
                  />
                )}
                {question.proof_required && (
                  <p className="text-theme-text-secondary mt-1 text-xs">Attach proof for this under Files.</p>
                )}
              </div>
            );
          })}
          {claimBlocked && (
            <div id={`${uid}-blocked`} className="alert-warning text-sm">
              <p className="font-medium">Before you can send the claim:</p>
              <ul className="mt-1 list-disc pl-5">
                {blankRequired.map((q) => (
                  <li key={`answer-${q.label}`}>Answer {q.label}.</li>
                ))}
                {r.missingProof.map((label) => (
                  <li key={`proof-${label}`}>Attach proof for {label}.</li>
                ))}
              </ul>
            </div>
          )}
          <button
            type="submit"
            disabled={busy || claimBlocked}
            aria-describedby={claimBlocked ? `${uid}-blocked` : undefined}
            className="btn-primary inline-flex items-center gap-1.5 text-sm disabled:cursor-not-allowed"
          >
            <ClipboardCheck className="h-3.5 w-3.5" aria-hidden="true" />
            Send completion claim
          </button>
        </form>
      )}

      <PromptDialog
        isOpen={returning}
        onClose={() => setReturning(false)}
        onSubmit={(reason) => void handleReturn(reason)}
        title="Send this claim back?"
        message="The member is emailed the reason and can fix their answers or proof, then claim again."
        label="What needs fixing"
        multiline
        required
        confirmLabel="Send back"
        cancelLabel="Keep it"
        loading={busy}
        error={returnError}
      />
    </section>
  );
};
