import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router';
import { useConfirm } from '@/contexts/ConfirmContext';
import { knowledgeTestService } from '@/services/knowledgeTestService';
import type { KnowledgeAnswers, KnowledgeAttempt } from '@/types/knowledgeTest';
import { getActionFailureMessage } from '@/utils/errorHandling';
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
}

const storageKey = (attemptId: string) => `knowledge-test-leave:${attemptId}`;

function readStored(attemptId: string): Leave | null {
  try {
    const value: unknown = JSON.parse(sessionStorage.getItem(storageKey(attemptId)) ?? 'null');
    if (value && typeof value === 'object' && 'id' in value && 'at' in value) {
      const { id, at } = value;
      if (typeof id === 'string' && typeof at === 'number') return { id, at };
    }
  } catch {
    // Storage off or unreadable: the server still knows of a reported leave.
  }
  return null;
}

function store(attemptId: string, leave: Leave | null): void {
  try {
    if (leave) sessionStorage.setItem(storageKey(attemptId), JSON.stringify(leave));
    else sessionStorage.removeItem(storageKey(attemptId));
  } catch {
    // As above.
  }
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
}: {
  attempt: KnowledgeAttempt | null;
  adopt: (next: KnowledgeAttempt) => void;
  unsaved: () => KnowledgeAnswers | undefined;
}) {
  const navigate = useNavigate();
  const { confirm } = useConfirm();
  const active = attempt?.status === 'in_progress';
  const attemptId = attempt?.id ?? '';
  // 'left' counts; 'screen' only asks for full screen back.
  const [hold, setHold] = useState<'left' | 'screen' | null>(null);
  const [counted, setCounted] = useState(false);
  const [returning, setReturning] = useState(false);
  const [error, setError] = useState('');
  const leave = useRef<Leave | null>(null);
  const pickerSince = useRef<number | null>(null);
  const latest = useRef({ attempt, unsaved });
  useEffect(() => {
    latest.current = { attempt, unsaved };
  });

  /** Leaving, `ago` ms before now. Resolves with the attempt as the server then
   *  has it, or null when the report did not get through. */
  const recordLeave = useCallback(
    async (ago = 0): Promise<KnowledgeAttempt | null> => {
      if (leave.current || latest.current.attempt?.status !== 'in_progress') return null;
      const mine = { id: newId(), at: Date.now() - ago };
      leave.current = mine;
      store(attemptId, mine);
      setHold('left');
      setCounted(false);
      setError('');
      try {
        const next = await knowledgeTestService.reportLeave(
          attemptId,
          { leave_id: mine.id, seconds_ago: secondsSince(mine.at), answers: latest.current.unsaved() },
          { keepalive: true }
        );
        adopt(next);
        setCounted(true);
        return next;
      } catch {
        // Sent again when the member returns.
        return null;
      }
    },
    [adopt, attemptId]
  );

  const reportAgain = useCallback(async () => {
    const mine = leave.current;
    if (!mine) return null;
    const next = await knowledgeTestService.reportLeave(attemptId, {
      leave_id: mine.id,
      seconds_ago: secondsSince(mine.at),
    });
    adopt(next);
    setCounted(true);
    return next;
  }, [adopt, attemptId]);

  // Opened again after leaving: pick up the leave this tab or the server has.
  useEffect(() => {
    if (!active || leave.current) return;
    const stored = readStored(attemptId);
    const open = latest.current.attempt?.open_leave_id;
    const found = stored ?? (open ? { id: open, at: Date.now() } : null);
    if (!found) return;
    leave.current = found;
    setHold('left');
    reportAgain().catch(() => undefined);
  }, [active, attemptId, reportAgain]);

  const pickingFile = () => pickerSince.current !== null && Date.now() - pickerSince.current < FILE_PICKER_MS;

  useEffect(() => {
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

  // The app uses <BrowserRouter>, which has no way to block a navigation. A
  // second history entry for this page takes the first Back press instead.
  useEffect(() => {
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
      const now = latest.current.attempt;
      void confirm({
        title: 'Leave the test?',
        message: `This counts as leaving. ${
          now?.leave_limit != null && now.leave_count + 1 >= now.leave_limit
            ? 'Your test will be submitted as it stands.'
            : leaveWarning((now?.leave_count ?? 0) + 1, now?.leave_limit ?? null)
        }`,
        confirmLabel: 'Leave the test',
        cancelLabel: 'Stay in the test',
        variant: 'warning',
      }).then(async (yes) => {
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
  }, [active, confirm, navigate, recordLeave]);

  // Ended while this page is up: drop what only an open test needs.
  const wasActive = useRef(false);
  useEffect(() => {
    if (active) {
      wasActive.current = true;
      return;
    }
    if (!attemptId) return;
    leave.current = null;
    store(attemptId, null);
    setHold(null);
    if (!wasActive.current) return;
    wasActive.current = false;
    exitFullScreen();
    const state = window.history.state as Record<string, unknown> | null;
    if (state?.[HISTORY_GUARD]) window.history.back();
  }, [active, attemptId]);

  // Taken to another page of the app some other way, such as being signed out.
  // Deferred, because development mounts every effect twice.
  const unmounting = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => {
    clearTimeout(unmounting.current);
    return () => {
      unmounting.current = setTimeout(() => {
        exitFullScreen();
        void recordLeave();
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
      const mine = leave.current;
      const next = await reportAgain();
      if (mine && next?.status === 'in_progress') {
        adopt(await knowledgeTestService.reportReturn(attemptId, mine.id));
        leave.current = null;
        store(attemptId, null);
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
