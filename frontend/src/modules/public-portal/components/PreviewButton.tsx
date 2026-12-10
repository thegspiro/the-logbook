/**
 * A button that opens a preview of the public website, or of one news post,
 * in a tab of its own.
 */

import React, { useState } from 'react';
import toast from 'react-hot-toast';
import { ExternalLink } from 'lucide-react';
import { getErrorMessage } from '../../../utils/errorHandling';
import { openPreview } from '../services/publicSitePreview';

interface PreviewButtonProps {
  /** The preview address to open. */
  url: string;
  label: string;
  /** What is being previewed, read out after the label where several buttons share it. */
  subject?: string | undefined;
  disabled?: boolean | undefined;
}

export const PreviewButton: React.FC<PreviewButtonProps> = ({ url, label, subject, disabled }) => {
  const [opening, setOpening] = useState(false);

  const open = async () => {
    setOpening(true);
    try {
      if (!(await openPreview(url))) {
        toast.error('Your browser blocked the new tab. Allow pop-ups for this address and try again.');
      }
    } catch (err: unknown) {
      toast.error(getErrorMessage(err, 'Could not open the preview'));
    } finally {
      setOpening(false);
    }
  };

  return (
    <button
      type="button"
      className="btn-secondary inline-flex items-center gap-2"
      disabled={disabled || opening}
      onClick={() => void open()}
    >
      <ExternalLink className="h-4 w-4" aria-hidden="true" />
      <span>
        {label}
        {subject && <span className="sr-only">: {subject}</span>}
        <span className="sr-only">, opens in a new tab</span>
      </span>
    </button>
  );
};

export default PreviewButton;
