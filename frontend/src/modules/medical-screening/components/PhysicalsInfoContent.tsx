/**
 * The physicals information page's content: the office, the instructions, the
 * forms and the FAQ. Shared by the members' page and the page an applicant's
 * private link opens, so the two cannot drift apart.
 *
 * How a form is fetched differs between them, so the caller says: members
 * download through the signed-in Documents API (``onDownload``), an applicant
 * through a plain link carrying their token (``downloadHref``).
 */

import React from 'react';
import { Clock, Download, FileText, Mail, MapPin, Phone, Stethoscope } from 'lucide-react';
import type { ScreeningInfoDocument, ScreeningInfoPage } from '../types';
import { EmptyState } from '../../../components/ux/EmptyState';
import { Collapsible } from '../../../components/ux/Collapsible';
import { LinkifiedText } from '../../../components/ux/LinkifiedText';
import { RichText } from '../../../components/ux/RichText';
import { fileTypeLabel } from '../../../utils/fileTypeLabel';
import { phoneHref } from '../../../utils/phoneHref';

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

interface PhysicalsInfoContentProps {
  page: ScreeningInfoPage;
  /** What an empty page says, which depends on who is reading it. */
  emptyDescription: string;
  onDownload?: ((doc: ScreeningInfoDocument) => void) | undefined;
  downloadHref?: ((doc: ScreeningInfoDocument) => string) | undefined;
  downloadError?: string | null | undefined;
}

export const PhysicalsInfoContent: React.FC<PhysicalsInfoContentProps> = ({
  page,
  emptyDescription,
  onDownload,
  downloadHref,
  downloadError,
}) => {
  const address = addressLines(page);
  const hasOffice = Boolean(page.office_name || address.length || page.phone || page.email || page.hours);
  const sections = TEXT_SECTIONS.filter((section) => (page[section.key] ?? '').trim() !== '');
  const hasContent = hasOffice || sections.length > 0 || page.faq_entries.length > 0 || page.documents.length > 0;

  return (
    <>
      {!hasContent ? (
        <EmptyState icon={Stethoscope} title="Nothing posted yet" description={emptyDescription} headingLevel={2} />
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
                  <div className="flex items-center gap-3">
                    <dt>
                      <Phone className="text-theme-text-muted h-4 w-4" aria-hidden="true" />
                      <span className="sr-only">Phone</span>
                    </dt>
                    <dd>
                      <a
                        href={phoneHref(page.phone)}
                        className="text-theme-alert-info-text touch:min-h-11 inline-flex items-center underline"
                      >
                        {page.phone}
                      </a>
                    </dd>
                  </div>
                )}
                {page.email && (
                  <div className="flex items-center gap-3">
                    <dt>
                      <Mail className="text-theme-text-muted h-4 w-4" aria-hidden="true" />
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
                    {downloadHref ? (
                      <a
                        href={downloadHref(doc)}
                        className="btn-secondary inline-flex shrink-0 items-center gap-1 text-sm"
                        aria-label={`Download ${doc.name}`}
                        download
                      >
                        <Download className="h-4 w-4" aria-hidden="true" />
                        Download
                      </a>
                    ) : (
                      <button
                        type="button"
                        onClick={() => onDownload?.(doc)}
                        className="btn-secondary inline-flex shrink-0 items-center gap-1 text-sm"
                        aria-label={`Download ${doc.name}`}
                      >
                        <Download className="h-4 w-4" aria-hidden="true" />
                        Download
                      </button>
                    )}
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
    </>
  );
};

export default PhysicalsInfoContent;
