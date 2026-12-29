/**
 * Public Website news posts
 *
 * Where a department writes the news its public website shows. A post is a
 * title and plain text; it is on the website only while it is published and
 * the News page is switched on (Public Website settings). Its address is cut
 * from its title when it is first saved and never changes, so the editor
 * shows it but does not offer to edit it.
 *
 * A published post may be given a time to appear. Until then it is saved as
 * published but is on no page; nothing has to run for it to appear.
 */

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router';
import toast from 'react-hot-toast';
import { Plus } from 'lucide-react';
import { AdminPageHeader } from '../../../components/admin/AdminPageHeader';
import { Modal } from '../../../components/Modal';
import { EmptyState, ErrorSummary, FormField, SkeletonText } from '../../../components/ux';
import { useConfirm } from '../../../contexts/ConfirmContext';
import { useFieldErrors, type FieldSpecs } from '../../../hooks/useFieldErrors';
import { useTimezone } from '../../../hooks/useTimezone';
import { formatDate, formatDateTime, formatForDateTimeInput, localToUTC } from '../../../utils/dateFormatting';
import { getErrorMessage } from '../../../utils/errorHandling';
import { PageTextEditor } from '../components/PageTextEditor';
import { PhotoControl } from '../components/PhotoControl';
import { PreviewButton } from '../components/PreviewButton';
import {
  createPublicSitePost,
  deletePublicSitePost,
  deletePublicSitePostPhoto,
  getPublicSiteSettings,
  listPublicSitePosts,
  savePublicSitePostPhoto,
  updatePublicSitePost,
} from '../services/publicSiteApi';
import { postPreviewUrl } from '../services/publicSitePreview';
import { NO_ELEMENTS, type ElementSources } from '../pageText';
import { elementSources } from '../websiteEditor';
import type { PublicSitePost, PublicSitePostStatus, PublicSitePostValues } from '../types/publicSite';

type PostField = 'title' | 'body' | 'publishAt';

// Mirrors the limits in backend/app/schemas/public_site.py.
const MAX_LENGTH: Record<'title' | 'body', number> = { title: 200, body: 20000 };

const FIELDS: FieldSpecs<PostField> = {
  title: { id: 'public-site-post-title', label: 'Title' },
  body: { id: 'public-site-post-body', label: 'Text' },
  publishAt: { id: 'public-site-post-publish-at', label: 'Appears on the website' },
};

/** What the editor holds. `publishAt` is a date-time input's value in the department's time zone; '' is "now". */
interface EditorValues {
  title: string;
  body: string;
  status: PublicSitePostStatus;
  publishAt: string;
}

const BLANK: EditorValues = { title: '', body: '', status: 'draft', publishAt: '' };

/**
 * Whether the post can still be given a time. One that has been on the
 * website keeps its date (the backend refuses a new one), so the editor does
 * not offer the field for it.
 */
const canBeTimed = (post: PublicSitePost | 'new'): boolean =>
  post === 'new' || post.published_at === null || post.scheduled;

/** The post being edited, or 'new' while one is being written. */
type Editing = PublicSitePost | 'new' | null;

/** A post written since the last page was read shifts the next one down. */
const appendNew = (rows: PublicSitePost[], next: PublicSitePost[]): PublicSitePost[] => {
  const seen = new Set(rows.map((post) => post.id));
  return [...rows, ...next.filter((post) => !seen.has(post.id))];
};

const PublicWebsiteNewsPage: React.FC = () => {
  const { confirm } = useConfirm();
  const tz = useTimezone();
  const [posts, setPosts] = useState<PublicSitePost[] | null>(null);
  const [total, setTotal] = useState(0);
  const [newsPageOn, setNewsPageOn] = useState<boolean | null>(null);
  const [sources, setSources] = useState<ElementSources>(NO_ELEMENTS);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [editing, setEditing] = useState<Editing>(null);
  const [values, setValues] = useState<EditorValues>(BLANK);
  const [focusKey, setFocusKey] = useState(0);
  // Bumped by "Try again".
  const [attempt, setAttempt] = useState(0);
  const { errors, formError, summary, clear, setError, setErrors, setFromApiError, focusFirst } =
    useFieldErrors(FIELDS);

  // How many posts the officer has paged down to. A save re-reads all of them,
  // so an old post edited on page two is still on screen afterwards.
  const shown = useRef(0);

  const show = useCallback((rows: PublicSitePost[], count: number) => {
    shown.current = rows.length;
    setPosts(rows);
    setTotal(count);
  }, []);

  const load = useCallback(async () => {
    const [first, settings] = await Promise.all([listPublicSitePosts(), getPublicSiteSettings()]);
    let page = first;
    let rows = first.posts;
    while (page.posts.length > 0 && rows.length < Math.min(shown.current, page.total)) {
      page = await listPublicSitePosts(rows.length);
      const grown = appendNew(rows, page.posts);
      if (grown.length === rows.length) break;
      rows = grown;
    }
    show(rows, page.total);
    setNewsPageOn(settings.enabled && settings.show_news);
    setSources(elementSources(settings));
  }, [show]);

  useEffect(() => {
    let cancelled = false;
    setLoadError(null);
    load().catch((err: unknown) => {
      if (!cancelled) setLoadError(getErrorMessage(err, 'Unable to load the news posts'));
    });
    return () => {
      cancelled = true;
    };
  }, [load, attempt]);

  const loadMore = async () => {
    if (!posts) return;
    setLoadingMore(true);
    try {
      const page = await listPublicSitePosts(posts.length);
      show(appendNew(posts, page.posts), page.total);
    } catch (err: unknown) {
      toast.error(getErrorMessage(err, 'Unable to load more posts'));
    } finally {
      setLoadingMore(false);
    }
  };

  const valuesOf = (post: PublicSitePost): EditorValues => ({
    title: post.title,
    body: post.body,
    status: post.status,
    publishAt: post.scheduled ? formatForDateTimeInput(post.published_at, tz) : '',
  });

  const open = (target: PublicSitePost | 'new') => {
    clear();
    setValues(target === 'new' ? BLANK : valuesOf(target));
    setEditing(target);
  };

  const close = () => setEditing(null);

  const saved: EditorValues = editing && editing !== 'new' ? valuesOf(editing) : BLANK;
  const timed = editing !== null && canBeTimed(editing) && values.status === 'published';
  const dirty =
    values.title !== saved.title ||
    values.body !== saved.body ||
    values.status !== saved.status ||
    (timed && values.publishAt !== saved.publishAt);

  const setText = (name: PostField, value: string) => {
    setValues((prev) => ({ ...prev, [name]: value }));
    setError(name, null);
  };

  // After a write has succeeded. Its own failure is reported as what it is: told
  // that the post was not saved, somebody saves it a second time.
  const reread = async () => {
    try {
      await load();
    } catch {
      toast.error('The list could not be read again. Reload the page to see the change.');
    }
  };

  const save = async () => {
    if (!editing) return;
    const publishAt = timed && values.publishAt ? localToUTC(values.publishAt, tz) : null;
    const payload: PublicSitePostValues = {
      title: values.title.trim(),
      body: values.body.trim(),
      status: values.status,
      // Sent only where a time can apply. null publishes now, which is also
      // how a waiting post's time is taken off.
      ...(timed ? { publish_at: publishAt } : {}),
    };
    const waits = publishAt !== null && new Date(publishAt).getTime() > Date.now();
    const missing = {
      ...(payload.title ? {} : { title: 'Give the post a title' }),
      ...(payload.body ? {} : { body: 'Write the post’s text' }),
      ...(publishAt !== null && !waits
        ? { publishAt: 'Choose a time that is still to come, or leave this empty to publish now' }
        : {}),
    };
    if (Object.keys(missing).length > 0) {
      setErrors(missing);
      focusFirst(missing);
      return;
    }
    setBusy(true);
    clear();
    try {
      if (editing === 'new') {
        await createPublicSitePost(payload);
      } else {
        await updatePublicSitePost(editing.id, payload);
      }
      close();
      if (waits) {
        toast.success(`Saved. It will appear on ${formatDateTime(publishAt, tz)}`);
      } else {
        toast.success(payload.status === 'published' ? 'Saved and published' : 'Saved as a draft');
      }
      await reread();
    } catch (err: unknown) {
      setFromApiError(err, 'Could not save the post');
      setFocusKey((key) => key + 1);
    } finally {
      setBusy(false);
    }
  };

  const setStatus = async (post: PublicSitePost, status: PublicSitePostStatus) => {
    setBusy(true);
    try {
      // "Publish now" on a waiting post: the null takes its time off.
      await updatePublicSitePost(post.id, post.scheduled && status === 'published' ? { publish_at: null } : { status });
      toast.success(status === 'published' ? 'Published' : 'Taken back to draft');
      await reread();
    } catch (err: unknown) {
      toast.error(getErrorMessage(err, 'Could not change the post'));
    } finally {
      setBusy(false);
    }
  };

  const remove = async (post: PublicSitePost) => {
    const ok = await confirm({
      title: 'Delete this post?',
      message: `“${post.title}” is removed for good, and its address stops working for anyone who has the link.`,
      confirmLabel: 'Delete post',
      cancelLabel: 'Keep it',
      variant: 'danger',
    });
    if (!ok) return;
    setBusy(true);
    try {
      await deletePublicSitePost(post.id);
      toast.success('Post deleted');
      await reread();
    } catch (err: unknown) {
      toast.error(getErrorMessage(err, 'Could not delete the post'));
    } finally {
      setBusy(false);
    }
  };

  const header = (
    <div className="pb-6">
      <AdminPageHeader
        title="Website News"
        description="Posts for the News page of your public website"
        actions={
          posts ? (
            <button type="button" className="btn-primary inline-flex items-center gap-2" onClick={() => open('new')}>
              <Plus className="h-4 w-4" aria-hidden="true" />
              New post
            </button>
          ) : null
        }
      />
    </div>
  );

  if (loadError) {
    return (
      <div className="max-w-4xl">
        {header}
        <div className="alert-warning rounded-md p-3 text-sm" role="alert">
          <p>{loadError}</p>
          <button type="button" className="btn-secondary mt-3" onClick={() => setAttempt((n) => n + 1)}>
            Try again
          </button>
        </div>
      </div>
    );
  }

  if (!posts) {
    return (
      <div className="max-w-4xl">
        {header}
        <div className="card space-y-3 p-4" role="status" aria-label="Loading the news posts" data-loading-indicator="">
          <SkeletonText className="w-48" />
          <SkeletonText className="w-full" />
        </div>
      </div>
    );
  }

  return (
    <div className="max-w-4xl">
      {header}

      <div className="space-y-4">
        {newsPageOn === false && (
          <p className="alert-warning rounded-md p-3 text-sm" role="note">
            No post is on the website right now: the website is not published, or its News page is switched off.{' '}
            <Link to="/admin/public-website" className="font-semibold underline">
              Open Public Website settings
            </Link>
          </p>
        )}

        {posts.length === 0 ? (
          <EmptyState
            title="No posts yet"
            description="Write the first one. It stays a draft until you publish it."
            actions={[{ label: 'New post', onClick: () => open('new') }]}
          />
        ) : (
          <ul className="space-y-3">
            {posts.map((post) => (
              <li key={post.id} className="card space-y-3 p-4">
                <div className="min-w-0">
                  <h2 className="text-theme-text-primary text-lg font-semibold break-words">{post.title}</h2>
                  <p className="text-theme-text-secondary mt-1 text-sm">
                    {post.scheduled
                      ? `Scheduled for ${formatDateTime(post.published_at, tz)}. Not on the website until then.`
                      : post.status === 'published'
                        ? `Published ${formatDate(post.published_at, tz)}`
                        : post.published_at
                          ? `Draft, first published ${formatDate(post.published_at, tz)}`
                          : 'Draft'}
                  </p>
                  <p className="text-theme-text-muted mt-1 text-sm break-all">Address: /news/{post.slug}</p>
                </div>
                <PhotoControl
                  id={`public-site-post-photo-${post.id}`}
                  place={post.title}
                  photo={post.photo}
                  disabled={busy}
                  save={(values) => savePublicSitePostPhoto(post.id, values)}
                  remove={() => deletePublicSitePostPhoto(post.id)}
                  onChange={(photo) =>
                    setPosts(
                      (prev) => prev && prev.map((other) => (other.id === post.id ? { ...other, photo } : other))
                    )
                  }
                />
                <div className="flex flex-wrap gap-2">
                  <button type="button" className="btn-secondary" disabled={busy} onClick={() => open(post)}>
                    Edit<span className="sr-only">: {post.title}</span>
                  </button>
                  <button
                    type="button"
                    className="btn-secondary"
                    disabled={busy}
                    onClick={() => void setStatus(post, post.status === 'published' ? 'draft' : 'published')}
                  >
                    {post.status === 'published' ? 'Take back to draft' : 'Publish'}
                    <span className="sr-only">: {post.title}</span>
                  </button>
                  {(post.status === 'draft' || post.scheduled) && (
                    <PreviewButton url={postPreviewUrl(post.id)} label="Preview" subject={post.title} disabled={busy} />
                  )}
                  {post.scheduled && (
                    <button
                      type="button"
                      className="btn-secondary"
                      disabled={busy}
                      onClick={() => void setStatus(post, 'published')}
                    >
                      Publish now<span className="sr-only">: {post.title}</span>
                    </button>
                  )}
                  <button type="button" className="btn-secondary" disabled={busy} onClick={() => void remove(post)}>
                    Delete<span className="sr-only">: {post.title}</span>
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}

        {total > posts.length && (
          <div className="flex flex-wrap items-center gap-3">
            <p className="text-theme-text-muted text-sm" role="note">
              Showing the newest {posts.length} of {total} posts.
            </p>
            <button
              type="button"
              className="btn-secondary"
              disabled={busy || loadingMore}
              onClick={() => void loadMore()}
            >
              {loadingMore ? 'Loading…' : 'Load more'}
            </button>
          </div>
        )}
      </div>

      <Modal
        isOpen={editing !== null}
        onClose={close}
        title={editing === 'new' ? 'New post' : 'Edit post'}
        size="lg"
        isDirty={dirty}
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          void save();
        }}
        footer={
          <div className="flex flex-wrap justify-end gap-2">
            <button type="submit" className="btn-primary" disabled={busy || !dirty}>
              {busy ? 'Saving…' : 'Save'}
            </button>
          </div>
        }
      >
        <div className="space-y-4">
          <ErrorSummary items={summary} formError={formError} focusKey={focusKey} title="This could not be saved" />
          <FormField
            id={FIELDS.title.id}
            label={FIELDS.title.label}
            required
            hint={
              editing && editing !== 'new'
                ? `The post stays at /news/${editing.slug} whatever its title becomes.`
                : 'The post’s address is made from this title when it is first saved, and does not change after. A photo can be added once it is saved.'
            }
            error={errors.title}
            maxLength={MAX_LENGTH.title}
            count={values.title.length}
          >
            {(field) => (
              <input
                {...field}
                type="text"
                className="form-input"
                value={values.title}
                disabled={busy}
                onChange={(event) => setText('title', event.target.value)}
              />
            )}
          </FormField>
          <PageTextEditor
            id={FIELDS.body.id}
            label={FIELDS.body.label}
            required
            hint="Plain text. Leave a blank line between paragraphs."
            error={errors.body}
            maxLength={MAX_LENGTH.body}
            rows={10}
            value={values.body}
            disabled={busy}
            sources={sources}
            onChange={(value) => setText('body', value)}
          />
          <FormField
            id="public-site-post-status"
            label="Status"
            hint="A draft is not on the website. A published post is, while the News page is switched on."
          >
            {(field) => (
              <select
                {...field}
                className="form-input"
                value={values.status}
                disabled={busy}
                onChange={(event) =>
                  setValues((prev) => ({ ...prev, status: event.target.value === 'published' ? 'published' : 'draft' }))
                }
              >
                <option value="draft">Draft</option>
                <option value="published">Published</option>
              </select>
            )}
          </FormField>
          {timed && (
            <FormField
              id={FIELDS.publishAt.id}
              label={<>{FIELDS.publishAt.label} (optional)</>}
              hint={`Leave this empty to publish now. Set a date and time to keep the post off the website until then. Times are in ${tz}.`}
              error={errors.publishAt}
            >
              {(field) => (
                <input
                  {...field}
                  type="datetime-local"
                  className="form-input"
                  value={values.publishAt}
                  disabled={busy}
                  onChange={(event) => {
                    setValues((prev) => ({ ...prev, publishAt: event.target.value }));
                    setError('publishAt', null);
                  }}
                />
              )}
            </FormField>
          )}
        </div>
      </Modal>
    </div>
  );
};

export default PublicWebsiteNewsPage;
