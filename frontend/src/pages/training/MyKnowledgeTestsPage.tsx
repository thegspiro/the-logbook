/**
 * The knowledge tests a member can sit, with their own latest result.
 */

import React, { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { BookOpenCheck, Clock, Loader2, Play } from 'lucide-react';
import toast from 'react-hot-toast';
import { knowledgeTestService } from '../../services/knowledgeTestService';
import { EmptyState } from '../../components/ux/EmptyState';
import { TrainingPageHeader } from '../../components/training/TrainingPageHeader';
import { StartTestDialog } from '../../components/training/knowledgeTests/taker/StartTestDialog';
import { enterFullScreen, exitFullScreen } from '../../components/training/knowledgeTests/taker/fullScreen';
import { getErrorMessage } from '../../utils/errorHandling';
import { formatDate, formatDateTime } from '../../utils/dateFormatting';
import { useTimezone } from '../../hooks/useTimezone';
import type { KnowledgeTest } from '../../types/knowledgeTest';

export const MyKnowledgeTestsPage: React.FC = () => {
  const navigate = useNavigate();
  const tz = useTimezone();
  const [tests, setTests] = useState<KnowledgeTest[]>([]);
  const [loading, setLoading] = useState(true);
  const [starting, setStarting] = useState<string | null>(null);
  const [asking, setAsking] = useState<KnowledgeTest | null>(null);
  const [loadError, setLoadError] = useState('');
  const [refresh, setRefresh] = useState(0);

  useEffect(() => {
    let current = true;
    void (async () => {
      try {
        const result = await knowledgeTestService.list();
        if (current) {
          setTests(result.filter((test) => test.status === 'published'));
          setLoadError('');
        }
      } catch (err: unknown) {
        if (current) setLoadError(getErrorMessage(err, 'Failed to load knowledge tests'));
      } finally {
        if (current) setLoading(false);
      }
    })();
    return () => {
      current = false;
    };
  }, [refresh]);

  useEffect(() => {
    const now = Date.now();
    const deadlines = tests
      .flatMap(({ my_retake: retake }) => (retake?.available_at ? [Date.parse(retake.available_at)] : []))
      .filter((deadline) => deadline > now);
    if (!deadlines.length) return;
    const timer = setTimeout(
      () => setRefresh((old) => old + 1),
      Math.min(2147483647, Math.min(...deadlines) - now + 1000)
    );
    return () => clearTimeout(timer);
  }, [tests]);

  // Straight to the open paper, not through the start endpoint: if its time has
  // run out, starting would grade it and open a retake nobody agreed to.
  const resume = (attemptId: string) => {
    void enterFullScreen();
    void navigate(`/training/knowledge-tests/attempts/${attemptId}`);
  };

  const start = async (test: KnowledgeTest) => {
    setStarting(test.id);
    // Asked for before anything is awaited, while the click still allows it.
    const fullScreen = enterFullScreen();
    try {
      const attempt = await knowledgeTestService.startAttempt(test.id);
      await fullScreen;
      void navigate(`/training/knowledge-tests/attempts/${attempt.id}`);
    } catch (err: unknown) {
      exitFullScreen();
      setAsking(null);
      toast.error(getErrorMessage(err, 'Could not start the test'));
      setRefresh((old) => old + 1);
    } finally {
      setStarting(null);
    }
  };

  return (
    <div className="mx-auto max-w-7xl space-y-4 px-4 py-8 sm:px-6 lg:px-8">
      <TrainingPageHeader
        icon={BookOpenCheck}
        title="Knowledge Tests"
        subtitle="Take published tests and view your results. Some answers require officer review."
      />
      {loadError && (
        <div className="alert-danger flex flex-wrap items-center gap-2 p-3" role="alert">
          <p>{loadError}</p>
          <button type="button" className="btn-secondary" onClick={() => setRefresh((old) => old + 1)}>
            Retry
          </button>
        </div>
      )}
      {loading ? (
        <div className="flex h-32 items-center justify-center" role="status">
          <Loader2 className="text-theme-text-muted h-6 w-6 animate-spin" aria-hidden="true" />
          <span className="sr-only">Loading</span>
        </div>
      ) : tests.length === 0 && !loadError ? (
        <EmptyState
          icon={BookOpenCheck}
          title="No knowledge tests yet"
          description="Your training officer has not published any."
        />
      ) : (
        <ul className="card-grid">
          {tests.map((test) => {
            const latest = test.my_latest_attempt;
            const open = latest?.status === 'in_progress';
            const waiting = latest?.status === 'pending_review';
            const retake = test.my_retake;
            const blocked = waiting || (!open && retake?.can_start === false);
            const requirements = test.requirements.length
              ? test.requirements.map((item) => item.name).join(', ')
              : test.requirement_name;
            return (
              <li key={test.id} className="card flex flex-col gap-2 p-4">
                <h2 className="text-theme-text-primary font-semibold">{test.name}</h2>
                {test.description && <p className="text-theme-text-secondary text-sm">{test.description}</p>}
                <p className="text-theme-text-secondary text-sm">
                  {test.active_question_count} question{test.active_question_count === 1 ? '' : 's'} · pass at{' '}
                  {test.effective_passing_score}%
                  {test.time_limit_minutes ? (
                    <>
                      {' · '}
                      <Clock className="inline h-3.5 w-3.5" aria-hidden="true" /> {test.time_limit_minutes} min
                    </>
                  ) : null}
                </p>
                {requirements && <p className="text-theme-text-muted text-xs">Counts toward: {requirements}</p>}
                {open && <p className="badge bg-theme-surface-secondary self-start">In progress</p>}
                {waiting && (
                  <div className="space-y-1">
                    <p className="badge bg-theme-surface-secondary">Awaiting officer review</p>
                    <p className="text-theme-text-secondary text-sm">
                      Your result and credit are pending.{' '}
                      <Link className="underline" to={`/training/knowledge-tests/attempts/${latest.id}`}>
                        View submitted attempt
                      </Link>
                    </p>
                  </div>
                )}
                {!open && !waiting && blocked && (
                  <div className="space-y-1">
                    <p className="badge bg-theme-surface-secondary">
                      {retake?.needs_unlock
                        ? 'Officer unlock needed'
                        : retake?.available_at
                          ? 'Retake cooldown'
                          : 'Retake unavailable'}
                    </p>
                    <p className="text-theme-text-secondary text-sm">
                      {retake?.available_at
                        ? `Next eligible: ${formatDateTime(retake.available_at, tz)}`
                        : (retake?.reason ?? 'You cannot start another attempt yet.')}
                    </p>
                  </div>
                )}
                {latest && latest.status === 'submitted' && (
                  <div className="text-theme-text-secondary space-y-1 text-sm">
                    <span className={`badge ${latest.passed ? 'alert-success' : 'alert-danger'}`}>
                      {latest.passed ? 'Passed' : 'Not passed'}
                    </span>
                    <p>
                      Last result: {latest.score ?? 0}%
                      {latest.submitted_at ? ` on ${formatDate(latest.submitted_at, tz)}` : ''} ·{' '}
                      <Link className="underline" to={`/training/knowledge-tests/attempts/${latest.id}`}>
                        View
                      </Link>
                    </p>
                    <p>
                      {latest.credited
                        ? 'Requirement credit recorded.'
                        : (latest.credit_note ?? 'No requirement credit recorded.')}
                    </p>
                  </div>
                )}
                {!blocked && (
                  <div className="mt-auto pt-2">
                    <button
                      type="button"
                      className="btn-primary inline-flex items-center gap-2"
                      disabled={starting !== null}
                      onClick={() => (open && latest ? resume(latest.id) : setAsking(test))}
                    >
                      {starting === test.id ? (
                        <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                      ) : (
                        <Play className="h-4 w-4" aria-hidden="true" />
                      )}
                      {open ? 'Continue' : latest ? 'Take again' : 'Start'}
                    </button>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {asking && (
        <StartTestDialog
          test={asking}
          starting={starting !== null}
          onStart={() => void start(asking)}
          onClose={() => setAsking(null)}
        />
      )}
    </div>
  );
};

export default MyKnowledgeTestsPage;
