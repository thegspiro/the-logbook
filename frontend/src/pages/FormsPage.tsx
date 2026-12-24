import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useSubmitGuard } from '@/hooks/useSubmitGuard';
import { DialogPanel } from '../components/ux/DialogPanel';
import { copyToClipboard } from '@/utils/clipboard';
import { getErrorMessage } from '@/utils/errorHandling';
import { useFieldErrors, type FieldSpecs } from '@/hooks/useFieldErrors';
import { FIELD_ERROR_CLASS, FormField } from '@/components/ux/FormField';
import toast from 'react-hot-toast';
import {
  FormInput,
  Plus,
  FileCheck,
  Search,
  Filter,
  Copy,
  Eye,
  AlertTriangle,
  X,
  AlertCircle,
  RefreshCw,
  Send,
  Undo2,
  Archive,
  Trash2,
  Globe,
  Link,
  ExternalLink,
  Plug,
  Check,
  Download,
  QrCode,
  Pencil,
  ArrowLeft,
  BarChart3,
} from 'lucide-react';
import { EmptyState, SkeletonText } from '../components/ux';
import { QRCodeSVG } from 'qrcode.react';
import { useAuthStore } from '../stores/authStore';
import { useConfirm } from '../contexts/ConfirmContext';
import {
  formsService,
  type FormDef,
  type FormsSummary,
  type FormCreate,
  type FormDetailDef,
  type FormIntegrationCreate,
} from '../services/api';
import { FormBuilder, FormRenderer, SubmissionViewer, FormResultsPanel } from '../components/forms';
import { FormNotifySettings } from '../components/forms/FormNotifySettings';
import { FormEmbedShare } from '../components/forms/FormEmbedShare';
import { fieldTypeLabel } from '../components/forms/fieldTypes';
import { FormStatus, FieldType, FORM_STATUS_LABELS } from '../constants/enums';
import {
  INTEGRATION_HINT_LABELS,
  INTEGRATION_TARGET_FIELDS,
  STARTER_TEMPLATES,
  type StarterTemplate,
} from './formConstants';
import { useTablist } from '../hooks/useTablist';
import { StatGrid } from '../components/ux/StatGrid';
import { AdminPageHeader } from '../components/admin/AdminPageHeader';

const countLabel = (count: number, noun: string) => `${count} ${noun}${count === 1 ? '' : 's'}`;

type FormCategory = 'all' | 'Safety' | 'Operations' | 'Administration' | 'Training' | 'Other';

// The API stores categories in lowercase; show them as labels.
const capitalize = (value: string) => value.charAt(0).toUpperCase() + value.slice(1);

// The server enforces this on both the in-app and the public submit path
// (FORM-10), and refuses anonymous submissions for such a form, since "once
// each" needs to know who is submitting.
/** FormBase.name max_length (forms review F-2). */
const FORM_NAME_MAX_LENGTH = 255;
const CREATE_LABEL_CLASS = 'text-theme-text-secondary mb-1 block text-sm font-medium';
const CREATE_FORM_FIELDS: FieldSpecs<'name' | 'description'> = {
  name: { id: 'form-name', label: 'Form Name' },
  description: { id: 'form-description', label: 'Description' },
};

const FORMS_PAGE_SIZE = 100;

/** How many of a form's newest submissions its integration counts are read from. */
const INTEGRATION_HEALTH_SAMPLE = 500;

const ONE_PER_PERSON_HINT =
  'Each member can submit once, whether in the app or through the public link. Submitting then requires signing in.';

const FormsPage: React.FC = () => {
  const tablist = useTablist();
  const tablist2 = useTablist();
  const { checkPermission } = useAuthStore();
  const { confirm } = useConfirm();
  const canManage = checkPermission('forms.manage');

  const [searchQuery, setSearchQuery] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<FormCategory>('all');
  const [activeTab, setActiveTab] = useState<'templates' | 'forms' | 'submissions'>('forms');
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [showShareModal, setShowShareModal] = useState(false);
  const [showIntegrationModal, setShowIntegrationModal] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const createErrors = useFieldErrors(CREATE_FORM_FIELDS);
  const clearCreateErrors = createErrors.clear;
  const [copiedSlug, setCopiedSlug] = useState<string | null>(null);

  // Data
  const [forms, setForms] = useState<FormDef[]>([]);
  const [summary, setSummary] = useState<FormsSummary | null>(null);
  const [selectedFormId, setSelectedFormId] = useState<string | null>(null);
  const { busy: integrationBusy, run: runIntegration } = useSubmitGuard();
  const [submissionsView, setSubmissionsView] = useState<'list' | 'results'>('list');
  const [selectedFormDetail, setSelectedFormDetail] = useState<FormDetailDef | null>(null);

  const [formData, setFormData] = useState({
    name: '',
    description: '',
    category: 'Operations',
    is_public: false,
    one_per_person: false,
  });

  // Form detail view (builder/preview/submissions)
  const [editingForm, setEditingForm] = useState<FormDetailDef | null>(null);
  const [detailTab, setDetailTab] = useState<'builder' | 'preview' | 'submissions' | 'results'>('builder');

  // Integration state
  const [integrationTarget, setIntegrationTarget] = useState('membership');
  const [integrationType, setIntegrationType] = useState('membership_interest');
  const [fieldMappings, setFieldMappings] = useState<Record<string, string>>({});
  // Shown inside the Integrations dialog: the page banner sits behind it.
  const [integrationError, setIntegrationError] = useState<string | null>(null);
  const [integrationHealth, setIntegrationHealth] = useState<{
    total: number;
    processed: number;
    succeeded: number;
    failed: number;
  } | null>(null);

  // Search refetches on every keystroke, so an earlier, slower response must
  // not replace the list for what the officer has typed since.
  const latestListRequest = useRef(0);
  const loadData = useCallback(async () => {
    const request = ++latestListRequest.current;
    setLoading(true);
    setError(null);
    try {
      const filters = {
        search: searchQuery.trim() || undefined,
        category: categoryFilter !== 'all' ? categoryFilter : undefined,
      };
      const [firstPage, summaryRes] = await Promise.all([
        formsService.getForms({ ...filters, skip: 0, limit: FORMS_PAGE_SIZE }),
        formsService.getSummary(),
      ]);
      // Every form, not the first page: the list has no paging of its own, and
      // the Submissions tab offers only the forms loaded here.
      const loaded = new Map(firstPage.forms.map((f) => [f.id, f]));
      for (let skip = FORMS_PAGE_SIZE; skip < firstPage.total; skip += FORMS_PAGE_SIZE) {
        if (request !== latestListRequest.current) return;
        const page = await formsService.getForms({ ...filters, skip, limit: FORMS_PAGE_SIZE });
        page.forms.forEach((f) => loaded.set(f.id, f));
      }
      if (request !== latestListRequest.current) return;
      setForms([...loaded.values()]);
      setSummary(summaryRes);
    } catch (err: unknown) {
      if (request !== latestListRequest.current) return;
      const message = getErrorMessage(err, 'Failed to load forms');
      setError(message);
    } finally {
      if (request === latestListRequest.current) setLoading(false);
    }
  }, [searchQuery, categoryFilter]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  // Each opening of Create Form starts without the last attempt's errors.
  useEffect(() => {
    if (showCreateModal) clearCreateErrors();
  }, [showCreateModal, clearCreateErrors]);

  const handleCreateForm = async () => {
    // Checked here rather than by greying out Create Form, which told a
    // member nothing about why it would not press (forms review F-3).
    createErrors.setFormError(null);
    if (!formData.name.trim()) {
      const problems = { name: 'Enter a name for the form.' };
      createErrors.setErrors(problems);
      createErrors.focusFirst(problems);
      return;
    }
    createErrors.setErrors({});
    setCreating(true);
    try {
      await formsService.createForm({
        name: formData.name,
        description: formData.description || undefined,
        category: formData.category,
        is_public: formData.is_public,
        allow_multiple_submissions: !formData.one_per_person,
      });
      setShowCreateModal(false);
      setFormData({ name: '', description: '', category: 'Operations', is_public: false, one_per_person: false });
      await loadData();
    } catch (err: unknown) {
      // In the dialog, which stays open: the page-level banner this used to
      // set sat behind the modal, out of sight.
      createErrors.focusFirst(createErrors.setFromApiError(err, 'Failed to create form'));
    } finally {
      setCreating(false);
    }
  };

  const handleUseTemplate = async (template: StarterTemplate) => {
    setCreating(true);
    try {
      const createData: FormCreate = {
        name: template.name,
        description: template.description,
        category: template.category,
        is_public: template.isPublic || false,
        // When the template declares an integrationHint, set
        // integration_type on the form so submission processing
        // uses label-based mapping directly — no separate
        // FormIntegration record needed.
        integration_type: template.integrationHint,
        fields: template.fields.map((f, i) => ({
          label: f.label,
          field_type: f.field_type,
          required: f.required,
          sort_order: i,
          ...(f.options ? { options: f.options } : {}),
        })),
      };
      await formsService.createForm(createData);
      setActiveTab('forms');
      await loadData();
    } catch (err: unknown) {
      const message = getErrorMessage(err, 'Failed to create from template');
      setError(message);
    } finally {
      setCreating(false);
    }
  };

  const handlePublish = async (formId: string) => {
    try {
      // The server says what publishing will not do — today, a public request
      // form whose submissions file nothing while public intake is off in
      // Events settings. Read there because that setting needs events.manage.
      const warnings = await formsService.getPublishWarnings(formId);
      if (warnings.length > 0) {
        const proceed = await confirm({
          title: 'Publish this form?',
          message: (
            <div className="space-y-2 text-left">
              {warnings.map((warning) => (
                <p key={warning.code}>{warning.message}</p>
              ))}
            </div>
          ),
          confirmLabel: 'Publish anyway',
          cancelLabel: 'Not yet',
          variant: 'warning',
        });
        if (!proceed) return;
      }
      await formsService.publishForm(formId);
      await loadData();
    } catch (err: unknown) {
      const message = getErrorMessage(err, 'Failed to publish form');
      setError(message);
    }
  };

  const handleUnpublish = async (form: FormDef) => {
    const proceed = await confirm({
      title: 'Unpublish this form?',
      message: (
        <>
          <strong>{form.name}</strong> will return to draft and stop accepting submissions. Existing submissions are
          kept.{form.is_public && ' The public link will stop working until you publish it again.'}
        </>
      ),
      confirmLabel: 'Unpublish',
      cancelLabel: 'Cancel',
      variant: 'warning',
    });
    if (!proceed) return;

    try {
      await formsService.updateForm(form.id, { status: FormStatus.DRAFT });
      await loadData();
    } catch (err: unknown) {
      setError(getErrorMessage(err, 'Failed to unpublish form'));
    }
  };

  const handleRestore = async (formId: string) => {
    try {
      await formsService.updateForm(formId, { status: FormStatus.DRAFT });
      toast.success('Form restored as a draft');
      await loadData();
    } catch (err: unknown) {
      setError(getErrorMessage(err, 'Failed to restore form'));
    }
  };

  const handleArchive = async (formId: string) => {
    try {
      await formsService.archiveForm(formId);
      await loadData();
    } catch (err: unknown) {
      const message = getErrorMessage(err, 'Failed to archive form');
      setError(message);
    }
  };

  // The backend archives a form that has submissions instead of deleting it
  // (the submissions are the department's record), and deletes one that has
  // none. The list's submission_count says which this will be.
  const handleDelete = async (form: FormDef) => {
    const count = form.submission_count;
    const submissions = count === undefined ? '' : `${count} submission${count === 1 ? '' : 's'}`;
    const willArchive = count !== undefined && count > 0;
    const confirmed = await confirm(
      count === undefined
        ? {
            title: 'Delete this form?',
            message: (
              <>
                If anyone has submitted <strong>{form.name}</strong>, it is archived instead of deleted, so those
                submissions are kept and it stops taking new ones. Otherwise it is deleted permanently, which cannot be
                undone.
              </>
            ),
            confirmLabel: 'Delete form',
            cancelLabel: 'Keep form',
          }
        : willArchive
          ? {
              title: 'Archive this form?',
              message: (
                <>
                  <strong>{form.name}</strong> has {submissions}, so it is archived instead of deleted: it stops taking
                  new submissions, and the {submissions} already made are kept.
                  {form.status === FormStatus.ARCHIVED ? ' It is already archived, so nothing changes.' : ''}
                </>
              ),
              confirmLabel: 'Archive form',
              cancelLabel: 'Keep form',
            }
          : {
              title: 'Delete this form?',
              message: (
                <>
                  <strong>{form.name}</strong> has no submissions, so it is deleted permanently. This cannot be undone.
                </>
              ),
              confirmLabel: 'Delete form',
              cancelLabel: 'Keep form',
            }
    );
    if (!confirmed) return;
    try {
      await formsService.deleteForm(form.id);
      if (count === undefined) toast.success('Form deleted, or archived if it had submissions');
      else toast.success(willArchive ? `Form archived; its ${submissions} are kept` : 'Form deleted');
      await loadData();
    } catch (err: unknown) {
      const message = getErrorMessage(err, 'Failed to delete form');
      setError(message);
    }
  };

  const handleTogglePublic = async (form: FormDef) => {
    try {
      await formsService.updateForm(form.id, { is_public: !form.is_public });
      await loadData();
    } catch (err: unknown) {
      const message = getErrorMessage(err, 'Failed to update form');
      setError(message);
    }
  };

  const handleToggleEmbed = async (form: FormDef) => {
    try {
      await formsService.updateForm(form.id, { allow_embed: !form.allow_embed });
      await loadData();
    } catch (err: unknown) {
      setError(getErrorMessage(err, 'Failed to update form'));
    }
  };

  const handleToggleRequireAuthentication = async (form: FormDef) => {
    try {
      await formsService.updateForm(form.id, { require_authentication: !form.require_authentication });
      await loadData();
    } catch (err: unknown) {
      const message = getErrorMessage(err, 'Failed to update form');
      setError(message);
    }
  };

  const [savingOnePerPerson, setSavingOnePerPerson] = useState(false);

  const handleToggleOnePerPerson = async (form: FormDetailDef) => {
    setSavingOnePerPerson(true);
    try {
      const allow = !form.allow_multiple_submissions;
      await formsService.updateForm(form.id, { allow_multiple_submissions: allow });
      setEditingForm({ ...form, allow_multiple_submissions: allow });
      await loadData();
    } catch (err: unknown) {
      setError(getErrorMessage(err, 'Failed to update form'));
    } finally {
      setSavingOnePerPerson(false);
    }
  };

  const handleViewSubmissions = (formId: string) => {
    setSelectedFormId(formId);
    setActiveTab('submissions');
  };

  const handleEditForm = async (formId: string) => {
    try {
      const detail = await formsService.getForm(formId);
      setError(null);
      setEditingForm(detail);
      setDetailTab('builder');
    } catch (err: unknown) {
      const message = getErrorMessage(err, 'Failed to load form');
      setError(message);
    }
  };

  const handleCloseEditor = () => {
    setEditingForm(null);
    void loadData(); // Refresh list to reflect any changes
  };

  const handleShareForm = (form: FormDef) => {
    setError(null);
    setSelectedFormDetail(null);
    setSelectedFormId(form.id);
    setShowShareModal(true);
  };

  const handleOpenIntegrationModal = async (formId: string) => {
    try {
      const [detail, subsData] = await Promise.all([
        formsService.getForm(formId),
        formsService.getSubmissions(formId, { skip: 0, limit: INTEGRATION_HEALTH_SAMPLE }),
      ]);
      setSelectedFormDetail(detail);
      setSelectedFormId(formId);
      // Mappings are field ids of the form they were chosen on; carried into
      // another form's dialog they would be stored there and map nothing.
      setIntegrationTarget('membership');
      setIntegrationType('membership_interest');
      setFieldMappings({});
      setIntegrationError(null);

      // Compute integration health from submissions
      const subs = subsData.submissions;
      let processed = 0;
      let succeeded = 0;
      let failed = 0;
      for (const sub of subs) {
        if (sub.integration_processed && sub.integration_result) {
          processed++;
          const results = Object.values(sub.integration_result as Record<string, Record<string, unknown>>);
          if (results.some((r) => r.success === false)) {
            failed++;
          } else {
            succeeded++;
          }
        }
      }
      setIntegrationHealth({ total: subsData.total, processed, succeeded, failed });
      setShowIntegrationModal(true);
    } catch (err: unknown) {
      const message = getErrorMessage(err, 'Failed to load form details');
      setError(message);
    }
  };

  const handleAddIntegration = () =>
    runIntegration(async () => {
      if (!selectedFormId) return;

      // Validate that required mappings are present
      const targetFields = INTEGRATION_TARGET_FIELDS[integrationType] ?? [];
      const missingRequired = targetFields.filter((tf) => tf.required && !fieldMappings[tf.key]).map((tf) => tf.label);
      if (missingRequired.length > 0) {
        setIntegrationError(`Choose a form field for: ${missingRequired.join(', ')}`);
        return;
      }
      // One entry per form field is stored, so a field chosen for two targets
      // would fill only the second.
      const chosen = Object.entries(fieldMappings).filter(([, fieldId]) => fieldId);
      const reused = chosen.find(([, fieldId], i) => chosen.findIndex(([, other]) => other === fieldId) !== i);
      if (reused) {
        const fieldId = reused[1];
        const label = selectedFormDetail?.fields.find((f) => f.id === fieldId)?.label ?? 'A form field';
        const targets = chosen
          .filter(([, other]) => other === fieldId)
          .map(([key]) => targetFields.find((tf) => tf.key === key)?.label ?? key);
        setIntegrationError(`"${label}" can fill only one of: ${targets.join(', ')}`);
        return;
      }
      setIntegrationError(null);

      // Build mappings: { formFieldId → targetFieldName }
      // The backend expects this direction: form field ID as key, target field name as value
      const mappings: Record<string, string> = {};
      for (const [targetKey, formFieldId] of Object.entries(fieldMappings)) {
        if (formFieldId) {
          mappings[formFieldId] = targetKey;
        }
      }

      try {
        const data: FormIntegrationCreate = {
          target_module: integrationTarget,
          integration_type: integrationType,
          field_mappings: mappings,
          is_active: true,
        };
        await formsService.addIntegration(selectedFormId, data);
        const detail = await formsService.getForm(selectedFormId);
        setSelectedFormDetail(detail);
        setFieldMappings({});
      } catch (err: unknown) {
        setIntegrationError(getErrorMessage(err, 'Failed to add integration'));
      }
    });

  const handleDeleteIntegration = async (integrationId: string) => {
    if (!selectedFormId) return;
    const confirmed = await confirm({
      title: 'Delete this integration?',
      message:
        'Automatic processing stops: new submissions to this form will no longer be sent to the connected module. Submissions already processed are not changed.',
      confirmLabel: 'Delete integration',
      cancelLabel: 'Keep integration',
    });
    if (!confirmed) return;
    try {
      await formsService.deleteIntegration(selectedFormId, integrationId);
      const detail = await formsService.getForm(selectedFormId);
      setSelectedFormDetail(detail);
    } catch (err: unknown) {
      setIntegrationError(getErrorMessage(err, 'Failed to delete integration'));
    }
  };

  const copyPublicUrl = async (slug: string) => {
    try {
      await copyToClipboard(`${window.location.origin}/f/${slug}`);
      setCopiedSlug(slug);
      setTimeout(() => setCopiedSlug(null), 2000);
    } catch {
      toast.error('Could not copy the link. Open the form and copy its address instead.');
    }
  };

  const getPublicUrl = (slug: string) => `${window.location.origin}/f/${slug}`;

  const filteredTemplates = STARTER_TEMPLATES.filter((t) => {
    const matchesSearch =
      t.name.toLowerCase().includes(searchQuery.toLowerCase()) ||
      t.description.toLowerCase().includes(searchQuery.toLowerCase());
    const matchesCategory = categoryFilter === 'all' || t.category === categoryFilter;
    return matchesSearch && matchesCategory;
  });

  const statusColor = (s: string) => {
    switch (s) {
      case FormStatus.PUBLISHED:
        return 'bg-green-500/10 text-green-800 dark:text-green-400 border-green-500/30';
      case FormStatus.DRAFT:
        return 'bg-yellow-500/10 text-yellow-800 dark:text-yellow-400 border-yellow-500/30';
      case FormStatus.ARCHIVED:
        return 'bg-theme-surface-secondary text-theme-text-muted border-theme-surface-border';
      default:
        return 'bg-theme-surface-secondary text-theme-text-muted border-theme-surface-border';
    }
  };

  const cardBorderColor = (s: string) => {
    switch (s) {
      case FormStatus.PUBLISHED:
        return 'border-l-green-500';
      case FormStatus.DRAFT:
        return 'border-l-yellow-500';
      case FormStatus.ARCHIVED:
        return 'border-l-theme-text-muted';
      default:
        return 'border-l-theme-text-muted';
    }
  };

  return (
    <div className="min-h-screen">
      <div data-page-main className="mx-auto max-w-7xl px-4 py-6 sm:px-6 sm:py-8">
        <AdminPageHeader
          title="Forms"
          description="Build forms, share them publicly, and send responses to other modules"
          actions={
            <>
              <button
                onClick={() => {
                  void loadData();
                }}
                className="btn-secondary btn-icon-sm"
                aria-label="Refresh forms"
              >
                <RefreshCw className="h-5 w-5" aria-hidden="true" />
              </button>
              {canManage && (
                <button onClick={() => setShowCreateModal(true)} className="btn-primary inline-flex items-center gap-2">
                  <Plus className="h-4 w-4" aria-hidden="true" />
                  <span>Create Form</span>
                </button>
              )}
            </>
          }
          className="mb-8"
        />

        {/* Stats. Drawn while they load, placeholders where the figures go:
            appearing with the figures pushed the tabs and the list ~330px down
            on a phone. A failed summary drops the row and says so below. */}
        {(summary || loading) && (
          <StatGrid columns={5} gap={4} className="mb-8" role="region" aria-label="Forms statistics">
            <div className="card p-4">
              <p className="text-theme-text-muted text-xs font-medium uppercase">Total Forms</p>
              <p className="text-theme-text-primary mt-1 text-2xl font-bold">
                {summary ? summary.total_forms : <SkeletonText className="w-10" />}
              </p>
            </div>
            <div className="card p-4">
              <p className="text-theme-text-muted text-xs font-medium uppercase">Published</p>
              <p className="mt-1 text-2xl font-bold text-green-700 dark:text-green-400">
                {summary ? summary.published_forms : <SkeletonText className="w-10" />}
              </p>
            </div>
            <div className="card p-4">
              <p className="text-theme-text-muted text-xs font-medium uppercase">Drafts</p>
              <p className="mt-1 text-2xl font-bold text-yellow-700 dark:text-yellow-400">
                {summary ? summary.draft_forms : <SkeletonText className="w-10" />}
              </p>
            </div>
            <div className="card p-4">
              <p className="text-theme-text-muted text-xs font-medium uppercase">Public Forms</p>
              <p className="mt-1 text-2xl font-bold text-cyan-700 dark:text-cyan-400">
                {summary ? summary.public_forms : <SkeletonText className="w-10" />}
              </p>
            </div>
            <div className="card p-4">
              <p className="text-theme-text-muted text-xs font-medium uppercase">Submissions This Month</p>
              <p className="mt-1 text-2xl font-bold text-red-700 dark:text-red-400">
                {summary ? summary.submissions_this_month : <SkeletonText className="w-10" />}
              </p>
            </div>
          </StatGrid>
        )}

        {/* Error Banner */}
        {error && !showShareModal && !editingForm && (
          <div
            className="mb-6 rounded-lg border border-red-500/30 bg-red-500/10 p-4"
            role="alert"
            aria-live="assertive"
          >
            <div className="flex items-center space-x-2">
              <AlertCircle className="h-5 w-5 shrink-0 text-red-700 dark:text-red-400" aria-hidden="true" />
              <p className="text-sm text-red-700 dark:text-red-300">{error}</p>
              <button
                onClick={() => setError(null)}
                className="ml-auto text-red-700 hover:text-red-700 dark:text-red-400 dark:hover:text-red-300"
                aria-label="Dismiss error"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
          </div>
        )}

        {/* Tabs */}
        <div
          className="bg-theme-surface-secondary hscroll mb-6 flex max-w-full space-x-1 rounded-lg p-1"
          role="tablist"
          {...tablist}
          aria-label="Forms views"
          data-mobile-scroll-region
        >
          <button
            onClick={() => setActiveTab('forms')}
            role="tab"
            aria-selected={activeTab === 'forms'}
            className={`min-h-11 rounded-md px-4 py-2 text-sm font-medium transition-colors ${
              activeTab === 'forms' ? 'bg-red-800 text-white' : 'text-theme-text-muted hover:text-theme-text-primary'
            }`}
          >
            Forms
          </button>
          <button
            onClick={() => setActiveTab('templates')}
            role="tab"
            aria-selected={activeTab === 'templates'}
            className={`min-h-11 rounded-md px-4 py-2 text-sm font-medium transition-colors ${
              activeTab === 'templates'
                ? 'bg-red-800 text-white'
                : 'text-theme-text-muted hover:text-theme-text-primary'
            }`}
          >
            Starter Templates
          </button>
          <button
            onClick={() => setActiveTab('submissions')}
            role="tab"
            aria-selected={activeTab === 'submissions'}
            className={`min-h-11 rounded-md px-4 py-2 text-sm font-medium transition-colors ${
              activeTab === 'submissions'
                ? 'bg-red-800 text-white'
                : 'text-theme-text-muted hover:text-theme-text-primary'
            }`}
          >
            Submissions
          </button>
        </div>

        {/* Search & Filters */}
        <div className="card mb-6 p-4" role="search" aria-label="Search and filter forms">
          <div className="flex flex-col items-center gap-4 md:flex-row">
            <div className="relative w-full flex-1 md:max-w-md">
              <Search
                className="text-theme-text-muted absolute top-1/2 left-3 h-5 w-5 -translate-y-1/2 transform"
                aria-hidden="true"
              />
              <label htmlFor="forms-search" className="sr-only">
                Search forms
              </label>
              <input
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                id="forms-search"
                type="text"
                aria-label="Search forms"
                placeholder="Search forms..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="form-input placeholder-theme-text-muted pr-4 pl-10"
              />
            </div>
            <div className="flex items-center space-x-2">
              <Filter className="text-theme-text-muted h-5 w-5" aria-hidden="true" />
              <label htmlFor="forms-category-filter" className="sr-only">
                Filter by category
              </label>
              <select
                id="forms-category-filter"
                value={categoryFilter}
                onChange={(e) => setCategoryFilter(e.target.value as FormCategory)}
                className="form-input"
              >
                <option value="all">All Categories</option>
                <option value="Safety">Safety</option>
                <option value="Operations">Operations</option>
                <option value="Administration">Administration</option>
                <option value="Training">Training</option>
                <option value="Other">Other</option>
              </select>
            </div>
          </div>
        </div>

        {/* Forms Tab */}
        {activeTab === 'forms' && (
          <>
            {loading ? (
              <div className="card p-12 text-center" role="status" aria-live="polite">
                <RefreshCw className="text-theme-text-muted mx-auto mb-3 h-8 w-8 animate-spin" aria-hidden="true" />
                <p className="text-theme-text-secondary" role="status" aria-live="polite">
                  Loading forms...
                </p>
              </div>
            ) : forms.length === 0 && (searchQuery.trim() || categoryFilter !== 'all') ? (
              <EmptyState
                icon={Search}
                title="No forms match"
                description={
                  searchQuery.trim()
                    ? `No forms match "${searchQuery.trim()}"${categoryFilter === 'all' ? '' : ` in ${categoryFilter}`}.`
                    : `There are no forms in ${categoryFilter}. Choose another category to see more.`
                }
                className="card"
              />
            ) : forms.length === 0 ? (
              <EmptyState
                icon={FormInput}
                title="No Forms Yet"
                description="Build forms for incident reports, equipment inspections, public sign-up pages and more. Start from a template or a blank form."
                actions={
                  canManage
                    ? [
                        {
                          label: 'Browse Templates',
                          onClick: () => setActiveTab('templates'),
                          variant: 'primary',
                          icon: Copy,
                        },
                        {
                          label: 'Blank Form',
                          onClick: () => setShowCreateModal(true),
                          variant: 'secondary',
                          icon: Plus,
                        },
                      ]
                    : undefined
                }
                className="card"
              />
            ) : (
              <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                {forms.map((form) => (
                  <div key={form.id} className={`card-hover border-l-4 p-5 ${cardBorderColor(form.status)}`}>
                    <div className="mb-3 flex items-start justify-between">
                      <div>
                        <h3 className="text-theme-text-primary font-semibold">{form.name}</h3>
                        <div className="mt-1 flex flex-wrap items-center space-x-2 gap-y-1">
                          <span className={`rounded-sm border px-2 py-0.5 text-xs ${statusColor(form.status)}`}>
                            {FORM_STATUS_LABELS[form.status] ?? capitalize(form.status)}
                          </span>
                          {form.status === FormStatus.PUBLISHED && (
                            <span className="inline-flex items-center space-x-1 rounded-sm border border-green-500/30 bg-green-500/10 px-2 py-0.5 text-xs text-green-800 dark:text-green-400">
                              <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-green-500" />
                              <span>Accepting submissions</span>
                            </span>
                          )}
                          {form.status !== FormStatus.PUBLISHED && (
                            <span className="bg-theme-surface-secondary text-theme-text-muted border-theme-surface-border inline-flex items-center space-x-1 rounded-sm border px-2 py-0.5 text-xs">
                              <span className="bg-theme-text-muted h-1.5 w-1.5 rounded-full" />
                              <span>Not accepting submissions</span>
                            </span>
                          )}
                          <span className="rounded-sm border border-red-500/30 bg-red-500/10 px-2 py-0.5 text-xs text-red-700 dark:text-red-400">
                            {capitalize(form.category)}
                          </span>
                          {form.is_public && (
                            <span className="inline-flex items-center space-x-1 rounded-sm border border-cyan-500/30 bg-cyan-500/10 px-2 py-0.5 text-xs text-cyan-800 dark:text-cyan-400">
                              <Globe className="h-3 w-3" aria-hidden="true" />
                              <span>Public</span>
                            </span>
                          )}
                        </div>
                      </div>
                    </div>
                    {form.description && (
                      <p className="text-theme-text-secondary mb-3 line-clamp-2 text-sm">{form.description}</p>
                    )}

                    {/* Warning: public form not yet published */}
                    {form.is_public && form.status !== FormStatus.PUBLISHED && (
                      <div className="mb-3 flex items-center gap-2 rounded-lg border border-yellow-500/20 bg-yellow-500/10 px-3 py-2">
                        <AlertTriangle
                          className="h-4 w-4 shrink-0 text-yellow-700 dark:text-yellow-400"
                          aria-hidden="true"
                        />
                        <span className="text-xs text-yellow-700 dark:text-yellow-300">
                          This form is public but not published. Its link won&apos;t work until you publish it.
                        </span>
                      </div>
                    )}

                    {/* Public URL */}
                    {form.is_public && form.public_slug && form.status === FormStatus.PUBLISHED && (
                      <div className="mb-3 flex items-center space-x-2 rounded-lg border border-cyan-500/20 bg-cyan-500/5 px-3 py-2">
                        <Link className="h-4 w-4 shrink-0 text-cyan-700 dark:text-cyan-400" aria-hidden="true" />
                        <span className="flex-1 truncate text-xs text-cyan-700 dark:text-cyan-300">
                          {getPublicUrl(form.public_slug)}
                        </span>
                        <button
                          onClick={() => void copyPublicUrl(form.public_slug ?? '')}
                          className="shrink-0 text-cyan-700 transition-colors hover:text-cyan-700 dark:text-cyan-400 dark:hover:text-cyan-300"
                          aria-label="Copy public URL"
                        >
                          {copiedSlug === form.public_slug ? (
                            <Check className="h-4 w-4 text-green-700 dark:text-green-400" aria-hidden="true" />
                          ) : (
                            <Copy className="h-4 w-4" aria-hidden="true" />
                          )}
                        </button>
                      </div>
                    )}

                    {/* Workflow guidance for draft forms */}
                    {canManage && form.status === FormStatus.DRAFT && (
                      <div className="mb-3 rounded-lg border border-yellow-500/20 bg-yellow-500/5 p-3">
                        <p className="mb-1 text-xs font-medium text-yellow-700 dark:text-yellow-300">Next steps:</p>
                        <div className="flex flex-wrap items-center gap-3 text-xs text-yellow-700 dark:text-yellow-400">
                          <span
                            className={`flex items-center gap-1 ${(form.field_count ?? 0) > 0 ? 'line-through opacity-50' : 'font-medium'}`}
                          >
                            <span className="flex h-4 w-4 items-center justify-center rounded-full border border-current text-[10px]">
                              1
                            </span>
                            Add fields
                          </span>
                          <span className="text-yellow-500/40">&rarr;</span>
                          <span className="flex items-center gap-1">
                            <span className="flex h-4 w-4 items-center justify-center rounded-full border border-current text-[10px]">
                              2
                            </span>
                            Publish
                          </span>
                          <span className="text-yellow-500/40">&rarr;</span>
                          <span className="flex items-center gap-1">
                            <span className="flex h-4 w-4 items-center justify-center rounded-full border border-current text-[10px]">
                              3
                            </span>
                            Share link
                          </span>
                        </div>
                      </div>
                    )}

                    <div className="flex items-center justify-between">
                      <div className="text-theme-text-muted flex items-center space-x-4 text-xs">
                        <span>{countLabel(form.field_count ?? 0, 'field')}</span>
                        <span>{countLabel(form.submission_count ?? 0, 'submission')}</span>
                      </div>
                    </div>

                    {/* Prominent Publish CTA for draft forms */}
                    {canManage && form.status === FormStatus.DRAFT && (
                      <button
                        onClick={() => {
                          void handlePublish(form.id);
                        }}
                        className="mt-3 flex w-full items-center justify-center gap-2 rounded-lg bg-green-700 px-4 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-green-800 dark:bg-green-700 dark:hover:bg-green-800"
                      >
                        <Send className="h-4 w-4" aria-hidden="true" />
                        Publish Form
                      </button>
                    )}

                    {/* Action buttons */}
                    <div className="border-theme-surface-border mt-3 flex flex-wrap items-center gap-2 border-t pt-3">
                      {canManage && (
                        <button
                          onClick={() => {
                            void handleEditForm(form.id);
                          }}
                          className="inline-flex items-center gap-1.5 rounded-lg bg-red-500/10 px-3 py-1.5 text-xs font-medium text-red-700 transition-colors hover:bg-red-500/20 dark:text-red-400"
                        >
                          <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                          Edit Fields
                        </button>
                      )}
                      <button
                        onClick={() => handleViewSubmissions(form.id)}
                        className="text-theme-text-muted hover:text-theme-text-primary bg-theme-surface-secondary hover:bg-theme-surface-hover inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition-colors"
                      >
                        <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                        Submissions
                      </button>
                      {canManage && (
                        <button
                          onClick={() => handleShareForm(form)}
                          className="inline-flex items-center gap-1.5 rounded-lg bg-cyan-500/10 px-3 py-1.5 text-xs font-medium text-cyan-800 transition-colors hover:bg-cyan-500/20 dark:text-cyan-400"
                        >
                          <Globe className="h-3.5 w-3.5" aria-hidden="true" />
                          Share
                        </button>
                      )}
                      {canManage && (
                        <button
                          onClick={() => {
                            void handleOpenIntegrationModal(form.id);
                          }}
                          className="inline-flex items-center gap-1.5 rounded-lg bg-orange-500/10 px-3 py-1.5 text-xs font-medium text-orange-800 transition-colors hover:bg-orange-500/20 dark:text-orange-400"
                        >
                          <Plug className="h-3.5 w-3.5" aria-hidden="true" />
                          Integrations
                        </button>
                      )}
                      {canManage && form.status === FormStatus.PUBLISHED && (
                        <button
                          onClick={() => {
                            void handleUnpublish(form);
                          }}
                          className="inline-flex items-center gap-1.5 rounded-lg bg-yellow-500/10 px-3 py-1.5 text-xs font-medium text-yellow-800 transition-colors hover:bg-yellow-500/20 dark:text-yellow-400"
                        >
                          <Undo2 className="h-3.5 w-3.5" aria-hidden="true" />
                          Unpublish
                        </button>
                      )}
                      {canManage && form.status === FormStatus.PUBLISHED && (
                        <button
                          onClick={() => {
                            void handleArchive(form.id);
                          }}
                          className="inline-flex items-center gap-1.5 rounded-lg bg-yellow-500/10 px-3 py-1.5 text-xs font-medium text-yellow-800 transition-colors hover:bg-yellow-500/20 dark:text-yellow-400"
                        >
                          <Archive className="h-3.5 w-3.5" aria-hidden="true" />
                          Archive
                        </button>
                      )}
                      {canManage && form.status === FormStatus.ARCHIVED && (
                        <button
                          onClick={() => {
                            void handleRestore(form.id);
                          }}
                          className="inline-flex items-center gap-1.5 rounded-lg bg-yellow-500/10 px-3 py-1.5 text-xs font-medium text-yellow-800 transition-colors hover:bg-yellow-500/20 dark:text-yellow-400"
                        >
                          <Undo2 className="h-3.5 w-3.5" aria-hidden="true" />
                          Restore
                        </button>
                      )}
                      {canManage && (
                        <button
                          onClick={() => {
                            void handleDelete(form);
                          }}
                          className="ml-auto inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium text-red-700 transition-colors hover:bg-red-500/10 dark:text-red-400"
                        >
                          <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                          Delete
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </>
        )}

        {/* Templates Tab */}
        {activeTab === 'templates' && (
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            {filteredTemplates.map((template) => (
              <div key={template.id} className="card-hover p-5">
                <div className="flex items-start space-x-4">
                  <div className={`bg-theme-surface-secondary rounded-lg p-3 ${template.color}`}>{template.icon}</div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-start justify-between">
                      <h3 className="text-theme-text-primary font-semibold">{template.name}</h3>
                      <div className="flex items-center space-x-1">
                        {template.isPublic && (
                          <span className="rounded-sm border border-cyan-500/30 bg-cyan-500/10 px-2 py-0.5 text-xs text-cyan-800 dark:text-cyan-400">
                            Public
                          </span>
                        )}
                        <span className="rounded-sm border border-red-500/30 bg-red-500/10 px-2 py-0.5 text-xs text-red-700 dark:text-red-400">
                          {template.category}
                        </span>
                      </div>
                    </div>
                    <p className="text-theme-text-secondary mt-1 text-sm">{template.description}</p>
                    {template.integrationHint && (
                      <div className="mt-2 flex items-center space-x-1">
                        <Plug className="h-3 w-3 text-orange-700 dark:text-orange-400" aria-hidden="true" />
                        <span className="text-xs text-orange-700 dark:text-orange-400">
                          {INTEGRATION_HINT_LABELS[template.integrationHint] ?? 'Sends responses to another module'}
                        </span>
                      </div>
                    )}
                    <div className="mt-3 flex items-center justify-between">
                      <span className="text-theme-text-muted text-xs">
                        {countLabel(template.fields.length, 'field')}
                      </span>
                      <div className="flex space-x-2">
                        {canManage && (
                          <button
                            onClick={() => {
                              void handleUseTemplate(template);
                            }}
                            disabled={creating}
                            className="flex items-center space-x-1 rounded-sm bg-red-600/20 px-3 py-1 text-xs text-red-800 transition-colors hover:bg-red-600/30 disabled:opacity-50 dark:text-red-400"
                          >
                            <Copy className="h-3 w-3" aria-hidden="true" />
                            <span>{creating ? 'Creating...' : 'Use Template'}</span>
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}

        {/* Submissions Tab */}
        {activeTab === 'submissions' && (
          <>
            {/* Form selector dropdown */}
            <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-center">
              <label
                htmlFor="submission-form-select"
                className="text-theme-text-secondary shrink-0 text-sm font-medium"
              >
                Form:
              </label>
              <select
                id="submission-form-select"
                value={selectedFormId ?? ''}
                onChange={(e) => {
                  setSelectedFormId(e.target.value || null);
                  setSubmissionsView('list');
                }}
                className="form-input max-w-md flex-1"
              >
                <option value="">Select a form...</option>
                {forms
                  .filter((f) => !f.is_template)
                  .sort((a, b) => a.name.localeCompare(b.name))
                  .map((f) => (
                    <option key={f.id} value={f.id}>
                      {f.name} ({countLabel(f.submission_count ?? 0, 'submission')})
                    </option>
                  ))}
              </select>
              {selectedFormId && (
                <div className="bg-theme-surface-secondary flex rounded-lg p-0.5">
                  <button
                    onClick={() => setSubmissionsView('list')}
                    className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${
                      submissionsView === 'list'
                        ? 'bg-red-800 text-white'
                        : 'text-theme-text-muted hover:text-theme-text-primary'
                    }`}
                  >
                    Responses
                  </button>
                  <button
                    onClick={() => setSubmissionsView('results')}
                    className={`flex items-center gap-1 rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${
                      submissionsView === 'results'
                        ? 'bg-red-800 text-white'
                        : 'text-theme-text-muted hover:text-theme-text-primary'
                    }`}
                  >
                    <BarChart3 className="h-3 w-3" />
                    Results
                  </button>
                </div>
              )}
            </div>

            {selectedFormId ? (
              submissionsView === 'list' ? (
                <SubmissionViewer formId={selectedFormId} allowDelete={canManage} />
              ) : (
                <FormResultsPanel formId={selectedFormId} />
              )
            ) : (
              <div className="card-secondary p-12 text-center">
                <FileCheck className="text-theme-text-muted mx-auto mb-3 h-12 w-12" aria-hidden="true" />
                <p className="text-theme-text-muted text-sm">
                  Choose a form above to view its submissions and results.
                </p>
              </div>
            )}
          </>
        )}

        {/* Form Detail / Editor View */}
        {editingForm && (
          <div
            className="bg-theme-surface-modal fixed inset-0 z-50 overflow-y-auto"
            role="dialog"
            aria-modal="true"
            aria-labelledby="form-editor-title"
            onKeyDown={(e) => {
              if (e.key === 'Escape') handleCloseEditor();
            }}
          >
            <div className="mx-auto max-w-4xl px-4 py-6 sm:px-6 sm:py-8">
              {/* Header */}
              <div className="split-row mb-6 gap-3 sm:items-center">
                <div className="split-row-main flex items-center gap-3">
                  <button
                    onClick={handleCloseEditor}
                    className="text-theme-text-muted hover:text-theme-text-primary hover:bg-theme-surface-hover rounded-lg p-2 transition-colors"
                    aria-label="Close editor"
                  >
                    <ArrowLeft className="h-5 w-5" aria-hidden="true" />
                  </button>
                  <div>
                    <h2 id="form-editor-title" className="text-theme-text-primary text-xl font-bold">
                      {editingForm.name}
                    </h2>
                    <p className="text-theme-text-muted text-sm">{editingForm.description || 'No description'}</p>
                  </div>
                </div>
                <div className="split-row-aside flex flex-wrap items-center gap-2">
                  <span className={`rounded-sm border px-2 py-0.5 text-xs ${statusColor(editingForm.status)}`}>
                    {FORM_STATUS_LABELS[editingForm.status] ?? capitalize(editingForm.status)}
                  </span>
                  <span className="rounded-sm border border-red-500/30 bg-red-500/10 px-2 py-0.5 text-xs text-red-700 dark:text-red-400">
                    {capitalize(editingForm.category)}
                  </span>
                </div>
              </div>

              {/* Detail Tabs */}
              <div
                className="bg-theme-surface-secondary hscroll mb-6 flex max-w-full space-x-1 rounded-lg p-1"
                role="tablist"
                {...tablist2}
                aria-label="Form editor views"
                data-mobile-scroll-region
              >
                <button
                  onClick={() => setDetailTab('builder')}
                  role="tab"
                  aria-selected={detailTab === 'builder'}
                  className={`rounded-md px-4 py-2 text-sm font-medium transition-colors ${
                    detailTab === 'builder'
                      ? 'bg-red-800 text-white'
                      : 'text-theme-text-muted hover:text-theme-text-primary'
                  }`}
                >
                  Form Builder
                </button>
                <button
                  onClick={() => setDetailTab('preview')}
                  role="tab"
                  aria-selected={detailTab === 'preview'}
                  className={`rounded-md px-4 py-2 text-sm font-medium transition-colors ${
                    detailTab === 'preview'
                      ? 'bg-red-800 text-white'
                      : 'text-theme-text-muted hover:text-theme-text-primary'
                  }`}
                >
                  Preview & Submit
                </button>
                <button
                  onClick={() => setDetailTab('submissions')}
                  role="tab"
                  aria-selected={detailTab === 'submissions'}
                  className={`rounded-md px-4 py-2 text-sm font-medium transition-colors ${
                    detailTab === 'submissions'
                      ? 'bg-red-800 text-white'
                      : 'text-theme-text-muted hover:text-theme-text-primary'
                  }`}
                >
                  Submissions
                </button>
                <button
                  onClick={() => setDetailTab('results')}
                  role="tab"
                  aria-selected={detailTab === 'results'}
                  className={`rounded-md px-4 py-2 text-sm font-medium transition-colors ${
                    detailTab === 'results'
                      ? 'bg-red-800 text-white'
                      : 'text-theme-text-muted hover:text-theme-text-primary'
                  }`}
                >
                  Results
                </button>
              </div>

              {error && (
                <div className="alert-danger mb-4 text-sm" role="alert">
                  {error}
                </div>
              )}

              {/* Builder Tab */}
              {detailTab === 'builder' && (
                <>
                  <label
                    htmlFor="editor-one-per-person"
                    className="card-secondary mb-4 flex min-h-11 cursor-pointer items-start gap-3 p-4"
                  >
                    <input
                      type="checkbox"
                      id="editor-one-per-person"
                      checked={!editingForm.allow_multiple_submissions}
                      disabled={savingOnePerPerson}
                      onChange={() => {
                        void handleToggleOnePerPerson(editingForm);
                      }}
                      className="form-checkbox mt-0.5 shrink-0"
                    />
                    <span className="text-sm">
                      <span className="text-theme-text-primary block font-medium">One submission per person</span>
                      <span className="text-theme-text-muted mt-0.5 block text-xs">{ONE_PER_PERSON_HINT}</span>
                    </span>
                  </label>
                  <FormNotifySettings
                    key={editingForm.id}
                    form={editingForm}
                    onSaved={(savedSetting) => setEditingForm({ ...editingForm, ...savedSetting })}
                  />
                  <div className="card-secondary p-6">
                    <FormBuilder formId={editingForm.id} />
                  </div>
                </>
              )}

              {/* Preview & Submit Tab */}
              {detailTab === 'preview' && (
                <div className="card-secondary p-6">
                  <FormRenderer
                    formId={editingForm.id}
                    submitLabel="Submit Form"
                    // A one-per-person form refuses a second response, so
                    // offering one only led to the server's refusal.
                    allowResubmit={editingForm.allow_multiple_submissions}
                  />
                </div>
              )}

              {/* Submissions Tab */}
              {detailTab === 'submissions' && (
                <div className="card-secondary p-6">
                  <SubmissionViewer formId={editingForm.id} allowDelete={canManage} />
                </div>
              )}

              {/* Results Tab */}
              {detailTab === 'results' && (
                <div className="card-secondary p-6">
                  <FormResultsPanel formId={editingForm.id} />
                </div>
              )}
            </div>
          </div>
        )}

        {/* Create Form Modal */}
        {showCreateModal && (
          <div
            className="fixed inset-0 z-50 overflow-y-auto"
            role="dialog"
            aria-modal="true"
            aria-labelledby="create-form-title"
            onKeyDown={(e) => {
              if (e.key === 'Escape') setShowCreateModal(false);
            }}
          >
            <div className="flex min-h-screen items-center justify-center px-4">
              <div className="modal-overlay" aria-hidden="true" />
              <DialogPanel onClose={() => setShowCreateModal(false)} className="relative w-full max-w-lg">
                <div className="px-6 pt-5 pb-4">
                  <div className="mb-4 flex items-center justify-between">
                    <h3 id="create-form-title" className="text-theme-text-primary text-lg font-medium">
                      Create Form
                    </h3>
                    <button
                      data-dialog-close
                      onClick={() => setShowCreateModal(false)}
                      className="text-theme-text-muted hover:text-theme-text-primary"
                      aria-label="Close dialog"
                    >
                      <X className="h-5 w-5" aria-hidden="true" />
                    </button>
                  </div>
                  <div className="space-y-4">
                    {createErrors.formError && (
                      <p className={`text-sm ${FIELD_ERROR_CLASS}`} role="alert">
                        {createErrors.formError}
                      </p>
                    )}
                    <FormField
                      id={CREATE_FORM_FIELDS.name.id}
                      label="Form Name"
                      required
                      labelClassName={CREATE_LABEL_CLASS}
                      error={createErrors.errors.name}
                    >
                      {(field) => (
                        <input
                          {...field}
                          type="text"
                          value={formData.name}
                          maxLength={FORM_NAME_MAX_LENGTH}
                          onChange={(e) => {
                            setFormData({ ...formData, name: e.target.value });
                            createErrors.setError('name', null);
                          }}
                          className="form-input"
                          placeholder="e.g., Monthly Safety Report"
                        />
                      )}
                    </FormField>
                    <div>
                      <label
                        htmlFor="form-category"
                        className="text-theme-text-secondary mb-1 block text-sm font-medium"
                      >
                        Category
                      </label>
                      <select
                        id="form-category"
                        value={formData.category}
                        onChange={(e) => setFormData({ ...formData, category: e.target.value })}
                        className="form-input"
                      >
                        <option value="Safety">Safety</option>
                        <option value="Operations">Operations</option>
                        <option value="Administration">Administration</option>
                        <option value="Training">Training</option>
                        <option value="Other">Other</option>
                      </select>
                    </div>
                    <FormField
                      id={CREATE_FORM_FIELDS.description.id}
                      label="Description"
                      labelClassName={CREATE_LABEL_CLASS}
                      error={createErrors.errors.description}
                    >
                      {(field) => (
                        <textarea
                          {...field}
                          rows={3}
                          value={formData.description}
                          onChange={(e) => {
                            setFormData({ ...formData, description: e.target.value });
                            createErrors.setError('description', null);
                          }}
                          className="form-input"
                          placeholder="Describe the purpose of this form..."
                        />
                      )}
                    </FormField>
                    <div className="flex items-start space-x-3 rounded-lg border border-cyan-500/20 bg-cyan-500/5 p-3">
                      <input
                        type="checkbox"
                        id="is_public"
                        checked={formData.is_public}
                        onChange={(e) => setFormData({ ...formData, is_public: e.target.checked })}
                        className="mt-0.5 h-4 w-4 rounded-sm text-cyan-700 dark:text-cyan-600"
                      />
                      <label htmlFor="is_public" className="cursor-pointer text-sm">
                        <span className="font-medium text-cyan-700 dark:text-cyan-300">Public Form</span>
                        <p className="text-theme-text-muted mt-0.5 text-xs">
                          Allow anyone to open this form via a public URL. Choose whether submitting needs a sign-in
                          from the form&apos;s Share settings.
                        </p>
                      </label>
                    </div>
                    <label
                      htmlFor="create-one-per-person"
                      className="card-secondary flex min-h-11 cursor-pointer items-start gap-3 p-3"
                    >
                      <input
                        type="checkbox"
                        id="create-one-per-person"
                        checked={formData.one_per_person}
                        onChange={(e) => setFormData({ ...formData, one_per_person: e.target.checked })}
                        className="form-checkbox mt-0.5 shrink-0"
                      />
                      <span className="text-sm">
                        <span className="text-theme-text-primary block font-medium">One submission per person</span>
                        <span className="text-theme-text-muted mt-0.5 block text-xs">{ONE_PER_PERSON_HINT}</span>
                      </span>
                    </label>
                  </div>
                </div>
                <div className="bg-theme-input-bg flex justify-end space-x-3 rounded-b-lg px-6 py-3">
                  <button onClick={() => setShowCreateModal(false)} className="btn-secondary">
                    Cancel
                  </button>
                  <button
                    onClick={() => {
                      void handleCreateForm();
                    }}
                    disabled={creating}
                    className="btn-primary disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    {creating ? 'Creating...' : 'Create Form'}
                  </button>
                </div>
              </DialogPanel>
            </div>
          </div>
        )}

        {/* Share / Public Settings Modal */}
        {showShareModal && selectedFormId && (
          <div
            className="fixed inset-0 z-50 overflow-y-auto"
            role="dialog"
            aria-modal="true"
            aria-labelledby="share-form-title"
            onKeyDown={(e) => {
              if (e.key === 'Escape') setShowShareModal(false);
            }}
          >
            <div className="flex min-h-screen items-center justify-center px-4">
              <div className="modal-overlay" aria-hidden="true" />
              <DialogPanel onClose={() => setShowShareModal(false)} className="relative w-full max-w-lg">
                <div className="px-6 pt-5 pb-4">
                  <div className="mb-4 flex items-center justify-between">
                    <h3
                      id="share-form-title"
                      className="text-theme-text-primary flex items-center space-x-2 text-lg font-medium"
                    >
                      <Globe className="h-5 w-5 text-cyan-700 dark:text-cyan-400" aria-hidden="true" />
                      <span>Share Form</span>
                    </h3>
                    <button
                      data-dialog-close
                      onClick={() => setShowShareModal(false)}
                      className="text-theme-text-muted hover:text-theme-text-primary"
                      aria-label="Close dialog"
                    >
                      <X className="h-5 w-5" aria-hidden="true" />
                    </button>
                  </div>
                  {error && (
                    <div className="alert-danger mb-4 text-sm" role="alert">
                      {error}
                    </div>
                  )}
                  {(() => {
                    const form = forms.find((f) => f.id === selectedFormId);
                    if (!form) return null;
                    // Mirrors the public submit endpoint: a form that forbids
                    // repeat submissions needs a signed-in identity to enforce
                    // "once each", so it refuses anonymous visitors whatever
                    // require_authentication says.
                    const anonymousSubmissionsOpen = !form.require_authentication && form.allow_multiple_submissions;
                    return (
                      <div className="space-y-4">
                        <div className="card-secondary flex items-center justify-between gap-3 p-4">
                          <div className="min-w-0">
                            <p className="text-theme-text-primary font-medium">Public Access</p>
                            <p className="text-theme-text-muted mt-0.5 text-xs">
                              {anonymousSubmissionsOpen
                                ? 'Anyone with the link can view and submit this form'
                                : 'Anyone with the link can view this form; submitting requires signing in'}
                            </p>
                          </div>
                          <button
                            onClick={() => {
                              void handleTogglePublic(form);
                            }}
                            aria-label={form.is_public ? 'Disable public access' : 'Enable public access'}
                            className={`toggle-track-sm ${form.is_public ? 'bg-cyan-600' : 'bg-theme-surface-hover'}`}
                          >
                            <span className={`toggle-knob-sm ${form.is_public ? 'translate-x-6' : 'translate-x-1'}`} />
                          </button>
                        </div>

                        <label
                          htmlFor="share-allow-anonymous"
                          className="card-secondary flex min-h-11 cursor-pointer items-start gap-3 p-4"
                        >
                          <input
                            type="checkbox"
                            id="share-allow-anonymous"
                            checked={anonymousSubmissionsOpen}
                            disabled={!form.allow_multiple_submissions}
                            onChange={() => {
                              void handleToggleRequireAuthentication(form);
                            }}
                            className="form-checkbox mt-0.5 shrink-0"
                          />
                          <span className="text-sm">
                            <span className="text-theme-text-primary block font-medium">
                              Allow submissions without signing in
                            </span>
                            <span className="text-theme-text-muted mt-0.5 block text-xs">
                              {form.allow_multiple_submissions
                                ? 'When off, visitors must sign in to a member account before they can submit.'
                                : 'Unavailable because this form allows only one submission per person, which needs a signed-in account.'}
                            </span>
                          </span>
                        </label>

                        {form.is_public && form.public_slug && (
                          <>
                            <div>
                              <label
                                htmlFor="share-public-url"
                                className="text-theme-text-secondary mb-2 block text-sm font-medium"
                              >
                                Public URL
                              </label>
                              <div className="flex items-center space-x-2">
                                <input
                                  id="share-public-url"
                                  readOnly
                                  value={getPublicUrl(form.public_slug)}
                                  className="form-input flex-1 text-cyan-700 dark:text-cyan-300"
                                  aria-label="Public URL"
                                />
                                <button
                                  onClick={() => void copyPublicUrl(form.public_slug ?? '')}
                                  className="rounded-lg bg-cyan-600/20 px-3 py-2 text-cyan-800 transition-colors hover:bg-cyan-600/30 dark:text-cyan-400"
                                  aria-label="Copy public URL"
                                >
                                  {copiedSlug === form.public_slug ? (
                                    <Check className="h-4 w-4" aria-hidden="true" />
                                  ) : (
                                    <Copy className="h-4 w-4" aria-hidden="true" />
                                  )}
                                </button>
                                <a
                                  href={getPublicUrl(form.public_slug)}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="rounded-lg bg-cyan-600/20 px-3 py-2 text-cyan-800 transition-colors hover:bg-cyan-600/30 dark:text-cyan-400"
                                  aria-label="Open public URL in new tab"
                                >
                                  <ExternalLink className="h-4 w-4" aria-hidden="true" />
                                </a>
                              </div>
                            </div>

                            {/* QR Code */}
                            <div>
                              <label className="text-theme-text-secondary mb-2 block flex items-center space-x-2 text-sm font-medium">
                                <QrCode className="h-4 w-4" aria-hidden="true" />
                                <span>QR Code</span>
                              </label>
                              {/* White background regardless of theme — a QR on
                                  a dark surface can fail to scan. */}
                              <div className="border-theme-surface-border flex flex-col items-center rounded-lg border bg-white p-4">
                                <QRCodeSVG
                                  id={`qr-${form.public_slug}`}
                                  value={getPublicUrl(form.public_slug)}
                                  size={200}
                                  level="H"
                                  includeMargin
                                />
                              </div>
                              <div className="mt-2 flex items-center justify-center space-x-2">
                                <button
                                  onClick={() => {
                                    const svg = document.getElementById(`qr-${form.public_slug}`);
                                    if (!svg) return;
                                    const ctx = document.createElement('canvas').getContext('2d');
                                    if (!ctx) return;
                                    const canvas = ctx.canvas;
                                    const svgData = new XMLSerializer().serializeToString(svg);
                                    const img = new Image();
                                    img.onload = () => {
                                      canvas.width = img.width || 200;
                                      canvas.height = img.height || 200;
                                      // Paint a white backdrop first so the PNG is
                                      // scannable even if the SVG serializes with a
                                      // transparent background on some browsers.
                                      ctx.fillStyle = '#ffffff';
                                      ctx.fillRect(0, 0, canvas.width, canvas.height);
                                      ctx.drawImage(img, 0, 0);
                                      const a = document.createElement('a');
                                      a.download = `${form.name.replace(/[^a-z0-9]/gi, '_')}_qr.png`;
                                      a.href = canvas.toDataURL('image/png');
                                      a.click();
                                    };
                                    img.onerror = () => {
                                      // SVG→PNG rasterization can fail on some mobile
                                      // browsers; the adjacent SVG-download button is
                                      // the fallback, so fail quietly here.
                                    };
                                    img.src =
                                      'data:image/svg+xml;base64,' + btoa(unescape(encodeURIComponent(svgData)));
                                  }}
                                  className="flex items-center space-x-1 rounded-lg bg-cyan-600/20 px-3 py-1.5 text-sm text-cyan-800 transition-colors hover:bg-cyan-600/30 dark:text-cyan-400"
                                  aria-label="Download QR code as PNG"
                                >
                                  <Download className="h-3.5 w-3.5" aria-hidden="true" />
                                  <span>Download PNG</span>
                                </button>
                                <button
                                  onClick={() => {
                                    const svg = document.getElementById(`qr-${form.public_slug}`);
                                    if (!svg) return;
                                    const svgData = new XMLSerializer().serializeToString(svg);
                                    const blob = new Blob([svgData], { type: 'image/svg+xml' });
                                    const a = document.createElement('a');
                                    a.download = `${form.name.replace(/[^a-z0-9]/gi, '_')}_qr.svg`;
                                    a.href = URL.createObjectURL(blob);
                                    a.click();
                                    URL.revokeObjectURL(a.href);
                                  }}
                                  className="flex items-center space-x-1 rounded-lg bg-cyan-600/20 px-3 py-1.5 text-sm text-cyan-800 transition-colors hover:bg-cyan-600/30 dark:text-cyan-400"
                                  aria-label="Download QR code as SVG"
                                >
                                  <Download className="h-3.5 w-3.5" aria-hidden="true" />
                                  <span>Download SVG</span>
                                </button>
                              </div>
                              <p className="text-theme-text-muted mt-2 text-center text-xs">
                                Print this code and post it where people can scan it to open the form.
                              </p>
                            </div>

                            <FormEmbedShare
                              form={form}
                              onToggleEmbed={(f) => {
                                void handleToggleEmbed(f);
                              }}
                            />

                            {form.status !== FormStatus.PUBLISHED && (
                              <div className="rounded-lg border border-yellow-500/20 bg-yellow-500/10 p-3">
                                <p className="text-sm text-yellow-700 dark:text-yellow-300">
                                  Publish this form to turn on its public link.
                                </p>
                              </div>
                            )}
                          </>
                        )}

                        <div className="card-secondary p-3">
                          <p className="text-theme-text-secondary text-sm">
                            {anonymousSubmissionsOpen
                              ? 'Anyone can submit this form without signing in.'
                              : 'Only signed-in members can submit this form.'}{' '}
                            Responses sent through the public link show a globe icon in your submissions list.
                          </p>
                        </div>
                      </div>
                    );
                  })()}
                </div>
                <div className="bg-theme-input-bg flex justify-end rounded-b-lg px-6 py-3">
                  <button
                    onClick={() => setShowShareModal(false)}
                    className="bg-theme-input-bg hover:bg-theme-surface-hover text-theme-text-primary rounded-lg px-4 py-2 transition-colors"
                  >
                    Done
                  </button>
                </div>
              </DialogPanel>
            </div>
          </div>
        )}

        {/* Integration Modal */}
        {showIntegrationModal && selectedFormId && (
          <div
            className="fixed inset-0 z-50 overflow-y-auto"
            role="dialog"
            aria-modal="true"
            aria-labelledby="integration-modal-title"
            onKeyDown={(e) => {
              if (e.key === 'Escape') setShowIntegrationModal(false);
            }}
          >
            <div className="flex min-h-screen items-center justify-center px-4">
              <div className="modal-overlay" aria-hidden="true" />
              <DialogPanel onClose={() => setShowIntegrationModal(false)} className="relative w-full max-w-lg">
                <div className="px-6 pt-5 pb-4">
                  <div className="mb-4 flex items-center justify-between">
                    <h3
                      id="integration-modal-title"
                      className="text-theme-text-primary flex items-center space-x-2 text-lg font-medium"
                    >
                      <Plug className="h-5 w-5 text-orange-700 dark:text-orange-400" aria-hidden="true" />
                      <span>Integrations</span>
                    </h3>
                    <button
                      data-dialog-close
                      onClick={() => setShowIntegrationModal(false)}
                      className="text-theme-text-muted hover:text-theme-text-primary"
                      aria-label="Close dialog"
                    >
                      <X className="h-5 w-5" aria-hidden="true" />
                    </button>
                  </div>

                  {integrationError && (
                    <div className="alert-danger mb-4 text-sm" role="alert">
                      {integrationError}
                    </div>
                  )}

                  {/* Integration Health Stats */}
                  {integrationHealth && integrationHealth.processed > 0 && (
                    <div className="mb-4 grid grid-cols-3 gap-2">
                      <div className="bg-theme-surface-secondary rounded-lg p-2.5 text-center">
                        <p className="text-theme-text-primary text-lg font-bold">{integrationHealth.processed}</p>
                        <p className="text-theme-text-muted text-[10px] tracking-wide uppercase">Processed</p>
                      </div>
                      <div className="rounded-lg border border-green-500/20 bg-green-500/10 p-2.5 text-center">
                        <p className="text-lg font-bold text-green-700 dark:text-green-400">
                          {integrationHealth.succeeded}
                        </p>
                        <p className="text-[10px] tracking-wide text-green-700 uppercase dark:text-green-400">
                          Succeeded
                        </p>
                      </div>
                      <div
                        className={`rounded-lg p-2.5 text-center ${
                          integrationHealth.failed > 0
                            ? 'border border-red-500/20 bg-red-500/10'
                            : 'bg-theme-surface-secondary'
                        }`}
                      >
                        <p
                          className={`text-lg font-bold ${
                            integrationHealth.failed > 0 ? 'text-red-700 dark:text-red-400' : 'text-theme-text-primary'
                          }`}
                        >
                          {integrationHealth.failed}
                        </p>
                        <p
                          className={`text-[10px] tracking-wide uppercase ${
                            integrationHealth.failed > 0 ? 'text-red-700 dark:text-red-400' : 'text-theme-text-muted'
                          }`}
                        >
                          Failed
                        </p>
                      </div>
                      {integrationHealth.total > INTEGRATION_HEALTH_SAMPLE && (
                        <p className="text-theme-text-muted col-span-3 text-xs">
                          Counted over the newest {INTEGRATION_HEALTH_SAMPLE} of {integrationHealth.total} submissions.
                        </p>
                      )}
                    </div>
                  )}

                  {/* Current integrations */}
                  {selectedFormDetail?.integrations && selectedFormDetail.integrations.length > 0 && (
                    <div className="mb-4">
                      <p className="text-theme-text-secondary mb-2 text-sm font-medium">Current Integrations</p>
                      <div className="space-y-2">
                        {selectedFormDetail.integrations.map((integ) => {
                          const mappingCount = Object.keys(integ.field_mappings ?? {}).length;
                          return (
                            <div key={integ.id} className="rounded-lg border border-orange-500/20 bg-orange-500/5 p-3">
                              <div className="flex items-center justify-between">
                                <div>
                                  <p className="text-sm font-medium text-orange-700 capitalize dark:text-orange-300">
                                    {integ.target_module} &mdash; {integ.integration_type.replace(/_/g, ' ')}
                                  </p>
                                  <p className="text-theme-text-muted text-xs">
                                    {integ.is_active ? 'Active' : 'Inactive'}
                                    {mappingCount > 0 && (
                                      <>
                                        {' '}
                                        &middot; {mappingCount} field{mappingCount !== 1 ? 's' : ''} mapped
                                      </>
                                    )}
                                    {mappingCount === 0 && (
                                      <span className="text-yellow-700 dark:text-yellow-400">
                                        {' '}
                                        &middot; No fields mapped
                                      </span>
                                    )}
                                  </p>
                                </div>
                                <button
                                  onClick={() => {
                                    void handleDeleteIntegration(integ.id);
                                  }}
                                  className="shrink-0 rounded-sm p-1 text-red-700 hover:bg-red-500/10 hover:text-red-700 dark:text-red-400 dark:hover:text-red-300"
                                  aria-label="Delete integration"
                                >
                                  <Trash2 className="h-4 w-4" aria-hidden="true" />
                                </button>
                              </div>
                              {mappingCount > 0 && (
                                <div className="mt-2 border-t border-orange-500/10 pt-2">
                                  <div className="grid grid-cols-2 gap-x-3 gap-y-0.5">
                                    {Object.entries(integ.field_mappings).map(([formFieldId, targetKey]) => {
                                      const formField = selectedFormDetail.fields.find((f) => f.id === formFieldId);
                                      return (
                                        <div key={formFieldId} className="text-theme-text-muted truncate text-[11px]">
                                          <span className="text-theme-text-secondary">
                                            {formField?.label ?? formFieldId.slice(0, 8)}
                                          </span>
                                          {' → '}
                                          <span className="text-orange-700 dark:text-orange-400">
                                            {INTEGRATION_TARGET_FIELDS[integ.integration_type]?.find(
                                              (tf) => tf.key === targetKey
                                            )?.label ?? targetKey}
                                          </span>
                                        </div>
                                      );
                                    })}
                                  </div>
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {/* Add integration */}
                  <div className="border-theme-surface-border border-t pt-4">
                    <p className="text-theme-text-secondary mb-3 text-sm font-medium">Add Integration</p>
                    <div className="space-y-3">
                      <div>
                        <label htmlFor="integration-target" className="text-theme-text-muted mb-1 block text-xs">
                          Target Module
                        </label>
                        <select
                          id="integration-target"
                          value={integrationTarget}
                          onChange={(e) => {
                            setIntegrationTarget(e.target.value);
                            const defaultType =
                              e.target.value === 'membership'
                                ? 'membership_interest'
                                : e.target.value === 'inventory'
                                  ? 'equipment_assignment'
                                  : e.target.value === 'events'
                                    ? 'event_registration'
                                    : 'membership_interest';
                            setIntegrationType(defaultType);
                            setFieldMappings({});
                          }}
                          className="form-input text-sm"
                        >
                          <option value="membership">Membership</option>
                          <option value="inventory">Inventory</option>
                          <option value="events">Events</option>
                        </select>
                      </div>
                      <div>
                        <label htmlFor="integration-type" className="text-theme-text-muted mb-1 block text-xs">
                          Integration Type
                        </label>
                        <select
                          id="integration-type"
                          value={integrationType}
                          onChange={(e) => {
                            setIntegrationType(e.target.value);
                            setFieldMappings({});
                          }}
                          className="form-input text-sm"
                        >
                          {integrationTarget === 'membership' && (
                            <option value="membership_interest">Membership Interest</option>
                          )}
                          {integrationTarget === 'inventory' && (
                            <option value="equipment_assignment">Equipment Assignment</option>
                          )}
                          {integrationTarget === 'events' && (
                            <>
                              <option value="event_registration">Event Registration</option>
                              <option value="event_request">Event Request</option>
                            </>
                          )}
                        </select>
                      </div>

                      {/* Field Mappings */}
                      {selectedFormDetail && (INTEGRATION_TARGET_FIELDS[integrationType] ?? []).length > 0 && (
                        <div>
                          <p className="text-theme-text-muted mb-2 text-xs font-medium">
                            Choose the form field that fills each target field:
                          </p>
                          <div className="space-y-2">
                            {(INTEGRATION_TARGET_FIELDS[integrationType] ?? []).map((tf) => (
                              <div key={tf.key} className="flex items-center gap-2">
                                <label
                                  htmlFor={`mapping-${tf.key}`}
                                  className="text-theme-text-secondary w-32 shrink-0 truncate text-xs"
                                  title={tf.label}
                                >
                                  {tf.label}
                                  {tf.required && <span className="ml-0.5 text-red-700 dark:text-red-400">*</span>}
                                </label>
                                <select
                                  id={`mapping-${tf.key}`}
                                  value={fieldMappings[tf.key] ?? ''}
                                  onChange={(e) => setFieldMappings((prev) => ({ ...prev, [tf.key]: e.target.value }))}
                                  className="form-input-sm flex-1"
                                >
                                  <option value="">{tf.required ? 'Select a field...' : '(none)'}</option>
                                  {selectedFormDetail.fields
                                    .filter((f) => f.field_type !== FieldType.SECTION_HEADER)
                                    .sort((a, b) => a.sort_order - b.sort_order)
                                    .map((f) => (
                                      <option key={f.id} value={f.id}>
                                        {f.label} ({fieldTypeLabel(f.field_type)})
                                      </option>
                                    ))}
                                </select>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}

                      <button
                        disabled={integrationBusy}
                        onClick={() => {
                          void handleAddIntegration();
                        }}
                        className="flex w-full items-center justify-center space-x-2 rounded-lg bg-orange-600/20 px-4 py-2 text-orange-800 transition-colors hover:bg-orange-600/30 disabled:cursor-not-allowed disabled:opacity-50 dark:text-orange-400"
                      >
                        <Plus className="h-4 w-4" aria-hidden="true" />
                        <span>Add Integration</span>
                      </button>
                    </div>
                  </div>
                </div>
                <div className="bg-theme-input-bg flex justify-end rounded-b-lg px-6 py-3">
                  <button
                    onClick={() => setShowIntegrationModal(false)}
                    className="bg-theme-input-bg hover:bg-theme-surface-hover text-theme-text-primary rounded-lg px-4 py-2 transition-colors"
                  >
                    Done
                  </button>
                </div>
              </DialogPanel>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

export default FormsPage;
