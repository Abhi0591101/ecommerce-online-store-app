const FILE_URL = /(https?:\/\/[^\s]+\/api\/media\/notifications\/[^\s]+|\/api\/media\/notifications\/[^\s]+)/i;

export function noticeFileHref(url) {
  const raw = String(url || '').trim();
  const idx = raw.indexOf('/api/media/');
  if (idx === -1) return raw;
  const path = raw.slice(idx).split('?')[0];
  const api = import.meta.env.VITE_API_URL || 'http://127.0.0.1:5000/api';
  return `${String(api).replace(/\/api\/?$/, '')}${path}`;
}

export function isNoticeImage(file) {
  const mime = String(file?.mime || '');
  if (mime.startsWith('image/')) return true;
  return [file?.name, file?.url].some((value) => /\.(jpe?g|png|webp|gif)(\?|$)/i.test(String(value || '').trim()));
}

export function isNoticePdf(file) {
  const mime = String(file?.mime || '').toLowerCase();
  if (mime === 'application/pdf') return true;
  return [file?.name, file?.url].some((value) => /\.pdf(\?|$)/i.test(String(value || '').trim()));
}

export function noticeFileKind(file) {
  if (isNoticeImage(file)) return 'IMG';
  if (isNoticePdf(file)) return 'PDF';
  const source = String(file?.name || file?.url || '');
  const ext = source.split('?')[0].split('.').pop() || 'FILE';
  return ext.slice(0, 4).toUpperCase();
}

const cleanName = (value, url) => {
  const name = String(value || '').trim();
  if (name) return name;
  return String(url || '').split('/').pop() || 'Attachment';
};

export function splitNotice(notification = {}) {
  const body = String(notification.body || notification.message || '');
  const files = [];
  const seen = new Set();
  const fileKey = (url) => {
    const raw = String(url || '').trim();
    const idx = raw.indexOf('/api/media/');
    return idx === -1 ? raw : raw.slice(idx).split('?')[0];
  };
  const add = (file) => {
    const url = String(file?.url || '').trim();
    const key = fileKey(url);
    if (!url || seen.has(key)) return;
    seen.add(key);
    files.push({
      url,
      name: cleanName(file?.name, url),
      mime: String(file?.mime || '')
    });
  };

  const metaFiles = notification.meta?.attachments || notification.attachments;
  if (Array.isArray(metaFiles)) metaFiles.forEach(add);

  const marker = body.search(/\sFiles:\s/i);
  let text = body;
  if (marker >= 0 && FILE_URL.test(body.slice(marker))) {
    text = body.slice(0, marker).trim();
    const tail = body.slice(marker).replace(/^\s*Files:\s*/i, '');
    const parts = tail.split(/\n+/).map((line) => line.trim()).filter(Boolean);
    const lines = parts.length > 1 ? parts : [tail.trim()];
    lines.forEach((line) => {
      const found = line.match(FILE_URL);
      if (!found) return;
      const url = found[1];
      const name = line.slice(0, found.index).replace(/:\s*$/, '').trim();
      add({ url, name });
    });
  }

  return { text, files };
}
