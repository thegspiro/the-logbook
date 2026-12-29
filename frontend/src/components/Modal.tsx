/**
 * Accessible, mobile-safe dialog shell.
 *
 * The header and optional action bar remain pinned while `.modal-body` scrolls.
 * `onSubmit` makes the panel a form so controls in the body and actions in the
 * footer retain native form validation without introducing a second scroller.
 */
import React, { FormEventHandler, ReactNode, useId } from 'react';
import { X } from 'lucide-react';
import { useDialog } from '../hooks/useDialog';
import { useDiscardGuard } from '../hooks/useDiscardGuard';
import { DialogPortal } from './DialogPortal';

interface ModalProps {
  isOpen: boolean;
  onClose: () => void;
  title: string;
  children: ReactNode;
  footer?: ReactNode;
  size?: 'sm' | 'md' | 'lg' | 'xl';
  /**
   * Off by default: a dialog in this app is nearly always a form, and the
   * click target is the gutter around the panel, so a click there is far more
   * often a slip than an intent to discard. Losing a half-filled form to one
   * is unrecoverable — nothing is drafted, and callers routinely reset their
   * form state in `onClose`. Escape and the header X remain the ways out.
   * Enable it only for a transient surface with nothing to lose.
   */
  closeOnClickOutside?: boolean;
  closeOnEscape?: boolean;
  /**
   * Stable IDs are supported for dialogs whose accessible relationships are
   * tested or externally referenced. The default is generated per instance: a
   * fixed `modal-title` gave a confirmation stacked over another dialog the
   * same id as its parent, so both were labelled by whichever came first.
   */
  titleId?: string;
  'aria-describedby'?: string;
  /** When supplied, the modal panel is rendered as the form element. */
  onSubmit?: FormEventHandler<HTMLFormElement>;
  /**
   * Turns off the browser's own validation bubbles on that form, for a dialog
   * that checks its fields itself and shows each reason on its field (forms
   * review F-3): otherwise a `type="email"`, `min` or `max` control stops the
   * submit with a native bubble before the field can be flagged.
   */
  noValidate?: boolean | undefined;
  showCloseButton?: boolean;
  /**
   * Pass whether the form in this dialog holds unsaved changes, and Escape and
   * the header X ask "Keep editing" / "Discard changes" before closing a dirty
   * one (owner decision 2026-11-06, forms review F-6). A footer Cancel button
   * is the caller's: to have it ask too, use useDiscardGuard directly and give
   * its result to both `onClose` and the button instead of passing this.
   */
  isDirty?: boolean | undefined;
  /** Replaces the default "What you entered in this form has not been saved" wording. */
  discardMessage?: string | undefined;
  /**
   * Draw above every page dialog, some of which sit higher than this one does.
   * For a question asked over whatever is open: beneath a dialog's backdrop,
   * its answers cannot be tapped.
   */
  onTop?: boolean;
}

export const Modal: React.FC<ModalProps> = ({
  isOpen,
  onClose,
  title,
  children,
  footer,
  size = 'md',
  closeOnClickOutside = false,
  closeOnEscape = true,
  titleId: titleIdProp,
  'aria-describedby': ariaDescribedBy,
  onSubmit,
  noValidate,
  showCloseButton = true,
  isDirty,
  discardMessage,
  onTop = false,
}) => {
  const generatedTitleId = useId();
  const titleId = titleIdProp ?? generatedTitleId;
  const requestClose = useDiscardGuard({ isDirty, onClose, message: discardMessage });
  const modalRef = useDialog<HTMLElement>({ isOpen, onClose: requestClose, closeOnEscape });
  const sizeClasses = {
    sm: 'sm:max-w-md',
    md: 'sm:max-w-lg',
    lg: 'sm:max-w-2xl',
    xl: 'sm:max-w-4xl',
  };

  if (!isOpen) return null;

  const handleBackdropClick = (event: React.MouseEvent<HTMLDivElement>) => {
    if (closeOnClickOutside && event.target === event.currentTarget) requestClose();
  };

  const content = (
    <>
      <header className="modal-header-sticky flex items-start justify-between gap-4 px-4 py-4 sm:px-6">
        <h3 className="text-theme-text-primary min-w-0 text-lg font-medium" id={titleId}>
          {title}
        </h3>
        {showCloseButton && (
          <button
            type="button"
            onClick={requestClose}
            className="bg-theme-surface text-theme-text-muted hover:text-theme-text-primary focus:ring-theme-focus-ring flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-md focus:ring-2 focus:outline-hidden"
            aria-label="Close modal"
            data-dialog-close
          >
            <X className="h-6 w-6" aria-hidden="true" />
          </button>
        )}
      </header>
      <div
        className="modal-content relative min-h-0 flex-1 overflow-y-auto px-4 py-4 sm:px-6"
        data-testid="modal-content"
      >
        {children}
      </div>
      {footer && (
        <div
          data-testid="modal-footer"
          className="modal-footer modal-footer-sticky flex shrink-0 flex-col-reverse gap-2 px-4 sm:flex-row-reverse sm:gap-3 sm:px-6"
        >
          {footer}
        </div>
      )}
    </>
  );

  const panelClasses = `modal-panel modal-body relative z-10 flex w-full max-w-[calc(100vw-2rem)] flex-col overflow-hidden text-left ${sizeClasses[size]}`;

  return (
    <DialogPortal>
      <div
        className={`fixed inset-0 flex items-center justify-center p-4 ${onTop ? 'z-70' : 'z-50'}`}
        aria-labelledby={titleId}
        role="dialog"
        aria-modal="true"
        aria-describedby={ariaDescribedBy}
        data-testid="modal-backdrop"
        onClick={handleBackdropClick}
      >
        <div className="modal-overlay pointer-events-none" aria-hidden="true" />
        {onSubmit ? (
          <form
            ref={modalRef as React.Ref<HTMLFormElement>}
            className={panelClasses}
            onSubmit={onSubmit}
            noValidate={noValidate}
            data-testid="modal-panel"
          >
            {content}
          </form>
        ) : (
          <div
            ref={modalRef as React.Ref<HTMLDivElement>}
            className={panelClasses}
            tabIndex={-1}
            data-testid="modal-panel"
          >
            {content}
          </div>
        )}
      </div>
    </DialogPortal>
  );
};
