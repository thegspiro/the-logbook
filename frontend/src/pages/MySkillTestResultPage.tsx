/**
 * My Skill Test Result Page
 *
 * A member's read-only view of a skills test they were the candidate in.
 *
 * The examiner-facing ActiveSkillTestPage is gated on training.manage, so
 * before this page existed a candidate could only see how they did by looking
 * over the examiner's shoulder — the results lived on the examiner's device.
 * This renders the same scorecard from the candidate's own account, for both
 * official results and practice attempts.
 *
 * Practice attempts are the member's to clear: they were never recorded, so
 * this page offers a delete. Official results are never deletable here — an
 * evaluation record is withdrawn by an officer voiding it, which keeps the row.
 */

import React, { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { Calendar, ClipboardCheck, FileText, Printer, Timer, Trash2, User } from 'lucide-react';
import toast from 'react-hot-toast';

import { useSkillsTestingStore } from '../stores/skillsTestingStore';
import { ReadOnlySectionView } from './ActiveSkillTestPage';
import { ScoreBreakdownPanel } from '../components/training/ScoreBreakdownPanel';
import { ResultVerdictBanner } from '../components/training/ResultVerdictBanner';
import { hydrateTemplateSections } from '../utils/skillTemplateSections';
import { findSectionResult } from '../utils/skillResultMatch';
import { formatDateTime } from '../utils/dateFormatting';
import { useTimezone } from '../hooks/useTimezone';
import { useAuthStore } from '../stores/authStore';
import { ConfirmDialog } from '../components/ux/ConfirmDialog';
import { SkeletonPage } from '../components/ux/Skeleton';
import { TrainingPageHeader } from '../components/training/TrainingPageHeader';
import { EmptyState } from '../components/ux/EmptyState';
import { LoadFailedNotice } from '../components/training/LoadFailedNotice';
import { attributionName } from '../utils/memberName';

export const MySkillTestResultPage: React.FC = () => {
  const navigate = useNavigate();
  const tz = useTimezone();
  const { testId } = useParams<{ testId: string }>();
  const { user } = useAuthStore();
  const {
    currentTest,
    testLoading,
    error: loadError,
    loadTest,
    clearCurrentTest,
    discardPracticeTest,
  } = useSkillsTestingStore();

  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);

  useEffect(() => {
    if (testId) {
      void loadTest(testId);
    }
    return () => clearCurrentTest();
  }, [testId, loadTest, clearCurrentTest]);

  const handleDeletePractice = useCallback(async () => {
    if (!currentTest) return;
    setDeleting(true);
    try {
      await discardPracticeTest(currentTest.id);
      toast.success('Practice attempt deleted');
      void navigate('/training/my-training');
    } catch {
      toast.error('Failed to delete practice attempt');
    } finally {
      setDeleting(false);
      setConfirmingDelete(false);
    }
  }, [currentTest, discardPracticeTest, navigate]);

  if (testLoading || !currentTest) {
    // The loaded page's header, titled for the record it does not have yet. A
    // URL-generated trail here read "Training › My Skill Tests › T1": a list
    // that is not a page, and the test's raw id.
    return (
      <div className="mx-auto max-w-7xl space-y-4 px-4 py-8 sm:px-6 lg:px-8">
        <TrainingPageHeader icon={ClipboardCheck} title="Skills test result" section="/training/my-training" />
        {testLoading ? (
          <SkeletonPage />
        ) : loadError ? (
          // The read failed — a dropped connection as often as a refusal — so
          // the server's own reason is shown, not a claim that the result does
          // not exist.
          <div className="mx-auto max-w-2xl space-y-4 px-4 py-8">
            <LoadFailedNotice
              message={loadError}
              onRetry={() => {
                if (testId) void loadTest(testId);
              }}
            />
            <Link
              to="/training/my-training"
              className="btn-secondary inline-flex items-center justify-center text-center"
            >
              Back to My Training
            </Link>
          </div>
        ) : (
          <EmptyState
            icon={ClipboardCheck}
            title="Result not available"
            description="This skills test either doesn't exist or isn't one of yours."
            actions={[{ label: 'Back to My Training', onClick: () => void navigate('/training/my-training') }]}
          />
        )}
      </div>
    );
  }

  const templateSections = hydrateTemplateSections(
    currentTest.template_sections as Record<string, unknown>[] | undefined
  );
  const isPractice = currentTest.is_practice;
  const isVoided = currentTest.status === 'voided';
  const isPending = !!currentTest.pending_validation;
  // A pending test carries no outcome to render — the API withholds the score
  // and reports the result as incomplete, so showing the verdict panel would
  // read as a failure the officer has not actually recorded.
  // The same is true of a test voided before an officer accepted it: the API
  // says it was voided and withholds how it went.
  const voidedUnaccepted = isVoided && !currentTest.validated_at;
  const isComplete = (currentTest.status === 'completed' && !isPending) || (isVoided && !voidedUnaccepted);
  // The candidate may clear their own practice attempts. An official result is
  // an evaluation record — withdrawing one is an officer's void, never a delete.
  const canDelete = isPractice && currentTest.candidate_id === user?.id;

  return (
    <div className="mx-auto max-w-7xl space-y-4 px-4 py-8 sm:px-6 lg:px-8">
      {/* A member's own result is part of My Training, which is where they
          reach it from; the URL does not sit under that section. */}
      <TrainingPageHeader
        icon={ClipboardCheck}
        title={currentTest.template_name}
        subtitle={isPractice ? 'Practice attempt' : 'Official skills test'}
        section="/training/my-training"
        actions={
          /* Offered only once there is an outcome to print. A result still
             awaiting sign-off has none — the API withholds it — and the print
             page refuses one anyway, so surfacing the button would promise
             something it cannot deliver. */
          isComplete ? (
            <button
              onClick={() =>
                window.open(
                  `/training/skills-testing/print/scorecard?id=${encodeURIComponent(currentTest.id)}`,
                  '_blank',
                  'noopener'
                )
              }
              className="btn-icon border-theme-surface-border text-theme-text-primary hover:bg-theme-surface-hover flex items-center gap-2 rounded-lg border px-3 text-sm"
            >
              <Printer className="h-4 w-4" aria-hidden="true" />
              Print
            </button>
          ) : undefined
        }
      />

      {isPractice && (
        <div className="alert-info">
          <p className="text-sm font-medium">
            Practice attempt — not recorded against you and not part of your official training history. Kept for your
            review, and deleted automatically after a year.
          </p>
        </div>
      )}

      {isVoided && (
        <div className="alert-warning">
          <p className="text-sm font-medium">
            {voidedUnaccepted
              ? 'Voided. A training officer did not accept this test, so it counts toward nothing.'
              : 'This result was voided and no longer counts.'}
          </p>
          {voidedUnaccepted && <p className="mt-1 text-sm">Ask a training officer whether you should test again.</p>}
          {currentTest.void_reason && <p className="mt-1 text-sm">Reason: {currentTest.void_reason}</p>}
          {currentTest.voided_by_name && currentTest.voided_at && (
            <p className="mt-1 text-xs">
              Voided by {currentTest.voided_by_name} on {formatDateTime(currentTest.voided_at, tz)}
            </p>
          )}
        </div>
      )}

      {isComplete ? (
        <ResultVerdictBanner
          result={currentTest.result}
          breakdown={currentTest.score_breakdown}
          overallScore={currentTest.overall_score}
          isVoided={isVoided}
        />
      ) : voidedUnaccepted ? null : isPending ? (
        <div className="alert-purple">
          <p className="text-sm font-medium">Awaiting validation</p>
          <p className="mt-1 text-sm">
            {attributionName(currentTest.examiner_name, currentTest.examiner_id)} has finished scoring this evaluation.
            A training officer reviews it before the result counts — you&apos;ll see the outcome here once they do.
          </p>
        </div>
      ) : (
        <div className="alert-info">
          <p className="text-sm font-medium">
            This test is still in progress. Results appear once your examiner finishes scoring it.
          </p>
        </div>
      )}

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div className="card">
          <div className="mb-1 flex items-center gap-1.5">
            <User className="text-theme-text-muted h-3 w-3" />
            <p className="text-theme-text-muted text-xs">Candidate</p>
          </div>
          <p className="text-theme-text-primary text-sm font-medium">{currentTest.candidate_name}</p>
        </div>
        <div className="card">
          <div className="mb-1 flex items-center gap-1.5">
            <ClipboardCheck className="text-theme-text-muted h-3 w-3" />
            <p className="text-theme-text-muted text-xs">Examiner</p>
          </div>
          <p className="text-theme-text-primary text-sm font-medium">
            {attributionName(currentTest.examiner_name, currentTest.examiner_id)}
          </p>
        </div>
        {currentTest.elapsed_seconds != null && (
          <div className="card">
            <div className="mb-1 flex items-center gap-1.5">
              <Timer className="text-theme-text-muted h-3 w-3" />
              <p className="text-theme-text-muted text-xs">Total time</p>
            </div>
            <p className="text-theme-text-primary font-mono text-sm font-medium">
              {Math.floor(currentTest.elapsed_seconds / 60)}:{String(currentTest.elapsed_seconds % 60).padStart(2, '0')}
            </p>
            {/* A resumed evaluation's clock carried on from the last save
                rather than running continuously, so the figure is marked as
                approximate instead of shown as an ordinary stopwatch reading —
                the same marking the printed scorecard carries. */}
            {currentTest.timing_verified === false && (
              <p className="mt-1 text-xs font-medium text-amber-700 dark:text-amber-400">
                Not verified — the evaluation was resumed after an interruption, so this time is approximate.
              </p>
            )}
          </div>
        )}
        {currentTest.completed_at && (
          <div className="card">
            <div className="mb-1 flex items-center gap-1.5">
              <Calendar className="text-theme-text-muted h-3 w-3" />
              <p className="text-theme-text-muted text-xs">Completed</p>
            </div>
            <p className="text-theme-text-primary text-sm font-medium">
              {formatDateTime(currentTest.completed_at, tz)}
            </p>
          </div>
        )}
      </div>

      {/* A member reading their own result is the person most owed an
          explanation of where the number came from — and the least able to ask
          the examiner about it after the fact. */}
      {currentTest.score_breakdown && (
        <ScoreBreakdownPanel breakdown={currentTest.score_breakdown} showStatements={false} />
      )}

      <div className="space-y-4">
        {templateSections.map((section) => (
          <ReadOnlySectionView
            key={section.id}
            section={section}
            sectionResult={findSectionResult(currentTest.section_results, section)}
            breakdownSection={currentTest.score_breakdown?.sections.find((s) => s.section_id === section.id)}
            scorePassFailCriteria={currentTest.template_score_pass_fail_criteria}
            showStatements={false}
          />
        ))}
      </div>

      {currentTest.notes && (
        <div className="card">
          <p className="text-theme-text-muted mb-2 flex items-center gap-1.5 text-xs font-medium">
            <FileText className="h-3 w-3" />
            Examiner notes
          </p>
          <p className="text-theme-text-primary text-sm whitespace-pre-wrap">{currentTest.notes}</p>
        </div>
      )}

      {canDelete && (
        <div className="pt-2">
          <button
            onClick={() => setConfirmingDelete(true)}
            className="bg-theme-surface border-theme-surface-border text-theme-text-muted mobile-touch-target flex items-center justify-center gap-2 rounded-xl border-2 px-4 py-3 font-medium transition-colors hover:border-red-500 hover:text-red-600"
          >
            <Trash2 className="h-4 w-4" />
            Delete this practice attempt
          </button>
        </div>
      )}

      <ConfirmDialog
        isOpen={confirmingDelete}
        title="Delete practice attempt?"
        message="This permanently deletes the attempt and its notes. It was never part of your official record, so nothing else changes."
        confirmLabel="Delete"
        variant="danger"
        loading={deleting}
        onConfirm={() => void handleDeletePractice()}
        onClose={() => setConfirmingDelete(false)}
      />
    </div>
  );
};

export default MySkillTestResultPage;
