import { useEffect } from 'react';
import { SEO_DEFAULTS, SEO_SITE_URL } from '../seo/seoConfig';

function upsertMeta(attr, key, content) {
  if (!content) return;
  let el = document.head.querySelector(`meta[${attr}="${key}"]`);
  if (!el) {
    el = document.createElement('meta');
    el.setAttribute(attr, key);
    document.head.appendChild(el);
  }
  el.setAttribute('content', content);
}

function upsertLink(rel, href) {
  if (!href) return;
  let el = document.head.querySelector(`link[rel="${rel}"]`);
  if (!el) {
    el = document.createElement('link');
    el.setAttribute('rel', rel);
    document.head.appendChild(el);
  }
  el.setAttribute('href', href);
}

function upsertJsonLd(id, data) {
  let el = document.getElementById(id);
  if (!el) {
    el = document.createElement('script');
    el.type = 'application/ld+json';
    el.id = id;
    document.head.appendChild(el);
  }
  el.textContent = JSON.stringify(data);
}

/**
 * Client-side SEO head updates for SPA views.
 * Pairs with server sitemap/robots and index.html defaults.
 */
export default function SeoHead({
  title = SEO_DEFAULTS.title,
  description = SEO_DEFAULTS.description,
  keywords = SEO_DEFAULTS.keywords,
  path = '/',
  image = SEO_DEFAULTS.image,
  type = 'website',
  noindex = false,
  jsonLd
}) {
  useEffect(() => {
    const canonical = `${SEO_SITE_URL}${path.startsWith('/') ? path : `/${path}`}`;
    document.title = title;

    upsertMeta('name', 'description', description);
    upsertMeta('name', 'keywords', keywords);
    upsertMeta('name', 'robots', noindex ? 'noindex, nofollow' : 'index, follow, max-image-preview:large');
    upsertMeta('property', 'og:type', type);
    upsertMeta('property', 'og:site_name', SEO_DEFAULTS.siteName);
    upsertMeta('property', 'og:title', title);
    upsertMeta('property', 'og:description', description);
    upsertMeta('property', 'og:url', canonical);
    upsertMeta('property', 'og:image', image);
    upsertMeta('property', 'og:locale', SEO_DEFAULTS.locale);
    upsertMeta('name', 'twitter:card', 'summary_large_image');
    upsertMeta('name', 'twitter:title', title);
    upsertMeta('name', 'twitter:description', description);
    upsertMeta('name', 'twitter:image', image);
    upsertLink('canonical', canonical);

    const graphs = Array.isArray(jsonLd) ? jsonLd : jsonLd ? [jsonLd] : [];
    graphs.forEach((g, i) => upsertJsonLd(`japto-jsonld-${i}`, g));
  }, [title, description, keywords, path, image, type, noindex, jsonLd]);

  return null;
}

export function buildOrganizationJsonLd(settings = {}) {
  return {
    '@context': 'https://schema.org',
    '@type': 'OnlineStore',
    name: settings.siteName || SEO_DEFAULTS.siteName,
    url: SEO_SITE_URL,
    logo: settings.logoUrl?.startsWith('http')
      ? settings.logoUrl
      : `${SEO_SITE_URL}${settings.logoUrl || '/japto-logo.jpg'}`,
    image: SEO_DEFAULTS.image,
    description: settings.seoDescription || SEO_DEFAULTS.description,
    telephone: settings.contactPhone || undefined,
    email: settings.contactEmail || undefined,
    address: settings.contactAddress
      ? {
          '@type': 'PostalAddress',
          streetAddress: settings.contactAddress,
          addressCountry: 'IN'
        }
      : undefined,
    sameAs: [],
    potentialAction: {
      '@type': 'SearchAction',
      target: `${SEO_SITE_URL}/?q={search_term_string}`,
      'query-input': 'required name=search_term_string'
    }
  };
}

export function buildWebSiteJsonLd() {
  return {
    '@context': 'https://schema.org',
    '@type': 'WebSite',
    name: SEO_DEFAULTS.siteName,
    url: SEO_SITE_URL,
    potentialAction: {
      '@type': 'SearchAction',
      target: {
        '@type': 'EntryPoint',
        urlTemplate: `${SEO_SITE_URL}/?q={search_term_string}`
      },
      'query-input': 'required name=search_term_string'
    }
  };
}
