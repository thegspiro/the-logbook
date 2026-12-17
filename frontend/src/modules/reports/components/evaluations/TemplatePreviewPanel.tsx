/**
 * The builder's form as the evaluator or the member will see it, filled with
 * figures, before it is published.
 *
 * Publishing freezes a version, so a confusing item or a score band that
 * suggests the wrong rating would otherwise be found only once evaluations
 * were under way. The preview renders the form as it stands in the builder,
 * unsaved edits included, through the same `EvaluationForm` an evaluation
 * uses, and answers typed into it are kept nowhere.
 *
 * A real member's figures are offered only to a builder who also holds
 * `evaluations.view_all` (owner decision 2026-11-03); the server enforces it
 * and audits each such preview. Everyone else previews with sample figures.
 *
 * The same form can be downloaded as a PDF to pass round for review: laid out
 * as a finalized evaluation, every answer blank, every page marked a preview.
 * It follows the choices made here, and a PDF of a real member's figures is
 * confirmed first, because that file leaves the Logbook.
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { FileDown, RefreshCw } from 'lucide-react';
import toast from 'react-hot-toast';
import { useConfirm } from '../../../../contexts/ConfirmContext';
import { formatCalendarDate } from '../../../../utils/dateFormatting';
import { getErrorMessage } from '../../../../utils/errorHandling';
import { saveBlob } from '../../../../utils/saveBlob';
import { evaluationTemplatesService } from '../../services/evaluationsApi';
import {
  EvaluationPartKind,
  type GoalsUnderReview,
  type PartContent,
  type PreviewOptions,
  type PreviewPart,
  type TemplateDefinition,
  type TemplatePreview,
  type TemplateWorkflow,
} from '../../types/evaluations';
import { useLiveGrades } from '../../hooks/useLiveGrades';
import { emptyContent } from '../../utils/evaluationRecord';
import { EvaluationForm } from './EvaluationForm';

interface TemplatePreviewPanelProps {
  definition: TemplateDefinition;
  /** The workflow as it stands in the builder: the PDF lists the signatures it collects. */
  workflow: TemplateWorkflow;
  /** Printed as the PDF's title. */
  templateName: string;
  /** The form being edited: a chosen member's earlier goals on it are looked up by this. */
  templateId: string;
}

// A goal-review item rates the goals of the member's previous review. Sample
// figures have no member to have any, so one example goal shows the builder
// what is asked. A chosen member's preview shows their own instead: the goals
// their last review on this form set, or nothing to rate when it is their
// first, as a real evaluation would.
const PREVIEW_GOALS: GoalsUnderReview = {
  evaluation_id: 'preview',
  period_name: 'the previous period',
  period_start: '',
  period_end: '',
  goals: [
    {
      key: 'preview-goal',
      label: 'Goals for the coming year',
      text: "Example: the goals the member's previous review set appear here.",
    },
  ],
};

export const TemplatePreviewPanel: React.FC<TemplatePreviewPanelProps> = ({
  definition,
  workflow,
  templateName,
  templateId,
}) => {
  const { confirm } = useConfirm();
  const [downloading, setDownloading] = useState(false);
  const [options, setOptions] = useState<PreviewOptions | null>(null);
  const [memberId, setMemberId] = useState('');
  const [periodId, setPeriodId] = useState('');
  const [part, setPart] = useState<PreviewPart>(EvaluationPartKind.EVALUATOR);
  const [preview, setPreview] = useState<TemplatePreview | null>(null);
  const [content, setContent] = useState<PartContent>(emptyContent());
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    evaluationTemplatesService
      .previewOptions()
      .then((result) => {
        if (cancelled) return;
        setOptions(result);
        // The latest period is what the next evaluations will most likely cover.
        setPeriodId(result.periods[0]?.id ?? '');
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(getErrorMessage(err, 'Could not load the preview options.'));
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // Only the newest preview may land: switching members quickly let the first
  // member's slower answer arrive last, showing their figures (and naming them
  // in the PDF warning) under the second member in the picker.
  const requestSeq = useRef(0);
  const run = useCallback(
    async (forMember: string, forPeriod: string) => {
      const request = ++requestSeq.current;
      setLoading(true);
      setError(null);
      try {
        const next = await evaluationTemplatesService.preview(definition, forMember, forPeriod, templateId);
        if (request !== requestSeq.current) return;
        setPreview(next);
      } catch (err: unknown) {
        if (request !== requestSeq.current) return;
        // The last preview is for other figures (sample ones, or another
        // member's); left up, it made Download PDF skip the member-data
        // confirmation while asking for the member now chosen.
        setPreview(null);
        setError(getErrorMessage(err, 'Could not preview the form.'));
      } finally {
        if (request === requestSeq.current) setLoading(false);
      }
    },
    [definition, templateId]
  );

  // Re-measured whenever who or when changes. Edits made on the other tabs
  // are picked up because the panel mounts afresh each time its tab opens.
  useEffect(() => {
    if (options === null) return;
    void run(memberId, periodId);
  }, [options, memberId, periodId, run]);

  const downloadPdf = async () => {
    if (!preview) return;
    // Asked whenever a member is chosen, whatever the preview on screen says:
    // the PDF is built for `memberId`, not for the preview.
    if (memberId || !preview.sample) {
      const ok = await confirm({
        title: 'Download with a member’s figures?',
        message: `This PDF will show ${preview.member_name ?? 'this member'}’s figures. Once downloaded it is outside the Logbook, and the download is recorded in the audit log. Choose Sample figures for a copy that is safe to pass round.`,
        confirmLabel: 'Download PDF',
        cancelLabel: 'Go back',
        variant: 'warning',
      });
      if (!ok) return;
    }
    setDownloading(true);
    try {
      const pdf = await evaluationTemplatesService.previewPdf({
        definition,
        workflow,
        name: templateName,
        part,
        memberId,
        periodId,
        templateId,
      });
      saveBlob(pdf, `${templateName} - preview.pdf`);
    } catch (err: unknown) {
      toast.error(getErrorMessage(err, 'Could not create the preview PDF.'));
    } finally {
      setDownloading(false);
    }
  };

  const includesOfficerSections = preview?.includes_officer_sections ?? false;
  // Memoized because the live grades refetch whenever the definition they are
  // handed changes identity; a fresh object each render would refetch forever.
  const shown: TemplateDefinition = useMemo(
    () =>
      includesOfficerSections
        ? definition
        : { ...definition, sections: definition.sections.filter((section) => !section.officer_only) },
    [definition, includesOfficerSections]
  );
  const hiddenOfficerSections = definition.sections.length - shown.sections.length;
  // Graded by the server, as a real evaluation is, from the ratings tried here.
  const live = useLiveGrades(part === EvaluationPartKind.EVALUATOR ? shown : null, content);

  return (
    <div className="space-y-6">
      <div className="card p-4 sm:p-6">
        <p className="text-theme-text-secondary text-sm">
          This is the form as it stands, including changes you have not saved. Nothing you enter here is kept.
        </p>
        <div className="mt-4 grid gap-4 sm:grid-cols-3">
          <div>
            <label htmlFor="preview-member" className="form-label">
              Figures from
            </label>
            {options?.can_use_member_data ? (
              <select
                id="preview-member"
                className="form-input"
                value={memberId}
                onChange={(e) => {
                  setMemberId(e.target.value);
                  setContent(emptyContent());
                }}
              >
                <option value="">Sample figures</option>
                {options.members.map((member) => (
                  <option key={member.id} value={member.id}>
                    {member.name}
                  </option>
                ))}
              </select>
            ) : (
              <>
                <select id="preview-member" className="form-input" value="" disabled>
                  <option value="">Sample figures</option>
                </select>
                <p className="text-theme-text-muted mt-1 text-xs">
                  Previewing with a member&apos;s figures needs the View all evaluations permission.
                </p>
              </>
            )}
          </div>
          <div>
            <label htmlFor="preview-period" className="form-label">
              Review period
            </label>
            <select
              id="preview-period"
              className="form-input"
              value={periodId}
              disabled={!options || options.periods.length === 0}
              onChange={(e) => setPeriodId(e.target.value)}
            >
              {options && options.periods.length === 0 && <option value="">This year so far</option>}
              {options?.periods.map((period) => (
                <option key={period.id} value={period.id}>
                  {period.name}
                  {period.is_closed ? ' (closed)' : ''}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor="preview-part" className="form-label">
              Show the form as
            </label>
            <select
              id="preview-part"
              className="form-input"
              value={part}
              onChange={(e) => {
                setPart(e.target.value as PreviewPart);
                setContent(emptyContent());
              }}
            >
              <option value={EvaluationPartKind.EVALUATOR}>Evaluator</option>
              <option value={EvaluationPartKind.SELF_EVALUATION}>Self-evaluation</option>
            </select>
          </div>
        </div>
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
          <p className="text-theme-text-secondary text-sm" role="status">
            {loading
              ? 'Measuring…'
              : preview
                ? [
                    preview.sample ? 'Sample figures' : `${preview.member_name ?? ''}'s figures`,
                    preview.period_name ?? 'this year so far',
                    preview.coverage_start && preview.coverage_end
                      ? `measured ${formatCalendarDate(preview.coverage_start)} – ${formatCalendarDate(preview.coverage_end)}`
                      : `${formatCalendarDate(preview.period_start)} – ${formatCalendarDate(preview.period_end)}`,
                  ].join(' · ')
                : ''}
          </p>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              className="btn-secondary btn-sm inline-flex items-center gap-1"
              disabled={loading || options === null}
              onClick={() => void run(memberId, periodId)}
            >
              <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
              Measure again
            </button>
            <button
              type="button"
              className="btn-secondary btn-sm inline-flex items-center gap-1"
              disabled={loading || downloading || preview === null || shown.sections.length === 0}
              onClick={() => void downloadPdf()}
            >
              <FileDown className="h-3.5 w-3.5" aria-hidden="true" />
              {downloading ? 'Preparing PDF…' : 'Download PDF'}
            </button>
          </div>
        </div>
        <p className="text-theme-text-muted mt-2 text-xs">
          The PDF is laid out like a finalized evaluation, with every answer left blank and each page marked as a
          preview, so it can be passed round for review before the form is published.
        </p>
        {preview?.note && <p className="text-theme-text-muted mt-2 text-sm">{preview.note}</p>}
        {hiddenOfficerSections > 0 && (
          <p className="text-theme-text-muted mt-2 text-sm">
            {hiddenOfficerSections === 1
              ? 'One officer-only section is'
              : `${hiddenOfficerSections} officer-only sections are`}{' '}
            hidden: this member does not hold one of the officer ranks.
          </p>
        )}
      </div>

      {error && (
        <div className="alert-danger" role="alert">
          <p className="text-theme-alert-danger-text text-sm">{error}</p>
        </div>
      )}

      {preview && shown.sections.length === 0 && (
        <p className="text-theme-text-secondary text-sm">
          Add a section on the Sections &amp; items tab to see it here.
        </p>
      )}

      {preview && shown.sections.length > 0 && (
        <EvaluationForm
          kind={part}
          definition={shown}
          content={content}
          onChange={setContent}
          readOnly={false}
          data={preview.data}
          sources={preview.sources}
          suggested={preview.suggested_scores}
          suggestedRanges={preview.suggested_ranges}
          scoringBands={preview.scoring_bands}
          overallLevels={preview.overall_levels}
          grades={live.grades}
          gradesError={live.error}
          goalsUnderReview={preview.sample ? PREVIEW_GOALS : (preview.goals_under_review ?? null)}
        />
      )}
    </div>
  );
};

export default TemplatePreviewPanel;
