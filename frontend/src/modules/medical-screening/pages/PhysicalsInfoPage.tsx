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
import { Pencil } from 'lucide-react';
import { medicalScreeningService } from '../services/api';
import type { ScreeningInfoDocument, ScreeningInfoPage } from '../types';
import { documentsService } from '../../../services/documentsService';
import { useAuthStore } from '../../../stores/authStore';
import { Skeleton } from '../../../components/ux/Skeleton';
import { getActionFailureMessage, getLoadFailureMessage } from '../../../utils/errorHandling';
import { PhysicalsInfoContent } from '../components/PhysicalsInfoContent';

/** The tab officers edit this page from. */
export const INFO_PAGE_EDIT_PATH = '/medical-screening?tab=info';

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

  return (
    <div className="mx-auto max-w-4xl px-4 py-6 sm:px-6 lg:px-8">
      {header}
      <PhysicalsInfoContent
        page={page}
        emptyDescription={
          canManage
            ? 'Add the office, scheduling steps and forms members need, and they will appear here.'
            : 'Your department has not posted physicals information yet. Ask your medical officer.'
        }
        onDownload={(doc) => void handleDownload(doc)}
        downloadError={downloadError}
      />
    </div>
  );
};

export default PhysicalsInfoPage;
