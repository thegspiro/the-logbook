import { useId } from 'react';
import type { KnowledgeAnswer, KnowledgeItem, KnowledgeQuestionDelivered } from '@/types/knowledgeTest';
import { isSafeExternalUrl } from '@/utils/safeUrl';
import { idsOf, mapOf, pointsOf } from './answerValues';
import { MapSelect, Template } from './answerFields';
import { fitAnswerText } from './answerTextLimit';
import { HighlightAnswer, HotspotAnswer, ZoneImage } from './VisualAnswers';

export function QuestionAnswer({
  question: q,
  answer,
  change,
}: {
  question: KnowledgeQuestionDelivered;
  answer: KnowledgeAnswer | undefined;
  change: (answer: KnowledgeAnswer) => void;
}) {
  const group = useId();
  const ids = idsOf(answer);
  const map = mapOf(answer);
  const set = (key: string, value: string) => {
    const next = { ...map };
    if (value) next[key] = value;
    else delete next[key];
    change(next);
  };
  const toggle = (id: string) => change(ids.includes(id) ? ids.filter((old) => old !== id) : [...ids, id]);
  switch (q.question_type) {
    case 'single_choice':
    case 'true_false':
    case 'multiple_choice':
    case 'image_based': {
      const multiple =
        q.question_type === 'multiple_choice' || (q.question_type === 'image_based' && q.config.multiple);
      return (
        <div className="space-y-1">
          {multiple && <p className="text-theme-text-muted text-xs">Choose every answer that applies.</p>}
          {q.options.map((option) => (
            <label
              key={option.id}
              className="text-theme-text-primary hover:bg-theme-surface-hover touch:min-h-11 flex items-center gap-3 rounded-md p-2"
            >
              <input
                type={multiple ? 'checkbox' : 'radio'}
                name={group}
                className="form-checkbox"
                checked={ids.includes(option.id)}
                onChange={() => (multiple ? toggle(option.id) : change([option.id]))}
              />
              {option.text}
              {isSafeExternalUrl(option.image_url) && (
                <img src={option.image_url} alt="" className="max-h-24 max-w-32" />
              )}
            </label>
          ))}
        </div>
      );
    }
    case 'rating_scale': {
      const { min, max, step, min_label, max_label } = q.config;
      const values = Array.from({ length: Math.min(101, Math.floor((max - min) / step + 1e-9) + 1) }, (_, index) =>
        Number((min + index * step).toFixed(10))
      );
      return (
        <div className="space-y-2">
          <div className="flex justify-between text-sm">
            <span>{min_label}</span>
            <span>{max_label}</span>
          </div>
          <div className="flex flex-wrap gap-2">
            {values.map((value) => (
              <button
                type="button"
                key={value}
                aria-pressed={answer === value}
                className={answer === value ? 'btn-primary' : 'btn-secondary'}
                onClick={() => change(value)}
              >
                {value}
              </button>
            ))}
          </div>
        </div>
      );
    }
    case 'open_ended':
    case 'short_text': {
      const props = {
        className: 'form-input',
        'aria-label': 'Your answer',
        maxLength: Math.min(q.config.max_length, 19_998),
        value: typeof answer === 'string' ? answer : '',
      };
      return q.question_type === 'open_ended' ? (
        <textarea {...props} rows={5} onChange={(event) => change(fitAnswerText(event.target.value))} />
      ) : (
        <input {...props} onChange={(event) => change(fitAnswerText(event.target.value))} />
      );
    }
    case 'numeric':
    case 'calculated_numeric':
      return (
        <label className="block">
          <span className="form-label">Your answer{q.config.unit ? ` (${q.config.unit})` : ''}</span>
          <input
            type="number"
            step="any"
            className="form-input"
            defaultValue={typeof answer === 'number' ? answer : ''}
            onChange={(event) => change(Number.isFinite(event.target.valueAsNumber) ? event.target.valueAsNumber : '')}
          />
        </label>
      );
    case 'matching':
      return <Assignments items={q.config.premises} options={q.config.responses} map={map} change={set} />;
    case 'categorization':
      return <Assignments items={q.config.items} options={q.config.categories} map={map} change={set} />;
    case 'image_labeling':
      return (
        <div className="space-y-3">
          <ZoneImage image={q.image_url} zones={q.config.zones} />
          <Assignments
            items={q.config.zones.map(({ id }, index) => ({ id, text: `Zone ${index + 1}` }))}
            options={q.config.labels}
            map={map}
            change={set}
            unique
          />
        </div>
      );
    case 'ordering': {
      const items = q.config.items;
      const order = ids.length
        ? ids.map((id) => items.find((item) => item.id === id)).filter((item) => item !== undefined)
        : items;
      const move = (from: number, step: number, item: KnowledgeItem) => {
        const next = order.map(({ id }) => id);
        next.splice(from, 1);
        next.splice(from + step, 0, item.id);
        change(next);
      };
      return (
        <>
          <ol className="space-y-2">
            {order.map((item, index) => (
              <li key={item.id} className="flex flex-wrap items-center gap-2">
                <span className="flex-1">
                  {index + 1}. {item.text}
                </span>
                <button
                  type="button"
                  className="btn-secondary"
                  disabled={index === 0}
                  aria-label={`Move ${item.text} up`}
                  onClick={() => move(index, -1, item)}
                >
                  ↑
                </button>
                <button
                  type="button"
                  className="btn-secondary"
                  disabled={index === order.length - 1}
                  aria-label={`Move ${item.text} down`}
                  onClick={() => move(index, 1, item)}
                >
                  ↓
                </button>
              </li>
            ))}
          </ol>
          {!ids.length && (
            <button type="button" className="btn-secondary" onClick={() => change(order.map(({ id }) => id))}>
              Use this order
            </button>
          )}
        </>
      );
    }
    case 'fill_in_blank':
      return (
        <Template
          prompt={q.prompt}
          render={(id) => {
            const index = q.config.blanks.findIndex((blank) => blank.id === id);
            return index < 0 ? (
              `{{${id}}}`
            ) : (
              <input
                className="form-input mx-1 inline-block w-36"
                aria-label={`Blank ${index + 1}`}
                maxLength={200}
                value={map[id] ?? ''}
                onChange={(event) => set(id, fitAnswerText(event.target.value, map, id))}
              />
            );
          }}
        />
      );
    case 'inline_dropdown':
      return (
        <Template
          prompt={q.prompt}
          render={(id) => {
            const index = q.config.dropdowns.findIndex((dropdown) => dropdown.id === id);
            const dropdown = q.config.dropdowns[index];
            return dropdown ? (
              <MapSelect
                label={`Dropdown ${index + 1}`}
                value={map[id] ?? ''}
                options={dropdown.options}
                change={(value) => set(id, value)}
              />
            ) : (
              `{{${id}}}`
            );
          }}
        />
      );
    case 'options_grid':
      return (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr>
                <td />
                {q.config.columns.map((column) => (
                  <th key={column.id} scope="col" className="p-2">
                    {column.text}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {q.config.rows.map((row) => (
                <tr key={row.id}>
                  <th scope="row" className="p-2 text-left">
                    {row.text}
                  </th>
                  {q.config.columns.map((column) => (
                    <td key={column.id} className="text-center">
                      <label className="flex min-h-11 min-w-11 items-center justify-center">
                        <input
                          type="radio"
                          className="form-checkbox"
                          name={`${group}-${row.id}`}
                          aria-label={`${row.text}: ${column.text}`}
                          checked={map[row.id] === column.id}
                          onChange={() => set(row.id, column.id)}
                        />
                      </label>
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
    case 'hotspot':
      return <HotspotAnswer image={q.image_url} points={pointsOf(answer)} max={q.config.max_clicks} change={change} />;
    case 'highlight_text':
      return <HighlightAnswer passage={q.config.passage} units={q.config.units} selected={ids} change={change} />;
    case 'file_upload':
      return null;
  }
}

function Assignments({
  items,
  options,
  map,
  change,
  unique,
}: {
  items: KnowledgeItem[];
  options: KnowledgeItem[];
  map: Record<string, string>;
  change: (key: string, value: string) => void;
  unique?: boolean;
}) {
  return (
    <ul className="space-y-2">
      {items.map((item) => (
        <li key={item.id} className="flex flex-wrap items-center justify-between gap-2">
          <span>{item.text}</span>
          <MapSelect
            label={item.text}
            value={map[item.id] ?? ''}
            options={options}
            used={unique ? Object.values(map) : []}
            change={(value) => change(item.id, value)}
          />
        </li>
      ))}
    </ul>
  );
}
