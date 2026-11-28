import japtoLogo from './assets/japto-logo.jpg';

/** Bundled Japto.in™ trademark logo (always available after Vite build) */
export const JAPTO_LOGO_SRC = japtoLogo;

/** Prefer custom uploaded/http logo; otherwise use bundled trademark asset */
export function resolveBrandLogo(logoUrl) {
  const u = String(logoUrl || '').trim();
  if (u.startsWith('data:') || u.startsWith('http://') || u.startsWith('https://')) return u;
  return JAPTO_LOGO_SRC;
}
