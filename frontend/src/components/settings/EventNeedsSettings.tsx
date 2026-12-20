/**
 * A member's saved dietary restrictions and accessibility needs (owner
 * decision 2026-12-02). Kept on the profile so every RSVP starts filled in;
 * an RSVP that changes them changes them here too. Read and written only
 * through /users/me/event-needs, which is never cached: an accessibility need
 * can be medical.
 */

import React, { useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import { userService } from '../../services/api';
import { getErrorMessage } from '../../utils/errorHandling';
import { RSVP_NEEDS_RETENTION_DAYS } from '../../constants/config';
import { FormField } from '../ux';

/** The server's limit, the same as the RSVP fields they are copied into. */
const NEEDS_MAX_LENGTH = 500;

export const EventNeedsSettings: React.FC = () => {
  const [dietary, setDietary] = useState('');
  const [accessibility, setAccessibility] = useState('');
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let cancelled = false;
    userService
      .getMyEventNeeds()
      .then((needs) => {
        if (cancelled) return;
        setDietary(needs.dietary_restrictions ?? '');
        setAccessibility(needs.accessibility_needs ?? '');
      })
      .catch((err: unknown) => {
        if (!cancelled) setLoadError(getErrorMessage(err, 'Your saved needs could not be loaded.'));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      // A blank box clears the saved value: an explicit null, not an omitted
      // key, since the body replaces both (pitfall #1's update rule).
      const saved = await userService.setMyEventNeeds({
        dietary_restrictions: dietary.trim() || null,
        accessibility_needs: accessibility.trim() || null,
      });
      setDietary(saved.dietary_restrictions ?? '');
      setAccessibility(saved.accessibility_needs ?? '');
      toast.success('Saved');
    } catch (err: unknown) {
      toast.error(getErrorMessage(err, 'Your needs could not be saved.'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-theme-text-primary mb-4 text-xl font-semibold">Event Needs</h2>
        <p className="text-theme-text-secondary mb-4 text-sm">
          What events should know about you. Your RSVP starts with these, so you only type them once.
        </p>
        <div className="alert-info mb-6 text-sm" role="note">
          <p className="text-theme-alert-info-title font-medium">Shared with the people running an event</p>
          <p className="text-theme-alert-info-text mt-1">
            When you RSVP as going or maybe, what you enter here is shown to the people running that event, such as its
            organizer and the department&apos;s event managers, so they can plan with it in mind. Dietary restrictions
            are shown only for events that serve food. Both boxes are optional: leave one empty, or clear it on an RSVP,
            if you would rather not share it.
          </p>
          <p className="text-theme-alert-info-text mt-2">
            Saving here also updates your RSVPs to events that have not ended yet. An event stops showing what you
            entered {RSVP_NEEDS_RETENTION_DAYS} days after it ends.
          </p>
        </div>
      </div>

      {loading ? (
        <div className="text-theme-text-muted flex h-32 items-center justify-center">Loading…</div>
      ) : loadError ? (
        <div className="alert-error rounded-lg p-4 text-sm" role="alert">
          {loadError}
        </div>
      ) : (
        <form onSubmit={(e) => void save(e)} className="space-y-4">
          <FormField
            id="saved-dietary-restrictions"
            label="Dietary restrictions"
            optional
            maxLength={NEEDS_MAX_LENGTH}
            count={dietary.length}
          >
            {(field) => (
              <input
                {...field}
                type="text"
                value={dietary}
                onChange={(e) => setDietary(e.target.value)}
                className="form-input"
                placeholder="e.g., Vegetarian, Nut allergy"
              />
            )}
          </FormField>
          <FormField
            id="saved-accessibility-needs"
            label="Accessibility needs"
            optional
            maxLength={NEEDS_MAX_LENGTH}
            count={accessibility.length}
          >
            {(field) => (
              <input
                {...field}
                type="text"
                value={accessibility}
                onChange={(e) => setAccessibility(e.target.value)}
                className="form-input"
                placeholder="e.g., Wheelchair access"
              />
            )}
          </FormField>
          <button type="submit" disabled={saving} className="btn-primary rounded-md text-sm font-medium">
            {saving ? 'Saving…' : 'Save'}
          </button>
        </form>
      )}
    </div>
  );
};

export default EventNeedsSettings;
