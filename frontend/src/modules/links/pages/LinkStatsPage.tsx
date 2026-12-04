/**
 * One short link's clicks (`links.view`): the daily count, distinct visitors,
 * and where the clicks came from, over a chosen window.
 *
 * Every figure here is the server's. The window, the day boundaries (the
 * department's timezone) and what counts as a person rather than a crawler
 * are decided there, so this screen and the CSV export agree.
 */

import React, { useEffect, useState } from 'react';
import { useParams } from 'react-router';
import toast from 'react-hot-toast';
import { Bot, Copy, Download, MousePointerClick, Pencil, QrCode, Users } from 'lucide-react';
import { Breadcrumbs, KpiTile, SkeletonPage } from '../../../components/ux';
import { useTimezone } from '../../../hooks/useTimezone';
import { useAuthStore } from '../../../stores/authStore';
import { copyToClipboard } from '../../../utils/clipboard';
import { formatNumber, formatShortDateTime } from '../../../utils/dateFormatting';
import { getErrorMessage } from '../../../utils/errorHandling';
import { saveFile } from '../../../utils/fileDownload';
import ClickBreakdown from '../components/ClickBreakdown';
import ClicksChart from '../components/ClicksChart';
import ShortLinkFormModal from '../components/ShortLinkFormModal';
import ShortLinkQrDialog from '../components/ShortLinkQrDialog';
import { linksService } from '../services/api';
import type { ShortLinkStats } from '../types';
import { LINK_STATE_BADGES, LINK_STATE_LABELS, STATS_RANGES, linkState, shortUrl } from '../utils/shortLinks';

const DEVICE_LABELS: Record<string, string> = {
  mobile: 'Phone',
  tablet: 'Tablet',
  desktop: 'Computer',
};

const DEFAULT_DAYS = 30;

const LinkStatsPage: React.FC = () => {
  const { linkId = '' } = useParams<{ linkId: string }>();
  const tz = useTimezone();
  const { checkPermission } = useAuthStore();
  const canManage = checkPermission('links.manage');

  const [days, setDays] = useState<number>(DEFAULT_DAYS);
  const [stats, setStats] = useState<ShortLinkStats | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const [isEditing, setIsEditing] = useState(false);
  const [showQr, setShowQr] = useState(false);
  const [isExporting, setIsExporting] = useState(false);

  useEffect(() => {
    let cancelled = false;
    linksService
      .stats(linkId, days)
      .then((result) => {
        if (cancelled) return;
        setStats(result);
        setError(null);
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(getErrorMessage(err, 'Unable to load this link.'));
      });
    return () => {
      cancelled = true;
    };
  }, [linkId, days, reloadKey]);

  if (!stats && !error) return <SkeletonPage />;

  const trail = [{ label: 'Short Links', path: '/links' }, { label: stats ? `/go/${stats.link.code}` : 'Link' }];

  if (!stats) {
    return (
      <div className="mx-auto max-w-5xl p-4 sm:p-6">
        <Breadcrumbs items={trail} />
        <p role="alert" className="alert-danger text-sm">
          {error}
        </p>
      </div>
    );
  }

  const { link } = stats;
  const state = linkState(link);
  const url = shortUrl(link);

  const copy = async () => {
    try {
      await copyToClipboard(url);
      toast.success('Short link copied');
    } catch {
      toast.error('Unable to copy. Select the link and copy it by hand.');
    }
  };

  const exportCsv = async () => {
    setIsExporting(true);
    try {
      saveFile(await linksService.exportClicks(link));
    } catch (err: unknown) {
      toast.error(getErrorMessage(err, 'Unable to export the clicks.'));
    } finally {
      setIsExporting(false);
    }
  };

  return (
    <div className="mx-auto max-w-5xl p-4 sm:p-6">
      <Breadcrumbs items={trail} />
      <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 grow basis-64 space-y-1">
          <h1 className="text-theme-text-primary flex flex-wrap items-center gap-2 text-2xl font-bold">
            <span className="break-all">{link.title || `/go/${link.code}`}</span>
            <span className={`badge ${LINK_STATE_BADGES[state]}`}>{LINK_STATE_LABELS[state]}</span>
          </h1>
          <p className="text-theme-text-primary text-sm break-all">{url}</p>
          <p className="text-theme-text-secondary text-sm break-all">
            <span className="text-theme-text-muted">Goes to </span>
            {link.destination_url}
          </p>
          <p className="text-theme-text-muted text-xs">
            {formatNumber(link.click_count)} {link.click_count === 1 ? 'click' : 'clicks'} since it was created
            {link.last_clicked_at ? ` · last ${formatShortDateTime(link.last_clicked_at, tz)}` : ''}
            {link.expires_at
              ? ` · ${state === 'expired' ? 'expired' : 'expires'} ${formatShortDateTime(link.expires_at, tz)}`
              : ''}
          </p>
        </div>
        <div className="flex max-w-full shrink-0 flex-wrap items-center gap-2">
          <button type="button" className="btn-secondary inline-flex items-center gap-2" onClick={() => void copy()}>
            <Copy className="h-4 w-4" aria-hidden="true" />
            Copy link
          </button>
          <button
            type="button"
            className="btn-secondary inline-flex items-center gap-2"
            onClick={() => setShowQr(true)}
          >
            <QrCode className="h-4 w-4" aria-hidden="true" />
            QR code
          </button>
          {canManage && (
            <button
              type="button"
              className="btn-secondary inline-flex items-center gap-2"
              onClick={() => setIsEditing(true)}
            >
              <Pencil className="h-4 w-4" aria-hidden="true" />
              Edit
            </button>
          )}
        </div>
      </div>

      {error && (
        <p role="alert" className="alert-danger mb-4 text-sm">
          {error}
        </p>
      )}

      <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
        <div>
          <label htmlFor="link-stats-range" className="form-label">
            Period
          </label>
          <select
            id="link-stats-range"
            className="form-input w-48"
            value={days}
            onChange={(e) => setDays(Number(e.target.value))}
          >
            {STATS_RANGES.map((range) => (
              <option key={range.days} value={range.days}>
                {range.label}
              </option>
            ))}
          </select>
        </div>
        <button
          type="button"
          className="btn-secondary inline-flex items-center gap-2"
          onClick={() => void exportCsv()}
          disabled={isExporting}
        >
          <Download className="h-4 w-4" aria-hidden="true" />
          {isExporting ? 'Exporting…' : 'Export clicks (CSV)'}
        </button>
      </div>

      <div className="mb-4 grid grid-cols-1 gap-3 sm:grid-cols-3">
        <KpiTile
          label="Clicks"
          value={formatNumber(stats.total_clicks)}
          icon={<MousePointerClick className="h-5 w-5 text-blue-700 dark:text-blue-300" aria-hidden="true" />}
          iconBgClass="bg-blue-100 dark:bg-blue-500/20"
        />
        <KpiTile
          label="Visitors"
          value={formatNumber(stats.unique_visitors)}
          icon={<Users className="h-5 w-5 text-green-700 dark:text-green-300" aria-hidden="true" />}
          iconBgClass="bg-green-100 dark:bg-green-500/20"
        />
        <KpiTile
          label="Automated visits"
          value={formatNumber(stats.bot_hits)}
          icon={<Bot className="h-5 w-5 text-slate-700 dark:text-slate-300" aria-hidden="true" />}
          iconBgClass="bg-slate-200 dark:bg-slate-500/20"
        />
      </div>
      <p className="text-theme-text-muted mb-4 text-xs">
        Visitors is an estimate: the same person on the same device counts once a day. Automated visits are link
        previews and crawlers, and are left out of every other figure. No visitor&apos;s address is stored, and click
        detail is kept for {formatNumber(stats.retention_days)} days.
      </p>

      <section className="card mb-4 p-4">
        <h2 className="text-theme-text-primary mb-3 text-sm font-semibold">Clicks per day</h2>
        <ClicksChart series={stats.series} />
      </section>

      <div className="card-grid">
        <ClickBreakdown title="Where clicks came from" rows={stats.referrers} emptyText="No clicks in this period." />
        <ClickBreakdown
          title="Devices"
          rows={stats.devices}
          labels={DEVICE_LABELS}
          emptyText="No clicks in this period."
        />
        <ClickBreakdown title="Browsers" rows={stats.browsers} emptyText="No clicks in this period." />
        <ClickBreakdown title="Systems" rows={stats.operating_systems} emptyText="No clicks in this period." />
      </div>

      {isEditing && (
        <ShortLinkFormModal
          link={link}
          onClose={() => setIsEditing(false)}
          onSaved={() => {
            setIsEditing(false);
            setReloadKey((key) => key + 1);
          }}
        />
      )}
      {showQr && <ShortLinkQrDialog link={link} onClose={() => setShowQr(false)} />}
    </div>
  );
};

export default LinkStatsPage;
