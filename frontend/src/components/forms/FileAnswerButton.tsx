/**
 * A stored file or signature answer: its name, which downloads it.
 *
 * Fetched through the API rather than linked, because the file is served only
 * to a viewer allowed to read the answer.
 */

import { useState } from 'react';
import { Download, Loader2 } from 'lucide-react';
import toast from 'react-hot-toast';
import { getErrorMessage } from '../../utils/errorHandling';
import { saveBlob } from '../../utils/saveBlob';

interface FileAnswerButtonProps {
  /** What the button says: the file name, or "Signed". */
  text: string;
  fileName: string;
  load: () => Promise<Blob>;
}

const FileAnswerButton = ({ text, fileName, load }: FileAnswerButtonProps) => {
  const [loading, setLoading] = useState(false);

  const handleClick = async () => {
    setLoading(true);
    try {
      saveBlob(await load(), fileName);
    } catch (err: unknown) {
      toast.error(getErrorMessage(err, 'The file could not be downloaded. Try again.'));
    } finally {
      setLoading(false);
    }
  };

  return (
    <button
      type="button"
      onClick={() => void handleClick()}
      disabled={loading}
      aria-label={`Download ${text === fileName ? fileName : `${text} (${fileName})`}`}
      className="text-theme-text-primary touch-target-phone inline-flex max-w-full items-center gap-1.5 text-left underline disabled:opacity-50"
    >
      {loading ? (
        <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" aria-hidden="true" />
      ) : (
        <Download className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      )}
      <span className="min-w-0 break-all">{text}</span>
    </button>
  );
};

export default FileAnswerButton;
