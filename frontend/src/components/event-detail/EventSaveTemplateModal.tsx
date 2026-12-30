import React from 'react';
import { Modal } from '../Modal';

interface EventSaveTemplateModalProps {
  templateName: string;
  onTemplateNameChange: (name: string) => void;
  templateDescription: string;
  onTemplateDescriptionChange: (description: string) => void;
  submitting: boolean;
  onSubmit: (e: React.FormEvent) => void;
  onClose: () => void;
}

const EventSaveTemplateModal: React.FC<EventSaveTemplateModalProps> = ({
  templateName,
  onTemplateNameChange,
  templateDescription,
  onTemplateDescriptionChange,
  submitting,
  onSubmit,
  onClose,
}) => {
  return (
    <Modal
      isOpen
      onClose={onClose}
      title="Save as Template"
      titleId="save-template-modal-title"
      onSubmit={onSubmit}
      footer={
        <>
          <button
            type="submit"
            disabled={submitting || !templateName.trim()}
            className="btn-primary inline-flex w-full justify-center rounded-md text-base font-medium disabled:opacity-50 sm:ml-3 sm:w-auto sm:text-sm"
          >
            {submitting ? 'Saving...' : 'Save Template'}
          </button>
          <button
            type="button"
            onClick={onClose}
            className="btn-secondary text-theme-text-secondary mt-3 inline-flex w-full justify-center text-base font-medium shadow-xs focus:ring-offset-2 sm:mt-0 sm:ml-3 sm:w-auto sm:text-sm"
          >
            Cancel
          </button>
        </>
      }
    >
      <div className="space-y-4">
        <div>
          <label
            htmlFor="event-save-template-template-name"
            className="text-theme-text-secondary mb-1 block text-sm font-medium"
          >
            Template Name <span className="text-red-500">*</span>
          </label>
          <input
            id="event-save-template-template-name"
            type="text"
            required
            value={templateName}
            onChange={(e) => onTemplateNameChange(e.target.value)}
            className="form-input"
            placeholder="e.g., Weekly Business Meeting"
          />
        </div>
        <div>
          <label
            htmlFor="event-save-template-description-optional"
            className="text-theme-text-secondary mb-1 block text-sm font-medium"
          >
            Description (optional)
          </label>
          <textarea
            id="event-save-template-description-optional"
            value={templateDescription}
            onChange={(e) => onTemplateDescriptionChange(e.target.value)}
            rows={3}
            className="form-input"
            placeholder="Brief description of this template..."
          />
        </div>
        {/* What belongs to one date, so event_templates has no column for it. */}
        <p className="text-theme-text-muted text-sm">
          Not kept in a template: the date, the RSVP deadline, the organizers, members invited or left out by name, and
          attached files. Set those on each event you create from it.
        </p>
      </div>
    </Modal>
  );
};

export default EventSaveTemplateModal;
