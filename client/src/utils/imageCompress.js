/**
 * Compress images under target bytes before multipart upload.
 * PDFs / non-images are returned unchanged (server still enforces size).
 */

const MAX_UPLOAD_BYTES = 500 * 1024;

const readAsDataUrl = (file) =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });

const loadImage = (src) =>
  new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = reject;
    img.src = src;
  });

const canvasToBlob = (canvas, type, quality) =>
  new Promise((resolve) => {
    canvas.toBlob((blob) => resolve(blob), type, quality);
  });

/** Returns a File ready for upload (images compressed ≤ 500KB when possible). */
export async function prepareUploadFile(file, { maxBytes = MAX_UPLOAD_BYTES } = {}) {
  if (!file) throw new Error('file required');
  const type = String(file.type || '');

  if (!type.startsWith('image/')) {
    if (file.size > maxBytes) {
      throw new Error(`File too large (max ${Math.round(maxBytes / 1024)} KB)`);
    }
    return file;
  }

  if (file.size <= maxBytes) return file;

  const original = await readAsDataUrl(file);
  const img = await loadImage(original);
  let width = img.width;
  let height = img.height;
  let quality = 0.78;
  let maxSide = 1280;

  for (let attempt = 0; attempt < 8; attempt += 1) {
    const scale = Math.min(1, maxSide / width, maxSide / height);
    const w = Math.max(1, Math.round(img.width * scale));
    const h = Math.max(1, Math.round(img.height * scale));
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) break;
    ctx.drawImage(img, 0, 0, w, h);
    const blob = await canvasToBlob(canvas, 'image/jpeg', quality);
    if (blob && blob.size <= maxBytes) {
      const base = String(file.name || 'upload').replace(/\.[^.]+$/, '') || 'upload';
      return new File([blob], `${base}.jpg`, { type: 'image/jpeg' });
    }
    quality = Math.max(0.4, quality - 0.08);
    maxSide = Math.max(640, Math.round(maxSide * 0.85));
  }

  throw new Error(`Image too large after compress (max ${Math.round(maxBytes / 1024)} KB)`);
}

export { MAX_UPLOAD_BYTES };
