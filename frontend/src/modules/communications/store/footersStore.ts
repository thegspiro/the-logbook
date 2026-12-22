/**
 * Email Footers Store
 *
 * The department's library of named closing blocks. Held whole rather than
 * per-footer because the library saves whole: the default has to name a
 * footer that still exists after the save.
 */

import { create } from 'zustand';
import { emailTemplatesService } from '../../../services/api';
import { getErrorMessage, toAppError } from '../../../utils/errorHandling';
import type { EmailFooter, EmailFooterContactDetails, TemplateVariable } from '../types';

interface FootersState {
  footers: EmailFooter[];
  defaultKey: string;
  /** Which saved library `footers` is; sent with a save. */
  version: string;
  /** The last save was refused because somebody else had saved first. */
  isConflicted: boolean;
  /** Variables a footer line may use — organization-wide ones only. */
  variables: TemplateVariable[];
  /** Templates currently closing with each footer, keyed by footer key. */
  usage: Record<string, number>;
  /** The organization values the contact switches would print. */
  contactDetails: EmailFooterContactDetails;
  isLoading: boolean;
  isSaving: boolean;
  error: string | null;
  hasLoaded: boolean;

  fetchFooters: (options?: { fresh?: boolean }) => Promise<void>;
  saveFooters: (defaultKey: string, footers: EmailFooter[]) => Promise<void>;
  /**
   * Re-reads only the contact values, after they are edited. Leaves the
   * footer list alone so unsaved footer edits on the same screen survive.
   */
  refreshContactDetails: () => Promise<void>;
  clearError: () => void;
}

const EMPTY_CONTACT_DETAILS: EmailFooterContactDetails = {
  phone: '',
  email: '',
  website: '',
  mailing_address: '',
};

export const useFootersStore = create<FootersState>((set, get) => ({
  footers: [],
  defaultKey: '',
  version: '',
  isConflicted: false,
  variables: [],
  usage: {},
  contactDetails: EMPTY_CONTACT_DETAILS,
  isLoading: false,
  isSaving: false,
  error: null,
  hasLoaded: false,

  fetchFooters: async (options) => {
    set({ isLoading: true, error: null });
    try {
      const library = await emailTemplatesService.getFooters(options);
      set({
        version: library.version,
        isConflicted: false,
        footers: library.footers,
        defaultKey: library.default_key,
        variables: library.variables,
        usage: library.usage,
        contactDetails: library.contact_details,
        isLoading: false,
        hasLoaded: true,
      });
    } catch (err: unknown) {
      set({
        isLoading: false,
        error: getErrorMessage(err, 'Failed to load footers'),
      });
    }
  },

  saveFooters: async (defaultKey, footers) => {
    set({ isSaving: true, error: null });
    try {
      const library = await emailTemplatesService.updateFooters({
        version: get().version,
        default_key: defaultKey,
        footers,
      });
      set({
        version: library.version,
        isConflicted: false,
        footers: library.footers,
        defaultKey: library.default_key,
        variables: library.variables,
        usage: library.usage,
        contactDetails: library.contact_details,
        isSaving: false,
      });
    } catch (err: unknown) {
      if (toAppError(err).status === 409) {
        set({ isSaving: false, isConflicted: true });
        throw err;
      }
      set({
        isSaving: false,
        error: getErrorMessage(err, 'Failed to save footers'),
      });
      throw err;
    }
  },

  refreshContactDetails: async () => {
    try {
      const library = await emailTemplatesService.getFooters();
      set({ contactDetails: library.contact_details });
    } catch (err: unknown) {
      set({ error: getErrorMessage(err, 'Failed to refresh the contact details') });
    }
  },

  clearError: () => set({ error: null }),
}));
