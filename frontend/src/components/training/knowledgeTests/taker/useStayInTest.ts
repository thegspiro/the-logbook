import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router';
import { useConfirm } from '@/contexts/ConfirmContext';
import { knowledgeTestService } from '@/services/knowledgeTestService';
import type { KnowledgeAnswers, KnowledgeAttempt } from '@/types/knowledgeTest';
import { onSignOut } from '@/utils/unsavedEntries';
import { getActionFailureMessage } from '@/utils/errorHandling';
import { readSessionDraft, removeSessionDraft, sessionDraftKey, writeSessionDraft } from '@/utils/sessionDrafts';
import { enterFullScreen, exitFullScreen } from './fullScreen';

/** How long another window may take the focus before it counts: a notification
 *  or a system prompt can take it for a moment without the member leaving. */
const BLUR_GRACE_MS = 3000;
/** Choosing a file can cover the page (a phone's camera) and ends full screen.
 *  That is part of the test, for as long as recording a video might take. */
const FILE_PICKER_MS = 5 * 60 * 1000;

const HISTORY_GUARD = 'knowledgeTestGuard';
const testsPath = '/training/knowledge-tests';

interface Leave {
  id: string;
  at: number;
  /** Set only when read back after a reload: answers the page still held when
   *  the member left, and may not have delivered. */
  answers?: KnowledgeAnswers | undefined;
}

/** The answers as the server stores them: text trimmed, blanks dropped. Keys are
 *  put in order, so the same answers always give the same text. */
function asStored(value: unknown): unknown {
  if (typeof value === 'string') return value.trim();
  if (Array.isArray(value)) return value.map(asStored);
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(
    Object.entries(value)
      .map(([key, item]) => [key, asStored(item)] as const)
      .filter(([, item]) => item !== '')
      .sort(([a], [b]) => (a < b ? -1 : 1))
  );
}

/** Text to compare two sets of answers by. Uploads are left out: the server
 *  alone changes them, and sending the other answers never replaces them. */
function fingerprint(attempt: KnowledgeAttempt, answers: KnowledgeAnswers): string {
  const uploads = new Set(attempt.questions.filter((q) => q.question_type === 'file_upload').map((q) => q.id));
  return JSON.stringify(asStored(Object.fromEntries(Object.entries(answers).filter(([id]) => !uploads.has(id)))));
}

/** The tab's stored leave, checked, since storage can hold anything. */
function readLeave(key: string, attempt: KnowledgeAttempt | null): Leave | null {
  const value: unknown = readSessionDraft(key)?.value;
  if (!value || typeof value !== 'object' || !('id' in value) || !('at' in value)) return null;
  const { id, at } = value;
  if (typeof id !== 'string' || typeof at !== 'number') return null;
  const answers = 'answers' in value && value.answers && typeof value.answers === 'object' ? value.answers : null;
  // Answers this page never sent came from another tab or device since, and
  // are newer than these.
  const current =
    attempt !== null &&
    'saved' in value &&
    Array.isArray(value.saved) &&
    value.saved.includes(fingerprint(attempt, attempt.answers));
  return { id, at, ...(answers && current && { answers: answers as KnowledgeAnswers }) };
}

/** A UUID on http too, where a department's own server may have no
 *  `crypto.randomUUID`. */
function newId(): string {
  if ('randomUUID' in crypto) return crypto.randomUUID();
  const bytes = (crypto as Crypto).getRandomValues(new Uint8Array(16));
  bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x40;
  bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80;
  const hex = [...bytes].map((byte) => byte.toString(16).padStart(2, '0')).join('');
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join('-');
}

const secondsSince = (at: number) => Math.min(86400, Math.max(0, Math.round((Date.now() - at) / 1000)));

/** What leaving once more will do, in words the member can act on. */
export function leaveWarning(count: number, limit: number | null): string {
  if (limit === null) return 'Leaving is recorded, and your training officer can see it.';
  const left = limit - count;
  if (left <= 1) return 'If you leave once more, your test is submitted as it stands.';
  return `Your test is submitted as it stands if you leave ${left} more times.`;
}

/**
 * Notices a member leaving an open test, reports it, and holds the questions
 * back until they return.
 *
 * A browser cannot stop anyone leaving. What counts is another tab, app or
 * window, ending full screen, reloading, closing, and going to another page.
 * Each absence has one id, kept in the tab and sent again on return, so a
 * report that was lost as the page closed still counts and none counts twice.
 */
export function useStayInTest({
  attempt,
  adopt,
  unsaved,
  mayBeSaved,
  pending,
}: {
  attempt: KnowledgeAttempt | null;
  adopt: (next: KnowledgeAttempt) => void;
  unsaved: () => KnowledgeAnswers | undefined;
  /** Every set of answers the server may hold because of this page. */
  mayBeSaved: () => KnowledgeAnswers[];
  /** Resolves once an upload or other change in progress is done; false if it failed. */
  pending: () => Promise<boolean>;
}) {
  const navigate = useNavigate();
  const { confirm } = useConfirm();
  const active = attempt?.status === 'in_progress';
  const attemptId = attempt?.id ?? '';
  // A draft key, so signing out clears it with the member's other drafts.
  const key = sessionDraftKey(attempt?.user_id ?? '', 'knowledge-test-leave', attemptId);
  // 'left' counts; 'screen' only asks for full screen back.
  const [hold, setHold] = useState<'left' | 'screen' | null>(null);
  const [counted, setCounted] = useState(false);
  const [returning, setReturning] = useState(false);
  const [error, setError] = useState('');
  const leave = useRef<Leave | null>(null);
  const pickerSince = useRef<number | null>(null);
  const latest = useRef({ attempt, unsaved, mayBeSaved, pending });
  // Layout effects here and for the listeners below, so both are in place before
  // the member sees the questions: a leave ahead of them went uncounted.
  useLayoutEffect(() => {
    latest.current = { attempt, unsaved, mayBeSaved, pending };
  });

  /** Leaving, `ago` ms before now. Resolves with the attempt as the server then
   *  has it, or null when the report did not get through. */
  const recordLeave = useCallback(
    async (ago = 0, keepAnswers = true): Promise<KnowledgeAttempt | null> => {
      const current = latest.current.attempt;
      if (leave.current || current?.status !== 'in_progress') return null;
      const mine = { id: newId(), at: Date.now() - ago };
      leave.current = mine;
      const answers = latest.current.unsaved();
      const saved = answers && latest.current.mayBeSaved().map((sent) => fingerprint(current, sent));
      writeSessionDraft(key, keepAnswers ? { ...mine, answers, saved } : mine);
      setHold('left');
      setCounted(false);
      setError('');
      try {
        const next = await knowledgeTestService.reportLeave(
          attemptId,
          { leave_id: mine.id, seconds_ago: secondsSince(mine.at), answers },
          { keepalive: true }
        );
        // Delivered: the tab need not keep the answers any longer.
        if (leave.current === mine) writeSessionDraft(key, mine);
        adopt(next);
        setCounted(true);
        return next;
      } catch {
        // Sent again when the member returns.
        return null;
      }
    },
    [adopt, attemptId, key]
  );

  const reportAgain = useCallback(async () => {
    const mine = leave.current;
    if (!mine) return null;
    const next = await knowledgeTestService.reportLeave(attemptId, {
      leave_id: mine.id,
      seconds_ago: secondsSince(mine.at),
      // This report may be the first to arrive, and the one that submits.
      answers: latest.current.unsaved() ?? mine.answers,
    });
    if (leave.current === mine) {
      leave.current = { id: mine.id, at: mine.at };
      writeSessionDraft(key, leave.current);
    }
    adopt(next);
    setCounted(true);
    return next;
  }, [adopt, attemptId, key]);

  // Opened again after leaving: pick up the leave this tab or the server has,
  // before a listener below can start another in its place.
  useLayoutEffect(() => {
    if (!active || leave.current) return;
    const stored = readLeave(key, latest.current.attempt);
    const open = latest.current.attempt?.open_leave_id;
    const found = stored ?? (open ? { id: open, at: Date.now() } : null);
    if (!found) return;
    leave.current = found;
    setHold('left');
    reportAgain().catch(() => undefined);
  }, [active, key, reportAgain]);

  const pickingFile = () => pickerSince.current !== null && Date.now() - pickerSince.current < FILE_PICKER_MS;

  useLayoutEffect(() => {
    if (!active) return;
    let blurTimer: ReturnType<typeof setTimeout> | undefined;
    const touch = window.matchMedia('(pointer: coarse)').matches;

    const onVisibility = () => {
      if (document.visibilityState === 'hidden') {
        if (!pickingFile()) void recordLeave();
        return;
      }
      if (pickerSince.current !== null && !pickingFile()) {
        const ago = Date.now() - pickerSince.current - FILE_PICKER_MS;
        pickerSince.current = null;
        void recordLeave(ago);
      } else if (leave.current) {
        reportAgain().catch(() => undefined);
      }
    };
    const onPageHide = () => {
      if (!pickingFile()) void recordLeave();
    };
    const onBlur = () => {
      // On a touch device the keyboard and system panels take the focus, and a
      // real switch hides the page.
      if (touch) return;
      clearTimeout(blurTimer);
      blurTimer = setTimeout(() => {
        if (!document.hasFocus() && !pickingFile()) void recordLeave(BLUR_GRACE_MS);
      }, BLUR_GRACE_MS);
    };
    const onFocus = () => {
      clearTimeout(blurTimer);
      if (leave.current) reportAgain().catch(() => undefined);
    };
    const onFullScreen = () => {
      if (document.fullscreenElement) return;
      if (pickingFile()) setHold((current) => current ?? 'screen');
      else void recordLeave();
    };
    const onPointerOrPick = (event: Event) => {
      const target = event.target instanceof Element ? event.target : null;
      const input = target?.closest('label')?.querySelector('input[type="file"]') ?? target;
      const isFile = input instanceof HTMLInputElement && input.type === 'file' && !input.disabled;
      pickerSince.current = event.type === 'click' && isFile ? Date.now() : null;
    };
    const askBeforeUnload = (event: BeforeUnloadEvent) => {
      if (!leave.current) event.preventDefault();
    };

    document.addEventListener('visibilitychange', onVisibility);
    document.addEventListener('fullscreenchange', onFullScreen);
    for (const type of ['click', 'change', 'cancel']) document.addEventListener(type, onPointerOrPick, true);
    window.addEventListener('pagehide', onPageHide);
    window.addEventListener('blur', onBlur);
    window.addEventListener('focus', onFocus);
    window.addEventListener('beforeunload', askBeforeUnload);
    return () => {
      clearTimeout(blurTimer);
      document.removeEventListener('visibilitychange', onVisibility);
      document.removeEventListener('fullscreenchange', onFullScreen);
      for (const type of ['click', 'change', 'cancel']) document.removeEventListener(type, onPointerOrPick, true);
      window.removeEventListener('pagehide', onPageHide);
      window.removeEventListener('blur', onBlur);
      window.removeEventListener('focus', onFocus);
      window.removeEventListener('beforeunload', askBeforeUnload);
    };
  }, [active, recordLeave, reportAgain]);

  /** True once the member has chosen to leave and nothing is on its way. This
   *  leave may submit the test, which would refuse a file still uploading. */
  const askToLeave = useCallback(async () => {
    const now = latest.current.attempt;
    const yes = await confirm({
      title: 'Leave the test?',
      message: `This counts as leaving. ${
        now?.leave_limit != null && now.leave_count + 1 >= now.leave_limit
          ? 'Your test will be submitted as it stands.'
          : leaveWarning((now?.leave_count ?? 0) + 1, now?.leave_limit ?? null)
      }`,
      confirmLabel: 'Leave the test',
      cancelLabel: 'Stay in the test',
      variant: 'warning',
    });
    // One that failed is shown on the page, for the member to try again.
    return yes && latest.current.pending();
  }, [confirm]);

  // The app uses <BrowserRouter>, which has no way to block a navigation. A
  // second history entry for this page takes the first Back press instead.
  // A layout effect, so it is there before the member sees the questions: a
  // Back press ahead of it left the test unasked.
  useLayoutEffect(() => {
    if (!active) return;
    const guard = () => {
      const state = window.history.state as Record<string, unknown> | null;
      if (!state?.[HISTORY_GUARD]) window.history.pushState({ ...state, [HISTORY_GUARD]: true }, '');
    };
    let asking = false;
    const onBack = () => {
      guard();
      if (asking) return;
      asking = true;
      void askToLeave().then(async (yes) => {
        asking = false;
        if (!yes) return;
        const next = await recordLeave();
        // A leave that ended the test shows the result here instead.
        if (!next || next.status === 'in_progress') void navigate(testsPath, { replace: true });
      });
    };
    guard();
    window.addEventListener('popstate', onBack);
    return () => window.removeEventListener('popstate', onBack);
  }, [active, askToLeave, navigate, recordLeave]);

  // Signing out from inside the test is leaving it too. The report has to go
  // while the session is live: the one sent as the page closes is refused.
  useLayoutEffect(() => {
    if (!active) return;
    return onSignOut(async () => {
      if (!leave.current && !(await askToLeave())) return 'stay';
      // The wait can outlast the test, or the screen can go off during it.
      if (latest.current.attempt?.status !== 'in_progress') return true;
      return (await (leave.current ? reportAgain() : recordLeave())) !== null;
    });
  }, [active, askToLeave, recordLeave, reportAgain]);

  // Ended while this page is up: drop what only an open test needs.
  const wasActive = useRef(false);
  useEffect(() => {
    if (active) {
      wasActive.current = true;
      return;
    }
    if (!attemptId) return;
    leave.current = null;
    removeSessionDraft(key);
    setHold(null);
    // Also when it had ended before it opened: "Continue" on a paper whose time
    // ran out asked for full screen and shows a result.
    exitFullScreen();
    if (!wasActive.current) return;
    wasActive.current = false;
    const state = window.history.state as Record<string, unknown> | null;
    if (state?.[HISTORY_GUARD]) window.history.back();
  }, [active, attemptId, key]);

  // Taken to another page of the app some other way, such as being signed out.
  // Deferred, because development mounts every effect twice.
  const unmounting = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => {
    clearTimeout(unmounting.current);
    return () => {
      unmounting.current = setTimeout(() => {
        exitFullScreen();
        // Signing out has already cleared the tab's drafts: write no answers.
        void recordLeave(0, false);
      }, 0);
    };
  }, [recordLeave]);

  /** From the "Return to the test" button: a click, so full screen may start. */
  const comeBack = async () => {
    if (returning) return;
    const fullScreen = enterFullScreen();
    if (hold === 'screen') {
      await fullScreen;
      setHold(null);
      return;
    }
    setReturning(true);
    setError('');
    try {
      const next = await reportAgain();
      if (next?.status === 'in_progress') {
        // Not always this tab's own leave: with the test open in two tabs, the
        // server may have closed this one's and hold one from the other. While
        // any is open it counts no new ones, so that is the one to end.
        if (next.open_leave_id) {
          const back = await knowledgeTestService.reportReturn(attemptId, next.open_leave_id);
          adopt(back);
          if (back.status === 'in_progress' && back.open_leave_id) {
            setError('This test was left again in another tab. Close the other tab, then return to the test.');
            return;
          }
        }
        leave.current = null;
        removeSessionDraft(key);
        setHold(null);
      }
      await fullScreen;
    } catch (err: unknown) {
      setError(getActionFailureMessage(err, 'return to the test'));
    } finally {
      setReturning(false);
    }
  };

  return { hold: active ? hold : null, counted, returning, error, comeBack };
}
