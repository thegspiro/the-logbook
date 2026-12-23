import { describe, it, expect, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import FileAnswerInput from './FileAnswerInput';
import { MAX_ANSWER_FILE_SIZE } from './fileAnswers';

const renderInput = (onChange = vi.fn()) => {
  render(
    <>
      <span id="question">Proof of insurance</span>
      <FileAnswerInput id="proof" labelledBy="question" value="" onChange={onChange} className="form-input" />
    </>
  );
  return { onChange, input: screen.getByLabelText<HTMLInputElement>(/click to upload/i) };
};

describe('FileAnswerInput', () => {
  it('sends the chosen file as the answer', async () => {
    const { onChange, input } = renderInput();
    await userEvent.upload(input, new File(['hello'], 'card.txt', { type: 'text/plain' }));
    await waitFor(() =>
      expect(onChange).toHaveBeenCalledWith(
        JSON.stringify({ name: 'card.txt', size: 5, type: 'text/plain', data: 'data:text/plain;base64,aGVsbG8=' })
      )
    );
  });

  it('lets the same file be chosen again after it was refused', async () => {
    const { onChange, input } = renderInput();
    const tooBig = new File(['x'], 'scan.pdf', { type: 'application/pdf' });
    Object.defineProperty(tooBig, 'size', { value: MAX_ANSWER_FILE_SIZE + 1 });
    await userEvent.upload(input, tooBig);
    expect(screen.getByRole('alert')).toHaveTextContent(/scan\.pdf is 10\.0 MB\. Files can be up to 10\.0 MB\./);
    expect(onChange).not.toHaveBeenCalled();
    // A browser fires no change event for a file the input still holds.
    expect(input.files).toHaveLength(0);
  });
});
