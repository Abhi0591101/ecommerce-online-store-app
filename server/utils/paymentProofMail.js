const fs = require('fs');
const path = require('path');
const { toAbsoluteUploadUrl, toLocalUploadPath } = require('./uploadsPath');

const PAYMENT_PROOF_CID = 'payment-proof@japto.in';

const extFromMime = (mime = '') => {
  const m = String(mime).toLowerCase();
  if (m.includes('png')) return 'png';
  if (m.includes('webp')) return 'webp';
  if (m.includes('gif')) return 'gif';
  if (m.includes('pdf')) return 'pdf';
  return 'jpg';
};

const mimeFromExt = (ext = '') => {
  const e = String(ext).toLowerCase();
  if (e === '.png') return 'image/png';
  if (e === '.webp') return 'image/webp';
  if (e === '.gif') return 'image/gif';
  if (e === '.pdf') return 'application/pdf';
  return 'image/jpeg';
};

const emptyProof = () => ({
  paymentProofHtml:
    '<p style="margin:0;font-size:12px;color:#64748b;">No payment proof attached</p>',
  attachments: []
});

/** Build email HTML + attachment from data-URL or `/uploads/...` file link. */
const buildPaymentProofMailParts = (proofRef) => {
  const raw = String(proofRef || '').trim();
  if (!raw) return emptyProof();

  const absolute = toAbsoluteUploadUrl(raw);
  const localPath = toLocalUploadPath(raw);

  if (localPath && fs.existsSync(localPath)) {
    const ext = path.extname(localPath).toLowerCase() || '.jpg';
    const contentType = mimeFromExt(ext);
    const isImage = contentType.startsWith('image/');
    const filename = `phonepe-payment-proof${ext}`;
    const contentBase64 = fs.readFileSync(localPath).toString('base64');
    const attachments = [
      {
        filename,
        contentType,
        contentBase64,
        cid: isImage ? PAYMENT_PROOF_CID : undefined,
        contentDisposition: isImage ? 'inline' : 'attachment'
      }
    ];
    const paymentProofHtml = isImage
      ? `<img src="cid:${PAYMENT_PROOF_CID}" alt="PhonePe payment proof" width="420" style="display:block;max-width:100%;max-height:360px;width:auto;height:auto;border-radius:10px;border:1px solid #c7d2fe;background:#fff;" />
         <p style="margin:8px 0 0;font-size:11px;color:#64748b;"><a href="${absolute}" target="_blank" rel="noreferrer">Open payment proof</a></p>`
      : `<p style="margin:0;font-size:13px;color:#312e81;"><a href="${absolute}" target="_blank" rel="noreferrer">Open payment proof (${filename})</a></p>`;
    return { paymentProofHtml, attachments };
  }

  const match = raw.match(/^data:([^;]+);base64,(.+)$/i);
  if (match) {
    const contentType = match[1] || 'image/jpeg';
    const contentBase64 = match[2];
    const ext = extFromMime(contentType);
    const isImage = String(contentType).startsWith('image/');
    const filename = `phonepe-payment-proof.${ext}`;
    const attachments = [
      {
        filename,
        contentType,
        contentBase64,
        cid: isImage ? PAYMENT_PROOF_CID : undefined,
        contentDisposition: isImage ? 'inline' : 'attachment'
      }
    ];
    const paymentProofHtml = isImage
      ? `<img src="cid:${PAYMENT_PROOF_CID}" alt="PhonePe payment proof" width="420" style="display:block;max-width:100%;max-height:360px;width:auto;height:auto;border-radius:10px;border:1px solid #c7d2fe;background:#fff;" />
         <p style="margin:8px 0 0;font-size:11px;color:#64748b;">Proof also attached to this email.</p>`
      : `<p style="margin:0;font-size:13px;color:#312e81;"><strong>Attached:</strong> ${filename}</p>`;
    return { paymentProofHtml, attachments };
  }

  if (/^https?:\/\//i.test(raw) || raw.startsWith('/uploads/') || raw.startsWith('/api/media/')) {
    return {
      paymentProofHtml: `<p style="margin:0;font-size:13px;color:#312e81;"><a href="${absolute || raw}" target="_blank" rel="noreferrer">Open payment proof</a></p>`,
      attachments: []
    };
  }

  return emptyProof();
};

const toNodemailerAttachments = (rows = []) =>
  (Array.isArray(rows) ? rows : [])
    .map((row) => {
      if (!row?.contentBase64) return null;
      return {
        filename: row.filename || 'payment-proof.jpg',
        content: Buffer.from(String(row.contentBase64), 'base64'),
        contentType: row.contentType || 'application/octet-stream',
        cid: row.cid || undefined,
        contentDisposition: row.contentDisposition || (row.cid ? 'inline' : 'attachment')
      };
    })
    .filter(Boolean);

module.exports = {
  PAYMENT_PROOF_CID,
  buildPaymentProofMailParts,
  toNodemailerAttachments
};
