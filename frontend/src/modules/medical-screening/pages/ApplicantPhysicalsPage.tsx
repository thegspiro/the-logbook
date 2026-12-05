/**
 * The physicals information page for an applicant, opened by the private link
 * in their screening-scheduled email. An applicant cannot sign in, so this
 * page sits outside the app shell and reads the link's token from the path.
 *
 * It shows exactly what members see on /medical-screening/info, through the
 * same content component, minus anything that belongs to a signed-in member:
 * no edit link and no Documents folder link. Forms download by a plain link
 * that carries the token.
 */

import React, { useCallback, useEffect, useState } from 'react';
import { useParams } from 'react-router';
import { AlertTriangle, Loader2 } from 'lucide-react';
import { publicScreeningInfoService } from '../services/api';
import type { ScreeningInfoPage } from '../types';
import { toAppError } from '../../../utils/errorHandling';
import { PhysicalsInfoContent } from '../components/PhysicalsInfoContent';

type LoadError = 'not_found' | 'unavailable';

const SHELL = 'from-theme-bg-from via-theme-bg-via to-theme-bg-to min-h-screen bg-linear-to-br';

export const ApplicantPhysicalsPage: React.FC = () => {
  const { token = '' } = useParams<{ token: string }>();
  const [page, setPage] = useState<ScreeningInfoPage | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<LoadError | null>(null);

  const load = useCallback(async () => {
    if (!token) {
      setError('not_found');
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      setPage(await publicScreeningInfoService.getInfoPage(token));
    } catch (err: unknown) {
      // Only the server's own answer about the link means it does not work. A
      // dropped connection must not tell an applicant their link is dead.
      const status = toAppError(err).status;
      setError(status === 404 || status === 400 || status === 422 ? 'not_found' : 'unavailable');
    } finally {
      setLoading(false);
    }
  }, [token]);

  useEffect(() => {
    void load();
  }, [load]);

  if (loading) {
    return (
      <main id="main-content" className={`${SHELL} flex items-center justify-center`}>
        <div role="status" aria-live="polite">
          <Loader2 className="text-theme-text-muted h-8 w-8 animate-spin" aria-hidden="true" />
          <span className="sr-only">Loading physicals information...</span>
        </div>
      </main>
    );
  }

  if (error || !page) {
    const unavailable = error === 'unavailable';
    return (
      <main id="main-content" className={`${SHELL} flex items-center justify-center p-4`}>
        <div className="w-full max-w-md text-center">
          <AlertTriangle className="mx-auto mb-4 h-12 w-12 text-amber-700 dark:text-amber-400" aria-hidden="true" />
          <h1 className="text-theme-text-primary mb-2 text-xl font-bold">
            {unavailable ? 'Page Unavailable' : 'Link No Longer Active'}
          </h1>
          <p className="text-theme-text-secondary">
            {unavailable
              ? 'The physicals information could not be loaded. Try again in a few minutes.'
              : 'This link has expired or is no longer active. Contact the department for directions to your physical.'}
          </p>
          {unavailable && (
            <button type="button" onClick={() => void load()} className="btn-secondary mobile-touch-target mt-4 px-4">
              Try again
            </button>
          )}
        </div>
      </main>
    );
  }

  return (
    <div className={`${SHELL} px-4 py-8`}>
      <main id="main-content" className="mx-auto max-w-3xl">
        <div className="mb-6">
          <h1 className="text-theme-text-primary text-2xl font-bold sm:text-3xl">Physicals</h1>
          <p className="text-theme-text-muted mt-1">
            Where your physical takes place, how to schedule it, and what to bring.
          </p>
        </div>
        <PhysicalsInfoContent
          page={page}
          emptyDescription="The department has not posted physicals information yet. Contact them for directions."
          downloadHref={(doc) => publicScreeningInfoService.documentUrl(token, doc.id)}
        />
      </main>
    </div>
  );
};

export default ApplicantPhysicalsPage;
