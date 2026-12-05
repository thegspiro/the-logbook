/**
 * My IP Exceptions Page
 *
 * Allows any authenticated user to view their IP exceptions and request new ones.
 */

import React, { useEffect, useState } from 'react';
import { Shield, RefreshCw } from 'lucide-react';
import toast from 'react-hot-toast';
import { useIPSecurityStore } from '../store/ipSecurityStore';
import { IPExceptionTable } from '../components/IPExceptionTable';
import { IPExceptionRequestForm } from '../components/IPExceptionRequestForm';
import { mapServerFieldErrors } from '../../../utils/serverFieldErrors';
import { getErrorMessage } from '../../../utils/errorHandling';
import type { IPExceptionRequestCreate } from '../types';

const MyIPExceptionsPage: React.FC = () => {
  const { myExceptions, isLoading, isSaving, myExceptionsError, fetchMyExceptions, requestException, clearError } =
    useIPSecurityStore();

  const [showForm, setShowForm] = useState(false);
  const [includeExpired, setIncludeExpired] = useState(false);

  useEffect(() => {
    void fetchMyExceptions(includeExpired);
  }, [fetchMyExceptions, includeExpired]);

  const reload = () => {
    void fetchMyExceptions(includeExpired);
  };

  // `myExceptionsError` is the list's load failure, shown in the card in
  // place of the table until a retry succeeds, as on the admin page (SEC2-5).
  // It used to be toasted and cleared at once, which left "You have no
  // pending or approved IP exceptions" on screen while the member had some.
  // A refused request is toasted by its own handler, which clears it.
  //
  // Resolves false on a refusal so the form keeps what the member typed. A
  // validation refusal is the exception: the store leaves it out of `error`,
  // and it goes back to the form, which puts it on the field it names (forms
  // review F-2).
  const handleRequestSubmit = async (data: IPExceptionRequestCreate): Promise<boolean> => {
    try {
      await requestException(data);
    } catch (err: unknown) {
      if (mapServerFieldErrors(err, {})) throw err;
      toast.error(getErrorMessage(err, 'Failed to submit IP exception request'));
      clearError();
      return false;
    }
    toast.success('IP exception request submitted');
    setShowForm(false);
    return true;
  };

  return (
    <div className="min-h-screen">
      <div data-page-main className="mx-auto max-w-5xl px-4 py-6 sm:px-6 sm:py-8">
        {/* Header */}
        <div className="page-header mb-6 gap-3 sm:items-center">
          <div className="page-header-title flex items-center gap-3">
            <div className="shrink-0 rounded-lg bg-blue-600 p-2">
              <Shield className="h-5 w-5 text-white" />
            </div>
            <div>
              <h1 className="text-theme-text-primary text-xl font-bold">My IP Exceptions</h1>
              <p className="text-theme-text-muted text-sm">Request an IP exception and track its status</p>
            </div>
          </div>
          <div className="page-header-actions flex flex-wrap items-center gap-2">
            <button onClick={() => setShowForm(!showForm)} className="btn-primary text-sm">
              {showForm ? 'Cancel' : 'New Request'}
            </button>
            <button onClick={reload} aria-label="Refresh my requests" className="btn-secondary btn-icon-sm">
              <RefreshCw className={`h-4 w-4 ${isLoading ? 'animate-spin' : ''}`} />
            </button>
          </div>
        </div>

        {/* Request Form */}
        {showForm && (
          <div className="card mb-6 p-6">
            <h2 className="text-theme-text-primary mb-4 text-lg font-semibold">Request IP Exception</h2>
            <IPExceptionRequestForm onSubmit={handleRequestSubmit} isSaving={isSaving} />
          </div>
        )}

        {/* Filter */}
        <div className="mb-4 flex items-center gap-2">
          <label className="text-theme-text-secondary flex cursor-pointer items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={includeExpired}
              onChange={(e) => setIncludeExpired(e.target.checked)}
              className="border-theme-surface-border rounded"
            />
            Show expired, rejected, and revoked requests
          </label>
        </div>

        {/* Exceptions Table */}
        <div className="card overflow-hidden">
          {myExceptionsError ? (
            <div role="alert" className="px-4 py-10 text-center">
              <p className="text-theme-text-primary font-medium">Your IP exceptions could not be loaded.</p>
              <p className="text-theme-text-muted mt-1 text-sm">{myExceptionsError}</p>
              <button type="button" onClick={reload} className="btn-secondary mt-4">
                Try again
              </button>
            </div>
          ) : isLoading && myExceptions.length === 0 ? (
            <p className="text-theme-text-muted py-12 text-center">Loading your IP exceptions…</p>
          ) : (
            <IPExceptionTable
              exceptions={myExceptions}
              emptyMessage={
                includeExpired
                  ? 'You have no IP exceptions. Select New Request to ask for one.'
                  : 'You have no pending or approved IP exceptions. Select New Request to ask for one.'
              }
            />
          )}
        </div>
      </div>
    </div>
  );
};

export default MyIPExceptionsPage;
