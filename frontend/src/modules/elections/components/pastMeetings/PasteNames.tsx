/**
 * Paste the names from the minutes and tick them on the roll.
 *
 * Only a certain match is ticked. A name that could be two members, or none,
 * is listed for the secretary to settle, because a wrong tick here decides a
 * vote. Nothing is ever unticked: members the import found but the minutes do
 * not name are pointed out instead.
 */

import React, { useId, useState } from 'react';
import { ClipboardPaste, Loader2 } from 'lucide-react';
import { FIELD_ERROR_CLASS } from '../../../../components/ux/FormField';
import { pastMeetingService } from '../../../../services/pastMeetingService';
import type { NameCandidate, PastMeetingName } from '../../../../types/pastMeeting';
import { countOf } from '../../../../utils/countOf';
import { getErrorMessage } from '../../../../utils/errorHandling';

/** Backend `MAX_TEXT` (utils/minutes_names.py). */
const MAX_TEXT = 20_000;

interface PasteNamesProps {
  meetingId: string;
  /** Everyone ticked now, so members the minutes leave out can be named. */
  present: ReadonlyMap<string, string>;
  onPresent: (members: NameCandidate[]) => void;
  disabled: boolean;
}

export const PasteNames: React.FC<PasteNamesProps> = ({ meetingId, present, onPresent, disabled }) => {
  const id = useId();
  const [text, setText] = useState('');
  const [names, setNames] = useState<PastMeetingName[] | null>(null);
  /** Uncertain names the secretary has answered, by their place in `names`. */
  const [settled, setSettled] = useState<ReadonlyMap<number, NameCandidate | null>>(new Map());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const read = async () => {
    if (!text.trim()) {
      setError('Paste the names first.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const found = await pastMeetingService.matchNames(meetingId, text);
      setNames(found);
      setSettled(new Map());
      onPresent(found.flatMap((n) => (n.match ? [n.match] : [])));
    } catch (err: unknown) {
      setError(getErrorMessage(err, 'Could not read those names'));
    } finally {
      setBusy(false);
    }
  };

  const settle = (index: number, member: NameCandidate | null) => {
    setSettled((current) => new Map(current).set(index, member));
    if (member) onPresent([member]);
  };

  const matched = new Set(
    (names ?? []).flatMap((n, i) => {
      const member = n.match ?? settled.get(i);
      return member ? [member.user_id] : [];
    })
  );
  const open = (names ?? []).flatMap((n, i) => (n.match || settled.has(i) ? [] : [{ ...n, index: i }]));
  const unnamed = names ? [...present].filter(([userId]) => !matched.has(userId)).map(([, name]) => name) : [];

  return (
    <section className="card-secondary space-y-3 p-4" aria-labelledby={`${id}-heading`}>
      <h3 id={`${id}-heading`} className="text-theme-text-primary text-base font-semibold">
        Paste names from the minutes
      </h3>
      <div>
        <label htmlFor={`${id}-text`} className="form-label">
          Members present
        </label>
        <textarea
          id={`${id}-text`}
          className="form-input"
          rows={4}
          maxLength={MAX_TEXT}
          value={text}
          disabled={disabled || busy}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? `${id}-error` : `${id}-hint`}
          onChange={(e) => {
            setText(e.target.value);
            setError(null);
          }}
        />
        {error && (
          <p id={`${id}-error`} role="alert" className={`mt-1 text-sm ${FIELD_ERROR_CLASS}`}>
            {error}
          </p>
        )}
        <p id={`${id}-hint`} className="text-theme-text-muted mt-1 text-xs">
          One name on each line, or separated by commas. This ticks members below; nothing is saved until you confirm.
        </p>
      </div>
      <button
        type="button"
        className="btn-secondary inline-flex items-center gap-2"
        disabled={disabled || busy}
        onClick={() => void read()}
      >
        {busy ? (
          <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
        ) : (
          <ClipboardPaste className="h-4 w-4" aria-hidden="true" />
        )}
        Tick these names
      </button>

      {names && (
        <div className="space-y-3 pt-1">
          <p role="status" className="text-theme-text-primary text-sm">
            {countOf(matched.size, 'member')} ticked from {countOf(names.length, 'name')}.
            {open.length > 0 && ` ${countOf(open.length, 'name')} to check.`}
          </p>
          {open.length > 0 && (
            <ul aria-label="Names to check" className="divide-theme-surface-border divide-y">
              {open.map((name) => (
                <li key={name.index} className="flex flex-wrap items-center gap-2 py-2">
                  <span className="text-theme-text-primary min-w-0 flex-1 basis-48 text-sm break-words">
                    <strong>{name.text}</strong>
                    {name.candidates.length > 0
                      ? ': who is this?'
                      : ': no member by that name. Tick them below if you know who it is.'}
                  </span>
                  {name.candidates.map((candidate) => (
                    <button
                      key={candidate.user_id}
                      type="button"
                      className="btn-secondary btn-sm touch-target-phone"
                      disabled={disabled}
                      aria-label={`${name.text} is ${candidate.name}`}
                      onClick={() => settle(name.index, candidate)}
                    >
                      {candidate.name}
                    </button>
                  ))}
                  <button
                    type="button"
                    className="btn-secondary btn-sm touch-target-phone"
                    disabled={disabled}
                    aria-label={`Skip ${name.text}`}
                    onClick={() => settle(name.index, null)}
                  >
                    Skip
                  </button>
                </li>
              ))}
            </ul>
          )}
          {unnamed.length > 0 && (
            <p className="text-theme-text-primary text-sm">
              <strong>Ticked, but not in the names you pasted:</strong> {unnamed.join(', ')}. Untick anyone who was not
              there.
            </p>
          )}
        </div>
      )}
    </section>
  );
};

export default PasteNames;
