/**
 * Email Templates Page
 *
 * Admin page for viewing, editing, and previewing email notification
 * templates.
 *
 * Renders through the shared `SettingsLayout` — its sections, its header, its
 * section nav — like every other settings screen.
 *
 * The Templates section asks the shell for its `wide` column. Three columns
 * from `lg` up — list, editor, live preview — rather than an editor and a
 * preview behind tabs. Tabs made the preview something you went and looked at
 * after the fact, which is the one thing it is bad at: the question an admin
 * is actually asking is "does this edit look right", and that needs both
 * halves visible at once. The pair does not fit the shell's standard 960px, so
 * this one panel widens; the other four sections are lists and do not. Below
 * `lg` the two panes stack and a strip switches between them, because three
 * columns do not fit a phone.
 */

import React, { useEffect, useCallback, useRef, useState } from 'react';
import { useSearchParams } from 'react-router';
import {
  Mail,
  AlertCircle,
  X,
  ToggleLeft,
  ToggleRight,
  Loader2,
  Paperclip,
  Trash2,
  Upload,
  CalendarClock,
  Plus,
  Pencil,
  Eye,
  History,
  RotateCcw,
  Send,
  Save,
  Undo2,
  Sparkles,
  AlignLeft,
  LayoutTemplate,
  Users,
  UserCheck,
} from 'lucide-react';
import { AdminPageHeader } from '../../../components/admin/AdminPageHeader';
import { ConfirmDialog, SkeletonPage } from '../../../components/ux';
import { useConfirm } from '../../../contexts/ConfirmContext';
import { useUnsavedChanges } from '../../../hooks/useUnsavedChanges';
import { SettingsLayout, type SettingsSection } from '../../../components/settings/SettingsLayout';
import { useEmailTemplatesStore } from '../store/emailTemplatesStore';
import { useOfficersStore } from '../store/officersStore';
import { useFootersStore } from '../store/footersStore';
import { emailTemplatesService, userService } from '../../../services/api';
import { TemplateList } from '../components/TemplateList';
import { TemplateEditor, type TemplateEditorField } from '../components/TemplateEditor';
import { TemplateBackupsPanel } from '../components/TemplateBackupsPanel';
import { TemplatePreview } from '../components/TemplatePreview';
import ScheduleEmailForm from '../components/ScheduleEmailForm';
import ScheduledEmailList from '../components/ScheduledEmailList';
import MessageHistoryList from '../components/MessageHistoryList';
import RecipientsPanel from '../components/RecipientsPanel';
import OfficersPanel from '../components/OfficersPanel';
import EmailAppearanceCard from '../components/EmailAppearanceCard';
import FootersPanel from '../components/FootersPanel';
import { EmailLinkReachabilityNotice } from '../components/EmailLinkReachabilityNotice';
import { useTemplateDraft } from '../hooks/useTemplateDraft';
import type { EmailAttachment, EmailTemplate } from '../types';
import toast from 'react-hot-toast';
import { getErrorMessage } from '../../../utils/errorHandling';
import { isActiveAccount } from '../../../constants/enums';
import { FIELD_ERROR_CLASS } from '../../../components/ux/FormField';
import { placeApiError, useFieldErrors, type FieldErrors, type FieldSpecs } from '../../../hooks/useFieldErrors';
import { firstRefused, saveExceptRefused } from '../../../utils/saveExceptRefused';

interface PreviewMember {
  id: string;
  full_name?: string | undefined;
  first_name?: string | undefined;
  last_name?: string | undefined;
  email?: string | undefined;
  status?: string | undefined;
}

/**
 * No client-side sample context needed — the backend preview endpoint
 * automatically merges type-appropriate sample data from SAMPLE_CONTEXT
 * in email_template_service.py when context is empty.
 */

/**
 * The page's tabs, in the order they render.
 *
 * Declared as a value rather than a bare union so the `?tab=` parameter can be
 * validated against it — a union alone gives nothing to check an arbitrary
 * query string against at runtime.
 */
const EMAIL_TEMPLATES_TABS = ['templates', 'footers', 'officers', 'scheduled', 'history', 'recipients'] as const;
type EmailTemplatesTab = (typeof EMAIL_TEMPLATES_TABS)[number];

const SECTIONS: SettingsSection<EmailTemplatesTab>[] = [
  {
    key: 'templates',
    label: 'Templates',
    icon: LayoutTemplate,
    description: 'Message bodies, grouped by the module that sends them',
  },
  {
    key: 'footers',
    label: 'Footers',
    icon: AlignLeft,
    description: 'Signature blocks and light or dark mode for outgoing mail',
  },
  { key: 'officers', label: 'Officers', icon: Users, description: 'Who is addressed by officer-role placeholders' },
  { key: 'scheduled', label: 'Scheduled', icon: CalendarClock, description: 'Messages queued to send later' },
  { key: 'history', label: 'History', icon: History, description: 'What has been sent, and to whom' },
  {
    key: 'recipients',
    label: 'Recipients',
    icon: UserCheck,
    description: 'Who received each automated message, by message or by position',
  },
];

// The fields a save can refuse, in page order. The template schema is
// snake_case (no alias generator), so a 422 names them as written.
const TEMPLATE_FIELDS: FieldSpecs<TemplateEditorField> = {
  subject: { id: 'template-subject', label: 'Subject line' },
  status_chip: { id: 'template-chip', label: 'Status chip' },
  default_cc: { id: 'template-default-cc', label: 'Default CC' },
  default_bcc: { id: 'template-default-bcc', label: 'Default BCC' },
  html_body: { id: 'template-html', label: 'HTML body' },
  text_body: { id: 'template-text', label: 'Plain-text body' },
};
const TEMPLATE_FIELD_ORDER = Object.keys(TEMPLATE_FIELDS) as TemplateEditorField[];

/** How long typing has to stop before the preview re-renders. */
const PREVIEW_DEBOUNCE_MS = 500;

const EmailTemplatesPage: React.FC = () => {
  const {
    templates,
    selectedTemplate,
    preview,
    isLoading,
    isSaving,
    isPreviewing,
    error,
    fetchTemplates,
    selectTemplate,
    updateTemplate,
    previewTemplate,
    clearPreview,
    clearError,
  } = useEmailTemplatesStore();

  const [isTogglingActive, setIsTogglingActive] = useState(false);
  const [uploadingAttachment, setUploadingAttachment] = useState(false);
  const draft = useTemplateDraft(selectedTemplate);
  const { confirm } = useConfirm();
  useUnsavedChanges({ hasChanges: draft.isDirty });
  const fieldErrors = useFieldErrors(TEMPLATE_FIELDS);
  /** The field a save went through without, for the "saved, except" notice. */
  const [savedExcept, setSavedExcept] = useState<TemplateEditorField | null>(null);

  /**
   * What a save left out, put back after the draft re-seeds from the saved
   * template. The draft resets whenever the template it edits changes, which a
   * successful save does, so without this a refused CC list was wiped along
   * with its flag. Applied in an effect declared after useTemplateDraft, so it
   * runs after the draft's own reset in the same commit.
   */
  const restoreAfterSave = useRef<Partial<Record<TemplateEditorField, string>> | null>(null);
  useEffect(() => {
    const restore = restoreAfterSave.current;
    if (!restore) return;
    restoreAfterSave.current = null;
    if (restore.subject !== undefined) draft.setSubject(restore.subject);
    if (restore.html_body !== undefined) draft.setHtmlBody(restore.html_body);
    if (restore.text_body !== undefined) draft.setTextBody(restore.text_body);
    if (restore.status_chip !== undefined) draft.setStatusChip(restore.status_chip);
    if (restore.default_cc !== undefined) draft.setDefaultCc(restore.default_cc);
    if (restore.default_bcc !== undefined) draft.setDefaultBcc(restore.default_bcc);
  });

  /**
   * Picking another template re-seeds the draft from it, so an unsaved edit
   * was silently thrown away. Ask first; switching tabs already keeps the
   * draft and needs no guard.
   */
  const handleSelectTemplate = useCallback(
    async (template: EmailTemplate) => {
      if (template.id === selectedTemplate?.id) return;
      if (draft.isDirty) {
        const discard = await confirm({
          title: 'Discard your changes?',
          message: `Your unsaved changes to ${selectedTemplate?.name ?? 'this template'} will be lost.`,
          confirmLabel: 'Discard changes',
          cancelLabel: 'Keep editing',
          variant: 'warning',
        });
        if (!discard) return;
      }
      fieldErrors.clear();
      setSavedExcept(null);
      selectTemplate(template);
    },
    [selectedTemplate, draft.isDirty, confirm, selectTemplate, fieldErrors]
  );
  const officerVariables = useOfficersStore((s) => s.variables);
  const fetchOfficers = useOfficersStore((s) => s.fetchOfficers);
  const footers = useFootersStore((s) => s.footers);
  const footerDefaultKey = useFootersStore((s) => s.defaultKey);
  const fetchFooters = useFootersStore((s) => s.fetchFooters);

  // All five tabs are addressable. They were plain state, so a link to the
  // Footers library — the one tab a secretary has cause to send a colleague —
  // always landed on Templates, and the screenshot harness could only ever
  // shoot the default.
  //
  // Derived from the URL rather than mirrored into state. Mirroring reads the
  // parameter once, on mount, so every *later* URL change is ignored — and the
  // Back button is exactly that: click Footers then Officers, press Back, and
  // the address bar says `?tab=footers` while the page still renders Officers.
  // One source of truth removes the class of bug rather than patching the
  // instance, and there is no state left to fall out of step.
  const [searchParams, setSearchParams] = useSearchParams();
  const requestedTab = searchParams.get('tab');
  const activeTab: EmailTemplatesTab = EMAIL_TEMPLATES_TABS.includes(requestedTab as EmailTemplatesTab)
    ? (requestedTab as EmailTemplatesTab)
    : 'templates';

  const handleTabChange = (tab: EmailTemplatesTab) => {
    setSearchParams({ tab });
  };
  // `?tab=templates&template=<type>` opens that template, so the Recipients
  // tab can link to the one message it is describing rather than to the list.
  // Applied once per link: the parameter stays in the address bar, and without
  // the ref it would pull the selection back every time another is picked.
  const requestedTemplateType = searchParams.get('template');
  const appliedTemplateLink = useRef<string | null>(null);
  useEffect(() => {
    if (!requestedTemplateType) {
      appliedTemplateLink.current = null;
      return;
    }
    if (activeTab !== 'templates' || appliedTemplateLink.current === requestedTemplateType) return;
    const linked = templates.find((t) => t.template_type === requestedTemplateType);
    if (!linked) return;
    appliedTemplateLink.current = requestedTemplateType;
    void handleSelectTemplate(linked);
  }, [requestedTemplateType, activeTab, templates, handleSelectTemplate]);
  // Only reachable below `lg`, where the two panes stack. On desktop both
  // are on screen and this decides nothing.
  const [editorView, setEditorView] = useState<'edit' | 'preview'>('edit');
  const [showScheduleForm, setShowScheduleForm] = useState(false);
  const [members, setMembers] = useState<PreviewMember[]>([]);
  // The preview's sample member is chosen from current members only. The
  // officers panel gets the full list, to name an office holder who has left.
  const currentMembers = members.filter((m) => isActiveAccount(m.status));
  const [isLoadingMembers, setIsLoadingMembers] = useState(false);
  const [previewMemberId, setPreviewMemberId] = useState<string | undefined>(undefined);
  // Bumped when the Footers tab saves a new email appearance. The preview is
  // rendered by the server in the department's appearance, so one rendered
  // before the change shows a rendering the department no longer sends.
  const [appearanceVersion, setAppearanceVersion] = useState(0);
  const [attachmentToDelete, setAttachmentToDelete] = useState<EmailAttachment | null>(null);
  const [showResetConfirm, setShowResetConfirm] = useState(false);
  const [isResetting, setIsResetting] = useState(false);
  const [isSendingTest, setIsSendingTest] = useState(false);

  useEffect(() => {
    void fetchTemplates();
    // Loaded up front (not only on the Officers tab) so the editor's
    // signature-variable palette is populated on first render.
    void fetchOfficers();
    // Same reason as the officers: the editor's footer picker has to be
    // populated before anybody opens the Footers tab.
    void fetchFooters();
    // Fetch org members for the preview dropdown
    setIsLoadingMembers(true);
    void userService
      .getUsers()
      .then((users) => {
        setMembers(
          users.map((u) => ({
            id: u.id,
            full_name: u.full_name,
            first_name: u.first_name,
            last_name: u.last_name,
            email: u.email,
            status: u.status,
          }))
        );
      })
      .catch(() => {
        // Non-critical — member dropdown will just be empty
      })
      .finally(() => setIsLoadingMembers(false));
  }, [fetchTemplates, fetchOfficers, fetchFooters]);

  // Auto-select first template when loaded. A link that names a template
  // makes the first selection instead: both effects run in the render the
  // list arrives in, each seeing no selection, and this one ran last and won.
  const linkChoosesTemplate =
    activeTab === 'templates' && templates.some((t) => t.template_type === requestedTemplateType);
  useEffect(() => {
    const first = templates[0];
    if (first && !selectedTemplate && !linkChoosesTemplate) {
      selectTemplate(first);
    }
  }, [templates, selectedTemplate, selectTemplate, linkChoosesTemplate]);

  /**
   * Saves what can be saved (owner rule, 2026-11-05). A blank subject or body,
   * or a CC list with an address that is not one, is left out of the update,
   * which keeps the stored value, while the rest saves; a 422 on a field is
   * resent without it (saveExceptRefused). The refused field keeps what was
   * typed and stays flagged. Before, Save sat greyed out while a copy list was
   * wrong, and a failed save said only "Failed to save template".
   */
  const handleSave = useCallback(async () => {
    if (!selectedTemplate) return;
    const update = draft.buildUpdate() as Record<string, unknown>;
    const refused: FieldErrors<TemplateEditorField> = {};
    if ('subject' in update && !draft.subject.trim()) refused.subject = 'Write a subject line.';
    if ('html_body' in update && !draft.htmlBody.trim()) refused.html_body = 'The email needs a body.';
    if ('default_cc' in update && draft.ccError) refused.default_cc = draft.ccError;
    if ('default_bcc' in update && draft.bccError) refused.default_bcc = draft.bccError;
    fieldErrors.setFormError(null);
    setSavedExcept(null);
    clearError();
    const typed: Record<TemplateEditorField, string> = {
      subject: draft.subject,
      html_body: draft.htmlBody,
      text_body: draft.textBody,
      status_chip: draft.statusChip,
      default_cc: draft.defaultCc,
      default_bcc: draft.defaultBcc,
    };
    const flag = (held: FieldErrors<TemplateEditorField>) => {
      fieldErrors.setErrors(held);
      fieldErrors.focusFirst(held);
      setSavedExcept(firstRefused(TEMPLATE_FIELD_ORDER, held) ?? null);
    };
    // Every change refused: there is nothing to send, only the flags to show.
    if (Object.keys(update).every((key) => key in refused)) {
      fieldErrors.setErrors(refused);
      fieldErrors.focusFirst(refused);
      return;
    }
    try {
      const { refused: held } = await saveExceptRefused<TemplateEditorField, void>({
        payload: update,
        refused,
        send: (body) => updateTemplate(selectedTemplate.id, body),
        place: (err) => placeApiError(TEMPLATE_FIELDS, err),
      });
      // The store set its own banner on the refused first attempt.
      clearError();
      if (Object.keys(held).length === 0) {
        fieldErrors.setErrors({});
        toast.success('Template saved');
        return;
      }
      const restore: Partial<Record<TemplateEditorField, string>> = {};
      for (const field of Object.keys(held) as TemplateEditorField[]) {
        const value = typed[field];
        if (value !== undefined) restore[field] = value;
      }
      restoreAfterSave.current = restore;
      flag(held);
    } catch (err) {
      // Said by the Save button, where the member is looking, instead of in a
      // toast and the store's banner both.
      clearError();
      fieldErrors.focusFirst(fieldErrors.setFromApiError(err, 'Could not save the template. Try again.'));
    }
  }, [selectedTemplate, updateTemplate, draft, fieldErrors, clearError]);

  // Ctrl/Cmd+S. The dependency array is the point: without one this rebound
  // on every render, which for a textarea is every keystroke — a listener
  // added and removed per character typed.
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key === 's') {
        e.preventDefault();
        if (draft.isDirty && !isSaving) void handleSave();
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [draft.isDirty, isSaving, handleSave]);

  /**
   * The unsaved draft, in the shape the preview endpoint takes as overrides.
   *
   * Sent on every preview, saved or not: the endpoint has always accepted
   * these, and passing them is what lets the right-hand pane show the edit
   * rather than the last thing written to the database.
   *
   * The accent and layout are omitted when blank rather than sent as ''.
   * A template is allowed to carry neither — the renderer then uses the
   * colourway and layout shipped for its type — but the form holds that
   * absence as an empty string, and '' is not one of the seven accents or
   * three layouts the API accepts. Sending it 422'd the preview on every
   * such template, which took the whole live pane down rather than one
   * field. Every other override keeps '' intact: a cleared footer, chip,
   * or plain-text body means "cleared", not "unchanged".
   */
  const previewOverrides = useCallback(
    () => ({
      subject: draft.subject,
      html_body: draft.htmlBody,
      text_body: draft.textBody,
      footer_key: draft.footerKey,
      header_accent: draft.headerAccent || undefined,
      status_chip: draft.statusChip,
      layout: draft.layout || undefined,
    }),
    [draft.subject, draft.htmlBody, draft.textBody, draft.footerKey, draft.headerAccent, draft.statusChip, draft.layout]
  );

  const handlePreview = useCallback(
    (memberId?: string) => {
      if (!selectedTemplate) return;
      const mid = memberId !== undefined ? memberId : previewMemberId;
      if (mid !== undefined) setPreviewMemberId(mid);
      // Empty context — backend merges per-type sample data + live org + member
      void previewTemplate(selectedTemplate.id, undefined, previewOverrides(), mid || undefined);
    },
    [selectedTemplate, previewTemplate, previewMemberId, previewOverrides]
  );

  /**
   * Re-render the preview from the draft, ~500ms after typing stops.
   *
   * Debounced rather than per-keystroke because each render is a round trip
   * that inlines the whole stylesheet server-side; per-keystroke would put a
   * request on the wire for every character of a paragraph and paint them
   * back out of order.
   */
  const previewTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    if (!selectedTemplate) return;
    if (previewTimer.current) clearTimeout(previewTimer.current);
    previewTimer.current = setTimeout(() => {
      void previewTemplate(selectedTemplate.id, undefined, previewOverrides(), previewMemberId || undefined);
    }, PREVIEW_DEBOUNCE_MS);
    return () => {
      if (previewTimer.current) clearTimeout(previewTimer.current);
    };
  }, [selectedTemplate, previewTemplate, previewOverrides, previewMemberId, appearanceVersion]);

  const handleToggleActive = async () => {
    if (!selectedTemplate || selectedTemplate.always_sent) return;
    // Off means the email is not sent at all, so say so before it happens.
    if (selectedTemplate.is_active) {
      const switchOff = await confirm({
        title: 'Switch this email off?',
        message: `${selectedTemplate.name} will not be sent to anyone until you switch it back on.`,
        confirmLabel: 'Switch off',
        cancelLabel: 'Keep sending',
        variant: 'warning',
      });
      if (!switchOff) return;
    }
    setIsTogglingActive(true);
    try {
      await updateTemplate(selectedTemplate.id, { is_active: !selectedTemplate.is_active });
      toast.success(selectedTemplate.is_active ? 'Template deactivated' : 'Template activated');
    } catch (err: unknown) {
      // The server's reason, so an editor refused a medical template is told why.
      toast.error(
        getErrorMessage(
          err,
          selectedTemplate.is_active ? 'Failed to deactivate template' : 'Failed to activate template'
        )
      );
    } finally {
      setIsTogglingActive(false);
    }
  };

  const handleUploadAttachment = async (e: React.ChangeEvent<HTMLInputElement>) => {
    if (!selectedTemplate || !e.target.files?.[0]) return;
    setUploadingAttachment(true);
    try {
      await emailTemplatesService.uploadAttachment(selectedTemplate.id, e.target.files[0]);
      // Refresh templates to get updated attachment list
      await fetchTemplates();
      // Re-select the same template
      const updated = useEmailTemplatesStore.getState().templates.find((t) => t.id === selectedTemplate.id);
      if (updated) selectTemplate(updated);
      toast.success('Attachment uploaded');
    } catch (err: unknown) {
      toast.error(getErrorMessage(err, 'Failed to upload attachment'));
    } finally {
      setUploadingAttachment(false);
      e.target.value = '';
    }
  };

  const handleDeleteAttachment = async (attachment: EmailAttachment) => {
    if (!selectedTemplate) return;
    try {
      await emailTemplatesService.deleteAttachment(selectedTemplate.id, attachment.id);
      await fetchTemplates();
      const updated = useEmailTemplatesStore.getState().templates.find((t) => t.id === selectedTemplate.id);
      if (updated) selectTemplate(updated);
      toast.success('Attachment removed');
    } catch (err: unknown) {
      toast.error(getErrorMessage(err, 'Failed to remove attachment'));
    } finally {
      setAttachmentToDelete(null);
    }
  };

  const handleResetToDefault = async () => {
    if (!selectedTemplate) return;
    setIsResetting(true);
    try {
      const updated = await emailTemplatesService.resetTemplate(selectedTemplate.id);
      // Refresh the template list and re-select
      await fetchTemplates();
      const refreshed = useEmailTemplatesStore.getState().templates.find((t) => t.id === updated.id);
      if (refreshed) selectTemplate(refreshed);
      clearPreview();
      toast.success('Template restored to default');
    } catch {
      toast.error('Failed to reset template');
    } finally {
      setIsResetting(false);
      setShowResetConfirm(false);
    }
  };

  const handleSendTest = async () => {
    if (!selectedTemplate) return;
    setIsSendingTest(true);
    try {
      const { messageHistoryService } = await import('../../../services/api');
      // The endpoint answers 200 with the history row it just wrote, and that
      // row says `failed` when the provider rejected the message — a bad
      // mailbox, a refused relay, SMTP switched off. Reporting success off the
      // absence of a thrown error told an admin their configuration worked
      // whenever it did not, which is the one question this button exists to
      // answer. Same check the History tab's own test-send makes.
      const result = await messageHistoryService.sendTestEmail({
        to_email: '',
        template_id: selectedTemplate.id,
      });
      if (result.status === 'sent') {
        toast.success('Test email sent to your inbox');
      } else {
        toast.error(`Test email failed: ${result.error_message ?? 'Unknown error'}`);
      }
    } catch (err: unknown) {
      // The server refuses a test outright when email is not set up; its
      // reason is the answer the admin pressed the button for.
      toast.error(getErrorMessage(err, 'Failed to send test email'));
    } finally {
      setIsSendingTest(false);
    }
  };

  if (isLoading) {
    return (
      <div className="min-h-screen">
        <div data-page-main className="mx-auto max-w-7xl px-4 py-6 sm:px-6 sm:py-8">
          <AdminPageHeader title="Email Templates" className="mb-6" />
          <SkeletonPage rows={8} />
        </div>
      </div>
    );
  }

  return (
    <SettingsLayout<EmailTemplatesTab>
      sections={SECTIONS}
      activeSection={activeTab}
      onSectionChange={handleTabChange}
      navLabel="Email settings sections"
      adminHeader
      title="Email Templates"
      // The shell's own slot, not headerAside. headerAside renders inside the
      // header row's shrink-0 aside — fine for the HelpLink it is documented
      // for, and 6px too wide for a two-crumb trail at 320px, where it took
      // the page outside the viewport (WCAG SC 1.4.10). showBreadcrumbs gives
      // the trail its own full-width row above the header, which is where
      // every other settings screen puts it.
      showBreadcrumbs
      // Only the Templates panel needs the wide column — it is the one that
      // puts the editor and the live preview beside each other. The other four
      // sections are lists and read better at the width every other settings
      // screen uses.
      width={activeTab === 'templates' ? 'wide' : 'standard'}
    >
      <>
        <EmailLinkReachabilityNotice />
        {/* Save bar for the Templates section.

              Sticky, and it carries Save: with the editor and the preview side
              by side the button used to scroll out of sight while the fields it
              saves stayed on screen.

              It lives here rather than in SettingsLayout's headerAside because
              that header is not sticky — and making it sticky would move every
              other settings screen's header for the sake of this one. Negative
              margins so the bar spans the panel's padding instead of floating
              inside it, and `top-0` because it is the panel's own chrome, not a
              floating element that has to clear the mobile bottom nav.

              On bg-theme-bg, the flat opaque page canvas, not a surface token:
              in dark mode the surface tokens are translucent white by design —
              they are meant to sit *on* the gradient — so a sticky bar painted
              with one shows the content sliding underneath it, which is the
              single thing this bar exists to stop. */}
        {activeTab === 'templates' && selectedTemplate && (
          <div className="bg-theme-bg border-theme-surface-border sticky top-0 z-30 -mx-4 -mt-4 mb-4 border-b px-4 py-3 sm:-mx-6 sm:-mt-6 sm:px-6">
            <div className="flex flex-wrap items-center justify-end gap-2">
              <button
                onClick={() => {
                  void handleSendTest();
                }}
                disabled={isSendingTest || draft.isDirty}
                className="btn-secondary flex items-center gap-2 disabled:cursor-not-allowed"
                // The endpoint renders the stored row, so with unsaved edits
                // on screen this would mail the previous version while the
                // preview beside it shows the new one — and the whole point
                // of the button is checking what a real inbox does with the
                // thing you are looking at.
                title={
                  draft.isDirty
                    ? 'Save first — a test email sends the saved template, not your unsaved edits'
                    : 'Send this template to your own address'
                }
              >
                {isSendingTest ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
                <span>Send Test to Me</span>
              </button>
              {draft.isDirty && (
                <button onClick={draft.discard} disabled={isSaving} className="btn-secondary flex items-center gap-1.5">
                  <Undo2 className="h-4 w-4" />
                  <span>Discard</span>
                </button>
              )}
              <button
                onClick={() => {
                  void handleSave();
                }}
                disabled={!draft.isDirty || isSaving}
                className="btn-primary flex items-center gap-2 disabled:cursor-not-allowed"
                title="Save changes (Ctrl+S)"
              >
                {isSaving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
                <span>Save</span>
              </button>
            </div>
            {fieldErrors.formError && (
              <p role="alert" className={`mt-2 text-right text-sm ${FIELD_ERROR_CLASS}`}>
                {fieldErrors.formError}
              </p>
            )}
            {savedExcept && (
              <p role="status" className="text-theme-text-secondary mt-2 text-right text-sm">
                Template saved, except {TEMPLATE_FIELDS[savedExcept].label.toLowerCase()}. Fix the flagged field and
                save again to change it.
              </p>
            )}
          </div>
        )}

        {/* Error Banner */}
        {error && (
          <div className="mb-6 flex items-start space-x-3 rounded-lg border border-red-500/30 bg-red-500/10 p-4">
            <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-red-700 dark:text-red-400" />
            <div className="flex-1">
              <p role="alert" className="text-sm text-red-700 dark:text-red-300">
                {error}
              </p>
            </div>
            <button
              onClick={clearError}
              className="text-red-700 hover:text-red-800 dark:text-red-400 dark:hover:text-red-300"
              aria-label="Dismiss error"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        )}

        {/* Footers Tab */}
        {activeTab === 'footers' && (
          <div className="space-y-6">
            <EmailAppearanceCard onSaved={() => setAppearanceVersion((v) => v + 1)} />
            <FootersPanel />
          </div>
        )}

        {/* Officers Tab */}
        {activeTab === 'officers' && <OfficersPanel members={members} isLoadingMembers={isLoadingMembers} />}

        {/* Scheduled Emails Tab */}
        {activeTab === 'scheduled' && (
          <div className="space-y-6">
            <div className="flex items-center justify-between">
              <h2 className="text-theme-text-primary text-lg font-semibold">Scheduled Emails</h2>
              <button
                onClick={() => setShowScheduleForm(!showScheduleForm)}
                className="flex items-center gap-2 rounded-md bg-red-800 px-4 py-2 text-sm text-white hover:bg-red-900"
              >
                <Plus className="h-4 w-4" />
                Schedule Email
              </button>
            </div>

            {showScheduleForm && <ScheduleEmailForm templates={templates} onClose={() => setShowScheduleForm(false)} />}

            <ScheduledEmailList />
          </div>
        )}

        {/* History Tab */}
        {activeTab === 'history' && <MessageHistoryList templates={templates} />}

        {/* Recipients Tab */}
        {activeTab === 'recipients' && <RecipientsPanel templates={templates} />}
        {/* Migration 15c5bc7700aa reset every shipped template to the
              solid-tab design, edited ones included, and saved each edited
              template's wording to email_template_backups. So there is no
              longer a design to "adopt" by pressing Reset: Reset now only
              replaces a department's wording with the default, which is the
              opposite of what an admin who followed the old advice wanted.
              Their wording comes back through the editor's Previous version
              panel instead. The text stays true on an installation that never
              had backups, which is why the Previous version sentence is
              conditional rather than a promise. */}
        {activeTab === 'templates' && (
          <div className="mb-6 flex items-start gap-3 rounded-lg border border-blue-500/30 bg-blue-500/10 p-4">
            <Sparkles className="mt-0.5 h-5 w-5 shrink-0 text-blue-700 dark:text-blue-400" />
            <p className="text-sm text-blue-800 dark:text-blue-200">
              Every email uses the current design, including templates your department had edited — there is nothing to
              adopt. If the redesign reset a template you had customised, your earlier wording is saved under{' '}
              <span className="font-semibold">Previous version</span> in that template&apos;s editor.{' '}
              <span className="font-semibold">Reset</span> replaces a template&apos;s wording with the default; it does
              not change the design.
            </p>
          </div>
        )}
        {/* Templates Tab: list / editor / live preview */}
        {activeTab === 'templates' && (
          <div className="grid grid-cols-1 items-start gap-6 xl:grid-cols-[296px_minmax(0,1fr)] 2xl:grid-cols-[296px_minmax(0,1fr)_468px]">
            {/* Three columns only from 2xl. They need ~812px before the editor
              gets any: from lg with the sidebar open that left the editor
              ~0px, its HTML body one character wide, and the preview spilled
              past the screen. From xl the editor and preview share the second
              column and the strip below switches them. */}
            {/* Column 1 — template list */}
            <div className="card p-4 xl:sticky xl:top-28 xl:row-span-2 2xl:row-span-1">
              <TemplateList
                templates={templates}
                selectedId={selectedTemplate?.id ?? null}
                onSelect={(t) => void handleSelectTemplate(t)}
              />
            </div>

            {selectedTemplate ? (
              <>
                {/* Below `2xl` the editor and preview share one column, so
                      they need a way to swap. From `2xl` up both are visible
                      and this strip is gone — there is nothing left for it to
                      switch. */}
                <div className="tab-scroll xl:col-start-2 xl:row-start-1 2xl:hidden">
                  <button
                    onClick={() => setEditorView('edit')}
                    className={`touch:min-h-11 flex items-center gap-2 border-b-2 px-4 py-2.5 text-sm font-medium transition-colors ${
                      editorView === 'edit'
                        ? 'border-red-500 text-red-900 dark:text-red-300'
                        : 'text-theme-text-secondary hover:text-theme-text-primary border-transparent'
                    }`}
                  >
                    <Pencil className="h-4 w-4" />
                    Edit
                  </button>
                  <button
                    onClick={() => setEditorView('preview')}
                    className={`touch:min-h-11 flex items-center gap-2 border-b-2 px-4 py-2.5 text-sm font-medium transition-colors ${
                      editorView === 'preview'
                        ? 'border-red-500 text-red-900 dark:text-red-300'
                        : 'text-theme-text-secondary hover:text-theme-text-primary border-transparent'
                    }`}
                  >
                    <Eye className="h-4 w-4" />
                    Preview
                  </button>
                </div>

                {/* Column 2 — editor */}
                <div
                  className={`${editorView === 'edit' ? 'block' : 'hidden'} card xl:col-start-2 xl:row-start-2 2xl:row-start-1 2xl:block`}
                >
                  {/* Template meta bar */}
                  <div className="split-row border-theme-surface-border gap-3 border-b px-5 pt-5 pb-4 sm:items-center">
                    <div className="split-row-main">
                      <p className="text-theme-text-primary truncate text-base font-semibold">
                        {selectedTemplate.name}
                      </p>
                      <p className="text-theme-text-muted text-xs">
                        {selectedTemplate.description || 'No description'}
                      </p>
                    </div>
                    <div className="split-row-aside flex flex-wrap items-center gap-3">
                      <button
                        onClick={() => setShowResetConfirm(true)}
                        disabled={isResetting}
                        className="border-theme-surface-border text-theme-text-secondary hover:bg-theme-surface-hover touch:min-h-11 flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs transition-colors disabled:opacity-50"
                        title="Restore default content"
                      >
                        {isResetting ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <RotateCcw className="h-3.5 w-3.5" />
                        )}
                        <span>Reset</span>
                      </button>
                      <span className="text-theme-text-muted text-xs">
                        {selectedTemplate.always_sent
                          ? 'Always sent'
                          : selectedTemplate.is_active
                            ? 'Active'
                            : 'Off — not sent'}
                      </span>
                      <button
                        onClick={() => {
                          void handleToggleActive();
                        }}
                        disabled={isTogglingActive || selectedTemplate.always_sent === true}
                        className="text-theme-text-muted hover:text-theme-text-primary touch-target-phone transition-colors disabled:opacity-50"
                        aria-label={selectedTemplate.is_active ? 'Switch this email off' : 'Switch this email on'}
                        title={
                          selectedTemplate.always_sent
                            ? 'This email cannot be switched off: its recipient has no other way to receive what it carries'
                            : selectedTemplate.is_active
                              ? 'Switch this email off'
                              : 'Switch this email on'
                        }
                      >
                        {isTogglingActive ? (
                          <Loader2 className="h-7 w-7 animate-spin" />
                        ) : selectedTemplate.is_active ? (
                          <ToggleRight className="h-7 w-7 text-green-500" />
                        ) : (
                          <ToggleLeft className="h-7 w-7" />
                        )}
                      </button>
                    </div>
                  </div>

                  <div className="p-5">
                    <TemplateBackupsPanel templateId={selectedTemplate.id} draft={draft} />
                    <TemplateEditor
                      template={selectedTemplate}
                      draft={draft}
                      officerVariables={officerVariables}
                      footers={footers}
                      footerDefaultKey={footerDefaultKey}
                      errors={fieldErrors.errors}
                      onFieldEdit={(field) => fieldErrors.setError(field, null)}
                    />

                    {/* Attachments section */}
                    {selectedTemplate.allow_attachments && (
                      <div className="border-theme-surface-border mt-6 border-t pt-4">
                        <div className="mb-3 flex items-center justify-between">
                          <h3 className="text-theme-text-primary flex items-center gap-2 text-sm font-semibold">
                            <Paperclip className="h-4 w-4" />
                            Attachments
                          </h3>
                          <label className="border-theme-surface-border text-theme-text-secondary hover:bg-theme-surface-hover flex cursor-pointer items-center space-x-1.5 rounded-lg border px-3 py-1.5 text-sm transition-colors">
                            {uploadingAttachment ? (
                              <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            ) : (
                              <Upload className="h-3.5 w-3.5" />
                            )}
                            <span>Upload</span>
                            <input
                              type="file"
                              className="hidden"
                              onChange={(e) => {
                                void handleUploadAttachment(e);
                              }}
                              disabled={uploadingAttachment}
                            />
                          </label>
                        </div>
                        {selectedTemplate.attachments.length > 0 ? (
                          <div className="space-y-2">
                            {selectedTemplate.attachments.map((att) => (
                              <div
                                key={att.id}
                                className="bg-theme-surface-secondary flex items-center justify-between rounded-lg px-3 py-2"
                              >
                                <div className="flex min-w-0 items-center space-x-2">
                                  <Paperclip className="text-theme-text-muted h-4 w-4 shrink-0" />
                                  <span className="text-theme-text-primary truncate text-sm">{att.filename}</span>
                                  {att.file_size && (
                                    <span className="text-theme-text-muted shrink-0 text-xs">({att.file_size})</span>
                                  )}
                                </div>
                                <button
                                  onClick={() => setAttachmentToDelete(att)}
                                  className="touch-target-phone ml-2 shrink-0 text-red-900 hover:text-red-950 dark:text-red-300 dark:hover:text-red-200"
                                  aria-label={`Remove attachment ${att.filename}`}
                                >
                                  <Trash2 className="h-4 w-4" />
                                </button>
                              </div>
                            ))}
                          </div>
                        ) : (
                          <p className="text-theme-text-muted text-sm">
                            No attachments. Files uploaded here will be included with every email sent using this
                            template.
                          </p>
                        )}
                      </div>
                    )}
                  </div>
                </div>

                {/* Column 3 — live preview */}
                <div
                  className={`${editorView === 'preview' ? 'block' : 'hidden'} xl:col-start-2 xl:row-start-2 2xl:sticky 2xl:top-28 2xl:col-start-3 2xl:row-start-1 2xl:block`}
                >
                  <TemplatePreview
                    preview={preview}
                    isPreviewing={isPreviewing}
                    onRefresh={handlePreview}
                    members={currentMembers}
                    isLoadingMembers={isLoadingMembers}
                    initialMemberId={previewMemberId}
                    isDirty={draft.isDirty}
                  />
                </div>
              </>
            ) : (
              <div className="card p-12 text-center 2xl:col-span-2">
                <Mail className="text-theme-text-muted mx-auto mb-4 h-16 w-16" />
                <h3 className="text-theme-text-primary mb-2 text-xl font-bold">Select a Template</h3>
                <p className="text-theme-text-secondary">
                  Choose a template from the list to edit its content and preview the result.
                </p>
              </div>
            )}
          </div>
        )}
        <ConfirmDialog
          isOpen={attachmentToDelete !== null}
          onClose={() => setAttachmentToDelete(null)}
          onConfirm={() => {
            if (attachmentToDelete) void handleDeleteAttachment(attachmentToDelete);
          }}
          title="Remove Attachment"
          message={`Remove “${attachmentToDelete?.filename ?? ''}” from this template? It will no longer be sent with these emails.`}
          confirmLabel="Remove"
          variant="danger"
        />
        <ConfirmDialog
          isOpen={showResetConfirm}
          onClose={() => setShowResetConfirm(false)}
          onConfirm={() => {
            void handleResetToDefault();
          }}
          title="Reset to Default"
          message="Restores the subject, HTML body, plain-text body, styles and footer choice to the defaults. Your CC/BCC settings are kept. You cannot undo this."
          confirmLabel="Reset"
          variant="danger"
        />
      </>
    </SettingsLayout>
  );
};

export default EmailTemplatesPage;
