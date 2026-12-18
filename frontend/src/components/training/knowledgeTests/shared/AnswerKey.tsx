import type { KnowledgeAnswer, KnowledgeQuestionReviewed } from '@/types/knowledgeTest';
import { isSafeExternalUrl } from '@/utils/safeUrl';
import { QuestionAnswer } from './QuestionAnswer';
import { Template } from './answerFields';

const readOnly = () => undefined;

function correctAnswer(q: KnowledgeQuestionReviewed): KnowledgeAnswer | undefined {
  switch (q.question_type) {
    case 'single_choice':
    case 'multiple_choice':
    case 'true_false':
    case 'image_based':
      return q.correct_option_ids;
    case 'matching':
      return q.answer_key.pairs;
    case 'ordering':
      return q.answer_key.order;
    case 'categorization':
      return q.answer_key.items;
    case 'options_grid':
      return q.answer_key.rows;
    case 'image_labeling':
      return q.answer_key.zones;
    case 'inline_dropdown':
      return q.answer_key.dropdowns;
    case 'highlight_text':
      return q.answer_key.unit_ids;
    default:
      return undefined;
  }
}

export function AnswerKey({ q }: { q: KnowledgeQuestionReviewed }) {
  const key = correctAnswer(q);
  if (key !== undefined)
    return (
      <fieldset disabled aria-label="Answer key">
        <QuestionAnswer question={q} answer={key} change={readOnly} />
      </fieldset>
    );
  switch (q.question_type) {
    case 'short_text':
      return <p>Accepted answers: {q.answer_key.accepted_answers.join('; ')}</p>;
    case 'fill_in_blank':
      return (
        <Template prompt={q.prompt} render={(id) => <strong> [{q.answer_key.blanks[id]?.join(' or ')}] </strong>} />
      );
    case 'rating_scale': {
      const { graded, target, accept_min, accept_max } = q.answer_key;
      if (!graded) return null;
      return (
        <p>Accepted rating: {accept_min != null && accept_max != null ? `${accept_min}–${accept_max}` : target}</p>
      );
    }
    case 'numeric':
    case 'calculated_numeric': {
      const { answer, tolerance, tolerance_type, unit } = q.answer_key;
      return (
        <p>
          Target: {answer} {unit}
          {tolerance > 0 && (
            <>
              {' '}
              (±{tolerance}
              {tolerance_type === 'percent' ? '%' : ''})
            </>
          )}
        </p>
      );
    }
    case 'hotspot':
      return (
        isSafeExternalUrl(q.image_url) && (
          <div className="relative w-fit max-w-full">
            <img
              src={q.image_url ?? ''}
              alt="Correct regions of the question image"
              className="block max-h-96 max-w-full"
            />
            <svg
              viewBox="0 0 1 1"
              preserveAspectRatio="none"
              className="absolute inset-0 h-full w-full fill-green-600/40 stroke-green-800"
              aria-label="Target regions"
              role="img"
            >
              {q.answer_key.regions.map((region) => {
                const title = <title>{region.label || 'Target region'}</title>;
                switch (region.shape) {
                  case 'rect':
                    return (
                      <rect
                        key={region.id}
                        x={region.x}
                        y={region.y}
                        width={region.width}
                        height={region.height}
                        strokeWidth={0.004}
                      >
                        {title}
                      </rect>
                    );
                  case 'circle':
                    return (
                      <circle key={region.id} cx={region.x} cy={region.y} r={region.radius} strokeWidth={0.004}>
                        {title}
                      </circle>
                    );
                  case 'polygon':
                    return (
                      <polygon
                        key={region.id}
                        points={region.points.map((point) => point.join(',')).join(' ')}
                        strokeWidth={0.004}
                      >
                        {title}
                      </polygon>
                    );
                }
              })}
            </svg>
          </div>
        )
      );
    default:
      return null;
  }
}
