import { useCallback } from 'react';
import { useConfirm } from '../contexts/ConfirmContext';
import { getCorrectionWarning } from '../utils/errorHandling';

/**
 * Save corrected attendance times, asking the officer first when the server
 * says they do not match the event. Shared by Edit Times and the attendance
 * request approval, which credit the same way.
 *
 * Resolves to the save's result, or null when the officer goes back to change
 * the times. Any other failure is thrown to the caller.
 */
export const useConfirmedCorrection = () => {
  const { confirm } = useConfirm();

  const saveCorrection = useCallback(
    async <T>(save: (confirmed: boolean) => Promise<T>): Promise<{ saved: T } | null> => {
      try {
        return { saved: await save(false) };
      } catch (err) {
        const warning = getCorrectionWarning(err);
        if (warning === null) throw err;
        const agreed = await confirm({
          title: 'Check these times',
          message: `${warning} The member is credited for the time you save.`,
          confirmLabel: 'Save these times',
          cancelLabel: 'Change the times',
        });
        return agreed ? { saved: await save(true) } : null;
      }
    },
    [confirm]
  );

  return { saveCorrection };
};
