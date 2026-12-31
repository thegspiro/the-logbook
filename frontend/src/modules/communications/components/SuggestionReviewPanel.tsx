/**
 * The reviewers' queue: suggestions in boxes the member reviews, plus any
 * single suggestion forwarded to them. The backend decides both — this
 * screen does not filter anything itself.
 */

import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import toast from 'react-hot-toast';
import { ChevronRight, Forward, Inbox, Lightbulb, Loader2, MessageSquare, Paperclip, X } from 'lucide-react';
import { EmptyState } from '../../../components/ux';
import { LoadFailedNotice } from '../../../components/training/LoadFailedNotice';
import {
  SUGGESTION_DISPOSITION_COLORS,
  SUGGESTION_DISPOSITION_LABELS,
  SuggestionDisposition,
} from '../../../constants/suggestions';
import { useConfirm } from '../../../contexts/ConfirmContext';
import { useTimezone } from '../../../hooks/useTimezone';
import { formatDateTime } from '../../../utils/dateFormatting';
import { getErrorMessage } from '../../../utils/errorHandling';
import { blankToNull } from '../../../utils/formValues';
import { useScrollDetailIntoView } from '../hooks/useScrollDetailIntoView';
import { suggestionsService } from '../services/suggestionsService';
import type {
  ReviewFilter,
  ReviewSuggestionDetail,
  ReviewSuggestionSummary,
  SuggestionBoxPublic,
} from '../types/suggestions';
import { formatSuggestionTime } from '../utils/suggestionTime';
import IntakeAnswersList from './IntakeAnswersList';
import SuggestionAttachments from './SuggestionAttachments';
import SuggestionForwardModal from './SuggestionForwardModal';
import SuggestionPublishModal from './SuggestionPublishModal';
import SuggestionThread from './SuggestionThread';
import SuggestionTimeline from './SuggestionTimeline';

const PAGE_SIZE = 25;
const DISPOSITIONS = Object.values(SuggestionDisposition);
const OPEN_DISPOSITIONS: ReadonlySet<SuggestionDisposition> = new Set([
  SuggestionDisposition.NEW,
  SuggestionDisposition.UNDER_REVIEW,
]);

interface SuggestionReviewPanelProps {
  boxes: SuggestionBoxPublic[];
  selectedId: string;
  onSelect: (id: string) => void;
  /** Called after a disposition changes, so the parent can refresh its open count. */
  onReviewed?: (() => void) | undefined;
}

interface ReviewDetailProps {
  detail: ReviewSuggestionDetail;
  onChange: (detail: ReviewSuggestionDetail) => void;
}

const ReviewDetail: React.FC<ReviewDetailProps> = ({ detail, onChange }) => {
  const tz = useTimezone();
  const [disposition, setDisposition] = useState<SuggestionDisposition>(detail.disposition);
  const [note, setNote] = useState(detail.internalNote ?? '');
  const [response, setResponse] = useState('');
  const [isSaving, setIsSaving] = useState(false);
  const [isForwarding, setIsForwarding] = useState(false);
  const [isPublishing, setIsPublishing] = useState(false);
  const { confirm } = useConfirm();

  // Before the browser takes input again: run any later, this would put the
  // saved note back over one the reviewer had already begun to change.
  useLayoutEffect(() => {
    setDisposition(detail.disposition);
    setNote(detail.internalNote ?? '');
  }, [detail.id, detail.disposition, detail.internalNote]);

  // A response typed for one submission must not be filed against the next.
  useEffect(() => {
    setResponse('');
  }, [detail.id]);

  // Someone can read a response only in a follow-up box, and only if the
  // submitter can come back to it: named, or anonymous holding a key.
  const submitterSeesResponses = detail.followUpEnabled && detail.canFollowUp;

  const loadAttachment = useCallback(
    (attachmentId: string) => suggestionsService.getReviewAttachment(detail.id, attachmentId),
    [detail.id]
  );

  const save = async () => {
    setIsSaving(true);
    try {
      // Only what the reviewer changed is sent: another reviewer may have
      // saved since this was opened, and sending back an untouched field would
      // undo their change and notify the submitter of it. An emptied note is a
      // change, sent as null to clear it. A response is a new step rather than a stored field, so a blank one is
      // simply not sent.
      onChange(
        await suggestionsService.updateDisposition(detail.id, {
          ...(disposition !== detail.disposition ? { disposition } : {}),
          ...(blankToNull(note) !== blankToNull(detail.internalNote) ? { internalNote: blankToNull(note) } : {}),
          publicResponse: (submitterSeesResponses && response.trim()) || undefined,
        })
      );
      setResponse('');
      toast.success('Saved');
    } catch (err: unknown) {
      toast.error(getErrorMessage(err, 'Unable to save.'));
    } finally {
      setIsSaving(false);
    }
  };

  const withdraw = async (forwardId: string, name: string) => {
    const ok = await confirm({
      title: 'Withdraw forward?',
      message: `${name} will no longer be able to open this suggestion.`,
      confirmLabel: 'Withdraw',
      cancelLabel: 'Keep it',
    });
    if (!ok) return;
    try {
      onChange(await suggestionsService.withdrawForward(detail.id, forwardId));
      toast.success('Forward withdrawn');
    } catch (err: unknown) {
      toast.error(getErrorMessage(err, 'Unable to withdraw the forward.'));
    }
  };

  const unpublish = async () => {
    const ok = await confirm({
      title: 'Take off the idea board?',
      message:
        'Members will no longer see this idea or be able to vote on it. Its votes are kept if you publish it again.',
      confirmLabel: 'Take it off',
      cancelLabel: 'Keep it published',
    });
    if (!ok) return;
    try {
      onChange(await suggestionsService.unpublish(detail.id));
      toast.success('Taken off the idea board');
    } catch (err: unknown) {
      toast.error(getErrorMessage(err, 'Unable to take it off the board.'));
    }
  };

  const reply = async (body: string) => {
    try {
      onChange(await suggestionsService.replyAsReviewer(detail.id, body));
    } catch (err: unknown) {
      toast.error(getErrorMessage(err, 'Unable to send your reply.'));
      throw err;
    }
  };

  return (
    <article className="card space-y-4 p-4 sm:p-6">
      <header className="space-y-1">
        <h2 className="text-theme-text-primary text-lg font-semibold">{detail.title}</h2>
        <p className="text-theme-text-muted text-xs">
          {detail.boxName} · {detail.isAnonymous ? 'Anonymous' : (detail.submitterName ?? 'Former member')} ·{' '}
          {formatSuggestionTime(detail.createdAt, detail.timestampPrecision, tz)}
        </p>
        {detail.routedFromBoxName && (
          <p className="text-theme-text-secondary text-xs">
            Sent here from {detail.routedFromBoxName} by the submitter&apos;s answers.
          </p>
        )}
      </header>
      <IntakeAnswersList answers={detail.intakeAnswers} />
      <p className="text-theme-text-primary text-sm whitespace-pre-wrap">{detail.details}</p>
      <SuggestionAttachments attachments={detail.attachments} load={loadAttachment} />

      <section className="border-theme-surface-border space-y-3 border-t pt-4" aria-label="Disposition">
        <div>
          <label htmlFor="suggestion-disposition" className="form-label">
            Disposition
          </label>
          <select
            id="suggestion-disposition"
            className="form-input"
            value={disposition}
            onChange={(e) => setDisposition(e.target.value as SuggestionDisposition)}
          >
            {DISPOSITIONS.map((value) => (
              <option key={value} value={value}>
                {SUGGESTION_DISPOSITION_LABELS[value] ?? value}
              </option>
            ))}
          </select>
          {detail.followUpEnabled && !detail.isAnonymous && (
            <p className="text-theme-text-muted mt-1 text-xs">
              The submitter is notified when the disposition changes or you add a response.
            </p>
          )}
        </div>
        {submitterSeesResponses && (
          <div>
            <label htmlFor="suggestion-response" className="form-label">
              Response to the submitter{' '}
              <span className="text-theme-text-muted font-normal">
                {detail.publishedAt
                  ? '(shown on their status history and, while published, on the idea board)'
                  : '(shown on their status history)'}
              </span>
            </label>
            <textarea
              id="suggestion-response"
              className="form-input"
              rows={3}
              maxLength={2000}
              value={response}
              onChange={(e) => setResponse(e.target.value)}
              placeholder="Optional. Explain the decision or what happens next."
            />
          </div>
        )}
        <div>
          <label htmlFor="suggestion-note" className="form-label">
            Internal note <span className="text-theme-text-muted font-normal">(reviewers only)</span>
          </label>
          <textarea
            id="suggestion-note"
            className="form-input"
            rows={3}
            maxLength={10000}
            value={note}
            onChange={(e) => setNote(e.target.value)}
          />
        </div>
        {detail.dispositionUpdatedByName && detail.dispositionUpdatedAt && (
          <p className="text-theme-text-muted text-xs">
            Last set by {detail.dispositionUpdatedByName} · {formatDateTime(detail.dispositionUpdatedAt, tz)}
          </p>
        )}
        <button
          type="button"
          className="btn-primary inline-flex items-center gap-2 px-4 py-2 disabled:opacity-60"
          disabled={isSaving}
          onClick={() => void save()}
        >
          {isSaving && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
          Save
        </button>
      </section>

      <div className="border-theme-surface-border border-t pt-4">
        <SuggestionTimeline entries={detail.timeline} />
      </div>

      {detail.boardEnabled && (
        <section className="border-theme-surface-border space-y-2 border-t pt-4" aria-label="Idea board">
          <h3 className="text-theme-text-secondary flex items-center gap-2 text-sm font-medium">
            <Lightbulb className="h-4 w-4" aria-hidden="true" />
            Idea board
          </h3>
          {detail.publishedAt ? (
            <div className="space-y-1">
              <p className="text-theme-text-primary text-sm">
                Published as <strong>{detail.publishedTitle}</strong> · {detail.voteCount}{' '}
                {detail.voteCount === 1 ? 'vote' : 'votes'}
              </p>
              {detail.publishedSummary && (
                <p className="text-theme-text-secondary text-sm whitespace-pre-wrap">{detail.publishedSummary}</p>
              )}
            </div>
          ) : (
            <p className="text-theme-text-muted text-sm">Not on the idea board. Members see only what you publish.</p>
          )}
          {detail.canPublish ? (
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                className="btn-secondary inline-flex items-center gap-2 px-3 py-1.5 text-sm"
                onClick={() => setIsPublishing(true)}
              >
                {detail.publishedAt ? 'Edit published copy' : 'Publish to the board'}
              </button>
              {detail.publishedAt && (
                <button
                  type="button"
                  className="mobile-touch-target border-theme-surface-border text-theme-text-primary hover:bg-theme-surface-secondary rounded-md border px-3 py-1.5 text-sm"
                  onClick={() => void unpublish()}
                >
                  Take off the board
                </button>
              )}
            </div>
          ) : (
            <p className="text-theme-text-muted text-xs">Only the box&apos;s reviewers can publish it.</p>
          )}
        </section>
      )}

      <section className="border-theme-surface-border space-y-2 border-t pt-4" aria-label="Forwarded to">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-theme-text-secondary text-sm font-medium">Forwarded to</h3>
          {detail.canForward && (
            <button
              type="button"
              className="btn-secondary inline-flex items-center gap-1 px-3 py-1.5 text-sm"
              onClick={() => setIsForwarding(true)}
            >
              <Forward className="h-4 w-4" aria-hidden="true" />
              Forward
            </button>
          )}
        </div>
        {detail.viaForward && (
          <p className="text-theme-text-muted text-xs">
            This suggestion was forwarded to you. You can review it, but only the box&apos;s reviewers can forward it.
          </p>
        )}
        {detail.forwards.length === 0 ? (
          <p className="text-theme-text-muted text-sm">Not forwarded.</p>
        ) : (
          <ul className="space-y-1">
            {detail.forwards.map((forward) => (
              <li key={forward.id} className="flex items-center justify-between gap-2 text-sm">
                <span className="text-theme-text-primary">
                  {forward.name}
                  <span className="text-theme-text-muted text-xs">
                    {forward.kind === 'position' ? ' (position)' : ''}
                    {forward.forwardedByName ? ` · by ${forward.forwardedByName}` : ''}
                  </span>
                </span>
                {detail.canForward && (
                  <button
                    type="button"
                    className="btn-icon text-theme-text-muted"
                    aria-label={`Withdraw forward to ${forward.name}`}
                    onClick={() => void withdraw(forward.id, forward.name)}
                  >
                    <X className="h-4 w-4" aria-hidden="true" />
                  </button>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>

      {detail.followUpEnabled ? (
        <div className="border-theme-surface-border border-t pt-4">
          <SuggestionThread
            messages={detail.messages}
            onReply={detail.canFollowUp ? reply : undefined}
            anonymousLabel="Anonymous submitter"
          />
          {!detail.canFollowUp && (
            <p className="text-theme-text-muted mt-2 text-xs">
              This anonymous submission arrived before follow-up was turned on, so its author has no key to read a
              reply.
            </p>
          )}
        </div>
      ) : (
        <p className="text-theme-text-muted text-sm">This box is one-way: submitters do not see replies or status.</p>
      )}
      {isPublishing && (
        <SuggestionPublishModal
          detail={detail}
          onClose={() => setIsPublishing(false)}
          onPublished={(updated) => {
            setIsPublishing(false);
            onChange(updated);
          }}
        />
      )}
      {isForwarding && (
        <SuggestionForwardModal
          detail={detail}
          onClose={() => setIsForwarding(false)}
          onForwarded={(updated) => {
            setIsForwarding(false);
            onChange(updated);
          }}
        />
      )}
    </article>
  );
};

const SuggestionReviewPanel: React.FC<SuggestionReviewPanelProps> = ({ boxes, selectedId, onSelect, onReviewed }) => {
  const tz = useTimezone();
  const [boxId, setBoxId] = useState('');
  const [filter, setFilter] = useState<ReviewFilter>('open');
  const [items, setItems] = useState<ReviewSuggestionSummary[]>([]);
  const [total, setTotal] = useState(0);
  const [isLoading, setIsLoading] = useState(true);
  const [isLoadingMore, setIsLoadingMore] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);
  const [detail, setDetail] = useState<ReviewSuggestionDetail | null>(null);
  const detailRef = useScrollDetailIntoView<HTMLDivElement>(detail?.id);
  // A save, forward or publish can answer after the reviewer has opened
  // another submission; its result belongs to the one it was made on, and
  // showing it under the new selection would send the next save there.
  const selectedIdRef = useRef(selectedId);
  useEffect(() => {
    selectedIdRef.current = selectedId;
  }, [selectedId]);
  // Bumped by every first-page load, so neither an older filter's answer nor
  // a "load more" begun under it can land on the current list.
  const listRequestRef = useRef(0);

  const load = useCallback(async () => {
    const requestId = ++listRequestRef.current;
    setIsLoading(true);
    setLoadFailed(false);
    try {
      const page = await suggestionsService.listForReview({ boxId, disposition: filter, skip: 0, limit: PAGE_SIZE });
      if (requestId !== listRequestRef.current) return;
      setItems(page.items);
      setTotal(page.total);
    } catch {
      if (requestId !== listRequestRef.current) return;
      setLoadFailed(true);
    } finally {
      if (requestId === listRequestRef.current) setIsLoading(false);
    }
  }, [boxId, filter]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    // Cleared up front so a failed load cannot leave the previous submission
    // on screen under the new selection.
    setDetail(null);
    if (!selectedId) return;
    let cancelled = false;
    suggestionsService
      .getForReview(selectedId)
      .then((data) => {
        if (!cancelled) setDetail(data);
      })
      .catch((err: unknown) => {
        if (!cancelled) toast.error(getErrorMessage(err, 'Unable to open that submission.'));
      });
    return () => {
      cancelled = true;
    };
  }, [selectedId]);

  const loadMore = async () => {
    const requestId = listRequestRef.current;
    setIsLoadingMore(true);
    try {
      const page = await suggestionsService.listForReview({
        boxId,
        disposition: filter,
        skip: items.length,
        limit: PAGE_SIZE,
      });
      if (requestId !== listRequestRef.current) return;
      // A submission whose status changed can shift the pages under the list.
      setItems((current) => {
        const shown = new Set(current.map((item) => item.id));
        return [...current, ...page.items.filter((item) => !shown.has(item.id))];
      });
      setTotal(page.total);
    } catch {
      if (requestId === listRequestRef.current) toast.error('Unable to load more submissions.');
    } finally {
      setIsLoadingMore(false);
    }
  };

  const handleChange = (updated: ReviewSuggestionDetail) => {
    const dispositionChanged = detail?.id === updated.id && detail.disposition !== updated.disposition;
    if (updated.id === selectedIdRef.current) setDetail(updated);
    // A submission that no longer matches the status filter leaves the list.
    // The detail stays on screen so the reviewer still sees what they saved.
    const matchesFilter =
      filter === '' ||
      (filter === 'open' ? OPEN_DISPOSITIONS.has(updated.disposition) : filter === updated.disposition);
    const leavesList = dispositionChanged && !matchesFilter;
    if (leavesList) {
      setItems((current) => current.filter((item) => item.id !== updated.id));
      setTotal((current) => Math.max(0, current - 1));
    } else {
      setItems((current) =>
        current.map((item) =>
          item.id === updated.id
            ? { ...item, disposition: updated.disposition, messageCount: updated.messages.length }
            : item
        )
      );
    }
    if (dispositionChanged) onReviewed?.();
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-3">
        <div>
          <label htmlFor="review-box" className="form-label">
            Box
          </label>
          <select id="review-box" className="form-input" value={boxId} onChange={(e) => setBoxId(e.target.value)}>
            <option value="">All my boxes</option>
            {boxes.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor="review-filter" className="form-label">
            Status
          </label>
          <select
            id="review-filter"
            className="form-input"
            value={filter}
            onChange={(e) => setFilter(e.target.value as ReviewFilter)}
          >
            <option value="open">Open (new or under review)</option>
            <option value="">All</option>
            {DISPOSITIONS.map((value) => (
              <option key={value} value={value}>
                {SUGGESTION_DISPOSITION_LABELS[value] ?? value}
              </option>
            ))}
          </select>
        </div>
      </div>

      <div className="grid gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
        <div>
          {isLoading ? (
            <p className="text-theme-text-muted text-sm">Loading…</p>
          ) : loadFailed ? (
            <LoadFailedNotice
              message="Unable to load submissions."
              onRetry={() => {
                void load();
              }}
            />
          ) : items.length === 0 ? (
            <EmptyState icon={Inbox} title="No submissions" description="No submissions match these filters." />
          ) : (
            <ul className="space-y-2" aria-label="Submissions">
              {items.map((item) => (
                <li key={item.id}>
                  <button
                    type="button"
                    onClick={() => onSelect(item.id)}
                    aria-current={item.id === selectedId ? 'true' : undefined}
                    className={`card touch:min-h-[44px] flex w-full items-center justify-between gap-3 p-4 text-left ${
                      item.id === selectedId ? 'border-l-theme-alert-info-icon border-l-4' : ''
                    }`}
                  >
                    {/* Status and counts sit under the title, not beside it: beside
                        it they squeezed the title to a word per line in the narrow
                        list column of a landscape tablet. */}
                    <span className="min-w-0 flex-1">
                      <span className="text-theme-text-primary block font-medium">{item.title}</span>
                      <span className="text-theme-text-muted block text-xs">
                        {item.boxName} · {item.isAnonymous ? 'Anonymous' : (item.submitterName ?? 'Former member')} ·{' '}
                        {formatSuggestionTime(item.createdAt, item.timestampPrecision, tz)}
                      </span>
                      <span className="mt-2 flex flex-wrap items-center gap-2">
                        {item.viaForward && (
                          <span className="badge bg-slate-200 text-slate-800 dark:bg-slate-700 dark:text-slate-100">
                            Forwarded to you
                          </span>
                        )}
                        <span className={`badge ${SUGGESTION_DISPOSITION_COLORS[item.disposition] ?? ''}`}>
                          {SUGGESTION_DISPOSITION_LABELS[item.disposition] ?? item.disposition}
                        </span>
                        {item.attachmentCount > 0 && (
                          <Paperclip className="text-theme-text-muted h-3.5 w-3.5" aria-label="Has screenshots" />
                        )}
                        {item.messageCount > 0 && (
                          <span className="text-theme-text-muted inline-flex items-center gap-1 text-xs">
                            <MessageSquare className="h-3.5 w-3.5" aria-hidden="true" />
                            {item.messageCount}
                          </span>
                        )}
                      </span>
                    </span>
                    <ChevronRight className="text-theme-text-muted h-4 w-4 shrink-0" aria-hidden="true" />
                  </button>
                </li>
              ))}
            </ul>
          )}
          {!isLoading && !loadFailed && items.length < total && (
            <button
              type="button"
              className="btn-secondary mt-3 inline-flex items-center gap-2 px-4 py-2 disabled:opacity-60"
              disabled={isLoadingMore}
              onClick={() => void loadMore()}
            >
              {isLoadingMore && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
              Load more
            </button>
          )}
        </div>
        <div ref={detailRef} className="scroll-mt-20">
          {detail ? (
            <ReviewDetail detail={detail} onChange={handleChange} />
          ) : (
            <p className="text-theme-text-muted text-sm">Select a submission to review it.</p>
          )}
        </div>
      </div>
    </div>
  );
};

export default SuggestionReviewPanel;
