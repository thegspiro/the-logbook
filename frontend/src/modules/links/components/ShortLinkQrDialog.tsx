/**
 * A short link's QR code, to view or download for a flyer.
 *
 * Drawn in the browser by the bundled `qrcode.react`: the address is not sent
 * to any outside QR service.
 */

import React, { useRef } from 'react';
import toast from 'react-hot-toast';
import { Download } from 'lucide-react';
import { QRCodeCanvas } from 'qrcode.react';
import { Modal } from '../../../components/Modal';
import { saveFile } from '../../../utils/fileDownload';
import type { ShortLink } from '../types';
import { shortUrl } from '../utils/shortLinks';

interface ShortLinkQrDialogProps {
  link: ShortLink;
  onClose: () => void;
}

/** Drawn large and shown small, so the saved image is sharp when printed. */
const QR_PIXELS = 1024;

const ShortLinkQrDialog: React.FC<ShortLinkQrDialogProps> = ({ link, onClose }) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const url = shortUrl(link);

  const download = () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    canvas.toBlob((blob) => {
      if (!blob) {
        toast.error('Unable to save the QR code.');
        return;
      }
      saveFile({ blob, filename: `qr-${link.code}.png` });
    }, 'image/png');
  };

  return (
    <Modal
      isOpen
      onClose={onClose}
      title="QR code"
      size="sm"
      footer={
        <>
          <button type="button" className="btn-primary inline-flex items-center gap-2" onClick={download}>
            <Download className="h-4 w-4" aria-hidden="true" />
            Download PNG
          </button>
          <button type="button" className="btn-secondary" onClick={onClose}>
            Close
          </button>
        </>
      }
    >
      <div className="space-y-3 text-center">
        {/* White behind the code whatever the theme: a scanner needs the contrast. */}
        <div className="mx-auto w-fit rounded-lg bg-white p-3">
          <QRCodeCanvas
            ref={canvasRef}
            value={url}
            size={QR_PIXELS}
            level="M"
            marginSize={2}
            role="img"
            aria-label={`QR code for ${url}`}
            style={{ width: '14rem', height: '14rem' }}
          />
        </div>
        <p className="text-theme-text-primary text-sm font-medium break-all">{url}</p>
        <p className="text-theme-text-muted text-xs">
          Scanning it counts as a click on this link. The code keeps working if you change where the link goes.
        </p>
      </div>
    </Modal>
  );
};

export default ShortLinkQrDialog;
