/**
 * Equipment Check Template List
 *
 * Inline template management for the Equipment settings tab.
 * Shows existing templates with summary info, active toggle,
 * and actions (edit, clone, delete). Links to the full builder
 * for create/edit.
 */

import React, { useState, useEffect, useCallback } from 'react';
import { Link } from 'react-router';
import { PrintDocumentButton } from '../../../components/PrintDocumentButton';
import { StationDocument } from '../../../services/stationDocumentService';
import {
  ClipboardCheck,
  Plus,
  Pencil,
  Trash2,
  Copy,
  Loader2,
  Search,
  Clock,
  Truck,
  Users,
  AlertCircle,
} from 'lucide-react';
import toast from 'react-hot-toast';
import { equipmentCheckService } from '@/modules/inventory/services/equipmentCheckApi';
import type { EquipmentCheckTemplate } from '../types/equipmentCheck';
import { TEMPLATE_TYPE_LABELS, normalizeCheckType, type TemplateType } from '../types/equipmentCheck';
import { positionLabel } from '../../scheduling/utils/positionLabels';
import { getErrorMessage } from '../../../utils/errorHandling';
import { CloneChecklistDialog } from './CloneChecklistDialog';
import { apparatusTypeLabel } from '../pages/equipmentCheckPresets';

import { useConfirm } from '../../../contexts/ConfirmContext';
import { useAuthStore } from '../../../stores/authStore';
// ─── Helpers ────────────────────────────────────────────────────────────────

const TIMING_LABELS: Record<string, { label: string; color: string }> = {
  start_of_shift: {
    label: 'Start of Shift',
    color: 'bg-blue-500/10 text-blue-700 dark:text-blue-400 border-blue-500/20',
  },
  end_of_shift: {
    label: 'End of Shift',
    color: 'bg-amber-500/10 text-amber-800 dark:text-amber-400 border-amber-500/20',
  },
};

const TEMPLATE_TYPE_COLORS: Record<string, string> = {
  equipment: 'bg-emerald-500/10 text-emerald-800 dark:text-emerald-400 border-emerald-500/20',
  vehicle: 'bg-orange-500/10 text-orange-800 dark:text-orange-400 border-orange-500/20',
  combined: 'bg-purple-500/10 text-purple-700 dark:text-purple-400 border-purple-500/20',
};

/** Lines a crew answers. Section headings and statements are layout. */
function countItems(template: EquipmentCheckTemplate): number {
  const answered = (checkType: string) => !['header', 'text'].includes(normalizeCheckType(checkType));
  return (template.compartments ?? []).reduce(
    (sum, c) => sum + (c.items ?? []).filter((item) => answered(item.checkType)).length,
    0
  );
}

// ─── Component ──────────────────────────────────────────────────────────────

export const EquipmentCheckTemplateList: React.FC = () => {
  const { confirm } = useConfirm();
  // A shared station shows the checklists and prints them; the server refuses
  // changes there (app/core/station_areas.py).
  const atStation = useAuthStore((state) => Boolean(state.user?.station));
  const [templates, setTemplates] = useState<EquipmentCheckTemplate[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [togglingId, setTogglingId] = useState<string | null>(null);
  const [hideInactive, setHideInactive] = useState(false);
  const [cloneTarget, setCloneTarget] = useState<EquipmentCheckTemplate | null>(null);
  // A failed load is not an empty list: "No check templates configured" with
  // a Create button led admins to re-create checklists that already exist.
  const [loadFailed, setLoadFailed] = useState(false);

  const loadTemplates = useCallback(async () => {
    try {
      const data = await equipmentCheckService.getEquipmentCheckTemplates();
      setTemplates(data);
      setLoadFailed(false);
    } catch (err) {
      setLoadFailed(true);
      toast.error(getErrorMessage(err, 'Failed to load templates'));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadTemplates();
  }, [loadTemplates]);

  const handleToggleActive = async (template: EquipmentCheckTemplate) => {
    setTogglingId(template.id);
    try {
      await equipmentCheckService.updateEquipmentCheckTemplate(template.id, {
        is_active: !template.isActive,
      });
      setTemplates((prev) => prev.map((t) => (t.id === template.id ? { ...t, isActive: !t.isActive } : t)));
      toast.success(`Template ${template.isActive ? 'deactivated' : 'activated'}`);
    } catch (err) {
      toast.error(getErrorMessage(err, 'Failed to update template'));
    } finally {
      setTogglingId(null);
    }
  };

  const handleDelete = async (template: EquipmentCheckTemplate) => {
    if (
      !(await confirm({
        title: 'Delete check template',
        message: `Delete "${template.name}"? Every compartment and item on it goes with it, and this cannot be undone.`,
        confirmLabel: 'Delete',
        cancelLabel: 'Keep it',
      }))
    )
      return;
    setDeletingId(template.id);
    try {
      await equipmentCheckService.deleteEquipmentCheckTemplate(template.id);
      setTemplates((prev) => prev.filter((t) => t.id !== template.id));
      toast.success('Template deleted');
    } catch (err) {
      toast.error(getErrorMessage(err, 'Failed to delete template'));
    } finally {
      setDeletingId(null);
    }
  };

  const hasInactive = templates.some((t) => !t.isActive);

  const filtered = templates.filter(
    (t) =>
      (!hideInactive || t.isActive) &&
      (!search ||
        t.name.toLowerCase().includes(search.toLowerCase()) ||
        (t.apparatusType ? apparatusTypeLabel(t.apparatusType) : '').toLowerCase().includes(search.toLowerCase()))
  );

  return (
    <div className="card-secondary p-5">
      <div className="mb-1 flex items-center justify-between">
        <h3 className="text-theme-text-primary flex items-center gap-2 text-base font-semibold">
          <ClipboardCheck className="h-4 w-4" /> Check Templates
        </h3>
        {/* touch:min-h-[44px] rather than a taller button everywhere: px-3
            py-1.5 renders 28px, under the touch minimum on a phone, while a
            pointer does not need the target a fingertip does. Same reasoning as
            form-input's own mobile-only floor. */}
        {!atStation && (
          <Link
            to="/inventory/admin/checklists/templates/new"
            className="touch:min-h-[44px] flex items-center gap-1 rounded-lg bg-red-800 px-3 py-1.5 text-xs font-medium text-white transition-colors hover:bg-red-900"
          >
            <Plus className="h-3.5 w-3.5" /> Create Template
          </Link>
        )}
      </div>
      <p className="text-theme-text-muted mb-4 text-xs">
        {atStation
          ? 'Checklists cannot be changed at a shared station. Use your own phone or computer.'
          : 'Define what gets checked on each apparatus at shift start or end.'}
      </p>

      {/* Search + Filter */}
      {(templates.length > 3 || search !== '' || hideInactive) && (
        <div className="mb-3 space-y-2">
          <div className="relative">
            <label htmlFor="template-search" className="sr-only">
              Filter templates
            </label>
            <Search
              className="text-theme-text-muted absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2"
              aria-hidden="true"
            />
            <input
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              id="template-search"
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Filter templates..."
              className="form-input-sm pr-3 pl-8"
            />
          </div>
          {hasInactive && (
            <label className="text-theme-text-muted flex cursor-pointer items-center gap-2 text-xs">
              <input
                type="checkbox"
                checked={hideInactive}
                onChange={(e) => setHideInactive(e.target.checked)}
                className="form-checkbox"
              />
              Hide inactive templates
            </label>
          )}
        </div>
      )}

      {loading ? (
        <div className="flex items-center justify-center py-8" role="status" aria-live="polite">
          <Loader2 className="text-theme-text-muted h-5 w-5 animate-spin" />
        </div>
      ) : loadFailed && templates.length === 0 ? (
        <div className="alert-danger flex flex-wrap items-center justify-between gap-3" role="alert">
          <p>The check templates could not be loaded.</p>
          <button
            type="button"
            className="btn-secondary btn-sm"
            onClick={() => {
              setLoading(true);
              void loadTemplates();
            }}
          >
            Try again
          </button>
        </div>
      ) : templates.length === 0 ? (
        <div className="border-theme-surface-border rounded-lg border border-dashed py-8 text-center">
          <AlertCircle className="text-theme-text-muted mx-auto mb-2 h-8 w-8" />
          <p className="text-theme-text-muted mb-2 text-sm">No check templates configured</p>
          <p className="text-theme-text-muted mb-3 text-xs">
            Create templates to define what crew members verify at shift start and end.
          </p>
          {!atStation && (
            <Link
              to="/inventory/admin/checklists/templates/new"
              className="touch:min-h-[44px] inline-flex items-center gap-1 rounded-lg bg-red-800 px-3 py-1.5 text-xs font-medium text-white transition-colors hover:bg-red-900"
            >
              <Plus className="h-3.5 w-3.5" /> Create First Template
            </Link>
          )}
        </div>
      ) : filtered.length === 0 ? (
        <p className="text-theme-text-muted py-4 text-center text-sm">
          {search ? <>No templates matching &ldquo;{search}&rdquo;</> : 'Every template is inactive.'}
        </p>
      ) : (
        <div className="space-y-2">
          {filtered.map((template) => {
            const timing = TIMING_LABELS[template.checkTiming];
            const itemCount = countItems(template);
            const compartmentCount = template.compartments?.length ?? 0;
            const isDeleting = deletingId === template.id;
            const isToggling = togglingId === template.id;

            return (
              <div
                key={template.id}
                className={`flex flex-wrap items-start gap-2 rounded-lg border p-2.5 transition-colors sm:flex-nowrap sm:gap-3 sm:p-3 ${
                  template.isActive
                    ? 'bg-theme-surface-hover/30 border-theme-surface-border'
                    : 'bg-theme-surface-hover/10 border-theme-surface-border/50 opacity-60'
                }`}
              >
                {/* Active toggle */}
                {!atStation && (
                  <button
                    onClick={() => {
                      void handleToggleActive(template);
                    }}
                    disabled={isToggling}
                    role="switch"
                    aria-checked={template.isActive}
                    aria-label={`${template.name} active`}
                    className={`toggle-track-sm mt-0.5 ${
                      template.isActive ? 'bg-theme-accent-red' : 'bg-theme-surface-border'
                    }`}
                  >
                    <span
                      aria-hidden="true"
                      className={`toggle-knob-sm ${template.isActive ? 'translate-x-6' : 'translate-x-1'}`}
                    />
                  </button>
                )}

                {/* Info: the rest of the switch's row on a phone, so the actions go under it. */}
                <div className="min-w-0 flex-1 basis-[calc(100%-4rem)] sm:basis-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="text-theme-text-primary truncate text-sm font-medium">{template.name}</p>
                    {!template.isActive && (
                      <span className="rounded border border-slate-500/30 bg-slate-500/10 px-1.5 py-0.5 text-xs font-semibold text-slate-600 dark:text-slate-300">
                        Draft
                      </span>
                    )}
                    {timing && (
                      <span
                        className={`rounded border px-1.5 py-0.5 text-xs font-medium sm:text-[10px] ${timing.color}`}
                      >
                        {timing.label}
                      </span>
                    )}
                    {template.templateType && template.templateType !== 'equipment' && (
                      <span
                        className={`rounded border px-1.5 py-0.5 text-xs font-medium sm:text-[10px] ${TEMPLATE_TYPE_COLORS[template.templateType] ?? ''}`}
                      >
                        {TEMPLATE_TYPE_LABELS[template.templateType as TemplateType] ?? template.templateType}
                      </span>
                    )}
                  </div>
                  <div className="text-theme-text-muted mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
                    {template.apparatusType && (
                      <span className="flex items-center gap-0.5">
                        <Truck className="h-3 w-3" /> {apparatusTypeLabel(template.apparatusType)}
                      </span>
                    )}
                    <span className="flex items-center gap-0.5">
                      <Clock className="h-3 w-3" /> {compartmentCount}{' '}
                      {compartmentCount === 1 ? 'compartment' : 'compartments'}, {itemCount}{' '}
                      {itemCount === 1 ? 'item' : 'items'}
                    </span>
                    {template.assignedPositions && template.assignedPositions.length > 0 && (
                      <span className="flex items-center gap-0.5">
                        <Users className="h-3 w-3" /> {template.assignedPositions.map(positionLabel).join(', ')}
                      </span>
                    )}
                  </div>
                  {template.description && (
                    <p className="text-theme-text-muted mt-1 truncate text-xs">{template.description}</p>
                  )}
                </div>

                {/* Actions */}
                <div className="ml-auto flex shrink-0 items-center gap-0.5">
                  {!atStation && (
                    <Link
                      to={`/inventory/admin/checklists/templates/${template.id}`}
                      className="text-theme-text-muted touch:min-h-[44px] touch:min-w-[44px] hover:bg-theme-surface-hover hover:text-theme-text-primary flex items-center justify-center rounded-md p-2 transition-colors sm:p-1.5"
                      aria-label={template.isActive ? `Edit ${template.name}` : `Continue editing ${template.name}`}
                    >
                      <Pencil className="h-4 w-4 sm:h-3.5 sm:w-3.5" aria-hidden="true" />
                      {!template.isActive && <span className="ml-1 hidden text-xs sm:inline">Continue editing</span>}
                    </Link>
                  )}
                  {/* Only appears when a receipt printer is registered. */}
                  <PrintDocumentButton
                    document={StationDocument.APPARATUS_CHECK_SHEET}
                    recordId={template.id}
                    label=""
                    ariaLabel={`Print ${template.name} check sheet`}
                    className="text-theme-text-muted touch:min-h-[44px] touch:min-w-[44px] hover:bg-theme-surface-hover hover:text-theme-text-primary flex items-center justify-center rounded-md p-2 transition-colors sm:p-1.5"
                  />
                  {!atStation && (
                    <>
                      <button
                        onClick={() => setCloneTarget(template)}
                        className="text-theme-text-muted touch:min-h-[44px] touch:min-w-[44px] flex items-center justify-center rounded-md p-2 transition-colors hover:bg-blue-500/10 hover:text-blue-600 sm:p-1.5"
                        aria-label={`Clone ${template.name}`}
                      >
                        <Copy className="h-4 w-4 sm:h-3.5 sm:w-3.5" aria-hidden="true" />
                      </button>
                      <button
                        onClick={() => {
                          void handleDelete(template);
                        }}
                        disabled={isDeleting}
                        className="text-theme-text-muted touch:min-h-[44px] touch:min-w-[44px] flex items-center justify-center rounded-md p-2 transition-colors hover:bg-red-500/10 hover:text-red-500 disabled:opacity-50 sm:p-1.5"
                        aria-label={`Delete ${template.name}`}
                      >
                        {isDeleting ? (
                          <Loader2 className="h-4 w-4 animate-spin sm:h-3.5 sm:w-3.5" aria-hidden="true" />
                        ) : (
                          <Trash2 className="h-4 w-4 sm:h-3.5 sm:w-3.5" aria-hidden="true" />
                        )}
                      </button>
                    </>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      <CloneChecklistDialog
        template={cloneTarget}
        onClose={() => setCloneTarget(null)}
        onCloned={(cloned) => {
          setTemplates((prev) => [...prev, cloned]);
          setCloneTarget(null);
        }}
      />
    </div>
  );
};

export default EquipmentCheckTemplateList;
