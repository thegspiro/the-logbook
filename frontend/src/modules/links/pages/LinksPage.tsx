/**
 * The department's short links (`links.view`; changing them needs
 * `links.manage`).
 *
 * A list of cards rather than a table: a destination address is long, and a
 * card lets it wrap instead of pushing the actions off a phone's screen.
 */

import React, { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router';
import toast from 'react-hot-toast';
import { BarChart3, Copy, Link2, Pencil, Plus, QrCode, Search, Trash2 } from 'lucide-react';
import { EmptyState, SkeletonPage } from '../../../components/ux';
import { useConfirm } from '../../../contexts/ConfirmContext';
import { useTimezone } from '../../../hooks/useTimezone';
import { useAuthStore } from '../../../stores/authStore';
import { copyToClipboard } from '../../../utils/clipboard';
import { formatNumber, formatShortDateTime } from '../../../utils/dateFormatting';
import { getErrorMessage } from '../../../utils/errorHandling';
import ShortLinkFormModal from '../components/ShortLinkFormModal';
import ShortLinkQrDialog from '../components/ShortLinkQrDialog';
import { linksService } from '../services/api';
import type { ShortLink } from '../types';
import { LINK_STATE_BADGES, LINK_STATE_LABELS, linkState, shortUrl } from '../utils/shortLinks';

const LinksPage: React.FC = () => {
  const tz = useTimezone();
  const { checkPermission } = useAuthStore();
  const canManage = checkPermission('links.manage');
  const { confirm } = useConfirm();

  const [links, setLinks] = useState<ShortLink[]>([]);
  const [total, setTotal] = useState(0);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [searchInput, setSearchInput] = useState('');
  const [search, setSearch] = useState('');
  const [editing, setEditing] = useState<ShortLink | null>(null);
  const [isFormOpen, setIsFormOpen] = useState(false);
  const [qrFor, setQrFor] = useState<ShortLink | null>(null);

  const load = useCallback(async (term: string) => {
    try {
      const result = await linksService.list(term);
      setLinks(result.items);
      setTotal(result.total);
      setError(null);
    } catch (err: unknown) {
      setError(getErrorMessage(err, 'Unable to load the links. Try again.'));
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    void load(search);
  }, [load, search]);

  const openForm = (link: ShortLink | null) => {
    setEditing(link);
    setIsFormOpen(true);
  };

  const handleSaved = () => {
    setIsFormOpen(false);
    // Re-read rather than splice: the server's order and totals are the truth.
    void load(search);
  };

  const copy = async (link: ShortLink) => {
    try {
      await copyToClipboard(shortUrl(link));
      toast.success('Short link copied');
    } catch {
      toast.error('Unable to copy. Select the link and copy it by hand.');
    }
  };

  const requestDelete = async (link: ShortLink) => {
    const ok = await confirm({
      title: `Delete /go/${link.code}?`,
      message:
        'The link stops working at once, including anywhere it is already printed or posted, and its click history is deleted. To pause it instead, edit the link and switch it off.',
      confirmLabel: 'Delete link',
      cancelLabel: 'Keep link',
      variant: 'danger',
    });
    if (!ok) return;
    try {
      await linksService.remove(link.id);
      toast.success('Link deleted');
      void load(search);
    } catch (err: unknown) {
      toast.error(getErrorMessage(err, 'Unable to delete the link.'));
    }
  };

  if (isLoading) return <SkeletonPage />;

  return (
    <div className="mx-auto max-w-5xl p-4 sm:p-6">
      <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 grow basis-64">
          <h1 className="text-theme-text-primary flex items-center gap-2 text-2xl font-bold">
            <Link2 className="h-6 w-6 shrink-0" aria-hidden="true" />
            Short Links
          </h1>
          <p className="text-theme-text-muted mt-1 text-sm">
            Short addresses on your own site for flyers, signs and social posts, with a count of how often each is used.
            No visitor&apos;s address is stored.
          </p>
        </div>
        {canManage && (
          <button type="button" className="btn-primary inline-flex items-center gap-2" onClick={() => openForm(null)}>
            <Plus className="h-4 w-4" aria-hidden="true" />
            New link
          </button>
        )}
      </div>

      <form
        role="search"
        className="mb-4 flex flex-wrap items-end gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          setSearch(searchInput.trim());
        }}
      >
        <div className="min-w-0 grow basis-56">
          <label htmlFor="links-search" className="form-label">
            Search links
          </label>
          <input
            id="links-search"
            type="search"
            className="form-input"
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            placeholder="Short name, label or address"
          />
        </div>
        <button type="submit" className="btn-secondary inline-flex items-center gap-2">
          <Search className="h-4 w-4" aria-hidden="true" />
          Search
        </button>
      </form>

      {error && (
        <p role="alert" className="alert-danger mb-4 text-sm">
          {error}
        </p>
      )}

      {error && links.length === 0 ? null : links.length === 0 ? (
        search ? (
          <EmptyState icon={Search} title="No links match" description={`Nothing matches "${search}".`} />
        ) : (
          <EmptyState
            icon={Link2}
            title="No short links yet"
            description={
              canManage
                ? 'Create one for the next flyer or sign, and see how many people use it.'
                : 'Links your department creates appear here.'
            }
          />
        )
      ) : (
        <>
          {total > links.length && (
            <p className="text-theme-text-muted mb-2 text-xs">
              Showing the newest {formatNumber(links.length)} of {formatNumber(total)}. Search to find an older one.
            </p>
          )}
          <ul className="space-y-3" aria-label="Short links">
            {links.map((link) => {
              const state = linkState(link);
              const name = link.title || `/go/${link.code}`;
              return (
                <li key={link.id} className="card flex flex-wrap items-start justify-between gap-3 p-4">
                  <div className="min-w-0 grow basis-64 space-y-1">
                    <p className="text-theme-text-primary flex flex-wrap items-center gap-2 font-semibold">
                      <Link
                        to={`/links/${link.id}`}
                        className="touch-target-phone link-underline inline-flex items-center break-all"
                      >
                        {name}
                      </Link>
                      <span className={`badge ${LINK_STATE_BADGES[state]}`}>{LINK_STATE_LABELS[state]}</span>
                    </p>
                    <p className="text-theme-text-primary text-sm break-all">{shortUrl(link)}</p>
                    <p className="text-theme-text-secondary text-sm break-all">
                      <span className="text-theme-text-muted">Goes to </span>
                      {link.destination_url}
                    </p>
                    <p className="text-theme-text-muted text-xs">
                      {formatNumber(link.click_count)} {link.click_count === 1 ? 'click' : 'clicks'}
                      {link.last_clicked_at ? ` · last ${formatShortDateTime(link.last_clicked_at, tz)}` : ''}
                      {link.expires_at
                        ? ` · ${state === 'expired' ? 'expired' : 'expires'} ${formatShortDateTime(link.expires_at, tz)}`
                        : ''}
                    </p>
                  </div>
                  <div className="flex shrink-0 flex-wrap items-center gap-1">
                    <button
                      type="button"
                      className="btn-icon"
                      onClick={() => void copy(link)}
                      aria-label={`Copy short link for ${name}`}
                      title="Copy short link"
                    >
                      <Copy className="h-4 w-4" aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      className="btn-icon"
                      onClick={() => setQrFor(link)}
                      aria-label={`QR code for ${name}`}
                      title="QR code"
                    >
                      <QrCode className="h-4 w-4" aria-hidden="true" />
                    </button>
                    <Link
                      to={`/links/${link.id}`}
                      className="btn-icon"
                      aria-label={`Clicks for ${name}`}
                      title="Clicks"
                    >
                      <BarChart3 className="h-4 w-4" aria-hidden="true" />
                    </Link>
                    {canManage && (
                      <>
                        <button
                          type="button"
                          className="btn-icon"
                          onClick={() => openForm(link)}
                          aria-label={`Edit ${name}`}
                          title="Edit"
                        >
                          <Pencil className="h-4 w-4" aria-hidden="true" />
                        </button>
                        <button
                          type="button"
                          className="btn-icon"
                          onClick={() => void requestDelete(link)}
                          aria-label={`Delete ${name}`}
                          title="Delete"
                        >
                          <Trash2 className="h-4 w-4" aria-hidden="true" />
                        </button>
                      </>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        </>
      )}

      {isFormOpen && (
        <ShortLinkFormModal
          key={editing?.id ?? 'new'}
          link={editing}
          onClose={() => setIsFormOpen(false)}
          onSaved={handleSaved}
        />
      )}
      {qrFor && <ShortLinkQrDialog link={qrFor} onClose={() => setQrFor(null)} />}
    </div>
  );
};

export default LinksPage;
