import React, { useState, useEffect, useMemo } from 'react';
import { useDialog } from '../../../hooks/useDialog';
import { useDiscardGuard } from '../../../hooks/useDiscardGuard';
import { placeApiError, useFieldErrors, type FieldErrors, type FieldSpecs } from '../../../hooks/useFieldErrors';
import { firstRefused, saveExceptRefused } from '../../../utils/saveExceptRefused';
import { FormField, FIELD_ERROR_CLASS } from '../../../components/ux/FormField';
import { enumLabel } from '../../../utils/displayValue';
import { formCoercions } from '../../../utils/formValues';
import { X, Truck, Users, Plus, Minus, Copy, PartyPopper, Check, ClipboardCheck } from 'lucide-react';
import { schedulingService, type ApparatusOption } from '../services/api';
import { useEnabledModules } from '../../../hooks/useEnabledModules';
import { equipmentCheckService } from '../../inventory/services/equipmentCheckApi';
import type { EquipmentCheckTemplate } from '../../inventory/types/equipmentCheck';
import TimeQuarterHour from '../../../components/ux/TimeQuarterHour';
import { formatTimeOfDay, hoursBetweenTimesOfDay } from '../../../utils/dateFormatting';
import type { TemplateFormData, PositionEntry, ResourceUnit, EventType } from './shiftTemplateTypes';
import {
  TEMPLATE_CATEGORIES,
  FALLBACK_APPARATUS_TYPES,
  EVENT_TYPES,
  RESOURCE_TYPE_OPTIONS,
  EVENT_TEMPLATE_STARTERS,
  getPositionOptions,
  newTemplateForm,
  resourcePositionName,
} from './shiftTemplateTypes';
import { getCachedShiftSettings } from '../services/shiftSettingsApi';
import { positionLabel } from '../utils/positionLabels';
import { DraftNumberInput } from './DraftNumberInput';
import { countOf } from '@/utils/countOf';

/**
 * A hex field is developer-facing, and the old default was the same red the
 * calendar uses for a shift in trouble. Named swatches instead, and a default
 * that does not compete with the status colours.
 */
type TemplateField = 'name' | 'apparatus' | 'start' | 'end' | 'duration' | 'min_staffing';

// The fields a check or the server can refuse. The vehicle is one control
// whichever list it draws from, so both request keys report to it.
const TEMPLATE_FIELDS: FieldSpecs<TemplateField> = {
  name: { id: 'template-name', label: 'Name' },
  apparatus: { id: 'template-apparatus-type', label: 'Vehicle', apiKeys: ['apparatus_type', 'apparatus_id'] },
  start: { id: 'template-start', label: 'Starts at', apiKeys: ['start_time_of_day'] },
  end: { id: 'template-end', label: 'Ends at', apiKeys: ['end_time_of_day'] },
  duration: { id: 'template-duration', label: 'Total hours on duty', apiKeys: ['duration_hours'] },
  min_staffing: { id: 'template-min-staffing', label: 'Smallest crew', apiKeys: ['min_staffing'] },
};

const TEMPLATE_FIELD_ORDER = Object.keys(TEMPLATE_FIELDS) as TemplateField[];

/**
 * The payload keys each field writes. The shift's length is derived from its
 * start and end, so a refused start or end also holds the length back: sending
 * a length the times no longer agree with would store a shift that contradicts
 * itself.
 */
const TEMPLATE_PAYLOAD_KEYS: Record<TemplateField, readonly string[]> = {
  name: ['name'],
  apparatus: ['apparatus_type', 'apparatus_id'],
  start: ['start_time_of_day', 'duration_hours'],
  end: ['end_time_of_day', 'duration_hours'],
  duration: ['duration_hours'],
  min_staffing: ['min_staffing'],
};

// shift_templates.name is String(200); the schema sets no limit of its own, so
// a longer name failed at the database rather than on the field.
const TEMPLATE_NAME_MAX = 200;

const TEMPLATE_COLORS: { value: string; label: string }[] = [
  { value: '#2563eb', label: 'Blue' },
  { value: '#0d9488', label: 'Teal' },
  { value: '#16a34a', label: 'Green' },
  { value: '#d97706', label: 'Amber' },
  { value: '#ea580c', label: 'Orange' },
  { value: '#dc2626', label: 'Red' },
  { value: '#7c3aed', label: 'Violet' },
  { value: '#475569', label: 'Slate' },
];

interface TemplateFormModalProps {
  isOpen: boolean;
  onClose: () => void;
  /**
   * `keepOpen` marks an edit that saved with a refused field left out: the
   * dialog stays open with that field flagged, and the list behind it refreshes.
   */
  onSubmit: (data: Record<string, unknown>, options?: { keepOpen?: boolean }) => Promise<void>;
  initialData?: TemplateFormData | undefined;
  title: string;
  apparatusOptions: ApparatusOption[];
  apparatusSource: 'apparatus' | 'basic' | 'default';
}

const TemplateFormModal: React.FC<TemplateFormModalProps> = ({
  isOpen,
  onClose,
  onSubmit,
  initialData,
  title,
  apparatusOptions,
  apparatusSource,
}) => {
  const [formData, setFormData] = useState<TemplateFormData>(
    () => initialData || newTemplateForm(getCachedShiftSettings())
  );
  // What the dialog opened with; anything changed from it is unsaved work, so
  // Escape, the X and Cancel ask before throwing it away (forms review F-6).
  const [openedWith, setOpenedWith] = useState<TemplateFormData>(formData);
  const isDirty = JSON.stringify(formData) !== JSON.stringify(openedWith);
  const requestClose = useDiscardGuard({ isDirty, onClose });
  const dialogRef = useDialog<HTMLDivElement>({ isOpen: isOpen, onClose: requestClose });
  /** The field an edit was saved without, for the "saved, except" notice. */
  const [savedExcept, setSavedExcept] = useState<TemplateField | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const positionOptions = getPositionOptions();
  /**
   * The seat choices for a row already holding `position`. A seat the list does
   * not offer (Captain on a stored crew, a custom seat since removed) is added
   * for that row; without it the box showed the first option while the stored
   * seat was what got saved.
   */
  const positionOptionsFor = (position: string) =>
    positionOptions.some((opt) => opt.value === position)
      ? positionOptions
      : [...positionOptions, { value: position, label: positionLabel(position) }];
  const fieldErrors = useFieldErrors(TEMPLATE_FIELDS);
  const clearErrors = fieldErrors.clear;
  const setFieldError = fieldErrors.setError;
  /** Editing a field answers the error it carried. */
  const edited = (name: TemplateField) => setFieldError(name, null);

  /**
   * The shift's length is the distance between its start and its end — asking
   * for it a third time only let the two disagree, and the field arrived
   * pre-filled with 12 whatever the times said. Derived here, and shown back as
   * a sentence. Only a shift longer than a single day needs the number typed,
   * so that field stays hidden until it does.
   */
  const spanHours = useMemo(
    () => hoursBetweenTimesOfDay(formData.start_time_of_day, formData.end_time_of_day),
    [formData.start_time_of_day, formData.end_time_of_day]
  );
  const [runsMultipleDays, setRunsMultipleDays] = useState(false);

  useEffect(() => {
    const next = initialData || newTemplateForm(getCachedShiftSettings());
    setFormData(next);
    setOpenedWith(next);
    setSavedExcept(null);
    const span = hoursBetweenTimesOfDay(next.start_time_of_day, next.end_time_of_day);
    const stated = parseFloat(next.duration_hours);
    setRunsMultipleDays(!isNaN(stated) && span !== null && stated - span > 0.01);
    clearErrors();
  }, [initialData, isOpen, clearErrors]);

  /**
   * A vehicle deactivated because templates or shifts still name it is missing
   * from `apparatusOptions`, which lists active vehicles only. Left out, the
   * select showed a blank while the stored id went back on every save. It stays
   * as one extra option on the template that already names it — by name when it
   * is one of the department's basic vehicles — and is offered to nothing else.
   */
  const storedApparatusId = initialData?.apparatus_id ?? '';
  const storedApparatusMissing =
    apparatusSource !== 'default' &&
    storedApparatusId !== '' &&
    !apparatusOptions.some((o) => o.id === storedApparatusId);
  const [retiredApparatusLabel, setRetiredApparatusLabel] = useState<string | null>(null);

  useEffect(() => {
    setRetiredApparatusLabel(null);
    if (!isOpen || !storedApparatusMissing || apparatusSource !== 'basic') return;
    let cancelled = false;
    void schedulingService
      .getBasicApparatus({ is_active: false })
      .then((rows) => {
        const row = rows.find((r) => r.id === storedApparatusId);
        if (!cancelled && row) setRetiredApparatusLabel(`${row.unit_number} — ${row.name}`);
      })
      .catch(() => {
        // The generic label below still keeps the stored vehicle selected.
      });
    return () => {
      cancelled = true;
    };
  }, [isOpen, storedApparatusMissing, apparatusSource, storedApparatusId]);

  const effectiveDuration = runsMultipleDays ? parseFloat(formData.duration_hours) : (spanHours ?? NaN);

  /**
   * Equipment checklists this template can name. Inventory owns them, so the
   * picker is hidden when that module is off — a switched-off module is not a
   * permission refusal, and a disabled control would read as one.
   *
   * `isModuleOn` answers true for an organization that has never configured
   * its modules, so the fetch can still 403 with ORG_MODULE_DISABLED. That
   * lands in `checklistsUnavailable`, which keeps the *count* on screen
   * instead of blanking the field: the stored ids are still sent on save
   * either way, so a save made while the list cannot be read does not silently
   * delete the links.
   */
  const { isModuleOn } = useEnabledModules();
  const inventoryOn = isModuleOn('inventory');
  const [checkTemplates, setCheckTemplates] = useState<EquipmentCheckTemplate[]>([]);
  const [checklistsUnavailable, setChecklistsUnavailable] = useState(false);

  useEffect(() => {
    // Two of these modals are mounted side by side on the templates page, so
    // the fetch waits for the one actually open.
    if (!isOpen || !inventoryOn) return;
    let cancelled = false;
    setChecklistsUnavailable(false);
    void equipmentCheckService
      .getEquipmentCheckTemplates()
      .then((templates) => {
        if (!cancelled) setCheckTemplates(templates);
      })
      .catch(() => {
        if (!cancelled) {
          setCheckTemplates([]);
          setChecklistsUnavailable(true);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [isOpen, inventoryOn]);

  const toggleChecklist = (templateId: string) => {
    setFormData((prev) => {
      const selected = prev.equipment_check_template_ids;
      return {
        ...prev,
        equipment_check_template_ids: selected.includes(templateId)
          ? selected.filter((id) => id !== templateId)
          : [...selected, templateId],
      };
    });
  };

  const loadApparatusTypeDefaults = (type: string) => {
    if (!type) return;
    // Department settings are backend-backed; the cache is warmed by the
    // getPositionOptions() call in this modal's render, so by the time a type
    // is picked this reads the department-wide value (or its offline mirror).
    const defaults = getCachedShiftSettings().apparatusTypeDefaults[type];
    if (defaults) {
      setFormData((prev) => ({
        ...prev,
        positions: defaults.positions.map((p) => ({
          position: p,
          required: true,
          allow_administrative_members: false,
        })),
        min_staffing: String(defaults.minStaffing),
      }));
    }
  };

  const totalResourceStaffing = useMemo(() => {
    return formData.resources.reduce((sum, r) => sum + r.positions.length * r.quantity, 0);
  }, [formData.resources]);

  const usesCrewSize = !(formData.category === 'event' && totalResourceStaffing > 0);

  const applyStarter = (starter: {
    name: string;
    eventType: EventType;
    description: string;
    start_time_of_day: string;
    end_time_of_day: string;
    duration_hours: string;
    color: string;
    resources: ResourceUnit[];
  }) => {
    setFormData((prev) => ({
      ...prev,
      name: starter.name,
      description: starter.description,
      start_time_of_day: starter.start_time_of_day,
      end_time_of_day: starter.end_time_of_day,
      duration_hours: starter.duration_hours,
      color: starter.color,
      event_type: starter.eventType,
      resources: starter.resources.map((r) => ({ ...r, positions: [...r.positions] })),
      min_staffing: String(starter.resources.reduce((s, r) => s + r.positions.length * r.quantity, 0)),
    }));
    setRunsMultipleDays(false);
  };

  const addResource = (typeValue: string) => {
    const opt = RESOURCE_TYPE_OPTIONS.find((o) => o.value === typeValue);
    if (!opt) return;
    // Event Resource Defaults (Scheduling Settings) override the built-in crew
    // for the types it covers. Its shipped defaults are the same crews as
    // RESOURCE_TYPE_OPTIONS, so an untouched department sees no change; a type
    // the setting does not list keeps the built-in crew.
    const configured = getCachedShiftSettings().resourceTypeDefaults[opt.value]?.positions;
    const positions = configured && configured.length > 0 ? configured : opt.defaultPositions;
    setFormData((prev) => ({
      ...prev,
      resources: [
        ...prev.resources,
        { type: opt.value, label: opt.label, quantity: opt.defaultQty, positions: [...positions] },
      ],
    }));
  };

  const removeResource = (index: number) => {
    setFormData((prev) => ({
      ...prev,
      resources: prev.resources.filter((_, i) => i !== index),
    }));
  };

  const updateResourceQuantity = (index: number, qty: number) => {
    setFormData((prev) => {
      const updated = [...prev.resources];
      updated[index] = { ...updated[index], quantity: Math.max(1, qty) } as ResourceUnit;
      return { ...prev, resources: updated };
    });
  };

  const updateResourcePositions = (index: number, positions: ResourceUnit['positions']) => {
    setFormData((prev) => {
      const updated = [...prev.resources];
      updated[index] = { ...updated[index], positions } as ResourceUnit;
      return { ...prev, resources: updated };
    });
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    // Checked before anything is sent, and named on the field (forms review
    // F-3); the browser's own `required` bubble named nothing that stayed.
    const problems: FieldErrors<TemplateField> = {};
    if (!formData.name.trim()) problems.name = 'Enter a name for the template.';
    const vehicle = apparatusSource === 'default' ? formData.apparatus_type : formData.apparatus_id;
    if (formData.category === 'specialty' && !vehicle) problems.apparatus = 'Choose the vehicle for a specialty shift.';
    if (!formData.start_time_of_day) problems.start = 'Choose the time the shift starts.';
    if (!formData.end_time_of_day) problems.end = 'Choose the time the shift ends.';
    if (isNaN(effectiveDuration) || effectiveDuration <= 0) {
      if (runsMultipleDays) problems.duration = 'Enter the total hours on duty.';
      else if (!problems.start && !problems.end) problems.end = 'Set a start and end time so the shift has a length.';
    }
    const crew = Number(formData.min_staffing);
    if (usesCrewSize && !(Number.isInteger(crew) && crew >= 1)) {
      problems.min_staffing = 'Enter a crew size of 1 or more.';
    }
    fieldErrors.setFormError(null);
    setSavedExcept(null);
    // A new template is created only once nothing is refused. An edit is a
    // single save (owner rule, 2026-11-05): a refused field is left out, so
    // the template keeps its stored value, and the rest is saved.
    const isEdit = initialData !== undefined;
    if (Object.keys(problems).length > 0 && !isEdit) {
      fieldErrors.setErrors(problems);
      fieldErrors.focusFirst(problems);
      return;
    }
    fieldErrors.setErrors({});
    setIsSubmitting(true);
    try {
      const effectivePositions: PositionEntry[] =
        formData.category === 'event' && formData.resources.length > 0
          ? formData.resources.flatMap((r) =>
              Array.from({ length: r.quantity }, () =>
                r.positions.map((p) => ({
                  position: resourcePositionName(p),
                  required: typeof p === 'string' ? true : p.required,
                  allow_administrative_members: typeof p === 'string' ? false : p.allow_administrative_members === true,
                }))
              ).flat()
            )
          : formData.positions;
      const payload: Record<string, unknown> = {
        name: formData.name,
        start_time_of_day: formData.start_time_of_day,
        end_time_of_day: formData.end_time_of_day,
        duration_hours: effectiveDuration,
        min_staffing: usesCrewSize ? parseInt(formData.min_staffing, 10) : totalResourceStaffing,
        is_default: formData.is_default,
        open_to_all_members: formData.open_to_all_members,
        positions: effectivePositions.length > 0 ? effectivePositions : null,
        category: formData.category,
      };
      // On edit (the modal handed a template to start from) a cleared field is
      // sent as null: the update endpoint reads exclude_unset, so an omitted
      // key keeps the stored description or vehicle (CLAUDE.md pitfall #1).
      // Color stays omit-when-blank — the picker has no "none" choice.
      const { text, pick } = formCoercions(initialData !== undefined);
      payload.description = text(formData.description);
      if (formData.color) payload.color = formData.color;
      payload.apparatus_type = pick(formData.apparatus_type);
      payload.apparatus_id = pick(formData.apparatus_id);
      // Sent unconditionally, including when empty. This is an update payload
      // read with exclude_unset, so omitting the key means "leave the links
      // alone" — an officer who unticked every checklist would get a success
      // toast and keep them (CLAUDE.md pitfall #1). An empty array is the
      // instruction to clear them, which restores apparatus-based resolution.
      //
      // Sent even when the picker is hidden because Inventory is off, so
      // editing a template in that state does not silently delete its links.
      payload.equipment_check_template_ids = formData.equipment_check_template_ids;
      if (formData.category === 'event') {
        const eventMeta = {
          event_type: formData.event_type || 'other',
          resources: formData.resources,
          flat_positions: effectivePositions,
        };
        payload.positions = eventMeta;
      }
      if (!isEdit) {
        await onSubmit(payload);
        onClose();
        return;
      }
      const sentKeys = Object.keys(payload).length;
      const { refused } = await saveExceptRefused<TemplateField, void>({
        payload,
        refused: problems,
        keysFor: (field) => TEMPLATE_PAYLOAD_KEYS[field],
        // A body missing any key had a field held back, so the dialog stays
        // open on it rather than closing over the refusal.
        send: (body) => (Object.keys(body).length < sentKeys ? onSubmit(body, { keepOpen: true }) : onSubmit(body)),
        place: (err) => placeApiError(TEMPLATE_FIELDS, err),
      });
      const held = firstRefused(TEMPLATE_FIELD_ORDER, refused);
      if (held === undefined) {
        onClose();
        return;
      }
      fieldErrors.setErrors(refused);
      fieldErrors.focusFirst(refused);
      setSavedExcept(held);
    } catch (err) {
      // A refusal lands on the field it names; the dialog stays open.
      fieldErrors.focusFirst(fieldErrors.setFromApiError(err, 'Could not save the template. Try again.'));
    } finally {
      setIsSubmitting(false);
    }
  };

  if (!isOpen) return null;

  return (
    <div
      className="modal-overlay z-50 flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="template-modal-title"
    >
      {/* The whole panel used to be the scroll container, which put Save at the
          bottom of the scrolled content: on a short window the form ended
          mid-option with nothing on screen to say it continued, and no way to
          submit without scrolling for it. Header and footer are fixed now, and
          only the fields move. */}
      <div ref={dialogRef} className="modal-panel flex max-h-[90dvh] w-full max-w-lg flex-col">
        <div className="border-theme-surface-border flex shrink-0 items-center justify-between border-b p-6">
          <h2 id="template-modal-title" className="text-theme-text-primary text-xl font-bold">
            {title}
          </h2>
          <button
            type="button"
            onClick={requestClose}
            className="text-theme-text-muted hover:text-theme-text-primary touch:min-h-11 touch:min-w-11 inline-flex items-center justify-center"
            aria-label="Close"
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>

        <form
          noValidate
          onSubmit={(e) => {
            void handleSubmit(e);
          }}
          className="flex min-h-0 flex-1 flex-col"
        >
          <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-6">
            <FormField
              id={TEMPLATE_FIELDS.name.id}
              label="Name"
              required
              error={fieldErrors.errors.name}
              maxLength={TEMPLATE_NAME_MAX}
              count={formData.name.length}
            >
              {(field) => (
                <input
                  {...field}
                  type="text"
                  value={formData.name}
                  onChange={(e) => {
                    edited('name');
                    setFormData((prev) => ({ ...prev, name: e.target.value }));
                  }}
                  className="form-input"
                  placeholder="e.g., Day Shift A"
                />
              )}
            </FormField>

            <FormField id="template-description" label="Description">
              {(field) => (
                <textarea
                  {...field}
                  value={formData.description}
                  onChange={(e) => setFormData((prev) => ({ ...prev, description: e.target.value }))}
                  className="form-input"
                  rows={2}
                />
              )}
            </FormField>

            {/* Category */}
            <div>
              <p id="template-category" className="form-label mb-1.5">
                Category
              </p>
              <div role="group" aria-labelledby="template-category" className="grid grid-cols-3 gap-2">
                {TEMPLATE_CATEGORIES.map((cat) => {
                  const CatIcon = cat.icon;
                  const isSelected = formData.category === cat.value;
                  return (
                    <button
                      key={cat.value}
                      type="button"
                      aria-pressed={isSelected}
                      onClick={() => {
                        setFormData((prev) => ({
                          ...prev,
                          category: cat.value,
                          // An event template has no vehicle picker, so both
                          // halves of the vehicle link go — clearing only the
                          // type left the event still bound to a rig by id.
                          apparatus_type: cat.value === 'event' ? '' : prev.apparatus_type,
                          apparatus_id: cat.value === 'event' ? '' : prev.apparatus_id,
                        }));
                      }}
                      className={`rounded-lg border p-2.5 text-left transition-colors ${
                        isSelected
                          ? 'border-red-500/40 bg-red-500/5'
                          : 'border-theme-surface-border bg-theme-surface-hover/30 hover:border-theme-surface-border/80'
                      }`}
                    >
                      <CatIcon
                        className={`mb-1 h-4 w-4 ${isSelected ? 'text-red-600 dark:text-red-400' : 'text-theme-text-muted'}`}
                      />
                      <p
                        className={`text-xs font-medium ${isSelected ? 'text-red-700 dark:text-red-400' : 'text-theme-text-primary'}`}
                      >
                        {cat.label}
                      </p>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Vehicle (for standard & specialty templates) */}
            {(formData.category === 'standard' || formData.category === 'specialty') && (
              <div>
                <FormField
                  id={TEMPLATE_FIELDS.apparatus.id}
                  label={
                    <span className="inline-flex items-center gap-1.5">
                      <Truck className="h-4 w-4" aria-hidden="true" />
                      {apparatusSource === 'default' ? 'Vehicle Type' : 'Vehicle'}
                    </span>
                  }
                  required={formData.category === 'specialty'}
                  error={fieldErrors.errors.apparatus}
                >
                  {(field) => (
                    <select
                      {...field}
                      value={apparatusSource === 'default' ? formData.apparatus_type : formData.apparatus_id || ''}
                      onChange={(e) => {
                        const val = e.target.value;
                        edited('apparatus');
                        if (apparatusSource === 'default') {
                          setFormData((prev) => ({ ...prev, apparatus_type: val, apparatus_id: '' }));
                          loadApparatusTypeDefaults(val);
                        } else {
                          const selected = apparatusOptions.find((o) => o.id === val);
                          setFormData((prev) => ({
                            ...prev,
                            apparatus_id: val,
                            apparatus_type: selected?.apparatus_type ?? '',
                            positions: selected?.positions ?? prev.positions,
                            min_staffing: selected?.min_staffing ? String(selected.min_staffing) : prev.min_staffing,
                          }));
                        }
                      }}
                      className="form-input"
                    >
                      <option value="">
                        {formData.category === 'specialty' ? 'Select vehicle...' : 'No specific vehicle (optional)'}
                      </option>
                      {apparatusSource === 'default'
                        ? FALLBACK_APPARATUS_TYPES.map((t) => (
                            <option key={t} value={t}>
                              {t.charAt(0).toUpperCase() + t.slice(1)}
                            </option>
                          ))
                        : apparatusOptions.map((o) => (
                            <option key={o.id} value={o.id}>
                              {o.unit_number ? `${o.unit_number} — ${o.name}` : o.name}
                              {o.apparatus_type ? ` (${enumLabel(o.apparatus_type)})` : ''}
                            </option>
                          ))}
                      {storedApparatusMissing && (
                        <option value={storedApparatusId}>
                          {retiredApparatusLabel ?? 'A vehicle no longer in service'} (inactive)
                        </option>
                      )}
                    </select>
                  )}
                </FormField>
                <p className="text-theme-text-muted mt-1 text-xs">
                  {apparatusSource === 'default'
                    ? formData.category === 'specialty'
                      ? 'Selecting a vehicle type will load default positions from your department settings.'
                      : 'Optionally assign a vehicle type to load default positions from your department settings.'
                    : formData.category === 'specialty'
                      ? "Select one of your department's vehicles. Positions and staffing will be loaded automatically."
                      : "Optionally assign one of your department's vehicles to this template."}
                </p>
              </div>
            )}

            {/* Equipment checklists.
                Duty templates only — an event template seats volunteers at a
                parade, it does not put a rig in service. */}
            {(formData.category === 'standard' || formData.category === 'specialty') && inventoryOn && (
              <div role="group" aria-label="Equipment checklists">
                <span className="form-label mb-1.5 flex items-center gap-1.5">
                  <ClipboardCheck className="h-4 w-4" aria-hidden="true" />
                  Equipment checklists
                </span>
                {checklistsUnavailable ? (
                  <p className="text-theme-text-muted text-xs">
                    {formData.equipment_check_template_ids.length > 0
                      ? `${countOf(formData.equipment_check_template_ids.length, 'checklist')} configured. The list cannot be loaded right now, but saving will keep them.`
                      : 'Checklists cannot be loaded right now.'}
                  </p>
                ) : checkTemplates.length === 0 ? (
                  <p className="text-theme-text-muted text-xs">
                    No equipment checklists have been built yet. Shifts from this template will use whatever checklists
                    their vehicle carries.
                  </p>
                ) : (
                  <div className="max-h-48 space-y-1 overflow-y-auto">
                    {checkTemplates.map((template) => {
                      const id = String(template.id);
                      const isSelected = formData.equipment_check_template_ids.includes(id);
                      return (
                        <label
                          key={id}
                          className="hover:bg-theme-surface-hover flex cursor-pointer items-center gap-2 rounded-md px-2 py-2"
                        >
                          <input
                            type="checkbox"
                            className="form-checkbox"
                            checked={isSelected}
                            onChange={() => toggleChecklist(id)}
                          />
                          <span className="text-theme-text-primary min-w-0 flex-1 truncate text-sm">
                            {template.name}
                          </span>
                          <span className="text-theme-text-muted shrink-0 text-xs">
                            {template.checkTiming === 'end_of_shift' ? 'End of shift' : 'Start of shift'}
                          </span>
                        </label>
                      );
                    })}
                  </div>
                )}
                <p className="text-theme-text-muted mt-1 text-xs">
                  Naming checklists here replaces the ones this shift&apos;s vehicle would otherwise carry. Leave them
                  all unticked to keep using the vehicle&apos;s own. When each is due, and who is expected to do it,
                  stay on the checklist itself.
                </p>
              </div>
            )}

            {/* Event-specific fields */}
            {formData.category === 'event' && (
              <>
                {/* Event Type */}
                <div role="group" aria-label="Event Type">
                  <span className="form-label mb-1.5">Event Type</span>
                  <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                    {EVENT_TYPES.map((et) => {
                      const ETIcon = et.icon;
                      const isSelected = formData.event_type === et.value;
                      return (
                        <button
                          key={et.value}
                          type="button"
                          onClick={() => setFormData((prev) => ({ ...prev, event_type: et.value }))}
                          className={`flex items-center gap-2 rounded-lg border p-2 text-left transition-colors ${
                            isSelected
                              ? 'border-purple-500/40 bg-purple-500/5'
                              : 'border-theme-surface-border bg-theme-surface-hover/20 hover:bg-theme-surface-hover/40'
                          }`}
                        >
                          <ETIcon
                            className={`h-3.5 w-3.5 shrink-0 ${isSelected ? 'text-purple-600 dark:text-purple-400' : 'text-theme-text-muted'}`}
                          />
                          <span
                            className={`truncate text-xs font-medium ${isSelected ? 'text-purple-700 dark:text-purple-400' : 'text-theme-text-primary'}`}
                          >
                            {et.label}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Quick-start from pre-built templates */}
                <div>
                  <div className="mb-1.5 flex items-center justify-between">
                    <span className="form-label mb-0">
                      <span className="flex items-center gap-1.5">
                        <Copy className="h-4 w-4" /> Quick Start
                      </span>
                    </span>
                  </div>
                  <p className="text-theme-text-muted mb-2 text-xs">
                    Start from a pre-built template, then customize. Or build from scratch below.
                  </p>
                  <div className="grid max-h-36 grid-cols-1 gap-1.5 overflow-y-auto sm:grid-cols-2">
                    {EVENT_TEMPLATE_STARTERS.filter(
                      (s) => !formData.event_type || s.eventType === formData.event_type
                    ).map((starter, i) => {
                      const evType = EVENT_TYPES.find((e) => e.value === starter.eventType);
                      const EvIcon = evType?.icon || PartyPopper;
                      return (
                        <button
                          key={i}
                          type="button"
                          onClick={() => applyStarter(starter)}
                          className="border-theme-surface-border bg-theme-surface-hover/20 hover:bg-theme-surface-hover/50 flex items-start gap-2 rounded-lg border p-2 text-left transition-colors"
                        >
                          <div
                            className="mt-1 h-2.5 w-2.5 shrink-0 rounded-full"
                            style={{ backgroundColor: starter.color }}
                          />
                          <div className="min-w-0">
                            <p className="text-theme-text-primary flex items-center gap-1 truncate text-xs font-medium">
                              <EvIcon className="text-theme-text-muted h-3 w-3 shrink-0" />
                              {starter.name}
                            </p>
                            <p className="text-theme-text-muted truncate text-[10px]">
                              {starter.resources.length} resource{starter.resources.length !== 1 ? 's' : ''}
                            </p>
                          </div>
                        </button>
                      );
                    })}
                    {formData.event_type &&
                      EVENT_TEMPLATE_STARTERS.filter((s) => s.eventType === formData.event_type).length === 0 && (
                        <p className="text-theme-text-muted col-span-2 py-2 text-center text-xs">
                          No starters for this event type — build from scratch below.
                        </p>
                      )}
                  </div>
                </div>

                {/* Resources / Units */}
                <div role="group" aria-label="Resources and Staffing">
                  <span className="form-label">
                    <span className="flex items-center gap-1.5">
                      <Users className="h-4 w-4" /> Resources &amp; Staffing
                    </span>
                  </span>
                  <p className="text-theme-text-muted mb-2 text-xs">
                    Add vehicles, first aid stations, bicycle teams, and other resources needed for this event.
                  </p>

                  {formData.resources.length > 0 && (
                    <div className="mb-3 space-y-2">
                      {formData.resources.map((res, ri) => {
                        const resOpt = RESOURCE_TYPE_OPTIONS.find((o) => o.value === res.type);
                        const ResIcon = resOpt?.icon || Truck;
                        return (
                          <div
                            key={ri}
                            className="border-theme-surface-border bg-theme-surface-hover/20 rounded-lg border p-2.5"
                          >
                            <div className="mb-2 flex items-center justify-between">
                              <div className="flex items-center gap-2">
                                <ResIcon className="text-theme-text-muted h-4 w-4" />
                                <span className="text-theme-text-primary text-sm font-medium">{res.label}</span>
                              </div>
                              <div className="flex items-center gap-2">
                                <span className="text-theme-text-muted text-[10px]">Qty:</span>
                                <DraftNumberInput
                                  aria-label={`Quantity of ${res.label}`}
                                  min={1}
                                  max={20}
                                  whole
                                  value={res.quantity}
                                  onValueChange={(qty) => updateResourceQuantity(ri, qty)}
                                  className="bg-theme-input-bg border-theme-input-border text-theme-text-primary w-14 rounded-sm border px-1.5 py-0.5 text-center text-xs"
                                />
                                {/* `type` stated: a bare button submits the form. */}
                                <button
                                  type="button"
                                  onClick={() => removeResource(ri)}
                                  className="rounded-sm p-0.5 text-red-500 hover:bg-red-500/10"
                                  aria-label={`Remove ${res.label}`}
                                  title="Remove resource"
                                >
                                  <X className="h-3.5 w-3.5" />
                                </button>
                              </div>
                            </div>
                            {/* Positions for this resource */}
                            <div className="flex flex-wrap items-center gap-1">
                              {res.positions.map((pos, pi) => (
                                <span
                                  key={pi}
                                  className="inline-flex items-center gap-0.5 rounded-sm bg-purple-500/10 px-1.5 py-0.5 text-[10px] text-purple-700 capitalize dark:text-purple-300"
                                >
                                  {positionLabel(resourcePositionName(pos))}
                                  <label className="ml-1 inline-flex items-center gap-0.5 normal-case">
                                    <input
                                      type="checkbox"
                                      aria-label={`Allow administrative members for ${positionLabel(resourcePositionName(pos))}`}
                                      checked={typeof pos !== 'string' && pos.allow_administrative_members === true}
                                      onChange={(event) => {
                                        const updated = [...res.positions];
                                        updated[pi] = {
                                          position: resourcePositionName(pos),
                                          required: typeof pos === 'string' ? true : pos.required,
                                          allow_administrative_members: event.target.checked,
                                        };
                                        updateResourcePositions(ri, updated);
                                      }}
                                    />
                                    Admin
                                  </label>
                                  <button
                                    type="button"
                                    aria-label={`Remove ${positionLabel(resourcePositionName(pos))}`}
                                    onClick={() => {
                                      const newPos = res.positions.filter((_, idx) => idx !== pi);
                                      updateResourcePositions(ri, newPos);
                                    }}
                                    className="ml-0.5 text-purple-700 hover:text-red-500 dark:text-purple-400"
                                  >
                                    <X className="h-2.5 w-2.5" />
                                  </button>
                                </span>
                              ))}
                              <select
                                aria-label="Add a position to this resource"
                                value=""
                                onChange={(e) => {
                                  if (e.target.value) {
                                    updateResourcePositions(ri, [
                                      ...res.positions,
                                      {
                                        position: e.target.value,
                                        required: true,
                                        allow_administrative_members: false,
                                      },
                                    ]);
                                  }
                                  e.target.value = '';
                                }}
                                className="bg-theme-input-bg border-theme-input-border text-theme-text-muted rounded-sm border px-1.5 py-0.5 text-[10px]"
                              >
                                <option value="">+ position</option>
                                {positionOptions.map((opt) => (
                                  <option key={opt.value} value={opt.value}>
                                    {opt.label}
                                  </option>
                                ))}
                              </select>
                            </div>
                            {res.quantity > 1 && (
                              <p className="text-theme-text-muted mt-1 text-[10px]">
                                {res.quantity} units x {res.positions.length} positions ={' '}
                                {res.quantity * res.positions.length} personnel
                              </p>
                            )}
                          </div>
                        );
                      })}
                      <div className="flex items-center justify-between rounded-lg border border-purple-500/20 bg-purple-500/5 p-2">
                        <span className="text-xs font-medium text-purple-700 dark:text-purple-400">
                          Total staffing: {totalResourceStaffing} personnel. With fewer, the shift is flagged as running
                          short.
                        </span>
                      </div>
                    </div>
                  )}

                  {/* Add resource button */}
                  <div className="flex flex-wrap gap-1.5">
                    {RESOURCE_TYPE_OPTIONS.map((opt) => {
                      const ResIcon = opt.icon;
                      return (
                        <button
                          key={opt.value}
                          type="button"
                          onClick={() => addResource(opt.value)}
                          className="text-theme-text-muted bg-theme-surface-hover/50 hover:bg-theme-surface-hover border-theme-surface-border inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[10px] font-medium transition-colors"
                        >
                          <ResIcon className="h-3 w-3" />
                          {opt.label}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </>
            )}

            <div>
              {/* Stacked at every width: side by side, a 512px dialog leaves each
                  half 223px, under the ~244px a time picker needs on one line. */}
              <div className="grid grid-cols-1 gap-4">
                <FormField id={TEMPLATE_FIELDS.start.id} label="Starts at" required error={fieldErrors.errors.start}>
                  {(field) => (
                    <TimeQuarterHour
                      {...field}
                      aria-label="Starts at"
                      value={formData.start_time_of_day}
                      onChange={(e) => {
                        edited('start');
                        edited('end');
                        setFormData((prev) => ({ ...prev, start_time_of_day: e.target.value }));
                      }}
                      className="form-input"
                    />
                  )}
                </FormField>
                <FormField id={TEMPLATE_FIELDS.end.id} label="Ends at" required error={fieldErrors.errors.end}>
                  {(field) => (
                    <TimeQuarterHour
                      {...field}
                      aria-label="Ends at"
                      value={formData.end_time_of_day}
                      onChange={(e) => {
                        edited('end');
                        setFormData((prev) => ({ ...prev, end_time_of_day: e.target.value }));
                      }}
                      className="form-input"
                    />
                  )}
                </FormField>
              </div>
              <p className="text-theme-text-secondary mt-1.5 text-xs">
                {spanHours === null ? (
                  'Pick a start and an end time.'
                ) : (
                  <>
                    {formatTimeOfDay(formData.start_time_of_day)} to {formatTimeOfDay(formData.end_time_of_day)} —{' '}
                    <span className="font-medium">
                      {runsMultipleDays && !isNaN(effectiveDuration) ? effectiveDuration : spanHours} hours
                    </span>
                    {runsMultipleDays && effectiveDuration > 24
                      ? ', over more than one day'
                      : spanHours >= 24
                        ? ', a full day'
                        : formData.end_time_of_day <= formData.start_time_of_day
                          ? ', ending the next day'
                          : ', the same day'}
                    .
                  </>
                )}
              </p>
              <label className="text-theme-text-secondary mt-2 flex cursor-pointer items-center gap-2 text-xs">
                <input
                  type="checkbox"
                  checked={runsMultipleDays}
                  onChange={(e) => {
                    setRunsMultipleDays(e.target.checked);
                    if (e.target.checked && spanHours !== null) {
                      setFormData((prev) => ({ ...prev, duration_hours: String(spanHours) }));
                    }
                  }}
                  className="form-checkbox"
                />
                This shift runs longer than the times above (a 48-hour tour, say)
              </label>
              {runsMultipleDays && (
                <FormField
                  id={TEMPLATE_FIELDS.duration.id}
                  label="Total hours on duty"
                  required
                  error={fieldErrors.errors.duration}
                  className="mt-2"
                >
                  {(field) => (
                    <input
                      {...field}
                      type="number"
                      inputMode="decimal"
                      value={formData.duration_hours}
                      onChange={(e) => {
                        edited('duration');
                        setFormData((prev) => ({ ...prev, duration_hours: e.target.value }));
                      }}
                      className="form-input w-32"
                      min="0.5"
                      step="0.5"
                    />
                  )}
                </FormField>
              )}
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <span className="form-label" id="template-color-label">
                  Calendar colour
                </span>
                <div className="flex flex-wrap gap-1.5" role="group" aria-labelledby="template-color-label">
                  {!formData.color || TEMPLATE_COLORS.some((c) => c.value === formData.color) ? null : (
                    <button
                      type="button"
                      aria-pressed={true}
                      className="border-theme-text-primary mobile-touch-target rounded-md border-2"
                      style={{ backgroundColor: formData.color }}
                      title={`Current colour (${formData.color})`}
                    >
                      <Check className="h-4 w-4 text-white drop-shadow" aria-hidden="true" />
                      <span className="sr-only">Current colour {formData.color}</span>
                    </button>
                  )}
                  {TEMPLATE_COLORS.map((c) => {
                    const isSelected = formData.color === c.value;
                    return (
                      <button
                        key={c.value}
                        type="button"
                        aria-pressed={isSelected}
                        onClick={() => setFormData((prev) => ({ ...prev, color: c.value }))}
                        className={`mobile-touch-target rounded-md border-2 transition-transform hover:scale-105 ${
                          isSelected ? 'border-theme-text-primary' : 'border-transparent'
                        }`}
                        style={{ backgroundColor: c.value }}
                        title={c.label}
                      >
                        {isSelected && <Check className="h-4 w-4 text-white drop-shadow" aria-hidden="true" />}
                        <span className="sr-only">{c.label}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
              {/* An event's crew is every seat on its resources: that total is
                  what is saved, so a second number here would be ignored. */}
              {usesCrewSize && (
                <FormField
                  id={TEMPLATE_FIELDS.min_staffing.id}
                  label="Smallest crew that can run"
                  required
                  error={fieldErrors.errors.min_staffing}
                  hint="Below this, the shift is flagged as running short."
                >
                  {(field) => (
                    <input
                      {...field}
                      type="number"
                      inputMode="numeric"
                      value={formData.min_staffing}
                      onChange={(e) => {
                        edited('min_staffing');
                        setFormData((prev) => ({ ...prev, min_staffing: e.target.value }));
                      }}
                      className="form-input w-28"
                      min="1"
                    />
                  )}
                </FormField>
              )}
            </div>

            {/* Crew Positions (not shown for event templates — they use resources editor) */}
            {formData.category !== 'event' && (
              <div role="group" aria-label="Crew Positions">
                <span className="form-label">
                  <span className="flex items-center gap-1.5">
                    <Users className="h-4 w-4" aria-hidden="true" /> Crew Positions
                  </span>
                </span>
                <p className="text-theme-text-muted mb-2 text-xs">
                  {/* "Toggle the switch" described a control that was never
                    built: the Required/Optional control is a button whose
                    label is its state, not a switch. */}
                  Define the crew structure for shifts created from this template. Click a position&apos;s Required
                  badge to make it optional.
                </p>
                {formData.positions.length > 0 && (
                  <div className="mb-2 space-y-2">
                    {formData.positions.map((entry, i) => (
                      <div key={i} className="flex items-center gap-2">
                        <select
                          aria-label={`Position ${String(i + 1)}`}
                          value={entry.position}
                          onChange={(e) => {
                            const updated = [...formData.positions];
                            updated[i] = { ...entry, position: e.target.value };
                            setFormData((prev) => ({ ...prev, positions: updated }));
                          }}
                          className="form-input-sm flex-1 rounded-lg"
                        >
                          {positionOptionsFor(entry.position).map((opt) => (
                            <option key={opt.value} value={opt.value}>
                              {opt.label}
                            </option>
                          ))}
                        </select>
                        <button
                          type="button"
                          onClick={() => {
                            const updated = [...formData.positions];
                            updated[i] = { ...entry, required: !entry.required };
                            setFormData((prev) => ({ ...prev, positions: updated }));
                          }}
                          className={`rounded-lg border px-2 py-1 text-xs font-medium transition-colors ${
                            entry.required
                              ? 'border-violet-300 bg-violet-500/10 text-violet-700 dark:border-violet-700 dark:text-violet-400'
                              : 'bg-theme-surface-hover text-theme-text-muted border-theme-surface-border'
                          }`}
                          title={
                            entry.required ? 'Required — click to make optional' : 'Optional — click to make required'
                          }
                        >
                          {entry.required ? 'Required' : 'Optional'}
                        </button>
                        <label className="text-theme-text-secondary flex items-center gap-1.5 text-xs whitespace-nowrap">
                          <input
                            type="checkbox"
                            checked={entry.allow_administrative_members === true}
                            onChange={(e) => {
                              const updated = [...formData.positions];
                              updated[i] = { ...entry, allow_administrative_members: e.target.checked };
                              setFormData((prev) => ({ ...prev, positions: updated }));
                            }}
                            className="border-theme-input-border rounded-sm"
                            aria-label={`Administrative access, position ${String(i + 1)}`}
                          />
                          Administrative access
                        </label>
                        <button
                          type="button"
                          onClick={() => {
                            const updated = formData.positions.filter((_, idx) => idx !== i);
                            setFormData((prev) => ({ ...prev, positions: updated }));
                          }}
                          className="rounded-lg p-1.5 text-red-500 transition-colors hover:bg-red-500/10"
                          aria-label={`Remove position ${i + 1}`}
                        >
                          <Minus className="h-4 w-4" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
                <button
                  type="button"
                  onClick={() =>
                    setFormData((prev) => ({
                      ...prev,
                      positions: [
                        ...prev.positions,
                        { position: 'firefighter', required: true, allow_administrative_members: false },
                      ],
                    }))
                  }
                  className="flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium text-red-600 transition-colors hover:bg-red-500/10 dark:text-red-400"
                >
                  <Plus className="h-3.5 w-3.5" /> Add Position
                </button>
              </div>
            )}

            <label className="text-theme-text-secondary flex cursor-pointer items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={formData.is_default}
                onChange={(e) => setFormData((prev) => ({ ...prev, is_default: e.target.checked }))}
                className="border-theme-input-border rounded-sm"
              />
              Set as default template
            </label>

            <label className="text-theme-text-secondary flex cursor-pointer items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={formData.open_to_all_members}
                onChange={(e) => setFormData((prev) => ({ ...prev, open_to_all_members: e.target.checked }))}
                className="border-theme-input-border rounded-sm"
              />
              Open to all operational members regardless of rank or training
            </label>
            <p className="text-theme-text-muted -mt-2 ml-6 text-xs">
              Administrative members can only use positions individually marked Administrative access above.
            </p>
          </div>

          {fieldErrors.formError && (
            <p role="alert" className={`shrink-0 px-6 pt-3 text-sm ${FIELD_ERROR_CLASS}`}>
              {fieldErrors.formError}
            </p>
          )}
          {savedExcept && (
            <p role="status" className="text-theme-text-secondary shrink-0 px-6 pt-3 text-sm">
              Template saved, except {TEMPLATE_FIELDS[savedExcept].label.toLowerCase()}. Fix the flagged field and save
              again to change it.
            </p>
          )}

          <div className="border-theme-surface-border flex shrink-0 justify-end gap-3 border-t p-6 pt-4">
            <button
              type="button"
              onClick={requestClose}
              className="text-theme-text-secondary hover:text-theme-text-primary touch:min-h-11 px-4 py-2"
            >
              Cancel
            </button>
            <button type="submit" disabled={isSubmitting} className="btn-primary px-6">
              {isSubmitting ? 'Saving...' : 'Save Template'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

export default TemplateFormModal;
