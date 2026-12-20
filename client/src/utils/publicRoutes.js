/** Public shareable SPA paths (Instagram / WhatsApp / ads). */

export const FRANCHISE_REGISTER_PATH = '/franchise';
export const CODAPION_REGISTER_PATH = '/codapion-registration';
export const SELLER_REGISTER_PATH = '/seller-register';
export const RIDER_REGISTER_PATH = '/rider-register';

export const franchiseRegisterUrl = () => {
  const origin =
    typeof window !== 'undefined' && window.location?.origin
      ? window.location.origin
      : (import.meta.env.VITE_PUBLIC_SITE_URL || 'https://www.japto.in').replace(/\/$/, '');
  return `${origin}${FRANCHISE_REGISTER_PATH}`;
};

/**
 * Map browser location → app view (or null if not a public deep link).
 */
export function viewFromLocation(loc = typeof window !== 'undefined' ? window.location : null) {
  if (!loc) return null;
  const path = String(loc.pathname || '/')
    .replace(/\/+$/, '')
    .toLowerCase() || '/';
  const viewQ = String(new URLSearchParams(loc.search || '').get('view') || '')
    .trim()
    .toLowerCase();

  if (
    path === '/codapion-registration' ||
    path === '/codapion' ||
    viewQ === 'codapion' ||
    viewQ === 'codapion_page'
  ) {
    return 'codapion_page';
  }

  if (
    path === '/franchise' ||
    path === '/franchise-registration' ||
    viewQ === 'franchise' ||
    viewQ === 'franchise_page' ||
    viewQ === 'franchise-register' ||
    viewQ === 'franchise_register'
  ) {
    return 'franchise_page';
  }

  if (
    path === '/seller-register' ||
    path === '/seller_register' ||
    viewQ === 'seller-register' ||
    viewQ === 'seller_register'
  ) {
    return 'seller_register';
  }

  if (
    path === '/rider-register' ||
    path === '/rider_register' ||
    path === '/delivery-partner-register' ||
    viewQ === 'rider-register' ||
    viewQ === 'rider_register'
  ) {
    return 'rider_register';
  }

  return null;
}

export function pathForView(view) {
  if (view === 'franchise_page') return FRANCHISE_REGISTER_PATH;
  if (view === 'codapion_page') return CODAPION_REGISTER_PATH;
  if (view === 'seller_register') return SELLER_REGISTER_PATH;
  if (view === 'rider_register') return RIDER_REGISTER_PATH;
  if (view === 'customer') return '/';
  return null;
}

/** Keep address bar in sync for public pages (shareable URLs). */
export function syncUrlForView(view, { replace = false } = {}) {
  if (typeof window === 'undefined') return;
  const path = pathForView(view);
  if (path == null) return;
  const current = `${window.location.pathname}${window.location.search}`;
  if (current === path || (path === '/' && (current === '/' || current === ''))) return;
  const state = { ...(window.history.state || {}), view };
  if (replace) window.history.replaceState(state, '', path);
  else window.history.pushState(state, '', path);
}
