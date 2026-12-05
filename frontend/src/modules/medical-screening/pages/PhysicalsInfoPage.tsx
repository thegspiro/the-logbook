/**
 * Physicals information page — the department's source of truth about
 * physicals and other medical screenings, open to every member.
 *
 * Gated on the module only, not on `medical_screening.view`: it describes
 * department policy (where, how to book, what to bring), not anybody's
 * screening, and the "your screening is scheduled" email links every member
 * here. Officers edit it from the Info Page tab of the Medical Screening
 * screen.
 */

import React, { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router';
import { Clock, Download, FileText, Mail, MapPin, Pencil, Phone, Stethoscope } from 'lucide-react';
import { medicalScreeningService } from '../services/api';
import type { ScreeningInfoDocument, ScreeningInfoPage } from '../types';
import { documentsService } from '../../../services/documentsService';
import { useAuthStore } from '../../../stores/authStore';
import { EmptyState } from '../../../components/ux/EmptyState';
import { Skeleton } from '../../../components/ux/Skeleton';
import { Collapsible } from '../../../components/ux/Collapsible';
import { LinkifiedText } from '../../../components/ux/LinkifiedText';
import { RichText } from '../../../components/ux/RichText';
import { getActionFailureMessage, getLoadFailureMessage } from '../../../utils/errorHandling';
import { fileTypeLabel } from '../../../utils/fileTypeLabel';

/** The tab officers edit this page from. */
export const INFO_PAGE_EDIT_PATH = '/medical-screening?tab=info';

function addressLines(page: ScreeningInfoPage): string[] {
  const cityState = [page.city, page.state].filter(Boolean).join(', ');
  const last = page.zip_code && cityState ? `${cityState} ${page.zip_code}` : cityState || page.zip_code || '';
  return [page.address_line1 ?? '', page.address_line2 ?? '', last].filter((line) => line.trim() !== '');
}

/** The written sections, in reading order; an empty one is not drawn. */
const TEXT_SECTIONS = [
  { key: 'scheduling_instructions', title: 'How to schedule' },
  { key: 'preparation_instructions', title: 'What to bring and how to prepare' },
  { key: 'general_information', title: 'More information' },
] as const;

/**
 * One instruction or FAQ answer. Formatted pages hold the rich-text subset,
 * which RichText cleans again before it reaches the page; plain ones (every
 * page saved before formatting) keep their line breaks and clickable links.
 */
const Paragraphs: React.FC<{ text: string; format: ScreeningInfoPage['content_format'] }> = ({ text, format }) =>
  format === 'html' ? (
    <RichText content={text} format="html" className="text-theme-text-secondary text-sm break-words" />
  ) : (
    <p className="text-theme-text-secondary text-sm break-words whitespace-pre-line">
      <LinkifiedText text={text} />
    </p>
  );

export const PhysicalsInfoPage: React.FC = () => {
  const canManage = useAuthStore((state) => state.checkPermission('medical_screening.manage'));
  const [page, setPage] = useState<ScreeningInfoPage | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [downloadError, setDownloadError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setPage(await medicalScreeningService.getInfoPage());
    } catch (err: unknown) {
      setError(getLoadFailureMessage(err, 'the physicals information'));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const handleDownload = useCallback(async (doc: ScreeningInfoDocument) => {
    setDownloadError(null);
    try {
      const blob = await documentsService.downloadDocument(doc.id);
      const url = URL.createObjectURL(blob);
      const a = window.document.createElement('a');
      a.href = url;
      a.download = doc.file_name || doc.name;
      window.document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch (err: unknown) {
      setDownloadError(getActionFailureMessage(err, `download ${doc.name}`));
    }
  }, []);

  const header = (
    <div className="page-header mb-6 gap-3 sm:items-center">
      <div className="page-header-title">
        <h1 className="text-theme-text-primary text-2xl font-bold sm:text-3xl">Physicals</h1>
        <p className="text-theme-text-muted mt-1">
          Where your physical takes place, how to schedule it, and what to bring.
        </p>
      </div>
      {canManage && (
        <div className="page-header-actions">
          <Link to={INFO_PAGE_EDIT_PATH} className="btn-secondary inline-flex items-center gap-2 text-sm">
            <Pencil className="h-4 w-4" aria-hidden="true" />
            Edit this page
          </Link>
        </div>
      )}
    </div>
  );

  if (loading) {
    return (
      <div className="mx-auto max-w-4xl px-4 py-6 sm:px-6 lg:px-8">
        {header}
        <div className="space-y-4" aria-busy="true" aria-label="Loading physicals information">
          <Skeleton className="h-32 w-full" />
          <Skeleton className="h-24 w-full" />
        </div>
      </div>
    );
  }

  if (error || !page) {
    return (
      <div className="mx-auto max-w-4xl px-4 py-6 sm:px-6 lg:px-8">
        {header}
        <div className="alert-danger flex flex-wrap items-center justify-between gap-3" role="alert">
          <span>{error ?? 'The physicals information could not be loaded.'}</span>
          <button type="button" onClick={() => void load()} className="btn-secondary text-sm">
            Try again
          </button>
        </div>
      </div>
    );
  }

  const address = addressLines(page);
  const hasOffice = Boolean(page.office_name || address.length || page.phone || page.email || page.hours);
  const sections = TEXT_SECTIONS.filter((section) => (page[section.key] ?? '').trim() !== '');
  const hasContent = hasOffice || sections.length > 0 || page.faq_entries.length > 0 || page.documents.length > 0;

  return (
    <div className="mx-auto max-w-4xl px-4 py-6 sm:px-6 lg:px-8">
      {header}

      {!hasContent ? (
        <EmptyState
          icon={Stethoscope}
          title="Nothing posted yet"
          description={
            canManage
              ? 'Add the office, scheduling steps and forms members need, and they will appear here.'
              : 'Your department has not posted physicals information yet. Ask your medical officer.'
          }
          headingLevel={2}
        />
      ) : (
        <div className="space-y-6">
          {hasOffice && (
            <section className="card p-4 sm:p-6" aria-labelledby="physicals-office-heading">
              <h2 id="physicals-office-heading" className="text-theme-text-primary mb-3 text-lg font-semibold">
                {page.office_name || 'Where to go'}
              </h2>
              <dl className="space-y-3 text-sm">
                {address.length > 0 && (
                  <div className="flex gap-3">
                    <dt>
                      <MapPin className="text-theme-text-muted mt-0.5 h-4 w-4" aria-hidden="true" />
                      <span className="sr-only">Address</span>
                    </dt>
                    <dd className="text-theme-text-secondary">
                      {address.map((line) => (
                        <span key={line} className="block">
                          {line}
                        </span>
                      ))}
                    </dd>
                  </div>
                )}
                {page.phone && (
                  <div className="flex gap-3">
                    <dt>
                      <Phone className="text-theme-text-muted mt-0.5 h-4 w-4" aria-hidden="true" />
                      <span className="sr-only">Phone</span>
                    </dt>
                    <dd>
                      <a
                        href={`tel:${page.phone.replace(/[^\d+]/g, '')}`}
                        className="text-theme-alert-info-text touch:min-h-11 inline-flex items-center underline"
                      >
                        {page.phone}
                      </a>
                    </dd>
                  </div>
                )}
                {page.email && (
                  <div className="flex gap-3">
                    <dt>
                      <Mail className="text-theme-text-muted mt-0.5 h-4 w-4" aria-hidden="true" />
                      <span className="sr-only">Email</span>
                    </dt>
                    <dd className="break-all">
                      <a
                        href={`mailto:${page.email}`}
                        className="text-theme-alert-info-text touch:min-h-11 inline-flex items-center underline"
                      >
                        {page.email}
                      </a>
                    </dd>
                  </div>
                )}
                {page.hours && (
                  <div className="flex gap-3">
                    <dt>
                      <Clock className="text-theme-text-muted mt-0.5 h-4 w-4" aria-hidden="true" />
                      <span className="sr-only">Hours</span>
                    </dt>
                    <dd className="text-theme-text-secondary whitespace-pre-line">{page.hours}</dd>
                  </div>
                )}
              </dl>
            </section>
          )}

          {sections.map((section) => (
            <section key={section.key} className="card p-4 sm:p-6" aria-labelledby={`physicals-${section.key}`}>
              <h2 id={`physicals-${section.key}`} className="text-theme-text-primary mb-2 text-lg font-semibold">
                {section.title}
              </h2>
              <Paragraphs text={page[section.key] ?? ''} format={page.content_format} />
            </section>
          ))}

          {page.documents.length > 0 && (
            <section className="card p-4 sm:p-6" aria-labelledby="physicals-forms-heading">
              <h2 id="physicals-forms-heading" className="text-theme-text-primary mb-3 text-lg font-semibold">
                Forms
              </h2>
              {downloadError && (
                <div className="alert-danger mb-3" role="alert">
                  {downloadError}
                </div>
              )}
              <ul className="divide-theme-surface-border divide-y">
                {page.documents.map((doc) => (
                  <li key={doc.id} className="flex items-center justify-between gap-3 py-2">
                    <div className="flex min-w-0 items-start gap-2">
                      <FileText className="text-theme-text-muted mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                      <div className="min-w-0">
                        <p className="text-theme-text-primary text-sm font-medium break-words">{doc.name}</p>
                        {(doc.description || fileTypeLabel(doc.file_type)) && (
                          <p className="text-theme-text-muted text-xs break-words">
                            {[fileTypeLabel(doc.file_type), doc.description].filter(Boolean).join(' · ')}
                          </p>
                        )}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => void handleDownload(doc)}
                      className="btn-secondary inline-flex shrink-0 items-center gap-1 text-sm"
                      aria-label={`Download ${doc.name}`}
                    >
                      <Download className="h-4 w-4" aria-hidden="true" />
                      Download
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          )}

          {page.faq_entries.length > 0 && (
            <section aria-labelledby="physicals-faq-heading">
              <h2 id="physicals-faq-heading" className="text-theme-text-primary mb-3 text-lg font-semibold">
                Frequently asked questions
              </h2>
              <div className="space-y-2">
                {page.faq_entries.map((entry, index) => (
                  <Collapsible key={`${index}-${entry.question}`} title={entry.question} className="card">
                    <Paragraphs text={entry.answer} format={page.content_format} />
                  </Collapsible>
                ))}
              </div>
            </section>
          )}
        </div>
      )}
    </div>
  );
};

export default PhysicalsInfoPage;
