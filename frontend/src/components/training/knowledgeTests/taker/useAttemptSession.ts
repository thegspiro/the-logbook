import { useCallback, useEffect, useRef, useState } from 'react';
import { knowledgeTestService } from '@/services/knowledgeTestService';
import type { KnowledgeAnswer, KnowledgeAnswers, KnowledgeAttempt } from '@/types/knowledgeTest';
import { getActionFailureMessage, getErrorMessage, toAppError } from '@/utils/errorHandling';
import { hasAnswer } from '../shared/answerValues';
import { needsLockConfirmation } from './needsLockConfirmation';

const SAVE_DEBOUNCE_MS = 800;
/** Saves remembered while no reply gets through: enough for a bad connection,
 *  few enough to fit in the tab's storage. */
const UNCONFIRMED_SAVES_MAX = 20;

class AnswerSaveError extends Error {
  constructor(readonly original: unknown) {
    super('Could not save your answers');
  }
}

export function useAttemptSession(attemptId: string) {
  const [attempt, setAttempt] = useState<KnowledgeAttempt | null>(null);
  const [answers, setAnswers] = useState<KnowledgeAnswers>({});
  const [loadError, setLoadError] = useState('');
  const [message, setMessage] = useState('Answers save as you go');
  const [error, setError] = useState('');
  const [operation, setOperation] = useState<'save' | 'lock' | 'evidence' | 'submit' | null>(null);
  const [remaining, setRemaining] = useState<number | null>(null);
  const server = useRef<KnowledgeAttempt | null>(null);
  const drafts = useRef<KnowledgeAnswers>({});
  const dirty = useRef(false);
  const savingAnswers = useRef(false);
  const unconfirmed = useRef<KnowledgeAnswers[]>([]);
  const busy = useRef(false);
  const underWay = useRef(Promise.resolve(true));
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const mounted = useRef(false);

  const hasUnconfirmedAnswers = useCallback(
    () =>
      server.current?.status === 'in_progress' &&
      server.current.questions.some((q) => needsLockConfirmation(q) && hasAnswer(drafts.current[q.id])),
    []
  );

  const adopt = useCallback((next: KnowledgeAttempt) => {
    if (!mounted.current) return;
    // A save sent before the test was submitted can be answered after it. A
    // submitted attempt never reopens, so that older reply is dropped.
    if (next.status === 'in_progress' && server.current && server.current.status !== 'in_progress') return;
    server.current = next;
    if (next.status !== 'in_progress') {
      drafts.current = {};
      dirty.current = false;
    } else {
      for (const question of next.questions) {
        if (question.locked) delete drafts.current[question.id];
      }
    }
    setAttempt(next);
    setAnswers({ ...next.answers, ...drafts.current });
    setRemaining(next.seconds_remaining);
  }, []);

  useEffect(() => {
    mounted.current = true;
    let current = true;
    void knowledgeTestService.getAttempt(attemptId).then(
      (next) => {
        if (current) adopt(next);
      },
      (err: unknown) => {
        if (current) setLoadError(getErrorMessage(err, 'Failed to load the test'));
      }
    );
    return () => {
      current = false;
      mounted.current = false;
      clearTimeout(timer.current);
    };
  }, [adopt, attemptId]);

  /** The full set to send, which replaces what the server has. */
  const outgoingAnswers = useCallback((current: KnowledgeAttempt, lockId?: string) => {
    const outgoing: KnowledgeAnswers = {};
    for (const question of current.questions) {
      if (question.locked || question.question_type === 'file_upload') continue;
      const draft = drafts.current[question.id];
      const useDraft = draft !== undefined && (!needsLockConfirmation(question) || question.id === lockId);
      const value = useDraft ? draft : current.answers[question.id];
      if (hasAnswer(value)) outgoing[question.id] = value;
    }
    return outgoing;
  }, []);

  /** Ordinary answers the server does not have yet; undefined when it has all. */
  const unsaved = useCallback(
    () =>
      server.current?.status === 'in_progress' && (dirty.current || savingAnswers.current)
        ? outgoingAnswers(server.current)
        : undefined,
    [outgoingAnswers]
  );

  /** Every set of answers the server may hold because of this page: the last it
   *  returned, and each sent since without a reply. */
  const mayBeSaved = useCallback(() => [server.current?.answers ?? {}, ...unconfirmed.current], []);

  /** Resolves once an upload, lock or submit in progress is done; false if it failed. */
  const pending = useCallback(() => underWay.current, []);

  const save = useCallback(
    async (lockId?: string) => {
      const current = server.current;
      if (current?.status !== 'in_progress' || (!dirty.current && !lockId)) return;
      const wasDirty = dirty.current;
      const outgoing = outgoingAnswers(current, lockId);
      dirty.current = false;
      savingAnswers.current = true;
      // The server keeps locked answers itself, so they are not in `outgoing`.
      const locked = current.questions.flatMap((q) => {
        const value = current.answers[q.id];
        return q.locked && value !== undefined ? [[q.id, value] as const] : [];
      });
      const sent = { ...Object.fromEntries(locked), ...outgoing };
      unconfirmed.current = [...unconfirmed.current, sent].slice(-UNCONFIRMED_SAVES_MAX);
      try {
        adopt(await knowledgeTestService.saveAnswers(attemptId, outgoing));
        unconfirmed.current = [];
        setMessage(dirty.current ? 'Unsaved changes' : 'Saved');
      } catch (err: unknown) {
        // Refused, so not saved. Anything else may have arrived all the same.
        const { status } = toAppError(err);
        if (status !== undefined && status >= 400 && status < 500) {
          unconfirmed.current = unconfirmed.current.filter((answers) => answers !== sent);
        }
        dirty.current = wasDirty || dirty.current;
        throw new AnswerSaveError(err);
      } finally {
        savingAnswers.current = false;
      }
    },
    [adopt, attemptId, outgoingAnswers]
  );

  const run = useCallback(
    async (kind: NonNullable<typeof operation>, action: () => Promise<void>) => {
      if (busy.current || server.current?.status !== 'in_progress') return;
      busy.current = true;
      clearTimeout(timer.current);
      setOperation(kind);
      setError('');
      let succeeded = false;
      let settle: (ok: boolean) => void = () => undefined;
      // Not a plain save: what it carries goes with the report of a leave too.
      if (kind !== 'save') underWay.current = new Promise((resolve) => (settle = resolve));
      try {
        await action();
        succeeded = true;
      } catch (failure: unknown) {
        const err = failure instanceof AnswerSaveError ? failure.original : failure;
        const label =
          failure instanceof AnswerSaveError
            ? 'save your answers'
            : kind === 'submit'
              ? 'submit the test'
              : kind === 'evidence'
                ? 'update your evidence'
                : 'save your answers';
        setError(getActionFailureMessage(err, label));
        if (toAppError(err).status === 409) {
          try {
            adopt(await knowledgeTestService.getAttempt(attemptId));
          } catch (refreshError: unknown) {
            setError(getErrorMessage(refreshError, 'Could not refresh the attempt'));
          }
        }
      } finally {
        busy.current = false;
        settle(succeeded);
        underWay.current = Promise.resolve(true);
        setOperation(null);
        if (succeeded && dirty.current && mounted.current) {
          if (document.visibilityState === 'hidden') void flushRef.current();
          else {
            clearTimeout(timer.current);
            timer.current = setTimeout(() => void flushRef.current(), SAVE_DEBOUNCE_MS);
          }
        }
      }
    },
    [adopt, attemptId]
  );

  const flushRef = useRef<() => Promise<void>>(() => Promise.resolve());
  useEffect(() => {
    flushRef.current = () => run('save', () => save());
  }, [run, save]);

  useEffect(() => {
    if (attempt?.status !== 'in_progress') return;
    const flushWhenHidden = () => {
      if (document.visibilityState === 'hidden' && dirty.current) void flushRef.current();
    };
    document.addEventListener('visibilitychange', flushWhenHidden);
    return () => document.removeEventListener('visibilitychange', flushWhenHidden);
  }, [attempt?.status]);

  const choose = (id: string, value: KnowledgeAnswer, lockConfirmation: boolean) => {
    drafts.current[id] = value;
    setAnswers((old) => ({ ...old, [id]: value }));
    if (lockConfirmation) return;
    dirty.current = true;
    setMessage('Unsaved changes');
    clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      void flushRef.current();
    }, SAVE_DEBOUNCE_MS);
  };

  useEffect(() => {
    if (attempt?.status !== 'in_progress' || attempt.seconds_remaining === null) return;
    const deadline = Date.now() + attempt.seconds_remaining * 1000;
    let current = true;
    let refreshing = false;
    const clock = setInterval(
      () => {
        const seconds = Math.max(0, Math.ceil((deadline - Date.now()) / 1000));
        setRemaining(seconds);
        if (seconds || refreshing || busy.current) return;
        refreshing = true;
        void knowledgeTestService
          .getAttempt(attemptId)
          .then(
            (next) => {
              if (current && !busy.current) adopt(next);
            },
            (err: unknown) => {
              if (current) setError(getErrorMessage(err, 'Could not refresh the test timer'));
            }
          )
          .finally(() => {
            refreshing = false;
          });
      },
      attempt.seconds_remaining === 0 ? 2000 : 1000
    );
    return () => {
      current = false;
      clearInterval(clock);
    };
  }, [adopt, attempt, attemptId]);

  return {
    adopt,
    unsaved,
    mayBeSaved,
    pending,
    attempt,
    answers,
    loadError,
    message: !dirty.current && hasUnconfirmedAnswers() ? 'Confirm locked answers to save them' : message,
    error,
    operation,
    remaining,
    choose,
    canRetrySave: Boolean(error && dirty.current),
    retry: () => run('save', () => save()),
    lock: (id: string) => run('lock', () => save(id)),
    submit: () =>
      run('submit', async () => {
        await save();
        if (server.current?.status === 'in_progress') adopt(await knowledgeTestService.submitAttempt(attemptId));
      }),
    upload: (questionId: string, file: File) => {
      if (file.size > 50 * 1024 * 1024) {
        setError('The maximum file size is 50 MiB.');
        return;
      }
      return run('evidence', async () => {
        await save();
        adopt(await knowledgeTestService.uploadEvidence(attemptId, questionId, file));
      });
    },
    remove: (id: string) =>
      run('evidence', async () => {
        await save();
        adopt(await knowledgeTestService.deleteEvidence(attemptId, id));
      }),
  };
}
