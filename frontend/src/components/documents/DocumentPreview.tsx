import { useEffect, useState } from 'react';
import { Modal } from '../Modal';
import { documentsService, type DocumentRecord } from '../../services/api';
import { getActionFailureMessage } from '../../utils/errorHandling';

interface DocumentPreviewProps {
  document: DocumentRecord;
  onClose: () => void;
}

export function DocumentPreview({ document, onClose }: DocumentPreviewProps) {
  const [html, setHtml] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    async function load() {
      try {
        const { blob } = await documentsService.downloadDocument(document.id, document.file_name || document.name);
        const content = await blob.text();
        if (active) setHtml(content);
      } catch (err: unknown) {
        if (active) setError(getActionFailureMessage(err, 'open the document'));
      }
    }
    void load();
    return () => {
      active = false;
    };
  }, [document]);

  return (
    <Modal
      isOpen
      onClose={onClose}
      title={document.name}
      size="xl"
      footer={
        // Tab events inside the iframe do not reach the parent focus trap.
        <button type="button" className="btn-secondary" data-dialog-close onClick={onClose}>
          Close
        </button>
      }
    >
      {error ? (
        <p className="alert-error" role="alert">
          {error}
        </p>
      ) : html === null ? (
        <p role="status">Loading document…</p>
      ) : (
        <iframe
          title={`Preview of ${document.name}`}
          tabIndex={0}
          sandbox="allow-popups allow-popups-to-escape-sandbox"
          srcDoc={`<!doctype html><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:"><base target="_blank">${html}`}
          className="h-[60dvh] w-full rounded-sm bg-white"
        />
      )}
    </Modal>
  );
}
