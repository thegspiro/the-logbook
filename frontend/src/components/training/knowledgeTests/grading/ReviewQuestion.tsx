import type { KnowledgeAnswer, KnowledgeEvidenceFile, KnowledgeQuestionReviewed } from '@/types/knowledgeTest';
import { isSafeExternalUrl } from '@/utils/safeUrl';
import { NumberField, TextField } from '../builder/BuilderFields';
import { AnswerKey } from '../shared/AnswerKey';
import { QuestionAnswer } from '../shared/QuestionAnswer';
import { hasAnswer } from '../shared/answerValues';
import { ReviewEvidence } from './ReviewEvidence';

export interface GradeDraft {
  points: number | null;
  feedback: string;
}

const readOnly = () => undefined;

export function ReviewQuestion({
  q,
  index,
  answer,
  files,
  attemptId,
  editable,
  draft,
  change,
}: {
  q: KnowledgeQuestionReviewed;
  index: number;
  answer: KnowledgeAnswer | undefined;
  files: KnowledgeEvidenceFile[];
  attemptId: string;
  editable: boolean;
  draft: GradeDraft | undefined;
  change: (draft: GradeDraft | undefined) => void;
}) {
  const manual = q.question_type === 'open_ended' || q.question_type === 'file_upload';
  const rubric = manual && q.answer_key.rubric;
  const ungraded = q.grading_status === 'ungraded';
  const pending = q.grading_status === 'pending';
  const override = q.grading_status === 'auto' || q.auto_points != null;
  return (
    <li className="card space-y-3 p-4">
      {q.scenario && (
        <section className="bg-theme-surface-secondary space-y-2 rounded-md p-3" aria-label="Scenario context">
          <p className="text-sm font-semibold">Scenario: {q.scenario.title}</p>
          {q.scenario.narrative && <p className="text-sm break-words whitespace-pre-wrap">{q.scenario.narrative}</p>}
          {isSafeExternalUrl(q.scenario.image_url) && (
            <img
              loading="lazy"
              src={q.scenario.image_url ?? ''}
              alt="Scenario reference"
              className="max-h-80 max-w-full"
            />
          )}
        </section>
      )}
      <h4 className="font-semibold">
        {index + 1}.{' '}
        {q.question_type === 'fill_in_blank' || q.question_type === 'inline_dropdown'
          ? 'Complete the passage'
          : q.prompt}
      </h4>
      <p className="text-theme-text-secondary text-sm">
        {ungraded
          ? 'Not graded'
          : pending
            ? 'Awaiting grade'
            : q.grading_status === 'officer'
              ? 'Officer grade'
              : 'Automatic grade'}
        {!ungraded && ` · ${q.points_awarded ?? '—'} of ${q.points} points`}
      </p>
      {q.auto_points != null && q.grading_status === 'officer' && (
        <p className="text-theme-text-secondary text-sm">
          Original automatic grade: {q.auto_points} of {q.points} points
        </p>
      )}
      {q.image_url &&
        q.question_type !== 'hotspot' &&
        q.question_type !== 'image_labeling' &&
        isSafeExternalUrl(q.image_url) && (
          <img loading="lazy" src={q.image_url} alt="Question reference" className="max-h-80 max-w-full" />
        )}
      <div className="space-y-2">
        <p className="text-sm font-semibold">Member answer</p>
        {q.question_type === 'file_upload' ? (
          <ReviewEvidence attemptId={attemptId} files={files} />
        ) : hasAnswer(answer) ? (
          <fieldset disabled aria-label={`Member answer to question ${index + 1}`}>
            <QuestionAnswer question={q} answer={answer} change={readOnly} />
          </fieldset>
        ) : (
          <p>Unanswered</p>
        )}
      </div>
      {rubric && (
        <div className="space-y-1">
          <p className="text-sm font-semibold">Grading rubric</p>
          <p className="text-sm break-words whitespace-pre-wrap">{rubric}</p>
        </div>
      )}
      {!manual && !ungraded && (
        <div className="space-y-2">
          <p className="text-sm font-semibold">Answer key</p>
          <AnswerKey q={q} />
        </div>
      )}
      {q.explanation && <p className="text-sm break-words whitespace-pre-wrap">Explanation: {q.explanation}</p>}
      {q.feedback && <p className="text-sm break-words whitespace-pre-wrap">Saved officer feedback: {q.feedback}</p>}
      {editable && !ungraded && (pending || q.points_awarded !== null) && (
        <>
          {!draft ? (
            <button
              type="button"
              className="btn-secondary"
              onClick={() =>
                change({
                  points: q.points_awarded,
                  feedback: q.feedback ?? '',
                })
              }
            >
              {override ? 'Override automatic grade' : pending ? 'Enter grade' : 'Edit officer grade'}
            </button>
          ) : (
            <fieldset className="space-y-2">
              <legend className="form-label">{override ? 'Manual override' : 'Officer grade'}</legend>
              <NumberField
                label={`Points for question ${index + 1}`}
                min={0}
                max={q.points}
                step="any"
                value={draft.points}
                change={(points) => change({ ...draft, points })}
              />
              <TextField
                label={`Officer feedback for question ${index + 1}`}
                rows={2}
                maxLength={2000}
                value={draft.feedback}
                change={(feedback) => change({ ...draft, feedback })}
              />
              {q.grading_status === 'auto' && (
                <p className="text-theme-text-muted text-sm">Explain why you are overriding the automatic grade.</p>
              )}
              <button type="button" className="btn-secondary" onClick={() => change(undefined)}>
                Cancel grade edit
              </button>
            </fieldset>
          )}
        </>
      )}
    </li>
  );
}
