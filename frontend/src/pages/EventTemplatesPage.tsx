/**
 * Event Templates Page
 *
 * Lists all event templates with create, edit, deactivate, and toggle active actions.
 * Accessible to users with events.manage permission.
 */

import React, { useEffect, useRef, useState, useCallback } from 'react';
import { DialogPanel } from '../components/ux/DialogPanel';
import toast from 'react-hot-toast';
import { FileText, Plus, Pencil, Archive, ToggleLeft, ToggleRight, Clock, Sparkles, Users } from 'lucide-react';
import { eventService } from '../services/api';
import type { EventTemplate, EventTemplateCreate, EventTemplateStarter } from '../types/event';
import { useDiscardGuard } from '../hooks/useDiscardGuard';
import { asArray } from '../utils/asArray';
import { getErrorMessage } from '../utils/errorHandling';
import { getEventTypeLabel } from '../utils/eventHelpers';
import { EmptyState, ConfirmDialog } from '../components/ux';
import { EventsPageHeader } from '../components/events/EventsPageHeader';
import { EventTemplateForm } from '../components/EventTemplateForm';

export const EventTemplatesPage: React.FC = () => {
  const [templates, setTemplates] = useState<EventTemplate[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Form modal state
  const [showForm, setShowForm] = useState(false);
  const [formIsDirty, setFormIsDirty] = useState(false);
  const [editingTemplate, setEditingTemplate] = useState<EventTemplate | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  // Deactivate confirmation state. The backend's DELETE soft-deletes (it sets
  // is_active=False so events created from the template keep their reference),
  // so the action is labelled as what it does (W21-5).
  const [deleteTarget, setDeleteTarget] = useState<EventTemplate | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);

  // Ready-made outreach templates to add (owner request 2026-12-11). Optional:
  // when they cannot be read the page is the department's own list, as before.
  const [starters, setStarters] = useState<EventTemplateStarter[]>([]);
  const [addingStarter, setAddingStarter] = useState<string | null>(null);

  const fetchStarters = useCallback(async () => {
    try {
      setStarters(asArray<EventTemplateStarter>(await eventService.getTemplateStarters()));
    } catch {
      setStarters([]);
    }
  }, []);

  const handleAddStarter = async (starter: EventTemplateStarter) => {
    setAddingStarter(starter.key);
    try {
      await eventService.addTemplateStarter(starter.key);
      toast.success(`${starter.name} added to your templates`);
      await Promise.all([fetchTemplates(), fetchStarters()]);
    } catch (err: unknown) {
      toast.error(getErrorMessage(err, 'Could not add the template.'));
      // Refused because the list moved on (the starter is already there):
      // show the lists as they now are rather than the same Add button.
      void fetchTemplates();
      void fetchStarters();
    } finally {
      setAddingStarter(null);
    }
  };

  // The loading and error screens stand in for a list that has never loaded.
  // After that a reload happens in place: either would take the page down, an
  // open dialog and everything typed into it included.
  const hasLoaded = useRef(false);
  const fetchTemplates = useCallback(async () => {
    try {
      if (!hasLoaded.current) setLoading(true);
      setError(null);
      const data = await eventService.getTemplates(true);
      hasLoaded.current = true;
      setTemplates(data);
    } catch (err: unknown) {
      if (hasLoaded.current) toast.error(getErrorMessage(err, 'The template list could not be refreshed.'));
      else setError('Failed to load templates.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void fetchTemplates();
    void fetchStarters();
  }, [fetchTemplates, fetchStarters]);

  const handleCreate = () => {
    setEditingTemplate(null);
    setFormIsDirty(false);
    setShowForm(true);
  };

  const handleEdit = (template: EventTemplate) => {
    setEditingTemplate(template);
    setFormIsDirty(false);
    setShowForm(true);
  };

  const handleFormSubmit = async (data: Partial<EventTemplateCreate>, options?: { keepOpen?: boolean }) => {
    setIsSubmitting(true);
    try {
      if (editingTemplate) {
        await eventService.updateTemplate(editingTemplate.id, data);
        if (options?.keepOpen) {
          // Saved with a refused field left out: the dialog stays open on it,
          // and the list behind it shows what did save.
          void fetchTemplates();
          return;
        }
        toast.success('Template updated');
      } else {
        // The form sends a create only whole, with its name.
        if (data.name === undefined) return;
        await eventService.createTemplate({ ...data, name: data.name });
        toast.success('Template created');
      }
      setShowForm(false);
      setEditingTemplate(null);
      void fetchTemplates();
      // A starter is offered until an active template has its name, so every
      // change to the list can change what the gallery offers.
      void fetchStarters();
    } finally {
      setIsSubmitting(false);
    }
    // No catch: a failed save rejects into EventTemplateForm, which puts a
    // 422 on the field it names and shows anything else inside the dialog,
    // still open with the officer's values (forms review F-3). A toast here
    // would have swallowed it behind the dialog.
  };

  const closeForm = () => {
    setShowForm(false);
    setEditingTemplate(null);
  };
  const handleFormCancel = useDiscardGuard({ isDirty: formIsDirty, onClose: closeForm });

  const handleToggleActive = async (template: EventTemplate) => {
    try {
      await eventService.updateTemplate(template.id, {
        name: template.name,
        is_active: !template.is_active,
      } as EventTemplateCreate & { is_active: boolean });
      setTemplates((prev) => prev.map((t) => (t.id === template.id ? { ...t, is_active: !t.is_active } : t)));
      toast.success(template.is_active ? 'Template deactivated' : 'Template activated');
      void fetchStarters();
    } catch (err: unknown) {
      toast.error(getErrorMessage(err, 'Failed to update template status'));
    }
  };

  const handleDeleteConfirm = async () => {
    if (!deleteTarget) return;
    setIsDeleting(true);
    try {
      await eventService.deleteTemplate(deleteTarget.id);
      toast.success('Template deactivated');
      setDeleteTarget(null);
      void fetchTemplates();
      void fetchStarters();
    } catch (err: unknown) {
      toast.error(getErrorMessage(err, 'Failed to deactivate template'));
    } finally {
      setIsDeleting(false);
    }
  };

  // A section of Events, so no trail: the strip marks where the viewer is, as
  // on the section's siblings. Drawn in every state, so the strip does not
  // disappear while templates load or when they cannot.
  const header = (
    <EventsPageHeader
      adminHeader
      icon={FileText}
      title="Event Templates"
      subtitle="Save common event settings to reuse when you create an event."
      actions={
        <button onClick={handleCreate} className="btn-primary inline-flex items-center gap-2">
          <Plus className="h-5 w-5" aria-hidden="true" />
          New Template
        </button>
      }
    />
  );

  if (loading) {
    return (
      <div className="mx-auto max-w-7xl px-4 py-8 sm:px-6 lg:px-8">
        {header}
        <div className="space-y-4">
          {[1, 2, 3].map((i) => (
            <div key={i} className="card p-6">
              <div className="bg-theme-surface-hover mb-3 h-5 w-40 animate-pulse rounded-sm" />
              <div className="bg-theme-surface-hover h-4 w-64 animate-pulse rounded-sm" />
            </div>
          ))}
        </div>
      </div>
    );
  }

  if (error) {
    return (
      <div className="mx-auto max-w-7xl px-4 py-8 sm:px-6 lg:px-8">
        {/* The header belongs in every branch, and most of all in this one: a
            page that cannot load its content is where a route away from it
            matters. Finance lost its trails the mirror-image way — rendered
            while loading and gone once the record arrived. */}
        {header}

        <div className="rounded-lg border border-red-500/30 bg-red-500/10 p-4" role="alert" aria-live="assertive">
          <p className="text-red-700 dark:text-red-300">{error}</p>
          <button
            onClick={() => {
              void fetchTemplates();
            }}
            className="mt-2 text-sm text-red-700 underline hover:text-red-700 dark:text-red-400 dark:hover:text-red-300"
          >
            Try again
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen">
      <div data-page-main className="mx-auto max-w-7xl px-4 py-8 sm:px-6 lg:px-8">
        {header}

        {starters.length > 0 && (
          <section className="card mb-6 p-5" aria-labelledby="starter-templates-heading">
            <h2
              id="starter-templates-heading"
              className="text-theme-text-primary flex items-center gap-2 text-lg font-semibold"
            >
              <Sparkles className="h-5 w-5 text-red-700" aria-hidden="true" />
              Starter templates
            </h2>
            <p className="text-theme-text-secondary mt-1 mb-4 text-sm">
              Common outreach events, ready to use. Adding one copies it into your templates, where you can change
              anything about it. Each opens a volunteer signup sheet with the event.
            </p>
            <ul className="card-grid">
              {starters.map((starter) => (
                <li key={starter.key} className="card-secondary flex flex-col gap-2 p-4">
                  <h3 className="text-theme-text-primary font-medium">{starter.name}</h3>
                  <p className="text-theme-text-secondary text-sm">{starter.description}</p>
                  <p className="text-theme-text-muted flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
                    <span className="inline-flex items-center gap-1">
                      <Clock className="h-3.5 w-3.5" aria-hidden="true" />
                      {starter.default_duration_minutes} min
                    </span>
                    {starter.roles_summary && (
                      <span className="inline-flex items-center gap-1">
                        <Users className="h-3.5 w-3.5" aria-hidden="true" />
                        {starter.roles_summary}
                      </span>
                    )}
                  </p>
                  {starter.unavailable_roles.length > 0 && (
                    <p className="text-theme-text-muted text-xs">
                      Leaves out {starter.unavailable_roles.join(', ')}, which{' '}
                      {starter.unavailable_roles.length === 1 ? 'is' : 'are'} not in your outreach roles.
                    </p>
                  )}
                  <div className="mt-auto pt-1">
                    {starter.already_added ? (
                      <span className="text-theme-text-secondary text-sm font-medium">In your templates</span>
                    ) : (
                      <button
                        type="button"
                        onClick={() => {
                          void handleAddStarter(starter);
                        }}
                        disabled={addingStarter !== null}
                        className="btn-primary inline-flex items-center gap-1.5 text-sm"
                        aria-label={`Add ${starter.name} to your templates`}
                      >
                        <Plus className="h-4 w-4" aria-hidden="true" />
                        {addingStarter === starter.key ? 'Adding…' : 'Add'}
                      </button>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          </section>
        )}

        {/* Template List */}
        {templates.length === 0 ? (
          <EmptyState
            icon={FileText}
            title="No templates yet"
            description="Create a template to pre-fill common settings on new events."
            actions={[
              {
                label: 'Create Template',
                onClick: handleCreate,
                icon: Plus,
              },
            ]}
            className="bg-theme-surface-secondary rounded-lg"
          />
        ) : (
          <div className="space-y-4">
            {templates.map((template) => (
              // An inactive template is marked by its badge and a dashed border, not by
              // fading the card: opacity-60 took every line of it below 7:1.
              <div
                key={template.id}
                className={`card p-5 transition-all ${!template.is_active ? 'border-dashed' : ''}`}
              >
                <div className="flex flex-col gap-4 sm:flex-row sm:items-center">
                  {/* Template Info */}
                  <div className="min-w-0 flex-1">
                    <div className="mb-1 flex items-center gap-2">
                      <h2 className="text-theme-text-primary line-clamp-2 text-lg font-medium">{template.name}</h2>
                      <span
                        className={`inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium ${
                          template.is_active
                            ? 'bg-green-100 text-green-900 dark:bg-green-500/20 dark:text-green-300'
                            : 'bg-gray-100 text-gray-900 dark:bg-gray-500/20 dark:text-gray-300'
                        }`}
                      >
                        {template.is_active ? 'Active' : 'Inactive'}
                      </span>
                    </div>
                    {template.description && (
                      <p className="text-theme-text-secondary mb-2 line-clamp-2 text-sm">{template.description}</p>
                    )}
                    <div className="text-theme-text-muted flex flex-wrap items-center gap-3 text-sm">
                      <span className="inline-flex items-center gap-1">
                        <FileText className="h-3.5 w-3.5" aria-hidden="true" />
                        {getEventTypeLabel(template.event_type)}
                      </span>
                      {template.default_duration_minutes && (
                        <span className="inline-flex items-center gap-1">
                          <Clock className="h-3.5 w-3.5" aria-hidden="true" />
                          {template.default_duration_minutes} min
                        </span>
                      )}
                      {(template.staffing_roles?.length ?? 0) > 0 && (
                        <span className="inline-flex items-center gap-1">
                          <Users className="h-3.5 w-3.5" aria-hidden="true" />
                          Signup sheet for {(template.staffing_roles ?? []).reduce((sum, need) => sum + need.count, 0)}
                        </span>
                      )}
                      {template.requires_rsvp && (
                        <span className="inline-flex items-center rounded-full bg-blue-100 px-2 py-0.5 text-xs text-blue-900 dark:bg-blue-500/20 dark:text-blue-300">
                          RSVP Required
                        </span>
                      )}
                      {template.is_mandatory && (
                        <span className="inline-flex items-center rounded-full bg-orange-100 px-2 py-0.5 text-xs text-orange-900 dark:bg-orange-500/20 dark:text-orange-300">
                          Mandatory
                        </span>
                      )}
                    </div>
                  </div>

                  {/* Actions */}
                  <div className="flex shrink-0 items-center gap-2">
                    <button
                      onClick={() => {
                        void handleToggleActive(template);
                      }}
                      className="text-theme-text-muted hover:text-theme-text-primary hover:bg-theme-surface-hover touch-target-phone rounded-md p-2 transition-colors"
                      title={template.is_active ? 'Deactivate template' : 'Activate template'}
                      aria-label={template.is_active ? `Deactivate ${template.name}` : `Activate ${template.name}`}
                    >
                      {template.is_active ? (
                        <ToggleRight className="h-5 w-5 text-green-700 dark:text-green-400" />
                      ) : (
                        <ToggleLeft className="h-5 w-5" />
                      )}
                    </button>
                    <button
                      onClick={() => handleEdit(template)}
                      className="text-theme-text-muted hover:bg-theme-surface-hover touch-target-phone rounded-md p-2 transition-colors hover:text-blue-600 dark:hover:text-blue-400"
                      title="Edit template"
                      aria-label={`Edit ${template.name}`}
                    >
                      <Pencil className="h-5 w-5" />
                    </button>
                    {template.is_active && (
                      <button
                        onClick={() => setDeleteTarget(template)}
                        className="text-theme-text-muted hover:bg-theme-surface-hover touch-target-phone rounded-md p-2 transition-colors hover:text-amber-700 dark:hover:text-amber-400"
                        title="Deactivate template…"
                        aria-label={`Deactivate ${template.name}…`}
                      >
                        <Archive className="h-5 w-5" />
                      </button>
                    )}
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Template Form Modal */}
      {showForm && (
        <div
          className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto pt-8 pb-8"
          role="dialog"
          aria-modal="true"
          aria-labelledby="event-template-form-title"
        >
          <div className="modal-overlay" aria-hidden="true" />
          <DialogPanel onClose={handleFormCancel} className="relative mx-4 w-full max-w-3xl">
            <div className="border-theme-surface-border border-b px-6 py-4">
              <h2 id="event-template-form-title" className="text-theme-text-primary text-lg font-semibold">
                {editingTemplate ? 'Edit Template' : 'Create Template'}
              </h2>
            </div>
            <div className="max-h-[calc(100dvh-12rem)] overflow-y-auto p-6">
              <EventTemplateForm
                initialData={editingTemplate ?? undefined}
                onSubmit={handleFormSubmit}
                onCancel={handleFormCancel}
                onDirty={() => setFormIsDirty(true)}
                isSubmitting={isSubmitting}
                submitLabel={editingTemplate ? 'Update Template' : 'Create Template'}
              />
            </div>
          </DialogPanel>
        </div>
      )}

      {/* Deactivate Confirmation */}
      <ConfirmDialog
        isOpen={!!deleteTarget}
        title="Deactivate Template"
        message={`Deactivate "${deleteTarget?.name ?? ''}"? It will no longer be offered when creating an event. Events already created from it are not affected, and you can reactivate it at any time with its switch.`}
        confirmLabel="Deactivate"
        cancelLabel="Keep it active"
        variant="warning"
        loading={isDeleting}
        onConfirm={() => {
          void handleDeleteConfirm();
        }}
        onClose={() => setDeleteTarget(null)}
      />
    </div>
  );
};

export default EventTemplatesPage;
