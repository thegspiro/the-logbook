import type { KnowledgeEvidenceKind, KnowledgeQuestionConfigMap, KnowledgeToleranceType } from '@/types/knowledgeTest';
import { isChoiceQuestion, type QuestionForm } from '@/utils/knowledgeTestForm';
import { CheckField, ItemList, ItemSelect, NumberField, SelectField, TextField, TextItems } from './BuilderFields';
import { blankItem, editItem, entryId } from './builderItems';
import { HotspotFields, ImageLabelFields } from './GeometryFields';

type Configs = KnowledgeQuestionConfigMap;
const toleranceFields = <T extends { tolerance: number; tolerance_type: KnowledgeToleranceType; unit: string | null }>(
  config: T,
  change: (config: T) => void
) => (
  <div className="grid gap-2 sm:grid-cols-3">
    <NumberField
      label="Tolerance"
      value={config.tolerance}
      change={(tolerance) => change({ ...config, tolerance: tolerance ?? NaN })}
      min={0}
      max={1e12}
      step="any"
    />
    <SelectField
      label="Tolerance type"
      value={config.tolerance_type}
      change={(value) => change({ ...config, tolerance_type: value === 'percent' ? 'percent' : 'absolute' })}
    >
      <option value="absolute">Absolute</option>
      <option value="percent">Percent</option>
    </SelectField>
    <TextField
      label="Unit (optional)"
      value={config.unit || ''}
      change={(unit) => change({ ...config, unit: unit || null })}
      maxLength={30}
    />
  </div>
);

function AcceptedAnswers({
  answers,
  change,
  max,
  length,
}: {
  answers: string[];
  change: (answers: string[]) => void;
  max: number;
  length: number;
}) {
  return (
    <ItemList
      title="Accepted answers"
      singular="accepted answer"
      items={answers}
      create={() => ''}
      change={change}
      max={max}
      render={(answer, update, i) => (
        <TextField label={`Accepted answer ${i + 1}`} value={answer} change={update} maxLength={length} />
      )}
    />
  );
}

function ReviewField({ checked, change }: { checked: boolean; change: (value: boolean) => void }) {
  return (
    <CheckField label="Require officer review even when the answer is auto-graded" checked={checked} change={change} />
  );
}

function RubricField({ value, change }: { value: string | null; change: (value: string | null) => void }) {
  return (
    <TextField
      label="Officer rubric (optional)"
      value={value || ''}
      change={(rubric) => change(rubric || null)}
      rows={3}
      maxLength={5000}
    />
  );
}

function ChoiceFields({ form, change }: { form: QuestionForm; change: (form: QuestionForm) => void }) {
  const multiple = form.type === 'multiple_choice' || (form.type === 'image_based' && form.config.multiple);
  const fixed = form.type === 'true_false';
  return (
    <>
      {form.type === 'image_based' && (
        <CheckField
          label="Allow multiple correct choices"
          checked={multiple}
          change={(value) => {
            const first = form.options.findIndex((option) => option.correct);
            change({
              ...form,
              config: { multiple: value },
              options: value ? form.options : form.options.map((option, i) => ({ ...option, correct: i === first })),
            });
          }}
        />
      )}
      <fieldset className="space-y-2">
        <legend className="form-label">Options — mark the correct answer{multiple ? 's' : ''}</legend>
        {form.options.map((option, i) => (
          <div key={i} className="border-theme-surface-border space-y-2 rounded-lg border p-3">
            <div className="flex items-center gap-2">
              <input
                type={multiple ? 'checkbox' : 'radio'}
                name="kt-correct"
                className="form-checkbox"
                aria-label={`Option ${i + 1} is correct`}
                checked={option.correct}
                onChange={() =>
                  change({
                    ...form,
                    options: form.options.map((old, index) =>
                      multiple
                        ? index === i
                          ? { ...old, correct: !old.correct }
                          : old
                        : { ...old, correct: index === i }
                    ),
                  })
                }
              />
              <input
                className="form-input"
                aria-label={`Option ${i + 1}`}
                value={option.text}
                maxLength={1000}
                readOnly={fixed}
                onChange={(e) =>
                  change({ ...form, options: editItem(form.options, i, { ...option, text: e.target.value }) })
                }
              />
              {!fixed && form.options.length > 2 && (
                <button
                  type="button"
                  className="btn-secondary"
                  aria-label={`Remove option ${i + 1}`}
                  onClick={() => change({ ...form, options: form.options.filter((_, index) => i !== index) })}
                >
                  Remove
                </button>
              )}
            </div>
            {form.type === 'image_based' && (
              <TextField
                label={`Option ${i + 1} image URL (optional)`}
                maxLength={2000}
                value={option.image_url || ''}
                change={(image_url) =>
                  change({ ...form, options: editItem(form.options, i, { ...option, image_url }) })
                }
              />
            )}
          </div>
        ))}
        {!fixed && (
          <button
            type="button"
            className="btn-secondary"
            disabled={form.options.length >= 10}
            onClick={() => change({ ...form, options: [...form.options, { text: '', correct: false }] })}
          >
            Add option
          </button>
        )}
      </fieldset>
    </>
  );
}

function RatingFields({
  config,
  change,
}: {
  config: Configs['rating_scale'];
  change: (config: Configs['rating_scale']) => void;
}) {
  return (
    <>
      <div className="grid gap-2 sm:grid-cols-3">
        <NumberField
          label="Minimum rating"
          value={config.min}
          change={(min) => change({ ...config, min: min ?? NaN })}
          min={-100}
          max={100}
        />
        <NumberField
          label="Maximum rating"
          value={config.max}
          change={(max) => change({ ...config, max: max ?? NaN })}
          min={-100}
          max={100}
        />
        <NumberField
          label="Step"
          value={config.step}
          change={(step) => change({ ...config, step: step ?? NaN })}
          min={0}
          max={100}
          step="any"
        />
      </div>
      <div className="grid gap-2 sm:grid-cols-2">
        <TextField
          label="Minimum label"
          value={config.min_label || ''}
          change={(min_label) => change({ ...config, min_label: min_label || null })}
          maxLength={100}
        />
        <TextField
          label="Maximum label"
          value={config.max_label || ''}
          change={(max_label) => change({ ...config, max_label: max_label || null })}
          maxLength={100}
        />
      </div>
      <CheckField
        label="Grade this rating (otherwise self-assessment)"
        checked={config.graded}
        change={(graded) => change({ ...config, graded })}
      />
      {config.graded && (
        <>
          <p className="text-theme-text-muted text-sm">Set a single target or both ends of the acceptable range.</p>
          <div className="grid gap-2 sm:grid-cols-3">
            <NumberField
              label="Target"
              value={config.target}
              change={(target) => change({ ...config, target })}
              step="any"
            />
            <NumberField
              label="Acceptable minimum"
              value={config.accept_min}
              change={(accept_min) => change({ ...config, accept_min })}
              step="any"
            />
            <NumberField
              label="Acceptable maximum"
              value={config.accept_max}
              change={(accept_max) => change({ ...config, accept_max })}
              step="any"
            />
          </div>
        </>
      )}
    </>
  );
}

function MatchingFields({
  config,
  change,
}: {
  config: Configs['matching'];
  change: (config: Configs['matching']) => void;
}) {
  return (
    <>
      <TextItems
        title="Possible responses"
        singular="response"
        items={config.responses}
        change={(responses) => change({ ...config, responses })}
        max={30}
      />
      <ItemList
        title="Prompts and correct matches"
        singular="premise"
        items={config.premises}
        create={() => blankItem('premise')}
        itemKey={(item) => item.id}
        max={20}
        change={(premises) =>
          change({
            ...config,
            premises,
            pairs: Object.fromEntries(
              Object.entries(config.pairs).filter(([id]) => premises.some((item) => item.id === id))
            ),
          })
        }
        render={(premise, update, i) => (
          <div className="grid gap-2 sm:grid-cols-2">
            <TextField
              label={`Premise ${i + 1}`}
              value={premise.text}
              change={(text) => update({ ...premise, text })}
              maxLength={1000}
            />
            <ItemSelect
              label="Correct match"
              value={config.pairs[premise.id] || ''}
              items={config.responses}
              change={(id) => change({ ...config, pairs: { ...config.pairs, [premise.id]: id } })}
            />
          </div>
        )}
      />
    </>
  );
}

function AssignmentFields<T extends 'categorization' | 'options_grid'>({
  kind,
  values,
  entries,
  changeValues,
  changeEntries,
  valueNoun,
  entryNoun,
}: {
  kind: T;
  values: { id: string; text: string }[];
  entries: { id: string; text: string; answer: string }[];
  changeValues: (items: { id: string; text: string }[]) => void;
  changeEntries: (entries: { id: string; text: string; answer: string }[]) => void;
  valueNoun: string;
  entryNoun: string;
}) {
  return (
    <>
      <TextItems
        title={kind === 'categorization' ? 'Categories' : 'Columns'}
        singular={valueNoun}
        items={values}
        change={changeValues}
        max={10}
      />
      <ItemList
        title={kind === 'categorization' ? 'Items' : 'Rows'}
        singular={entryNoun}
        items={entries}
        change={changeEntries}
        create={() => ({ ...blankItem(entryNoun), answer: '' })}
        itemKey={(item) => item.id}
        max={kind === 'categorization' ? 40 : 30}
        render={(item, update, i) => (
          <div className="grid gap-2 sm:grid-cols-2">
            <TextField
              label={`${entryNoun} ${i + 1}`}
              value={item.text}
              change={(text) => update({ ...item, text })}
              maxLength={1000}
            />
            <ItemSelect
              label={`Correct ${valueNoun}`}
              items={values}
              value={item.answer}
              change={(answer) => update({ ...item, answer })}
            />
          </div>
        )}
      />
    </>
  );
}

const evidenceKinds: { value: KnowledgeEvidenceKind; label: string }[] = [
  { value: 'image', label: 'Images' },
  { value: 'video', label: 'Videos' },
  { value: 'document', label: 'PDF documents' },
];

export function QuestionConfigFields({ form, change }: { form: QuestionForm; change: (form: QuestionForm) => void }) {
  if (isChoiceQuestion(form.type)) return <ChoiceFields form={form} change={change} />;
  switch (form.type) {
    case 'rating_scale':
      return <RatingFields config={form.config} change={(config) => change({ ...form, config })} />;
    case 'open_ended':
      return (
        <>
          <NumberField
            label="Maximum response characters"
            value={form.config.max_length}
            min={1}
            max={20000}
            change={(value) => change({ ...form, config: { ...form.config, max_length: value ?? NaN } })}
          />
          <RubricField
            value={form.config.rubric}
            change={(rubric) => change({ ...form, config: { ...form.config, rubric } })}
          />
        </>
      );
    case 'short_text':
      return (
        <>
          <AcceptedAnswers
            answers={form.config.accepted_answers}
            max={50}
            length={500}
            change={(accepted_answers) => change({ ...form, config: { ...form.config, accepted_answers } })}
          />
          <SelectField
            label="Match mode"
            value={form.config.match}
            change={(value) =>
              change({ ...form, config: { ...form.config, match: value === 'contains' ? 'contains' : 'exact' } })
            }
          >
            <option value="exact">Exact answer</option>
            <option value="contains">Contains an accepted keyword or phrase</option>
          </SelectField>
          <NumberField
            label="Maximum response characters"
            value={form.config.max_length}
            min={1}
            max={2000}
            change={(value) => change({ ...form, config: { ...form.config, max_length: value ?? NaN } })}
          />
          <CheckField
            label="Case sensitive"
            checked={form.config.case_sensitive}
            change={(case_sensitive) => change({ ...form, config: { ...form.config, case_sensitive } })}
          />
          <ReviewField
            checked={form.config.manual_review}
            change={(manual_review) => change({ ...form, config: { ...form.config, manual_review } })}
          />
        </>
      );
    case 'matching':
      return <MatchingFields config={form.config} change={(config) => change({ ...form, config })} />;
    case 'ordering':
      return (
        <TextItems
          title="Steps in the correct order"
          singular="step"
          items={form.config.items}
          max={20}
          ordered
          change={(items) => change({ ...form, config: { items } })}
        />
      );
    case 'fill_in_blank':
      return (
        <>
          <p className="text-theme-text-muted text-sm">Include each placeholder in the question above exactly once.</p>
          <ItemList
            title="Blanks"
            singular="blank"
            items={form.config.blanks}
            max={20}
            itemKey={(blank) => blank.id}
            create={() => ({ id: entryId('blank'), accepted_answers: [''], case_sensitive: false })}
            change={(blanks) => change({ ...form, config: { ...form.config, blanks } })}
            render={(blank, update) => (
              <>
                <Placeholder
                  id={blank.id}
                  insert={(prompt) => change({ ...form, prompt: `${form.prompt} ${prompt}`.trimStart() })}
                />
                <AcceptedAnswers
                  answers={blank.accepted_answers}
                  max={20}
                  length={200}
                  change={(accepted_answers) => update({ ...blank, accepted_answers })}
                />
                <CheckField
                  label="Case sensitive"
                  checked={blank.case_sensitive}
                  change={(case_sensitive) => update({ ...blank, case_sensitive })}
                />
              </>
            )}
          />
          <ReviewField
            checked={form.config.manual_review}
            change={(manual_review) => change({ ...form, config: { ...form.config, manual_review } })}
          />
        </>
      );
    case 'numeric':
      return (
        <>
          <NumberField
            label="Target value"
            value={form.config.answer}
            change={(answer) => change({ ...form, config: { ...form.config, answer: answer ?? NaN } })}
            min={-1e12}
            max={1e12}
            step="any"
          />
          {toleranceFields(form.config, (config) => change({ ...form, config }))}
          <ReviewField
            checked={form.config.manual_review}
            change={(manual_review) => change({ ...form, config: { ...form.config, manual_review } })}
          />
        </>
      );
    case 'hotspot':
      return (
        <HotspotFields config={form.config} image={form.image_url} change={(config) => change({ ...form, config })} />
      );
    case 'categorization':
      return (
        <AssignmentFields
          kind="categorization"
          values={form.config.categories}
          valueNoun="category"
          entryNoun="item"
          entries={form.config.items.map(({ category_id, ...item }) => ({ ...item, answer: category_id }))}
          changeValues={(categories) => change({ ...form, config: { ...form.config, categories } })}
          changeEntries={(items) =>
            change({
              ...form,
              config: { ...form.config, items: items.map(({ answer, ...item }) => ({ ...item, category_id: answer })) },
            })
          }
        />
      );
    case 'options_grid':
      return (
        <AssignmentFields
          kind="options_grid"
          values={form.config.columns}
          valueNoun="column"
          entryNoun="row"
          entries={form.config.rows.map(({ column_id, ...row }) => ({ ...row, answer: column_id }))}
          changeValues={(columns) => change({ ...form, config: { ...form.config, columns } })}
          changeEntries={(rows) =>
            change({
              ...form,
              config: { ...form.config, rows: rows.map(({ answer, ...row }) => ({ ...row, column_id: answer })) },
            })
          }
        />
      );
    case 'calculated_numeric':
      return (
        <>
          <TextField
            label="Formula"
            value={form.config.formula}
            change={(formula) => change({ ...form, config: { ...form.config, formula } })}
            maxLength={500}
            placeholder="e.g. x * 2"
          />
          <p className="text-theme-text-muted text-sm">
            Use variable names in the formula and placeholders such as {'{{x}}'} in the question.
          </p>
          <ItemList
            title="Randomized variables"
            singular="variable"
            items={form.config.variables}
            max={10}
            create={() => ({ name: entryId('x'), min: 1, max: 10, decimals: 0 })}
            change={(variables) => change({ ...form, config: { ...form.config, variables } })}
            render={(variable, update) => (
              <div className="grid gap-2 sm:grid-cols-2">
                <TextField
                  label="Variable name"
                  value={variable.name}
                  maxLength={30}
                  change={(name) => update({ ...variable, name })}
                />
                <NumberField
                  label="Variable minimum"
                  value={variable.min}
                  step="any"
                  change={(min) => update({ ...variable, min: min ?? NaN })}
                />
                <NumberField
                  label="Variable maximum"
                  value={variable.max}
                  step="any"
                  change={(max) => update({ ...variable, max: max ?? NaN })}
                />
                <NumberField
                  label="Variable decimals"
                  value={variable.decimals}
                  min={0}
                  max={4}
                  change={(decimals) => update({ ...variable, decimals: decimals ?? NaN })}
                />
              </div>
            )}
          />
          {toleranceFields(form.config, (config) => change({ ...form, config }))}
          <NumberField
            label="Answer decimals"
            value={form.config.answer_decimals}
            min={0}
            max={6}
            change={(value) => change({ ...form, config: { ...form.config, answer_decimals: value ?? NaN } })}
          />
        </>
      );
    case 'image_labeling':
      return (
        <ImageLabelFields
          config={form.config}
          image={form.image_url}
          change={(config) => change({ ...form, config })}
        />
      );
    case 'inline_dropdown':
      return (
        <>
          <p className="text-theme-text-muted text-sm">
            Include each dropdown placeholder in the question above exactly once.
          </p>
          <ItemList
            title="Dropdowns"
            singular="dropdown"
            items={form.config.dropdowns}
            max={20}
            itemKey={(dropdown) => dropdown.id}
            create={() => ({
              id: entryId('dropdown'),
              options: [blankItem('option'), blankItem('option')],
              correct_option_id: '',
            })}
            change={(dropdowns) => change({ ...form, config: { dropdowns } })}
            render={(dropdown, update) => (
              <>
                <Placeholder
                  id={dropdown.id}
                  insert={(prompt) => change({ ...form, prompt: `${form.prompt} ${prompt}`.trimStart() })}
                />
                <TextItems
                  title="Dropdown options"
                  singular="option"
                  items={dropdown.options}
                  max={10}
                  change={(options) => update({ ...dropdown, options })}
                />
                <ItemSelect
                  label="Correct dropdown option"
                  value={dropdown.correct_option_id}
                  items={dropdown.options}
                  change={(correct_option_id) => update({ ...dropdown, correct_option_id })}
                />
              </>
            )}
          />
        </>
      );
    case 'highlight_text':
      return (
        <>
          <p className="text-theme-text-muted text-sm">
            Surround the correct text with [[double brackets]]. Members will not see the brackets.
          </p>
          <TextField
            label="Passage with marked spans"
            rows={5}
            value={form.config.passage}
            maxLength={10000}
            change={(passage) => change({ ...form, config: { ...form.config, passage } })}
          />
          <SelectField
            label="Selectable unit"
            value={form.config.unit}
            change={(value) =>
              change({ ...form, config: { ...form.config, unit: value === 'sentence' ? 'sentence' : 'word' } })
            }
          >
            <option value="word">Word</option>
            <option value="sentence">Sentence</option>
          </SelectField>
        </>
      );
    case 'file_upload':
      return (
        <>
          <fieldset>
            <legend className="form-label">Accepted evidence</legend>
            {evidenceKinds.map(({ value, label }) => (
              <CheckField
                key={value}
                label={label}
                checked={form.config.accepted_kinds.includes(value)}
                change={(checked) =>
                  change({
                    ...form,
                    config: {
                      ...form.config,
                      accepted_kinds: checked
                        ? [...form.config.accepted_kinds, value]
                        : form.config.accepted_kinds.filter((kind) => kind !== value),
                    },
                  })
                }
              />
            ))}
          </fieldset>
          <NumberField
            label="Maximum files"
            value={form.config.max_files}
            min={1}
            max={5}
            change={(value) => change({ ...form, config: { ...form.config, max_files: value ?? NaN } })}
          />
          <RubricField
            value={form.config.rubric}
            change={(rubric) => change({ ...form, config: { ...form.config, rubric } })}
          />
        </>
      );
    default:
      return null;
  }
}

function Placeholder({ id, insert }: { id: string; insert: (token: string) => void }) {
  const token = `{{${id}}}`;
  return (
    <div className="flex flex-wrap items-center gap-2">
      <code className="text-sm">{token}</code>
      <button type="button" className="btn-secondary" onClick={() => insert(token)}>
        Insert {token}
      </button>
    </div>
  );
}
