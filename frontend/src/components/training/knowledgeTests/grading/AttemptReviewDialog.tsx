import { useCallback, useState } from 'react';
import { Modal } from '@/components/Modal';
import { LoadFailedNotice } from '@/components/training/LoadFailedNotice';
import { useConfirm } from '@/contexts/ConfirmContext';
import { useTimezone } from '@/hooks/useTimezone';
import { knowledgeTestService } from '@/services/knowledgeTestService';
import { useAuthStore } from '@/stores/authStore';
import type { KnowledgeAttempt, KnowledgeReviewGrade } from '@/types/knowledgeTest';
import { formatDateTime } from '@/utils/dateFormatting';
import { getErrorMessage } from '@/utils/errorHandling';
import { useBuilderLoad } from '../builder/useBuilderLoad';
import { ReviewQuestion, type GradeDraft } from './ReviewQuestion';

export function AttemptReviewDialog({
  id,
  onClose,
  autoScores,
  onSaved,
}: {
  id: string;
  onClose: () => void;
  autoScores: Readonly<Record<string, number>>;
  onSaved: (next: KnowledgeAttempt, originalScores: Record<string, number>) => void;
}) {
  const [drafts, setDrafts] = useState<Record<string, GradeDraft>>({});
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const { confirm } = useConfirm();
  const viewer = useAuthStore((state) => state.user?.id);
  const timezone = useTimezone();
  const load = useCallback(() => knowledgeTestService.getAttempt(id), [id]);
  const { resource, adopt, reload } = useBuilderLoad(load, 'Could not load the attempt');
  const attempt = resource.status === 'ready' ? resource.data : null;
  const checked = attempt?.review ?? [];
  const own = attempt?.user_id === viewer;
  const final = attempt?.status === 'submitted';
  const editable =
    attempt?.review != null &&
    attempt.status !== 'in_progress' &&
    !own &&
    !(final && (attempt.passed || attempt.credited));
  const dirty = Object.keys(drafts).length > 0;
  const stillPending = checked.filter((q) => q.grading_status === 'pending' && drafts[q.id]?.points == null).length;

  const save = async (finalize: boolean) => {
    if (!attempt || !editable || saving || (finalize && stillPending)) return;
    const grades: Record<string, KnowledgeReviewGrade> = {};
    const originals: Record<string, number> = {};
    for (const [qid, draft] of Object.entries(drafts)) {
      const question = checked.find((item) => item.id === qid);
      if (!question) continue;
      if (
        draft.points === null ||
        !Number.isFinite(draft.points) ||
        draft.points < 0 ||
        draft.points > question.points
      ) {
        setError(`Enter points between 0 and ${question.points} for question ${checked.indexOf(question) + 1}.`);
        return;
      }
      grades[qid] = { points_awarded: draft.points, feedback: draft.feedback.trim() || null };
      if (question.grading_status === 'auto' && question.points_awarded !== null)
        originals[qid] = question.points_awarded;
    }
    if (
      (final || finalize) &&
      !(await confirm({
        title: final ? 'Save regrade?' : 'Finalize attempt?',
        message:
          'This recalculates the score and records the result for linked requirements. An attempt that passes or receives requirement credit cannot be regraded here.',
        confirmLabel: final ? 'Save regrade' : 'Finalize',
        variant: 'warning',
      }))
    )
      return;
    setSaving(true);
    setError('');
    setNotice('');
    try {
      const next = await knowledgeTestService.reviewAttempt(id, { grades, finalize });
      adopt(next);
      setDrafts({});
      setNotice(finalize ? 'Attempt finalized.' : final ? 'Regrade saved.' : 'Draft grades saved.');
      onSaved(next, originals);
    } catch (err: unknown) {
      setError(getErrorMessage(err, 'Could not save the grades'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      isOpen
      size="xl"
      title={attempt ? `Review attempt: ${attempt.user_name ?? 'Member'}` : 'Review attempt'}
      onClose={() => {
        if (!saving) onClose();
      }}
      closeOnEscape={!saving}
      showCloseButton={!saving}
      isDirty={dirty && !saving}
      discardMessage="Unsaved grades and feedback will be lost."
      footer={
        editable && (
          <div className="flex flex-wrap justify-end gap-2">
            {final ? (
              <button
                type="button"
                className="btn-primary"
                disabled={saving || !dirty}
                onClick={() => void save(false)}
              >
                Save regrade
              </button>
            ) : (
              <>
                <button
                  type="button"
                  className="btn-secondary"
                  disabled={saving || !dirty}
                  onClick={() => void save(false)}
                >
                  Save draft
                </button>
                <button
                  type="button"
                  className="btn-primary"
                  disabled={saving || stillPending > 0}
                  onClick={() => void save(true)}
                >
                  Finalize attempt
                </button>
              </>
            )}
          </div>
        )
      }
    >
      <div className="space-y-4">
        {resource.status === 'loading' && <p role="status">Loading attempt…</p>}
        {resource.status === 'error' && <LoadFailedNotice message={resource.message} onRetry={reload} />}
        {attempt && (
          <>
            <section className="card space-y-2 p-4" aria-label="Attempt result">
              <h4 className="font-semibold">{attempt.test_name}</h4>
              {attempt.submitted_at && (
                <p className="text-sm">Submitted {formatDateTime(attempt.submitted_at, timezone)}</p>
              )}
              {final ? (
                <>
                  <p className="font-semibold">
                    {attempt.passed ? 'Passed' : 'Not passed'} — {attempt.score ?? '—'}%
                  </p>
                  <p className="text-sm">
                    {attempt.points_earned ?? '—'} of {attempt.points_possible ?? '—'} points · passing score{' '}
                    {attempt.passing_score}%
                  </p>
                  <p className="text-sm">
                    {attempt.credited
                      ? 'Requirement credit recorded.'
                      : (attempt.credit_note ?? 'No requirement credit recorded.')}
                  </p>
                </>
              ) : attempt.status === 'pending_review' ? (
                <>
                  <p className="font-semibold">Pending review</p>
                  <p className="text-sm">{attempt.pending_question_count} answers awaiting a saved grade.</p>
                  <p className="text-sm">
                    Points entered so far: {checked.reduce((total, item) => total + (item.points_awarded ?? 0), 0)} of{' '}
                    {checked.reduce((total, item) => total + (item.grading_status === 'ungraded' ? 0 : item.points), 0)}
                    .
                  </p>
                  {stillPending > 0 && <p className="text-sm">Grade every pending answer before finalizing.</p>}
                </>
              ) : (
                <p>In progress — not yet submitted.</p>
              )}
              {own && <p className="text-sm">You cannot grade your own attempt.</p>}
              {!own && final && (attempt.passed || attempt.credited) && (
                <p className="text-sm">Passed or credited attempts cannot be regraded here.</p>
              )}
            </section>
            {notice && (
              <p role="status" className="alert-success">
                {notice}
              </p>
            )}
            {error && (
              <p role="alert" className="alert-danger">
                {error}
              </p>
            )}
            {attempt.review == null ? (
              <p className="text-theme-text-muted text-sm">No review details available.</p>
            ) : (
              <fieldset disabled={saving}>
                <legend className="sr-only">Grade questions</legend>
                <ol className="space-y-3">
                  {checked.map((question, index) => (
                    <ReviewQuestion
                      key={question.id}
                      q={question}
                      index={index}
                      attemptId={id}
                      answer={attempt.answers[question.id]}
                      files={attempt.evidence.filter((file) => file.question_id === question.id)}
                      editable={editable}
                      autoPoints={autoScores[question.id]}
                      draft={drafts[question.id]}
                      change={(draft) =>
                        setDrafts((previous) => {
                          const next = { ...previous };
                          if (draft) next[question.id] = draft;
                          else delete next[question.id];
                          return next;
                        })
                      }
                    />
                  ))}
                </ol>
              </fieldset>
            )}
          </>
        )}
      </div>
    </Modal>
  );
}
