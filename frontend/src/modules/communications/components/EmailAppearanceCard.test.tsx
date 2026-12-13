import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

const mockGetAppearance = vi.fn();
const mockUpdateAppearance = vi.fn();
const mockCheckPermission = vi.fn();

vi.mock('../../../services/api', () => ({
  emailTemplatesService: {
    getAppearance: (...args: unknown[]) => mockGetAppearance(...args) as unknown,
    updateAppearance: (...args: unknown[]) => mockUpdateAppearance(...args) as unknown,
  },
}));

vi.mock('../../../stores/authStore', () => ({
  useAuthStore: (selector: (state: { checkPermission: (p: string) => boolean }) => unknown) =>
    selector({ checkPermission: (p: string) => mockCheckPermission(p) as boolean }),
}));

// Imported after the mocks so the component binds to them.
import EmailAppearanceCard from './EmailAppearanceCard';
import { renderWithRouter } from '../../../test/utils';

const FOLLOW = "Follow the reader's device";

describe('EmailAppearanceCard', () => {
  beforeEach(() => {
    mockGetAppearance.mockReset();
    mockGetAppearance.mockResolvedValue({ appearance: 'auto' });
    mockUpdateAppearance.mockReset();
    mockUpdateAppearance.mockImplementation((appearance: string) => Promise.resolve({ appearance }));
    mockCheckPermission.mockReset();
    mockCheckPermission.mockReturnValue(true);
  });

  it("shows the department's current choice", async () => {
    renderWithRouter(<EmailAppearanceCard />);

    expect(await screen.findByLabelText(new RegExp(FOLLOW))).toBeChecked();
    expect(screen.getByLabelText(/Always light/)).not.toBeChecked();
  });

  it('saves a new choice as soon as it is picked', async () => {
    const user = userEvent.setup();
    renderWithRouter(<EmailAppearanceCard />);

    await user.click(await screen.findByLabelText(/Always light/));

    expect(mockUpdateAppearance).toHaveBeenCalledWith('light');
    await waitFor(() => expect(screen.getByLabelText(/Always light/)).toBeChecked());
  });

  it('puts the old choice back when the save fails', async () => {
    mockUpdateAppearance.mockRejectedValue(new Error('Server down'));
    const user = userEvent.setup();
    renderWithRouter(<EmailAppearanceCard />);

    await user.click(await screen.findByLabelText(/Always light/));

    await waitFor(() => expect(screen.getByLabelText(new RegExp(FOLLOW))).toBeChecked());
  });

  it('is read-only without permission to change settings', async () => {
    mockCheckPermission.mockReturnValue(false);
    renderWithRouter(<EmailAppearanceCard />);

    expect(await screen.findByLabelText(/Always light/)).toBeDisabled();
  });
});
