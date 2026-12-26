import { Link, useParams } from 'react-router';
import { BookOpenCheck, Clock, Loader2, Lock } from 'lucide-react';
import { EvidenceAnswer } from '@/components/training/knowledgeTests/taker/EvidenceAnswer';
import { QuestionAnswer } from '@/components/training/knowledgeTests/shared/QuestionAnswer';
import { hasAnswer } from '@/components/training/knowledgeTests/shared/answerValues';
import { ResultView } from '@/components/training/knowledgeTests/taker/ResultView';
import { needsLockConfirmation } from '@/components/training/knowledgeTests/taker/needsLockConfirmation';
import { useAttemptSession } from '@/components/training/knowledgeTests/taker/useAttemptSession';
import { TrainingPageHeader } from '@/components/training/TrainingPageHeader';
import { useConfirm } from '@/contexts/ConfirmContext';
import { isSafeExternalUrl } from '@/utils/safeUrl';

function formatClock(seconds: number): string {
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}

function AttemptSession({ attemptId }: { attemptId: string }) {
  const { confirm } = useConfirm();
  const session = useAttemptSession(attemptId);
  const { attempt, answers, error, loadError, operation, remaining } = session;
  const open = attempt?.status === 'in_progress';
  const disabled = (operation !== null && operation !== 'save') || remaining === 0;

  const submit = async () => {
    if (!attempt) return;
    const unanswered =
      attempt.hidden_question_count +
      attempt.questions.filter((q) => needsLockConfirmation(q) || !hasAnswer(answers[q.id])).length;
    const unconfirmed = attempt.questions.some((q) => needsLockConfirmation(q) && hasAnswer(answers[q.id]));
    const ok = await confirm({
      title: 'Submit your answers?',
      message:
        unanswered > 0
          ? `${unanswered} question${unanswered === 1 ? ' is' : 's are'} unanswered and will be marked wrong.${unconfirmed ? ' Answers you have not confirmed are not saved.' : ''} You cannot change your answers after submitting.`
          : 'You cannot change your answers after submitting.',
      confirmLabel: 'Submit',
      cancelLabel: 'Keep working',
      variant: unanswered > 0 ? 'warning' : 'info',
    });
    if (ok) await session.submit();
  };

  return (
    <div className="mx-auto max-w-7xl px-4 py-8 sm:px-6 lg:px-8">
      <TrainingPageHeader
        icon={BookOpenCheck}
        title={attempt?.test_name ?? 'Knowledge test'}
        actions={
          open &&
          remaining !== null && (
            <span
              className="badge bg-theme-surface-secondary text-theme-text-primary gap-1"
              aria-live={remaining === 60 || remaining === 0 ? 'polite' : 'off'}
            >
              <Clock className="h-4 w-4" aria-hidden="true" />
              {formatClock(remaining)} left
            </span>
          )
        }
      />
      <div className="mx-auto max-w-3xl space-y-4">
        {!attempt &&
          (loadError ? (
            <p className="alert-danger card p-4" role="alert">
              {loadError}
            </p>
          ) : (
            <div className="flex h-64 items-center justify-center" role="status">
              <Loader2 className="text-theme-text-muted h-6 w-6 animate-spin" aria-hidden="true" />
              <span className="sr-only">Loading test</span>
            </div>
          ))}
        {attempt && !open && <ResultView attempt={attempt} />}
        {attempt && open && (
          <>
            {attempt.instructions && (
              <p className="text-theme-text-secondary text-sm whitespace-pre-wrap">{attempt.instructions}</p>
            )}
            <ol className="space-y-3">
              {attempt.questions.map((q, index) => {
                const scenario = q.scenario;
                const newScenario = scenario && attempt.questions[index - 1]?.scenario?.id !== scenario.id;
                const template = q.question_type === 'fill_in_blank' || q.question_type === 'inline_dropdown';
                const lockConfirmation = needsLockConfirmation(q);
                const prompt =
                  q.question_type === 'calculated_numeric'
                    ? q.prompt.replace(/\{\{([\w-]+)\}\}/g, (token: string, key: string) =>
                        String(q.config.values[key] ?? token)
                      )
                    : q.prompt;
                return (
                  <li key={q.id} className="space-y-3">
                    {newScenario && (
                      <section className="card bg-theme-surface-secondary space-y-2 p-4">
                        <h2 className="font-semibold">{scenario.title}</h2>
                        {scenario.narrative && <p className="break-words whitespace-pre-wrap">{scenario.narrative}</p>}
                        {isSafeExternalUrl(scenario.image_url) && (
                          <img
                            src={scenario.image_url ?? ''}
                            alt="Scenario reference"
                            className="max-h-96 max-w-full"
                          />
                        )}
                        {scenario.locked && (
                          <p className="text-sm">
                            Locked progression: Confirm each answer to continue. Confirmed answers cannot be changed.
                          </p>
                        )}
                      </section>
                    )}
                    <fieldset
                      className="card space-y-3 p-4"
                      disabled={disabled || q.locked || (q.question_type === 'file_upload' && operation === 'save')}
                    >
                      <legend className="legend-inside text-theme-text-primary font-medium break-words whitespace-pre-wrap">
                        <span className="text-theme-text-muted mr-2">{index + 1}.</span>
                        {template ? 'Complete the passage' : prompt}
                      </legend>
                      {q.locked && (
                        <p className="badge bg-theme-surface-secondary">
                          <Lock className="mr-1 h-4 w-4" aria-hidden="true" /> Answer locked
                        </p>
                      )}
                      {q.question_type !== 'hotspot' &&
                        q.question_type !== 'image_labeling' &&
                        isSafeExternalUrl(q.image_url) && (
                          <img src={q.image_url ?? ''} alt="Question reference" className="max-h-96 max-w-full" />
                        )}
                      {q.question_type === 'file_upload' ? (
                        <>
                          {(q.locked_progression || scenario?.locked) && !q.locked && (
                            <p className="text-sm">
                              Uploading the first file locks this answer
                              {scenario?.locked ? ' and continues the scenario' : ''}.
                            </p>
                          )}
                          <EvidenceAnswer
                            attemptId={attemptId}
                            files={attempt.evidence.filter((file) => file.question_id === q.id)}
                            kinds={q.config.accepted_kinds}
                            max={q.config.max_files}
                            locked={q.locked}
                            disabled={disabled}
                            upload={(file) => {
                              void session.upload(q.id, file);
                            }}
                            remove={(id) => {
                              void session.remove(id);
                            }}
                          />
                        </>
                      ) : (
                        <QuestionAnswer
                          question={q}
                          answer={answers[q.id]}
                          change={(value) => session.choose(q.id, value, lockConfirmation)}
                        />
                      )}
                      {lockConfirmation && (
                        <button
                          type="button"
                          className="btn-primary"
                          disabled={operation !== null || !hasAnswer(answers[q.id])}
                          onClick={() => void session.lock(q.id)}
                        >
                          Lock answer and continue
                        </button>
                      )}
                    </fieldset>
                  </li>
                );
              })}
            </ol>
            {attempt.hidden_question_count > 0 && (
              <p className="text-theme-text-muted text-sm" role="status">
                {attempt.hidden_question_count} more scenario{' '}
                {attempt.hidden_question_count === 1 ? 'question unlocks' : 'questions unlock'} as you progress.
              </p>
            )}
            <div className="action-bar-safe surface-opaque border-theme-surface-border sticky bottom-0 flex flex-wrap items-center justify-between gap-2 border-t py-3">
              <span className="text-theme-text-muted text-sm" aria-live="polite">
                {operation === 'evidence' ? 'Updating evidence…' : operation ? 'Saving…' : session.message}
              </span>
              <button
                type="button"
                className="btn-primary"
                disabled={operation !== null || remaining === 0}
                onClick={() => void submit()}
              >
                Submit answers
              </button>
              {error && (
                <div className="flex w-full flex-wrap items-center gap-2">
                  <p className="text-theme-alert-danger-text text-sm" role="alert">
                    {error}
                  </p>
                  {session.canRetrySave && (
                    <button
                      type="button"
                      className="btn-secondary"
                      disabled={operation !== null || remaining === 0}
                      onClick={() => void session.retry()}
                    >
                      Retry save
                    </button>
                  )}
                </div>
              )}
            </div>
          </>
        )}
        {!open && (attempt || loadError) && (
          <Link to="/training/knowledge-tests" className="btn-secondary">
            Back to knowledge tests
          </Link>
        )}
      </div>
    </div>
  );
}

export function KnowledgeTestAttemptPage() {
  const { attemptId } = useParams<{ attemptId: string }>();
  return attemptId ? <AttemptSession key={attemptId} attemptId={attemptId} /> : null;
}

export default KnowledgeTestAttemptPage;
