import { describe, expect, it } from 'vitest';
import { ATTACHMENT_ACCEPT, attachmentRejection } from './submitFormatting';

const file = (name: string, type: string) => new File(['x'], name, { type });

describe('attachmentRejection', () => {
  // Owner decision 2026-12-09: a HEIC photo of a certificate is accepted and
  // converted to a JPEG without its location on the server.
  it.each([
    ['IMG_1234.HEIC', 'image/heic'],
    ['IMG_1234.HEIF', 'image/heif'],
    ['cert.pdf', 'application/pdf'],
    ['cert.jpg', 'image/jpeg'],
    ['cert.png', 'image/png'],
  ])('accepts %s', (name, type) => {
    expect(attachmentRejection(file(name, type))).toBeNull();
  });

  it('turns away a type it recognises as wrong, naming HEIC among the accepted', () => {
    expect(attachmentRejection(file('notes.docx', 'application/msword'))).toBe('Attach a PDF, JPG, PNG, or HEIC.');
  });

  it('lets the picker offer HEIC by type and by extension', () => {
    const accepted = ATTACHMENT_ACCEPT.split(',');
    expect(accepted).toEqual(expect.arrayContaining(['image/heic', 'image/heif', '.heic', '.heif']));
  });
});
