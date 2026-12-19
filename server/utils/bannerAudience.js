const BANNER_AUDIENCES = [
  'storefront',
  'customer',
  'seller',
  'delivery',
  'franchise',
  'admin',
  'all'
];

const parseBannerAudience = (value) => {
  const audience = String(value || '')
    .trim()
    .toLowerCase();
  return BANNER_AUDIENCES.includes(audience) ? audience : '';
};

const normalizeBannerAudience = (value) => parseBannerAudience(value) || 'storefront';

const bannerAudienceOf = (banner) => normalizeBannerAudience(banner?.audience || 'storefront');

const bannerVisibleTo = (banner, audience) => {
  const wanted = normalizeBannerAudience(audience);
  const own = bannerAudienceOf(banner);
  return own === 'all' || own === wanted;
};

module.exports = {
  BANNER_AUDIENCES,
  parseBannerAudience,
  normalizeBannerAudience,
  bannerAudienceOf,
  bannerVisibleTo
};
