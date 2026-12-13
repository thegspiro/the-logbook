/**
 * Message the members holding a seat on this night — "meet at Station 1 at
 * 5:30", "the suit is in the closet". This night only: a run's other nights
 * have crews of their own.
 *
 * It goes by email and as a notice in the app, and members cannot turn the
 * email off (they took a seat; this is about crewing it). Never a text.
 */

import React, { useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import { Send } from 'lucide-react';
import { Modal } from '../../Modal';
import { apparatusEventService } from '../../../services/api';
import type { CrewMessageResult } from '../../../types/apparatusEvent';
import { getErrorMessage } from '../../../utils/errorHandling';

/** The server's limit, so the box stops where the server would refuse. */
const MAX_LENGTH = 2000;

interface CrewMessageDialogProps {
  /** The night being messaged; null when closed. */
  eventId: string | null;
  /** How many members hold a seat, for the dialog to say who it reaches. */
  crewCount: number;
  onClose: () => void;
  onSent: (result: CrewMessageResult) => void;
}

export const CrewMessageDialog: React.FC<CrewMessageDialogProps> = ({ eventId, crewCount, onClose, onSent }) => {
  const [message, setMessage] = useState('');
  const [sending, setSending] = useState(false);

  // A fresh box each time it opens, so one night's note is not sent to the
  // next night's crew by accident.
  useEffect(() => {
    if (eventId) setMessage('');
  }, [eventId]);

  if (!eventId) return null;

  const send = async () => {
    setSending(true);
    try {
      const result = await apparatusEventService.messageCrew(eventId, message.trim());
      toast.success(result.message);
      onSent(result);
    } catch (err) {
      toast.error(getErrorMessage(err, 'Could not message the crew.'));
    } finally {
      setSending(false);
    }
  };

  return (
    <Modal
      isOpen
      onClose={onClose}
      title="Message crew"
      size="md"
      isDirty={message.trim() !== ''}
      footer={
        <>
          <button
            type="button"
            className="btn-primary inline-flex items-center gap-2"
            disabled={sending || message.trim() === ''}
            onClick={() => void send()}
          >
            <Send className="h-4 w-4" aria-hidden="true" />
            {sending ? 'Sending…' : 'Send to crew'}
          </button>
          <button type="button" className="btn-secondary" onClick={onClose} disabled={sending}>
            Cancel
          </button>
        </>
      }
    >
      <div className="space-y-3">
        <p className="text-theme-text-secondary text-sm">
          Goes to the {crewCount} {crewCount === 1 ? 'member' : 'members'} with a seat on this night, by email and in
          the app. Members can’t turn these emails off. Other nights of the run are not included.
        </p>
        <div>
          <label className="form-label" htmlFor="crew-message">
            Message
          </label>
          <textarea
            id="crew-message"
            className="form-input text-sm"
            rows={5}
            maxLength={MAX_LENGTH}
            value={message}
            onChange={(e) => setMessage(e.target.value)}
            placeholder="e.g. Meet at Station 1 at 5:30. Santa's suit is in the closet."
          />
        </div>
      </div>
    </Modal>
  );
};

export default CrewMessageDialog;
