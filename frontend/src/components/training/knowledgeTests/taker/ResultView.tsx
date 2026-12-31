import type { KnowledgeAttempt } from '@/types/knowledgeTest';
import { AnswerKey } from '../shared/AnswerKey';
import { QuestionAnswer } from '../shared/QuestionAnswer';
import { isStationDevice } from '@/utils/stationDevice';
import { EvidenceList } from './EvidenceAnswer';

const readOnly = () => undefined;

/** Why the test ended, when it was not the member who submitted it. */
function LeavingNotice({ attempt }: { attempt: KnowledgeAttempt }) {
  if (!attempt.ended_by_leaving) return null;
  return (
    <p className="alert-warning card p-4" role="status">
      This test was submitted because you left it {attempt.leave_count} time{attempt.leave_count === 1 ? '' : 's'}. The
      answers you had given were graded.
    </p>
  );
}

export function ResultView({ attempt }: { attempt: KnowledgeAttempt }) {
  if (attempt.status === 'pending_review')
    return (
      <div className="space-y-4">
        <LeavingNotice attempt={attempt} />
        <div className="alert-info card space-y-2 p-4" role="status">
          <p className="text-lg font-semibold">Awaiting officer review</p>
          <p>
            Your answers were submitted. Your score, pass or fail result, and training requirement credit will be
            finalized after an officer grades your attempt.
          </p>
        </div>
      </div>
    );
  return (
    <div className="space-y-4">
      <LeavingNotice attempt={attempt} />
      <div className={`card p-4 ${attempt.passed ? 'alert-success' : 'alert-danger'}`} role="status">
        <p className="text-lg font-semibold">
          {attempt.passed ? 'Passed' : 'Not passed'} — {attempt.score ?? 0}%
        </p>
        <p className="text-sm">
          {attempt.points_earned ?? 0} of {attempt.points_possible ?? 0} points. Passing is {attempt.passing_score}%.
        </p>
      </div>
      <p className="text-theme-text-secondary text-sm">
        {attempt.credited
          ? 'This result was recorded on your training requirement.'
          : attempt.credit_note
            ? `Not recorded on a requirement: ${attempt.credit_note}.`
            : 'No training requirement credit was recorded.'}
      </p>
      {attempt.review ? (
        <ol className="space-y-3">
          {attempt.review.map((q, i) => (
            <li key={q.id} className="card space-y-3 p-4">
              <h3 className="font-medium">
                {i + 1}.{' '}
                {q.question_type === 'fill_in_blank' || q.question_type === 'inline_dropdown'
                  ? 'Complete the passage'
                  : q.prompt}
              </h3>
              <p className="text-sm">
                <span>
                  {q.grading_status === 'ungraded'
                    ? 'Not graded'
                    : q.correct === true
                      ? 'Correct'
                      : q.correct === false
                        ? 'Incorrect'
                        : 'Graded'}
                </span>
                {q.points_awarded != null && (
                  <>
                    {' '}
                    · {q.points_awarded} of {q.grading_status === 'ungraded' ? 0 : q.points} points
                  </>
                )}
                {q.grading_status === 'officer' && ' · Graded by an officer'}
              </p>
              <div className="space-y-2">
                <p className="text-sm font-semibold">Your answer</p>
                {q.question_type === 'file_upload' ? (
                  <EvidenceList
                    attemptId={attempt.id}
                    files={attempt.evidence.filter((file) => file.question_id === q.id)}
                  />
                ) : attempt.answers[q.id] === undefined ? (
                  <p>Unanswered</p>
                ) : (
                  <fieldset disabled aria-label="Your answer">
                    <QuestionAnswer question={q} answer={attempt.answers[q.id]} change={readOnly} />
                  </fieldset>
                )}
              </div>
              {q.grading_status !== 'ungraded' &&
                q.question_type !== 'open_ended' &&
                q.question_type !== 'file_upload' && (
                  <div className="space-y-2">
                    <p className="text-sm font-semibold">Answer key</p>
                    <AnswerKey q={q} />
                  </div>
                )}
              {q.explanation && <p className="text-sm">{q.explanation}</p>}
              {q.feedback && <p className="text-sm">Officer feedback: {q.feedback}</p>}
            </li>
          ))}
        </ol>
      ) : (
        <p className="text-theme-text-muted text-sm">
          {isStationDevice()
            ? 'Answers are not shown at a shared station. If this test shows them, they are on your own phone or computer.'
            : 'This test does not show the answers after submission.'}
        </p>
      )}
    </div>
  );
}
