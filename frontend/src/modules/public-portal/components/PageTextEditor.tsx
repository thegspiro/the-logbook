/**
 * The box a page's text is written in, with an Insert button that places a
 * form or a button among the paragraphs.
 *
 * With nothing placed it is one box of text. Each element is a card between
 * two boxes, in the order visitors see them, so where it goes is shown and not
 * described. The whole of it is one string to whatever holds it (`pageText.ts`).
 */

import React, { useEffect, useId, useRef, useState } from 'react';
import { Link } from 'react-router';
import { ArrowDown, ArrowUp, FileText, MousePointerClick, Pencil, Plus, Trash2 } from 'lucide-react';
import { FormField } from '../../../components/ux';
import {
  BUTTON_LABEL_MAX_LENGTH,
  BUTTON_URL_MAX_LENGTH,
  canMove,
  insertInto,
  isPage,
  isWebAddress,
  moveElement,
  partsOf,
  removeElement,
  replaceElement,
  roomFor,
  textOf,
  withId,
  type ElementSources,
  type PageElement,
  type PagePart,
} from '../pageText';

type ElementPart = Exclude<PagePart, { kind: 'text' }>;

/** What a visitor gets where a form is placed. */
const formNote = (formId: string, sources: ElementSources): string => {
  if (!sources.formsAvailable) return 'No form can be shown right now, so visitors see nothing here.';
  const form = sources.forms.find((option) => option.id === formId);
  if (!form) return 'This form is no longer open to the public, so visitors see nothing here.';
  if (form.needs_sign_in) {
    return 'Only signed-in members can send this form in, so visitors get a button that opens it on its own page.';
  }
  return sources.formsOnThePage
    ? 'Visitors fill it in right on the page.'
    : 'Visitors get a button that opens it. To show it on the page itself, set the website address on the Overview, starting with https://.';
};

const describe = (element: PageElement, sources: ElementSources): { title: string; note: string } => {
  if (element.kind === 'form') {
    const name = sources.forms.find((option) => option.id === element.formId)?.name;
    return { title: name ? `Form: ${name}` : 'Form', note: formNote(element.formId, sources) };
  }
  const page = sources.pages.find((option) => option.key === element.target);
  const note = !isPage(element.target)
    ? `Opens ${element.target}`
    : page?.on === false
      ? `Opens the ${page.label} page. That page is off, so visitors do not see this button.`
      : `Opens the ${page?.label ?? element.target} page`;
  return { title: `Button: ${element.label}`, note };
};

interface ElementPanelProps {
  /** The element being changed; left out, a new one is made. */
  element?: PageElement;
  sources: ElementSources;
  /** Answers with what is wrong when the element cannot be placed. */
  onDone: (element: PageElement) => string | null;
  onCancel: () => void;
}

const WEB_ADDRESS = 'web-address';

/** Chooses what to place. Not a dialog: it opens where the element will go. */
const ElementPanel: React.FC<ElementPanelProps> = ({ element, sources, onDone, onCancel }) => {
  const id = useId();
  const heading = useRef<HTMLParagraphElement>(null);
  const [kind, setKind] = useState<PageElement['kind']>(element?.kind ?? 'form');
  const [formId, setFormId] = useState(element?.kind === 'form' ? element.formId : '');
  const [label, setLabel] = useState(element?.kind === 'button' ? element.label : '');
  const placed = element?.kind === 'button' ? element.target : '';
  const [opens, setOpens] = useState(placed && !isPage(placed) ? WEB_ADDRESS : placed);
  const [address, setAddress] = useState(isPage(placed) ? '' : placed);
  const [errors, setErrors] = useState<Partial<Record<'form' | 'label' | 'opens' | 'address', string>>>({});

  const [refusal, setRefusal] = useState<string | null>(null);

  useEffect(() => heading.current?.focus(), []);

  const done = () => {
    setRefusal(null);
    if (kind === 'form') {
      if (!formId) return setErrors({ form: 'Choose a form.' });
      return setRefusal(onDone({ kind, formId }));
    }
    // The brackets are what mark an element out from the text around it.
    const words = label.replace(/[[\]\s]+/g, ' ').trim();
    const target = opens === WEB_ADDRESS ? address.trim() : opens;
    const missing = {
      ...(words ? {} : { label: 'Write what the button says.' }),
      ...(opens ? {} : { opens: 'Choose what the button opens.' }),
      ...(opens === WEB_ADDRESS && !isWebAddress(target)
        ? { address: 'Enter a full web address starting with https://' }
        : {}),
    };
    if (Object.keys(missing).length > 0) return setErrors(missing);
    setErrors({});
    return setRefusal(onDone({ kind, label: words, target }));
  };

  // Enter would otherwise send in the form this panel is part of.
  const onKeyDown = (event: React.KeyboardEvent) => {
    if (event.key !== 'Enter') return;
    event.preventDefault();
    done();
  };

  return (
    <div role="group" aria-labelledby={`${id}-heading`} className="card-secondary space-y-4 p-4">
      <p
        id={`${id}-heading`}
        ref={heading}
        tabIndex={-1}
        className="text-theme-text-primary font-semibold outline-hidden"
      >
        {element ? `Change this ${element.kind}` : 'Insert into the text'}
      </p>
      {!element && (
        <div role="radiogroup" aria-label="What to insert" className="grid gap-2 sm:grid-cols-2">
          {(
            [
              ['form', 'Form', 'One of your public forms'],
              ['button', 'Button', 'A link to a page or a web address'],
            ] as const
          ).map(([value, title, about]) => (
            <label
              key={value}
              htmlFor={`${id}-${value}`}
              className="card mobile-touch-row cursor-pointer items-start gap-3 rounded-md p-3"
            >
              <input
                type="radio"
                id={`${id}-${value}`}
                name={`${id}-kind`}
                checked={kind === value}
                onChange={() => {
                  setKind(value);
                  setErrors({});
                }}
                className="mt-1 shrink-0"
              />
              <span className="text-sm">
                <span className="text-theme-text-primary block font-medium">{title}</span>
                <span className="text-theme-text-muted block text-xs">{about}</span>
              </span>
            </label>
          ))}
        </div>
      )}
      {kind === 'form' ? (
        sources.forms.length > 0 ? (
          <FormField
            id={`${id}-choose-form`}
            label="Form"
            hint={formId ? formNote(formId, sources) : 'Your published, public forms.'}
            error={errors.form}
          >
            {(field) => (
              <select
                {...field}
                className="form-input"
                value={formId}
                onChange={(event) => {
                  setFormId(event.target.value);
                  setErrors({});
                }}
              >
                <option value="">Choose a form</option>
                {sources.forms.map((option) => (
                  <option key={option.id} value={option.id}>
                    {option.name}
                  </option>
                ))}
              </select>
            )}
          </FormField>
        ) : (
          <p className="text-theme-text-secondary text-sm">
            {sources.formsAvailable ? (
              <>
                There is no form to insert yet. Make one under{' '}
                <Link to="/forms" className="font-semibold underline">
                  Forms
                </Link>
                , publish it and make it public.
              </>
            ) : (
              'No form can be inserted right now: the Forms module is off, or the address members sign in at is not one the public can reach.'
            )}
          </p>
        )
      ) : (
        <>
          <FormField
            id={`${id}-label`}
            label="What it says"
            error={errors.label}
            maxLength={BUTTON_LABEL_MAX_LENGTH}
            count={label.length}
          >
            {(field) => (
              <input
                {...field}
                type="text"
                className="form-input"
                value={label}
                onKeyDown={onKeyDown}
                onChange={(event) => setLabel(event.target.value)}
              />
            )}
          </FormField>
          <FormField id={`${id}-opens`} label="What it opens" error={errors.opens}>
            {(field) => (
              <select
                {...field}
                className="form-input"
                value={opens}
                onChange={(event) => setOpens(event.target.value)}
              >
                <option value="">Choose</option>
                {sources.pages.map((page) => (
                  <option key={page.key} value={page.key}>
                    {page.on ? `${page.label} page` : `${page.label} page (off)`}
                  </option>
                ))}
                <option value={WEB_ADDRESS}>Another website</option>
              </select>
            )}
          </FormField>
          {opens === WEB_ADDRESS && (
            <FormField
              id={`${id}-address`}
              label="Web address"
              error={errors.address}
              maxLength={BUTTON_URL_MAX_LENGTH}
              hint="For example https://www.example.org/tickets"
            >
              {(field) => (
                <input
                  {...field}
                  type="url"
                  inputMode="url"
                  autoComplete="off"
                  className="form-input"
                  value={address}
                  onKeyDown={onKeyDown}
                  onChange={(event) => setAddress(event.target.value)}
                />
              )}
            </FormField>
          )}
        </>
      )}
      {refusal && (
        <p role="alert" className="alert-danger text-sm">
          {refusal}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        {(kind === 'button' || sources.forms.length > 0) && (
          <button type="button" className="btn-primary" onClick={done}>
            {element ? 'Done' : 'Insert'}
          </button>
        )}
        <button type="button" className="btn-secondary" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </div>
  );
};

interface PageTextEditorProps {
  id: string;
  label: string;
  hint: string;
  error?: string | null | undefined;
  required?: boolean;
  maxLength: number;
  /** Rows of the box while nothing is placed in the text. */
  rows: number;
  value: string;
  disabled: boolean;
  sources: ElementSources;
  onChange: (value: string) => void;
}

export const PageTextEditor: React.FC<PageTextEditorProps> = ({
  id,
  label,
  hint,
  error,
  required,
  maxLength,
  rows,
  value,
  disabled,
  sources,
  onChange,
}) => {
  const [parts, setParts] = useState(() => partsOf(value));
  const [known, setKnown] = useState(value);
  const [open, setOpen] = useState<string | null>(null);
  const [said, setSaid] = useState('');
  // Where the cursor was last in each box, kept once the Insert button has the focus.
  const cursors = useRef(new Map<string, number>());
  const focusNext = useRef<string | null>(null);

  // Written elsewhere: a Reset, or another post opened in the same editor.
  if (known !== value) {
    setKnown(value);
    setParts(partsOf(value));
    setOpen(null);
  }

  useEffect(() => {
    const next = focusNext.current;
    if (!next) return;
    focusNext.current = null;
    document.getElementById(next)?.focus();
  });

  const domId = (part: string, name: string) => `${id}-${part}-${name}`;

  const change = (next: PagePart[]) => {
    const text = textOf(next);
    setParts(next);
    setKnown(text);
    onChange(text);
  };

  const write = (boxId: string, text: string) =>
    change(parts.map((part) => (part.id === boxId && part.kind === 'text' ? { ...part, text } : part)));

  const close = (focus: string) => {
    setOpen(null);
    focusNext.current = focus;
  };

  // A text already over the limit may still be changed to a shorter one.
  const tooLong = (next: PagePart[]): string | null => {
    const { length } = textOf(next);
    if (length <= maxLength || length <= value.length) return null;
    const over = length - maxLength;
    return `This would make the text too long by ${over} character${over === 1 ? '' : 's'}. Shorten the text first.`;
  };

  const insert = (boxId: string, element: PageElement): string | null => {
    const placed = withId(element);
    const box = parts.find((part) => part.id === boxId);
    const end = box?.kind === 'text' ? box.text.length : 0;
    const next = insertInto(parts, boxId, cursors.current.get(boxId) ?? end, placed);
    const refused = tooLong(next);
    if (refused) return refused;
    change(next);
    // The offsets are of boxes that have just been cut in two.
    cursors.current.clear();
    setSaid(`${describe(element, sources).title} inserted`);
    close(domId(placed.id, 'edit'));
    return null;
  };

  const move = (part: ElementPart, by: -1 | 1) => {
    const next = moveElement(parts, part.id, by);
    change(next);
    cursors.current.clear();
    setSaid(`Moved ${by === -1 ? 'up' : 'down'}`);
    const same = by === -1 ? 'up' : 'down';
    const other = by === -1 ? 'down' : 'up';
    focusNext.current = domId(part.id, canMove(next, part.id, by) ? same : other);
  };

  const remove = (part: ElementPart) => {
    change(removeElement(parts, part.id));
    cursors.current.clear();
    setSaid(`${describe(part, sources).title} removed`);
    close(id);
  };

  const alone = parts.length === 1;
  const total = value.length;

  const box = (part: Extract<PagePart, { kind: 'text' }>, index: number) => {
    const input = {
      className: 'form-input',
      value: part.text,
      disabled,
      rows: alone ? rows : part.text.trim() ? 5 : 2,
      onChange: (event: React.ChangeEvent<HTMLTextAreaElement>) => write(part.id, event.target.value),
      onSelect: (event: React.SyntheticEvent<HTMLTextAreaElement>) =>
        cursors.current.set(part.id, event.currentTarget.selectionStart),
    };
    const room = Math.max(part.text.length, roomFor(parts, part.id, maxLength));
    return (
      <div key={part.id} className="space-y-2">
        {index === 0 ? (
          <FormField
            id={id}
            label={label}
            required={required}
            optional={!required}
            hint={hint}
            error={error}
            maxLength={maxLength}
            count={total}
          >
            {(field) => <textarea {...field} {...input} maxLength={room} />}
          </FormField>
        ) : (
          <textarea
            {...input}
            maxLength={room}
            aria-label={`${label}, after ${afterWhat(index)}`}
            placeholder="Write more here, or leave it empty"
          />
        )}
        {open === part.id ? (
          <ElementPanel
            sources={sources}
            onDone={(element) => insert(part.id, element)}
            onCancel={() => close(domId(part.id, 'insert'))}
          />
        ) : (
          <button
            type="button"
            id={domId(part.id, 'insert')}
            className="btn-secondary inline-flex items-center gap-1.5"
            disabled={disabled}
            onClick={() => setOpen(part.id)}
          >
            <Plus className="h-4 w-4" aria-hidden="true" />
            Insert a form or button
          </button>
        )}
      </div>
    );
  };

  const afterWhat = (index: number): string => {
    const before = parts[index - 1];
    return before && before.kind !== 'text' ? describe(before, sources).title : 'the text above';
  };

  const card = (part: ElementPart) => {
    const { title, note } = describe(part, sources);
    if (open === part.id) {
      return (
        <ElementPanel
          key={part.id}
          element={part}
          sources={sources}
          onDone={(element) => {
            const next = replaceElement(parts, part.id, element);
            const refused = tooLong(next);
            if (refused) return refused;
            change(next);
            close(domId(part.id, 'edit'));
            return null;
          }}
          onCancel={() => close(domId(part.id, 'edit'))}
        />
      );
    }
    const Icon = part.kind === 'form' ? FileText : MousePointerClick;
    const action = (name: string, text: string, ActionIcon: typeof Pencil, onClick: () => void, off = false) => (
      <button
        type="button"
        id={domId(part.id, name)}
        className="btn-icon text-theme-text-primary hover:bg-theme-surface-hover disabled:opacity-40"
        aria-label={`${text}: ${title}`}
        title={text}
        disabled={disabled || off}
        onClick={onClick}
      >
        <ActionIcon className="h-5 w-5" aria-hidden="true" />
      </button>
    );
    return (
      <div
        key={part.id}
        role="group"
        aria-label={title}
        className="card-secondary border-l-4 border-l-blue-800 p-3 dark:border-l-blue-300"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-theme-text-primary flex min-w-0 grow basis-48 items-center gap-2 font-medium break-words">
            <Icon className="h-5 w-5 shrink-0" aria-hidden="true" />
            <span className="min-w-0">{title}</span>
          </p>
          <div className="flex">
            {action('up', 'Move up', ArrowUp, () => move(part, -1), !canMove(parts, part.id, -1))}
            {action('down', 'Move down', ArrowDown, () => move(part, 1), !canMove(parts, part.id, 1))}
            {action('edit', 'Change', Pencil, () => setOpen(part.id))}
            {action('remove', 'Remove', Trash2, () => remove(part))}
          </div>
        </div>
        <p className="text-theme-text-secondary mt-1 text-sm break-words">{note}</p>
      </div>
    );
  };

  return (
    <div className="space-y-3">
      {parts.map((part, index) => (part.kind === 'text' ? box(part, index) : card(part)))}
      <p className="sr-only" role="status">
        {said}
      </p>
    </div>
  );
};

export default PageTextEditor;
