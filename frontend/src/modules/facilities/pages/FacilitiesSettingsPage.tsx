import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Loader2, Pencil, Plus, Settings, Trash2 } from 'lucide-react';
import toast from 'react-hot-toast';
import { useConfirm } from '@/contexts/ConfirmContext';
import { DialogPortal } from '@/components/DialogPortal';
import { DialogPanel } from '@/components/ux/DialogPanel';
import { facilitiesService } from '../../../services/facilitiesServices';
import { getErrorMessage } from '../../../utils/errorHandling';
import { placeApiError, useFieldErrors, type FieldSpecs } from '../../../hooks/useFieldErrors';
import { useDiscardGuard } from '../../../hooks/useDiscardGuard';
import { saveExceptRefused } from '../../../utils/saveExceptRefused';
import { FIELD_ERROR_CLASS, FormField } from '../../../components/ux/FormField';
import type { FacilityStatus, FacilityType, MaintenanceType } from '../types';
import { OperationsPageHeader } from '../../../components/operations/OperationsPageHeader';
import { LoadFailedNotice } from '../../../components/training/LoadFailedNotice';
type Lookup = FacilityType | FacilityStatus | MaintenanceType;
type Kind = 'types' | 'statuses' | 'maintenance';
// nameMax mirrors each lookup's Create schema (forms review F-2).
const definitions: Record<Kind, { title: string; singular: string; offeredOn: string; nameMax: number }> = {
  types: {
    title: 'Facility Types',
    singular: 'facility type',
    offeredOn: 'when creating or editing a facility',
    nameMax: 100,
  },
  statuses: {
    title: 'Facility Statuses',
    singular: 'facility status',
    offeredOn: 'when creating or editing a facility',
    nameMax: 100,
  },
  maintenance: {
    title: 'Maintenance Types',
    singular: 'maintenance type',
    offeredOn: 'when logging a maintenance record',
    nameMax: 200,
  },
};
const LOOKUP_FIELDS: FieldSpecs<'name'> = { name: { id: 'lookup-name', label: 'Name' } };
const capitalize = (value: string) => value.charAt(0).toUpperCase() + value.slice(1);
export default function FacilitiesSettingsPage() {
  const [data, setData] = useState<Record<Kind, Lookup[]>>({ types: [], statuses: [], maintenance: [] }),
    [loading, setLoading] = useState(true),
    // A failed load used to toast and then draw three empty editors, each
    // offering Add, which read as "nothing is set up yet".
    [loadError, setLoadError] = useState(false),
    [editing, setEditing] = useState<{ kind: Kind; item?: Lookup } | null>(null);
  const { confirm } = useConfirm();
  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [types, statuses, maintenance] = await Promise.all([
        facilitiesService.getTypes(),
        facilitiesService.getStatuses(),
        // Both states: this screen is the only one that can reactivate a
        // deactivated type, and the endpoint filters to active by default.
        facilitiesService.getMaintenanceTypes({ limit: 500, include_inactive: true }),
      ]);
      setData({ types, statuses, maintenance });
      setLoadError(false);
    } catch {
      setLoadError(true);
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => void load(), [load]);
  const remove = async (kind: Kind, item: Lookup) => {
    if ((item.usageCount ?? 0) > 0 || item.isSystem) return;
    if (
      !(await confirm({
        title: `Delete this ${definitions[kind].singular}?`,
        message: `“${item.name}” will no longer be offered ${definitions[kind].offeredOn}.`,
        confirmLabel: 'Delete',
        cancelLabel: 'Keep it',
        variant: 'danger',
      }))
    )
      return;
    try {
      if (kind === 'types') await facilitiesService.deleteType(item.id);
      else if (kind === 'statuses') await facilitiesService.deleteStatus(item.id);
      else await facilitiesService.deleteMaintenanceType(item.id);
      toast.success(`${capitalize(definitions[kind].singular)} deleted`);
    } catch (error) {
      toast.error(getErrorMessage(error, `Unable to delete ${definitions[kind].singular}`));
    } finally {
      await load();
    }
  };
  return (
    <div className="mx-auto max-w-7xl space-y-6">
      <OperationsPageHeader
        icon={Settings}
        title="Facility Settings"
        adminHeader
        subtitle="Choose the types and statuses offered on facility and maintenance record forms."
      />
      {loading ? (
        <div className="flex justify-center py-16" role="status">
          <Loader2 className="h-7 w-7 animate-spin" />
          <span className="sr-only">Loading facility settings</span>
        </div>
      ) : loadError ? (
        <LoadFailedNotice message="Failed to load facility settings." onRetry={() => void load()} />
      ) : (
        (Object.keys(definitions) as Kind[]).map((kind) => (
          <LookupEditor
            key={kind}
            kind={kind}
            items={data[kind]}
            onEdit={(item) => setEditing({ kind, item })}
            onAdd={() => setEditing({ kind })}
            onDelete={(item) => void remove(kind, item)}
          />
        ))
      )}
      {editing && (
        <LookupDialog
          kind={editing.kind}
          {...(editing.item ? { item: editing.item } : {})}
          onClose={() => setEditing(null)}
          onSaved={async () => {
            setEditing(null);
            await load();
          }}
          onPartlySaved={() => void load()}
        />
      )}
    </div>
  );
}
function LookupEditor({
  kind,
  items,
  onEdit,
  onAdd,
  onDelete,
}: {
  kind: Kind;
  items: Lookup[];
  onEdit: (item: Lookup) => void;
  onAdd: () => void;
  onDelete: (item: Lookup) => void;
}) {
  return (
    <section className="card overflow-hidden">
      <div className="split-row border-theme-surface-border gap-3 border-b p-4 sm:items-center">
        <div className="split-row-main">
          <h2 className="text-theme-text-primary font-semibold">{definitions[kind].title}</h2>
          <p className="text-theme-text-muted text-xs">Offered {definitions[kind].offeredOn}.</p>
        </div>
        <button
          className="split-row-aside btn-primary flex items-center gap-1 text-sm whitespace-nowrap"
          onClick={onAdd}
        >
          <Plus className="h-4 w-4 shrink-0" /> Add {definitions[kind].singular}
        </button>
      </div>
      <div className="overflow-x-auto">
        <table className="rwd-table w-full text-left text-sm">
          <thead>
            <tr>
              <th scope="col" className="p-3">
                Order
              </th>
              <th scope="col" className="p-3">
                Name
              </th>
              <th scope="col" className="p-3">
                State
              </th>
              <th scope="col" className="p-3">
                Owner
              </th>
              <th scope="col" className="p-3">
                Usage
              </th>
              <th scope="col" className="p-3 text-right">
                Actions
              </th>
            </tr>
          </thead>
          <tbody>
            {items.map((item, index) => {
              const used = item.usageCount ?? 0,
                reason = item.isSystem
                  ? 'System values cannot be deleted'
                  : used
                    ? `In use by ${used} record${used === 1 ? '' : 's'}`
                    : undefined;
              return (
                <tr className="border-theme-surface-border border-t" key={item.id}>
                  <td data-label="Order" className="p-3">
                    {item.sortOrder ?? index + 1}
                  </td>
                  <td data-label="Name" className="p-3 font-medium">
                    {item.name}
                  </td>
                  <td data-label="State" className="p-3">
                    {item.isActive === false ? 'Inactive' : 'Active'}
                  </td>
                  <td data-label="Owner" className="p-3">
                    {item.isSystem ? 'System' : 'Organization'}
                  </td>
                  <td data-label="Usage" className="p-3">
                    {used}
                  </td>
                  <td data-label="" className="p-3">
                    <div className="flex justify-end gap-2">
                      <button aria-label={`Edit ${item.name}`} className="btn-icon" onClick={() => onEdit(item)}>
                        <Pencil className="h-4 w-4" />
                      </button>
                      <button
                        aria-label={`Delete ${item.name}`}
                        title={reason}
                        className="btn-icon text-red-500 disabled:opacity-40"
                        disabled={Boolean(reason)}
                        onClick={() => onDelete(item)}
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}
function LookupDialog({
  kind,
  item,
  onClose,
  onSaved,
  onPartlySaved,
}: {
  kind: Kind;
  item?: Lookup;
  onClose: () => void;
  onSaved: () => Promise<void>;
  /** The list behind the dialog refreshes while the dialog stays open on a refused field. */
  onPartlySaved: () => void;
}) {
  const [name, setName] = useState(item?.name ?? ''),
    [active, setActive] = useState(item?.isActive !== false),
    [saving, setSaving] = useState(false);
  // What the dialog held when it opened (or last saved), so Escape, the X and
  // Cancel ask before throwing typed changes away (forms review F-6).
  const [baseline, setBaseline] = useState({ name: item?.name ?? '', active: item?.isActive !== false });
  const fieldErrors = useFieldErrors(LOOKUP_FIELDS);
  const requestClose = useDiscardGuard({
    isDirty: name !== baseline.name || active !== baseline.active,
    onClose,
  });
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    // Checked here rather than by greying out Save, which told an officer
    // nothing about why it would not press (forms review F-3).
    fieldErrors.setFormError(null);
    const problems: { name?: string } = {};
    if (!name.trim()) problems.name = `Enter a name for the ${definitions[kind].singular}.`;
    fieldErrors.setErrors(problems);
    // A new lookup is not created until its name is fixed; an edit saves the
    // rest (the Active switch) and keeps the stored name (owner rule, 2026-11-05).
    if (!item && problems.name) {
      fieldErrors.focusFirst(problems);
      return;
    }
    setSaving(true);
    // No sort_order: none of the three lookup models has that column and no
    // schema declares it, so Pydantic dropped it and the ordering the dialog
    // appeared to offer was never stored. The control is gone rather than
    // left writing nothing (CLAUDE.md pitfall #19).
    const payload = { name: name.trim(), is_active: active };
    try {
      if (item) {
        const update = (body: Record<string, unknown>) =>
          kind === 'types'
            ? facilitiesService.updateType(item.id, body)
            : kind === 'statuses'
              ? facilitiesService.updateStatus(item.id, body)
              : facilitiesService.updateMaintenanceType(item.id, body);
        const { refused } = await saveExceptRefused<'name', unknown>({
          payload,
          refused: problems,
          send: update,
          place: (err) => placeApiError(LOOKUP_FIELDS, err),
        });
        if (refused.name) {
          // Saved without the name; the dialog stays open with it flagged, and
          // only the name still counts as unsaved.
          onPartlySaved();
          fieldErrors.setErrors(refused);
          fieldErrors.setFormError(
            `${capitalize(definitions[kind].singular)} saved, except name. Fix it and save again.`
          );
          fieldErrors.focusFirst(refused);
          setBaseline({ name: baseline.name, active });
          return;
        }
      } else if (kind === 'types') {
        await facilitiesService.createType(payload);
      } else if (kind === 'statuses') {
        await facilitiesService.createStatus(payload);
      } else {
        await facilitiesService.createMaintenanceType(payload);
      }
      toast.success(`${capitalize(definitions[kind].singular)} saved`);
      await onSaved();
    } catch (error) {
      fieldErrors.focusFirst(fieldErrors.setFromApiError(error, `Unable to save ${definitions[kind].singular}`));
    } finally {
      setSaving(false);
    }
  };
  // Through DialogPortal/DialogPanel rather than a hand-rolled fixed overlay:
  // that shell had no focus trap, no Escape handling, no body scroll lock, and
  // never registered with useOverlaySurface — so on a phone the bottom nav bar
  // painted over its buttons.
  return (
    <DialogPortal>
      <div className="modal-overlay z-50 flex items-center justify-center p-4">
        <DialogPanel
          onClose={requestClose}
          className="modal-panel modal-panel-scroll w-full max-w-md space-y-4 p-5"
          role="dialog"
          aria-modal="true"
          aria-labelledby="lookup-title"
        >
          <form className="space-y-4" noValidate onSubmit={(event) => void submit(event)}>
            <h2 id="lookup-title" className="text-lg font-semibold">
              {item ? 'Edit' : 'Add'} {definitions[kind].singular}
            </h2>
            <FormField
              id={LOOKUP_FIELDS.name.id}
              label="Name"
              required
              error={fieldErrors.errors.name}
              maxLength={definitions[kind].nameMax}
              count={name.length}
            >
              {(field) => (
                <input
                  {...field}
                  className="form-input w-full"
                  value={name}
                  onChange={(e) => {
                    setName(e.target.value);
                    fieldErrors.setError('name', null);
                  }}
                />
              )}
            </FormField>
            <label className="mobile-touch-target flex items-center justify-start gap-2 text-sm">
              <input
                type="checkbox"
                className="form-checkbox"
                checked={active}
                onChange={(e) => setActive(e.target.checked)}
              />{' '}
              Active
            </label>
            {fieldErrors.formError && (
              <p role="alert" className={`text-sm ${FIELD_ERROR_CLASS}`}>
                {fieldErrors.formError}
              </p>
            )}
            <div className="flex justify-end gap-2">
              <button type="button" className="btn-secondary" onClick={requestClose}>
                Cancel
              </button>
              <button className="btn-primary" disabled={saving}>
                {saving ? 'Saving…' : 'Save'}
              </button>
            </div>
          </form>
        </DialogPanel>
      </div>
    </DialogPortal>
  );
}
