/**
 * Mounted once at the app root. Registers the prompt that `requestStepUp()`
 * (utils/stepUp.ts) opens when the server asks for re-verification, so any
 * screen's sensitive action gets one without knowing about it.
 */

import React, { useCallback, useEffect, useRef, useState } from 'react';
import toast from 'react-hot-toast';
import type { StepUpDialog as StepUpDialogType } from '../components/StepUpDialog';
import { registerStepUpRequester } from '../utils/stepUp';

export const StepUpProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [Dialog, setDialog] = useState<typeof StepUpDialogType | null>(null);
  const settle = useRef<((verified: boolean) => void) | null>(null);

  const finish = useCallback((verified: boolean) => {
    settle.current?.(verified);
    settle.current = null;
    setDialog(null);
  }, []);

  useEffect(() => {
    registerStepUpRequester(
      () =>
        new Promise<boolean>((resolve) => {
          settle.current?.(false);
          settle.current = resolve;
          // Not lazyWithRetry: on a missing chunk that reloads the page, and
          // the member has unsaved work behind this prompt.
          import('../components/StepUpDialog').then(
            (module) => {
              if (settle.current === resolve) setDialog(() => module.StepUpDialog);
            },
            () => {
              if (settle.current !== resolve) return;
              toast.error('Could not open the confirmation prompt. Check your connection and try again.');
              finish(false);
            }
          );
        })
    );
    return () => {
      registerStepUpRequester(null);
      settle.current?.(false);
      settle.current = null;
    };
  }, [finish]);

  return (
    <>
      {children}
      {Dialog && <Dialog onSettled={finish} />}
    </>
  );
};

export default StepUpProvider;
