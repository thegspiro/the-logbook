/**
 * CategoriesTab Component
 *
 * Category list with inline create/edit form. Displays all admin hours
 * categories with options to create, edit, deactivate, and view QR codes.
 */

import React, { useState, useCallback } from 'react';
import { Link } from 'react-router';
import { Plus, Pencil, RotateCcw, Trash2, QrCode, Clock, AlertTriangle, Download } from 'lucide-react';
import { useAdminHoursStore } from '../store/adminHoursStore';
import { adminHoursEntryService, adminHoursSeedService } from '../services/api';
import type { AdminHoursCategory, AdminHoursCategoryCreate, AdminHoursCategoryUpdate } from '../types';
import CategoryForm from './CategoryForm';
import { CATEGORY_FIELD_IDS, CATEGORY_SERVER_FIELDS, type CategoryField } from './categoryFields';
import { mapServerFieldErrors } from '@/utils/serverFieldErrors';
import toast from 'react-hot-toast';
import { useSubmitGuard } from '@/hooks/useSubmitGuard';

import { useConfirm } from '../../../contexts/ConfirmContext';
const DEFAULT_COLORS = ['#3B82F6', '#10B981', '#F59E0B', '#EF4444', '#8B5CF6', '#EC4899', '#06B6D4', '#84CC16'];

interface CategoriesTabProps {
  onDataReload: () => void;
}

const CategoriesTab: React.FC<CategoriesTabProps> = ({ onDataReload }) => {
  const { confirm } = useConfirm();
  const categories = useAdminHoursStore((s) => s.categories);
  const categoriesLoading = useAdminHoursStore((s) => s.categoriesLoading);
  const categoriesLoadFailed = useAdminHoursStore((s) => s.categoriesLoadFailed);
  const fetchCategories = useAdminHoursStore((s) => s.fetchCategories);
  const createCategory = useAdminHoursStore((s) => s.createCategory);
  const updateCategory = useAdminHoursStore((s) => s.updateCategory);
  const deleteCategory = useAdminHoursStore((s) => s.deleteCategory);
  const clearStoreError = useAdminHoursStore((s) => s.clearError);
  const [fieldErrors, setFieldErrors] = useState<Partial<Record<CategoryField, string>>>({});

  const [showCreateForm, setShowCreateForm] = useState(false);
  const { busy, run } = useSubmitGuard();
  const [editingCategory, setEditingCategory] = useState<AdminHoursCategory | null>(null);
  const [formData, setFormData] = useState<AdminHoursCategoryCreate>({
    name: '',
    description: '',
    color: DEFAULT_COLORS[0],
    require_approval: true,
    auto_approve_under_hours: null,
    max_hours_per_session: 12,
    sort_order: 0,
  });

  const resetForm = useCallback(() => {
    setFormData({
      name: '',
      description: '',
      color: DEFAULT_COLORS[categories.length % DEFAULT_COLORS.length],
      require_approval: true,
      auto_approve_under_hours: null,
      max_hours_per_session: 12,
      sort_order: categories.length,
    });
    setShowCreateForm(false);
    setEditingCategory(null);
    setFieldErrors({});
  }, [categories.length]);

  /** Changes the form, dropping the error of any field that changed. */
  const changeForm = (next: AdminHoursCategoryCreate) => {
    setFieldErrors((prev) => {
      const kept = { ...prev };
      for (const key of Object.keys(prev) as CategoryField[]) {
        if (next[key] !== formData[key]) delete kept[key];
      }
      return kept;
    });
    setFormData(next);
  };

  /**
   * Puts a 422's refusals on their fields. The store has already raised its
   * own error, which the page shows as a toast naming the API field, so that
   * one is withdrawn when every refusal found a field.
   */
  const showFieldErrors = (err: unknown): Partial<Record<CategoryField, string>> | null => {
    const mapped = mapServerFieldErrors(err, CATEGORY_SERVER_FIELDS);
    const keys = Object.keys(mapped?.fieldErrors ?? {}) as CategoryField[];
    if (!mapped || !keys[0] || mapped.unmatched.length > 0) return null;
    clearStoreError();
    setFieldErrors(mapped.fieldErrors);
    document.getElementById(CATEGORY_FIELD_IDS[keys[0]])?.focus();
    return mapped.fieldErrors;
  };

  /** A name is the one thing a category cannot be saved without. */
  const blankName = (): boolean => {
    if (formData.name.trim()) return false;
    setFieldErrors({ name: 'Give the category a name.' });
    document.getElementById(CATEGORY_FIELD_IDS.name)?.focus();
    return true;
  };

  const handleCreate = (e: React.FormEvent) => {
    e.preventDefault();
    if (blankName()) return;
    return run(async () => {
      try {
        await createCategory(formData);
        toast.success('Category created');
        resetForm();
      } catch (err: unknown) {
        // A new category is created only once nothing is refused: each
        // refusal goes on its field. Anything else the store reports.
        showFieldErrors(err);
      }
    });
  };

  const handleUpdate = (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingCategory) return;
    if (blankName()) return;
    return run(() => saveEdit(editingCategory));
  };

  const saveEdit = async (cat: AdminHoursCategory) => {
    const updateData: AdminHoursCategoryUpdate = {
      name: formData.name,
      description: formData.description || null,
      color: formData.color || undefined,
      require_approval: formData.require_approval,
      auto_approve_under_hours: formData.auto_approve_under_hours,
      max_hours_per_session: formData.max_hours_per_session,
      sort_order: formData.sort_order,
    };
    try {
      await updateCategory(cat.id, updateData);
      toast.success('Category updated');
      resetForm();
    } catch (err: unknown) {
      // Owner rule (2026-11-05) for a single-save form: a value the category
      // cannot hold is not written, the rest saves, and the field keeps what
      // was typed, flagged, until it is fixed.
      const refused = showFieldErrors(err);
      if (!refused) return;
      const rest: AdminHoursCategoryUpdate = { ...updateData };
      for (const key of Object.keys(refused) as CategoryField[]) delete rest[key];
      try {
        await updateCategory(cat.id, rest);
        const [first] = Object.keys(refused) as CategoryField[];
        if (first) {
          toast.error(
            `Category saved, except ${CATEGORY_SERVER_FIELDS[first].label.toLowerCase()}: ${refused[first] ?? ''} Fix it and save again.`
          );
        }
      } catch {
        // The store reports a failure of the rest.
      }
    }
  };

  const handleDelete = async (id: string) => {
    if (
      !(await confirm({
        title: 'Deactivate this category?',
        message:
          'It stops being offered on new entries. Hours already logged against it keep their category and are not affected.',
        confirmLabel: 'Deactivate',
        cancelLabel: 'Keep it active',
        variant: 'warning',
      }))
    )
      return;
    try {
      await deleteCategory(id);
      toast.success('Category deactivated');
    } catch {
      // error handled by store
    }
  };

  const handleReactivate = (cat: AdminHoursCategory) =>
    run(async () => {
      try {
        await updateCategory(cat.id, { is_active: true });
        toast.success('Category reactivated');
      } catch {
        // error handled by store
      }
    });

  const startEdit = (cat: AdminHoursCategory) => {
    // The last category's refusals are not this one's.
    setFieldErrors({});
    setEditingCategory(cat);
    setFormData({
      name: cat.name,
      description: cat.description ?? '',
      color: cat.color ?? DEFAULT_COLORS[0],
      require_approval: cat.requireApproval,
      auto_approve_under_hours: cat.autoApproveUnderHours,
      max_hours_per_session: cat.maxHoursPerSession,
      sort_order: cat.sortOrder,
    });
    setShowCreateForm(true);
  };

  const [seeding, setSeeding] = useState(false);

  const handleSeedDefaults = async () => {
    try {
      setSeeding(true);
      const result = await adminHoursSeedService.seedDefaults();
      toast.success(`Created ${result.categories_count} categories and ${result.mappings_created} event mappings`);
      onDataReload();
    } catch {
      toast.error('Failed to load default categories');
    } finally {
      setSeeding(false);
    }
  };

  const handleCloseStaleSessions = async () => {
    try {
      const result = await adminHoursEntryService.closeStaleSessions();
      if (result.closedCount > 0) {
        toast.success(`Closed ${result.closedCount} stale ${result.closedCount === 1 ? 'session' : 'sessions'}`);
        onDataReload();
      } else {
        toast.success('No stale sessions found');
      }
    } catch {
      toast.error('Failed to close stale sessions');
    }
  };

  return (
    <div>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-theme-text-primary text-xl font-semibold">Hour Categories</h2>
        <div className="flex flex-wrap gap-2">
          <button
            onClick={() => {
              void handleCloseStaleSessions();
            }}
            className="btn-secondary text-theme-text-secondary flex items-center gap-2 px-3 text-sm transition"
            title="Close sessions that have run past their category's max hours. Closed sessions go to pending review."
          >
            <AlertTriangle className="h-4 w-4" />
            Close Stale Sessions
          </button>
          <button
            onClick={() => {
              resetForm();
              setShowCreateForm(true);
            }}
            className="btn-info flex items-center gap-2 transition"
          >
            <Plus className="h-4 w-4" />
            Add Category
          </button>
        </div>
      </div>

      {/* Create/Edit Form */}
      {showCreateForm && (
        <CategoryForm
          formData={formData}
          onChange={changeForm}
          errors={fieldErrors}
          onSubmit={
            editingCategory
              ? (e) => {
                  void handleUpdate(e);
                }
              : (e) => {
                  void handleCreate(e);
                }
          }
          isEditing={!!editingCategory}
          submitting={busy}
          onCancel={resetForm}
        />
      )}

      {/* Categories List */}
      {categoriesLoading ? (
        <div className="text-theme-text-secondary py-8 text-center">Loading categories...</div>
      ) : categoriesLoadFailed && categories.length === 0 ? (
        // Not "no categories": Load Default Categories matches by name, so
        // offering it here would re-create every default the department renamed.
        <div className="alert-danger flex flex-wrap items-center justify-between gap-3" role="alert">
          <p>The categories could not be loaded.</p>
          <button type="button" className="btn-secondary btn-sm" onClick={() => void fetchCategories(true)}>
            Try again
          </button>
        </div>
      ) : categories.length === 0 ? (
        <div className="bg-theme-surface rounded-lg py-12 text-center">
          <Clock className="text-theme-text-muted mx-auto mb-3 h-12 w-12" />
          <p className="text-theme-text-secondary mb-4">No categories yet. Load defaults or create your own.</p>
          <button
            onClick={() => {
              void handleSeedDefaults();
            }}
            disabled={seeding}
            className="btn-primary mx-auto flex items-center gap-2 text-sm"
          >
            <Download className="h-4 w-4" />
            {seeding ? 'Loading...' : 'Load Default Categories'}
          </button>
        </div>
      ) : (
        // One explicit column: an implicit one is sized by its content, and
        // the details row below does not wrap, so a single category made the
        // page 929px wide on a phone (W79-2).
        <div className="grid grid-cols-1 gap-4">
          {categories.map((cat) => (
            <div key={cat.id} className="bg-theme-surface flex min-w-0 items-center gap-4 rounded-lg p-4 shadow-md">
              <div className="h-4 w-4 shrink-0 rounded-full" style={{ backgroundColor: cat.color ?? '#6B7280' }} />
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2">
                  <h3 className="text-theme-text-primary font-semibold">{cat.name}</h3>
                  {!cat.isActive && (
                    <span className="rounded-full bg-red-500/20 px-2 py-0.5 text-xs text-red-900 dark:text-red-300">
                      Inactive
                    </span>
                  )}
                </div>
                {cat.description && (
                  <p className="text-theme-text-secondary mt-0.5 truncate text-sm">{cat.description}</p>
                )}
                <div className="text-theme-text-muted mt-1 flex flex-wrap gap-x-4 gap-y-1 text-xs">
                  <span>Approval: {cat.requireApproval ? 'Required' : 'Not required'}</span>
                  {cat.requireApproval && cat.autoApproveUnderHours ? (
                    <span>Auto-approved under {cat.autoApproveUnderHours}h</span>
                  ) : null}
                  <span>Manual entries: always reviewed</span>
                  {cat.maxHoursPerSession && <span>Max {cat.maxHoursPerSession}h/session</span>}
                </div>
              </div>
              <div className="flex shrink-0 items-center gap-2">
                <Link
                  to={`/admin-hours/categories/${cat.id}/qr-code`}
                  className="text-theme-text-secondary touch-target-phone p-2 transition hover:text-blue-500"
                  title="View QR Code"
                  aria-label={`QR code for ${cat.name}`}
                >
                  <QrCode className="h-5 w-5" />
                </Link>
                <button
                  onClick={() => startEdit(cat)}
                  type="button"
                  className="text-theme-text-secondary touch-target-phone p-2 transition hover:text-blue-500"
                  title="Edit"
                  aria-label={`Edit ${cat.name}`}
                >
                  <Pencil className="h-4 w-4" />
                </button>
                {!cat.isActive && (
                  <button
                    onClick={() => {
                      void handleReactivate(cat);
                    }}
                    type="button"
                    disabled={busy}
                    className="text-theme-text-secondary touch-target-phone p-2 transition hover:text-green-600"
                    title="Reactivate"
                    aria-label={`Reactivate ${cat.name}`}
                  >
                    <RotateCcw className="h-4 w-4" />
                  </button>
                )}
                {cat.isActive && (
                  <button
                    onClick={() => {
                      void handleDelete(cat.id);
                    }}
                    type="button"
                    className="text-theme-text-secondary touch-target-phone p-2 transition hover:text-red-500"
                    title="Deactivate"
                    aria-label={`Deactivate ${cat.name}`}
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};

export default CategoriesTab;
