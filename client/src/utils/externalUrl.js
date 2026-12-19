/** Open typed links as their own address. www.google.com must not stay on this site. */
export function externalUrl(value) {
  const raw = String(value || '').trim();
  if (!raw) return '';
  if (/^(https?:\/\/|mailto:|tel:)/i.test(raw)) return raw;
  if (raw.startsWith('/')) return raw;
  return `https://${raw.replace(/^\/+/, '')}`;
}
