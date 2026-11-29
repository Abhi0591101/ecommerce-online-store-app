import { useEffect, useState } from 'react';
import { getPublicSettings } from '../services/api';
import SeoHead, { buildOrganizationJsonLd, buildWebSiteJsonLd } from './SeoHead';
import { SEO_DEFAULTS } from '../seo/seoConfig';

/**
 * Loads public SiteSettings and applies SEO title/description + verification + GA.
 * Mount on storefront only.
 */
export default function SeoRuntime() {
  const [settings, setSettings] = useState(null);

  useEffect(() => {
    let alive = true;
    getPublicSettings()
      .then((res) => {
        if (alive) setSettings(res?.data || null);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    const code = String(settings?.googleSiteVerification || '').trim();
    if (!code) return;
    let el = document.head.querySelector('meta[name="google-site-verification"]');
    if (!el) {
      el = document.createElement('meta');
      el.setAttribute('name', 'google-site-verification');
      document.head.appendChild(el);
    }
    el.setAttribute('content', code);
  }, [settings?.googleSiteVerification]);

  useEffect(() => {
    const id = String(settings?.googleAnalyticsId || '').trim();
    if (!id || !id.startsWith('G-')) return;
    if (document.getElementById('japto-ga4')) return;

    const s1 = document.createElement('script');
    s1.async = true;
    s1.src = `https://www.googletagmanager.com/gtag/js?id=${encodeURIComponent(id)}`;
    s1.id = 'japto-ga4';
    document.head.appendChild(s1);

    const s2 = document.createElement('script');
    s2.id = 'japto-ga4-inline';
    s2.textContent = `window.dataLayer=window.dataLayer||[];function gtag(){dataLayer.push(arguments);}gtag('js',new Date());gtag('config','${id}');`;
    document.head.appendChild(s2);
  }, [settings?.googleAnalyticsId]);

  const title = settings?.seoTitle || SEO_DEFAULTS.title;
  const description = settings?.seoDescription || SEO_DEFAULTS.description;
  const keywords = settings?.seoKeywords || SEO_DEFAULTS.keywords;

  return (
    <SeoHead
      title={title}
      description={description}
      keywords={keywords}
      path="/"
      jsonLd={[buildWebSiteJsonLd(), buildOrganizationJsonLd(settings || {})]}
    />
  );
}
