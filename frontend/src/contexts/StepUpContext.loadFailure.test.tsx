import { afterEach, expect, it, vi } from 'vitest';
import { render } from '@testing-library/react';

const mockToastError = vi.fn();
vi.mock('react-hot-toast', () => ({ default: { error: (...args: unknown[]) => mockToastError(...args) as unknown } }));
vi.mock('../components/StepUpDialog', () => {
  throw new Error('Failed to fetch dynamically imported module');
});

import { StepUpProvider } from './StepUpContext';
import { registerStepUpRequester, requestStepUp } from '../utils/stepUp';

afterEach(() => {
  registerStepUpRequester(null);
});

it('says so and lets the action fail when the prompt cannot be downloaded', async () => {
  render(<StepUpProvider>content</StepUpProvider>);

  await expect(requestStepUp()).resolves.toBe(false);
  expect(mockToastError).toHaveBeenCalledWith(
    'Could not open the confirmation prompt. Check your connection and try again.'
  );
});
