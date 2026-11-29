/** Japto.in ecommerce SEO defaults */
export const SEO_SITE_URL = (import.meta.env.VITE_PUBLIC_SITE_URL || 'https://www.japto.in').replace(
  /\/$/,
  ''
);

export const SEO_DEFAULTS = {
  siteName: 'Japto.in',
  title: 'Japto.in™ | Local Online Grocery Marketplace & Fast Delivery',
  description:
    'Japto.in — shop groceries, kirana, vegetables & local stores nearby. Compare prices, fast delivery, and support local sellers across India.',
  keywords:
    'Japto.in, local grocery delivery, online kirana, hyperlocal marketplace, buy groceries online India, nearby stores, fast delivery',
  image: `${SEO_SITE_URL}/japto-logo.jpg`,
  locale: 'en_IN',
  twitterHandle: '@japto_in'
};

export const pageTitle = (page) =>
  page ? `${page} | ${SEO_DEFAULTS.siteName}` : SEO_DEFAULTS.title;
