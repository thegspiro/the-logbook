/**
 * Confirm Dialog Component (#16)
 *
 * Reusable confirmation dialog for destructive actions.
 * Supports customizable title, message, and button labels.
 */

import React, { useId } from 'react';
import { AlertTriangle, Trash2, Loader2 } from 'lucide-react';
import { Modal } from '../Modal';

interface ConfirmDialogProps {
  isOpen: boolean;
  onClose: () => void;
  onConfirm: () => void;
  title?: string;
  /**
   * A node, not just a string: some decisions turn on a list rather than a
   * sentence. Ten items short of par read as an unparseable run of names in
   * prose, and prose cannot say *how* short each one is — which is the whole
   * basis for the answer. Strings remain valid, and are still centred.
   */
  message: React.ReactNode;
  confirmLabel?: string;
  cancelLabel?: string;
  variant?: 'danger' | 'warning' | 'info';
  loading?: boolean;
}

export const ConfirmDialog: React.FC<ConfirmDialogProps> = ({
  isOpen,
  onClose,
  onConfirm,
  title = 'Confirm Action',
  message,
  confirmLabel = 'Confirm',
  cancelLabel = 'Cancel',
  variant = 'danger',
  loading = false,
}) => {
  const variantConfig = {
    danger: {
      icon: Trash2,
      iconBg: 'bg-red-500/10',
      iconColor: 'text-red-600 dark:text-red-400',
      buttonClass: 'bg-red-800 hover:bg-red-900 text-white',
    },
    warning: {
      icon: AlertTriangle,
      iconBg: 'bg-yellow-500/10',
      iconColor: 'text-yellow-700 dark:text-yellow-400',
      buttonClass: 'bg-amber-800 hover:bg-amber-900 text-white',
    },
    info: {
      icon: AlertTriangle,
      iconBg: 'bg-blue-500/10',
      iconColor: 'text-blue-600 dark:text-blue-400',
      buttonClass: 'bg-blue-800 hover:bg-blue-900 text-white',
    },
  };

  const messageId = useId();
  const config = variantConfig[variant];
  const Icon = config.icon;

  return (
    <Modal isOpen={isOpen} onClose={onClose} title={title} size="sm" onTop aria-describedby={messageId}>
      <div className="flex flex-col items-center">
        <div className={`h-12 w-12 rounded-full ${config.iconBg} mb-4 flex items-center justify-center`}>
          <Icon className={`h-6 w-6 ${config.iconColor}`} aria-hidden="true" />
        </div>
        <div id={messageId} className="text-theme-text-secondary w-full text-center text-sm">
          {message}
        </div>
      </div>
      <div className="mt-6 flex gap-3">
        {/* Focus starts on the answer that changes nothing, so an Enter
            pressed before the question is read cannot carry out a deletion. */}
        <button type="button" onClick={onClose} disabled={loading} className="btn-secondary flex-1" data-autofocus>
          {cancelLabel}
        </button>
        <button
          type="button"
          onClick={onConfirm}
          disabled={loading}
          className={`inline-flex flex-1 items-center justify-center gap-2 rounded-lg px-4 py-2 transition-colors disabled:opacity-50 ${config.buttonClass}`}
        >
          {loading && <Loader2 className="h-4 w-4 animate-spin" />}
          {confirmLabel}
        </button>
      </div>
    </Modal>
  );
};
