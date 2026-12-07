/**
 * One station: its details and names over time, its timeline (opening,
 * closing and the events held there), and the apparatus, photos, documents
 * and articles linked to it — each only as far as the reader may open them,
 * which the server decides. The archive's keepers also get the research
 * notes, the Facilities link, publication, clearance and the change history.
 */
import React, { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { Building2, Edit2, Trash2 } from 'lucide-react';
import toast from 'react-hot-toast';
import { Breadcrumbs } from '../../../components/ux/Breadcrumbs';
import { EmptyState } from '../../../components/ux/EmptyState';
import { SkeletonPage } from '../../../components/ux/Skeleton';
import { useConfirm } from '../../../contexts/ConfirmContext';
import { getErrorMessage, toAppError } from '../../../utils/errorHandling';
import { DocumentTile } from '../components/DocumentDetails';
import { MediaTile } from '../components/MediaDetails';
import { PublicationBadge } from '../components/PublicationBadge';
import { PublicationPanel } from '../components/PublicationPanel';
import { RelatedArticles } from '../components/RelatedArticles';
import { RevisionList } from '../components/RevisionList';
import { StationDetails } from '../components/StationDetails';
import { ShowMore } from '../components/ShowMore';
import { TimelineList } from '../components/TimelineList';
import { usePagedList } from '../hooks/usePagedList';
import {
  historyApparatusService,
  historyDocumentService,
  historyMediaService,
  historyService,
  historyStationService,
} from '../services/api';
import type {
  ApparatusSummary,
  DocumentSummary,
  MediaSummary,
  StationFullView,
  StationView,
  TimelineEntry,
} from '../types';

/** A first page of tiles fills a few rows; apparatus are one line each. */
const TILE_PAGE = 24;
const APPARATUS_PAGE = 60;

export const HistoryStationPage: React.FC = () => {
  const { stationId = '' } = useParams();
  const navigate = useNavigate();
  const { confirm } = useConfirm();
  const [item, setItem] = useState<StationView | null>(null);
  const [timeline, setTimeline] = useState<TimelineEntry[]>([]);
  const apparatus = usePagedList<ApparatusSummary>(
    useCallback(
      (offset: number) =>
        historyApparatusService.listApparatus({ station_id: stationId, limit: APPARATUS_PAGE, offset }),
      [stationId]
    )
  );
  const media = usePagedList<MediaSummary>(
    useCallback(
      (offset: number) => historyMediaService.listMedia({ station_id: stationId, limit: TILE_PAGE, offset }),
      [stationId]
    )
  );
  const documents = usePagedList<DocumentSummary>(
    useCallback(
      (offset: number) => historyDocumentService.listDocuments({ station_id: stationId, limit: TILE_PAGE, offset }),
      [stationId]
    )
  );
  const { reload: reloadApparatus } = apparatus;
  const { reload: reloadMedia } = media;
  const { reload: reloadDocuments } = documents;
  const [missing, setMissing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [revisionKey, setRevisionKey] = useState(0);

  const load = useCallback(async () => {
    let loaded: StationView;
    try {
      loaded = await historyStationService.getStation(stationId);
    } catch (err: unknown) {
      if (toAppError(err).status === 404) setMissing(true);
      else setError(getErrorMessage(err, 'Unable to load this station.'));
      return;
    }
    // A station merged into another answers with the one it went into:
    // show that one's address, so a bookmark is corrected as it is used.
    if (loaded.id !== stationId) {
      void navigate(`/history/stations/${loaded.id}`, { replace: true });
      return;
    }
    setItem(loaded);
    setRevisionKey((k) => k + 1);
    // The rest is extra: a part that cannot load is left empty, not fatal.
    const [entries] = await Promise.allSettled([
      historyStationService.timeline(stationId),
      reloadApparatus(),
      reloadMedia(),
      reloadDocuments(),
    ]);
    setTimeline(entries.status === 'fulfilled' ? entries.value : []);
  }, [stationId, navigate, reloadApparatus, reloadMedia, reloadDocuments]);

  useEffect(() => {
    void load();
  }, [load]);

  if (missing) {
    return (
      <div className="mx-auto max-w-3xl p-4 sm:p-6">
        <EmptyState
          icon={Building2}
          title="Station not found"
          description="This station does not exist or has not been published."
          actions={[{ label: 'Back to the stations', onClick: () => void navigate('/history/stations') }]}
        />
      </div>
    );
  }
  if (error) {
    return (
      <div className="mx-auto max-w-3xl p-4 sm:p-6">
        <div role="alert" className="alert-danger rounded-md p-3 text-sm">
          {error}
        </div>
      </div>
    );
  }
  if (!item) return <SkeletonPage />;

  const full: StationFullView | null = item.view === 'full' ? item : null;

  const run = async (action: 'submit' | 'members' | 'public' | 'draft') => {
    if (!full) return;
    setBusy(true);
    try {
      if (action === 'submit') await historyService.submitForClearance(full.id, 'public', 'station');
      else if (action === 'draft') await historyStationService.unpublish(full.id, 'draft');
      else await historyStationService.publish(full.id, action);
      toast.success(
        action === 'submit' ? 'Submitted for clearance' : action === 'draft' ? 'Returned to draft' : 'Published'
      );
      await load();
    } catch (err: unknown) {
      toast.error(getErrorMessage(err, 'Could not change how this station is published'));
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    if (!full) return;
    const ok = await confirm({
      title: 'Delete station',
      message: `Delete "${full.name}", its names over time and its change history? A station that anything names or is tagged with cannot be deleted: retire it or merge it into another from History settings instead.`,
      confirmLabel: 'Delete',
      cancelLabel: 'Keep it',
      variant: 'danger',
    });
    if (!ok) return;
    try {
      await historyStationService.deleteStation(full.id);
      toast.success('Deleted');
      void navigate('/history/stations');
    } catch (err: unknown) {
      toast.error(getErrorMessage(err, 'Could not delete this station'));
    }
  };

  return (
    <div className="mx-auto max-w-5xl p-4 sm:p-6">
      <Breadcrumbs
        items={[
          { label: 'History', path: '/history' },
          { label: 'Stations', path: '/history/stations' },
          { label: item.name },
        ]}
      />
      <div className="page-header mb-4 gap-3 sm:items-center">
        <div>
          <h1 className="page-header-title text-theme-text-primary text-2xl font-bold">{item.name}</h1>
          <div className="mt-1 flex flex-wrap items-center gap-2">
            {item.span && <span className="text-theme-text-secondary text-sm">{item.span}</span>}
            {full && <PublicationBadge level={full.publication_level} />}
            {item.is_retired && <span className="badge">Retired from the lists</span>}
            {full?.public_changes_pending && (
              <span className="text-theme-text-secondary text-sm">Changes awaiting public clearance</span>
            )}
          </div>
        </div>
        {full?.can_edit && (
          <div className="page-header-actions flex flex-wrap gap-2">
            <Link
              to={`/history/stations/${full.id}/edit`}
              className="btn-secondary inline-flex items-center gap-2 rounded-md px-3 py-2 text-sm"
            >
              <Edit2 className="h-4 w-4" aria-hidden="true" />
              Edit
            </Link>
            {full.publication_level === 'draft' && (
              <button
                type="button"
                onClick={() => void remove()}
                className="btn-secondary inline-flex items-center gap-2 rounded-md px-3 py-2 text-sm"
              >
                <Trash2 className="h-4 w-4" aria-hidden="true" />
                Delete
              </button>
            )}
          </div>
        )}
      </div>

      <div className="grid gap-6 lg:grid-cols-[1fr_20rem]">
        <div className="space-y-6">
          <div className="card p-4">
            <StationDetails item={item} />
          </div>
          <section aria-labelledby="station-timeline-heading" className="card p-4">
            <h2 id="station-timeline-heading" className="text-theme-text-primary mb-3 text-lg font-semibold">
              Timeline
            </h2>
            <TimelineList entries={timeline} emptyText="No dates or events recorded yet." />
          </section>
          {apparatus.items.length > 0 && (
            <section aria-labelledby="station-apparatus-heading" className="card p-4">
              <h2 id="station-apparatus-heading" className="text-theme-text-primary mb-3 text-lg font-semibold">
                Apparatus
              </h2>
              <ul className="divide-theme-surface-border divide-y text-sm">
                {apparatus.items.map((truck) => (
                  <li key={truck.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-1.5">
                    <Link
                      to={`/history/apparatus/${truck.id}`}
                      className="touch-target-phone link-underline text-theme-text-primary inline-flex items-center font-medium"
                    >
                      {truck.name}
                    </Link>
                    {truck.designations.length > 0 && (
                      <span className="text-theme-text-secondary">{truck.designations.join(', ')}</span>
                    )}
                    {truck.service_span && <span className="text-theme-text-secondary">{truck.service_span}</span>}
                    {truck.publication_level === 'draft' && <PublicationBadge level="draft" />}
                  </li>
                ))}
              </ul>
              <ShowMore list={apparatus} noun="apparatus" />
            </section>
          )}
          {media.items.length > 0 && (
            <section aria-labelledby="station-media-heading" className="card p-4">
              <h2 id="station-media-heading" className="text-theme-text-primary mb-3 text-lg font-semibold">
                Photos and media
              </h2>
              <ul className="thumb-grid">
                {media.items.map((photo) => (
                  <li key={photo.id}>
                    <MediaTile item={photo} />
                  </li>
                ))}
              </ul>
              <ShowMore list={media} noun="photos" />
            </section>
          )}
          {documents.items.length > 0 && (
            <section aria-labelledby="station-documents-heading" className="card p-4">
              <h2 id="station-documents-heading" className="text-theme-text-primary mb-3 text-lg font-semibold">
                Documents
              </h2>
              <ul className="thumb-grid">
                {documents.items.map((paper) => (
                  <li key={paper.id}>
                    <DocumentTile item={paper} />
                  </li>
                ))}
              </ul>
              <ShowMore list={documents} noun="documents" />
            </section>
          )}
          <RelatedArticles query={{ station_id: item.id }} headingId="station-articles-heading" />
        </div>

        {full && (
          <aside className="space-y-4">
            {(full.research_notes || full.facility_id) && (
              <section aria-labelledby="station-research-heading" className="card space-y-2 p-4">
                <h2 id="station-research-heading" className="text-theme-text-primary font-semibold">
                  Historian only
                </h2>
                {full.facility_id && (
                  <p className="text-theme-text-secondary text-sm">
                    {full.facility_label
                      ? `Linked to ${full.facility_label} in the Facilities module.`
                      : 'Linked to a Facilities record.'}{' '}
                    Nothing syncs from it.
                  </p>
                )}
                {full.research_notes && (
                  <p className="text-theme-text-primary text-sm whitespace-pre-wrap">{full.research_notes}</p>
                )}
              </section>
            )}
            <PublicationPanel
              record={full}
              noun="station"
              busy={busy}
              run={(action) => void run(action)}
              headingId="station-publish-heading"
            />
            <section aria-labelledby="station-history-heading" className="card p-4">
              <h2 id="station-history-heading" className="text-theme-text-primary mb-2 font-semibold">
                Change history
              </h2>
              <RevisionList personId={full.id} refreshKey={revisionKey} recordType="station" />
            </section>
          </aside>
        )}
      </div>
    </div>
  );
};

export default HistoryStationPage;
