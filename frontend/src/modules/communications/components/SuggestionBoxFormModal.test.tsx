import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithRouter } from '../../../test/utils';
import type { ReviewerOptions, SuggestionBoxAdmin } from '../types/suggestions';

const mockCreateBox = vi.fn();
const mockUpdateBox = vi.fn();

vi.mock('../services/suggestionsService', () => ({
  suggestionsService: {
    createBox: (...args: unknown[]) => mockCreateBox(...args) as unknown,
    updateBox: (...args: unknown[]) => mockUpdateBox(...args) as unknown,
  },
}));

import SuggestionBoxFormModal from './SuggestionBoxFormModal';

const options: ReviewerOptions = {
  positions: [
    { id: 'p-training', name: 'Training Officer' },
    { id: 'p-chief', name: 'Chief' },
  ],
  members: [{ id: 'u-drew', name: 'Drew Member' }],
};

const existing: SuggestionBoxAdmin = {
  id: 'b1',
  name: 'Ideas',
  description: null,
  anonymityMode: 'allowed',
  followUpEnabled: false,
  isActive: true,
  reviewerPositions: [{ id: 'p-training', name: 'Training Officer' }],
  reviewerMembers: [],
  watcherPositions: [],
  watcherMembers: [{ id: 'u-drew', name: 'Drew Member' }],
  publicBoardEnabled: false,
  submissionCount: 0,
};

describe('SuggestionBoxFormModal', () => {
  beforeEach(() => {
    mockCreateBox.mockReset();
    mockUpdateBox.mockReset();
    mockUpdateBox.mockResolvedValue(existing);
  });

  it('sends the notified positions and members with the reviewers', async () => {
    renderWithRouter(<SuggestionBoxFormModal box={existing} options={options} onClose={vi.fn()} onSaved={vi.fn()} />);

    const user = userEvent.setup();
    const notified = screen.getByRole('group', { name: 'Notified positions' });
    await user.click(within(notified).getByRole('checkbox', { name: 'Chief' }));
    await user.click(screen.getByRole('button', { name: 'Save box' }));

    expect(mockUpdateBox).toHaveBeenCalledWith('b1', {
      name: 'Ideas',
      description: null,
      anonymityMode: 'allowed',
      followUpEnabled: false,
      isActive: true,
      reviewerPositionIds: ['p-training'],
      reviewerMemberIds: [],
      watcherPositionIds: ['p-chief'],
      watcherMemberIds: ['u-drew'],
      publicBoardEnabled: false,
      intakeQuestions: [],
    });
  });

  it('keeps a notified position apart from the reviewer checklist', () => {
    renderWithRouter(<SuggestionBoxFormModal box={existing} options={options} onClose={vi.fn()} onSaved={vi.fn()} />);

    const reviewers = screen.getByRole('group', { name: 'Reviewer positions' });
    const notified = screen.getByRole('group', { name: 'Notified positions' });
    expect(within(reviewers).getByRole('checkbox', { name: 'Training Officer' })).toBeChecked();
    expect(within(notified).getByRole('checkbox', { name: 'Training Officer' })).not.toBeChecked();
  });

  it('scrolls the form in one region and keeps the save action pinned outside it', () => {
    renderWithRouter(<SuggestionBoxFormModal box={existing} options={options} onClose={vi.fn()} onSaved={vi.fn()} />);

    expect(screen.getByTestId('modal-panel').tagName).toBe('FORM');
    expect(within(screen.getByTestId('modal-footer')).getByRole('button', { name: 'Save box' })).toHaveAttribute(
      'type',
      'submit'
    );
  });

  it('puts the questions right after the name and description', () => {
    renderWithRouter(<SuggestionBoxFormModal box={existing} options={options} onClose={vi.fn()} onSaved={vi.fn()} />);

    const description = screen.getByLabelText(/Description/);
    const questions = screen.getByRole('heading', { name: 'Questions' });
    const anonymity = screen.getByLabelText('Anonymity');
    expect(description.compareDocumentPosition(questions) & Node.DOCUMENT_POSITION_FOLLOWING).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING
    );
    expect(questions.compareDocumentPosition(anonymity) & Node.DOCUMENT_POSITION_FOLLOWING).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING
    );
  });

  it('puts a 422 on its field, saves the rest of an edit and stays open', async () => {
    mockUpdateBox
      .mockRejectedValueOnce({
        response: {
          status: 422,
          data: { detail: [{ field: 'name', message: 'String should have at most 100 characters' }] },
        },
      })
      .mockResolvedValue(existing);
    const onSaved = vi.fn();
    renderWithRouter(<SuggestionBoxFormModal box={existing} options={options} onClose={vi.fn()} onSaved={onSaved} />);

    const user = userEvent.setup();
    await user.type(screen.getByLabelText(/^Name/), ' and more');
    await user.click(screen.getByRole('button', { name: 'Save box' }));

    const name = screen.getByLabelText(/^Name/);
    await waitFor(() => expect(name).toHaveAccessibleDescription('String should have at most 100 characters.'));
    expect(name).toHaveAttribute('aria-invalid', 'true');
    expect(mockUpdateBox).toHaveBeenCalledTimes(2);
    expect((mockUpdateBox.mock.calls[0]?.[1] as { name: string }).name).toBe('Ideas and more');
    expect((mockUpdateBox.mock.calls[1]?.[1] as { name: string }).name).toBe('Ideas');
    expect(onSaved).not.toHaveBeenCalled();
  });

  it('asks before Cancel throws an edit away', async () => {
    const onClose = vi.fn();
    renderWithRouter(<SuggestionBoxFormModal box={existing} options={options} onClose={onClose} onSaved={vi.fn()} />);

    const user = userEvent.setup();
    await user.type(screen.getByLabelText(/^Name/), ' box');
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    await user.click(await screen.findByRole('button', { name: 'Keep editing' }));

    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByLabelText(/^Name/)).toHaveValue('Ideas box');
  });

  // Forms review F-3: Save used to stay greyed out until a name was typed,
  // and a box with no reviewers was refused by a toast nothing pointed at.
  describe('refusing a save', () => {
    it('names a missing name under the field and focuses it, sending nothing', async () => {
      renderWithRouter(<SuggestionBoxFormModal box={null} options={options} onClose={vi.fn()} onSaved={vi.fn()} />);

      const user = userEvent.setup();
      await user.click(screen.getByRole('button', { name: 'Save box' }));

      const nameInput = screen.getByRole('textbox', { name: /^Name/ });
      expect(nameInput).toHaveAttribute('aria-invalid', 'true');
      expect(nameInput).toHaveAccessibleDescription('Enter a name for the box.');
      expect(nameInput).toHaveFocus();
      expect(mockCreateBox).not.toHaveBeenCalled();
    });

    it('ties the missing-reviewer message to the reviewer section', async () => {
      renderWithRouter(<SuggestionBoxFormModal box={null} options={options} onClose={vi.fn()} onSaved={vi.fn()} />);

      const user = userEvent.setup();
      await user.type(screen.getByRole('textbox', { name: /^Name/ }), 'Ideas');
      await user.click(screen.getByRole('button', { name: 'Save box' }));

      const message = 'Choose at least one reviewer, or save the box as inactive.';
      expect(screen.getByText(message)).toBeInTheDocument();
      const reviewers = screen.getByRole('group', { name: 'Reviewers' });
      expect(reviewers).toHaveFocus();
      expect(reviewers).toHaveAccessibleDescription(message);
      expect(mockCreateBox).not.toHaveBeenCalled();
    });

    it('puts a refused name from the server on the field', async () => {
      mockUpdateBox.mockRejectedValue({
        response: { status: 422, data: { detail: [{ field: 'name', message: 'Value is too long.' }] } },
      });
      renderWithRouter(<SuggestionBoxFormModal box={existing} options={options} onClose={vi.fn()} onSaved={vi.fn()} />);

      const user = userEvent.setup();
      await user.click(screen.getByRole('button', { name: 'Save box' }));

      const nameInput = await screen.findByRole('textbox', { name: /^Name/, description: 'Value is too long.' });
      expect(nameInput).toHaveAttribute('aria-invalid', 'true');
    });
  });
});

describe('SuggestionBoxFormModal — a question the server would refuse is named on it (batch 24)', () => {
  beforeEach(() => {
    mockCreateBox.mockReset();
    mockUpdateBox.mockReset();
    mockUpdateBox.mockResolvedValue(existing);
  });

  const renderNew = () =>
    renderWithRouter(<SuggestionBoxFormModal box={null} options={options} onClose={vi.fn()} onSaved={vi.fn()} />);

  it('names a question with no wording on the question and focuses it, sending nothing', async () => {
    renderNew();
    const user = userEvent.setup();
    await user.type(screen.getByLabelText(/^Name/), 'Station issues');
    await user.click(
      within(screen.getByRole('group', { name: 'Reviewer positions' })).getByRole('checkbox', { name: 'Chief' })
    );
    await user.click(screen.getByRole('button', { name: 'Add question' }));
    await user.click(screen.getByRole('button', { name: 'Use Yes / No' }));

    await user.click(screen.getByRole('button', { name: 'Save box' }));

    const wording = screen.getByLabelText(/^Question(?!s)/);
    expect(wording).toHaveAccessibleDescription('Write the question members will be asked.');
    expect(wording).toHaveAttribute('aria-invalid', 'true');
    expect(wording).toHaveFocus();
    expect(mockCreateBox).not.toHaveBeenCalled();

    await user.type(wording, 'Is it urgent?');
    expect(wording).not.toHaveAttribute('aria-invalid');
  });

  it('names a choice question with no options and focuses Add option', async () => {
    renderNew();
    const user = userEvent.setup();
    await user.type(screen.getByLabelText(/^Name/), 'Station issues');
    await user.click(
      within(screen.getByRole('group', { name: 'Reviewer positions' })).getByRole('checkbox', { name: 'Chief' })
    );
    await user.click(screen.getByRole('button', { name: 'Add question' }));
    await user.type(screen.getByLabelText(/^Question(?!s)/), 'Which shift?');

    await user.click(screen.getByRole('button', { name: 'Save box' }));

    const add = screen.getByRole('button', { name: 'Add option' });
    expect(add).toHaveFocus();
    expect(add).toHaveAccessibleDescription('Add at least one option to choose from.');
    expect(mockCreateBox).not.toHaveBeenCalled();
  });

  it('saves the rest of an edit with the stored questions, and keeps the question flagged', async () => {
    renderWithRouter(<SuggestionBoxFormModal box={existing} options={options} onClose={vi.fn()} onSaved={vi.fn()} />);
    const user = userEvent.setup();
    await user.clear(screen.getByLabelText(/^Name/));
    await user.type(screen.getByLabelText(/^Name/), 'Ideas and issues');
    await user.click(screen.getByRole('button', { name: 'Add question' }));
    await user.click(screen.getByRole('button', { name: 'Use Yes / No' }));

    await user.click(screen.getByRole('button', { name: 'Save box' }));

    await waitFor(() => expect(mockUpdateBox).toHaveBeenCalledTimes(1));
    expect(mockUpdateBox).toHaveBeenCalledWith(
      'b1',
      expect.objectContaining({ name: 'Ideas and issues', intakeQuestions: [] })
    );
    expect(screen.getByLabelText(/^Question(?!s)/)).toHaveAccessibleDescription(
      'Write the question members will be asked.'
    );
    expect(screen.getByRole('status')).toHaveTextContent('Saved, except the field flagged below');
  });

  it('shows a refusal of the questions by the server on the questions section', async () => {
    mockCreateBox.mockRejectedValue({
      response: {
        status: 422,
        data: { detail: [{ loc: ['body', 'intakeQuestions', 0, 'conditionValue'], msg: 'Value error, too long' }] },
      },
    });
    renderNew();
    const user = userEvent.setup();
    await user.type(screen.getByLabelText(/^Name/), 'Station issues');
    await user.click(
      within(screen.getByRole('group', { name: 'Reviewer positions' })).getByRole('checkbox', { name: 'Chief' })
    );

    await user.click(screen.getByRole('button', { name: 'Save box' }));

    const section = await screen.findByRole('region', { name: 'Questions' });
    await waitFor(() => expect(section).toHaveAccessibleDescription('Value error, too long.'));
    expect(section).toHaveFocus();
  });

  it('hands back what a partial save stored when the dialog is cancelled', async () => {
    const stored = { ...existing, followUpEnabled: true };
    mockUpdateBox
      .mockRejectedValueOnce({
        response: {
          status: 422,
          data: { detail: [{ field: 'name', message: 'String should have at most 100 characters' }] },
        },
      })
      .mockResolvedValue(stored);
    const onSaved = vi.fn();
    const onClose = vi.fn();
    renderWithRouter(<SuggestionBoxFormModal box={existing} options={options} onClose={onClose} onSaved={onSaved} />);
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Save box' }));
    await screen.findByText(/Saved, except the field flagged below/);

    await user.click(screen.getByRole('button', { name: 'Cancel' }));

    expect(onSaved).toHaveBeenCalledWith(stored);
  });

  it('shows a route the anonymity setting no longer allows instead of "Keep in this box"', async () => {
    const named: SuggestionBoxAdmin = { ...existing, id: 'b2', name: 'Named only', anonymityMode: 'disabled' };
    const routed: SuggestionBoxAdmin = {
      ...existing,
      intakeQuestions: [
        {
          id: 'q1',
          type: 'select',
          label: 'About',
          required: false,
          options: [{ value: 'gear', label: 'Gear', routeToBoxId: 'b2' }],
        },
      ],
    };
    renderWithRouter(
      <SuggestionBoxFormModal
        box={routed}
        boxes={[routed, named]}
        options={options}
        onClose={vi.fn()}
        onSaved={vi.fn()}
      />
    );
    const user = userEvent.setup();
    const route = () => screen.getByRole('combobox', { name: 'Where option 1 sends the submission' });
    expect(route()).toHaveDisplayValue('Send to Named only');

    await user.selectOptions(screen.getByLabelText('Anonymity'), 'required');

    expect(route()).toHaveDisplayValue('Named only cannot take these');
    expect(screen.getByText(/always anonymous cannot send submissions to Named only/)).toBeInTheDocument();
  });
});
