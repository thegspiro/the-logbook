/**
 * Skills Testing Page (Member-Facing)
 *
 * Shows published skill evaluation templates so regular members can
 * browse available tests and view their own test history/results.
 * Training officers also see this page but manage templates via the
 * Training Admin Hub (/training/admin?page=skills-testing).
 */

import React, { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router';
import { ClipboardCheck, Search, FileText, Layers, CheckCircle2, XCircle, Clock, ChevronRight } from 'lucide-react';
import { useSkillsTestingStore } from '../stores/skillsTestingStore';
import { useAuthStore } from '../stores/authStore';
import { formatDate } from '../utils/dateFormatting';
import { useTimezone } from '../hooks/useTimezone';
import type { SkillTemplateListItem, SkillTestListItem } from '../types/skillsTesting';
import { Pagination } from '../components/ux';
import { TrainingPageHeader } from '../components/training/TrainingPageHeader';
import { DEFAULT_PAGE_SIZE } from '../constants/config';
import { attributionName } from '../utils/memberName';
import { formatScore } from '../utils/skillScoreFormat';
import { memberTestStanding, skillTestStatusLabel } from '../utils/skillTestStatus';
import { LoadFailedNotice } from '../components/training/LoadFailedNotice';

// ── Sub-components ─────────────────────────────────────────────

const ResultBadge: React.FC<{ result: string }> = ({ result }) => {
  const styles: Record<string, string> = {
    pass: 'bg-green-500/10 text-green-800 dark:bg-green-500/20 dark:text-green-400',
    fail: 'bg-red-500/10 text-red-700 dark:bg-red-500/20 dark:text-red-400',
    incomplete: 'bg-theme-surface-secondary text-theme-text-primary',
    in_progress: 'bg-blue-500/10 text-blue-700 dark:bg-blue-500/20 dark:text-blue-400',
    completed: 'bg-green-500/10 text-green-800 dark:bg-green-500/20 dark:text-green-400',
  };

  return (
    <span
      role="status"
      aria-live="polite"
      className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium ${styles[result] ?? styles['incomplete']}`}
    >
      {skillTestStatusLabel(result)}
    </span>
  );
};

const TemplateCard: React.FC<{
  template: SkillTemplateListItem;
  onClick: () => void;
}> = ({ template, onClick }) => (
  <button
    onClick={onClick}
    className="card group w-full p-5 text-left transition-all hover:border-red-500/50 hover:shadow-xs"
  >
    <div className="flex items-start justify-between">
      <div className="min-w-0 flex-1">
        <h2 className="text-theme-text-primary text-base font-semibold transition-colors group-hover:text-red-600">
          {template.name}
        </h2>
        {template.description && (
          <p className="text-theme-text-muted mt-1 line-clamp-2 text-sm">{template.description}</p>
        )}
        <div className="text-theme-text-muted mt-3 flex flex-wrap items-center gap-3 text-xs">
          {template.category && (
            <span className="inline-flex items-center gap-1">
              <FileText className="h-3 w-3" aria-hidden="true" />
              {template.category}
            </span>
          )}
          <span className="inline-flex items-center gap-1">
            <Layers className="h-3 w-3" aria-hidden="true" />
            {template.section_count} section{template.section_count !== 1 ? 's' : ''}
          </span>
          <span>{template.criteria_count} criteria</span>
        </div>
      </div>
      <ChevronRight className="text-theme-text-muted mt-1 h-5 w-5 shrink-0 transition-colors group-hover:text-red-500" />
    </div>
  </button>
);

// A filed or voided result opens the member's own result page, which applies
// the template's disclosure and release settings. The scorecard route is the
// examiner's: it showed a candidate every mark and note before an officer had
// released them. A test still being run resumes where it is.
const myTestPath = (test: SkillTestListItem): string =>
  test.status === 'completed' || test.status === 'voided'
    ? `/training/my-skill-tests/${test.id}`
    : `/training/skills-testing/test/${test.id}`;

const TestHistoryCard: React.FC<{
  test: SkillTestListItem;
  onClick: () => void;
}> = ({ test, onClick }) => {
  const tz = useTimezone();
  return (
    <button onClick={onClick} className="card w-full p-4 text-left hover:border-red-500/50">
      <div className="flex items-center justify-between">
        <div className="min-w-0 flex-1">
          <div className="mb-1 flex flex-wrap items-center gap-2">
            <p className="text-theme-text-primary truncate font-medium">{test.template_name}</p>
            <ResultBadge result={test.status} />
            {/* The score is withheld server-side until an officer signs the
                result off, so the badge explains the blank rather than leaving
                the member to wonder whether they failed. */}
            {test.pending_validation ? (
              <span
                role="status"
                className="inline-flex items-center rounded-full bg-purple-500/10 px-2.5 py-0.5 text-xs font-medium text-purple-700 dark:bg-purple-500/20 dark:text-purple-400"
              >
                Awaiting validation
              </span>
            ) : (
              test.result !== 'incomplete' && <ResultBadge result={test.result} />
            )}
          </div>
          <p className="text-theme-text-muted text-sm">
            Examiner: {attributionName(test.examiner_name, test.examiner_id)}
            {test.completed_at && <> &middot; {formatDate(test.completed_at, tz)}</>}
          </p>
        </div>
        <div className="ml-4 shrink-0 text-right">
          {test.pending_validation ? (
            <span className="text-theme-text-muted flex items-center gap-1 text-sm">
              <Clock className="h-4 w-4" />
              {memberTestStanding(test)}
            </span>
          ) : test.status === 'completed' && test.overall_score != null ? (
            <div className="flex items-center gap-1.5">
              {test.result === 'pass' ? (
                <CheckCircle2 className="h-5 w-5 text-green-500" />
              ) : test.result === 'fail' ? (
                <XCircle className="h-5 w-5 text-red-500" />
              ) : null}
              <p
                className={`text-lg font-bold ${test.result === 'pass' ? 'text-green-700 dark:text-green-600' : test.result === 'fail' ? 'text-red-600' : 'text-theme-text-primary'}`}
              >
                {formatScore(test.overall_score)}
              </p>
            </div>
          ) : (
            <span className="text-theme-text-muted flex items-center gap-1 text-sm">
              {(test.status === 'draft' || test.status === 'in_progress') && <Clock className="h-4 w-4" />}
              {memberTestStanding(test)}
            </span>
          )}
        </div>
      </div>
    </button>
  );
};

// ── Main Page Component ────────────────────────────────────────

type TabType = 'available' | 'history';

export const SkillsTestingPage: React.FC = () => {
  const navigate = useNavigate();
  const { user } = useAuthStore();
  const {
    templates,
    templatesLoading,
    templatesError,
    loadTemplates,
    tests,
    testsTotal,
    testsLoading,
    testsError,
    loadTests,
  } = useSkillsTestingStore();

  const [activeTab, setActiveTab] = useState<TabType>('available');
  const [searchQuery, setSearchQuery] = useState('');
  // History is paged by the server, so its search runs there too — a filter in
  // the browser would only ever search the page on screen.
  const [historySearch, setHistorySearch] = useState('');
  const [historyPage, setHistoryPage] = useState(1);

  // Only published templates for regular users.
  const reloadTemplates = useCallback(() => loadTemplates({ status: 'published' }), [loadTemplates]);

  useEffect(() => {
    void reloadTemplates();
  }, [reloadTemplates]);

  useEffect(() => {
    const t = setTimeout(() => {
      setHistorySearch(activeTab === 'history' ? searchQuery.trim() : '');
      setHistoryPage(1);
    }, 300);
    return () => clearTimeout(t);
  }, [searchQuery, activeTab]);

  const userId = user?.id;
  const reloadHistory = useCallback(async () => {
    // The current user's own test history.
    if (!userId) return;
    await loadTests({
      candidate_id: userId,
      limit: DEFAULT_PAGE_SIZE,
      offset: (historyPage - 1) * DEFAULT_PAGE_SIZE,
      ...(historySearch ? { search: historySearch } : {}),
    });
  }, [loadTests, userId, historyPage, historySearch]);

  useEffect(() => {
    void reloadHistory();
  }, [reloadHistory]);

  const filteredTemplates = templates.filter(
    (t) =>
      t.name.toLowerCase().includes(searchQuery.toLowerCase()) ||
      (t.category ?? '').toLowerCase().includes(searchQuery.toLowerCase())
  );

  return (
    <div data-page-main className="mx-auto max-w-7xl px-4 py-8 sm:px-6 lg:px-8">
      <TrainingPageHeader
        icon={ClipboardCheck}
        title="Skills Testing"
        subtitle="Start a skills test or review your results"
      />
      {/* The lists keep their reading width under the full-width strip. */}
      <div className="mx-auto max-w-4xl">
        {/* Tab Navigation */}
        <div className="border-theme-surface-border mb-6 border-b">
          <nav className="hscroll flex gap-6" aria-label="Skills Testing Tabs">
            <button
              onClick={() => {
                setActiveTab('available');
                setSearchQuery('');
              }}
              className={`touch:min-h-11 border-b-2 py-3 text-sm font-medium transition-colors ${
                activeTab === 'available'
                  ? 'border-red-600 text-red-600'
                  : 'text-theme-text-muted hover:text-theme-text-primary border-transparent'
              }`}
            >
              <div className="flex items-center gap-2">
                <FileText className="h-4 w-4" />
                Available Tests
              </div>
            </button>
            <button
              onClick={() => {
                setActiveTab('history');
                setSearchQuery('');
              }}
              className={`touch:min-h-11 border-b-2 py-3 text-sm font-medium transition-colors ${
                activeTab === 'history'
                  ? 'border-red-600 text-red-600'
                  : 'text-theme-text-muted hover:text-theme-text-primary border-transparent'
              }`}
            >
              <div className="flex items-center gap-2">
                <ClipboardCheck className="h-4 w-4" />
                My Results
              </div>
            </button>
          </nav>
        </div>

        {/* Search */}
        <div className="relative mb-6">
          <Search
            className="text-theme-text-muted absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2"
            aria-hidden="true"
          />
          <input
            type="search"
            // The placeholder vanishes as a member types, so the box is named on
            // its own (forms review F-8).
            aria-label={activeTab === 'available' ? 'Search available tests' : 'Search your results'}
            placeholder={activeTab === 'available' ? 'Search available tests...' : 'Search your results...'}
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="form-input placeholder:text-theme-text-muted pr-4 pl-10"
          />
        </div>

        {/* Available Tests Tab */}
        {activeTab === 'available' && (
          <>
            {templatesLoading ? (
              <div className="flex justify-center py-12" role="status" aria-live="polite">
                <div
                  className="h-8 w-8 animate-spin rounded-full border-t-2 border-b-2 border-red-500"
                  aria-hidden="true"
                />
                <span className="sr-only">Loading...</span>
              </div>
            ) : templatesError ? (
              <LoadFailedNotice message={templatesError} onRetry={() => void reloadTemplates()} />
            ) : filteredTemplates.length === 0 ? (
              <div className="card px-4 py-12 text-center">
                <ClipboardCheck className="text-theme-text-muted mx-auto mb-3 h-12 w-12" />
                <p className="text-theme-text-muted">
                  {searchQuery ? 'No tests match your search' : 'No tests are available yet'}
                </p>
                <p className="text-theme-text-muted mt-1 text-sm">
                  {searchQuery
                    ? 'Try a different name or category.'
                    : 'Tests appear here once a training officer publishes them.'}
                </p>
              </div>
            ) : (
              <div className="space-y-3">
                {filteredTemplates.map((template) => (
                  <TemplateCard
                    key={template.id}
                    template={template}
                    onClick={() =>
                      void navigate(
                        `/training/skills-testing/test/new?template=${encodeURIComponent(template.id)}&from=member`
                      )
                    }
                  />
                ))}
              </div>
            )}
          </>
        )}

        {/* My Results Tab */}
        {activeTab === 'history' && (
          <>
            {testsLoading ? (
              <div className="flex justify-center py-12" role="status" aria-live="polite">
                <div
                  className="h-8 w-8 animate-spin rounded-full border-t-2 border-b-2 border-red-500"
                  aria-hidden="true"
                />
                <span className="sr-only">Loading...</span>
              </div>
            ) : testsError ? (
              // Not "You haven't taken any tests yet": nothing says they haven't.
              <LoadFailedNotice message={testsError} onRetry={() => void reloadHistory()} />
            ) : tests.length === 0 && (testsTotal === 0 || historyPage === 1) ? (
              <div className="card px-4 py-12 text-center">
                <ClipboardCheck className="text-theme-text-muted mx-auto mb-3 h-12 w-12" />
                <p className="text-theme-text-muted">
                  {searchQuery ? 'No results match your search' : "You haven't taken any tests yet"}
                </p>
                <p className="text-theme-text-muted mt-1 text-sm">
                  {searchQuery ? 'Try a different test name.' : 'Start one from the Available Tests tab.'}
                </p>
              </div>
            ) : (
              <>
                <div className="space-y-3">
                  {tests.map((test) => (
                    <TestHistoryCard key={test.id} test={test} onClick={() => void navigate(myTestPath(test))} />
                  ))}
                </div>
                {(testsTotal > DEFAULT_PAGE_SIZE || historyPage > 1) && (
                  <Pagination
                    currentPage={historyPage}
                    totalItems={testsTotal}
                    pageSize={DEFAULT_PAGE_SIZE}
                    onPageChange={setHistoryPage}
                    className="mt-4"
                  />
                )}
              </>
            )}
          </>
        )}
      </div>
    </div>
  );
};

export default SkillsTestingPage;
