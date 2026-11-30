/**
 * Public Website news posts
 *
 * Where a department writes the news its public website shows. A post is a
 * title and plain text; it is on the website only while it is published and
 * the News page is switched on (Public Website settings). Its address is cut
 * from its title when it is first saved and never changes, so the editor
 * shows it but does not offer to edit it.
 */

import React, { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router';
import toast from 'react-hot-toast';
import { Plus } from 'lucide-react';
import { AdminPageHeader } from '../../../components/admin/AdminPageHeader';
import { Modal } from '../../../components/Modal';
import { EmptyState, ErrorSummary, FormField, SkeletonText } from '../../../components/ux';
import { useConfirm } from '../../../contexts/ConfirmContext';
import { useFieldErrors, type FieldSpecs } from '../../../hooks/useFieldErrors';
import { useTimezone } from '../../../hooks/useTimezone';
import { formatDate } from '../../../utils/dateFormatting';
import { getErrorMessage } from '../../../utils/errorHandling';
import {
  createPublicSitePost,
  deletePublicSitePost,
  getPublicSiteSettings,
  listPublicSitePosts,
  updatePublicSitePost,
} from '../services/publicSiteApi';
import type { PublicSitePost, PublicSitePostStatus, PublicSitePostValues } from '../types/publicSite';

type PostField = 'title' | 'body';

// Mirrors the limits in backend/app/schemas/public_site.py.
const MAX_LENGTH: Record<PostField, number> = { title: 200, body: 20000 };

const FIELDS: FieldSpecs<PostField> = {
  title: { id: 'public-site-post-title', label: 'Title' },
  body: { id: 'public-site-post-body', label: 'Text' },
};

const BLANK: PublicSitePostValues = { title: '', body: '', status: 'draft' };

/** The post being edited, or 'new' while one is being written. */
type Editing = PublicSitePost | 'new' | null;

const PublicWebsiteNewsPage: React.FC = () => {
  const { confirm } = useConfirm();
  const tz = useTimezone();
  const [posts, setPosts] = useState<PublicSitePost[] | null>(null);
  const [total, setTotal] = useState(0);
  const [newsPageOn, setNewsPageOn] = useState<boolean | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState<Editing>(null);
  const [values, setValues] = useState<PublicSitePostValues>(BLANK);
  const [focusKey, setFocusKey] = useState(0);
  const { errors, formError, summary, clear, setError, setErrors, setFromApiError, focusFirst } =
    useFieldErrors(FIELDS);

  const load = useCallback(async () => {
    const [list, settings] = await Promise.all([listPublicSitePosts(), getPublicSiteSettings()]);
    setPosts(list.posts);
    setTotal(list.total);
    setNewsPageOn(settings.enabled && settings.show_news);
  }, []);

  useEffect(() => {
    let cancelled = false;
    load().catch((err: unknown) => {
      if (!cancelled) setLoadError(getErrorMessage(err, 'Unable to load the news posts'));
    });
    return () => {
      cancelled = true;
    };
  }, [load]);

  const open = (target: PublicSitePost | 'new') => {
    clear();
    setValues(target === 'new' ? BLANK : { title: target.title, body: target.body, status: target.status });
    setEditing(target);
  };

  const close = () => setEditing(null);

  const saved: PublicSitePostValues =
    editing && editing !== 'new' ? { title: editing.title, body: editing.body, status: editing.status } : BLANK;
  const dirty = values.title !== saved.title || values.body !== saved.body || values.status !== saved.status;

  const setText = (name: PostField, value: string) => {
    setValues((prev) => ({ ...prev, [name]: value }));
    setError(name, null);
  };

  const save = async () => {
    if (!editing) return;
    const payload: PublicSitePostValues = {
      title: values.title.trim(),
      body: values.body.trim(),
      status: values.status,
    };
    const missing = {
      ...(payload.title ? {} : { title: 'Give the post a title' }),
      ...(payload.body ? {} : { body: 'Write the post’s text' }),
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
      await load();
      close();
      toast.success(payload.status === 'published' ? 'Saved and published' : 'Saved as a draft');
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
      await updatePublicSitePost(post.id, { status });
      await load();
      toast.success(status === 'published' ? 'Published' : 'Taken back to draft');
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
      await load();
      toast.success('Post deleted');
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
      <div className="mx-auto max-w-4xl">
        {header}
        <p className="alert-warning rounded-md p-3 text-sm" role="alert">
          {loadError}
        </p>
      </div>
    );
  }

  if (!posts) {
    return (
      <div className="mx-auto max-w-4xl">
        {header}
        <div className="card space-y-3 p-4" aria-busy="true" aria-label="Loading the news posts">
          <SkeletonText className="w-48" />
          <SkeletonText className="w-full" />
        </div>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-4xl">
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
                    {post.status === 'published'
                      ? `Published ${formatDate(post.published_at, tz)}`
                      : post.published_at
                        ? `Draft, first published ${formatDate(post.published_at, tz)}`
                        : 'Draft'}
                  </p>
                  <p className="text-theme-text-muted mt-1 text-sm break-all">Address: /news/{post.slug}</p>
                </div>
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
                  <button type="button" className="btn-secondary" disabled={busy} onClick={() => void remove(post)}>
                    Delete<span className="sr-only">: {post.title}</span>
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}

        {total > posts.length && (
          <p className="text-theme-text-muted text-sm" role="note">
            Showing the newest {posts.length} of {total} posts.
          </p>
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
                : 'The post’s address is made from this title when it is first saved, and does not change after.'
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
          <FormField
            id={FIELDS.body.id}
            label={FIELDS.body.label}
            required
            hint="Plain text. Leave a blank line between paragraphs."
            error={errors.body}
            maxLength={MAX_LENGTH.body}
            count={values.body.length}
          >
            {(field) => (
              <textarea
                {...field}
                rows={10}
                className="form-input"
                value={values.body}
                disabled={busy}
                onChange={(event) => setText('body', event.target.value)}
              />
            )}
          </FormField>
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
        </div>
      </Modal>
    </div>
  );
};

export default PublicWebsiteNewsPage;
