import React, { useState } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithRouter } from '../../../test/utils';
import type { ElementSources } from '../pageText';
import { PageTextEditor } from './PageTextEditor';

const OPEN_FORM = '3f0c1a52-8f0e-4c53-9d0b-6d9a5b8b7f10';
const MEMBERS_FORM = '3f0c1a52-8f0e-4c53-9d0b-6d9a5b8b7f11';

const SOURCES: ElementSources = {
  forms: [
    { id: OPEN_FORM, name: 'Volunteer interest', needs_sign_in: false },
    { id: MEMBERS_FORM, name: 'Gear request', needs_sign_in: true },
  ],
  formsAvailable: true,
  formsOnThePage: true,
  pages: [
    { key: 'home', label: 'Home', on: true },
    { key: 'join', label: 'Join', on: false },
  ],
};

const onChange = vi.fn();
const onSubmit = vi.fn();

const Harness: React.FC<{ initial: string; sources: ElementSources; maxLength: number }> = ({
  initial,
  sources,
  maxLength,
}) => {
  const [value, setValue] = useState(initial);
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        onSubmit();
      }}
    >
      <PageTextEditor
        id="text"
        label="About text"
        hint="Plain text."
        maxLength={maxLength}
        rows={8}
        value={value}
        disabled={false}
        sources={sources}
        onChange={(next) => {
          onChange(next);
          setValue(next);
        }}
      />
      <button type="button" onClick={() => setValue(initial)}>
        Reset
      </button>
    </form>
  );
};

const show = (initial = '', sources = SOURCES, maxLength = 20000) =>
  renderWithRouter(<Harness initial={initial} sources={sources} maxLength={maxLength} />);

const lastValue = () => onChange.mock.lastCall?.[0] as unknown;

describe('PageTextEditor', () => {
  beforeEach(() => {
    onChange.mockReset();
    onSubmit.mockReset();
  });

  it('is one box while nothing is placed', async () => {
    const user = userEvent.setup();
    show('Hello.');
    const box = screen.getByLabelText(/About text/);
    await user.type(box, '\n\nMore.');
    expect(lastValue()).toBe('Hello.\n\nMore.');
    expect(screen.getAllByRole('textbox')).toHaveLength(1);
  });

  it('inserts a form after the paragraph the cursor is in and says what visitors get', async () => {
    const user = userEvent.setup();
    show('First.\n\nSecond.');
    await user.type(screen.getByLabelText(/About text/), '!', { initialSelectionStart: 6, initialSelectionEnd: 6 });
    await user.click(screen.getByRole('button', { name: 'Insert a form or button' }));
    await user.selectOptions(screen.getByLabelText('Form', { selector: 'select' }), 'Volunteer interest');
    await user.click(screen.getByRole('button', { name: 'Insert' }));

    expect(lastValue()).toBe(`First.!\n\n[[form ${OPEN_FORM}]]\n\nSecond.`);
    const card = screen.getByRole('group', { name: 'Form: Volunteer interest' });
    expect(within(card).getByText('Visitors fill it in right on the page.')).toBeInTheDocument();
    expect(within(card).getByRole('button', { name: /^Change/ })).toHaveFocus();
    expect(screen.getByLabelText('About text, after Form: Volunteer interest')).toHaveValue('Second.');
    expect(screen.queryByText(/\[\[/)).not.toBeInTheDocument();
  });

  it.each([
    ['a form for members only', SOURCES, MEMBERS_FORM, /Only signed-in members/],
    ['a website with no https address', { ...SOURCES, formsOnThePage: false }, OPEN_FORM, /set the website address/],
    ['a form no longer public', { ...SOURCES, forms: [] }, OPEN_FORM, /visitors see nothing here/],
    ['the Forms module being off', { ...SOURCES, formsAvailable: false }, OPEN_FORM, /No form can be shown right now/],
  ])('says what visitors get instead for %s', (_, sources, id, note) => {
    show(`[[form ${id}]]`, sources);
    expect(screen.getByText(note)).toBeInTheDocument();
  });

  it('inserts a button once it has words and somewhere to go, and Enter does not save the page', async () => {
    const user = userEvent.setup();
    show('Hello.');
    await user.click(screen.getByRole('button', { name: 'Insert a form or button' }));
    await user.click(screen.getByRole('radio', { name: /Button/ }));
    await user.click(screen.getByRole('button', { name: 'Insert' }));
    expect(screen.getByText('Write what the button says.')).toBeInTheDocument();
    expect(screen.getByText('Choose what the button opens.')).toBeInTheDocument();

    await user.type(screen.getByLabelText('What it says'), 'Buy [[]] tickets');
    await user.selectOptions(screen.getByLabelText('What it opens'), 'Another website');
    await user.type(screen.getByLabelText('Web address'), 'example.org{Enter}');
    expect(screen.getByText('Enter a full web address starting with https://')).toBeInTheDocument();
    expect(onChange).not.toHaveBeenCalled();

    await user.clear(screen.getByLabelText('Web address'));
    await user.type(screen.getByLabelText('Web address'), 'https://example.org/t{Enter}');
    expect(lastValue()).toBe('Hello.\n\n[[button https://example.org/t Buy tickets]]');
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('changes, moves and removes what is placed', async () => {
    const user = userEvent.setup();
    show('One.\n\nTwo.\n\n[[button join Join us]]');
    expect(screen.getByText(/That page is off, so visitors do not see this button/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Move down: Button: Join us' })).toBeDisabled();

    await user.click(screen.getByRole('button', { name: 'Move up: Button: Join us' }));
    expect(lastValue()).toBe('One.\n\n[[button join Join us]]\n\nTwo.');
    expect(screen.getByRole('button', { name: 'Move up: Button: Join us' })).toHaveFocus();

    await user.click(screen.getByRole('button', { name: 'Change: Button: Join us' }));
    await user.selectOptions(screen.getByLabelText('What it opens'), 'Home page');
    await user.click(screen.getByRole('button', { name: 'Done' }));
    expect(lastValue()).toBe('One.\n\n[[button home Join us]]\n\nTwo.');

    await user.click(screen.getByRole('button', { name: 'Remove: Button: Join us' }));
    expect(lastValue()).toBe('One.\n\nTwo.');
    expect(screen.getByLabelText(/About text/)).toHaveFocus();
  });

  it('shows the text it is given when that is changed from outside', async () => {
    const user = userEvent.setup();
    // Three line breaks: not how the editor writes it, and still not redrawn for ever.
    show(`One.\n\n\n[[form ${OPEN_FORM}]]`);
    await user.click(screen.getByRole('button', { name: /^Remove/ }));
    expect(screen.queryByRole('group', { name: /^Form/ })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Reset' }));
    expect(screen.getByRole('group', { name: 'Form: Volunteer interest' })).toBeInTheDocument();
  });

  it('refuses what would make the text too long to save, and says so', async () => {
    const user = userEvent.setup();
    const button = '[[button join Go]]';
    show(`Hello.\n\n${button}`, SOURCES, 40);
    // Two of the characters left go on the blank line before a new paragraph.
    await user.type(screen.getByLabelText('About text, after Button: Go'), 'x'.repeat(30));
    expect(lastValue()).toBe(`Hello.\n\n${button}\n\n${'x'.repeat(12)}`);
    onChange.mockReset();

    await user.click(screen.getByRole('button', { name: 'Change: Button: Go' }));
    const words = screen.getByLabelText('What it says');
    await user.type(words, ' now{Enter}');
    expect(screen.getByRole('alert')).toHaveTextContent('too long by 4 characters');
    expect(onChange).not.toHaveBeenCalled();
    await user.clear(words);
    await user.type(words, 'Go!{Backspace}{Enter}');
    expect(lastValue()).toBe(`Hello.\n\n${button}\n\n${'x'.repeat(12)}`);
  });

  it('says where to make a form when there is none', async () => {
    const user = userEvent.setup();
    show('', { ...SOURCES, forms: [] });
    await user.click(screen.getByRole('button', { name: 'Insert a form or button' }));
    expect(screen.getByRole('link', { name: 'Forms' })).toHaveAttribute('href', '/forms');
    expect(screen.queryByRole('button', { name: 'Insert' })).not.toBeInTheDocument();
  });
});
